from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
import math
from pathlib import Path, PurePosixPath
from typing import Any, Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.storage_paths import encoded_object_relative_path, storage_reference_aliases
from app.models import (
    CustomPetAsset,
    CustomPetEntitlement,
    CustomPetImageVersion,
    CustomPetJob,
    Pet,
    StorageObject,
    User,
)
from app.user_repository import ensure_user, load_user_snapshot, write_user_snapshot


LEGACY_COLLECTIONS = {
    "xiaoyuyuan_user_snapshots": "snapshots",
    "custom_pet_jobs": "jobs",
    "custom_pet_entitlements": "entitlements",
    "custom_pet_assets": "assets",
}
MOODS = ("idle", "feed", "cuddle", "hungry")
JOB_STATUSES = {
    "upload_intent", "uploaded", "analyzing", "generating_idle", "generating_variants",
    "validating", "preview_ready", "rerolling", "failed", "cancelled", "adopted",
    "deleting", "deleted",
}
SETTLEMENT_STATES = {"unreserved", "reserved", "spent", "released"}
NON_REFUNDABLE_RESERVATION_STATUSES = {"cancelled", "adopted", "deleting", "deleted"}
OUTCOMES = {"completed", "interrupted"}
DIFFICULTIES = {"normal", "hard"}


class CloudBaseExtendedJSONError(ValueError):
    """A BSON Extended JSON value that cannot safely enter the business model."""


class LegacyFieldError(ValueError):
    def __init__(self, category: str, field_name: str) -> None:
        super().__init__(category)
        self.category = category
        self.field_name = field_name


def decode_cloudbase_json(value: Any) -> Any:
    """Decode the supported backup-only BSON wrappers without changing the backup."""
    if isinstance(value, list):
        return [decode_cloudbase_json(item) for item in value]
    if not isinstance(value, dict):
        if isinstance(value, float) and not math.isfinite(value):
            raise CloudBaseExtendedJSONError("non-finite JSON number")
        return value

    if len(value) == 1:
        key, wrapped = next(iter(value.items()))
        if key in ("$numberInt", "$numberLong", "$numberDouble", "$numberDecimal"):
            if not isinstance(wrapped, str):
                raise CloudBaseExtendedJSONError("number wrapper must contain a string")
            try:
                if key == "$numberInt":
                    result: int | float | Decimal = int(wrapped)
                    if not -(2**31) <= result < 2**31:
                        raise ValueError
                elif key == "$numberLong":
                    result = int(wrapped)
                    if not -(2**63) <= result < 2**63:
                        raise ValueError
                elif key == "$numberDecimal":
                    result = Decimal(wrapped)
                else:
                    result = float(wrapped)
            except (ValueError, InvalidOperation, OverflowError) as error:
                raise CloudBaseExtendedJSONError("number wrapper is invalid") from error
            if isinstance(result, float) and not math.isfinite(result):
                raise CloudBaseExtendedJSONError("number wrapper is not finite")
            if isinstance(result, Decimal) and not result.is_finite():
                raise CloudBaseExtendedJSONError("number wrapper is not finite")
            return result
        if key == "$date":
            if isinstance(wrapped, dict):
                decoded = decode_cloudbase_json(wrapped)
                if isinstance(decoded, bool) or not isinstance(decoded, int):
                    raise CloudBaseExtendedJSONError("date epoch must be an integer millisecond value")
                try:
                    value = datetime.fromtimestamp(decoded / 1000, tz=UTC)
                except (OverflowError, OSError, ValueError) as error:
                    raise CloudBaseExtendedJSONError("date epoch is invalid") from error
                return _iso(value)
            if isinstance(wrapped, str):
                try:
                    parsed = datetime.fromisoformat(wrapped.replace("Z", "+00:00"))
                except ValueError as error:
                    raise CloudBaseExtendedJSONError("date string is invalid") from error
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=UTC)
                return _iso(parsed)
            raise CloudBaseExtendedJSONError("date wrapper has an unsupported value")
        if isinstance(key, str) and key.startswith("$"):
            raise CloudBaseExtendedJSONError("unsupported Extended JSON wrapper")

    for key in value:
        if isinstance(key, str) and key.startswith("$"):
            raise CloudBaseExtendedJSONError("Extended JSON wrapper is mixed with other fields")
    return {key: decode_cloudbase_json(item) for key, item in value.items()}


def _iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _date(value: Any, field_name: str, *, nullable: bool = False) -> datetime | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or not value:
        raise LegacyFieldError("invalid_type", field_name)
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise LegacyFieldError("invalid_date", field_name) from error
    if result.tzinfo is None:
        result = result.replace(tzinfo=UTC)
    return result.astimezone(UTC)


def _string(value: Any, field_name: str, *, nullable: bool = False, nonempty: bool = True) -> str | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or (nonempty and not value):
        raise LegacyFieldError("invalid_type", field_name)
    return value


def _boolean(value: Any, field_name: str, *, default: bool | None = None) -> bool:
    if value is None and default is not None:
        return default
    if not isinstance(value, bool):
        raise LegacyFieldError("invalid_type", field_name)
    return value


def _integer(value: Any, field_name: str, *, minimum: int = 0, default: int | None = None) -> int:
    if value is None and default is not None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise LegacyFieldError("invalid_type", field_name)
    return value


def _number(value: Any, field_name: str, *, minimum: Decimal | None = None) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise LegacyFieldError("invalid_type", field_name)
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise LegacyFieldError("invalid_number", field_name) from error
    if not result.is_finite() or (minimum is not None and result < minimum):
        raise LegacyFieldError("invalid_number", field_name)
    return result


def _object(value: Any, field_name: str, allowed: set[str]) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise LegacyFieldError("invalid_type", field_name)
    extra = set(value) - allowed
    if extra:
        raise LegacyFieldError("unknown_field", f"{field_name}.{sorted(extra)[0]}")
    return value


