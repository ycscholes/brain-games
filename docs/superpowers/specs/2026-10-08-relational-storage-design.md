> 历史记录。本文的环境、发布命令和云端路径已过期。当前操作以[阿里云 ECS 发布说明](../../../asset-backups/aliyun-images/README.md)为准。

# PostgreSQL 关系型存储重构设计

状态：设计、实施、本地迁移、独立全分支审查及最终修复审查已完成。当前本地数据库为 `0002_relational_storage_guards`，微信开发者工具读取与同步验收通过。范围：数据库结构、存量迁移、后端 API/worker、小程序对接与本地验收。详细结果与验证限制见 [本地验收记录](../../relational-storage-acceptance.md)。

## 目标与边界

将业务数据从 `cloud_documents(collection_name, document_id, payload)` 拆为具备类型、主外键、约束和索引的业务表。用户、训练记录、积分账户、宠物、设置、奖励领取、生成任务和素材均不得继续以整份 JSON 文档作为权威存储。

保留既有 HTTP 路径和请求/响应业务格式，API 层从关系表组合现有快照 DTO；快照只是传输格式，不是数据库存储格式。小程序继续本地优先，通过本地后端同步；不调用云开发 API。必要的客户端调整限于接口兼容、错误处理和文案。

不改变游戏、难度、计分、积分上限、宠物价格、生成次数限制、退款及保留积分规则。不把本次存储重构扩展为积分规则重写或新的计费系统。图片继续保存在 DATA_DIR 下，不将二进制写入 PostgreSQL。不发布、不上传素材、不触碰生产数据库。

当前本地库有 41 份用户快照、29 个生成任务、2 份权益和2 份素材文档；实施前重新核对数量。保留当前用户的 120 条记录及所有现存用户数据。未跟踪图片、公众号输出、用户已修改的微信项目配置和私有环境文件不纳入提交。

## 方案比较与选择

1. **推荐：关系型持久化，保留 HTTP DTO。** 完整重构数据库、事务和查询，同时保持现有小程序业务契约；验收覆盖数据库与真实客户端。
2. 数据库与 API 同时拆为多个资源接口。客户端同步协议、离线行为也需要重写，范围更大，本次没有必要。
3. 在 JSONB 文档上补索引和视图。迁移较少，但未满足不沿用文档存储结构的目标，排除。

## 表结构

用户内部 ID 使用 BIGINT identity；openid 保留原值且唯一。已有训练、宠物、任务和素材字符串 ID 原样保留，不重新生成。涉及用户内 ID 的主键使用组合键，避免不同用户历史 ID 撞号。

时间列使用 TIMESTAMPTZ，HTTP 统一输出 UTC ISO 字符串。分数、余额及宠物数值的类型必须容纳现有契约允许的有限小数，不在迁移时隐式取整；选择 NUMERIC 或 DOUBLE PRECISION 时以存量往返测试为准。计数与版本为整数，布尔字段为 BOOLEAN。表中不设通用 payload/collection 字段。

| 表 | 主键、关系 | 明确业务列 |
| --- | --- | --- |
| `users` | `id`；`openid UNIQUE NOT NULL` | `created_at, updated_at, snapshot_schema_version, snapshot_source, has_snapshot`；仅任务拥有者可以先建无快照用户 |
| `user_settings` | `user_id` PK/FK users | `version, sound_enabled, music_enabled, vibration_enabled, reduced_motion, onboarding_completed, privacy_accepted, recommendation_session_count, updated_at` |
| `pet_accounts` | `user_id` PK/FK users | `balance, reserved_balance, adopted_count, last_check_time, active_pet_id`；活动宠物关联同一用户的 pets |
| `training_records` | `(user_id, record_id)` PK；user FK | `game_id, mode, difficulty, outcome, score, awarded_points, duration_seconds, played_at, position`；position 保留现有数组顺序 |
| `pets` | `(user_id, pet_id)` PK；user FK | `name, skin, status, hunger, level, experience, created_at, last_updated, death_time, asset_kind, asset_skin, template_skin, custom_asset_id, position` |
| `sticker_reward_claims` | `(user_id, post_url)` PK；user FK | `day_key, rewarded_at, position`；按用户及日期索引，用于每日领取统计 |
| `storage_objects` | `id` PK；`object_path UNIQUE`；`legacy_file_id UNIQUE` 可空 | `relative_path, byte_size, sha256`；延续现有路径校验、文件鉴权和签名规则 |
| `custom_pet_jobs` | `job_id` PK；`user_id` FK users | `status, step, backend_managed, source_file_id, object_path, candidate_version, previous_candidate_version, current_image_version_id, previous_image_version_id, mapped_skin, species_label, reserved_points, settlement_status, reroll_used, pet_id, resolved_pet_id, upload_intent_expires_at, worker_lock_token, worker_lock_until, retry_after, error_category, error_code, error_message, deleted_root, created_at, updated_at`；`traits` 和 `attempts_by_step` 为小型 JSONB 元数据 |
| `custom_pet_entitlements` | `user_id` PK/FK users | `generation_count, generation_used, active_job_id, last_job_id, used_at, updated_at`；活动任务按用户保证唯一 |
| `custom_pet_assets` | `asset_id` PK；user FK；`image_version_id` FK | `template_skin, species_label, source_file_id, ai_generated, created_at, updated_at`；引用已选定图片版本，不复制图片记录 |
| `custom_pet_image_versions` | `id` identity PK；user FK；`job_id` 可空 FK；任务内 `(job_id, version)` 唯一 | `version, idle_file_ref, feed_file_ref, cuddle_file_ref, hungry_file_ref` 及各 mood 对应的可空 `storage_object_id` FK；四种 mood 固定，一版一行 |

