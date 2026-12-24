from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.models import PlayObservation

from app.auth import get_current_openid
from app.db import get_db_session
from app.user_repository import invalid_pet_fields, load_user_snapshot, lock_user, write_user_snapshot


SNAPSHOT_COLLECTION = "xiaoyuyuan_user_snapshots"
MAX_BALANCE = 1_000_000_000
MAX_JSON_NUMBER = 1_000_000_000_000

router = APIRouter(prefix="/api/user-data", tags=["user-data"])


class SnapshotSyncRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    snapshot: dict[str, Any]
    action: str | None = None
    confirm_destructive_sync: bool = Field(default=False, alias="confirmDestructiveSync")


def _validate_json_numbers(value: Any, path: str = "snapshot", depth: int = 0) -> None:
    if depth > 48:
        raise ValueError(f"{path} exceeds the allowed nesting depth")
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError(f"{path} contains a non-string object key")
            _validate_json_numbers(item, f"{path}.{key}", depth + 1)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _validate_json_numbers(item, f"{path}[{index}]", depth + 1)
        return
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return
    if isinstance(value, (int, float)):
        if not math.isfinite(value) or abs(value) > MAX_JSON_NUMBER:
            raise ValueError(f"{path} contains an invalid number")
        return
    raise ValueError(f"{path} contains a non-JSON value")


def _validate_date(value: Any, path: str) -> None:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{path} must be a non-empty date string")
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"{path} must be an ISO date string") from error


