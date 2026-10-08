from __future__ import annotations

from datetime import UTC, datetime, timedelta
import hashlib
import os
from pathlib import Path
import tempfile
import time
import uuid
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app import ai_provider
from app.custom_pet_repository import (
    IMAGE_MOOD_COLUMNS,
    get_or_create_image_version,
    get_owned_job,
    image_version_files,
    job_to_dto,
)
from app.db import Database
from app.files import (
    _decode_cloudbase_file_id,
    _encoded_object_relative_path,
    _find_storage_object,
    _resolve_storage_file,
    validate_generated_png,
    validate_image,
)
from app.models import (
    CustomPetAsset,
    CustomPetEntitlement,
    CustomPetImageVersion,
    CustomPetJob,
    PetAccount,
    StorageObject,
    User,
)
from app.user_repository import lock_user


CUSTOM_PET_PRICE = 300
MOODS = tuple(IMAGE_MOOD_COLUMNS)
ACTIVE_WORK_STATUSES = (
    "uploaded", "analyzing", "generating_idle", "generating_variants", "validating", "rerolling", "deleting",
)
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


def _task_owner(session_factory: Any, job_id: str) -> str | None:
    with session_factory() as session:
        return session.scalar(
            select(User.openid)
            .join(CustomPetJob, CustomPetJob.user_id == User.id)
            .where(CustomPetJob.job_id == job_id)
        )


def _load_job(session: Session, job_id: str, *, lock: bool = False) -> CustomPetJob | None:
    query = select(CustomPetJob).where(CustomPetJob.job_id == job_id)
    if lock:
        query = query.with_for_update(of=CustomPetJob)
    return session.scalar(query)


def _claim_candidate_query(*, now: datetime, allowed_statuses: tuple[str, ...]):
    return (
        select(CustomPetJob.job_id, User.openid)
        .join(User, User.id == CustomPetJob.user_id)
        .where(
            CustomPetJob.status.in_(allowed_statuses),
            or_(CustomPetJob.status == "deleting", CustomPetJob.backend_managed.is_(True)),
            or_(CustomPetJob.worker_lock_until.is_(None), CustomPetJob.worker_lock_until <= now),
            or_(CustomPetJob.retry_after.is_(None), CustomPetJob.retry_after <= now),
        )
        .order_by(CustomPetJob.created_at, CustomPetJob.job_id)
        .limit(1)
        .with_for_update(of=User, skip_locked=True)
    )


def _claim_next_job(
    session_factory: Any,
    settings: Any,
    *,
    now: datetime,
    allow_generation: bool,
) -> tuple[str, str] | None:
    allowed = ACTIVE_WORK_STATUSES if allow_generation else ("deleting",)
    lease_seconds = int(getattr(settings, "worker_lease_seconds", 360))
    with session_factory() as session, session.begin():
        candidate = session.execute(_claim_candidate_query(now=now, allowed_statuses=allowed)).first()
        if candidate is None:
            return None
        job_id, owner_id = candidate
        # The candidate query locks this owner with SKIP LOCKED; reassert owner-before-job order.
        lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if (
            job is None
            or job.status not in allowed
            or (job.status != "deleting" and not job.backend_managed)
            or (job.worker_lock_until is not None and job.worker_lock_until > now)
            or (job.retry_after is not None and job.retry_after > now)
        ):
            return None
        token = uuid.uuid4().hex
        job.worker_lock_token = token
        job.worker_lock_until = now + timedelta(seconds=lease_seconds)
        job.updated_at = now
        session.flush()
        return job.job_id, token


def _update_claimed_task(
    session_factory: Any,
    job_id: str,
    token: str,
    updates: dict[str, Any],
    *,
    settings: Any | None = None,
) -> dict[str, Any]:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        raise WorkerClaimLost("task disappeared")
    with session_factory() as session, session.begin():
        lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if job is None:
            raise WorkerClaimLost("task disappeared")
        if job.status == "cancelled":
            raise WorkerJobCancelled()
        if job.worker_lock_token != token or job.status == "deleting":
            raise WorkerClaimLost("worker lease is no longer current")
        for field, value in updates.items():
            if not hasattr(job, field):
                raise ValueError(f"unknown custom pet job field: {field}")
            setattr(job, field, value)
        now = datetime.now(UTC)
        job.worker_lock_until = now + timedelta(seconds=int(getattr(settings, "worker_lease_seconds", 360)))
        job.updated_at = now
        session.flush()
        return job_to_dto(session, job)


def _release_worker_lock(session_factory: Any, job_id: str, token: str) -> None:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        return
    with session_factory() as session, session.begin():
        lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if job is None or job.worker_lock_token != token:
            return
        job.worker_lock_token = None
        job.worker_lock_until = None
        job.updated_at = datetime.now(UTC)


