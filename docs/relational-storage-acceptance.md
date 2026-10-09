# 关系型存储本地验收

状态：0001 本地迁移、数据校验、服务启动及普通微信开发者工具客户端验收于 2026-10-08 至 2026-10-09 完成。2026-10-09 最终修复通过完整 backend gate 后，已完成受保护备份、隔离副本演练、明确授权的积分转移、live 0002 升级、API/worker 重启及普通微信开发者工具中的 0002 客户端冷读与同步验收。既有 0001 截图仍只代表历史验收；本记录不覆盖真机、生产或发布。

本记录只覆盖本机 loopback PostgreSQL `brain_games_local`。它不证明生产数据库、云端部署、微信公众平台配置或真机状态。

## 最终修复波次及本地升级

最终修复为快照可用积分与 held balance 保留独立值，避免拒绝 held 大于 available 的合法状态；Alembic 新增 `0002_relational_storage_guards`，从活动生成索引排除排队删除的任务，并为非终态的 `reserved` 任务要求正数预留额。旧 `0001` revision 未改写。legacy 预检与直接恢复现在按所有者汇总可退款的非终态预留义务，要求存在账户且总额不超过 held；允许额外 held 余额，也保留取消、领养和删除等终态的旧 `reserved` 标记。

隔离 loopback PostgreSQL 完整 backend gate 为 168 项通过，未跳过数据库用例。其中包括从已应用的 0001 升级到 0002、空 legacy 导入、直接备份恢复到最新 revision、多个义务合计、额外 0.25 held、终态兼容和账户缺失/非正预留阻断。完整验证没有对 live 库执行迁移。

最终修复代码波次的只读审计发现：数据库当时仍在 `0001_relational_storage`，一名所有者的两个可取消 `preview_ready/reserved` 任务合计超过 held；live 升级和账务更改均留待明确决策。原始 CloudBase 备份也保留该差额。以下“2026-10-09 live 跟进”记录之后完成的授权操作；先前备份与客户端截图均保持原样。

最终修复代码波次结束时只读核对的 API PID `57191`、worker PID `76518` 及其 `/healthz` 结果，是之后停服前的历史状态；它们已在跟进操作中停止并替换。

## 2026-10-09 live 0002 跟进

在关闭 WeChat Developer Tools 小程序项目、确认 API PID `57191` 和 worker PID `76518` 均已停止后，重新核对 loopback `brain_games_local`：schema 为 `0001_relational_storage`，没有其他数据库会话或打开事务。随后在被 Git 忽略的 `tmp/relational-storage-acceptance/followup-relational-before-0002-20261009T023756Z/` 建立新的受保护关系库与文件备份，原始 `primary-backup/` 和 CloudBase 导出均未改写。数据库 dump 可由 `pg_restore --list` 读取，SHA-256 为 `80928b670555a1e76747f0233059f9a26dcc09727349ef4f1da70b41ef3d91c1`；存储归档含 280 个文件、143,711,352 字节，SHA-256 为 `c2882225dda83cc13503b80cc2c2fba409b262fa7ab10b524a0c47d620195d77`。备份目录权限为 `0700`，文件为 `0600`。

备份已恢复到 allowlisted loopback clone `cici_migration_test_followup_20261009T024029Z`。clone 从 `0001_relational_storage` 开始；在 clone 中按授权条件转移 300 可用积分至 held 后，两项预览任务仍保持原 DTO，账户总额保持 4234，随后显式升级到 0002。对比所有者业务 DTO 和存储文件哈希，除目标账户的 available/held 数值及所有者 `updatedAt` 外没有业务数据变化；schema 升级前后所有关系行及 280 个文件哈希均相同。direct restore 证据来自本次关系库 dump 与存储归档的独立克隆恢复；没有把旧 CloudBase 导出当作该恢复来源，也没有声称其原始 `app.restore` 格式校验通过。

live 处理前再次确认 API 和 worker 已停止、数据库没有其他会话或事务，并在单一锁定事务中要求目标仍精确为 available/held `3934/300`，两项 `preview_ready/reserved` 非托管任务仍合计 600，且没有其他缺账户或 under-held 的未结义务。该事务只将 300 从 available 转入 held，并推进所有者 `updatedAt`；结果为 `3634/600`，总额保持 4234，任务 DTO 未改变，600 的未结义务现由 held 覆盖。没有退款、删除或改写任务状态。

