from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
import hashlib
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai_provider import is_configured
from app.auth import get_current_openid
from app.custom_pet_repository import (
    IMAGE_MOOD_COLUMNS,
    get_or_create_image_version,
    get_owned_job,
    image_version_files,
    job_to_dto,
)
from app.db import get_db_session
from app.files import (
    _decode_cloudbase_file_id,
    _expired_upload_intent,
    _find_storage_object,
    _resolve_storage_file,
    create_signed_asset_url,
    validate_generated_png,
)
from app.models import CustomPetAsset, CustomPetEntitlement, CustomPetImageVersion, CustomPetJob, PetAccount, StorageObject, User
from app.user_repository import load_user_snapshot, lock_user, write_user_snapshot


CUSTOM_PET_PRICE = Decimal("300")
MAX_CUSTOM_PET_GENERATIONS = 10
CUSTOM_PET_MOODS = tuple(IMAGE_MOOD_COLUMNS)
DEFAULT_TRAITS = {
    "primaryColor": "保留原图主色",
    "secondaryColor": "保留原图辅助色",
    "markings": "保留原图明显花纹",
    "bodyShape": "保留原图体型",
    "accessories": "保留原图配饰",
}
ACTIVE_STATUSES = (
    "upload_intent", "uploaded", "analyzing", "generating_idle", "generating_variants",
    "validating", "rerolling", "deleting",
)
router = APIRouter(prefix="/api/custom-pets", tags=["custom-pets"])


def _timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _sanitize_task(session: Session, job: CustomPetJob | None) -> dict[str, Any] | None:
    if job is None:
        return None
    task = job_to_dto(session, job)
    return {
        key: task[key]
        for key in (
            "jobId", "status", "step", "candidateVersion", "mappedSkin", "speciesLabel",
            "rerollUsed", "errorCategory", "errorCode", "errorMessage", "retryAfter",
            "createdAt", "updatedAt",
        )
    }


def _pet_data(snapshot: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("petData"), dict):
        raise HTTPException(status_code=409, detail="user snapshot unavailable")
    pet_data = dict(snapshot["petData"])
    pet_data.setdefault("pets", [])
    pet_data.setdefault("balance", 0)
    pet_data.setdefault("reservedBalance", 0)
    pet_data.setdefault("adoptedCount", 0)
    return pet_data


def _decimal(value: Any) -> Decimal:
    try:
        number = Decimal(str(value or 0))
    except (ArithmeticError, TypeError, ValueError):
        return Decimal(0)
    return number if number.is_finite() else Decimal(0)


def _save_snapshot(session: Session, owner_id: str, snapshot: dict[str, Any], pet_data: dict[str, Any]) -> dict[str, Any]:
    next_snapshot = dict(snapshot)
    next_snapshot["updatedAt"] = _timestamp()
    next_snapshot["petData"] = pet_data
    return write_user_snapshot(session, owner_id, next_snapshot)


def _require_ai(settings: Any) -> None:
    if not settings.custom_pet_generation_enabled:
        raise HTTPException(status_code=503, detail="自定义宠物生成已暂停")
    if not is_configured(settings):
        raise HTTPException(status_code=503, detail="AI image generation is not configured")


def _generation_count(entitlement: CustomPetEntitlement | None) -> int:
    return max(0, entitlement.generation_count) if entitlement else 0


def _entitlement(session: Session, user_id: int, *, create: bool = False) -> CustomPetEntitlement | None:
    entitlement = session.get(CustomPetEntitlement, user_id)
    if entitlement is None and create:
        entitlement = CustomPetEntitlement(user_id=user_id)
        session.add(entitlement)
        session.flush()
    return entitlement


def _find_current_task(session: Session, owner_id: str) -> CustomPetJob | None:
    return session.scalar(
        select(CustomPetJob)
        .join(User, User.id == CustomPetJob.user_id)
        .where(User.openid == owner_id, CustomPetJob.status != "deleted")
        .order_by(CustomPetJob.updated_at.desc(), CustomPetJob.job_id.desc())
        .limit(1)
    )