def validate_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(snapshot, dict):
        raise ValueError("snapshot must be an object")
    _validate_json_numbers(snapshot)
    schema_version = snapshot.get("schemaVersion")
    if isinstance(schema_version, bool) or not isinstance(schema_version, int) or schema_version < 1:
        raise ValueError("snapshot.schemaVersion must be a positive integer")
    if not isinstance(snapshot.get("trainingRecords"), list):
        raise ValueError("snapshot.trainingRecords must be an array")
    if not isinstance(snapshot.get("petData"), dict):
        raise ValueError("snapshot.petData must be an object")
    if not isinstance(snapshot.get("appSettings"), dict):
        raise ValueError("snapshot.appSettings must be an object")
    _validate_date(snapshot.get("createdAt"), "snapshot.createdAt")
    _validate_date(snapshot.get("updatedAt"), "snapshot.updatedAt")
    if "stickerRewardLedger" in snapshot and not isinstance(snapshot["stickerRewardLedger"], dict):
        raise ValueError("snapshot.stickerRewardLedger must be an object")

    record_ids: set[str] = set()
    for index, record in enumerate(snapshot["trainingRecords"]):
        path = f"snapshot.trainingRecords[{index}]"
        if not isinstance(record, dict):
            raise ValueError(f"{path} must be an object")
        for key in ("id", "gameId"):
            if not isinstance(record.get(key), str) or not record[key].strip():
                raise ValueError(f"{path}.{key} must be a non-empty string")
        if record["id"] in record_ids:
            raise ValueError(f"{path}.id must be unique within the snapshot")
        record_ids.add(record["id"])
        _validate_date(record.get("playedAt"), f"{path}.playedAt")
        if "mode" in record and not isinstance(record["mode"], str):
            raise ValueError(f"{path}.mode must be a string")
        for key in ("score", "awardedPoints"):
            value = record.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{path}.{key} must be a finite number")
        if record.get("outcome") not in ("completed", "interrupted"):
            raise ValueError(f"{path}.outcome is invalid")
        if record.get("difficulty") is not None and record["difficulty"] not in ("normal", "hard"):
            raise ValueError(f"{path}.difficulty is invalid")
        if "durationSeconds" in record:
            duration = record["durationSeconds"]
            if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration < 0:
                raise ValueError(f"{path}.durationSeconds is invalid")

    pet_data = snapshot["petData"]
    pets = pet_data.get("pets", [])
    if not isinstance(pets, list):
        raise ValueError("snapshot.petData.pets must be an array")
    pet_ids: set[str] = set()
    for index, pet in enumerate(pets):
        path = f"snapshot.petData.pets[{index}]"
        if not isinstance(pet, dict):
            raise ValueError(f"{path} must be an object")
        for key in ("id", "name", "skin", "status"):
            if not isinstance(pet.get(key), str) or not pet[key].strip():
                raise ValueError(f"{path}.{key} must be a non-empty string")
        if pet["id"] in pet_ids:
            raise ValueError(f"{path}.id must be unique within the snapshot")
        pet_ids.add(pet["id"])
        for key in ("createdAt", "lastUpdated"):
            _validate_date(pet.get(key), f"{path}.{key}")
        for key in ("hunger", "level", "experience"):
            value = pet.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{path}.{key} must be a finite number")
        if pet.get("deathTime") is not None and not isinstance(pet["deathTime"], str):
            raise ValueError(f"{path}.deathTime must be a string or null")
        if isinstance(pet.get("deathTime"), str):
            _validate_date(pet["deathTime"], f"{path}.deathTime")
        if "assetRef" in pet:
            if not isinstance(pet["assetRef"], dict):
                raise ValueError(f"{path}.assetRef must be an object")
            for key in ("kind", "skin", "templateSkin", "customAssetId"):
                if key in pet["assetRef"] and not isinstance(pet["assetRef"][key], str):
                    raise ValueError(f"{path}.assetRef.{key} must be a string")
            asset_ref = pet["assetRef"]
            if asset_ref.get("kind") == "standard" and not asset_ref.get("skin"):
                raise ValueError(f"{path}.assetRef.skin must be a non-empty string")
            if asset_ref.get("kind") == "custom" and not (
                asset_ref.get("templateSkin") and asset_ref.get("customAssetId")
            ):
                raise ValueError(f"{path}.assetRef custom fields are incomplete")
            if asset_ref.get("customAssetId") and asset_ref.get("kind") != "custom":
                raise ValueError(f"{path}.assetRef.customAssetId requires a custom asset")
    if pet_data.get("activePetId") is not None and not isinstance(pet_data.get("activePetId"), str):
        raise ValueError("snapshot.petData.activePetId must be a string or null")
    if pet_data.get("activePetId") is not None and pet_data["activePetId"] not in pet_ids:
        raise ValueError("snapshot.petData.activePetId must refer to a pet in the snapshot")
    for key in ("adoptedCount",):
        if key in pet_data:
            value = pet_data[key]
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ValueError(f"snapshot.petData.{key} must be a non-negative integer")
    if "lastCheckTime" in pet_data and not isinstance(pet_data["lastCheckTime"], str):
        raise ValueError("snapshot.petData.lastCheckTime must be a string")
    if "lastCheckTime" in pet_data:
        _validate_date(pet_data["lastCheckTime"], "snapshot.petData.lastCheckTime")
    for balance_key in ("balance", "reservedBalance"):
        balance = pet_data.get(balance_key, 0)
        if isinstance(balance, bool) or not isinstance(balance, (int, float)):
            raise ValueError(f"snapshot.petData.{balance_key} must be a number")
        if not math.isfinite(balance) or balance < 0 or balance > MAX_BALANCE:
            raise ValueError(f"snapshot.petData.{balance_key} is outside the allowed range")
    app_settings = snapshot["appSettings"]
    for key in ("soundEnabled", "musicEnabled", "vibrationEnabled", "reducedMotion", "onboardingCompleted", "privacyAccepted"):
        if key in app_settings and not isinstance(app_settings[key], bool):
            raise ValueError(f"snapshot.appSettings.{key} must be a boolean")
    for key, minimum in (("version", 1), ("recommendationSessionCount", 0)):
        if key in app_settings:
            value = app_settings[key]
            if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
                raise ValueError(f"snapshot.appSettings.{key} must be an integer of at least {minimum}")
    if "updatedAt" in app_settings:
        _validate_date(app_settings["updatedAt"], "snapshot.appSettings.updatedAt")

    ledger = snapshot.get("stickerRewardLedger", {})
    claims = ledger.get("claims", []) if isinstance(ledger, dict) else []
    if not isinstance(claims, list):
        raise ValueError("snapshot.stickerRewardLedger.claims must be an array")
    claim_urls: set[str] = set()
    for index, claim in enumerate(claims):
        path = f"snapshot.stickerRewardLedger.claims[{index}]"
        if not isinstance(claim, dict):
            raise ValueError(f"{path} must be an object")
        for key in ("postUrl", "dayKey", "rewardedAt"):
            if not isinstance(claim.get(key), str) or not claim[key].strip():
                raise ValueError(f"{path}.{key} must be a non-empty string")
        if claim["postUrl"] in claim_urls:
            raise ValueError(f"{path}.postUrl must be unique within the snapshot")
        claim_urls.add(claim["postUrl"])
        _validate_date(claim["rewardedAt"], f"{path}.rewardedAt")

    normalized = dict(snapshot)
    normalized_pet_data = dict(pet_data)
    normalized_pet_data.setdefault("pets", [])
    normalized_pet_data.setdefault("balance", 0)
    normalized_pet_data.setdefault("reservedBalance", 0)
    normalized["petData"] = normalized_pet_data
    normalized.setdefault("stickerRewardLedger", {"claims": []})
    try:
        json.dumps(normalized, allow_nan=False)
    except (TypeError, ValueError) as error:
        raise ValueError("snapshot must contain valid JSON values") from error
    return normalized