def _read_cloud_file(
    session_factory: Any,
    settings: Any,
    file_id: str,
    *,
    owner_id: str,
    job_id: str,
    source: bool,
) -> tuple[bytes, str]:
    with session_factory() as session:
        item = _find_storage_object(session, file_id)
        if not item:
            raise ValueError("referenced pet file is unavailable")
        object_path = item.object_path
        prefix = f"users/{owner_id}/custom-pets/{job_id}/"
        if not object_path.startswith(prefix):
            raise ValueError("referenced pet file does not belong to this task")
        if source and not object_path.startswith(prefix + "source/"):
            raise ValueError("source file path is invalid")
        if not source and "/candidates/" not in object_path:
            raise ValueError("candidate file path is invalid")
        path = _resolve_storage_file(settings, item)
        if not path.is_file():
            raise ValueError("referenced pet file is unavailable")
        payload = path.read_bytes()
        if item.byte_size != len(payload) or hashlib.sha256(payload).hexdigest() != item.sha256:
            raise ValueError("referenced pet file integrity check failed")
        return payload, object_path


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
    if mood not in IMAGE_MOOD_COLUMNS:
        raise ValueError("unknown custom pet mood")
    object_path = f"users/{owner_id}/custom-pets/{job_id}/candidates/{version}/{mood}.png"
    relative_path = _encoded_object_relative_path(object_path)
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
            lock_user(session, owner_id)
            job = get_owned_job(session, owner_id, job_id, lock=True)
            if job is None or job.status == "cancelled":
                raise WorkerJobCancelled()
            if job.worker_lock_token != token or job.status == "deleting":
                raise WorkerClaimLost()
            if job.candidate_version != version:
                raise WorkerClaimLost("candidate version is no longer current")
            image_version = get_or_create_image_version(session, job, version)
            file_column, storage_column = IMAGE_MOOD_COLUMNS[mood]
            existing = session.scalar(select(StorageObject).where(StorageObject.object_path == object_path))
            if existing:
                current = _resolve_storage_file(settings, existing)
                current_bytes = current.read_bytes() if current.is_file() else b""
                if existing.byte_size != len(current_bytes) or existing.sha256 != hashlib.sha256(current_bytes).hexdigest():
                    raise ValueError("candidate file integrity check failed")
                validate_generated_png(current_bytes)
                setattr(image_version, file_column, existing.legacy_file_id or object_path)
                setattr(image_version, storage_column, existing.id)
                return existing.legacy_file_id or object_path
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
            item = StorageObject(
                object_path=object_path,
                legacy_file_id=object_path,
                relative_path=relative_path,
                byte_size=len(payload),
                sha256=digest,
            )
            session.add(item)
            session.flush()
            setattr(image_version, file_column, item.legacy_file_id or object_path)
            setattr(image_version, storage_column, item.id)
            job.worker_lock_until = datetime.now(UTC) + timedelta(seconds=int(getattr(settings, "worker_lease_seconds", 360)))
            job.updated_at = datetime.now(UTC)
            session.flush()
            return item.legacy_file_id or object_path
    except Exception:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        if installed:
            target.unlink(missing_ok=True)
        raise


def _candidate_map(session_factory: Any, settings: Any, task: dict[str, Any]) -> dict[str, str]:
    owner_id = str(task.get("ownerId") or "")
    job_id = str(task.get("jobId") or "")
    version = int(task.get("candidateVersion") or 1)
    source = task.get("candidateSpriteFileIds") if isinstance(task.get("candidateSpriteFileIds"), dict) else {}
    complete: dict[str, str] = {}
    for mood, file_ref in source.items():
        if mood not in MOODS or not isinstance(file_ref, str) or not file_ref:
            continue
        expected = f"users/{owner_id}/custom-pets/{job_id}/candidates/{version}/{mood}.png"
        payload, object_path = _read_cloud_file(
            session_factory, settings, file_ref,
            owner_id=owner_id, job_id=job_id, source=False,
        )
        if object_path != expected:
            raise ValueError("candidate image path does not match its task version")
        validate_generated_png(payload)
        complete[mood] = file_ref
    return complete