随后对 live 显式执行 Alembic `upgrade head`，schema 从 `0001_relational_storage` 到 `0002_relational_storage_guards`，`Database.create_schema()` 校验通过。迁移 DDL 前后对 13 张 public/legacy archive 表的行指纹完全一致；`DATA_DIR/storage/` 下 280 个文件的哈希也完全一致。升级后全局检查显示未结义务为正、账户存在且总额不超过 held。API 和 worker 使用相同 backend 设置重新启动；API PID 为 `58948`，`GET /healthz` 返回 HTTP 200，worker PID 为 `58949` 且进程运行中；新的 PID 文件和日志权限为 `0600`。

普通微信开发者工具通过正常 CLI 打开当前 `miniprogram/dist/` 后，以正常应用用户触发 0002 版本冷读；`GET /api/user-data` 返回 200，首页显示可用积分 3634、120 条训练记录、累计奖励 2241 和 1 只活动宠物。设置页的声音选项按“关闭→开启→关闭”完成两次同步，两次 `POST /api/user-data` 均返回 200，响应 `updatedAt` 分别为 `2026-10-09T02:48:57.674Z` 与 `2026-10-09T02:49:23.408Z`；同步后首页可用积分仍为 3634。此次冷读复用了此前本地验收建立的真实后端认证会话，没有重新触发 `wx.login`；新一轮不声称 fresh-login 验收。随后的只读数据库审计仍确认账户为 3634/600、两项预览义务合计 600 且全局 under-held 数为 0；数据计数为 41 用户、483 记录、12 宠物、29 任务、2 权益、2 素材、26 图像版本，存储为 280 个文件、143,711,352 字节，逻辑文件哈希与迁移后指纹一致。API `/healthz` 仍为 HTTP 200，API/worker PID 仍分别为 `58948`/`58949`。

Developer Tools Console 显示 0 条 Error、11 条 Warning，警告仍是 HTTP 图片、本地域名/TLS 校验关闭、灰度基础库、预加载及 worker 不支持等既有类别；未清空 Console 历史。未使用伪造身份、手工快照、清理本机用户数据或重置认证状态。本次结果属于普通开发者工具本地验收，不证明真机或平台发布行为。

聚合审计及行/文件指纹位于私有目录 `tmp/relational-storage-acceptance/live-account-repair-20261009T/`。0002 客户端证据位于权限为 `0700` 的 `tmp/relational-storage-acceptance/wechat-0002/`：`home-read.png`、`home-sync.png`、`console.png`、`result.json`，文件权限为 `0600`。备份和截图包含本地用户数据，不纳入 Git。原始 CloudBase 导出未参与 live 导入；该旧导出的只读解析还发现独立的历史格式字段/引用问题，因此本次验证不表示该导出可直接 restore。

## 迁移前备份与演练

停写前后在 `brain_games_local` 的只读预检均通过，计数和诊断一致。源表包含 74 份旧文档和 280 条文件索引；41 个用户快照、29 个历史任务、2 项权益、2 项素材和 280 个文件对象均可解析。142 个历史文件引用全部解析到对象，未解析数为 0。两个已知诊断均为非阻塞项：一条历史任务引用了不存在的宠物，原始 `petId` 保留、`resolved_pet_id` 为空；一条快照缺少技术元数据 `_id`，用户表键与业务 `openid` 一致，归档保留原始行。

停服后确认没有其他源数据库会话或打开事务。数据库 dump 可由 `pg_restore --list` 读取；文件归档包含 280 个安全相对路径。两个备份文件的 SHA-256 校验通过，备份目录权限为 `0700`，文件为 `0600`。完整备份位于被 Git 忽略的 `tmp/relational-storage-acceptance/primary-backup/`；摘要文件是 `SHA256SUMS`，聚合检查结果位于 `tmp/relational-storage-acceptance/backup-manifest.json`。这里的备份包含用户原始数据，不纳入提交。

备份已恢复到独立的 `cici_migration_test_relstorage_reh_20261008_64373` 数据库和新文件目录。恢复副本的预检、迁移和关系库 `verify` 均通过，文件数和 SHA-256 对照通过。另一个独立的 `cici_migration_test_relstorage_rb_20261008_64373` 数据库及文件目录用于回滚演练：旧服务代码提交 `e086a699b316e6418606fc656691871dbe9954a3` 的 API 对恢复副本返回 `/healthz` 200；演练未启动 worker，随后关闭了演练 API。两个测试库都只位于 loopback，名称均符合 `cici_migration_test*`；没有删除或重置其他数据库。

## 真实本地迁移结果

