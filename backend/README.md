# FastAPI backend

This service stores users, snapshots, custom-pet tasks, entitlements, assets, and storage metadata in versioned PostgreSQL relational tables. CloudBase Extended JSON is decoded only by the offline import path; runtime API and worker code do not read the legacy document tables. Static files under the `assets/` prefix are public; files under `users/` remain private and require owner authorization or an expiring signed URL.

Production runs on Alibaba Cloud ECS. Nginx serves versioned public files under `/assets/` directly from `/var/www/bg-static/assets/`. Use the [ECS asset publishing guide](../asset-backups/aliyun-images/README.md). The offline restore commands below are for historical imports only.

## Local setup

Create a Python 3.14 virtual environment, install the pinned development dependencies, and copy `.env.example` to `.env`. Set `DATABASE_URL` to a dedicated PostgreSQL database you control. Do not point the test suite at an application or production database: its fixture only accepts loopback databases named `cici_migration_test` or `cici_migration_test_*` and clears the backend tables before each test.

From the repository root:

```sh
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
cp backend/.env.example backend/.env
```

Set a local PostgreSQL connection in `backend/.env`, then start the API:

```sh
cd backend
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

The health endpoint is `GET /healthz`. `DEV_AUTH_ENABLED=true` enables the local-only `POST /api/auth/login` request `{ "devIdentity": "local-user" }`; this creates an explicitly synthetic `dev_...` identity and does not validate a WeChat account. Production refuses this setting. For WeChat login, the mini program sends its one-time `Taro.login()` code to `POST /api/auth/login` as `{ "code": "..." }`. The server exchanges it with `jscode2session` using its environment credentials and returns `{ "openid", "accessToken", "expiresIn" }`. Keep `WECHAT_APP_SECRET` server-side.

Run the persistent custom-pet task worker in a second terminal:

```sh
cd backend
.venv/bin/python -m app.worker
```

The API and worker must use the same `DATABASE_URL` and persistent `DATA_DIR`. When no external AI provider is configured, new image-generation requests return HTTP 503 before reserving points; stored pet previews, adoption and cancellation continue to work.

To enable generation, set `AI_PROVIDER_URL` and `AI_PROVIDER_TOKEN` together. The worker makes one mood request at a time, validates each full 768 × 768 RGBA PNG, and resumes from PostgreSQL-backed task state. Keep `WORKER_LEASE_SECONDS` at least 30 seconds longer than `AI_PROVIDER_TIMEOUT_SECONDS`. The provider must honor the stable request idempotency key to deduplicate retries and billing; exactly-once external billing cannot be guaranteed without that provider behavior. See the [AI provider contract](AI_PROVIDER_CONTRACT.md) before connecting a paid provider. The AI and WeChat HTTP clients do not inherit shell proxy environment variables, so the host must allow direct outbound HTTPS to those configured services.

Authenticated snapshot routes are `GET /api/user-data` → `{ "snapshot": object | null }` and `POST /api/user-data` with `{ "snapshot": object }` → `{ "updatedAt": string }`. A deliberate clear must additionally set `action` to `clearProductData` and `confirmDestructiveSync` to `true`. The API ignores any OpenID supplied in a login body and replaces the snapshot's OpenID with the authenticated token subject.

Configure `CORS_ALLOWED_ORIGINS` as a JSON string array for local H5 development. Production settings require PostgreSQL, a strong `JWT_SECRET`, the matching WeChat AppID and AppSecret, an HTTPS `PUBLIC_BASE_URL` with a public host, and no wildcard CORS origin. `DATA_DIR` must be a persistent server directory. Restored objects live under `DATA_DIR/storage/objects/`; serve only the public `assets/` route and never expose the storage directory itself. User uploads use restrictive permissions and owner checks.

## Relational schema migration

`Database.create_schema()` validates the Alembic version and required tables; startup never creates or converts a schema. For an existing CloudBase-backed database, stop all old writers and verify a fresh backup before running the explicit migration. From `backend/`:

```sh
.venv/bin/python -m app.relational_migration precheck
.venv/bin/python -m app.relational_migration migrate --writes-stopped --backup-verified
.venv/bin/python -m app.relational_migration verify
```

`precheck` reads the legacy tables and indexed files, then prints aggregate counts and safe field diagnostics. Resolve every blocking diagnostic before migrating; do not drop fields or collections to make the check pass. The two `migrate` flags are operator confirmations: use them only after legacy writes are stopped and the final backup has passed verification. The migration applies Alembic DDL, imports and compares relational DTOs and files, moves both old tables to `legacy_archive`, and commits the version stamp in one database transaction. A failed step rolls back the DDL, imported rows, archive move, and Alembic version together. `verify` compares the relational rows and files with the archived source. A migrated database refuses a second migration.

The current schema head is `0005_play_observations`. It adds the write-only gameplay event endpoint and [private experience reports](../docs/play-observations.md). Revision 0004 records opening balances and account changes and preserves historical pet values. Revision 0003 replaces the per-user task creation index with a latest-task ordering index. Revision 0002 lets queued `deleting` jobs coexist with a new active generation job and requires a positive reserved amount for every nonterminal job marked `reserved`. For an already-relational database, stop writers and verify a fresh database and storage backup before applying later revisions with `.venv/bin/alembic upgrade head`; do not rerun the legacy `migrate` command. Empty legacy imports and direct backup restores apply the complete Alembic chain atomically. Startup requires the current schema head.

## Backup verification and restore

Run the CLI from the repository root:

```sh
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py verify tmp/cloudbase-export/<backup>
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py dry-run tmp/cloudbase-export/<backup> --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py restore tmp/cloudbase-export/<backup> --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
```

Verification checks every SHA-256-listed file, the collection and storage inventories, document counts, object status, and the hash totals. Configuration-export gaps are reported as warnings when the collection and storage backup is complete. Restore refuses a database containing rows, unarchived legacy tables, or a non-empty storage directory. It maps the supported CloudBase collections straight into the relational tables, preserves source IDs and unresolved historical references, and maps storage keys by their original CloudBase path. Unknown collections or fields stop restore with an error instead of falling back to a generic document table.

Run the backend tests with an isolated loopback PostgreSQL database whose name starts with `cici_migration_test`:

```sh
cd backend
TEST_DATABASE_URL='postgresql+psycopg://...@127.0.0.1:5432/cici_migration_test_local' .venv/bin/pytest -q
```

## Docker Compose deployment

The repository-root `compose.yaml` starts PostgreSQL 18, the API, and the separate worker. `postgres-data` persists PostgreSQL files; `app-data` is shared by the API and worker for restored objects and private uploads. Only the API binds to host loopback on port 8000. The database port is internal to Compose.

On a server, copy `backend/.env.example` to `backend/.env` and replace every placeholder. Generate a URL-safe database password and JWT key with `openssl rand -hex 32`. Set the production WeChat AppID and AppSecret, a public HTTPS `PUBLIC_BASE_URL`, and exact H5 origins in `CORS_ALLOWED_ORIGINS`. Do not enable development identity in production. Compose forces `APP_ENV=production`, sets the container database URL and persistent data path, and the backend rejects invalid production credentials and origins.

Run these commands from the repository root:

```sh
docker compose --env-file backend/.env config
docker compose --env-file backend/.env up -d --build
docker compose --env-file backend/.env ps
curl --fail http://127.0.0.1:8000/healthz
docker compose --env-file backend/.env logs --tail=100 api worker
```

Put a Caddy, Nginx, or equivalent HTTPS reverse proxy outside Compose. Point DNS at the server, issue and renew a TLS certificate, and proxy the public API host to `127.0.0.1:8000`. Allow at least 4 MiB request bodies for image uploads. Set both client base URLs to the external HTTPS origin; the client appends `/assets/...` to the asset base URL. Register the HTTPS host as the WeChat request, uploadFile, and downloadFile legal domain. Mainland deployments must meet applicable ICP filing requirements.

The worker has no HTTP health endpoint. Monitor its process state, logs, and task lease recovery separately from the API's database-backed `/healthz` check. Back up the PostgreSQL volume and `app-data/storage` to a protected location outside the repository; this Compose file does not create off-host backups. The full final-export, restore, cutover, and data-aware rollback sequence is in [`docs/backend-migration.md`](../docs/backend-migration.md).