def _json_safe(value: Any, field_name: str = "traits") -> Any:
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise LegacyFieldError("invalid_number", field_name)
        if value == value.to_integral_value():
            return int(value)
        result = float(value)
        if not math.isfinite(result):
            raise LegacyFieldError("invalid_number", field_name)
        if Decimal(str(result)) != value:
            raise LegacyFieldError("decimal_precision_loss", field_name)
        return result
    if isinstance(value, list):
        return [_json_safe(item, f"{field_name}[{index}]") for index, item in enumerate(value)]
    if isinstance(value, dict):
        return {key: _json_safe(item, f"{field_name}.{key}") for key, item in value.items()}
    return value


def _known_fields(value: dict[str, Any], allowed: set[str], path: str) -> None:
    extras = set(value) - allowed
    if extras:
        raise LegacyFieldError("unknown_field", f"{path}.{sorted(extras)[0]}")


def _mood_files(value: Any, field_name: str) -> dict[str, str | None]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise LegacyFieldError("invalid_type", field_name)
    extras = set(value) - set(MOODS)
    if extras:
        raise LegacyFieldError("unknown_field", f"{field_name}.{sorted(extras)[0]}")
    result: dict[str, str | None] = {}
    for mood in MOODS:
        if mood in value:
            result[mood] = _string(value[mood], f"{field_name}.{mood}", nullable=True, nonempty=False)
    return result


@dataclass
class LegacyPlan:
    snapshots: list[dict[str, Any]] = field(default_factory=list)
    jobs: list[dict[str, Any]] = field(default_factory=list)
    entitlements: list[dict[str, Any]] = field(default_factory=list)
    assets: list[dict[str, Any]] = field(default_factory=list)
    objects: list[dict[str, Any]] = field(default_factory=list)
    diagnostics: list[dict[str, Any]] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=lambda: {
        "snapshots": 0, "jobs": 0, "entitlements": 0, "assets": 0, "storageObjects": 0,
        "fileReferences": 0, "resolvedFileReferences": 0, "unresolvedFileReferences": 0,
    })

    @property
    def blocking(self) -> bool:
        return any(item["blocking"] for item in self.diagnostics)


