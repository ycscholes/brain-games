# 阿里云 ECS 后端运维与历史迁移

现网使用阿里云 ECS。公开图片和音频见[阿里云资源发布说明](../asset-backups/aliyun-images/README.md)。下列历史备份步骤仅用于旧数据迁移。

## 只读云端备份

在项目根目录运行：

```bash
node legacy/export-cloudbase.mjs --env-id <legacy-env-id>
node legacy/verify-cloudbase-backup.mjs "tmp/cloudbase-export/<timestamp>"
```

导出工具只调用 CloudBase 查询、清单、详情与下载命令，不会写入源环境。每次输出到独立时间戳目录；目标已存在时拒绝覆盖。目录和子目录权限为 `0700`，文件权限为 `0600`。备份目录已加入 Git 忽略规则，包含云函数环境变量的配置文件只能留在受保护的本机备份中。

导出会先枚举全部 NoSQL 集合并逐集合读取文档，查询按 `_id` 排序分页；保留原始文档字段、`_id` 和 `OPENID`。每个集合记录导出前数量、导出文档数、导出后数量、页数和状态。CloudBase Storage 清单由 CLI 使用分页标记完整遍历；工具下载每个列出的对象，并在导出前后比较对象 key、大小、ETag 和修改时间。所有对象路径保留在 manifest 中，落盘路径使用逐段 URL 编码并拒绝路径穿越。

集合 NDJSON 保留 CloudBase CLI 的扩展 JSON（EJSON）表示；BSON 数值、日期等值可能序列化成带 `$numberInt`、`$date` 等标记的对象。恢复程序需按 EJSON 解码并映射业务类型，不能把原始 NDJSON 直接当作前端 API 的普通 JSON 响应。

可读配置包括集合索引、集合权限、Storage 权限与规则，以及所有已部署云函数的详情、触发器字段和可下载代码。函数详情可能包含环境变量，因此也按私密数据保护。配置导出缺项单独记录在 `configurationErrors`，并令 `archiveComplete` 为 `false`；只要集合、对象与哈希校验完整，`verify-cloudbase-backup.mjs` 仍会以 `valid: true` 确认核心数据可供恢复。集合、对象、分页或哈希不完整会令核心备份校验失败。

输出目录结构：

```text
<timestamp>/
  manifest.json                 集合、对象、配置、计数、时间窗和完整性状态
  report.json                   聚合计数与错误摘要
  sha256.json                   所有数据、对象和配置文件的 SHA-256 与字节数
  database/collections/*.ndjson 每行一份原始集合文档
  database/...                  集合索引与权限配置
  storage/...                   按 CloudBase key 映射的完整对象
  configuration/...             Storage 与云函数配置
  functions/...                 可下载的云函数源码
```

此导出不是数据库原子快照：源环境在读取期间仍可写入。导出前后计数和对象元数据用于发现变化，但不能证明读窗口内没有等量更新。正式切换前应再次执行导出并记录截止时间。恢复时以 manifest 中的相对 `file` 路径、对象 `cloudPath` 映射和逐文件 SHA-256 为依据；失败记录在 `manifest.json` 与 `report.json` 中。

## 后端本地运行

后端目录提供 FastAPI 服务、版本化 PostgreSQL 关系表、文件访问和持久任务 worker。业务快照、任务、权益、素材与存储索引都写入类型化关系表；Extended JSON 只由离线导入器解码。运行时不再读取或写入 `cloud_documents`、`cloud_storage_objects`，成功迁移会把这两张旧表移入 `legacy_archive`。API 与 worker 共用 `DATA_DIR`，公开 `assets/` 前缀用于版本化静态资源，`users/` 源图保持私有并通过授权 URL 读取。不要把整个存储目录配置成 Web 静态目录。

使用 Python 3.14 和 PostgreSQL。建立后端环境并安装锁定依赖：

```sh
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
cp backend/.env.example backend/.env
```

在被忽略的 `backend/.env` 中将 `DATABASE_URL` 指向一个专用本地数据库，设 `APP_ENV=development`，并只在本地显式设置 `DEV_AUTH_ENABLED=true`。启动 API 和 worker 使用两个终端：

