from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
import math
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import (
    CustomPetJob,
    Pet,
    PetAccount,
    StickerRewardClaim,
    TrainingRecord,
    User,
    UserSettings,
)


def _parse_datetime(value: str | None, fallback: datetime | None = None) -> datetime:
    if value is None:
        return fallback or datetime.now(UTC)
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _isoformat(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _decimal(value: int | float) -> Decimal:
    return Decimal(str(value))


def _json_number(value: Decimal | int | float | None) -> int | float | None:
    if value is None:
        return None
    number = value if isinstance(value, Decimal) else Decimal(str(value))
    if not number.is_finite():
        raise ValueError("database numeric value is not finite")
    if number == number.to_integral_value():
        return int(number)
    result = float(number)
    if not math.isfinite(result):
        raise ValueError("database numeric value is outside the JSON number range")
    return result


def ensure_user(session: Session, openid: str) -> User:
    """Insert the owner row once and return it without committing the caller's transaction."""
    if not isinstance(openid, str) or not openid or len(openid) > 255:
        raise ValueError("openid must be a non-empty string of at most 255 characters")
    session.execute(insert(User).values(openid=openid).on_conflict_do_nothing(index_elements=[User.openid]))
    user = session.scalar(select(User).where(User.openid == openid))
    if user is None:
        raise RuntimeError("user upsert did not return its owner row")
    return user


def lock_user(session: Session, openid: str) -> User:
    """Create the owner row if needed, then lock it for a transaction-wide write boundary."""
    ensure_user(session, openid)
    user = session.scalar(select(User).where(User.openid == openid).with_for_update())
    if user is None:
        raise RuntimeError("user lock did not return its owner row")
    return user


def _serialize_record(record: TrainingRecord) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": record.record_id,
        "gameId": record.game_id,
        "score": _json_number(record.score),
        "awardedPoints": _json_number(record.awarded_points),
        "playedAt": _isoformat(record.played_at),
        "outcome": record.outcome,
    }
    if record.mode is not None:
        result["mode"] = record.mode
    if record.difficulty is not None:
        result["difficulty"] = record.difficulty
    if record.duration_seconds is not None:
        result["durationSeconds"] = _json_number(record.duration_seconds)
    return result


def _serialize_pet(pet: Pet) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": pet.pet_id,
        "name": pet.name,
        "skin": pet.skin,
        "status": pet.status,
        "hunger": _json_number(pet.hunger),
        "level": _json_number(pet.level),
        "experience": _json_number(pet.experience),
        "createdAt": _isoformat(pet.created_at),
        "lastUpdated": _isoformat(pet.last_updated),
        "deathTime": _isoformat(pet.death_time),
    }
    asset_ref: dict[str, Any] = {}
    if pet.asset_kind is not None:
        asset_ref["kind"] = pet.asset_kind
    if pet.asset_skin is not None:
        asset_ref["skin"] = pet.asset_skin
    if pet.template_skin is not None:
        asset_ref["templateSkin"] = pet.template_skin
    if pet.custom_asset_id is not None:
        asset_ref["customAssetId"] = pet.custom_asset_id
    if asset_ref:
        result["assetRef"] = asset_ref
    return result


