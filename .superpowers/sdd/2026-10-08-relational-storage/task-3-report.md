# Task 3: Relational custom-pet API and worker

## Result

Custom-pet routes and worker persistence now use typed PostgreSQL rows for jobs, entitlements, assets, image versions, storage objects, accounts, and snapshots. The API preserves its existing request and response formats. No `CloudDocument` or `CloudStorageObject` access remains in the custom-pet API or worker.

Repository interfaces added in `backend/app/custom_pet_repository.py`:

- `get_owned_job(session, openid, job_id, *, lock=False)`
- `job_to_dto(session, job)`
- `get_or_create_image_version(session, job, version)`
- `image_version_files(version)`

Repository helpers flush when necessary and leave transaction ownership to their callers.

## Locking and lifecycle

Each write path takes the owner row’s exclusive lock before loading the shared snapshot or locking a job row. Worker claim, lease renewal, candidate persistence, preview settlement, failure settlement, cancellation checks, and deletion follow the same owner-then-job order. This serializes owner writes and avoids upgrading a shared snapshot lock while holding a job lock.

Upload intent creates a typed `object_path`, an aware expiry, and `upload_intent` status/step. Upload records the source object and `source_file_id` but keeps that state. Submit validates the actual object, path, size, and file hash before atomically reserving 300 points, updating entitlement, and moving the job to `uploaded`. Reservation remains separate from available balance; cancellation or permanent worker failure refunds once. The account schema permits independently bounded available and reserved balances, and finite-value checks reject NaN and infinities for `reserved_points`.

Image versions store partial mood mappings as generation progresses. Adoption validates all four files against their expected object paths, storage rows, hashes, and PNG format, then points the asset and job at the same immutable version. Reroll creates a new version and retains the old pointer for rollback; a later task’s reroll does not change an already-adopted asset’s version. Failed rerolls restore a complete prior preview. Deleting a pet clears `resolved_pet_id` and preserves the raw historical `pet_id`. Unresolved historical file references remain intact and produce no signed URL.

## Tests and verification

The repository tests first failed during collection because `app.custom_pet_repository` did not exist. After implementation, focused tests exercise version sharing, real adoption and reroll routes, worker rollback, storage lifecycle, refunds, retries, leases, cancellation races, file integrity, and schema constraints. A worker test exposed an omitted owner ID in the relational DTO; adding it restored the worker’s owner/path validation.

From `backend/`, a Python wrapper read the private test URL without printing it, verified that its host was loopback and its database name matched `cici_migration_test*`, and passed it through the child environment. The required focused suite plus relational schema checks passed:

```text
.venv/bin/python -m pytest tests/test_custom_pet_image_versions.py tests/test_custom_pets.py tests/test_worker.py tests/test_transactions.py tests/test_relational_schema.py -q --tb=short
44 passed in 3.67s
```

Worker lease and rollback coverage maps to these named tests:

- `test_worker_ignores_unexpired_lease_and_never_repeats_external_generation` proves an active lease blocks a second claim.
- `test_expired_worker_lease_is_taken_over_with_a_new_token` captures the in-flight claim and proves its token differs from the expired token.
- `test_worker_renews_lease_before_external_generation` captures the post-claim deadline, blocks the provider, then proves a later deadline was persisted with the same claim token before external generation.
- `test_two_workers_claim_the_same_persisted_job_once` exercises concurrent claims; `test_cancelling_during_provider_call_refunds_once_without_reviving_job` checks cancellation and verifies the stale worker does not write generated files back.
- `test_worker_retries_same_mood_key_after_response_storage_failure` verifies idempotent same-mood retry; `test_exhausted_temporary_retries_refund_exactly_once` covers retry exhaustion and settlement.
- `test_reroll_worker_failure_restores_previous_version_and_preview` runs the real reroll route and worker failure path, then asserts the prior complete version is restored.

Additional checks passed:

```text
.venv/bin/python -m compileall -q app/custom_pet_repository.py app/custom_pets.py app/worker.py tests/conftest.py tests/test_custom_pet_image_versions.py tests/test_custom_pets.py tests/test_relational_schema.py tests/test_worker.py
git diff --check
```