```sh
cd backend
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

```sh
cd backend
.venv/bin/python -m app.worker
```

API 的 `GET /healthz` 会通过一次数据库查询检查服务可用性。H5 可配置 `TARO_API_BASE_URL=http://127.0.0.1:8000`、`TARO_ASSET_BASE_URL=http://127.0.0.1:8000` 和一个仅供开发的 `TARO_DEV_IDENTITY`。开发身份会生成 `dev_` 开头的合成用户，不是微信登录凭据；生产构建会忽略该身份，生产后端也拒绝开启开发身份。

## 显式关系迁移

`Database.create_schema()` 只验证 Alembic schema 版本和关系表，不在服务启动时创建或转换数据。旧库迁移必须在停写窗口中显式执行；先暂停 CloudBase 快照、宠物任务与资源写入，并完成最终备份及完整性验证。所有命令在 `backend/` 目录运行：

```sh
.venv/bin/python -m app.relational_migration precheck
.venv/bin/python -m app.relational_migration migrate --writes-stopped --backup-verified
.venv/bin/python -m app.relational_migration verify
```

`precheck` 是只读操作，会读取旧文档表及 `DATA_DIR` 下的 `storage/objects/` 文件索引，只输出集合/表计数与字段级错误分类，不输出凭据、用户 ID、文档内容或文件路径。阻断诊断必须先由业务规则明确解决；不要丢弃未知字段或引用来绕过检查。`migrate` 必须同时提供 `--writes-stopped` 与 `--backup-verified`。这两个标志是操作者确认，不会替代实际停写和备份校验。

迁移在一个 PostgreSQL 事务中执行 Alembic DDL、关系数据导入、全部用户快照 DTO 语义比对、文件哈希检查、旧表归档和版本号更新。任何校验或归档步骤失败会回滚表结构、导入数据、归档移动及版本戳。成功后，旧表位于 `legacy_archive`；`verify` 从归档数据重新比较快照、任务、权益、素材、文件索引与磁盘对象。再次执行迁移会拒绝重跑。服务启动遇到未版本化旧库时会失败并要求显式迁移，不会静默建表或转换数据。

关系库后续版本使用 Alembic 的版本链。先暂停写入并验证新的关系库与 `DATA_DIR/storage/` 备份，再从 `backend/` 执行 `.venv/bin/alembic upgrade head`；不要对已迁移库重跑 legacy `migrate`。当前 head 为 `0005_play_observations`，新增独立的 [对局统计表](play-observations.md)，不从历史训练记录反推开局。0003 将定制任务的用户创建时间索引替换为 (user_id, updated_at DESC, job_id DESC)。升级前检查外部报表是否依赖原来的 created_at 排序，并为建索引预留写入暂停时间。0002 的约束仍然适用：待删除任务不占用生成队列的部分唯一索引；处于非终态且结算标记为 `reserved` 的任务必须有正数预留额。这个正数检查是单行约束；Alembic 对已有关系库的独立升级不会运行 legacy 导入预检，也不能以 DDL 表达跨行义务总和。因此每次升级前还必须单独执行只读的按账户聚合审计：统计所有非终态 `reserved` 任务（包括 `backend_managed=false` 历史任务），确认预留额均为正、账户存在且总额不超过 held；任何违规都应先暂停升级并按业务授权处理。独立版本升级保留原业务行，启动校验要求数据库已到当前 head。空库 legacy 导入和直接备份恢复则在同一事务内应用完整版本链。

原 CloudBase 备份导入由 `app.restore` 直接映射到关系表，不会写入通用 JSON 文档表。仅支持的四个业务集合及可识别字段会被导入；未知集合、字段或不合法值会停止 dry-run/restore。目标数据库和存储目录必须为空。快照以 `openid` 作为业务身份；缺失或不同的外层 `_id` 仅作历史技术元数据，备份源文件保持不变，若从旧表迁移则完整保存在归档行中。延续有效的原始任务引用；悬空宠物引用保留在 `pet_id`，只有同一所有者的宠物确实存在时才填写 `resolved_pet_id`。文件引用按原始 file ID、Storage 路径或解码后的 `cloud://` 路径解析到 `storage_objects`，同时保留原始引用值。没有任务的历史素材图片使用独立、不可变的图片版本；只在任务候选与素材引用完全一致时共享任务版本。