def _parse_snapshot(payload: dict[str, Any], row_index: int) -> dict[str, Any]:
    allowed_envelope = {"_id", "openid", "createdAt", "updatedAt", "snapshot"}
    _known_fields(payload, allowed_envelope, "snapshotDocument")
    owner = _string(payload.get("openid"), "openid")
    legacy_document_id = _string(payload.get("_id"), "_id", nullable=True)
    nested = payload.get("snapshot")
    if not isinstance(nested, dict):
        raise LegacyFieldError("invalid_type", "snapshot")
    snap = dict(nested)
    allowed_snapshot = {
        "schemaVersion", "openid", "createdAt", "updatedAt", "source", "trainingRecords",
        "petData", "appSettings", "stickerRewardLedger",
    }
    _known_fields(snap, allowed_snapshot, "snapshot")
    if snap.get("openid", owner) != owner:
        raise LegacyFieldError("owner_key_mismatch", "snapshot.openid")
    schema_version = _integer(snap.get("schemaVersion"), "snapshot.schemaVersion", minimum=1)
    created_at = _date(snap.get("createdAt", payload.get("createdAt")), "createdAt")
    updated_at = _date(snap.get("updatedAt", payload.get("updatedAt")), "updatedAt")
    source = _string(snap.get("source", "cloud"), "snapshot.source", nullable=True)
    records_raw = snap.get("trainingRecords")
    if not isinstance(records_raw, list):
        raise LegacyFieldError("invalid_type", "snapshot.trainingRecords")
    records = []
    record_ids: set[str] = set()
    record_fields = {"id", "gameId", "mode", "difficulty", "outcome", "score", "awardedPoints", "durationSeconds", "playedAt"}
    for index, raw in enumerate(records_raw):
        path = f"trainingRecords[{index}]"
        row = _object(raw, path, record_fields)
        record_id = _string(row.get("id"), f"{path}.id")
        if record_id in record_ids:
            raise LegacyFieldError("duplicate_id", "trainingRecords.id")
        record_ids.add(record_id)
        game_id = _string(row.get("gameId"), f"{path}.gameId")
        outcome = _string(row.get("outcome"), f"{path}.outcome")
        if outcome not in OUTCOMES:
            raise LegacyFieldError("unknown_enum", f"{path}.outcome")
        difficulty = _string(row.get("difficulty"), f"{path}.difficulty", nullable=True)
        if difficulty not in (None, *DIFFICULTIES):
            raise LegacyFieldError("unknown_enum", f"{path}.difficulty")
        mode = _string(row.get("mode"), f"{path}.mode", nullable=True, nonempty=False)
        score = _number(row.get("score"), f"{path}.score")
        awarded = _number(row.get("awardedPoints"), f"{path}.awardedPoints")
        duration = _number(row["durationSeconds"], f"{path}.durationSeconds", minimum=Decimal(0)) if "durationSeconds" in row and row["durationSeconds"] is not None else None
        records.append({
            "id": record_id, "gameId": game_id, "mode": mode, "difficulty": difficulty,
            "outcome": outcome, "score": score, "awardedPoints": awarded,
            "durationSeconds": duration, "playedAt": _date(row.get("playedAt"), f"{path}.playedAt"),
        })

    pet_data_raw = snap.get("petData")
    pet_data = _object(pet_data_raw, "petData", {
        "pets", "activePetId", "balance", "reservedBalance", "adoptedCount", "lastCheckTime",
    })
    pets_raw = pet_data.get("pets", [])
    if not isinstance(pets_raw, list):
        raise LegacyFieldError("invalid_type", "petData.pets")
    pets = []
    pet_ids: set[str] = set()
    pet_fields = {"id", "name", "skin", "status", "hunger", "level", "experience", "createdAt", "lastUpdated", "deathTime", "assetRef"}
    for index, raw in enumerate(pets_raw):
        path = f"petData.pets[{index}]"
        pet = _object(raw, path, pet_fields)
        pet_id = _string(pet.get("id"), f"{path}.id")
        if pet_id in pet_ids:
            raise LegacyFieldError("duplicate_id", "petData.pets.id")
        pet_ids.add(pet_id)
        asset_ref_raw = pet.get("assetRef", {})
        asset_ref = _object(asset_ref_raw, f"{path}.assetRef", {"kind", "skin", "templateSkin", "customAssetId"})
        normalized_ref = {
            key: _string(asset_ref[key], f"{path}.assetRef.{key}", nullable=True)
            for key in ("kind", "skin", "templateSkin", "customAssetId") if key in asset_ref
        }
        pets.append({
            "id": pet_id,
            "name": _string(pet.get("name"), f"{path}.name"),
            "skin": _string(pet.get("skin"), f"{path}.skin"),
            "status": _string(pet.get("status"), f"{path}.status"),
            "hunger": _number(pet.get("hunger"), f"{path}.hunger"),
            "level": _number(pet.get("level"), f"{path}.level"),
            "experience": _number(pet.get("experience"), f"{path}.experience"),
            "createdAt": _date(pet.get("createdAt"), f"{path}.createdAt"),
            "lastUpdated": _date(pet.get("lastUpdated"), f"{path}.lastUpdated"),
            "deathTime": _date(pet.get("deathTime"), f"{path}.deathTime", nullable=True),
            "assetRef": normalized_ref,
        })
    active_pet_id = _string(pet_data.get("activePetId"), "petData.activePetId", nullable=True)
    if active_pet_id is not None and active_pet_id not in pet_ids:
        raise LegacyFieldError("unresolved_reference", "petData.activePetId")
    balance = _number(pet_data.get("balance", 0), "petData.balance", minimum=Decimal(0))
    reserved = _number(pet_data.get("reservedBalance", 0), "petData.reservedBalance", minimum=Decimal(0))
    if balance > Decimal(1_000_000_000) or reserved > Decimal(1_000_000_000):
        raise LegacyFieldError("out_of_range", "petData.balance")
    adopted_count = _integer(pet_data.get("adoptedCount"), "petData.adoptedCount", default=len(pets))
    last_check_time = _date(pet_data["lastCheckTime"], "petData.lastCheckTime", nullable=True) if "lastCheckTime" in pet_data else None

    settings_raw = snap.get("appSettings")
    settings = _object(settings_raw, "appSettings", {
        "version", "soundEnabled", "musicEnabled", "vibrationEnabled", "reducedMotion",
        "onboardingCompleted", "privacyAccepted", "recommendationSessionCount", "updatedAt",
    })
    normalized_settings = {
        "version": _integer(settings.get("version"), "appSettings.version", minimum=1, default=1),
        "soundEnabled": _boolean(settings.get("soundEnabled"), "appSettings.soundEnabled", default=True),
        "musicEnabled": _boolean(settings.get("musicEnabled"), "appSettings.musicEnabled", default=True),
        "vibrationEnabled": _boolean(settings.get("vibrationEnabled"), "appSettings.vibrationEnabled", default=True),
        "reducedMotion": _boolean(settings.get("reducedMotion"), "appSettings.reducedMotion", default=False),
        "onboardingCompleted": _boolean(settings.get("onboardingCompleted"), "appSettings.onboardingCompleted", default=False),
        "privacyAccepted": _boolean(settings.get("privacyAccepted"), "appSettings.privacyAccepted", default=False),
        "recommendationSessionCount": _integer(settings.get("recommendationSessionCount"), "appSettings.recommendationSessionCount", default=0),
        "updatedAt": _date(settings.get("updatedAt", _iso(updated_at)), "appSettings.updatedAt"),
    }

    ledger_raw = snap.get("stickerRewardLedger", {})
    ledger = _object(ledger_raw, "stickerRewardLedger", {"claims"})
    claims_raw = ledger.get("claims", [])
    if not isinstance(claims_raw, list):
        raise LegacyFieldError("invalid_type", "stickerRewardLedger.claims")
    claims = []
    claim_ids: set[str] = set()
    for index, raw in enumerate(claims_raw):
        path = f"stickerRewardLedger.claims[{index}]"
        claim = _object(raw, path, {"postUrl", "dayKey", "rewardedAt"})
        post_url = _string(claim.get("postUrl"), f"{path}.postUrl")
        if post_url in claim_ids:
            raise LegacyFieldError("duplicate_id", "stickerRewardLedger.claims.postUrl")
        claim_ids.add(post_url)
        claims.append({
            "postUrl": post_url,
            "dayKey": _string(claim.get("dayKey"), f"{path}.dayKey"),
            "rewardedAt": _date(claim.get("rewardedAt"), f"{path}.rewardedAt"),
        })

    normalized = {
        "schemaVersion": schema_version,
        "openid": owner,
        "createdAt": created_at,
        "updatedAt": updated_at,
        "source": source or "cloud",
        "trainingRecords": records,
        "petData": {
            "pets": pets, "activePetId": active_pet_id, "balance": balance,
            "reservedBalance": reserved, "adoptedCount": adopted_count,
            **({"lastCheckTime": last_check_time} if last_check_time else {}),
        },
        "appSettings": normalized_settings,
        "stickerRewardLedger": {"claims": claims},
    }
    return {
        "owner": owner, "snapshot": normalized, "rowIndex": row_index,
        "legacy_document_id": legacy_document_id,
    }