共 11 张业务表，其中 custom pets 为 4 张。版本化迁移工具的版本表不计入业务表。

`traits`、`attempts_by_step` 只保存 AI 特征与逐步骤重试计数，不参与主要业务查询，不拥有独立生命周期。它们不替代普通列中的身份、状态、租约、结算、金额或文件关系；不得扩大为全任务 JSON 文档。约束 JSONB 顶层为对象（traits 可为 NULL），重试计数须为非负整数。

图片版本的文件列在生成过程中允许为空，领养前必须完整且通过文件完整性检查。同一版本供 jobs 和 assets 共同引用；重抽时新建版本并保存上一版本引用，失败恢复上一版本，不改写已领养版本。历史素材缺少任务时可有独立的图片版本，job_id 为 NULL，不伪造生成任务。历史素材图片与任务候选不一致时分别保存不同版本，不强行合并丢失文件引用。API 仍组装原有 moodFileIds/candidateSpriteFileIds 字典。

素材引用和任务来源文件用明确字段保存 HTTP/历史 fileId，并关联能解析到的 storage_objects。历史已删除文件或遗留任务可缺少物理文件索引，不能伪造文件存在，也不能因缺文件而删除任务；需要文件的 API 继续按现有规则返回不可用。活动任务、宠物素材等能够确定的业务关系建立外键；历史悬空引用列为迁移诊断并保留引用原值，不能默默置空。

历史任务的 `pet_id` 保留原始引用，`resolved_pet_id` 仅在能确认宠物存在且属于同一用户时建立外键；非空解析引用必须与原始 ID 一致。

主外键按所有者关联，阻止跨用户绑定宠物、任务、素材。活动宠物的循环引用使用可延迟外键或有明确写入顺序的等价约束。清空用户产品数据与删除自定义宠物仍遵循原业务规则，外键不得误级联删掉独立权益或未结束任务。

`balance` 是可用积分，预留时减少可用积分并增加 `reserved_balance`；两者分别受有限值和范围约束，不能要求保留余额小于可用余额。

CHECK 约束包括余额/保留余额范围、非负计数、非负持续时间、已定义 outcome/difficulty 和任务状态。未知历史状态必须在预检查中报告并形成明确映射，禁止静默丢弃或猜测。可选字段用 NULL 表达，序列化需保留客户端依赖的缺省语义。

索引：training_records `(user_id, played_at DESC)`、`(user_id, game_id, played_at DESC)`；pets `(user_id, status)`；jobs `(status, retry_after, worker_lock_until, created_at)`、`(user_id, created_at DESC)`，以及只约束 backend 管理的活跃任务的部分唯一索引。历史任务状态必须保留，不能为了唯一约束删除历史任务。

## 后端与小程序对接