def load_user_snapshot(session: Session, openid: str) -> dict[str, Any] | None:
    user = session.scalar(
        select(User)
        .where(User.openid == openid)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    if user is None or not user.has_snapshot:
        return None

    settings = session.get(UserSettings, user.id)
    account = session.get(PetAccount, user.id)
    records = session.scalars(
        select(TrainingRecord)
        .where(TrainingRecord.user_id == user.id)
        .order_by(TrainingRecord.position, TrainingRecord.record_id)
    ).all()
    pets = session.scalars(
        select(Pet).where(Pet.user_id == user.id).order_by(Pet.position, Pet.pet_id)
    ).all()
    claims = session.scalars(
        select(StickerRewardClaim)
        .where(StickerRewardClaim.user_id == user.id)
        .order_by(StickerRewardClaim.position, StickerRewardClaim.post_url)
    ).all()

    app_settings: dict[str, Any] = {
        "version": settings.version if settings else 1,
        "soundEnabled": settings.sound_enabled if settings else True,
        "musicEnabled": settings.music_enabled if settings else True,
        "vibrationEnabled": settings.vibration_enabled if settings else True,
        "reducedMotion": settings.reduced_motion if settings else False,
        "onboardingCompleted": settings.onboarding_completed if settings else False,
        "privacyAccepted": settings.privacy_accepted if settings else False,
        "recommendationSessionCount": settings.recommendation_session_count if settings else 0,
    }
    settings_updated_at = _isoformat(settings.updated_at) if settings else None
    if settings_updated_at is not None:
        app_settings["updatedAt"] = settings_updated_at

    pet_data: dict[str, Any] = {
        "pets": [_serialize_pet(pet) for pet in pets],
        "activePetId": account.active_pet_id if account else None,
        "balance": _json_number(account.balance) if account else 0,
        "reservedBalance": _json_number(account.reserved_balance) if account else 0,
        "adoptedCount": account.adopted_count if account else 0,
    }
    last_check_time = _isoformat(account.last_check_time) if account else None
    if last_check_time is not None:
        pet_data["lastCheckTime"] = last_check_time

    return {
        "schemaVersion": user.snapshot_schema_version,
        "openid": user.openid,
        "createdAt": _isoformat(user.created_at),
        "updatedAt": _isoformat(user.updated_at),
        "source": user.snapshot_source or "cloud",
        "trainingRecords": [_serialize_record(record) for record in records],
        "petData": pet_data,
        "appSettings": app_settings,
        "stickerRewardLedger": {
            "claims": [
                {
                    "postUrl": claim.post_url,
                    "dayKey": claim.day_key,
                    "rewardedAt": _isoformat(claim.rewarded_at),
                }
                for claim in claims
            ]
        },
    }


def _write_settings(session: Session, user: User, app_settings: dict[str, Any], updated_at: datetime) -> None:
    row = session.get(UserSettings, user.id)
    if row is None:
        row = UserSettings(user_id=user.id)
        session.add(row)
    row.version = app_settings.get("version", 1)
    row.sound_enabled = app_settings.get("soundEnabled", True)
    row.music_enabled = app_settings.get("musicEnabled", True)
    row.vibration_enabled = app_settings.get("vibrationEnabled", True)
    row.reduced_motion = app_settings.get("reducedMotion", False)
    row.onboarding_completed = app_settings.get("onboardingCompleted", False)
    row.privacy_accepted = app_settings.get("privacyAccepted", False)
    row.recommendation_session_count = app_settings.get("recommendationSessionCount", 0)
    row.updated_at = _parse_datetime(app_settings.get("updatedAt"), updated_at)


def invalid_pet_fields(pet: dict[str, Any]) -> list[str]:
    valid = {
        "status": pet["status"] in ("alive", "hungry", "dead"),
        "hunger": 0 <= pet["hunger"] <= 100,
        "level": pet["level"] >= 1,
        "experience": pet["experience"] >= 0,
    }
    return [key for key, ok in valid.items() if not ok]


def write_user_snapshot(session: Session, openid: str, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Replace the owner's normalized product snapshot inside the caller's transaction."""
    user = lock_user(session, openid)
    now = datetime.now(UTC)
    created_at = user.created_at if user.has_snapshot else _parse_datetime(snapshot.get("createdAt"), now)
    updated_at = _parse_datetime(snapshot.get("updatedAt"), now)
    user.created_at = created_at
    user.updated_at = updated_at
    user.snapshot_schema_version = snapshot["schemaVersion"]
    user.snapshot_source = "cloud"
    user.has_snapshot = True

    app_settings = snapshot.get("appSettings")
    app_settings = app_settings if isinstance(app_settings, dict) else {}
    _write_settings(session, user, app_settings, updated_at)

    pet_data = snapshot["petData"]
    account = session.get(PetAccount, user.id)
    if account is None:
        account = PetAccount(user_id=user.id)
        session.add(account)
    account.balance = _decimal(pet_data.get("balance", 0))
    account.reserved_balance = _decimal(pet_data.get("reservedBalance", 0))
    account.adopted_count = pet_data.get("adoptedCount", len(pet_data.get("pets", [])))
    account.last_check_time = _parse_datetime(pet_data["lastCheckTime"]) if pet_data.get("lastCheckTime") else None
    account.active_pet_id = pet_data.get("activePetId")

    existing_records = {
        row.record_id: row for row in session.scalars(
            select(TrainingRecord).where(TrainingRecord.user_id == user.id)
        )
    }
    for index, record in enumerate(snapshot["trainingRecords"]):
        row = existing_records.pop(record["id"], None)
        if row is None:
            row = TrainingRecord(user_id=user.id, record_id=record["id"])
            session.add(row)
        values = dict(
            game_id=record["gameId"],
            mode=record.get("mode"),
            difficulty=record.get("difficulty"),
            outcome=record["outcome"],
            score=_decimal(record["score"]),
            awarded_points=_decimal(record["awardedPoints"]),
            duration_seconds=_decimal(record["durationSeconds"]) if record.get("durationSeconds") is not None else None,
            played_at=_parse_datetime(record["playedAt"]),
            position=index,
        )
        for key, value in values.items():
            if getattr(row, key) != value:
                setattr(row, key, value)
    for removed in existing_records.values():
        session.delete(removed)

    incoming_pets = pet_data.get("pets", [])
    incoming_pet_ids = [pet["id"] for pet in incoming_pets]
    removed_pet_ids = set(session.scalars(
        select(Pet.pet_id).where(Pet.user_id == user.id, Pet.pet_id.not_in(incoming_pet_ids))
    ).all())
    if removed_pet_ids:
        session.execute(
            update(CustomPetJob)
            .where(CustomPetJob.user_id == user.id, CustomPetJob.resolved_pet_id.in_(removed_pet_ids))
            .values(resolved_pet_id=None)
        )
    session.execute(delete(Pet).where(Pet.user_id == user.id))
    session.add_all([
        Pet(
            user_id=user.id,
            pet_id=pet["id"],
            name=pet["name"],
            skin=pet["skin"],
            status=pet["status"],
            legacy_values=bool(invalid_pet_fields(pet)),
            hunger=_decimal(pet["hunger"]),
            level=_decimal(pet["level"]),
            experience=_decimal(pet["experience"]),
            created_at=_parse_datetime(pet["createdAt"]),
            last_updated=_parse_datetime(pet["lastUpdated"]),
            death_time=_parse_datetime(pet["deathTime"]) if pet.get("deathTime") else None,
            asset_kind=(pet.get("assetRef") or {}).get("kind"),
            asset_skin=(pet.get("assetRef") or {}).get("skin"),
            template_skin=(pet.get("assetRef") or {}).get("templateSkin"),
            custom_asset_id=(pet.get("assetRef") or {}).get("customAssetId"),
            position=index,
        )
        for index, pet in enumerate(incoming_pets)
    ])

    session.execute(delete(StickerRewardClaim).where(StickerRewardClaim.user_id == user.id))
    claims = snapshot.get("stickerRewardLedger", {}).get("claims", [])
    session.add_all([
        StickerRewardClaim(
            user_id=user.id,
            post_url=claim["postUrl"],
            day_key=claim["dayKey"],
            rewarded_at=_parse_datetime(claim["rewardedAt"]),
            position=index,
        )
        for index, claim in enumerate(claims)
    ])

    session.flush()
    result = load_user_snapshot(session, openid)
    if result is None:
        raise RuntimeError("snapshot write did not produce a readable snapshot")
    return result
