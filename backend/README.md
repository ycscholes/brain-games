# FastAPI backend

This service keeps all imported CloudBase collections as original JSON documents in PostgreSQL. Snapshot endpoints use the authenticated OpenID as their only user key. They decode supported Mongo Extended JSON numeric and date wrappers for the business response while leaving imported documents available in their original form.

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
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The health endpoint is `GET /healthz`. `DEV_AUTH_ENABLED=true` enables the local-only `POST /api/auth/login` request `{ "devIdentity": "local-user" }`; this creates an explicitly synthetic `dev_...` identity and does not validate a WeChat account. Production refuses this setting. For WeChat login, the mini program sends its one-time `Taro.login()` code to `POST /api/auth/login` as `{ "code": "..." }`. The server exchanges it with `jscode2session` using its environment credentials and returns `{ "openid", "accessToken", "expiresIn" }`. Keep `WECHAT_APP_SECRET` server-side.

Authenticated snapshot routes are `GET /api/user-data` → `{ "snapshot": object | null }` and `POST /api/user-data` with `{ "snapshot": object }` → `{ "updatedAt": string }`. A deliberate clear must additionally set `action` to `clearProductData` and `confirmDestructiveSync` to `true`. The API ignores any OpenID supplied in a login body and replaces the snapshot's OpenID with the authenticated token subject.

Configure `CORS_ALLOWED_ORIGINS` as a JSON string array for local H5 development. Production settings require PostgreSQL, a strong `JWT_SECRET`, the matching WeChat AppID and AppSecret, an HTTPS `PUBLIC_BASE_URL`, and no wildcard CORS origin. `DATA_DIR` must be a persistent server directory. Restored objects are private files under `DATA_DIR/storage/objects/` with restrictive permissions; do not expose that directory through a static web server.

## Backup verification and restore

Run the CLI from the repository root:

```sh
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py verify tmp/cloudbase-export/<backup>
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py dry-run tmp/cloudbase-export/<backup> --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
backend/.venv/bin/python backend/scripts/restore_cloudbase_backup.py restore tmp/cloudbase-export/<backup> --database-url "$DATABASE_URL" --data-dir "$DATA_DIR"
```

Verification checks every SHA-256-listed file, the collection and storage inventories, document counts, object status, and the hash totals. Configuration-export gaps are reported as warnings when the collection and storage backup is complete. Restore refuses a database containing rows or a non-empty storage directory. Original documents retain their `_id` and OpenID values; storage keys are mapped by their original CloudBase path.

Run the backend tests with an isolated loopback PostgreSQL database whose name starts with `cici_migration_test`:

```sh
cd backend
TEST_DATABASE_URL='postgresql+psycopg://...@127.0.0.1:5432/cici_migration_test_local' .venv/bin/pytest -q
```
