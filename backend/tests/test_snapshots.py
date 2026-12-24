from __future__ import annotations

from copy import deepcopy
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import (
    CustomPetAsset,
    CustomPetImageVersion,
    Pet,
    PetAccount,
    PlayObservation,
    TrainingRecord,
)
from app.user_repository import ensure_user


def snapshot(
    *,
    records: list[dict[str, Any]] | None = None,
    pets: list[dict[str, Any]] | None = None,
    balance: int = 0,
    reserved_balance: int = 0,
    settings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    complete_records = [
        {
            "id": f"record-{index}",
            "gameId": "memory-challenge",
            "score": 0,
            "awardedPoints": 0,
            "playedAt": "2026-10-07T00:00:00.000Z",
            "outcome": "completed",
            **record,
        }
        for index, record in enumerate(records or [])
    ]
    complete_pets = [
        {
            "id": f"pet-{index}",
            "name": "小雨",
            "skin": "rabbit",
            "status": "alive",
            "hunger": 90,
            "level": 1,
            "experience": 0,
            "createdAt": "2026-10-07T00:00:00.000Z",
            "lastUpdated": "2026-10-07T00:00:00.000Z",
            "deathTime": None,
            **pet,
        }
        for index, pet in enumerate(pets or [])
    ]
    return {
        "schemaVersion": 1,
        "openid": "client-supplied-openid",
        "createdAt": "2026-10-07T00:00:00.000Z",
        "updatedAt": "2026-10-07T00:00:00.000Z",
        "source": "local",
        "trainingRecords": complete_records,
        "petData": {
            "activePetId": None,
            "balance": balance,
            "reservedBalance": reserved_balance,
            "pets": complete_pets,
            "adoptedCount": len(complete_pets),
            "lastCheckTime": "2026-10-07T00:00:00.000Z",
        },
        "appSettings": settings if settings is not None else {
            "version": 1,
            "soundEnabled": True,
            "musicEnabled": True,
            "vibrationEnabled": True,
            "reducedMotion": False,
            "onboardingCompleted": False,
            "privacyAccepted": False,
            "recommendationSessionCount": 0,
            "updatedAt": "2026-10-07T00:00:00.000Z",
        },
        "stickerRewardLedger": {"claims": []},
    }


def auth(login, identity: str) -> dict[str, str]:
    token, _ = login(identity)
    return {"Authorization": f"Bearer {token}"}


def test_snapshot_sync_isolated_by_authenticated_user(client: TestClient, login) -> None:
    alice_headers = auth(login, "alice")
    bob_headers = auth(login, "bob")
    incoming = snapshot(records=[{"id": "alice-record", "score": 7}], balance=15)

    saved = client.post("/api/user-data", json={"snapshot": incoming}, headers=alice_headers)
    alice_data = client.get("/api/user-data", headers=alice_headers)
    bob_data = client.get("/api/user-data", headers=bob_headers)

    assert saved.status_code == 200
    assert saved.json()["updatedAt"]
    assert alice_data.json()["snapshot"]["openid"] == "dev_alice"
    record = alice_data.json()["snapshot"]["trainingRecords"][0]
    assert record["id"] == "alice-record"
    assert record["score"] == 7
    assert record["gameId"] == "memory-challenge"
    assert bob_data.json() == {"snapshot": None}


def test_normal_sync_rejects_a_suspicious_clear(client: TestClient, login) -> None:
    headers = auth(login, "alice")
    client.post(
        "/api/user-data",
        json={"snapshot": snapshot(records=[{"id": f"r{i}"} for i in range(8)], balance=500,
                                   pets=[{"id": "pet-1", "assetRef": {"kind": "builtin"}}])},
        headers=headers,
    )

    response = client.post("/api/user-data", json={"snapshot": snapshot()}, headers=headers)
    after = client.get("/api/user-data", headers=headers).json()["snapshot"]

    assert response.status_code == 409
    assert after["petData"]["balance"] == 500
    assert len(after["trainingRecords"]) == 8


def test_explicit_clear_replaces_snapshot_and_keeps_created_at(client: TestClient, login, engine) -> None:
    from time import time
    from sqlalchemy import select

    headers = auth(login, "alice")
    for owner, credentials in (("alice", headers), ("bob", auth(login, "bob"))):
        event = dict(run_id="run_play_" + owner, game_id="hidato",
                     started_ms=int(time() * 1000), state="active")
        assert client.post("/api/play-observations", headers=credentials, json=[event]).status_code == 200
    client.post(
        "/api/user-data",
        json={"snapshot": snapshot(records=[{"id": "r1"}], balance=10)},
        headers=headers,
    )

    response = client.post(
        "/api/user-data",
        json={
            "snapshot": snapshot(),
            "action": "clearProductData",
            "confirmDestructiveSync": True,
        },
        headers=headers,
    )
    current = client.get("/api/user-data", headers=headers).json()["snapshot"]

    assert response.status_code == 200
    with engine.connect() as conn:
        assert conn.scalars(select(PlayObservation.run_id)).all() == ["run_play_bob"]
    assert current["trainingRecords"] == []
    assert current["petData"]["balance"] == 0
    assert current["createdAt"] == "2026-10-07T00:00:00.000Z"


def test_sync_keeps_server_custom_pets_and_drops_forged_custom_pet(client: TestClient, login, engine) -> None:
    headers = auth(login, "alice")
    forged_custom = {
        "id": "custom-forged",
        "assetRef": {"kind": "custom", "templateSkin": "rabbit", "customAssetId": "forged"},
    }
    with Session(engine) as session, session.begin():
        user = ensure_user(session, "dev_alice")
        user.has_snapshot = True
        user.snapshot_schema_version = 1
        user.snapshot_source = "cloud"
        user.created_at = datetime(2026, 10, 7, tzinfo=UTC)
        user.updated_at = datetime(2026, 10, 7, tzinfo=UTC)
        image_version = CustomPetImageVersion(user_id=user.id, version=1)
        session.add(image_version)
        session.flush()
        session.add(CustomPetAsset(
            asset_id="owned",
            user_id=user.id,
            image_version_id=image_version.id,
            template_skin="rabbit",
            ai_generated=True,
        ))
        session.add(Pet(
            user_id=user.id,
            pet_id="custom-owned",
            name="小雨",
            skin="rabbit",
            status="alive",
            hunger=Decimal("90"),
            level=Decimal("1"),
            experience=Decimal("0"),
            created_at=datetime(2026, 10, 7, tzinfo=UTC),
            last_updated=datetime(2026, 10, 7, tzinfo=UTC),
            asset_kind="custom",
            template_skin="rabbit",
            custom_asset_id="owned",
            position=0,
        ))
        session.add(PetAccount(
            user_id=user.id,
            balance=0,
            reserved_balance=0,
            adopted_count=1,
        ))

    incoming = snapshot(pets=[forged_custom, {"id": "builtin-1", "assetRef": {"kind": "builtin"}}])
    incoming["petData"]["activePetId"] = "custom-forged"
    response = client.post("/api/user-data", json={"snapshot": incoming}, headers=headers)
    stored_pet_data = client.get("/api/user-data", headers=headers).json()["snapshot"]["petData"]
    pets = stored_pet_data["pets"]

    assert response.status_code == 200
    assert [pet["id"] for pet in pets] == ["builtin-1", "custom-owned"]
    assert stored_pet_data["activePetId"] is None


def test_sync_preserves_existing_reserved_balance_and_available_balance(client: TestClient, login) -> None:
    headers = auth(login, "alice")
    client.post(
        "/api/user-data",
        json={"snapshot": snapshot(balance=700, reserved_balance=120)},
        headers=headers,
    )

    response = client.post(
        "/api/user-data",
        json={"snapshot": snapshot(balance=20, reserved_balance=0)},
        headers=headers,
    )
    pet_data = client.get("/api/user-data", headers=headers).json()["snapshot"]["petData"]

    assert response.status_code == 200
    assert pet_data["balance"] == 700
    assert pet_data["reservedBalance"] == 120


def test_sync_rejects_negative_balance_without_changing_saved_data(client: TestClient, login) -> None:
    headers = auth(login, "alice")
    client.post("/api/user-data", json={"snapshot": snapshot(balance=25)}, headers=headers)
    invalid = deepcopy(snapshot(balance=-1))

    response = client.post("/api/user-data", json={"snapshot": invalid}, headers=headers)
    current = client.get("/api/user-data", headers=headers).json()["snapshot"]

    assert response.status_code == 422
    assert current["petData"]["balance"] == 25


def test_snapshot_size_limit_is_enforced(client: TestClient, login, settings) -> None:
    headers = auth(login, "alice")
    settings.max_snapshot_bytes = 1024
    client.app.state.settings.max_snapshot_bytes = 1024

    response = client.post(
        "/api/user-data",
        json={"snapshot": snapshot(records=[{"payload": "x" * 2048}])},
        headers=headers,
    )

    assert response.status_code == 413


def test_sync_rejects_non_object_pets_and_incomplete_records(client: TestClient, login) -> None:
    headers = auth(login, "alice")
    invalid_pet = snapshot(pets=[{"id": "pet-1"}])
    invalid_pet["petData"]["pets"] = [17]
    invalid_record = snapshot(records=[{"id": "record-1"}])
    invalid_record["trainingRecords"] = [{"id": "record-1", "score": 4}]

    pet_response = client.post("/api/user-data", json={"snapshot": invalid_pet}, headers=headers)
    record_response = client.post("/api/user-data", json={"snapshot": invalid_record}, headers=headers)

    assert pet_response.status_code == 422
    assert record_response.status_code == 422


def test_relational_snapshot_preserves_decimal_values_and_destructive_guard(client, login, engine) -> None:
    headers = auth(login, "alice")
    created_at = datetime(2026, 10, 1, tzinfo=UTC)
    updated_at = datetime(2026, 10, 6, tzinfo=UTC)
    last_check_time = datetime.fromtimestamp(1791331200, tz=UTC)
    with Session(engine) as session, session.begin():
        user = ensure_user(session, "dev_alice")
        user.has_snapshot = True
        user.snapshot_schema_version = 2
        user.snapshot_source = "cloud"
        user.created_at = created_at
        user.updated_at = updated_at
        session.add(PetAccount(
            user_id=user.id,
            balance=Decimal("400"),
            reserved_balance=Decimal("25"),
            adopted_count=0,
            last_check_time=last_check_time,
        ))
        session.add_all([
            TrainingRecord(
                user_id=user.id,
                record_id=f"record-{index}",
                game_id="memory-challenge",
                score=Decimal("8.5"),
                awarded_points=Decimal("2"),
                played_at=updated_at,
                outcome="completed",
                position=index,
            )
            for index in range(6)
        ])

    pulled = client.get("/api/user-data", headers=headers)
    decoded = pulled.json()["snapshot"]
    rejected = client.post("/api/user-data", json={"snapshot": snapshot()}, headers=headers)

    assert pulled.status_code == 200
    assert decoded["schemaVersion"] == 2
    assert decoded["petData"]["balance"] == 400
    assert decoded["petData"]["reservedBalance"] == 25
    assert decoded["trainingRecords"][0]["score"] == 8.5
    assert decoded["petData"]["lastCheckTime"] == last_check_time.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    assert rejected.status_code == 409


def test_extended_json_decoder_fails_closed_on_unknown_wrappers() -> None:
    from decimal import Decimal

    from app.legacy_import import CloudBaseExtendedJSONError, decode_cloudbase_json
    import pytest

    assert decode_cloudbase_json({"$numberDecimal": "1.25"}) == Decimal("1.25")

    with pytest.raises(CloudBaseExtendedJSONError, match="unsupported Extended JSON"):
        decode_cloudbase_json({"$unsupported": "1.25"})

    with pytest.raises(CloudBaseExtendedJSONError, match="mixed with other fields"):
        decode_cloudbase_json({"$numberInt": "1", "other": "value"})


def test_incremental_records_and_legacy_pet_roundtrip(client, login, engine):
    from sqlalchemy import text

    headers = auth(login, "alice")
    data = snapshot(records=[{}, {}, {}], pets=[{}], balance=10)

    def sync():
        return client.post("/api/user-data", json={"snapshot": data}, headers=headers).status_code

    assert sync() == 200
    version = text("SELECT xmin::text FROM training_records WHERE record_id='record-0'")
    with engine.begin() as db:
        original = db.scalar(version)
        db.execute(text("UPDATE pets SET legacy_values=true, hunger=105, status='historic'"))
    pet = data["petData"]["pets"][0]
    pet.update(hunger=105, status="historic")
    assert sync() == 200
    for key, value in (("hunger", 106), ("level", 0), ("experience", -1), ("status", "unknown")):
        old = pet[key]
        pet[key] = value
        assert sync() == 422
        pet[key] = old
    pet.update(hunger=100, status="alive")
    records = data["trainingRecords"]
    records.pop(1)
    records[1]["score"] = 8
    records.append(dict(records[0], id="new"))
    assert sync() == 200
    with engine.connect() as db:
        assert db.scalar(version) == original
        assert db.scalar(text("SELECT count(*) FROM points_ledger")) == 1
        assert db.scalar(text("SELECT legacy_values FROM pets")) is False
        assert db.execute(text("SELECT record_id,score FROM training_records ORDER BY position")).all() == [
            ("record-0", 0), ("record-2", 8), ("new", 0)
        ]