No live AI provider, cloud storage, production database, or deployment was used. There are no known implementation concerns from the focused suite.

## Review round 1

Addressed all three Important findings from `task-3-review.md`:

- Expired `upload_intent` rows are changed to historical `cancelled` rows inside the owner-locked creation transaction before the replacement is inserted. The row remains for history and no longer collides with the active-job partial unique index. `test_expired_upload_intent_is_retired_before_replacement` exercises the real API against that PostgreSQL index.
- Deletion now resolves candidate versions against every remaining asset/job version reference and preserves raw file refs and source-file references. It removes an independent historical version only when no other job or live asset uses it. Storage objects are deleted only after surviving version/storage references are checked and all database deletions flush successfully; physical unlink happens afterward while the owner/job transaction remains locked. `test_delete_removes_independent_historical_asset_version_before_storage_rows` covers orphan cleanup, and `test_delete_preserves_shared_historical_version_and_live_asset_files` confirms a shared live asset retains its version, raw file ref, storage row, and physical file.
- Worker selection now filters status, backend ownership (except deletion), lease expiry, and retry eligibility in SQL. It locks at most one candidate owner using `FOR UPDATE ... SKIP LOCKED`, then takes/reasserts the owner lock before the job row lock and revalidates all eligibility predicates. `test_worker_skips_locked_ineligible_owner_and_sql_filters_lease_retry_backend` holds the first ineligible owner and a second otherwise-eligible owner locked, places future retry/lease and imported jobs ahead of a ready job, and checks the ready job completes without waiting.

The four new regressions failed before the fixes: the real upload-intent route returned 500; both historical-version deletion cases remained in retry state; and worker selection timed out behind the locked first owner. After the fixes, the required API, worker, transaction, and schema suite passed:

```text
.venv/bin/python -m pytest tests/test_custom_pet_image_versions.py tests/test_custom_pets.py tests/test_worker.py tests/test_transactions.py tests/test_relational_schema.py -q --tb=short
48 passed in 5.23s
```

As in the earlier run, this command was invoked through a Python wrapper from `backend/` that privately reads and validates the loopback `cici_migration_test*` URL, sets `TEST_DATABASE_URL`, and never prints the URL. The test engine uses `hide_parameters=True`.

The separate Minor note about advancing the snapshot timestamp on refunds remains for final triage; it was outside this three-finding fix round.

## Review round 2

Fixed the remaining Important deletion bug in `backend/app/worker.py`: retained raw file refs and storage-object IDs are now collected by slicing each surviving image-version row, not by slicing the result list. The query orders versions by ID so the scan order is deterministic. The new real-database regression creates five surviving historical versions and a later live asset whose raw-only idle reference points at the deleting job's object path; it confirms the live version and asset, raw reference, storage row, and physical file all remain. Its fixture also verifies the selected IDs are in the expected explicit order.

The regression was RED before the implementation change:

```text
.venv/bin/python -m pytest tests/test_worker.py::test_delete_preserves_later_raw_only_reference_across_all_historical_versions -q --tb=short
FAILED: assert paths[1].is_file() (1 failed in 0.25s)
```

After the fix, that focused test passed:

```text
.venv/bin/python -m pytest tests/test_worker.py::test_delete_preserves_later_raw_only_reference_across_all_historical_versions -q --tb=short
1 passed in 0.25s
```

The required Task 3 regression suite passed:

```text
.venv/bin/python -m pytest tests/test_custom_pet_image_versions.py tests/test_custom_pets.py tests/test_worker.py tests/test_transactions.py tests/test_relational_schema.py -q --tb=short
49 passed in 4.48s
```

Each pytest command was launched from `backend/` through a Python wrapper that read `.superpowers/sdd/2026-10-08-relational-storage/test-database-url` with `Path`, verified loopback host and the `cici_migration_test*` database name, then set `TEST_DATABASE_URL` in the subprocess environment without printing the URL. Also passed `python -m compileall` for the backend custom-pet modules and tests, and `git diff --check`. No live provider, cloud storage, production database, or deployment was used. The deferred snapshot timestamp refund note remains for final triage.