def _parse_job(payload: dict[str, Any], row_index: int) -> dict[str, Any]:
    fields = {
        "_id", "jobId", "ownerId", "status", "step", "backendManaged", "sourceFileId", "cloudPath",
        "candidateVersion", "previousCandidateVersion", "candidateSpriteFileIds", "previousCandidateSpriteFileIds",
        "mappedSkin", "speciesLabel", "traits", "reservedPoints", "settlementStatus", "rerollUsed", "petId",
        "resolvedPetId", "uploadIntentExpiresAt", "workerLockToken", "workerLockUntil", "retryAfter",
        "errorCategory", "errorCode", "errorMessage", "deletedRoot", "createdAt", "updatedAt", "attemptsByStep",
    }
    _known_fields(payload, fields, "job")
    job_id = _string(payload.get("jobId", payload.get("_id")), "jobId")
    if payload.get("_id") not in (None, job_id):
        raise LegacyFieldError("id_mismatch", "jobId")
    owner = _string(payload.get("ownerId"), "ownerId")
    status = _string(payload.get("status"), "status")
    if status not in JOB_STATUSES:
        raise LegacyFieldError("unknown_enum", "status")
    step = _string(payload.get("step"), "step", nullable=True)
    if step is not None and not step:
        step = None
    backend_managed = _boolean(payload["backendManaged"], "backendManaged") if "backendManaged" in payload else False
    candidate_version = _integer(payload.get("candidateVersion"), "candidateVersion", minimum=1, default=1)
    previous_version = _integer(payload.get("previousCandidateVersion"), "previousCandidateVersion", minimum=1) if payload.get("previousCandidateVersion") is not None else None
    traits = payload.get("traits")
    if traits is not None and not isinstance(traits, dict):
        raise LegacyFieldError("invalid_type", "traits")
    attempts = payload.get("attemptsByStep", {})
    if not isinstance(attempts, dict):
        raise LegacyFieldError("invalid_type", "attemptsByStep")
    normalized_attempts = {}
    for key, value in attempts.items():
        if not isinstance(key, str) or not key:
            raise LegacyFieldError("invalid_type", "attemptsByStep")
        normalized_attempts[key] = _integer(value, f"attemptsByStep.{key}")
    settlement = _string(payload.get("settlementStatus", "unreserved"), "settlementStatus")
    if settlement not in SETTLEMENT_STATES:
        raise LegacyFieldError("unknown_enum", "settlementStatus")
    reserved = _number(payload.get("reservedPoints", 0), "reservedPoints", minimum=Decimal(0))
    return {
        "job_id": job_id,
        "owner": owner,
        "status": status,
        "step": step,
        "backend_managed": backend_managed,
        "source_file_id": _string(payload.get("sourceFileId"), "sourceFileId", nullable=True),
        "object_path": _string(payload.get("cloudPath"), "cloudPath", nullable=True),
        "candidate_version": candidate_version,
        "previous_candidate_version": previous_version,
        "current_files": _mood_files(payload.get("candidateSpriteFileIds", {}), "candidateSpriteFileIds"),
        "previous_files": _mood_files(payload.get("previousCandidateSpriteFileIds", {}), "previousCandidateSpriteFileIds"),
        "mapped_skin": _string(payload.get("mappedSkin"), "mappedSkin", nullable=True),
        "species_label": _string(payload.get("speciesLabel"), "speciesLabel", nullable=True),
        "traits": _json_safe(traits),
        "reserved_points": reserved,
        "settlement_status": settlement,
        "reroll_used": _boolean(payload.get("rerollUsed"), "rerollUsed", default=False),
        "pet_id": _string(payload.get("petId"), "petId", nullable=True),
        "provided_resolved_pet_id": _string(payload.get("resolvedPetId"), "resolvedPetId", nullable=True),
        "upload_intent_expires_at": _date(payload.get("uploadIntentExpiresAt"), "uploadIntentExpiresAt", nullable=True),
        "worker_lock_token": _string(payload.get("workerLockToken"), "workerLockToken", nullable=True),
        "worker_lock_until": _date(payload.get("workerLockUntil"), "workerLockUntil", nullable=True),
        "retry_after": _date(payload.get("retryAfter"), "retryAfter", nullable=True),
        "error_category": _string(payload.get("errorCategory"), "errorCategory", nullable=True),
        "error_code": _string(payload.get("errorCode"), "errorCode", nullable=True),
        "error_message": _string(payload.get("errorMessage"), "errorMessage", nullable=True, nonempty=False),
        "deleted_root": _string(payload.get("deletedRoot"), "deletedRoot", nullable=True),
        "created_at": _date(payload.get("createdAt"), "createdAt"),
        "updated_at": _date(payload.get("updatedAt"), "updatedAt"),
        "attempts_by_step": normalized_attempts,
        "row_index": row_index,
    }


def _parse_entitlement(payload: dict[str, Any], row_index: int) -> dict[str, Any]:
    fields = {"_id", "ownerId", "customPetGenerationCount", "generationCount", "customPetGenerationUsed", "generationUsed", "jobId", "activeJobId", "lastJobId", "usedAt", "updatedAt"}
    _known_fields(payload, fields, "entitlement")
    owner = _string(payload.get("ownerId", payload.get("_id")), "ownerId")
    if payload.get("_id") not in (None, owner):
        raise LegacyFieldError("id_mismatch", "ownerId")
    count_value = payload.get("customPetGenerationCount", payload.get("generationCount"))
    used_value = payload.get("customPetGenerationUsed", payload.get("generationUsed"))
    used = _boolean(used_value, "generationUsed", default=False)
    count = _integer(count_value, "generationCount", default=int(used))
    last_id = payload.get("lastJobId", payload.get("jobId"))
    if payload.get("lastJobId") is not None and payload.get("jobId") is not None and payload["lastJobId"] != payload["jobId"]:
        raise LegacyFieldError("conflicting_fields", "lastJobId")
    return {
        "owner": owner,
        "generation_count": count,
        "generation_used": used,
        "active_job_id": _string(payload.get("activeJobId"), "activeJobId", nullable=True),
        "last_job_id": _string(last_id, "lastJobId", nullable=True),
        "used_at": _date(payload.get("usedAt"), "usedAt", nullable=True),
        "updated_at": _date(payload.get("updatedAt"), "updatedAt"),
        "row_index": row_index,
    }