def _array_length(value: Any) -> int:
    return len(value) if isinstance(value, list) else 0


def _stats(snapshot: dict[str, Any] | None) -> dict[str, Any]:
    if not snapshot:
        return {"trainingRecords": 0, "pets": 0, "balance": 0, "hasSettings": False}
    pet_data = snapshot.get("petData") if isinstance(snapshot.get("petData"), dict) else {}
    app_settings = snapshot.get("appSettings") if isinstance(snapshot.get("appSettings"), dict) else {}
    return {
        "trainingRecords": _array_length(snapshot.get("trainingRecords")),
        "pets": _array_length(pet_data.get("pets")),
        "balance": float(pet_data.get("balance", 0) or 0) + float(pet_data.get("reservedBalance", 0) or 0),
        "hasSettings": bool(app_settings.get("onboardingCompleted") or app_settings.get("privacyAccepted")),
    }


def _has_meaningful_data(snapshot: dict[str, Any] | None) -> bool:
    stats = _stats(snapshot)
    return bool(stats["trainingRecords"] or stats["pets"] or stats["balance"] or stats["hasSettings"])


def is_suspicious_destructive_sync(existing: dict[str, Any] | None, incoming: dict[str, Any]) -> bool:
    if not _has_meaningful_data(existing):
        return False
    if not _has_meaningful_data(incoming):
        return True
    existing_stats = _stats(existing)
    incoming_stats = _stats(incoming)
    record_drop = existing_stats["trainingRecords"] - incoming_stats["trainingRecords"]
    if existing_stats["pets"] > 0 and incoming_stats["pets"] == 0:
        return True
    if (
        existing_stats["trainingRecords"] >= 5
        and record_drop >= 5
        and incoming_stats["trainingRecords"] * 2 < existing_stats["trainingRecords"]
    ):
        return True
    if (
        existing_stats["balance"] >= 100
        and incoming_stats["balance"] == 0
        and incoming_stats["trainingRecords"] < existing_stats["trainingRecords"]
    ):
        return True
    return False


