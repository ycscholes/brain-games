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