def _parse_asset(payload: dict[str, Any], row_index: int) -> dict[str, Any]:
    fields = {"_id", "assetId", "ownerId", "templateSkin", "speciesLabel", "moodFileIds", "sourceFileId", "aiGenerated", "createdAt", "updatedAt"}
    _known_fields(payload, fields, "asset")
    asset_id = _string(payload.get("assetId", payload.get("_id")), "assetId")
    if payload.get("_id") not in (None, asset_id):
        raise LegacyFieldError("id_mismatch", "assetId")
    return {
        "asset_id": asset_id,
        "owner": _string(payload.get("ownerId"), "ownerId"),
        "template_skin": _string(payload.get("templateSkin"), "templateSkin", nullable=True),
        "species_label": _string(payload.get("speciesLabel"), "speciesLabel", nullable=True),
        "files": _mood_files(payload.get("moodFileIds", {}), "moodFileIds"),
        "source_file_id": _string(payload.get("sourceFileId"), "sourceFileId", nullable=True),
        "ai_generated": _boolean(payload.get("aiGenerated"), "aiGenerated", default=False),
        "created_at": _date(payload.get("createdAt"), "createdAt"),
        "updated_at": _date(payload.get("updatedAt"), "updatedAt"),
        "row_index": row_index,
    }


def _parse_storage_object(raw: dict[str, Any], row_index: int, *, backup: bool = False) -> dict[str, Any]:
    if backup:
        fields = {"cloudPath", "fileID", "fileId", "relativePath", "file", "size", "sha256", "status"}
        _known_fields(raw, fields, "storageObject")
        path = _string(raw.get("cloudPath"), "cloudPath")
        file_id = _string(raw.get("fileID", raw.get("fileId")), "fileID", nullable=True)
        relative = raw.get("relativePath")
        size = raw.get("size")
        digest = raw.get("sha256")
    else:
        fields = {"cloud_path", "relative_path", "byte_size", "sha256", "file_id"}
        _known_fields(raw, fields, "storageObject")
        path = _string(raw.get("cloud_path"), "cloud_path")
        file_id = _string(raw.get("file_id"), "file_id", nullable=True)
        relative = raw.get("relative_path")
        size = raw.get("byte_size")
        digest = raw.get("sha256")
    try:
        canonical_relative = encoded_object_relative_path(path)
    except ValueError as error:
        raise LegacyFieldError("invalid_path", "cloudPath") from error
    if backup and relative is None:
        relative = canonical_relative
    if not isinstance(relative, str):
        raise LegacyFieldError("invalid_type", "relativePath")
    if relative != canonical_relative:
        raise LegacyFieldError("invalid_storage_mapping", "relativePath")
    size = _integer(size, "byteSize")
    if not isinstance(digest, str) or len(digest) != 64 or any(char not in "0123456789abcdef" for char in digest):
        raise LegacyFieldError("invalid_type", "sha256")
    return {"object_path": path, "legacy_file_id": file_id, "relative_path": relative, "byte_size": size, "sha256": digest, "row_index": row_index}


def _add_issue(plan: LegacyPlan, category: str, collection: str, row_index: int, field_name: str, *, blocking: bool = True) -> None:
    plan.diagnostics.append({
        "type": category,
        "collection": collection,
        "row": row_index,
        "field": field_name,
        "blocking": blocking,
    })


