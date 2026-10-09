# 关系型存储本地验收

状态：0001 本地迁移、数据校验、服务启动及普通微信开发者工具客户端验收于 2026-10-08 至 2026-10-09 完成。2026-10-09 的最终修复已在隔离 PostgreSQL 通过完整 backend gate；live 仍为 0001，后续升级因待决的积分账目差额暂停。

本记录只覆盖本机 loopback PostgreSQL `brain_games_local`。它不证明生产数据库、云端部署、微信公众平台配置或真机状态。

## 最终修复波次及待办本地升级

最终修复为快照可用积分与 held balance 保留独立值，避免拒绝 held 大于 available 的合法状态；Alembic 新增 `0002_relational_storage_guards`，从活动生成索引排除排队删除的任务，并为非终态的 `reserved` 任务要求正数预留额。旧 `0001` revision 未改写。legacy 预检与直接恢复现在按所有者汇总可退款的非终态预留义务，要求存在账户且总额不超过 held；允许额外 held 余额，也保留取消、领养和删除等终态的旧 `reserved` 标记。

隔离 loopback PostgreSQL 完整 backend gate 为 168 项通过，未跳过数据库用例。其中包括从已应用的 0001 升级到 0002、空 legacy 导入、直接备份恢复到最新 revision、多个义务合计、额外 0.25 held、终态兼容和账户缺失/非正预留阻断。完整验证没有对 live 库执行迁移。

对当前 `brain_games_local` 的重复读只读资格检查确认数据库仍在 `0001_relational_storage`。可用于执行 0002 的积极预留金额、账户存在性、数值有限性及活动任务唯一索引条件均通过；但一名所有者的两个可取消 `preview_ready/reserved` 任务合计超过 held，迁移前置检查因此阻断。原始 CloudBase 备份也保留了同一差额。未执行自动补账、退款、停服、升级或重启；本波次未创建新的关系库/文件备份，原始备份及验收截图保持原样。先完成明确的账务处理决策，再冻结客户端和本地服务、创建新的受保护备份、独立演练并比较当前关系数据 DTO 与文件哈希，最后才可升级 live 至 0002。

本波次结束时只读核对了既有本地进程：API PID 57191、worker PID 76518，二者均为该仓库 `backend/` 工作目录下的 Python 进程；API `GET /healthz` 返回 200。没有停止或重启它们。原 0001 版 native 客户端截图继续作为历史验收证据，不代表新 0002 代码已通过 native 客户端验收。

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

## 小程序与本地服务

设置页现说明“本地优先 + 后端备份”，不再声称同步到微信云开发。宠物说明区分当前 HTTP/FastAPI 文件路径与文档中保留的历史 CloudBase 云函数示例；没有接口或游戏逻辑变更。Node 为 `v22.22.2`。

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 测试 68 个 suite / 487 项、typecheck、lint、格式、素材和音频检查通过；总命令停在 secrets 检查。该检查命中预先存在且按要求保留的 `miniprogram/project.config.json` 中的微信 AppID 字段；没有输出或修改该值。 |
| `npm run build:weapp` | 成功，生成 `miniprogram/dist/`。为本地 GUI 验收，仅在该次构建子进程中覆盖 `TARO_API_BASE_URL` 与 `TARO_ASSET_BASE_URL` 为 `http://127.0.0.1:8000`；`TARO_DEV_IDENTITY` 未设置，构建保持 production 模式。没有修改环境文件或生产地址。此 `dist/` 仅供本机验收，不能部署。Webpack Warning：`common.wxss` 为 331 KiB（高于 244 KiB 建议阈值），并给出异步分包建议；Node 另报告 `punycode` 弃用提示。 |
| CloudBase API 静态扫描 | `miniprogram/src` 与构建产物的可执行代码中直接 CloudBase API 调用数均为 0；框架暴露 `wx.cloud` 属性和 README 中明确标为历史的调用示例不计为运行时代码调用。 |
| `docker compose --env-file backend/.env -f compose.yaml config --quiet` | 通过；解析结果未打印或保存。没有执行 `compose up`。 |
| API | PID 57191，绑定 `127.0.0.1:8000`；`GET /healthz` 返回 200。公开宠物 PNG 请求返回 200、`image/png`、161424 字节。当前 API 日志 Warning 0、Error 0。 |
| Worker | PID 76518 存活，工作目录为 `backend/`；无独立 HTTP health endpoint。历史任务均为 `backend_managed=false`，托管队列为 0；本地 AI provider 未配置。当前 worker 日志 Warning 0、Error 0。 |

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

原始 dump、文件归档及日志留在私有目录，不进入提交或本验收文档。
