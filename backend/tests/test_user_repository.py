from __future__ import annotations

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import CustomPetJob, Pet, StickerRewardClaim, TrainingRecord, User
from app.user_repository import ensure_user, load_user_snapshot, lock_user, write_user_snapshot


TIMESTAMP = "2026-10-07T00:00:00.000Z"


def snapshot(*, record_ids: tuple[str, ...] = ("first", "second")) -> dict:
    return {
        "schemaVersion": 2,
        "openid": "client-value-is-ignored",
        "createdAt": TIMESTAMP,
        "updatedAt": TIMESTAMP,
        "source": "local",
        "trainingRecords": [
            {
                "id": record_id,
                "gameId": "memory-challenge",
                "score": 8.25 + index,
                "awardedPoints": 2.5,
                "playedAt": TIMESTAMP,
                "outcome": "completed",
                **({"mode": "sequence", "difficulty": "hard", "durationSeconds": 3.75} if index == 0 else {}),
            }
            for index, record_id in enumerate(record_ids)
        ],
        "petData": {
            "pets": [
                {
                    "id": "pet-1",
                    "name": "小雨",
                    "skin": "rabbit",
                    "status": "alive",
                    "hunger": 91.5,
                    "level": 1.25,
                    "experience": 3.75,
                    "createdAt": TIMESTAMP,
                    "lastUpdated": TIMESTAMP,
                    "deathTime": None,
                    "assetRef": {"kind": "standard", "skin": "cat"},
                }
            ],
            "activePetId": "pet-1",
            "balance": 15.75,
            "reservedBalance": 2.25,
            "adoptedCount": 1,
            "lastCheckTime": TIMESTAMP,
        },
        "appSettings": {
            "version": 2,
            "soundEnabled": False,
            "musicEnabled": True,
            "vibrationEnabled": False,
            "reducedMotion": True,
            "onboardingCompleted": True,
            "privacyAccepted": True,
            "recommendationSessionCount": 7,
            "updatedAt": TIMESTAMP,
        },
        "stickerRewardLedger": {
            "claims": [
                {"postUrl": "post-b", "dayKey": "2026-10-06", "rewardedAt": TIMESTAMP},
                {"postUrl": "post-a", "dayKey": "2026-10-07", "rewardedAt": TIMESTAMP},
            ]
        },
    }


def test_ensure_user_and_lock_user_are_idempotent(engine) -> None:
    with Session(engine) as session, session.begin():
        first = ensure_user(session, "same-openid")
        second = ensure_user(session, "same-openid")
        locked = lock_user(session, "same-openid")

        assert first.id == second.id == locked.id
        assert locked.openid == "same-openid"
        assert locked.has_snapshot is False

    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(User)) == 1


def test_login_user_without_snapshot_loads_as_none(engine) -> None:
    with Session(engine) as session, session.begin():
        ensure_user(session, "new-login")
        assert load_user_snapshot(session, "new-login") is None