def _create_upload_intent(session: Session, owner_id: str, settings: Any) -> dict[str, Any]:
    _require_ai(settings)
    user = lock_user(session, owner_id)
    snapshot = load_user_snapshot(session, owner_id)
    pet_data = _pet_data(snapshot)
    entitlement = _entitlement(session, user.id)
    if _generation_count(entitlement) >= MAX_CUSTOM_PET_GENERATIONS:
        raise HTTPException(status_code=409, detail="自定义宠物生成次数已用完")

    now = datetime.now(UTC)
    active_jobs = session.scalars(
        select(CustomPetJob).where(
            CustomPetJob.user_id == user.id,
            CustomPetJob.status.in_(ACTIVE_STATUSES),
        ).with_for_update()
    ).all()
    for active_job in active_jobs:
        if active_job.status == "upload_intent" and _expired_upload_intent(active_job.upload_intent_expires_at):
            active_job.status = "cancelled"
            active_job.step = "cancelled"
            active_job.updated_at = now
            continue
        raise HTTPException(status_code=409, detail="custom pet task already active")

    if _decimal(pet_data.get("balance")) <= CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="insufficient pet points")
    job_id = f"custom_pet_job_{uuid.uuid4().hex}"
    object_path = f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg"
    job = CustomPetJob(
        job_id=job_id,
        user_id=user.id,
        status="upload_intent",
        step="upload_intent",
        backend_managed=True,
        object_path=object_path,
        candidate_version=1,
        mapped_skin=None,
        species_label=None,
        reserved_points=Decimal(0),
        settlement_status="unreserved",
        reroll_used=False,
        upload_intent_expires_at=now + timedelta(minutes=30),
        traits=dict(DEFAULT_TRAITS),
        attempts_by_step={},
        created_at=now,
        updated_at=now,
    )
    session.add(job)
    session.flush()
    version = get_or_create_image_version(session, job, 1)
    job.current_image_version_id = version.id
    session.flush()
    return {"jobId": job_id, "cloudPath": object_path, "maxBytes": 4 * 1024 * 1024}


def _submit(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    _require_ai(settings)
    job_id = str(event.get("jobId") or "")
    source_file_id = str(event.get("sourceFileId") or "")
    if not job_id or not source_file_id:
        raise HTTPException(status_code=422, detail="invalid source file")

    user = lock_user(session, owner_id)
    snapshot = load_user_snapshot(session, owner_id)
    job = get_owned_job(session, owner_id, job_id, lock=True)
    if job is None:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    expected = f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg"
    try:
        object_path = _decode_cloudbase_file_id(source_file_id)
    except ValueError:
        raise HTTPException(status_code=422, detail="invalid source file") from None
    if object_path != expected or job.object_path != expected:
        raise HTTPException(status_code=422, detail="invalid source file")
    if job.status != "upload_intent":
        if job.source_file_id in (source_file_id, object_path):
            return {"task": _sanitize_task(session, job), "snapshot": snapshot}
        raise HTTPException(status_code=409, detail="upload intent is no longer active")
    if not job.backend_managed:
        raise HTTPException(status_code=409, detail="imported custom pet tasks cannot be submitted")
    item = session.scalar(select(StorageObject).where(StorageObject.object_path == expected))
    if not item or job.source_file_id not in (source_file_id, object_path) or item.byte_size > 4 * 1024 * 1024:
        raise HTTPException(status_code=422, detail="source file was not uploaded")
    try:
        source_path = _resolve_storage_file(settings, item)
        source = source_path.read_bytes()
        if len(source) != item.byte_size or hashlib.sha256(source).hexdigest() != item.sha256:
            raise ValueError("source file integrity check failed")
    except (OSError, ValueError):
        raise HTTPException(status_code=422, detail="source file was not uploaded") from None

    pet_data = _pet_data(snapshot)
    balance = _decimal(pet_data.get("balance"))
    if balance <= CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="insufficient pet points")
    entitlement = _entitlement(session, user.id, create=True)
    if _generation_count(entitlement) >= MAX_CUSTOM_PET_GENERATIONS:
        raise HTTPException(status_code=409, detail="自定义宠物生成次数已用完")
    if entitlement.active_job_id and entitlement.active_job_id != job_id:
        raise HTTPException(status_code=409, detail="custom pet task already active")

    now = datetime.now(UTC)
    job.status = "uploaded"
    job.step = "uploaded"
    job.source_file_id = source_file_id
    job.reserved_points = CUSTOM_PET_PRICE
    job.settlement_status = "reserved"
    job.updated_at = now
    entitlement.active_job_id = job_id
    entitlement.generation_used = False
    entitlement.updated_at = now
    pet_data["balance"] = int(balance - CUSTOM_PET_PRICE) if (balance - CUSTOM_PET_PRICE) == (balance - CUSTOM_PET_PRICE).to_integral_value() else float(balance - CUSTOM_PET_PRICE)
    reserved = _decimal(pet_data.get("reservedBalance")) + CUSTOM_PET_PRICE
    pet_data["reservedBalance"] = int(reserved) if reserved == reserved.to_integral_value() else float(reserved)
    next_snapshot = _save_snapshot(session, owner_id, snapshot or {}, pet_data)
    session.flush()
    return {"task": _sanitize_task(session, job), "snapshot": next_snapshot}