def _save_preview(session_factory: Any, job_id: str, token: str, candidate_version: int) -> None:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        raise WorkerClaimLost()
    with session_factory() as session, session.begin():
        lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if job is None or job.status == "cancelled":
            raise WorkerJobCancelled()
        if job.worker_lock_token != token or job.status == "deleting":
            raise WorkerClaimLost()
        if job.candidate_version != candidate_version:
            raise WorkerClaimLost("candidate version is no longer current")
        image_version = session.get(CustomPetImageVersion, job.current_image_version_id) if job.current_image_version_id else None
        file_refs = image_version_files(image_version) if image_version else {}
        if image_version is None or image_version.user_id != job.user_id or image_version.version != candidate_version or set(file_refs) != set(MOODS):
            raise ValueError("custom pet images are incomplete")
        for mood, (_, storage_column) in IMAGE_MOOD_COLUMNS.items():
            storage_id = getattr(image_version, storage_column)
            if not storage_id or session.get(StorageObject, storage_id) is None:
                raise ValueError("custom pet images are incomplete")
        entitlement = session.scalar(
            select(CustomPetEntitlement)
            .where(CustomPetEntitlement.user_id == job.user_id)
            .with_for_update()
        )
        if entitlement is None:
            raise WorkerClaimLost()
        if entitlement.active_job_id and entitlement.active_job_id != job_id:
            raise WorkerClaimLost()
        same_generated_job = entitlement.generation_used and entitlement.last_job_id == job_id
        if not same_generated_job:
            entitlement.generation_count += 1
        now = datetime.now(UTC)
        entitlement.last_job_id = job_id
        entitlement.active_job_id = job_id
        entitlement.generation_used = True
        entitlement.used_at = entitlement.used_at or now
        entitlement.updated_at = now
        job.status = "preview_ready"
        job.step = "preview_ready"
        job.error_code = None
        job.error_category = None
        job.error_message = None
        job.retry_after = None
        job.worker_lock_token = None
        job.worker_lock_until = None
        job.updated_at = now
        session.flush()


def _restore_previous_version(session_factory: Any, settings: Any, session: Session, job: CustomPetJob) -> bool:
    if not job.reroll_used or not job.previous_image_version_id or not job.previous_candidate_version:
        return False
    job.current_image_version_id = job.previous_image_version_id
    job.candidate_version = job.previous_candidate_version
    session.flush()
    previous_map = job_to_dto(session, job)
    try:
        candidates = _candidate_map(session_factory, settings, previous_map)
    except (OSError, ValueError):
        return False
    return set(candidates) == set(MOODS)


def _release_after_failure(session_factory: Any, job_id: str, token: str, error: Exception, settings: Any) -> bool:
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
        user = lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if (
            job is None
            or job.worker_lock_token != token
            or job.status in ("cancelled", "deleting")
        ):
            return False
        step = str(job.step or job.status or "generation")
        attempts = dict(job.attempts_by_step or {})
        attempts[step] = int(attempts.get(step) or 0) + 1
        job.attempts_by_step = attempts
        should_retry = retryable and attempts[step] < MAX_ATTEMPTS
        now = datetime.now(UTC)
        job.error_code = str(code or type(error).__name__)[:64]
        job.error_category = "temporary" if retryable else "system"
        job.error_message = "图片生成服务暂时不可用，请稍后重试" if retryable else "图片生成失败，请更换图片后重试"
        job.worker_lock_token = None
        job.worker_lock_until = None
        job.updated_at = now

        if not should_retry and _restore_previous_version(session_factory, settings, session, job):
            job.status = "preview_ready"
            job.step = "preview_ready"
            job.retry_after = None
            job.worker_lock_token = None
            job.worker_lock_until = None
            session.flush()
            return True
        if should_retry:
            job.retry_after = now + timedelta(seconds=60 * attempts[step])
            session.flush()
            return False

        job.status = "failed"
        job.step = "failed"
        job.retry_after = None
        if job.settlement_status == "reserved":
            account = session.get(PetAccount, user.id)
            if account is not None:
                account.balance += job.reserved_points or CUSTOM_PET_PRICE
                account.reserved_balance = max(0, account.reserved_balance - (job.reserved_points or CUSTOM_PET_PRICE))
                user.updated_at = now
            entitlement = session.get(CustomPetEntitlement, user.id)
            if entitlement and entitlement.active_job_id == job_id:
                entitlement.active_job_id = None
                entitlement.generation_used = False
                entitlement.updated_at = now
            job.settlement_status = "released"
        session.flush()
        return True


def _release_deletion_claim(session_factory: Any, job_id: str, owner_id: str, token: str) -> None:
    with session_factory() as session, session.begin():
        lock_user(session, owner_id)
        job = get_owned_job(session, owner_id, job_id, lock=True)
        if job is None or job.worker_lock_token != token or job.status != "deleting":
            return
        now = datetime.now(UTC)
        job.worker_lock_token = None
        job.worker_lock_until = None
        job.retry_after = now + timedelta(seconds=60)
        job.updated_at = now


