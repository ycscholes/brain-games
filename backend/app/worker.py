from __future__ import annotations

from datetime import UTC, datetime, timedelta
import hashlib
import os
from pathlib import Path
import tempfile
import time
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app import ai_provider
from app.db import CloudDocument, CloudStorageObject, Database, decode_cloudbase_json
from app.files import (
    _decode_cloudbase_file_id,
    _encoded_object_relative_path,
    _find_storage_object,
    _resolve_storage_file,
    validate_generated_png,
    validate_image,
)
from app.snapshots import SNAPSHOT_COLLECTION, _document_lock


JOB_COLLECTION = "custom_pet_jobs"
ENTITLEMENT_COLLECTION = "custom_pet_entitlements"
ASSET_COLLECTION = "custom_pet_assets"
CUSTOM_PET_PRICE = 300
MOODS = ("idle", "feed", "cuddle", "hungry")
ACTIVE_WORK_STATUSES = {
    "uploaded", "analyzing", "generating_idle", "generating_variants", "validating", "rerolling", "deleting",
}
MAX_ATTEMPTS = 3


class WorkerClaimLost(Exception):
    pass


class WorkerJobCancelled(Exception):
    pass


class ConfiguredProvider:
    def __init__(self, settings: Any) -> None:
        self.settings = settings

    def generate_images(self, **request: Any) -> dict[str, bytes]:
        return ai_provider.generate_images(self.settings, **request)


def _session_factory(database: Any) -> Any:
    if isinstance(database, Database):
        return database.session_factory
    if isinstance(database, sessionmaker):
        return database
    if isinstance(database, Engine):
        return sessionmaker(bind=database, expire_on_commit=False)
    if callable(database):
        return database
    raise TypeError("worker requires a Database, PostgreSQL Engine, or SQLAlchemy session factory")


