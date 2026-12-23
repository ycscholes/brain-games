> 历史记录。本文的环境、发布命令和云端路径已过期。当前操作以[阿里云 ECS 发布说明](../../../asset-backups/aliyun-images/README.md)为准。

# PostgreSQL 关系型存储 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Status:** 已完成（2026-10-09）。最终代码修复 `4a6c029`、验收文档 `bc52a0f`，当前本地 schema 为 0002；后端 168 项实际 PostgreSQL 测试及微信开发者工具读取/同步验收通过。下列勾选表示步骤已执行；`npm run verify` 与全仓库密钥扫描仍因按用户要求保留的现有微信项目配置 AppID 报警，不能视为整条命令通过。暂存区扫描通过，未部署或真机验收。详见 [本地验收记录](../../relational-storage-acceptance.md)。

**Goal:** 用 11 张关系型业务表替代运行时 CloudBase 文档存储，完成存量迁移、接口适配和微信小程序验收。

**Architecture:** SQLAlchemy 模型负责关系约束，领域 repository 负责事务与 DTO 映射。HTTP 路径和业务 JSON 格式保持兼容；仅 jobs 内的 traits 和 attempts_by_step 使用局部 JSONB。独立版本化迁移和预检查工具执行本地停写切换，旧数据归档不再参与运行时查询。

**Tech Stack:** Python/FastAPI、SQLAlchemy/psycopg、PostgreSQL、Alembic、Taro/React、Node 22、pytest/Jest。

**Spec:** `docs/superpowers/specs/2026-10-08-relational-storage-design.md`

## Global Constraints

- 共 11 张业务表，其中 custom pets 为 4 张。版本化迁移工具的版本表不计入业务表。
- 保留既有 HTTP 路径和请求/响应业务格式，API 层从关系表组合现有快照 DTO；快照只是传输格式，不是数据库存储格式。
- 不改变游戏、难度、计分、积分上限、宠物价格、生成次数限制、退款及保留积分规则。
- 图片继续保存在 DATA_DIR 下，不将二进制写入 PostgreSQL。不发布、不上传素材、不触碰生产数据库。
- 运行时完全禁止读取/写入 cloud_documents 与 cloud_storage_objects。
- 修改代码使用 gpt-6-luna / xhigh；在主 checkout 的普通 codex 分支实施，验证后只提交本任务文件。
- 用户已修改的 `miniprogram/project.config.json`、私有配置及环境文件、未跟踪图片与公众号输出保持原状，不纳入提交。
- 所有数据库测试仅使用 loopback 的 `cici_migration_test*` 隔离库；不打印连接密码、JWT、微信 Secret 或用户原始数据。

## Review Focus

- 不同用户有同名训练/宠物 ID：组合键保留两份记录，禁止跨用户关联素材或活动宠物（Task 1/2）。
- 历史素材缺任务、文件缺失或任务与素材图片不一致：保留独立身份/文件引用，迁移不猜测绑定或静默丢弃（Task 4）。
- 客户端保留 120 条记录且含可选字段、有限小数或旧 gameId：往返不取整、不重算积分、不任意扩张历史数据（Task 2/4）。
- worker 租约过期、取消与生成并发、重复领养/退款：旧 worker 不得写回，新 worker 不重复结算（Task 3）。
- 切换后重跑迁移或旧备份恢复到非空库：明确拒绝或确认幂等，失败不留下半迁移状态（Task 4）。

## 文件与模块边界

- `backend/app/models.py`：11 张业务表与关系约束；`backend/app/db.py`：连接、session 和元数据入口。
- `backend/app/user_repository.py`：用户、设置、账户、训练、宠物与贴纸 DTO 的读写和用户锁。
- `backend/app/custom_pet_repository.py`：任务、权益、图片版本和素材查询及 DTO 映射；不提供任意 collection/payload 代理。
- `backend/app/legacy_import.py`：仅离线使用的旧文档解码、字段映射和诊断；保留 Extended JSON 解码契约。
- `backend/app/relational_migration.py`、`backend/alembic/`：预检查、迁移、校验与版本化 DDL；显式运行，不在 API 启动时转换存量数据。
- 现有 `snapshots.py/custom_pets.py/worker.py/files.py/auth.py/main.py/restore.py`：改用上述模型/repository；既有安全和业务校验保留。