Task 5 的停服、最终备份、迁移、校验及服务切换命令：先完成本节 precheck，再在停写和已验证最终备份后执行上述 `migrate`，最后执行 `verify`；通过后才启动关系库版本的 API 和 worker。Task 4 只实现本地迁移能力与隔离测试；Task 5 的本地执行结果见[关系存储验收记录](relational-storage-acceptance.md)。本次没有启动生产 Compose 服务，也没有执行线上切换。

### Task 5 本地执行状态

2026-10-08 已对 loopback PostgreSQL `brain_games_local` 完成停写、只读预检、私有备份、独立恢复与迁移演练、旧服务回滚演练、本地关系迁移和 `verify`，当时的版本为 `0001_relational_storage`。恢复前后的全部业务 DTO 与文件索引均通过检查；计数和脱敏证据路径记录在[验收文档](relational-storage-acceptance.md)。新 API 已在 `127.0.0.1:8000` 健康检查通过，worker 已启动。

2026-10-09 已由普通微信开发者工具完成真实 code 登录、客户端读取/同步、首页/记录/宠物页及本地素材显示检查；方法、状态码、页面结果和脱敏证据路径见[验收文档](relational-storage-acceptance.md)。这仅证明本地客户端连接本地关系库 API。真机、生产数据库、生产 Compose、部署、平台审核和发布均未执行。

2026-10-09 的最终修复波次新增了 `0002_relational_storage_guards`，并在隔离 PostgreSQL 上验证 0001→0002 升级、空库导入、直接备份恢复和完整 backend 测试（168 项通过，无数据库用例跳过）。后续经明确授权，在新建受保护备份和 allowlisted clone 演练后，将 live `brain_games_local` 的 300 可用积分转为 held，以覆盖两项合计 600 的现存未结任务；总积分保持 4234，任务状态未变。live 随后显式升级到 `0002_relational_storage_guards`，全部关系行及 280 个存储文件在 DDL 前后保持一致，API/worker 使用相同设置重启且 API 健康检查返回 200。随后在普通微信开发者工具中完成当前 0002 客户端冷读和两次设置同步，证据及认证会话边界见[关系存储验收记录](relational-storage-acceptance.md)。本地只读审计确认 3634 available、600 held、两项未结义务合计 600。生产数据库、Compose、真机和发布不在此次本地跟进范围内。

## 备份验证与恢复

备份恢复 CLI 位于 `app.restore`。对独立空目标先验证备份，再 dry-run，最后恢复：

```sh
PYTHONPATH=backend backend/.venv/bin/python -m app.restore verify "tmp/cloudbase-export/<timestamp>"
PYTHONPATH=backend backend/.venv/bin/python -m app.restore dry-run "tmp/cloudbase-export/<timestamp>" --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
PYTHONPATH=backend backend/.venv/bin/python -m app.restore restore "tmp/cloudbase-export/<timestamp>" --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
```

恢复会拒绝包含后端记录或非空目标存储目录的目标。成功恢复后，逐集合核对文档数、身份与快照字段，并核对对象路径、文件数、字节数和 SHA-256；只看到恢复 CLI 成功不足以确认客户端引用均有效。

## Compose 部署

`compose.yaml` 启动 PostgreSQL 18、API 和独立 worker。数据库、导入文件和上传资源分别由名为 `postgres-data`、`app-data` 的 Docker 卷持久化。API 容器作为非 root 用户运行；API 与 worker 挂载同一个数据卷，worker 在 API 完成数据库初始化并通过健康检查后启动。数据库 5432 不发布到主机；API 只绑定主机回环地址的 8000 端口，供同机 HTTPS 反向代理连接。

在服务器检出代码后，复制并安全填写被忽略的后端配置：

```sh
cp backend/.env.example backend/.env
```

