from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
import math
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CustomPetImageVersion, CustomPetJob, User


IMAGE_MOOD_COLUMNS = {
    "idle": ("idle_file_ref", "idle_storage_object_id"),
    "feed": ("feed_file_ref", "feed_storage_object_id"),
    "cuddle": ("cuddle_file_ref", "cuddle_storage_object_id"),
    "hungry": ("hungry_file_ref", "hungry_storage_object_id"),
}


def _timestamp(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _number(value: Decimal | int | float | None) -> int | float | None:
    if value is None:
        return None
    number = value if isinstance(value, Decimal) else Decimal(str(value))
    if not number.is_finite():
        raise ValueError("custom pet numeric value is not finite")
    if number == number.to_integral_value():
        return int(number)
    result = float(number)
    if not math.isfinite(result):
        raise ValueError("custom pet numeric value is outside the JSON number range")
    return result


def get_owned_job(session: Session, openid: str, job_id: str, *, lock: bool = False) -> CustomPetJob | None:
    query = (
        select(CustomPetJob)
        .join(User, User.id == CustomPetJob.user_id)
        .where(User.openid == openid, CustomPetJob.job_id == job_id)
    )
    if lock:
        query = query.with_for_update(of=CustomPetJob)
    return session.scalar(query)


def job_to_dto(session: Session, job: CustomPetJob) -> dict[str, Any]:
    current = session.get(CustomPetImageVersion, job.current_image_version_id) if job.current_image_version_id else None
    previous = session.get(CustomPetImageVersion, job.previous_image_version_id) if job.previous_image_version_id else None
    return {
        "jobId": job.job_id,
        "ownerId": session.scalar(select(User.openid).where(User.id == job.user_id)),
        "status": job.status,
        "step": job.step or job.status,
        "backendManaged": job.backend_managed,
        "sourceFileId": job.source_file_id,
        "cloudPath": job.object_path,
        "candidateVersion": job.candidate_version,
        "candidateSpriteFileIds": image_version_files(current) if current else {},
        "previousCandidateVersion": job.previous_candidate_version,
        "previousCandidateSpriteFileIds": image_version_files(previous) if previous else {},
        "mappedSkin": job.mapped_skin,
        "speciesLabel": job.species_label,
        "traits": dict(job.traits) if job.traits is not None else None,
        "reservedPoints": _number(job.reserved_points),
        "settlementStatus": job.settlement_status,
        "rerollUsed": job.reroll_used,
        "petId": job.pet_id,
        "resolvedPetId": job.resolved_pet_id,
        "uploadIntentExpiresAt": _timestamp(job.upload_intent_expires_at),
        "workerLockToken": job.worker_lock_token,
        "workerLockUntil": _timestamp(job.worker_lock_until),
        "retryAfter": _timestamp(job.retry_after),
        "errorCategory": job.error_category,
        "errorCode": job.error_code,
        "errorMessage": job.error_message,
        "deletedRoot": job.deleted_root,
        "createdAt": _timestamp(job.created_at),
        "updatedAt": _timestamp(job.updated_at),
        "attemptsByStep": dict(job.attempts_by_step or {}),
    }


def get_or_create_image_version(session: Session, job: CustomPetJob, version: int) -> CustomPetImageVersion:
    if version < 1:
        raise ValueError("image version must be positive")
    image_version = session.scalar(
        select(CustomPetImageVersion).where(
            CustomPetImageVersion.job_id == job.job_id,
            CustomPetImageVersion.version == version,
        )
    )
    if image_version is not None:
        return image_version
    image_version = CustomPetImageVersion(user_id=job.user_id, job_id=job.job_id, version=version)
    session.add(image_version)
    session.flush()
    return image_version


def image_version_files(version: CustomPetImageVersion) -> dict[str, str]:
    return {
        mood: file_ref
        for mood, (file_column, _) in IMAGE_MOOD_COLUMNS.items()
        if isinstance((file_ref := getattr(version, file_column)), str) and file_ref
    }