def build_legacy_plan(
    collection_documents: Mapping[str, Sequence[dict[str, Any]]],
    storage_objects: Sequence[dict[str, Any]],
    data_dir: Path | str,
    *,
    check_files: bool = True,
    backup_objects: bool = False,
) -> LegacyPlan:
    plan = LegacyPlan()
    plan.counts.update({
        "snapshots": len(collection_documents.get("xiaoyuyuan_user_snapshots", ())),
        "jobs": len(collection_documents.get("custom_pet_jobs", ())),
        "entitlements": len(collection_documents.get("custom_pet_entitlements", ())),
        "assets": len(collection_documents.get("custom_pet_assets", ())),
        "storageObjects": len(storage_objects),
    })
    for collection in collection_documents:
        if collection not in LEGACY_COLLECTIONS:
            _add_issue(plan, "unknown_collection", collection, 0, "collection")

    parser_by_collection = {
        "xiaoyuyuan_user_snapshots": ("snapshots", _parse_snapshot),
        "custom_pet_jobs": ("jobs", _parse_job),
        "custom_pet_entitlements": ("entitlements", _parse_entitlement),
        "custom_pet_assets": ("assets", _parse_asset),
    }
    for collection, docs in collection_documents.items():
        if collection not in parser_by_collection:
            continue
        target_name, parser = parser_by_collection[collection]
        target = getattr(plan, target_name)
        for index, raw in enumerate(docs, start=1):
            try:
                if not isinstance(raw, dict):
                    raise LegacyFieldError("invalid_type", "document")
                decoded = decode_cloudbase_json(raw)
                if not isinstance(decoded, dict):
                    raise LegacyFieldError("invalid_type", "document")
                parsed = parser(decoded, index)
                target.append(parsed)
            except LegacyFieldError as error:
                _add_issue(plan, error.category, collection, index, error.field_name)
            except CloudBaseExtendedJSONError:
                _add_issue(plan, "invalid_extended_json", collection, index, "extendedJson")

    for index, raw in enumerate(storage_objects, start=1):
        try:
            if not isinstance(raw, dict):
                raise LegacyFieldError("invalid_type", "storageObject")
            decoded = decode_cloudbase_json(raw)
            item = _parse_storage_object(decoded, index, backup=backup_objects)
            plan.objects.append(item)
            if check_files:
                root = Path(data_dir).resolve()
                file_path = root / item["relative_path"]
                if (
                    not file_path.resolve(strict=False).is_relative_to(root)
                    or any((root / Path(*PurePosixPath(item["relative_path"]).parts[:index])).is_symlink()
                           for index in range(1, len(PurePosixPath(item["relative_path"]).parts) + 1))
                    or not file_path.is_file()
                ):
                    raise LegacyFieldError("missing_file", "relativePath")
                content = file_path.read_bytes()
                import hashlib

                if len(content) != item["byte_size"] or hashlib.sha256(content).hexdigest() != item["sha256"]:
                    raise LegacyFieldError("file_integrity_mismatch", "relativePath")
        except LegacyFieldError as error:
            _add_issue(plan, error.category, "cloud_storage_objects", index, error.field_name)
        except CloudBaseExtendedJSONError:
            _add_issue(plan, "invalid_extended_json", "cloud_storage_objects", index, "extendedJson")
        except OSError:
            _add_issue(plan, "file_read_error", "cloud_storage_objects", index, "relativePath")

    snapshot_by_owner: dict[str, dict[str, Any]] = {}
    for snapshot in plan.snapshots:
        owner = snapshot["owner"]
        if owner in snapshot_by_owner:
            _add_issue(plan, "duplicate_owner", "xiaoyuyuan_user_snapshots", snapshot["rowIndex"], "openid")
        snapshot_by_owner[owner] = snapshot
        payload_id = snapshot["legacy_document_id"]
        if payload_id != snapshot["owner"]:
            _add_issue(
                plan, "legacy_metadata_id_divergence", "xiaoyuyuan_user_snapshots",
                snapshot["rowIndex"], "_id", blocking=False,
            )
    unpaid_by_owner: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for job in plan.jobs:
        if job["settlement_status"] != "reserved" or job["status"] in NON_REFUNDABLE_RESERVATION_STATUSES:
            continue
        if job["reserved_points"] <= 0:
            _add_issue(plan, "invalid_unpaid_reservation_amount", "custom_pet_jobs", job["row_index"], "reservedPoints")
            continue
        unpaid_by_owner[job["owner"]].append(job)
    for owner, jobs in unpaid_by_owner.items():
        snapshot = snapshot_by_owner.get(owner)
        if snapshot is None:
            _add_issue(plan, "unpaid_reservation_without_account", "custom_pet_jobs", jobs[0]["row_index"], "reservedPoints")
            continue
        held = snapshot["snapshot"]["petData"]["reservedBalance"]
        obligation_total = sum((job["reserved_points"] for job in jobs), Decimal(0))
        if obligation_total > held:
            _add_issue(plan, "unpaid_reservation_exceeds_hold", "custom_pet_jobs", jobs[0]["row_index"], "reservedPoints")
    job_ids: set[str] = set()
    job_version_refs: dict[tuple[str, str, int], dict[str, str | None]] = {}
    for job in plan.jobs:
        if job["job_id"] in job_ids:
            _add_issue(plan, "duplicate_id", "custom_pet_jobs", job["row_index"], "jobId")
        job_ids.add(job["job_id"])
        for number, refs, field_name in (
            (job["candidate_version"], job["current_files"], "candidateVersion"),
            (job["previous_candidate_version"], job["previous_files"], "previousCandidateVersion"),
        ):
            if number is None or not refs:
                continue
            key = (job["owner"], job["job_id"], number)
            existing_refs = job_version_refs.get(key)
            if existing_refs is not None and existing_refs != refs:
                _add_issue(plan, "image_version_conflict", "custom_pet_jobs", job["row_index"], field_name)
            else:
                job_version_refs[key] = refs
    asset_ids: set[str] = set()
    for asset in plan.assets:
        if asset["asset_id"] in asset_ids:
            _add_issue(plan, "duplicate_id", "custom_pet_assets", asset["row_index"], "assetId")
        asset_ids.add(asset["asset_id"])
    entitlement_owners: set[str] = set()
    for entitlement in plan.entitlements:
        if entitlement["owner"] in entitlement_owners:
            _add_issue(plan, "duplicate_owner", "custom_pet_entitlements", entitlement["row_index"], "ownerId")
        entitlement_owners.add(entitlement["owner"])

    task_owners = {job["owner"] for job in plan.jobs}
    known_owners = set(snapshot_by_owner) | task_owners
    pet_ids_by_owner = {
        owner: {pet["id"] for pet in row["snapshot"]["petData"]["pets"]}
        for owner, row in snapshot_by_owner.items()
    }
    assets_by_owner = {(asset["owner"], asset["asset_id"]) for asset in plan.assets}
    jobs_by_owner = {(job["owner"], job["job_id"]): job for job in plan.jobs}
    for job in plan.jobs:
        if job["pet_id"] is not None and job["pet_id"] not in pet_ids_by_owner.get(job["owner"], set()):
            _add_issue(plan, "unresolved_pet_reference", "custom_pet_jobs", job["row_index"], "petId", blocking=False)
        expected_resolved = job["pet_id"] if job["pet_id"] in pet_ids_by_owner.get(job["owner"], set()) else None
        provided_resolved = job["provided_resolved_pet_id"]
        if provided_resolved is not None and provided_resolved != expected_resolved:
            _add_issue(plan, "resolved_pet_reference_mismatch", "custom_pet_jobs", job["row_index"], "resolvedPetId")
        if job["owner"] not in snapshot_by_owner:
            _add_issue(plan, "task_owner_stub", "custom_pet_jobs", job["row_index"], "ownerId", blocking=False)
    for entitlement in plan.entitlements:
        if entitlement["owner"] not in known_owners:
            _add_issue(plan, "unresolved_owner", "custom_pet_entitlements", entitlement["row_index"], "ownerId")
        for field_name in ("active_job_id", "last_job_id"):
            job_id = entitlement[field_name]
            if job_id is not None and (entitlement["owner"], job_id) not in jobs_by_owner:
                _add_issue(plan, "unresolved_reference", "custom_pet_entitlements", entitlement["row_index"], field_name)
    for asset in plan.assets:
        if asset["owner"] not in known_owners:
            _add_issue(plan, "unresolved_owner", "custom_pet_assets", asset["row_index"], "ownerId")
    for snapshot in plan.snapshots:
        for pet in snapshot["snapshot"]["petData"]["pets"]:
            custom_asset_id = pet["assetRef"].get("customAssetId")
            if custom_asset_id and (snapshot["owner"], custom_asset_id) not in assets_by_owner:
                _add_issue(plan, "unresolved_reference", "xiaoyuyuan_user_snapshots", snapshot["rowIndex"], "petData.pets.assetRef.customAssetId")

    object_paths_by_ref: dict[str, str] = {}
    object_paths: set[str] = set()
    legacy_file_ids: set[str] = set()
    for item in plan.objects:
        if item["object_path"] in object_paths:
            _add_issue(plan, "duplicate_id", "cloud_storage_objects", item["row_index"], "cloudPath")
        object_paths.add(item["object_path"])
        if item["legacy_file_id"] and item["legacy_file_id"] in legacy_file_ids:
            _add_issue(plan, "duplicate_id", "cloud_storage_objects", item["row_index"], "fileId")
        if item["legacy_file_id"]:
            legacy_file_ids.add(item["legacy_file_id"])
        for reference in (item["object_path"], item["legacy_file_id"]):
            if not reference:
                continue
            for alias in storage_reference_aliases(reference):
                existing_path = object_paths_by_ref.get(alias)
                if existing_path is not None and existing_path != item["object_path"]:
                    _add_issue(plan, "ambiguous_file_reference", "cloud_storage_objects", item["row_index"], "fileId")
                else:
                    object_paths_by_ref[alias] = item["object_path"]

    def resolve_object_path(reference: str | None) -> str | None:
        if not reference:
            return None
        return next(
            (object_paths_by_ref[alias] for alias in storage_reference_aliases(reference) if alias in object_paths_by_ref),
            None,
        )

    for collection, entries in (("custom_pet_jobs", plan.jobs), ("custom_pet_assets", plan.assets)):
        for entry in entries:
            refs = list(entry.get("current_files", entry.get("files", {})).values())
            refs += list(entry.get("previous_files", {}).values())
            refs += [entry.get("source_file_id")]
            for ref in refs:
                if not ref:
                    continue
                plan.counts["fileReferences"] += 1
                if resolve_object_path(ref) is not None:
                    plan.counts["resolvedFileReferences"] += 1
                else:
                    plan.counts["unresolvedFileReferences"] += 1
                    _add_issue(plan, "unresolved_file_reference", collection, entry.get("row_index", 0), "fileRef", blocking=False)
    for job in plan.jobs:
        if job["status"] != "preview_ready":
            continue
        for mood, ref in job["current_files"].items():
            path = resolve_object_path(ref)
            if path is None:
                continue
            expected = f"users/{job['owner']}/custom-pets/{job['job_id']}/candidates/{job['candidate_version']}/{mood}.png"
            if path != expected:
                _add_issue(plan, "candidate_path_mismatch", "custom_pet_jobs", job["row_index"], f"candidateSpriteFileIds.{mood}")
    return plan