- 建立关系型 repository/service，将 API DTO 与 SQLAlchemy 模型分离。现有 dict 可以作为 DTO 使用，但不得用兼容代理把它继续写入 JSON payload。
- 登录成功时 upsert users。身份仍来自微信 code 交换或已有明确受限的开发身份，JWT 的用户隔离保持不变。
- `/api/user-data` GET 从多张表读取一致快照；POST 在一个事务中校验、锁定用户、更新设置/账户、写入记录与宠物及奖励。保留现有可疑破坏性同步拒绝和显式清空确认，不用放宽保护规则解决冲突。
- 训练记录不新增服务器奖励计算；同步已有 awardedPoints，保持前端共享积分流水的业务契约。MAX_RECORDS=120 的客户端留存行为按现有协议保留，本次不另起无限历史需求。
- 自定义宠物上传、提交、重抽、领养、取消、删除改用明确任务/权益/素材表。积分预留、扣款、退款、领养写入与任务状态切换必须原子且幂等，worker 与 API 共用用户账户锁。
- worker 使用任务行查询及锁，保持已有租约 token、续期、过期接管、重试上限和取消后禁止写回。任务条件从 JSON 过滤改为带索引的 SQL 条件；多 worker 不能重复结算。
- 文件 API 改查 storage_objects；保留历史 cloud:// 引用解析作为标识兼容，不调用云服务。图片实体不移动，路径不变，签名 URL 和用户私有文件访问控制不变。
- 小程序去除现行 UI/文档中的“同步到微信云开发”等误导表述，接口路径、公开 JSON key 和游戏页面行为不变。跨设备冲突策略仍按现有契约执行，单独的合并策略改造不在本次范围。

## 迁移、切换与回滚

引入版本化迁移（优先 Alembic），替代仅依赖 create_all。迁移脚本和数据转换器必须可以在隔离库运行，提供 dry-run/诊断和独立核验，不允许应用启动时悄悄改存量数据。

旧快照外层文档 `_id` 属于云开发技术元数据；数据库键与 `openid` 一致时，以该用户身份迁移业务数据，外层 `_id` 原样留在归档与备份并报告差异。数据库键与 `openid` 不一致仍阻止切换。

1. 在停写前做只读预检查：字段/类型/日期、重复主键、跨用户引用、缺失对象、余额与任务预留关系。未知字段或无法无损表示的业务数据必须报告、阻止切换或给出经过审阅的映射，不能整份塞进新的 JSON 兜底列。
2. 暂停本地 API、worker 和客户端写入。备份数据库与文件目录并校验可恢复；私有备份置于忽略目录或仓库外。
3. 建新表。事务内从旧文档与文件索引填充关系表；缺快照任务拥有者创建 stub 用户，保留任务所有权。校验所有用户 API 快照、任务/权益/素材 DTO 的语义往返一致，以及每个已映射文件路径、大小和哈希。
4. 迁移重跑必须明确拒绝已完成的切换或验证为幂等，不能重复插入或重复结算。失败回滚全部业务写入，旧库保持可用。
5. 部署本地新代码，启动服务并完成客户端验收。运行时完全禁止读取/写入 cloud_documents 与 cloud_storage_objects。
6. 旧表可移动到明确的 legacy_archive schema 保留回滚资料；不再属于运行时数据源。迁移测试与备份导入工具必须覆盖 archive 行为。旧云开发备份的恢复工具先解析历史格式，然后写入关系表，不能恢复为旧结构继续运行。
7. 回滚以停写后的完整数据库/文件备份为依据，不宣称旧归档能包含切换后的新写入。若切换后已产生真实新数据，必须先导出并评估回滚，禁止直接恢复旧备份丢弃新写入。

## 验证与交付

- 隔离 PostgreSQL 专用测试库测试：迁移前后 DTO 等价、所有用户计数/ID/积分/任务/权益一致；含 Extended JSON、重复 ID、无快照用户、缺文件、无效数据、重跑与失败回滚。
- 原有后端行为测试改为关系型 fixtures，覆盖鉴权、用户隔离、清空确认、私有文件鉴权、并发同步、生成任务幂等、扣款/退款、worker 租约接管与取消。
- 在 SQL 层验证约束和索引，停止使用运行时 JSON 文档模型；不以绿灯测试代替对实际运行数据源的检查。
- 小程序运行 npm run verify、npm run build:weapp；根目录密钥扫描、暂存区扫描、git diff --check；Compose 只解析，不部署生产。
- 对本地库真实迁移后，微信开发者工具普通模式验收：真实登录成功、用户数据读取/同步成功、120 条记录和宠物正常恢复、本地图片正常显示、Console 无 Error。HTTP 开发提示可记录为 Warning，不能过滤或吞掉业务错误伪造通过。
- 修改代码使用 gpt-6-luna / xhigh；在主 checkout 的普通 codex 分支实施，验证后只提交本任务文件。交付新表说明、字段映射、迁移/回滚命令、验证记录和提交号。