def test_snapshot_round_trip_preserves_semantics_order_and_optional_fields(engine) -> None:
    incoming = snapshot()
    with Session(engine) as session, session.begin():
        saved = write_user_snapshot(session, "snapshot-owner", incoming)
    with Session(engine) as session, session.begin():
        write_user_snapshot(session, "snapshot-owner", incoming)

    with Session(engine) as session:
        loaded = load_user_snapshot(session, "snapshot-owner")

    assert loaded is not None
    assert loaded["schemaVersion"] == 2
    assert loaded["openid"] == "snapshot-owner"
    assert loaded["source"] == "cloud"
    assert [record["id"] for record in loaded["trainingRecords"]] == ["first", "second"]
    assert loaded["trainingRecords"][0]["mode"] == "sequence"
    assert loaded["trainingRecords"][0]["difficulty"] == "hard"
    assert loaded["trainingRecords"][0]["durationSeconds"] == pytest.approx(3.75)
    assert "mode" not in loaded["trainingRecords"][1]
    assert "difficulty" not in loaded["trainingRecords"][1]
    assert "durationSeconds" not in loaded["trainingRecords"][1]
    assert loaded["trainingRecords"][0]["score"] == pytest.approx(8.25)
    assert loaded["trainingRecords"][0]["awardedPoints"] == pytest.approx(2.5)
    assert loaded["petData"]["pets"][0]["skin"] == "rabbit"
    assert loaded["petData"]["pets"][0]["assetRef"] == {"kind": "standard", "skin": "cat"}
    assert loaded["petData"]["balance"] == pytest.approx(15.75)
    assert loaded["petData"]["reservedBalance"] == pytest.approx(2.25)
    assert loaded["appSettings"]["soundEnabled"] is False
    assert loaded["appSettings"]["recommendationSessionCount"] == 7
    assert [claim["postUrl"] for claim in loaded["stickerRewardLedger"]["claims"]] == ["post-b", "post-a"]
    assert saved["trainingRecords"] == loaded["trainingRecords"]
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(User)) == 1
        assert session.scalar(select(func.count()).select_from(TrainingRecord)) == 2
        assert session.scalar(select(func.count()).select_from(Pet)) == 1
        assert session.scalar(select(func.count()).select_from(StickerRewardClaim)) == 2


def test_same_record_and_pet_ids_are_isolated_between_users(engine) -> None:
    first = snapshot(record_ids=("shared-record",))
    second = snapshot(record_ids=("shared-record",))
    first["petData"]["pets"][0]["id"] = "shared-pet"
    second["petData"]["pets"][0]["id"] = "shared-pet"
    first["petData"]["activePetId"] = "shared-pet"
    second["petData"]["activePetId"] = "shared-pet"
    first["trainingRecords"][0]["score"] = 1.5
    second["trainingRecords"][0]["score"] = 9.5
    first["petData"]["balance"] = 10
    second["petData"]["balance"] = 90

    with Session(engine) as session, session.begin():
        write_user_snapshot(session, "owner-a", first)
        write_user_snapshot(session, "owner-b", second)

    with Session(engine) as session:
        loaded_a = load_user_snapshot(session, "owner-a")
        loaded_b = load_user_snapshot(session, "owner-b")

    assert loaded_a is not None and loaded_b is not None
    assert loaded_a["trainingRecords"][0]["score"] == pytest.approx(1.5)
    assert loaded_b["trainingRecords"][0]["score"] == pytest.approx(9.5)
    assert loaded_a["petData"]["pets"][0]["id"] == loaded_b["petData"]["pets"][0]["id"] == "shared-pet"
    assert loaded_a["petData"]["balance"] == 10
    assert loaded_b["petData"]["balance"] == 90


def test_repository_writes_remain_inside_callers_transaction(engine) -> None:
    with pytest.raises(RuntimeError, match="force rollback"):
        with Session(engine) as session, session.begin():
            write_user_snapshot(session, "rollback-owner", snapshot())
            raise RuntimeError("force rollback")

    with Session(engine) as session:
        assert session.scalar(select(User).where(User.openid == "rollback-owner")) is None


def test_removing_pet_preserves_job_history_but_clears_resolved_pet_fk(engine) -> None:
    with Session(engine) as session, session.begin():
        write_user_snapshot(session, "pet-history-owner", snapshot(record_ids=()))
        owner = session.scalar(select(User).where(User.openid == "pet-history-owner"))
        assert owner is not None
        session.add(CustomPetJob(
            job_id="historical-custom-pet-job",
            user_id=owner.id,
            status="adopted",
            pet_id="pet-1",
            resolved_pet_id="pet-1",
        ))

    cleared = snapshot(record_ids=())
    cleared["petData"]["pets"] = []
    cleared["petData"]["activePetId"] = None
    cleared["petData"]["adoptedCount"] = 0
    with Session(engine) as session, session.begin():
        write_user_snapshot(session, "pet-history-owner", cleared)

    with Session(engine) as session:
        job = session.get(CustomPetJob, "historical-custom-pet-job")
        assert job is not None
        assert job.pet_id == "pet-1"
        assert job.resolved_pet_id is None