## 执行方法

由控制代理协调，gpt-6-luna/xhigh 子代理顺序实施各 Task；共享 checkout 中不并发写同一模块。每个 Task 提供提交范围、覆盖测试命令与结果，完成审查后进入下一 Task。控制代理不自行修改产品代码；发现问题交回实现子代理修复。模型切换不得默默偏离用户指定档位。

### Task 1: 建立关系模型和版本化 DDL

**Files:** Create `backend/app/models.py`, `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/versions/0001_relational_storage.py`, `backend/tests/test_relational_schema.py`; Modify `backend/app/db.py`, `backend/requirements.txt`。

**Interfaces:** Produces SQLAlchemy `User, UserSettings, PetAccount, TrainingRecord, Pet, StickerRewardClaim, StorageObject, CustomPetJob, CustomPetEntitlement, CustomPetAsset, CustomPetImageVersion`。`Base` 保持来自 `app.db`，models 注册元数据。旧 CloudDocument 定义只在过渡提交中保留，Task 4 移除运行时依赖。

- [x] 写 `test_eleven_relational_business_tables`，断言上述 11 个表存在，业务表没有 payload/collection_name；JSONB 只用于 jobs 两个获批字段。
- [x] 写 `test_owner_constraints_and_numeric_roundtrip`，断言同名 ID 可分属两个用户、跨用户宠物/图片版本绑定失败、`score=1.25` 和余额小数不取整、负余额/负重试计数失败。图片生成中允许缺 mood，但不能用这些缺项版本完成领养。
- [x] 从 backend 运行 `.venv/bin/python -m pytest tests/test_relational_schema.py -q`，确认尚未实现时失败；TEST_DATABASE_URL 从现有受限测试配置取得，不回显。
- [x] 实现模型和 DDL：身份/状态/数值/时间明确列；图片版本 identity 主键、同所有者引用、任务版本唯一、四个 mood 文件引用和对应 nullable storage FK；历史无任务版本允许 job_id NULL。提供 spec 的索引、CHECK 和适当可延迟 FK，精确 NUMERIC 选无强制小数位以保留有限小数。只新增 Alembic 这一项迁移依赖。
- [x] 在空隔离库应用 DDL并核对模型元数据一致，运行测试通过；使用现行依赖管理方式记录锁定/版本选择，提交本 Task 文件。

### Task 2: 用户数据、登录和文件接口改用关系表

**Files:** Create `backend/app/user_repository.py`, `backend/tests/test_user_repository.py`; Modify `backend/app/snapshots.py`, `backend/app/files.py`, `backend/app/auth.py`, `backend/app/main.py`, `backend/tests/test_snapshots.py`, `backend/tests/test_files.py`, `backend/tests/test_auth.py`, `backend/tests/test_transactions.py`。

**Interfaces:** Produces `ensure_user(session: Session, openid: str) -> User`, `lock_user(session: Session, openid: str) -> User`, `load_user_snapshot(session: Session, openid: str) -> dict | None`, `write_user_snapshot(session: Session, openid: str, snapshot: dict) -> dict`。这些函数不自行 commit，调用者负责事务；load 无快照返回 None，不把刚登录用户误作已恢复用户。现有 `load_snapshot`/`sync_snapshot` 路由辅助函数继续作为 HTTP 服务入口。

- [x] 写用户快照往返/幂等/同 ID 隔离测试；断言 settings、petData、trainingRecords、stickerRewardLedger 的语义值与顺序一致，缺省与可选字段按现有 DTO 保持兼容。
- [x] 写拒绝破坏性同步、显式确认清空、服务端自定义宠物保护、事务失败整批回滚测试；保留账户预留款，不让客户端覆盖 worker 管理的权益。新增测试命令先确认失败。
- [x] 实现 repository 和登录 upsert。训练/宠物采用用户内组合 ID；position 保留数组顺序。用户账户锁成为同步与自定义宠物公共并发边界；分离 DTO 验证与存储映射，禁止通用 JSON 文档包装器。
- [x] 改文件索引查找为 StorageObject；路径、legacy fileId、鉴权、校验和签名 URL 行为不变。将对应测试 seed 改为关系模型；不修改真实文件。
- [x] 从 backend 运行 `.venv/bin/python -m pytest tests/test_user_repository.py tests/test_snapshots.py tests/test_files.py tests/test_auth.py tests/test_transactions.py -q`，通过后提交。