def import_legacy_plan(session: Session, plan: LegacyPlan) -> dict[str, int]:
    if plan.blocking:
        raise ValueError("legacy precheck failed")
    owners = {item["owner"] for item in plan.snapshots}
    owners.update(job["owner"] for job in plan.jobs)
    owners.update(item["owner"] for item in plan.entitlements)
    owners.update(item["owner"] for item in plan.assets)
    user_by_owner: dict[str, User] = {}
    for owner in sorted(owners):
        user_by_owner[owner] = ensure_user(session, owner)
    for obj in plan.objects:
        session.add(StorageObject(
            object_path=obj["object_path"], legacy_file_id=obj["legacy_file_id"],
            relative_path=obj["relative_path"], byte_size=obj["byte_size"], sha256=obj["sha256"],
        ))
    session.flush()
    object_by_ref: dict[str, StorageObject] = {}
    for obj in session.scalars(select(StorageObject)).all():
        for reference in (obj.object_path, obj.legacy_file_id):
            if reference:
                for alias in storage_reference_aliases(reference):
                    object_by_ref[alias] = obj

    # Snapshot writers own the relational mapping and preserve array order and the API DTO shape.
    for snapshot in plan.snapshots:
        normalized = _repository_snapshot(snapshot["snapshot"])
        write_user_snapshot(session, snapshot["owner"], normalized)
        user_by_owner[snapshot["owner"]].snapshot_source = snapshot["snapshot"]["source"]

    jobs: dict[tuple[str, str], CustomPetJob] = {}
    for item in plan.jobs:
        user = user_by_owner[item["owner"]]
        pet_id = item["pet_id"]
        resolved = pet_id if pet_id in {pet.pet_id for pet in session.scalars(select(Pet).where(Pet.user_id == user.id)).all()} else None
        job = CustomPetJob(
            job_id=item["job_id"], user_id=user.id, status=item["status"], step=item["step"],
            backend_managed=item["backend_managed"], source_file_id=item["source_file_id"],
            object_path=item["object_path"], candidate_version=item["candidate_version"],
            previous_candidate_version=item["previous_candidate_version"], mapped_skin=item["mapped_skin"],
            species_label=item["species_label"], traits=item["traits"], reserved_points=item["reserved_points"],
            settlement_status=item["settlement_status"], reroll_used=item["reroll_used"], pet_id=pet_id,
            resolved_pet_id=resolved, upload_intent_expires_at=item["upload_intent_expires_at"],
            worker_lock_token=item["worker_lock_token"], worker_lock_until=item["worker_lock_until"],
            retry_after=item["retry_after"], error_category=item["error_category"], error_code=item["error_code"],
            error_message=item["error_message"], deleted_root=item["deleted_root"], created_at=item["created_at"],
            updated_at=item["updated_at"], attempts_by_step=item["attempts_by_step"],
        )
        session.add(job)
        jobs[(item["owner"], item["job_id"])] = job
    session.flush()

    versions_by_job_and_number: dict[tuple[str, str, int], tuple[CustomPetImageVersion, dict[str, str | None]]] = {}

    def add_version(owner: str, job_id: str | None, version_number: int, refs: dict[str, str | None]) -> CustomPetImageVersion:
        user = user_by_owner[owner]
        version = CustomPetImageVersion(user_id=user.id, job_id=job_id, version=version_number)
        for mood in MOODS:
            ref = refs.get(mood)
            setattr(version, f"{mood}_file_ref", ref)
            obj = next(
                (object_by_ref[alias] for alias in storage_reference_aliases(ref) if alias in object_by_ref),
                None,
            ) if ref else None
            setattr(version, f"{mood}_storage_object_id", obj.id if obj else None)
        session.add(version)
        session.flush()
        return version

    for item in plan.jobs:
        job = jobs[(item["owner"], item["job_id"])]
        for pointer, number, refs in (
            ("current_image_version_id", item["candidate_version"], item["current_files"]),
            ("previous_image_version_id", item["previous_candidate_version"], item["previous_files"]),
        ):
            if number is None or not refs:
                continue
            version_key = (item["owner"], item["job_id"], number)
            existing = versions_by_job_and_number.get(version_key)
            if existing is not None:
                if existing[1] != refs:
                    raise ValueError("legacy image version mapping conflicts")
                version = existing[0]
            else:
                version = add_version(item["owner"], item["job_id"], number, refs)
                versions_by_job_and_number[version_key] = (version, refs)
            setattr(job, pointer, version.id)
    session.flush()

    for item in plan.assets:
        owner = item["owner"]
        matched_job = jobs.get((owner, item["asset_id"]))
        asset_version = None
        if matched_job is not None:
            current = versions_by_job_and_number.get((owner, item["asset_id"], matched_job.candidate_version))
            if current and current[1] == item["files"]:
                asset_version = current[0]
        if asset_version is None:
            asset_version = add_version(owner, None, 1, item["files"])
        session.add(CustomPetAsset(
            asset_id=item["asset_id"], user_id=user_by_owner[owner].id,
            image_version_id=asset_version.id, template_skin=item["template_skin"],
            species_label=item["species_label"], source_file_id=item["source_file_id"],
            ai_generated=item["ai_generated"], created_at=item["created_at"], updated_at=item["updated_at"],
        ))
    for item in plan.entitlements:
        user = user_by_owner[item["owner"]]
        session.add(CustomPetEntitlement(
            user_id=user.id, generation_count=item["generation_count"], generation_used=item["generation_used"],
            active_job_id=item["active_job_id"], last_job_id=item["last_job_id"], used_at=item["used_at"],
            updated_at=item["updated_at"],
        ))
    session.flush()
    return dict(plan.counts)