def _delete_job_files(session_factory: Any, settings: Any, job_id: str, token: str) -> bool:
    owner_id = _task_owner(session_factory, job_id)
    if owner_id is None:
        raise WorkerClaimLost()
    prefix = f"users/{owner_id}/custom-pets/{job_id}/"
    query = select(StorageObject).where(StorageObject.object_path.startswith(prefix, autoescape=True))
    try:
        with session_factory() as session, session.begin():
            lock_user(session, owner_id)
            job = get_owned_job(session, owner_id, job_id, lock=True)
            if job is None:
                raise WorkerClaimLost()
            if job.status == "cancelled":
                raise WorkerJobCancelled()
            if job.worker_lock_token != token or job.status != "deleting":
                raise WorkerClaimLost()
            objects = session.scalars(query).all()
            asset = session.get(CustomPetAsset, job_id)
            candidate_version_ids = set(session.scalars(
                select(CustomPetImageVersion.id).where(CustomPetImageVersion.job_id == job_id)
            ).all())
            candidate_version_ids.update(
                version_id
                for version_id in (job.current_image_version_id, job.previous_image_version_id, asset.image_version_id if asset else None)
                if version_id is not None
            )
            candidate_versions = session.scalars(
                select(CustomPetImageVersion).where(CustomPetImageVersion.id.in_(candidate_version_ids))
            ).all() if candidate_version_ids else []

            externally_referenced_versions = set(session.scalars(
                select(CustomPetAsset.image_version_id).where(CustomPetAsset.asset_id != job_id)
            ).all())
            for current_version_id, previous_version_id in session.execute(
                select(CustomPetJob.current_image_version_id, CustomPetJob.previous_image_version_id)
                .where(CustomPetJob.job_id != job_id)
            ).all():
                externally_referenced_versions.update(
                    version_id for version_id in (current_version_id, previous_version_id) if version_id is not None
                )
            versions_to_delete = [
                version for version in candidate_versions
                if version.id not in externally_referenced_versions
            ]

            job.current_image_version_id = None
            job.previous_image_version_id = None
            job.source_file_id = None
            if asset:
                session.delete(asset)
            session.flush()
            for image_version in versions_to_delete:
                session.delete(image_version)
            session.flush()

            version_columns = [
                getattr(CustomPetImageVersion, file_column)
                for file_column, _ in IMAGE_MOOD_COLUMNS.values()
            ] + [
                getattr(CustomPetImageVersion, storage_column)
                for _, storage_column in IMAGE_MOOD_COLUMNS.values()
            ]
            remaining_mappings = session.execute(
                select(*version_columns).order_by(CustomPetImageVersion.id)
            ).all()
            retained_file_refs = {
                value for row in remaining_mappings
                for value in row[:len(IMAGE_MOOD_COLUMNS)]
                if isinstance(value, str) and value
            }
            retained_storage_ids = {
                value for row in remaining_mappings
                for value in row[len(IMAGE_MOOD_COLUMNS):]
                if value is not None
            }
            retained_file_refs.update(
                value for value in session.scalars(
                    select(CustomPetAsset.source_file_id).where(CustomPetAsset.source_file_id.is_not(None))
                ).all() if isinstance(value, str) and value
            )
            retained_file_refs.update(
                value for value in session.scalars(
                    select(CustomPetJob.source_file_id).where(
                        CustomPetJob.job_id != job_id,
                        CustomPetJob.source_file_id.is_not(None),
                    )
                ).all() if isinstance(value, str) and value
            )
            for file_ref in tuple(retained_file_refs):
                try:
                    retained_file_refs.add(_decode_cloudbase_file_id(file_ref))
                except ValueError:
                    continue

            objects_to_delete = [
                item for item in objects
                if item.id not in retained_storage_ids
                and item.object_path not in retained_file_refs
                and item.legacy_file_id not in retained_file_refs
            ]
            paths_to_delete = [_resolve_storage_file(settings, item) for item in objects_to_delete]
            for item in objects_to_delete:
                session.delete(item)
            session.flush()

            for path in paths_to_delete:
                path.unlink(missing_ok=True)
            if any(path.exists() for path in paths_to_delete):
                raise OSError("custom pet file cleanup is incomplete")

            now = datetime.now(UTC)
            job.status = "deleted"
            job.step = "deleted"
            job.worker_lock_token = None
            job.worker_lock_until = None
            job.retry_after = None
            job.traits = None
            job.updated_at = now
            session.flush()
    except (IntegrityError, OSError, ValueError):
        _release_deletion_claim(session_factory, job_id, owner_id, token)
        return False
    return True


def _run_claimed_job(session_factory: Any, settings: Any, provider: Any, job_id: str, token: str) -> str:
    try:
        with session_factory() as session:
            job = _load_job(session, job_id)
            task = job_to_dto(session, job) if job else None
            if not task or task.get("workerLockToken") != token:
                return "lost"
            if task.get("status") == "deleting":
                return "deleted" if _delete_job_files(session_factory, settings, job_id, token) else "retry"
            owner_id = str(job and session.scalar(select(User.openid).where(User.id == job.user_id)) or "")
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
                latest_job = _load_job(session, job_id)
                latest_task = job_to_dto(session, latest_job) if latest_job else None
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
        terminal = _release_after_failure(session_factory, job_id, token, error, settings)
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