### Task 3: 自定义宠物 API 和 worker 采用 4 张表

**Files:** Create `backend/app/custom_pet_repository.py`, `backend/tests/test_custom_pet_image_versions.py`; Modify `backend/app/custom_pets.py`, `backend/app/worker.py`, `backend/tests/test_custom_pets.py`, `backend/tests/test_worker.py`。

**Interfaces:** Consumes Task 2 用户锁/快照函数。Produces `get_owned_job(session: Session, openid: str, job_id: str, *, lock: bool = False) -> CustomPetJob | None`, `job_to_dto(session: Session, job: CustomPetJob) -> dict`, `get_or_create_image_version(session: Session, job: CustomPetJob, version: int) -> CustomPetImageVersion`, `image_version_files(version: CustomPetImageVersion) -> dict[str, str]`。任务自身字段由模型直接修改；元数据 JSONB 更新必须被 SQLAlchemy 跟踪。

- [x] 写图片版本共享测试：预览与领养引用同一版本，资产不复制四个文件引用；重抽创建新版本，失败恢复旧版本，已领养版本不被后续任务更改。
- [x] 扩展现有 300 积分预留、取消/失败退款、重复 submit/adopt/cancel、生成次数、文件完整性、跨用户拒绝测试；维护现有业务规则，不更改测试期望来放宽规则。
- [x] 扩展多 worker 租约抢占/续期/过期接管、取消后禁止写回、重试后版本恢复测试；运行新增测试确认失败。
- [x] 替换 `_get_document/_put_document` 与 worker 的 CloudDocument payload 写回。jobs 的状态、时间、owner SQL 条件支持索引查询及行锁；traits/attempts_by_step 限定为获批元数据。权益独立累计，图片版本列允许逐 mood 完成写入。
- [x] 存量历史引用未解析到文件时保留 file_ref，URL 获取依旧返回不可用而非伪造成功。用户锁、任务租约 token、账户结算同事务落实，物理文件写入仍遵守现有原子性/清理规则。
- [x] 从 backend 运行 `.venv/bin/python -m pytest tests/test_custom_pet_image_versions.py tests/test_custom_pets.py tests/test_worker.py tests/test_transactions.py -q`，通过后提交。

### Task 4: 实现无损迁移、旧备份导入及归档隔离

**Files:** Create `backend/app/legacy_import.py`, `backend/app/relational_migration.py`, `backend/tests/test_relational_migration.py`; Modify `backend/app/db.py`, `backend/app/restore.py`, `backend/tests/test_restore.py`, `backend/tests/test_db.py`, `backend/tests/conftest.py`, `backend/README.md`, `docs/backend-migration.md`。

**Interfaces:** Produces `inspect_legacy_data(engine: Engine) -> dict`, `migrate_legacy_data(engine: Engine, data_dir: Path) -> dict`, `verify_relational_data(engine: Engine, data_dir: Path) -> dict`；报告只含数量/字段诊断/错误类型，不回显凭据或用户原文。CLI：`python -m app.relational_migration precheck|migrate|verify`，读取 backend Settings，migrate 要求停写和已验证备份。备份确认参数与命令写入 README，缺少确认拒绝执行。