配置 PostgreSQL 用户、数据库和 URL 安全的高熵 `POSTGRES_PASSWORD`，以及 `WECHAT_APP_ID`、`WECHAT_APP_SECRET`、至少 32 字节的随机 `JWT_SECRET`、`PUBLIC_BASE_URL=https://api.example.cn`。可用 `openssl rand -hex 32` 生成 URL 安全的随机密码和 JWT 值；把每次生成的结果直接保存在受保护的配置文件中，不要放入仓库或日志。设置 `CORS_ALLOWED_ORIGINS` 为 H5 网站的精确 HTTPS origin 数组；只运行微信小程序时可为空数组。Compose 会强制 `APP_ENV=production`、`DEV_AUTH_ENABLED=false`、容器内数据库地址和持久数据目录。后端生产校验会拒绝弱或默认 JWT 密钥、缺失微信凭据、HTTP 或 localhost 公网地址、开发身份或通配 CORS。

由仓库根目录启动并检查：

```sh
docker compose --env-file backend/.env config
docker compose --env-file backend/.env up -d --build
docker compose --env-file backend/.env ps
curl --fail http://127.0.0.1:8000/healthz
docker compose --env-file backend/.env logs --tail=100 api worker
```

`docker compose config` prints resolved environment values. Run it only in a trusted terminal and do not save or share its output. For an initial data restore, keep the API and worker stopped until the target import has passed verification. Copy the final export to a protected server-side directory outside the repository, set `BACKUP_DIR` in the shell to that absolute directory, then run the CLI in a one-off API container so the database and file volume match the deployed services:

```sh
docker compose --env-file backend/.env build api
docker compose --env-file backend/.env up -d db
docker compose --env-file backend/.env run --rm --no-deps --user 0:0 \
  --volume "$BACKUP_DIR:/backup:ro" \
  --entrypoint sh api -c 'python -m app.restore verify /backup'
docker compose --env-file backend/.env run --rm --no-deps --user 0:0 \
  --volume "$BACKUP_DIR:/backup:ro" \
  --entrypoint sh api -c 'python -m app.restore dry-run /backup --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"'
docker compose --env-file backend/.env run --rm --no-deps --user 0:0 \
  --volume "$BACKUP_DIR:/backup:ro" \
  --entrypoint sh api -c 'python -m app.restore restore /backup --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"'
docker compose --env-file backend/.env run --rm --no-deps --user 0:0 \
  --entrypoint sh api -c 'chown -R 10001:10001 "$DATA_DIR"'
docker compose --env-file backend/.env up -d api worker
```

The protected backup uses `0700` directories and `0600` files, so the one-off containers read the read-only backup mount as root. Do not loosen permissions on the external backup. Restore creates files under the shared volume; the final one-off `chown` returns that data directory to the API/worker UID `10001` before either service starts. Review each summary before continuing. The target database and `storage/` directory must be empty; after restore, compare collection counts, user identities, snapshots, task states and object hashes before starting the public API.

配置站点 DNS 指向服务器后，在 Compose 外配置 Caddy、Nginx 或等效代理，为 API 域名签发并自动续期 TLS 证书，再将 HTTPS 请求转发到 `127.0.0.1:8000`。代理请求体上限至少设为 5 MiB，以容纳最多 4 MiB 的文件及 multipart 开销，并转发 `Authorization`、`Content-Type` 与请求体。将 `PUBLIC_BASE_URL`、小程序构建的 `TARO_API_BASE_URL` 和 `TARO_ASSET_BASE_URL` 设为对外 HTTPS 服务地址；资产 base URL 不附加 `/assets`，客户端会在其后添加版本化路径。签名素材 URL 把短期 bearer-like token 放在路径中；Uvicorn 已关闭 access log，反向代理也必须对 `/api/files/signed/` 关闭访问日志或移除完整请求路径，避免记录 token 和其中的用户/资源标识。保留代理错误日志并单独检查服务端错误，不记录该路由的完整 URL。