def _custom_pets(snapshot: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(snapshot, dict):
        return []
    pet_data = snapshot.get("petData")
    pets = pet_data.get("pets") if isinstance(pet_data, dict) else None
    return [
        pet for pet in pets
        if isinstance(pet, dict)
        and isinstance(pet.get("assetRef"), dict)
        and pet["assetRef"].get("kind") == "custom"
    ] if isinstance(pets, list) else []


def _timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _document_lock(session: Session, openid: str) -> None:
    """Compatibility name for the shared relational owner lock used by custom-pet routes."""
    lock_user(session, openid)


def load_snapshot(session: Session, openid: str) -> dict[str, Any] | None:
    return load_user_snapshot(session, openid)


def sync_snapshot(
    session: Session,
    openid: str,
    incoming_snapshot: dict[str, Any],
    *,
    action: str | None = None,
    confirm_destructive_sync: bool = False,
) -> dict[str, str]:
    try:
        incoming = validate_snapshot(incoming_snapshot)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    owner = lock_user(session, openid)
    existing_snapshot = load_user_snapshot(session, openid)

    allow_clear = action == "clearProductData" and confirm_destructive_sync is True
    if allow_clear:
        session.execute(delete(PlayObservation).where(PlayObservation.user_id == owner.id))
    if not allow_clear and is_suspicious_destructive_sync(existing_snapshot, incoming):
        raise HTTPException(status_code=409, detail="destructive user snapshot sync rejected")

    timestamp = _timestamp()
    created_at = (
        (existing_snapshot or {}).get("createdAt")
        or incoming.get("createdAt")
        or timestamp
    )
    updated_at = incoming.get("updatedAt") or timestamp

    next_snapshot = dict(incoming)
    if not allow_clear:
        existing_pet_data = existing_snapshot.get("petData", {}) if existing_snapshot else {}
        existing_pet_data = existing_pet_data if isinstance(existing_pet_data, dict) else {}
        incoming_pet_data = dict(incoming["petData"])
        existing_custom = _custom_pets(existing_snapshot)
        owned_custom = {pet.get("id"): pet for pet in existing_custom}
        accepted_pets: list[dict[str, Any]] = []
        for pet in incoming_pet_data["pets"]:
            if not isinstance(pet, dict):
                continue
            asset_ref = pet.get("assetRef")
            if isinstance(asset_ref, dict) and asset_ref.get("kind") == "custom":
                original = owned_custom.get(pet.get("id"))
                if original is None:
                    continue
                pet = dict(pet)
                pet["assetRef"] = original.get("assetRef")
                accepted_pets.append(pet)
            elif pet.get("id") not in owned_custom:
                accepted_pets.append(pet)
        accepted_custom_ids = {
            pet.get("id") for pet in accepted_pets
            if isinstance(pet, dict)
            and isinstance(pet.get("assetRef"), dict)
            and pet["assetRef"].get("kind") == "custom"
        }
        merged_pets = [
            *accepted_pets,
            *[pet for pet in existing_custom if pet.get("id") not in accepted_custom_ids],
        ]
        incoming_pet_data["pets"] = merged_pets
        merged_pet_ids = {pet["id"] for pet in merged_pets}
        if incoming_pet_data.get("activePetId") not in merged_pet_ids:
            existing_active_id = existing_pet_data.get("activePetId")
            incoming_pet_data["activePetId"] = existing_active_id if existing_active_id in merged_pet_ids else None
        has_reservation = float(existing_pet_data.get("reservedBalance", 0) or 0) > 0
        if has_reservation:
            incoming_pet_data["balance"] = existing_pet_data.get("balance", 0)
            incoming_pet_data["reservedBalance"] = existing_pet_data.get("reservedBalance", 0)
        next_snapshot["petData"] = incoming_pet_data

    # Legacy values may round-trip, but clients cannot introduce or worsen them.
    prior = {p["id"]: p for p in (existing_snapshot or {}).get("petData", {}).get("pets", [])}
    for pet in next_snapshot["petData"].get("pets", []):
        for key in invalid_pet_fields(pet):
            if prior.get(pet["id"], {}).get(key) != pet[key]:
                raise HTTPException(status_code=422, detail=f"invalid pet {key}")

    next_snapshot.update({"openid": openid, "source": "cloud", "createdAt": created_at, "updatedAt": updated_at})
    saved = write_user_snapshot(session, openid, next_snapshot)
    return {"updatedAt": saved["updatedAt"]}


@router.get("")
def get_user_data(
    openid: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, Any]:
    with session.begin():
        return {"snapshot": load_snapshot(session, openid)}


@router.post("")
def sync_user_data(
    payload: SnapshotSyncRequest,
    request: Request,
    openid: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, str]:
    if request.headers.get("content-length"):
        try:
            request_size = int(request.headers["content-length"])
        except ValueError:
            raise HTTPException(status_code=400, detail="invalid content length") from None
        if request_size > request.app.state.settings.max_snapshot_bytes:
            raise HTTPException(status_code=413, detail="snapshot request is too large")
    with session.begin():
        return sync_snapshot(
            session,
            openid,
            payload.snapshot,
            action=payload.action,
            confirm_destructive_sync=payload.confirm_destructive_sync,
        )
