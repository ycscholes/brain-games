from __future__ import annotations

from datetime import UTC, datetime, timedelta
import hashlib
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai_provider import is_configured
from app.auth import get_current_openid
from app.db import CloudDocument, decode_cloudbase_json, get_db_session
from app.files import (
    _decode_cloudbase_file_id,
    _find_storage_object,
    _resolve_storage_file,
    create_signed_asset_url,
    _expired_upload_intent,
    validate_generated_png,
)
from app.snapshots import _document_lock, load_snapshot


SNAPSHOT_COLLECTION = "xiaoyuyuan_user_snapshots"
JOB_COLLECTION = "custom_pet_jobs"
ENTITLEMENT_COLLECTION = "custom_pet_entitlements"
ASSET_COLLECTION = "custom_pet_assets"
CUSTOM_PET_PRICE = 300
MAX_CUSTOM_PET_GENERATIONS = 10
CUSTOM_PET_MOODS = ("idle", "feed", "cuddle", "hungry")
DEFAULT_TRAITS = {
    "primaryColor": "保留原图主色",
    "secondaryColor": "保留原图辅助色",
    "markings": "保留原图明显花纹",
    "bodyShape": "保留原图体型",
    "accessories": "保留原图配饰",
}
ACTIVE_STATUSES = {
    "upload_intent", "uploaded", "analyzing", "generating_idle", "generating_variants",
    "validating", "rerolling", "deleting",
}
router = APIRouter(prefix="/api/custom-pets", tags=["custom-pets"])


def _timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _get_document(session: Session, collection: str, document_id: str, *, lock: bool = False) -> tuple[CloudDocument | None, dict[str, Any] | None]:
    query = select(CloudDocument).where(
        CloudDocument.collection_name == collection,
        CloudDocument.document_id == document_id,
    )
    if lock:
        query = query.with_for_update()
    record = session.scalar(query)
    if record is None:
        return None, None
    payload = decode_cloudbase_json(record.payload)
    return record, payload if isinstance(payload, dict) else None


def _put_document(session: Session, collection: str, document_id: str, payload: dict[str, Any]) -> CloudDocument:
    record, _ = _get_document(session, collection, document_id)
    data = dict(payload)
    data.setdefault("_id", document_id)
    if record:
        record.payload = data
        return record
    record = CloudDocument(collection_name=collection, document_id=document_id, payload=data)
    session.add(record)
    return record


def _owned_task(session: Session, owner_id: str, job_id: str, *, lock: bool = False) -> tuple[CloudDocument, dict[str, Any]]:
    record, task = _get_document(session, JOB_COLLECTION, job_id, lock=lock)
    if not record or not task or task.get("ownerId") != owner_id:
        raise HTTPException(status_code=404, detail="custom pet task not found")
    return record, task


def _generation_count(entitlement: dict[str, Any] | None) -> int:
    if not entitlement:
        return 0
    try:
        count = max(0, int(entitlement.get("customPetGenerationCount") or 0))
    except (TypeError, ValueError, OverflowError):
        count = 0
    return count if count else int(bool(entitlement.get("customPetGenerationUsed")))