微信公众平台需把同一 HTTPS 域名加入 request、uploadFile 和 downloadFile 合法域名。部署在中国大陆的服务还需先满足适用的 ICP 备案要求，可参考[阿里云 ICP 备案范围说明](https://www.alibabacloud.com/help/en/icp-filing/basic-icp-service/product-overview/icp-filing-requirements-for-a-regular-website)；实际要求以服务器云服务商和主管部门当前口径为准。证书、DNS、合法域名或备案尚未就绪时，不要将小程序指向服务器的明文地址。

运营期间定期备份 PostgreSQL 与持久文件卷，并将备份存到仓库之外的受保护位置。为获得一致的数据与文件副本，先停止 API 和 worker 写入，再导出数据库和 `app-data` 中的 `storage/`；完成后启动服务并检查 `/healthz`、worker 进程状态、日志和数据库 lease 状态。worker 没有独立 HTTP health endpoint，Compose 不会把 API 的 HTTP 检查误用作 worker 健康状态。worker 重启后会重新轮询持久任务；过期 lease 在 `WORKER_LEASE_SECONDS` 到期后可重新领取，默认轮询间隔为 `WORKER_POLL_SECONDS`。不要在 worker 仍运行时手工清除任务 lease。备份保留周期、异地副本和恢复演练频率应按正式服务的运维要求配置，本 Compose 文件不会自动执行外部备份。

## 历史迁移时的最终切换与回滚

本项目的云端导出是在源环境持续可写时按分页读取，不构成原子快照。正式迁移必须安排写入暂停窗口并按以下顺序操作：

1. 记录停写时间，暂停 CloudBase 侧用户快照、宠物任务和资源写入；此时保留旧函数源码，不部署、删除或清空源环境。
2. 在写入暂停后重新导出全部集合、Storage 对象和可读取配置。运行 `verify-cloudbase-backup.mjs` 与 `app.restore verify`，检查错误清单、集合数量、对象清单和每个文件哈希。配置导出缺项必须单独列明。
3. 在空 PostgreSQL 数据库和空数据目录运行 dry-run，再恢复最终导出。逐集合核对用户身份、训练记录、宠物余额、任务状态和资源映射；抽查图片、音频与 atlas 的 HTTPS URL，以及私有用户图的授权读取。
4. 在小程序构建配置中填写新 API 与素材域名，清空 `TARO_DEV_IDENTITY`，进入 `miniprogram/` 后运行 `npm run build:weapp` 并检查构建产物不包含开发身份。完成微信合法域名配置后再通过官方发布流程切换客户端。
5. 监控 API 健康检查、worker 错误和业务同步结果。只有确认客户端请求落到新服务且无数据/文件差异后，才将切换记为完成。

若切换后需要退回旧客户端，先决定唯一权威数据源。CloudBase 与 PostgreSQL 不能无协调地同时接受写入；新后端已经接受的写入必须先保存并迁移或对账，不能单纯恢复旧客户端就假设数据一致。旧 cloudfunctions 目录可供回滚实现参考，但本文不提供把切换后 PostgreSQL 增量反向写回 CloudBase 的工具。

### 本地关系库预切换备份和回滚

以下流程用于本地专用 PostgreSQL 和本地进程。**主备份必须在关系迁移前制作**，内容是旧版关系型文档表和 `DATA_DIR/storage/`。迁移后的 `verify` 不能代替这份源数据备份。先在受保护的 shell 环境配置 `BACKUP_DIR`（仓库外目录，或仓库内已 Git 忽略且权限受限的新目录；本次使用 `tmp/relational-storage-acceptance/`）、`DATA_DIR`（API/worker 使用的绝对目录）、`LEGACY_DATABASE_URL`、`PGHOST`、`PGPORT`、`PGUSER`、`PGDATABASE`（旧源库）和权限为 `0600` 的 `PGPASSFILE`。另为 Python CLI 设置 `DATABASE_URL` 时，通过受保护的环境注入，不要把凭证写进命令参数、终端输出或 shell 历史。不要用 `source` 加载私有环境文件。

先停止本地 API 和 worker 写入（各自前台终端按 Ctrl-C；Compose 实例使用 `docker compose --env-file backend/.env stop api worker`）。在仓库根目录先运行只读源数据预检，再导出 PostgreSQL 与文件：

```sh
set -eu
umask 077
: "${REPOSITORY_ROOT:?set the brain-games repository path}"
: "${BACKUP_DIR:?set a protected repository-external or Git-ignored backup directory}"
: "${DATA_DIR:?set the service DATA_DIR}"
: "${LEGACY_DATABASE_URL:?inject the legacy PostgreSQL URL through a protected environment}"
: "${PGHOST:?set the local PostgreSQL host}"
: "${PGPORT:?set the local PostgreSQL port}"
: "${PGUSER:?set the local PostgreSQL role}"
: "${PGDATABASE:?set the legacy source database name}"
: "${PGPASSFILE:?set a protected libpq password file}"
mkdir -m 700 "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cd "$REPOSITORY_ROOT/backend"
DATABASE_URL="$LEGACY_DATABASE_URL" DATA_DIR="$DATA_DIR" .venv/bin/python -m app.relational_migration precheck
pg_dump --format=custom --no-owner --no-acl --file="$BACKUP_DIR/pre-migration-legacy.dump"
tar -cf "$BACKUP_DIR/pre-migration-storage.tar" -C "$DATA_DIR" storage
chmod 600 "$BACKUP_DIR/pre-migration-legacy.dump" "$BACKUP_DIR/pre-migration-storage.tar"
shasum -a 256 "$BACKUP_DIR/pre-migration-legacy.dump" "$BACKUP_DIR/pre-migration-storage.tar" > "$BACKUP_DIR/SHA256SUMS"
chmod 600 "$BACKUP_DIR/SHA256SUMS"
(cd "$BACKUP_DIR" && shasum -a 256 -c SHA256SUMS)
pg_restore --list "$BACKUP_DIR/pre-migration-legacy.dump" > /dev/null
```

将这份备份恢复到**独立的空演练库和新文件目录**，再运行同一个只读 `precheck`，确认备份可读取、文件清单和哈希一致。`REHEARSAL_DATABASE_URL` 必须指向刚创建的 `REHEARSAL_DATABASE_NAME`；`REHEARSAL_DATA_DIR` 必须是新的空绝对目录。此处 `PG*` 变量仍连接同一台本地 PostgreSQL 主机，密码继续通过 `PGPASSFILE` 提供：

```sh
set -eu
: "${REHEARSAL_DATABASE_NAME:?set a new, isolated rehearsal database name}"
: "${REHEARSAL_DATABASE_URL:?inject the rehearsal database URL privately}"
: "${REHEARSAL_DATA_DIR:?set a new, empty rehearsal data directory}"
PGDATABASE=postgres createdb --maintenance-db=postgres --owner="$PGUSER" "$REHEARSAL_DATABASE_NAME"
PGDATABASE="$REHEARSAL_DATABASE_NAME" pg_restore --exit-on-error --no-owner --no-acl \
  --dbname="$REHEARSAL_DATABASE_NAME" "$BACKUP_DIR/pre-migration-legacy.dump"
mkdir -m 700 "$REHEARSAL_DATA_DIR"
tar -xf "$BACKUP_DIR/pre-migration-storage.tar" -C "$REHEARSAL_DATA_DIR"
cd "$REPOSITORY_ROOT/backend"
DATABASE_URL="$REHEARSAL_DATABASE_URL" DATA_DIR="$REHEARSAL_DATA_DIR" \
  .venv/bin/python -m app.relational_migration precheck
```

Task 5 还必须在这份独立演练库上核验回滚服务版本。兼容旧服务已核对为提交 `e086a699b316e6418606fc656691871dbe9954a3`：该版本的快照、worker 和文件代码读取 `cloud_documents` / `cloud_storage_objects`，而 `5026edf` 已切换到新关系模型，不能用于恢复旧版文档表。把旧服务导出到新的独立目录，在第二个终端以演练库和演练文件目录启动 API，并检查健康端点；不要把这些环境变量指向源库或迁移后的库：

```sh
set -eu
: "${REPOSITORY_ROOT:?set the brain-games repository path}"
: "${REHEARSAL_OLD_RELEASE_DIR:?set a new directory for the compatible old service export}"
: "${ROLLBACK_VENV:?set the compatible old service virtual environment}"
: "${REHEARSAL_DATABASE_URL:?inject the rehearsal database URL privately in this terminal}"
: "${REHEARSAL_DATA_DIR:?set the rehearsal data directory in this terminal}"
OLD_BACKEND_COMMIT=e086a699b316e6418606fc656691871dbe9954a3
mkdir -m 700 "$REHEARSAL_OLD_RELEASE_DIR"
git -C "$REPOSITORY_ROOT" archive --format=tar "$OLD_BACKEND_COMMIT" backend \
  | tar -xf - -C "$REHEARSAL_OLD_RELEASE_DIR"
cd "$REHEARSAL_OLD_RELEASE_DIR/backend"
APP_ENV=development DATABASE_URL="$REHEARSAL_DATABASE_URL" DATA_DIR="$REHEARSAL_DATA_DIR" \
  "$ROLLBACK_VENV/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8011 --no-access-log
```

```sh
curl --fail --silent --show-error http://127.0.0.1:8011/healthz > /dev/null
```

停止演练 API 后保存源备份及演练结果。Task 5 已在真实本地迁移前确认迁移前备份可独立恢复、文件哈希与只读预检通过，且导出的旧版本能在演练副本上启动。旧 worker 会领取可处理任务；本次未在演练中启动 worker。不要在真实源库上执行这段恢复流程。

若迁移事务失败，DDL、数据和归档移动会在 PostgreSQL 内回滚；保持服务停止，检查旧表仍在且迁移版本未写入，再启动与旧表兼容的服务版本。事务失败时不需要将备份覆盖回源库。

若迁移已提交并发生客户端切换，先停止 API/worker 写入。将当前关系库和文件另存为单独的切换后证据，并先导出、核对和对账切换后的新增写入；不能直接恢复旧备份并丢弃这些数据。此时先把受保护环境中的 `PGDATABASE` 和 Python `DATABASE_URL` 指向当前关系库，确认 `DATA_DIR` 是当前服务目录，再执行：

```sh
set -eu
umask 077
: "${POST_SWITCH_DIR:?set a separate protected directory outside the repository}"
mkdir -m 700 -p "$POST_SWITCH_DIR"
pg_dump --format=custom --no-owner --no-acl --file="$POST_SWITCH_DIR/post-switch-relational.dump"
tar -cf "$POST_SWITCH_DIR/post-switch-storage.tar" -C "$DATA_DIR" storage
chmod 600 "$POST_SWITCH_DIR/post-switch-relational.dump" "$POST_SWITCH_DIR/post-switch-storage.tar"
shasum -a 256 "$POST_SWITCH_DIR/post-switch-relational.dump" "$POST_SWITCH_DIR/post-switch-storage.tar" > "$POST_SWITCH_DIR/SHA256SUMS"
chmod 600 "$POST_SWITCH_DIR/SHA256SUMS"
(cd "$POST_SWITCH_DIR" && shasum -a 256 -c SHA256SUMS)
```

完成对账后，在同一台本地 PostgreSQL 主机创建新的空回滚库，把迁移前旧库和文件恢复到该隔离目标。以下使用已在独立恢复演练中核验的旧服务提交 `e086a699b316e6418606fc656691871dbe9954a3`；若实际部署记录指定另一兼容提交，应先对该提交执行同样的演练。用 `git archive` 导出旧代码，不要重置或切换当前工作区。`ROLLBACK_RELEASE_DIR`、`ROLLBACK_DATABASE_NAME`、`ROLLBACK_DATA_DIR` 都必须是专用的新目标；保留当前关系库和切换后备份，直到回滚与对账完成。

```sh
set -eu
umask 077
: "${REPOSITORY_ROOT:?set the brain-games repository path}"
: "${ROLLBACK_RELEASE_DIR:?set a new directory for the old service export}"
: "${ROLLBACK_DATABASE_NAME:?set a new, empty rollback database name}"
: "${ROLLBACK_DATABASE_URL:?inject the rollback database URL privately}"
: "${ROLLBACK_DATA_DIR:?set a new rollback data directory}"
: "${ROLLBACK_VENV:?set the compatible old service virtual environment}"
: "${PGUSER:?set the local PostgreSQL role}"
OLD_BACKEND_COMMIT=e086a699b316e6418606fc656691871dbe9954a3
mkdir -m 700 "$ROLLBACK_RELEASE_DIR"
git -C "$REPOSITORY_ROOT" archive --format=tar "$OLD_BACKEND_COMMIT" backend \
  | tar -xf - -C "$ROLLBACK_RELEASE_DIR"
PGDATABASE=postgres createdb --maintenance-db=postgres --owner="$PGUSER" "$ROLLBACK_DATABASE_NAME"
PGDATABASE="$ROLLBACK_DATABASE_NAME" pg_restore --exit-on-error --no-owner --no-acl \
  --dbname="$ROLLBACK_DATABASE_NAME" "$BACKUP_DIR/pre-migration-legacy.dump"
mkdir -m 700 "$ROLLBACK_DATA_DIR"
tar -xf "$BACKUP_DIR/pre-migration-storage.tar" -C "$ROLLBACK_DATA_DIR"
cd "$REPOSITORY_ROOT/backend"
DATABASE_URL="$ROLLBACK_DATABASE_URL" DATA_DIR="$ROLLBACK_DATA_DIR" \
  .venv/bin/python -m app.relational_migration precheck
```

旧服务需使用独立、兼容该旧提交的 Python 环境。将其 `DATABASE_URL` 安全配置为新的回滚库，将 `DATA_DIR` 配置为新的回滚文件目录，然后在两个终端分别从导出的旧版本启动 API 和 worker：

```sh
cd "$ROLLBACK_RELEASE_DIR/backend"
DATABASE_URL="$ROLLBACK_DATABASE_URL" DATA_DIR="$ROLLBACK_DATA_DIR" \
  "$ROLLBACK_VENV/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

```sh
cd "$ROLLBACK_RELEASE_DIR/backend"
DATABASE_URL="$ROLLBACK_DATABASE_URL" DATA_DIR="$ROLLBACK_DATA_DIR" \
  "$ROLLBACK_VENV/bin/python" -m app.worker
```

不要在恢复出的旧版文档表上启动新关系库运行时。旧客户端或旧服务回滚后仍须按对账结果处理切换后新增数据；此流程不会把新关系库数据自动反向写入旧数据源。

## 0004 账户、宠物与文件维护

沿用上面的停写、备份及预留审计步骤。在 backend 目录运行 `.venv/bin/alembic upgrade head`，再启动匹配的 API 和 worker。0004 需要建表和创建触发器权限。首次升级为每个账户记录期初余额，包括可用和预留部分。升级后以下对账查询应返回零行。

```sql
SELECT a.user_id FROM pet_accounts a
LEFT JOIN points_ledger l ON l.user_id = a.user_id
GROUP BY a.user_id, a.balance, a.reserved_balance
HAVING sum(l.delta) IS DISTINCT FROM a.balance
    OR sum(l.reserved_delta) IS DISTINCT FROM a.reserved_balance;
```

执行 `SELECT count(*) FROM pets WHERE legacy_values` 查看历史例外数量。保留旧状态、越界饥饿值、低于 1 的等级和负经验值。客户端只可原值回传或改到合法范围，修复后自动取消例外。旧备份导入沿用相同标记。训练记录仍按完整快照同步，按用户和记录 ID 更新，快照中缺少的记录在通过原防误删校验后移除。

回退到 0003 会删除流水和例外标记，保留账户余额与宠物原值。回退前停写并备份整个库以保存流水，重新升级仅能重建期初值。旧版 CloudBase 快照也无法恢复逐笔流水。

### 文件审计

在 backend 目录运行 `.venv/bin/python -m app.storage_audit`。missing 表示映射缺文件，unmapped 表示文件缺映射，unreferenced 表示用户目录下未发现引用的映射，unsafe 表示异常路径。报告包含私有路径，请限制访问。映射异常及未引用映射仅报告，需结合备份复核。

暂停 API 和 worker 并确认数据库与 DATA_DIR 配对后，可运行 `.venv/bin/python -m app.storage_audit --quarantine`。只隔离已删除任务 source 或 candidates 下超过七天、无映射且无已知引用的普通文件。每次生成独立的 DATA_DIR/quarantine-* 目录，保留原相对路径。恢复时停写，将隔离目录内的 storage 子树按原路径移回 DATA_DIR，遇到同名文件先核对，禁止覆盖。文件移动不随数据库事务回滚，若中断请检查隔离目录并重新审计。隔离仍占磁盘空间，确认备份和保留期后由运维清理。