def expected_snapshot_dto(snapshot: dict[str, Any]) -> dict[str, Any]:
    def number(value: Decimal) -> int | float:
        return int(value) if value == value.to_integral_value() else float(value)

    records = []
    for row in snapshot["trainingRecords"]:
        item = {
            "id": row["id"], "gameId": row["gameId"], "score": number(row["score"]),
            "awardedPoints": number(row["awardedPoints"]), "playedAt": _iso(row["playedAt"]),
            "outcome": row["outcome"],
        }
        for field_name in ("mode", "difficulty", "durationSeconds"):
            value = row[field_name]
            if value is not None:
                item["durationSeconds" if field_name == "durationSeconds" else field_name] = number(value) if isinstance(value, Decimal) else value
        records.append(item)
    pets = []
    for row in snapshot["petData"]["pets"]:
        pet = {
            "id": row["id"], "name": row["name"], "skin": row["skin"], "status": row["status"],
            "hunger": number(row["hunger"]), "level": number(row["level"]), "experience": number(row["experience"]),
            "createdAt": _iso(row["createdAt"]), "lastUpdated": _iso(row["lastUpdated"]),
            "deathTime": _iso(row["deathTime"]) if row["deathTime"] else None,
        }
        ref = {key: value for key, value in row["assetRef"].items() if value is not None}
        if ref:
            pet["assetRef"] = ref
        pets.append(pet)
    pet_data = snapshot["petData"]
    settings = snapshot["appSettings"]
    return {
        "schemaVersion": snapshot["schemaVersion"], "openid": snapshot["openid"],
        "createdAt": _iso(snapshot["createdAt"]), "updatedAt": _iso(snapshot["updatedAt"]),
        "source": snapshot["source"], "trainingRecords": records,
        "petData": {
            "pets": pets, "activePetId": pet_data["activePetId"], "balance": number(pet_data["balance"]),
            "reservedBalance": number(pet_data["reservedBalance"]), "adoptedCount": pet_data["adoptedCount"],
            **({"lastCheckTime": _iso(pet_data["lastCheckTime"])} if pet_data.get("lastCheckTime") else {}),
        },
        "appSettings": {
            "version": settings["version"], "soundEnabled": settings["soundEnabled"],
            "musicEnabled": settings["musicEnabled"], "vibrationEnabled": settings["vibrationEnabled"],
            "reducedMotion": settings["reducedMotion"], "onboardingCompleted": settings["onboardingCompleted"],
            "privacyAccepted": settings["privacyAccepted"],
            "recommendationSessionCount": settings["recommendationSessionCount"],
            "updatedAt": _iso(settings["updatedAt"]),
        },
        "stickerRewardLedger": {"claims": [
            {"postUrl": row["postUrl"], "dayKey": row["dayKey"], "rewardedAt": _iso(row["rewardedAt"])}
            for row in snapshot["stickerRewardLedger"]["claims"]
        ]},
    }


def _repository_snapshot(value: Any) -> Any:
    if isinstance(value, datetime):
        return _iso(value)
    if isinstance(value, list):
        return [_repository_snapshot(item) for item in value]
    if isinstance(value, dict):
        return {key: _repository_snapshot(item) for key, item in value.items()}
    return value


def import_legacy_backup(
    session: Session,
    collections: Sequence[tuple[str, Sequence[dict[str, Any]]]],
    objects: Sequence[dict[str, Any]],
    data_dir: Path | str,
) -> tuple[LegacyPlan, dict[str, int]]:
    documents = {name: [dict(doc) for doc in rows] for name, rows in collections}
    plan = build_legacy_plan(documents, objects, data_dir, check_files=False, backup_objects=True)
    if plan.blocking:
        raise ValueError("legacy backup contains unsupported or invalid business data")
    result = import_legacy_plan(session, plan)
    return plan, result