在 H5、API、worker 和小程序项目写入暂停后，第二次只读预检与初次结果一致，确认没有其他数据库会话或打开事务。执行 `app.relational_migration migrate --writes-stopped --backup-verified` 后，`app.relational_migration verify` 返回成功，迁移版本为 `0001_relational_storage`。

| 业务表 | 行数 | 主要约束 | 索引 |
| --- | ---: | --- | --- |
| `users` | 41 | `id` 主键；`openid` 唯一；快照版本不小于 1 | `uq_users_openid` |
| `user_settings` | 41 | `user_id` 主键并关联用户；版本不小于 1；推荐计数非负 | 无额外索引 |
| `pet_accounts` | 41 | `user_id` 主键并关联用户；活动宠物按同一用户关联；余额与预留余额各自限制在 0 至 1,000,000,000；领养数非负 | 无额外索引 |
| `training_records` | 483 | `(user_id, record_id)` 主键；关联用户；限制 outcome/difficulty；持续时间和顺序非负；分数与积分必须为有限数值 | `ix_training_records_user_played`、`ix_training_records_user_game_played` |
| `pets` | 12 | `(user_id, pet_id)` 主键；关联用户与自定义素材；数值有限、顺序非负 | `ix_pets_user_status` |
| `sticker_reward_claims` | 0 | `(user_id, post_url)` 主键；关联用户；顺序非负 | `ix_sticker_reward_claims_user_day` |
| `storage_objects` | 280 | `id` 主键；对象路径和旧 file ID 分别唯一；大小非负、SHA-256 长度为 64 | `uq_storage_objects_object_path`、`uq_storage_objects_legacy_file_id` |
| `custom_pet_jobs` | 29 | `job_id` 主键；关联用户、版本与已解析的同用户宠物；状态/结算/积分/版本/JSONB 形状有检查约束；原始宠物引用保留 | `ix_custom_pet_jobs_claim`、`ix_custom_pet_jobs_user_created`、`uq_custom_pet_jobs_one_active_backend_per_user`（部分唯一）、`uq_custom_pet_jobs_user_job` |
| `custom_pet_entitlements` | 2 | `user_id` 主键；关联用户与活动/最近任务；生成数非负 | 无额外索引 |
| `custom_pet_assets` | 2 | `asset_id` 主键；关联用户与图片版本；同用户素材唯一 | `uq_custom_pet_assets_user_asset` |
| `custom_pet_image_versions` | 26 | `id` 主键；关联用户、任务和各状态文件对象；任务版本与用户/id 唯一；版本至少为 1 | `uq_custom_pet_image_versions_job_version`、`uq_custom_pet_image_versions_user_id` |

Alembic 的 `alembic_version` 是迁移元数据，不计入上述 11 张业务表。总计 41 个用户、483 条训练记录、12 只宠物、29 个任务、2 项权益、2 项素材、26 个图片版本和 280 个文件对象。CLI `verify` 对所有用户快照 DTO、任务、权益、素材、文件引用和磁盘对象执行语义比对；41 个用户快照均通过，142/142 个文件引用解析，未解析数为 0。数据库中的两张旧表移至 `legacy_archive`，保留 74 条文档和 280 条文件索引。

归档边界是独立 `legacy_archive` schema、没有当前业务 ORM 模型映射，应用启动只检查公开 schema 中是否还残留旧表；旧表名仅在显式迁移/恢复工具和此启动防误配置检查中出现。当前本地运行角色本身仍有该归档 schema 的 SQL 权限，因此这里确认的是应用代码路径隔离，不是独立数据库角色的 ACL 隔离；本任务没有新增数据库角色。

## 小程序与本地服务（0001 历史验收，已由下述 0002 跟进替换）