- [x] 构造隔离 legacy fixtures；写 `test_migrate_all_collections_without_dto_loss`，覆盖4逻辑集合、文件索引、原始 ID、账户和已有任务。比较 API DTO 时允许 UTC 日期规范化，但数值、数组顺序、状态、文件引用必须保留。
- [x] 写无快照 owner、素材无任务、历史引用悬空、候选和素材图片不同、optional/null traits、Extended JSON、小数、重复用户内 ID、未知字段及无效日期测试；不因异常清理掉旧数据，诊断必须阻止不安全切换。
- [x] 写重跑拒绝/幂等、迁移中途失败全部回滚、迁移后拒绝向非空库导入旧备份的测试；运行新增测试确认失败。
- [x] 实现类型/外键/文件与余额预检查、事务内批量导入和校验；用户 stub 只用于保留真实历史所有权。历史资产图片创建独立版本；已有任务版本可确认一致才共享，禁止以任务候选覆盖资产原引用。
- [x] DDL、数据转换、校验、旧表移入 legacy_archive、版本戳更新在明确可恢复的事务/切换边界执行；全量失败回滚。直接以原始 SQLAlchemy metadata/create_all 启动旧库不能算完成切换。
- [x] 原 CloudBase 备份导入经 legacy_import 写入关系表；未知集合明确拒绝，不落回 generic 文档表。CloudDocument/CloudStorageObject 不再出现在运行时 ORM 或服务 SQL 中；旧 Extended JSON 解码函数只用于导入。
- [x] 从 backend 运行 `.venv/bin/python -m pytest -q`，必须实际执行数据库测试，无跳过数据库集成用例；将表说明、迁移/回滚命令和弃用说明一并提交。

### Task 5: 小程序适配、真实本地切换与最终验收

**Files:** Modify `miniprogram/src/pages/settings/index.tsx`, `miniprogram/src/pages/pet/README.md`, `miniprogram/src/services/user-data/cloud/backendHttpClient.ts`（仅接口兼容确有需要时）, `miniprogram/tests/unit/` 对应现有接口测试、`docs/backend-migration.md`；Create `docs/relational-storage-acceptance.md`。不复制共享文档到 miniprogram。

**Interfaces:** Consumes Tasks 1–4 HTTP 契约和 CLI；生产/开发身份隔离及配置不变，修正文案不改游戏行为。验收文档只记录脱敏结果和证据文件路径。

- [x] 若需改接口适配，先增加失败的客户端回归测试；只改真实不兼容处，不为更名批量重构前端目录。设置页表述改为“本地优先 + 后端备份”，不再声称运行时同步至微信云开发。
- [x] 从 miniprogram 运行 `npm run verify`、`npm run build:weapp`；成功应生成 miniprogram/dist。检查 source/dist 无云开发 API 调用，框架暴露 wx.cloud 属性不等同调用。
- [x] 对当前本地库只读 precheck；在收到用户对计划和本地迁移的确认后，停止 api/worker 及客户端写入，生成数据库与 DATA_DIR 私有备份，独立验证备份可恢复。记录进程 PID，禁止误停其他项目。
- [x] 在测试库演练迁移/核验/恢复通过后，再执行本地库 migrate 和 verify；所有原有用户的业务数据必须通过校验，不以单个当前用户作为全库证据。不启动生产 Compose 服务。
- [x] 重启本地 API 和 worker，通过真实微信 code 登录，读取/同步实际恢复数据；普通微信开发者工具检查首页、记录页、宠物页、本地图片和 Console。使用当前已授权的微信私有配置，不输出密钥，不吞错或只清日志伪造通过。
- [x] 验收写入 `docs/relational-storage-acceptance.md`：实际业务表清单/约束/索引，archive 隔离，迁移前后数量与 DTO 校验，真实客户端截图及请求状态；HTTP 开发 Warning 与 Error 分开说明，真机未测明确标注。
- [x] 根目录运行 `bash scripts/check-secrets.sh`、`bash scripts/check-secrets.sh --staged`、`git diff --check`；使用 backend/.env 解析 Compose 配置且输出 quiet，不能打印解析后的敏感值。只暂存本 Task 文件，提交后完成整个分支审查。

## 计划审查与交付门槛

每个 Task 的测试在隔离库通过且提交范围无用户已有变更，才能继续；跨 Task 模块依赖按上文签名保持一致。发现设计缺口要写入进度记录，不能静默改 JSONB 白名单、业务规则或用户数据处理策略。

完整交付必须证明：运行时使用 11 张关系型业务表、全库存量无损转换、旧备份导入可用、后端及小程序验证通过、真实微信开发者工具无 Error 且本地接口和图片可用。设计与计划提交不表示实现完成。