def _get_status(session: Session, owner_id: str, settings: Any) -> dict[str, Any]:
    user = session.scalar(select(User).where(User.openid == owner_id))
    entitlement = _entitlement(session, user.id) if user else None
    count = _generation_count(entitlement)
    configured = is_configured(settings)
    reason = "" if configured and count < MAX_CUSTOM_PET_GENERATIONS else (
        "ai_not_configured" if not configured else "generation_limit_reached"
    )
    return {
        "task": _sanitize_task(session, _find_current_task(session, owner_id)),
        "generationUsed": bool(entitlement.generation_used) if entitlement else False,
        "generationCount": count,
        "maxGenerations": MAX_CUSTOM_PET_GENERATIONS,
        "generationAvailable": not reason,
        "unavailableReason": reason,
    }


def _reroll(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    _require_ai(settings)
    job_id = str(event.get("jobId") or "")
    if not job_id:
        raise HTTPException(status_code=422, detail="custom pet preview unavailable")
    lock_user(session, owner_id)
    job = get_owned_job(session, owner_id, job_id, lock=True)
    if job is None:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    if job.status == "rerolling":
        return {"task": _sanitize_task(session, job)}
    if job.status != "preview_ready":
        raise HTTPException(status_code=409, detail="custom pet preview unavailable")
    previous_version = job.current_image_version_id
    previous_number = job.candidate_version
    job.previous_candidate_version = previous_number
    job.previous_image_version_id = previous_version
    job.candidate_version = previous_number + 1
    next_version = get_or_create_image_version(session, job, job.candidate_version)
    job.current_image_version_id = next_version.id
    job.backend_managed = True
    job.status = "rerolling"
    job.step = "rerolling"
    job.reroll_used = True
    job.error_code = None
    job.error_category = None
    job.error_message = None
    job.retry_after = None
    job.updated_at = datetime.now(UTC)
    session.flush()
    return {"task": _sanitize_task(session, job)}


def _complete_file_mapping(session: Session, settings: Any, owner_id: str, job: CustomPetJob) -> tuple[CustomPetImageVersion, dict[str, str]]:
    version = session.get(CustomPetImageVersion, job.current_image_version_id) if job.current_image_version_id else None
    if (
        version is None
        or version.user_id != job.user_id
        or version.job_id != job.job_id
        or version.version != job.candidate_version
    ):
        raise HTTPException(status_code=409, detail="custom pet images incomplete")
    file_refs = image_version_files(version)
    if set(file_refs) != set(CUSTOM_PET_MOODS):
        raise HTTPException(status_code=409, detail="custom pet images incomplete")
    for mood in CUSTOM_PET_MOODS:
        expected_path = f"users/{owner_id}/custom-pets/{job.job_id}/candidates/{job.candidate_version}/{mood}.png"
        file_column, storage_column = IMAGE_MOOD_COLUMNS[mood]
        storage_id = getattr(version, storage_column)
        item = session.get(StorageObject, storage_id) if storage_id else _find_storage_object(session, file_refs[mood])
        if item is None or item.object_path != expected_path:
            raise HTTPException(status_code=409, detail="custom pet images incomplete")
        try:
            image_path = _resolve_storage_file(settings, item)
            image_bytes = image_path.read_bytes()
            if item.byte_size != len(image_bytes) or hashlib.sha256(image_bytes).hexdigest() != item.sha256:
                raise ValueError("candidate image integrity check failed")
            validate_generated_png(image_bytes)
        except (ValueError, OSError):
            raise HTTPException(status_code=409, detail="custom pet images incomplete") from None
    return version, file_refs


def _adopt(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    job_id = str(event.get("jobId") or "")
    name = str(event.get("name") or "").strip()[:10]
    if not job_id or not name:
        raise HTTPException(status_code=422, detail="pet name required")
    user = lock_user(session, owner_id)
    snapshot = load_user_snapshot(session, owner_id)
    job = get_owned_job(session, owner_id, job_id, lock=True)
    if job is None:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    if job.status == "adopted" and job.pet_id:
        return {"petId": job.pet_id, "snapshot": snapshot}
    if job.status != "preview_ready":
        raise HTTPException(status_code=409, detail="custom pet preview unavailable")
    entitlement = _entitlement(session, user.id)
    if (
        not entitlement
        or entitlement.last_job_id != job_id
        or entitlement.active_job_id != job_id
        or not entitlement.generation_used
    ):
        raise HTTPException(status_code=409, detail="custom pet entitlement mismatch")
    if job.settlement_status != "reserved" or job.reserved_points != CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="custom pet reservation unavailable")
    pet_data = _pet_data(snapshot)
    reserved = _decimal(pet_data.get("reservedBalance"))
    if reserved < job.reserved_points:
        raise HTTPException(status_code=409, detail="custom pet reservation unavailable")
    version, _ = _complete_file_mapping(session, settings, owner_id, job)

    pet_id = f"pet_{uuid.uuid4().hex}"
    now = datetime.now(UTC)
    timestamp = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    skin = job.mapped_skin or "rabbit"
    pets = pet_data.get("pets") if isinstance(pet_data.get("pets"), list) else []
    pet_data.update({
        "pets": [
            *pets,
            {
                "id": pet_id,
                "name": name,
                "skin": skin,
                "assetRef": {"kind": "custom", "templateSkin": skin, "customAssetId": job_id},
                "status": "alive", "hunger": 100, "level": 1, "experience": 0,
                "createdAt": timestamp, "lastUpdated": timestamp, "deathTime": None,
            },
        ],
        "activePetId": pet_id,
        "reservedBalance": int(reserved - job.reserved_points) if (reserved - job.reserved_points) == (reserved - job.reserved_points).to_integral_value() else float(reserved - job.reserved_points),
        "adoptedCount": int(pet_data.get("adoptedCount") or 0) + 1,
        "lastCheckTime": timestamp,
    })
    asset = session.get(CustomPetAsset, job_id)
    if asset is None:
        asset = CustomPetAsset(
            asset_id=job_id,
            user_id=user.id,
            image_version_id=version.id,
            template_skin=skin,
            species_label=job.species_label,
            source_file_id=job.source_file_id,
            ai_generated=True,
            created_at=now,
            updated_at=now,
        )
        session.add(asset)
    else:
        if asset.user_id != user.id:
            raise HTTPException(status_code=404, detail="custom pet asset not found")
        asset.image_version_id = version.id
        asset.template_skin = skin
        asset.species_label = job.species_label
        asset.source_file_id = job.source_file_id
        asset.ai_generated = True
        asset.updated_at = now
    job.status = "adopted"
    job.step = "adopted"
    job.settlement_status = "spent"
    job.pet_id = pet_id
    job.resolved_pet_id = pet_id
    job.updated_at = now
    entitlement.active_job_id = None
    entitlement.updated_at = now
    next_snapshot = _save_snapshot(session, owner_id, snapshot or {}, pet_data)
    session.flush()
    return {"petId": pet_id, "snapshot": next_snapshot}


def _cancel(session: Session, owner_id: str, event: dict[str, Any]) -> dict[str, Any]:
    job_id = str(event.get("jobId") or "")
    if not job_id:
        raise HTTPException(status_code=422, detail="custom pet task not found")
    user = lock_user(session, owner_id)
    snapshot = load_user_snapshot(session, owner_id)
    job = get_owned_job(session, owner_id, job_id, lock=True)
    if job is None:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    if job.status == "cancelled":
        return {"task": _sanitize_task(session, job), "snapshot": snapshot}
    if job.status in ("adopted", "deleting", "deleted"):
        raise HTTPException(status_code=409, detail="custom pet task cannot be cancelled")
    now = datetime.now(UTC)
    refunded = False
    if job.settlement_status == "reserved":
        account = session.get(PetAccount, user.id)
        if account is None:
            raise HTTPException(status_code=409, detail="custom pet reservation unavailable")
        account.balance += job.reserved_points
        account.reserved_balance = max(Decimal(0), account.reserved_balance - job.reserved_points)
        user.updated_at = now
        refunded = True
        job.settlement_status = "released"
    job.status = "cancelled"
    job.step = "cancelled"
    job.updated_at = now
    entitlement = _entitlement(session, user.id)
    if entitlement:
        active_job_id = entitlement.active_job_id
        changed = False
        if active_job_id == job_id:
            entitlement.active_job_id = None
            changed = True
        if entitlement.last_job_id == job_id and active_job_id in (None, job_id):
            entitlement.generation_used = False
            changed = True
        if changed:
            entitlement.updated_at = now
    session.flush()
    if refunded:
        snapshot = load_user_snapshot(session, owner_id)
    return {"task": _sanitize_task(session, job), "snapshot": snapshot}


def _delete_pet(session: Session, owner_id: str, event: dict[str, Any]) -> dict[str, Any]:
    pet_id = str(event.get("petId") or "")
    if not pet_id:
        raise HTTPException(status_code=422, detail="pet id required")
    user = lock_user(session, owner_id)
    snapshot = load_user_snapshot(session, owner_id)
    pet_data = _pet_data(snapshot)
    pets = pet_data.get("pets") if isinstance(pet_data.get("pets"), list) else []
    pet = next((item for item in pets if isinstance(item, dict) and item.get("id") == pet_id), None)
    if not pet:
        prior = session.scalar(
            select(CustomPetJob).where(
                CustomPetJob.user_id == user.id,
                CustomPetJob.pet_id == pet_id,
                CustomPetJob.status.in_(("deleting", "deleted")),
            ).order_by(CustomPetJob.updated_at.desc()).limit(1)
        )
        if prior:
            return {"task": _sanitize_task(session, prior), "snapshot": snapshot}
    if not pet or not isinstance(pet.get("assetRef"), dict) or pet["assetRef"].get("kind") != "custom":
        raise HTTPException(status_code=404, detail="custom pet not found")
    asset_id = str(pet["assetRef"].get("customAssetId") or "")
    job = get_owned_job(session, owner_id, asset_id, lock=True)
    if job is None:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    if job.status == "deleted":
        raise HTTPException(status_code=409, detail="custom pet already deleted")
    remaining = [item for item in pets if not isinstance(item, dict) or item.get("id") != pet_id]
    active_pet_id = pet_data.get("activePetId")
    if active_pet_id == pet_id:
        active_pet_id = next((item.get("id") for item in remaining if isinstance(item, dict) and item.get("status") != "dead"), None)
        if active_pet_id is None and remaining and isinstance(remaining[0], dict):
            active_pet_id = remaining[0].get("id")
    pet_data.update({"pets": remaining, "activePetId": active_pet_id})
    next_snapshot = _save_snapshot(session, owner_id, snapshot or {}, pet_data)
    job.status = "deleting"
    job.step = "deleting"
    job.resolved_pet_id = None
    job.updated_at = datetime.now(UTC)
    session.flush()
    return {"task": _sanitize_task(session, job), "snapshot": next_snapshot}


def _get_asset_urls(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    asset_id = str(event.get("assetId") or "")
    if not asset_id:
        raise HTTPException(status_code=422, detail="custom pet asset not found")
    user = session.scalar(select(User).where(User.openid == owner_id))
    asset = session.get(CustomPetAsset, asset_id)
    job = get_owned_job(session, owner_id, asset_id)
    if asset and (not user or asset.user_id != user.id):
        raise HTTPException(status_code=404, detail="custom pet asset not found")
    if asset is None and job is None:
        raise HTTPException(status_code=404, detail="custom pet asset not found")
    version_id = asset.image_version_id if asset else job.current_image_version_id
    version = session.get(CustomPetImageVersion, version_id) if version_id else None
    mood_files = image_version_files(version) if version else {}
    requested = event.get("moods")
    moods = [mood for mood in requested if mood in CUSTOM_PET_MOODS] if isinstance(requested, list) else list(CUSTOM_PET_MOODS)
    urls: dict[str, dict[str, Any]] = {}
    for mood in dict.fromkeys(moods):
        file_ref = mood_files.get(mood)
        if not isinstance(file_ref, str) or not file_ref:
            continue
        _, storage_column = IMAGE_MOOD_COLUMNS[mood]
        storage_id = getattr(version, storage_column) if version else None
        item = session.get(StorageObject, storage_id) if storage_id else _find_storage_object(session, file_ref)
        if not item:
            continue
        try:
            cloud_path = _decode_cloudbase_file_id(item.legacy_file_id or item.object_path)
            urls[mood] = create_signed_asset_url(
                settings, owner_id=owner_id, asset_id=asset_id, mood=mood, cloud_path=cloud_path,
            )
        except ValueError:
            continue
    return {"assetId": asset_id, "urls": urls}


def _dispatch(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    action = event.get("action")
    if action == "createUploadIntent":
        with session.begin():
            return _create_upload_intent(session, owner_id, settings)
    if action == "submit":
        with session.begin():
            return _submit(session, owner_id, event, settings)
    if action == "getStatus":
        with session.begin():
            return _get_status(session, owner_id, settings)
    if action == "reroll":
        with session.begin():
            return _reroll(session, owner_id, event, settings)
    if action == "adopt":
        with session.begin():
            return _adopt(session, owner_id, event, settings)
    if action == "cancel":
        with session.begin():
            return _cancel(session, owner_id, event)
    if action == "delete":
        with session.begin():
            return _delete_pet(session, owner_id, event)
    if action == "getAssetUrls":
        with session.begin():
            return _get_asset_urls(session, owner_id, event, settings)
    raise HTTPException(status_code=400, detail="unsupported custom pet action")


@router.post("")
def custom_pet_action(
    event: dict[str, Any],
    request: Request,
    owner_id: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
) -> JSONResponse:
    try:
        data = _dispatch(session, owner_id, event, request.app.state.settings)
    except HTTPException as error:
        return JSONResponse(status_code=error.status_code, content={"ok": False, "error": str(error.detail)})
    except Exception:
        return JSONResponse(status_code=500, content={"ok": False, "error": "custom pet operation failed"})
    return JSONResponse(status_code=200, content={"ok": True, "data": data})