设置页现说明“本地优先 + 后端备份”，不再声称同步到微信云开发。宠物说明区分当前 HTTP/FastAPI 文件路径与文档中保留的历史 CloudBase 云函数示例；没有接口或游戏逻辑变更。Node 为 `v22.22.2`。

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 测试 68 个 suite / 487 项、typecheck、lint、格式、素材和音频检查通过；总命令停在 secrets 检查。该检查命中预先存在且按要求保留的 `miniprogram/project.config.json` 中的微信 AppID 字段；没有输出或修改该值。 |
| `npm run build:weapp` | 成功，生成 `miniprogram/dist/`。为本地 GUI 验收，仅在该次构建子进程中覆盖 `TARO_API_BASE_URL` 与 `TARO_ASSET_BASE_URL` 为 `http://127.0.0.1:8000`；`TARO_DEV_IDENTITY` 未设置，构建保持 production 模式。没有修改环境文件或生产地址。此 `dist/` 仅供本机验收，不能部署。Webpack Warning：`common.wxss` 为 331 KiB（高于 244 KiB 建议阈值），并给出异步分包建议；Node 另报告 `punycode` 弃用提示。 |
| CloudBase API 静态扫描 | `miniprogram/src` 与构建产物的可执行代码中直接 CloudBase API 调用数均为 0；框架暴露 `wx.cloud` 属性和 README 中明确标为历史的调用示例不计为运行时代码调用。 |
| `docker compose --env-file backend/.env -f compose.yaml config --quiet` | 通过；解析结果未打印或保存。没有执行 `compose up`。 |
| API | 0001 历史验收 PID 57191，绑定 `127.0.0.1:8000`；当时 `GET /healthz` 返回 200。公开宠物 PNG 请求返回 200、`image/png`、161424 字节。该次 API 日志 Warning 0、Error 0。 |
| Worker | 0001 历史验收 PID 76518 存活，工作目录为 `backend/`；无独立 HTTP health endpoint。历史任务均为 `backend_managed=false`，托管队列为 0；本地 AI provider 未配置。该次 worker 日志 Warning 0、Error 0。 |

普通微信开发者工具中由正常小程序启动触发冷登录；只删除本机 `backend_auth_session_v1` 命名空间的认证缓存，没有清除用户数据。真实 `wx.login` code 交换的 `POST /api/auth/login` 返回 200，随后真实小程序客户端的认证后用户数据读取和两次同步请求均返回 200。设置页显示后端备份已启用并显示最近同步。验收期间只将原本关闭的声音偏好切换为开启，以触发一次用户数据同步，再恢复为原值“关闭”；两次写入均返回 200，其他业务值在测试前后保留。请求结果合计为 1 次用户数据读取和 2 次同步，正文及 Authorization header 均未记录到报告。

首页显示 120 条记录、可用积分余额 3934 和 1 只活动宠物；累计奖励积分为 2241。读取结果包含该账号 120 条训练记录与 5 个宠物条目（含归档宠物）。宠物页的大型 turtle 和食物图片经 loopback 资产服务成功显示。未进行消耗、生成、上传或游戏操作。

最终 Console 截图有 0 条 Error；保留的 19 条 Warning 分属 HTTP 图片请求、已有的本地域名/TLS 校验关闭提示、灰度基础库、预加载、热重载及 worker 不支持等类别，操作过程中数量随页面请求增加，没有清除 Console 历史来降低计数。工具界面显示灰度基础库 3.17.3，运行 Console 显示 3.17.4。以上是本地开发者工具结果，不是实体设备验收。

截图及脱敏汇总留在权限为 `0600` 的私有目录 `tmp/relational-storage-acceptance/wechat/`：`app-login.png`、`app-read.png`、`home.png`、`records.png`、`pet.png`、`console.png`、`final-result.json`、`sync-result.json`。本记录不包含 code、JWT、Authorization header、用户标识或响应正文；真机、生产数据库、云端部署、平台审核及发布均未执行。

## 脱敏证据文件

受保护证据保存在被忽略的 `tmp/relational-storage-acceptance/`，不纳入 Git：

- `initial-precheck.stdout`、`final-source-precheck.stdout`：源库只读预检摘要。
- `primary-backup/SHA256SUMS`、`backup-manifest.json`：dump/存储归档哈希及权限摘要。
- `rehearsal-precheck.stdout`、`rehearsal-verify.stdout`、`rehearsal-counts.json`：备份恢复演练和迁移结果。
- `rollback-precheck.stdout`、`rollback-manifest.json`、`rollback-old-api.log`：独立旧服务回滚演练；日志权限为 `0600`。
- `live-verify.stdout`、`live-schema-contract.json`：真实本地迁移核验和实际关系结构摘要。
- `api-live.log`、`worker-live.log`：本地服务启动日志，权限为 `0600`；API 使用 `--no-access-log`。
- `followup-relational-before-0002-20261009T023756Z/`、`live-account-repair-20261009T/`：0002 前受保护关系备份、live 修复和升级后的聚合核验/指纹；`followup-completion.md` 是私有操作报告。
- `wechat-0002/`：0002 客户端冷读、两次设置同步和 Console 证据；目录权限 `0700`，文件权限 `0600`。

原始 dump、文件归档及日志留在私有目录，不进入提交或本验收文档。