def _sanitize_task(task: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(task, dict):
        return None
    return {
        "jobId": task.get("jobId"),
        "status": task.get("status"),
        "step": task.get("step") or task.get("status"),
        "candidateVersion": task.get("candidateVersion") or 1,
        "mappedSkin": task.get("mappedSkin"),
        "speciesLabel": task.get("speciesLabel"),
        "rerollUsed": bool(task.get("rerollUsed")),
        "errorCategory": task.get("errorCategory"),
        "errorCode": task.get("errorCode"),
        "errorMessage": task.get("errorMessage"),
        "retryAfter": task.get("retryAfter"),
        "createdAt": task.get("createdAt"),
        "updatedAt": task.get("updatedAt"),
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


def _save_snapshot(session: Session, owner_id: str, snapshot: dict[str, Any], pet_data: dict[str, Any]) -> dict[str, Any]:
    record, envelope = _get_document(session, SNAPSHOT_COLLECTION, owner_id)
    if not record:
        raise HTTPException(status_code=409, detail="user snapshot unavailable")
    envelope = envelope or {"_id": owner_id, "openid": owner_id}
    now = _timestamp()
    next_snapshot = dict(snapshot)
    next_snapshot.update({
        "openid": owner_id,
        "source": "cloud",
        "createdAt": envelope.get("createdAt") or snapshot.get("createdAt") or now,
        "updatedAt": now,
        "schemaVersion": snapshot.get("schemaVersion") or 1,
        "trainingRecords": snapshot.get("trainingRecords") if isinstance(snapshot.get("trainingRecords"), list) else [],
        "appSettings": snapshot.get("appSettings") if isinstance(snapshot.get("appSettings"), dict) else {},
        "petData": pet_data,
    })
    envelope.update({
        "openid": owner_id,
        "createdAt": envelope.get("createdAt") or next_snapshot["createdAt"],
        "updatedAt": now,
        "snapshot": next_snapshot,
    })
    record.payload = envelope
    return next_snapshot


def _require_ai(settings: Any) -> None:
    if not is_configured(settings):
        raise HTTPException(status_code=503, detail="AI image generation is not configured")


def _find_current_task(session: Session, owner_id: str) -> dict[str, Any] | None:
    records = session.scalars(select(CloudDocument).where(CloudDocument.collection_name == JOB_COLLECTION)).all()
    tasks = [decode_cloudbase_json(record.payload) for record in records]
    owned = [
        task for task in tasks
        if isinstance(task, dict) and task.get("ownerId") == owner_id and task.get("status") != "deleted"
    ]
    owned.sort(key=lambda task: str(task.get("updatedAt") or task.get("createdAt") or ""), reverse=True)
    return owned[0] if owned else None


def _create_upload_intent(session: Session, owner_id: str, settings: Any) -> dict[str, Any]:
    _require_ai(settings)
    snapshot = load_snapshot(session, owner_id)
    pet_data = _pet_data(snapshot)
    _, entitlement = _get_document(session, ENTITLEMENT_COLLECTION, owner_id)
    if _generation_count(entitlement) >= MAX_CUSTOM_PET_GENERATIONS:
        raise HTTPException(status_code=409, detail="自定义宠物生成次数已用完")
    tasks = session.scalars(select(CloudDocument).where(CloudDocument.collection_name == JOB_COLLECTION)).all()
    for record in tasks:
        task = decode_cloudbase_json(record.payload)
        if (
            isinstance(task, dict)
            and task.get("ownerId") == owner_id
            and task.get("status") in ACTIVE_STATUSES
            and not (task.get("status") == "upload_intent" and _expired_upload_intent(task.get("uploadIntentExpiresAt")))
        ):
            raise HTTPException(status_code=409, detail="custom pet task already active")
    try:
        balance = int(pet_data.get("balance") or 0)
    except (ValueError, TypeError, OverflowError):
        balance = 0
    if balance < CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="insufficient pet points")
    now = datetime.now(UTC)
    job_id = f"custom_pet_job_{uuid.uuid4().hex}"
    cloud_path = f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg"
    timestamp = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    task = {
        "_id": job_id,
        "jobId": job_id,
        "ownerId": owner_id,
        "backendManaged": True,
        "status": "upload_intent",
        "step": "upload_intent",
        "cloudPath": cloud_path,
        "sourceFileId": None,
        "candidateVersion": 1,
        "candidateSpriteFileIds": {},
        "mappedSkin": None,
        "speciesLabel": None,
        "traits": DEFAULT_TRAITS,
        "reservedPoints": 0,
        "settlementStatus": "unreserved",
        "rerollUsed": False,
        "attemptsByStep": {},
        "uploadIntentExpiresAt": (now + timedelta(minutes=30)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "createdAt": timestamp,
        "updatedAt": timestamp,
    }
    session.add(CloudDocument(collection_name=JOB_COLLECTION, document_id=job_id, payload=task))
    return {"jobId": job_id, "cloudPath": cloud_path, "maxBytes": 4 * 1024 * 1024}


def _submit(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    _require_ai(settings)
    job_id = str(event.get("jobId") or "")
    source_file_id = str(event.get("sourceFileId") or "")
    if not job_id or not source_file_id:
        raise HTTPException(status_code=422, detail="invalid source file")
    _document_lock(session, owner_id)
    task_record, task = _owned_task(session, owner_id, job_id, lock=True)
    expected = f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg"
    try:
        cloud_path = _decode_cloudbase_file_id(source_file_id)
    except ValueError:
        raise HTTPException(status_code=422, detail="invalid source file") from None
    if cloud_path != expected or task.get("cloudPath") != expected:
        raise HTTPException(status_code=422, detail="invalid source file")
    if task.get("status") != "upload_intent":
        if task.get("sourceFileId") in (source_file_id, cloud_path):
            return {"task": _sanitize_task(task), "snapshot": load_snapshot(session, owner_id)}
        raise HTTPException(status_code=409, detail="upload intent is no longer active")
    if task.get("backendManaged") is not True:
        raise HTTPException(status_code=409, detail="imported custom pet tasks cannot be submitted")
    item = _find_storage_object(session, source_file_id)
    if not item or item.cloud_path != expected or item.byte_size > 4 * 1024 * 1024:
        raise HTTPException(status_code=422, detail="source file was not uploaded")
    snapshot = load_snapshot(session, owner_id)
    pet_data = _pet_data(snapshot)
    try:
        balance = int(pet_data.get("balance") or 0)
    except (ValueError, TypeError, OverflowError):
        balance = 0
    if balance < CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="insufficient pet points")
    _, entitlement = _get_document(session, ENTITLEMENT_COLLECTION, owner_id, lock=True)
    if _generation_count(entitlement) >= MAX_CUSTOM_PET_GENERATIONS:
        raise HTTPException(status_code=409, detail="自定义宠物生成次数已用完")
    if entitlement and entitlement.get("activeJobId") and entitlement.get("activeJobId") != job_id:
        raise HTTPException(status_code=409, detail="custom pet task already active")
    now = _timestamp()
    task.update({
        "status": "uploaded",
        "step": "uploaded",
        "sourceFileId": source_file_id,
        "reservedPoints": CUSTOM_PET_PRICE,
        "settlementStatus": "reserved",
        "updatedAt": now,
    })
    task_record.payload = task
    _put_document(session, ENTITLEMENT_COLLECTION, owner_id, {
        **(entitlement or {}),
        "ownerId": owner_id,
        "activeJobId": job_id,
        "customPetGenerationUsed": False,
        "customPetGenerationCount": _generation_count(entitlement),
        "updatedAt": now,
    })
    pet_data["balance"] = balance - CUSTOM_PET_PRICE
    pet_data["reservedBalance"] = int(pet_data.get("reservedBalance") or 0) + CUSTOM_PET_PRICE
    next_snapshot = _save_snapshot(session, owner_id, snapshot, pet_data)
    session.flush()
    return {"task": _sanitize_task(task), "snapshot": next_snapshot}


def _get_status(session: Session, owner_id: str, settings: Any) -> dict[str, Any]:
    task = _find_current_task(session, owner_id)
    _, entitlement = _get_document(session, ENTITLEMENT_COLLECTION, owner_id)
    count = _generation_count(entitlement)
    configured = is_configured(settings)
    reason = "" if configured and count < MAX_CUSTOM_PET_GENERATIONS else (
        "ai_not_configured" if not configured else "generation_limit_reached"
    )
    return {
        "task": _sanitize_task(task),
        "generationUsed": bool((entitlement or {}).get("customPetGenerationUsed")),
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
    record, task = _owned_task(session, owner_id, job_id, lock=True)
    if task.get("status") == "rerolling":
        return {"task": _sanitize_task(task)}
    if task.get("status") != "preview_ready":
        raise HTTPException(status_code=409, detail="custom pet preview unavailable")
    previous = task.get("candidateSpriteFileIds") if isinstance(task.get("candidateSpriteFileIds"), dict) else {}
    task.update({
        "backendManaged": True,
        "status": "rerolling",
        "step": "rerolling",
        "rerollUsed": True,
        "previousCandidateVersion": task.get("candidateVersion") or 1,
        "previousCandidateSpriteFileIds": previous,
        "candidateVersion": int(task.get("candidateVersion") or 1) + 1,
        "candidateSpriteFileIds": {},
        "errorCode": None,
        "errorCategory": None,
        "errorMessage": None,
        "updatedAt": _timestamp(),
    })
    record.payload = task
    return {"task": _sanitize_task(task)}


def _adopt(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    job_id = str(event.get("jobId") or "")
    name = str(event.get("name") or "").strip()[:10]
    if not job_id or not name:
        raise HTTPException(status_code=422, detail="pet name required")
    _document_lock(session, owner_id)
    _, task = _owned_task(session, owner_id, job_id, lock=True)
    snapshot = load_snapshot(session, owner_id)
    if task.get("status") == "adopted" and task.get("petId"):
        return {"petId": task["petId"], "snapshot": snapshot}
    if task.get("status") != "preview_ready":
        raise HTTPException(status_code=409, detail="custom pet preview unavailable")
    _, entitlement = _get_document(session, ENTITLEMENT_COLLECTION, owner_id, lock=True)
    if (
        not entitlement
        or entitlement.get("jobId") != job_id
        or entitlement.get("activeJobId") != job_id
        or entitlement.get("ownerId") != owner_id
        or not entitlement.get("customPetGenerationUsed")
    ):
        raise HTTPException(status_code=409, detail="custom pet entitlement mismatch")
    candidates = task.get("candidateSpriteFileIds")
    if not isinstance(candidates, dict) or not all(candidates.get(mood) for mood in CUSTOM_PET_MOODS):
        raise HTTPException(status_code=409, detail="custom pet images incomplete")
    reserved_points = int(task.get("reservedPoints") or 0)
    if task.get("settlementStatus") != "reserved" or reserved_points != CUSTOM_PET_PRICE:
        raise HTTPException(status_code=409, detail="custom pet reservation unavailable")
    pet_data = _pet_data(snapshot)
    if int(pet_data.get("reservedBalance") or 0) < reserved_points:
        raise HTTPException(status_code=409, detail="custom pet reservation unavailable")
    candidate_version = int(task.get("candidateVersion") or 1)
    for mood in CUSTOM_PET_MOODS:
        file_id = candidates.get(mood)
        try:
            expected_path = f"users/{owner_id}/custom-pets/{job_id}/candidates/{candidate_version}/{mood}.png"
            if _decode_cloudbase_file_id(str(file_id)) != expected_path:
                raise ValueError("candidate image path does not match task")
            item = _find_storage_object(session, str(file_id))
            if not item or item.cloud_path != expected_path:
                raise ValueError("candidate image mapping is missing")
            image_path = _resolve_storage_file(settings, item)
            image_bytes = image_path.read_bytes()
            if item.byte_size != len(image_bytes) or hashlib.sha256(image_bytes).hexdigest() != item.sha256:
                raise ValueError("candidate image integrity check failed")
            validate_generated_png(image_bytes)
        except (ValueError, OSError):
            raise HTTPException(status_code=409, detail="custom pet images incomplete") from None
    pet_id = f"pet_{uuid.uuid4().hex}"
    now = _timestamp()
    skin = task.get("mappedSkin") or "rabbit"
    pet = {
        "id": pet_id,
        "name": name,
        "skin": skin,
        "assetRef": {"kind": "custom", "templateSkin": skin, "customAssetId": job_id},
        "status": "alive", "hunger": 100, "level": 1, "experience": 0,
        "createdAt": now, "lastUpdated": now, "deathTime": None,
    }
    pets = pet_data.get("pets") if isinstance(pet_data.get("pets"), list) else []
    pet_data.update({
        "pets": [*pets, pet],
        "activePetId": pet_id,
        "reservedBalance": max(0, int(pet_data.get("reservedBalance") or 0) - reserved_points),
        "adoptedCount": int(pet_data.get("adoptedCount") or 0) + 1,
        "lastCheckTime": now,
    })
    next_snapshot = _save_snapshot(session, owner_id, snapshot, pet_data)
    _put_document(session, ASSET_COLLECTION, job_id, {
        "assetId": job_id, "ownerId": owner_id, "templateSkin": skin,
        "speciesLabel": task.get("speciesLabel"), "moodFileIds": candidates,
        "sourceFileId": task.get("sourceFileId"), "aiGenerated": True,
        "createdAt": now, "updatedAt": now,
    })
    task_record, task = _owned_task(session, owner_id, job_id, lock=True)
    task.update({"status": "adopted", "step": "adopted", "settlementStatus": "spent", "petId": pet_id, "updatedAt": now})
    task_record.payload = task
    entitlement["activeJobId"] = None
    entitlement["updatedAt"] = now
    _put_document(session, ENTITLEMENT_COLLECTION, owner_id, entitlement)
    session.flush()
    return {"petId": pet_id, "snapshot": next_snapshot}


def _cancel(session: Session, owner_id: str, event: dict[str, Any]) -> dict[str, Any]:
    job_id = str(event.get("jobId") or "")
    if not job_id:
        raise HTTPException(status_code=422, detail="custom pet task not found")
    _document_lock(session, owner_id)
    record, task = _owned_task(session, owner_id, job_id, lock=True)
    snapshot = load_snapshot(session, owner_id)
    if task.get("status") == "cancelled":
        return {"task": _sanitize_task(task), "snapshot": snapshot}
    if task.get("status") in ("adopted", "deleting", "deleted"):
        raise HTTPException(status_code=409, detail="custom pet task cannot be cancelled")
    now = _timestamp()
    refund = task.get("settlementStatus") == "reserved"
    if refund:
        pet_data = _pet_data(snapshot)
        points = int(task.get("reservedPoints") or CUSTOM_PET_PRICE)
        pet_data["balance"] = int(pet_data.get("balance") or 0) + points
        pet_data["reservedBalance"] = max(0, int(pet_data.get("reservedBalance") or 0) - points)
        snapshot = _save_snapshot(session, owner_id, snapshot, pet_data)
    task.update({
        "status": "cancelled", "step": "cancelled",
        "settlementStatus": "released" if refund else task.get("settlementStatus", "unreserved"),
        "updatedAt": now,
    })
    record.payload = task
    _, entitlement = _get_document(session, ENTITLEMENT_COLLECTION, owner_id)
    if entitlement:
        active_job_id = entitlement.get("activeJobId")
        entitlement_job_id = entitlement.get("jobId")
        changed = False
        if active_job_id == job_id:
            entitlement["activeJobId"] = None
            changed = True
        if entitlement_job_id == job_id and active_job_id in (None, job_id):
            entitlement["customPetGenerationUsed"] = False
            changed = True
        if changed:
            entitlement["updatedAt"] = now
            _put_document(session, ENTITLEMENT_COLLECTION, owner_id, entitlement)
    session.flush()
    return {"task": _sanitize_task(task), "snapshot": snapshot}


def _delete_pet(session: Session, owner_id: str, event: dict[str, Any]) -> dict[str, Any]:
    pet_id = str(event.get("petId") or "")
    if not pet_id:
        raise HTTPException(status_code=422, detail="pet id required")
    _document_lock(session, owner_id)
    snapshot = load_snapshot(session, owner_id)
    pet_data = _pet_data(snapshot)
    pets = pet_data.get("pets") if isinstance(pet_data.get("pets"), list) else []
    pet = next((item for item in pets if isinstance(item, dict) and item.get("id") == pet_id), None)
    if not pet:
        records = session.scalars(select(CloudDocument).where(CloudDocument.collection_name == JOB_COLLECTION)).all()
        for candidate_record in records:
            candidate_task = decode_cloudbase_json(candidate_record.payload)
            if (
                isinstance(candidate_task, dict)
                and candidate_task.get("ownerId") == owner_id
                and candidate_task.get("petId") == pet_id
                and candidate_task.get("status") in ("deleting", "deleted")
            ):
                return {"task": _sanitize_task(candidate_task), "snapshot": snapshot}
    if not pet or not isinstance(pet.get("assetRef"), dict) or pet["assetRef"].get("kind") != "custom":
        raise HTTPException(status_code=404, detail="custom pet not found")
    asset_id = str(pet["assetRef"].get("customAssetId") or "")
    record, task = _owned_task(session, owner_id, asset_id, lock=True)
    if task.get("status") == "deleted":
        raise HTTPException(status_code=409, detail="custom pet already deleted")
    remaining = [item for item in pets if not isinstance(item, dict) or item.get("id") != pet_id]
    active_pet_id = pet_data.get("activePetId")
    if active_pet_id == pet_id:
        active_pet_id = next((item.get("id") for item in remaining if isinstance(item, dict) and item.get("status") != "dead"), None)
        if active_pet_id is None and remaining and isinstance(remaining[0], dict):
            active_pet_id = remaining[0].get("id")
    pet_data.update({"pets": remaining, "activePetId": active_pet_id})
    next_snapshot = _save_snapshot(session, owner_id, snapshot, pet_data)
    task.update({"status": "deleting", "step": "deleting", "updatedAt": _timestamp()})
    record.payload = task
    session.flush()
    return {"task": _sanitize_task(task), "snapshot": next_snapshot}


def _get_asset_urls(session: Session, owner_id: str, event: dict[str, Any], settings: Any) -> dict[str, Any]:
    asset_id = str(event.get("assetId") or "")
    if not asset_id:
        raise HTTPException(status_code=422, detail="custom pet asset not found")
    _, asset = _get_document(session, ASSET_COLLECTION, asset_id)
    _, task = _get_document(session, JOB_COLLECTION, asset_id)
    if asset is None and task is not None:
        asset = {"ownerId": task.get("ownerId"), "moodFileIds": task.get("candidateSpriteFileIds")}
    if not asset or asset.get("ownerId") != owner_id:
        raise HTTPException(status_code=404, detail="custom pet asset not found")
    mood_files = asset.get("moodFileIds") if isinstance(asset.get("moodFileIds"), dict) else {}
    requested = event.get("moods")
    moods = [mood for mood in requested if mood in CUSTOM_PET_MOODS] if isinstance(requested, list) else list(CUSTOM_PET_MOODS)
    urls: dict[str, dict[str, Any]] = {}
    for mood in dict.fromkeys(moods):
        file_id = mood_files.get(mood)
        if not isinstance(file_id, str) or not file_id:
            continue
        item = _find_storage_object(session, file_id)
        if not item:
            continue
        try:
            cloud_path = _decode_cloudbase_file_id(item.file_id or item.cloud_path)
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
            _document_lock(session, owner_id)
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