def _as_utc(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


def _task_document(session: Session, job_id: str, *, lock: bool = False) -> tuple[CloudDocument | None, dict[str, Any] | None]:
    query = select(CloudDocument).where(
        CloudDocument.collection_name == JOB_COLLECTION,
        CloudDocument.document_id == job_id,
    )
    if lock:
        query = query.with_for_update()
    record = session.scalar(query)
    if not record:
        return None, None
    payload = decode_cloudbase_json(record.payload)
    return record, payload if isinstance(payload, dict) else None


def _task_owner(session_factory: Any, job_id: str) -> str | None:
    with session_factory() as session:
        _, task = _task_document(session, job_id)
        owner_id = task.get("ownerId") if task else None
        return owner_id if isinstance(owner_id, str) and owner_id else None


def _claim_next_job(
    session_factory: Any,
    settings: Any,
    *,
    now: datetime,
    allow_generation: bool,
) -> tuple[str, str] | None:
    allowed = ACTIVE_WORK_STATUSES if allow_generation else {"deleting"}
    lease_seconds = int(getattr(settings, "worker_lease_seconds", 360))
    with session_factory() as session, session.begin():
        query = (
            select(CloudDocument)
            .where(CloudDocument.collection_name == JOB_COLLECTION)
            .order_by(CloudDocument.document_id)
            .with_for_update(skip_locked=True)
        )
        for record in session.scalars(query):
            task = decode_cloudbase_json(record.payload)
            if not isinstance(task, dict) or task.get("status") not in allowed:
                continue
            if task.get("status") != "deleting" and task.get("backendManaged") is not True:
                continue
            lease_expiry = _as_utc(task.get("workerLockUntil"))
            if lease_expiry is not None and lease_expiry > now:
                continue
            retry_after = _as_utc(task.get("retryAfter"))
            if retry_after is not None and retry_after > now:
                continue
            token = uuid.uuid4().hex
            task.update({
                "workerLockToken": token,
                "workerLockUntil": (now + timedelta(seconds=lease_seconds)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                "updatedAt": now.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            })
            record.payload = task
            session.flush()
            return str(task.get("jobId") or record.document_id), token
    return None


def _update_claimed_task(
    session_factory: Any,
    job_id: str,
    token: str,
    updates: dict[str, Any],
    *,
    settings: Any | None = None,
) -> dict[str, Any]:
    with session_factory() as session, session.begin():
        record, task = _task_document(session, job_id, lock=True)
        if not task:
            raise WorkerClaimLost("task disappeared")
        if task.get("status") == "cancelled":
            raise WorkerJobCancelled()
        if task.get("workerLockToken") != token or task.get("status") == "deleting":
            raise WorkerClaimLost("worker lease is no longer current")
        task.update(updates)
        now = datetime.now(UTC)
        task["workerLockUntil"] = (
            now + timedelta(seconds=int(getattr(settings, "worker_lease_seconds", 360)))
        ).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        task["updatedAt"] = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        record.payload = task
        session.flush()
        return task


def _release_worker_lock(session_factory: Any, job_id: str, token: str) -> None:
    with session_factory() as session, session.begin():
        record, task = _task_document(session, job_id, lock=True)
        if not record or not task or task.get("workerLockToken") != token:
            return
        task["workerLockToken"] = None
        task["workerLockUntil"] = None
        task["updatedAt"] = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        record.payload = task


def _read_cloud_file(session_factory: Any, settings: Any, file_id: str, *, owner_id: str, job_id: str, source: bool) -> tuple[bytes, str]:
    with session_factory() as session:
        item = _find_storage_object(session, file_id)
        if not item:
            raise ValueError("referenced pet file is unavailable")
        cloud_path = item.cloud_path
        prefix = f"users/{owner_id}/custom-pets/{job_id}/"
        if not cloud_path.startswith(prefix):
            raise ValueError("referenced pet file does not belong to this task")
        if source and not cloud_path.startswith(prefix + "source/"):
            raise ValueError("source file path is invalid")
        if not source and "/candidates/" not in cloud_path:
            raise ValueError("candidate file path is invalid")
        path = _resolve_storage_file(settings, item)
        if not path.is_file():
            raise ValueError("referenced pet file is unavailable")
        payload = path.read_bytes()
        if item.byte_size != len(payload) or hashlib.sha256(payload).hexdigest() != item.sha256:
            raise ValueError("referenced pet file integrity check failed")
        return payload, cloud_path


def _store_candidate(
    session_factory: Any,
    settings: Any,
    *,
    job_id: str,
    token: str,
    owner_id: str,
    version: int,
    mood: str,
    payload: bytes,
) -> str:
    validate_generated_png(payload)
    cloud_path = f"users/{owner_id}/custom-pets/{job_id}/candidates/{version}/{mood}.png"
    relative_path = _encoded_object_relative_path(cloud_path)
    root = Path(settings.data_dir)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(root, 0o700)
    target = root / relative_path
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    parent = target.parent
    while parent != root:
        os.chmod(parent, 0o700)
        parent = parent.parent
    digest = hashlib.sha256(payload).hexdigest()
    temporary: Path | None = None
    installed = False
    try:
        with session_factory() as session, session.begin():
            record, task = _task_document(session, job_id, lock=True)
            if not task or task.get("status") == "cancelled":
                raise WorkerJobCancelled()
            if task.get("workerLockToken") != token or task.get("status") == "deleting":
                raise WorkerClaimLost()
            if task.get("ownerId") != owner_id or int(task.get("candidateVersion") or 1) != version:
                raise WorkerClaimLost("candidate version is no longer current")
            existing = session.get(CloudStorageObject, cloud_path)
            if existing:
                current = _resolve_storage_file(settings, existing)
                if not current.is_file() or existing.byte_size != current.stat().st_size or existing.sha256 != hashlib.sha256(current.read_bytes()).hexdigest():
                    raise ValueError("candidate file integrity check failed")
                validate_generated_png(current.read_bytes())
                candidate_ids = dict(task.get("candidateSpriteFileIds") or {})
                candidate_ids[mood] = existing.file_id or cloud_path
                task["candidateSpriteFileIds"] = candidate_ids
                record.payload = task
                return existing.file_id or cloud_path
            if target.exists():
                orphaned = target.read_bytes()
                if len(orphaned) != len(payload) or hashlib.sha256(orphaned).hexdigest() != digest:
                    raise ValueError("unmapped candidate file already exists")
                validate_generated_png(orphaned)
            else:
                with tempfile.NamedTemporaryFile(prefix=".generated-", dir=target.parent, delete=False) as output:
                    temporary = Path(output.name)
                    os.chmod(temporary, 0o600)
                    output.write(payload)
                    output.flush()
                    os.fsync(output.fileno())
                os.link(temporary, target)
                temporary.unlink(missing_ok=True)
                installed = True
            session.add(CloudStorageObject(
                cloud_path=cloud_path,
                relative_path=relative_path,
                byte_size=len(payload),
                sha256=digest,
                file_id=cloud_path,
            ))
            candidate_ids = dict(task.get("candidateSpriteFileIds") or {})
            candidate_ids[mood] = cloud_path
            task["candidateSpriteFileIds"] = candidate_ids
            task["workerLockUntil"] = (
                datetime.now(UTC) + timedelta(seconds=int(getattr(settings, "worker_lease_seconds", 360)))
            ).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            task["updatedAt"] = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            record.payload = task
            session.flush()
            return cloud_path
    except Exception:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        if installed:
            target.unlink(missing_ok=True)
        raise


def _candidate_map(
    session_factory: Any,
    settings: Any,
    task: dict[str, Any],
) -> dict[str, str]:
    owner_id = str(task.get("ownerId") or "")
    job_id = str(task.get("jobId") or "")
    version = int(task.get("candidateVersion") or 1)
    source = task.get("candidateSpriteFileIds") if isinstance(task.get("candidateSpriteFileIds"), dict) else {}
    complete: dict[str, str] = {}
    for mood, file_id in source.items():
        if mood not in MOODS or not isinstance(file_id, str) or not file_id:
            continue
        expected = f"users/{owner_id}/custom-pets/{job_id}/candidates/{version}/{mood}.png"
        payload, cloud_path = _read_cloud_file(session_factory, settings, file_id, owner_id=owner_id, job_id=job_id, source=False)
        if cloud_path != expected:
            raise ValueError("candidate image path does not match its task version")
        validate_generated_png(payload)
        complete[mood] = file_id
    return complete


def _save_preview(session_factory: Any, job_id: str, token: str, candidate_version: int) -> None:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        raise WorkerClaimLost()
    with session_factory() as session, session.begin():
        _document_lock(session, owner_id)
        record, task = _task_document(session, job_id, lock=True)
        if not task or task.get("ownerId") != owner_id or task.get("status") == "cancelled":
            raise WorkerJobCancelled()
        if task.get("workerLockToken") != token or task.get("status") == "deleting":
            raise WorkerClaimLost()
        if int(task.get("candidateVersion") or 1) != candidate_version:
            raise WorkerClaimLost("candidate version is no longer current")
        candidate_ids = task.get("candidateSpriteFileIds") if isinstance(task.get("candidateSpriteFileIds"), dict) else {}
        if not all(candidate_ids.get(mood) for mood in MOODS):
            raise ValueError("custom pet images are incomplete")
        owner_id = str(task.get("ownerId") or "")
        entitlement_record = session.scalar(
            select(CloudDocument)
            .where(CloudDocument.collection_name == ENTITLEMENT_COLLECTION, CloudDocument.document_id == owner_id)
            .with_for_update()
        )
        entitlement = decode_cloudbase_json(entitlement_record.payload) if entitlement_record else {"ownerId": owner_id}
        if not isinstance(entitlement, dict):
            entitlement = {"ownerId": owner_id}
        active_job_id = entitlement.get("activeJobId")
        if active_job_id and active_job_id != job_id:
            raise WorkerClaimLost()
        previous_count = int(entitlement.get("customPetGenerationCount") or int(bool(entitlement.get("customPetGenerationUsed"))))
        same_generated_job = bool(entitlement.get("customPetGenerationUsed")) and entitlement.get("jobId") == job_id
        next_count = previous_count if same_generated_job else previous_count + 1
        now = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        entitlement.update({
            "ownerId": owner_id,
            "jobId": job_id,
            "activeJobId": job_id,
            "customPetGenerationUsed": True,
            "customPetGenerationCount": next_count,
            "usedAt": entitlement.get("usedAt") or now,
            "updatedAt": now,
        })
        if entitlement_record:
            entitlement_record.payload = {"_id": owner_id, **entitlement}
        else:
            session.add(CloudDocument(collection_name=ENTITLEMENT_COLLECTION, document_id=owner_id, payload={"_id": owner_id, **entitlement}))
        task.update({
            "status": "preview_ready",
            "step": "preview_ready",
            "errorCode": None,
            "errorCategory": None,
            "errorMessage": None,
            "retryAfter": None,
            "workerLockToken": None,
            "workerLockUntil": None,
            "updatedAt": now,
        })
        record.payload = task
        session.flush()


def _release_after_failure(session_factory: Any, job_id: str, token: str, error: Exception) -> bool:
    status_code = getattr(error, "status_code", None) or getattr(error, "status", None)
    try:
        code = int(status_code)
    except (TypeError, ValueError):
        code = 0
    retryable = code in (408, 409, 425, 429, 500, 502, 503, 504)
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        return False
    with session_factory() as session, session.begin():
        _document_lock(session, owner_id)
        record, task = _task_document(session, job_id, lock=True)
        if (
            not task
            or task.get("ownerId") != owner_id
            or task.get("workerLockToken") != token
            or task.get("status") in ("cancelled", "deleting")
        ):
            return False
        step = str(task.get("step") or task.get("status") or "generation")
        attempts = dict(task.get("attemptsByStep") or {})
        attempts[step] = int(attempts.get(step) or 0) + 1
        should_retry = retryable and attempts[step] < MAX_ATTEMPTS
        now = datetime.now(UTC)
        task.update({
            "attemptsByStep": attempts,
            "errorCode": str(code or type(error).__name__)[:64],
            "errorCategory": "temporary" if retryable else "system",
            "errorMessage": "图片生成服务暂时不可用，请稍后重试" if retryable else "图片生成失败，请更换图片后重试",
            "workerLockToken": None,
            "workerLockUntil": None,
            "updatedAt": now.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        })
        previous_candidates = task.get("previousCandidateSpriteFileIds")
        if not should_retry and task.get("rerollUsed") and isinstance(previous_candidates, dict) and all(previous_candidates.get(mood) for mood in MOODS):
            task.update({
                "status": "preview_ready",
                "step": "preview_ready",
                "candidateVersion": task.get("previousCandidateVersion") or 1,
                "candidateSpriteFileIds": previous_candidates,
                "workerLockToken": None,
                "workerLockUntil": None,
                "retryAfter": None,
            })
            record.payload = task
            return True
        if should_retry:
            delay_seconds = 60 * attempts[step]
            task["retryAfter"] = (now + timedelta(seconds=delay_seconds)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            record.payload = task
            return False
        task.update({"status": "failed", "step": "failed", "retryAfter": None})
        if task.get("settlementStatus") == "reserved":
            snapshot_record = session.get(CloudDocument, (SNAPSHOT_COLLECTION, owner_id))
            if snapshot_record:
                envelope = decode_cloudbase_json(snapshot_record.payload)
                snapshot = envelope.get("snapshot") if isinstance(envelope, dict) else None
                if isinstance(snapshot, dict) and isinstance(snapshot.get("petData"), dict):
                    pet_data = dict(snapshot["petData"])
                    points = int(task.get("reservedPoints") or CUSTOM_PET_PRICE)
                    pet_data["balance"] = int(pet_data.get("balance") or 0) + points
                    pet_data["reservedBalance"] = max(0, int(pet_data.get("reservedBalance") or 0) - points)
                    timestamp = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
                    snapshot = {**snapshot, "source": "cloud", "updatedAt": timestamp, "petData": pet_data}
                    envelope = {**envelope, "updatedAt": timestamp, "snapshot": snapshot}
                    snapshot_record.payload = envelope
            entitlement_record = session.get(CloudDocument, (ENTITLEMENT_COLLECTION, owner_id))
            if entitlement_record:
                entitlement = decode_cloudbase_json(entitlement_record.payload)
                if isinstance(entitlement, dict) and entitlement.get("activeJobId") == job_id:
                    entitlement.update({"activeJobId": None, "customPetGenerationUsed": False, "updatedAt": now.isoformat(timespec="milliseconds").replace("+00:00", "Z")})
                    entitlement_record.payload = entitlement
            task["settlementStatus"] = "released"
        record.payload = task
        session.flush()
        return True


def _release_deletion_claim(session_factory: Any, job_id: str, owner_id: str, token: str) -> None:
    with session_factory() as session, session.begin():
        _document_lock(session, owner_id)
        record, task = _task_document(session, job_id, lock=True)
        if not task or task.get("ownerId") != owner_id or task.get("workerLockToken") != token or task.get("status") != "deleting":
            return
        now = datetime.now(UTC)
        task.update({
            "workerLockToken": None,
            "workerLockUntil": None,
            "retryAfter": (now + timedelta(seconds=60)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "updatedAt": now.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        })
        record.payload = task


def _delete_job_files(session_factory: Any, settings: Any, job_id: str, token: str) -> bool:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        raise WorkerClaimLost()
    prefix = f"users/{owner_id}/custom-pets/{job_id}/"
    query = select(CloudStorageObject).where(CloudStorageObject.cloud_path.startswith(prefix, autoescape=True))
    try:
        with session_factory() as session, session.begin():
            _document_lock(session, owner_id)
            record, task = _task_document(session, job_id, lock=True)
            if not task or task.get("ownerId") != owner_id:
                raise WorkerClaimLost()
            if task.get("status") == "cancelled":
                raise WorkerJobCancelled()
            if task.get("workerLockToken") != token or task.get("status") != "deleting":
                raise WorkerClaimLost()
            objects = session.scalars(query).all()
            paths = [_resolve_storage_file(settings, item) for item in objects]
            now = datetime.now(UTC)
            task["workerLockUntil"] = (
                now + timedelta(seconds=int(getattr(settings, "worker_lease_seconds", 360)))
            ).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            record.payload = task
    except (OSError, ValueError):
        _release_deletion_claim(session_factory, job_id, owner_id, token)
        return False

    try:
        for path in paths:
            path.unlink(missing_ok=True)
    except OSError:
        _release_deletion_claim(session_factory, job_id, owner_id, token)
        return False

    try:
        with session_factory() as session, session.begin():
            _document_lock(session, owner_id)
            record, task = _task_document(session, job_id, lock=True)
            if not task or task.get("ownerId") != owner_id or task.get("workerLockToken") != token or task.get("status") != "deleting":
                raise WorkerClaimLost()
            objects = session.scalars(query).all()
            for item in objects:
                path = _resolve_storage_file(settings, item)
                if path.exists():
                    raise OSError("custom pet file cleanup is incomplete")
                session.delete(item)
            asset = session.get(CloudDocument, (ASSET_COLLECTION, job_id))
            if asset:
                session.delete(asset)
            now = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            task.update({
                "status": "deleted", "step": "deleted", "sourceFileId": None,
                "candidateSpriteFileIds": {}, "previousCandidateSpriteFileIds": {},
                "workerLockToken": None, "workerLockUntil": None, "retryAfter": None, "traits": None,
                "updatedAt": now,
            })
            record.payload = task
            session.flush()
    except (OSError, ValueError):
        _release_deletion_claim(session_factory, job_id, owner_id, token)
        return False
    return True


def _run_claimed_job(session_factory: Any, settings: Any, provider: Any, job_id: str, token: str) -> str:
    try:
        with session_factory() as session:
            _, task = _task_document(session, job_id)
            if not task or task.get("workerLockToken") != token:
                return "lost"
            if task.get("status") == "deleting":
                return "deleted" if _delete_job_files(session_factory, settings, job_id, token) else "retry"
            owner_id = str(task.get("ownerId") or "")
            source_file_id = task.get("sourceFileId")
            if not isinstance(source_file_id, str) or not source_file_id:
                raise ValueError("custom pet source file is missing")
            source_bytes, _ = _read_cloud_file(
                session_factory, settings, source_file_id, owner_id=owner_id, job_id=job_id, source=True,
            )
            validate_image(source_bytes)
            if task.get("status") in ("uploaded", "analyzing"):
                task = _update_claimed_task(
                    session_factory, job_id, token,
                    {"status": "generating_idle", "step": "generating_idle"}, settings=settings,
                )
            if task.get("status") in ("generating_idle", "rerolling"):
                task = _update_claimed_task(
                    session_factory, job_id, token,
                    {"status": "generating_variants", "step": "generating_variants"}, settings=settings,
                )
            candidates = _candidate_map(session_factory, settings, task)
            missing = tuple(mood for mood in MOODS if mood not in candidates)
            version = int(task.get("candidateVersion") or 1)
            for mood in missing:
                generated = provider.generate_images(
                    source_bytes=source_bytes,
                    moods=(mood,),
                    traits=task.get("traits") if isinstance(task.get("traits"), dict) else {},
                    species_label=task.get("speciesLabel"),
                    job_id=job_id,
                    candidate_version=version,
                )
                if not isinstance(generated, dict) or set(generated) != {mood}:
                    raise ValueError("AI provider returned an incomplete image set")
                _store_candidate(
                    session_factory, settings, job_id=job_id, token=token,
                    owner_id=owner_id, version=version, mood=mood, payload=generated[mood],
                )
            with session_factory() as session:
                _, latest_task = _task_document(session, job_id)
            if (
                not latest_task
                or latest_task.get("workerLockToken") != token
                or int(latest_task.get("candidateVersion") or 1) != version
            ):
                raise WorkerClaimLost()
            final_candidates = _candidate_map(session_factory, settings, latest_task)
            if set(final_candidates) != set(MOODS):
                raise ValueError("custom pet images are incomplete")
            _update_claimed_task(
                session_factory, job_id, token,
                {"status": "validating", "step": "validating"}, settings=settings,
            )
            _save_preview(session_factory, job_id, token, version)
            return "processed"
        
    except WorkerJobCancelled:
        _release_worker_lock(session_factory, job_id, token)
        return "cancelled"
    except WorkerClaimLost:
        _release_worker_lock(session_factory, job_id, token)
        return "lost"
    except Exception as error:
        terminal = _release_after_failure(session_factory, job_id, token, error)
        return "failed" if terminal else "retry"


def process_pending_jobs(
    database: Any,
    settings: Any,
    *,
    provider: Any | None = None,
    max_jobs: int = 10,
    now: datetime | None = None,
) -> dict[str, int]:
    if max_jobs < 1:
        raise ValueError("max_jobs must be positive")
    session_factory = _session_factory(database)
    configured = ai_provider.is_configured(settings)
    effective_provider = provider or (ConfiguredProvider(settings) if configured else None)
    allow_generation = effective_provider is not None
    stats = {"claimed": 0, "processed": 0, "deleted": 0, "failed": 0, "retried": 0, "cancelled": 0}
    claim_time = (now or datetime.now(UTC)).astimezone(UTC)
    for _ in range(max_jobs):
        claimed = _claim_next_job(session_factory, settings, now=claim_time, allow_generation=allow_generation)
        if not claimed:
            break
        job_id, token = claimed
        stats["claimed"] += 1
        outcome = _run_claimed_job(session_factory, settings, effective_provider, job_id, token)
        if outcome in ("processed", "deleted", "failed", "retry", "cancelled"):
            stats["processed"] += int(outcome == "processed")
            stats["deleted"] += int(outcome == "deleted")
            stats["failed"] += int(outcome == "failed")
            stats["retried"] += int(outcome == "retry")
            stats["cancelled"] += int(outcome == "cancelled")
        claim_time = now or datetime.now(UTC)
    return stats


def main() -> None:
    from app.settings import get_settings

    settings = get_settings()
    database = Database(settings.database_url)
    database.create_schema()
    try:
        while True:
            process_pending_jobs(database, settings, max_jobs=10)
            time.sleep(settings.worker_poll_seconds)
    except KeyboardInterrupt:
        pass
    finally:
        database.dispose()


if __name__ == "__main__":
    main()
