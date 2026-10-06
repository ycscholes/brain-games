from __future__ import annotations

from copy import deepcopy
from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.db import CloudDocument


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


def test_explicit_clear_replaces_snapshot_and_keeps_created_at(client: TestClient, login) -> None:
    headers = auth(login, "alice")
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
    assert current["trainingRecords"] == []
    assert current["petData"]["balance"] == 0
    assert current["createdAt"] == "2026-10-07T00:00:00.000Z"


def test_sync_keeps_server_custom_pets_and_drops_forged_custom_pet(client: TestClient, login, engine) -> None:
    headers = auth(login, "alice")
    owned_custom = {
        "id": "custom-owned",
        "assetRef": {"kind": "custom", "templateSkin": "rabbit", "customAssetId": "owned"},
    }
    forged_custom = {
        "id": "custom-forged",
        "assetRef": {"kind": "custom", "templateSkin": "rabbit", "customAssetId": "forged"},
    }
    initial = snapshot(pets=[owned_custom])
    initial.update({"openid": "dev_alice", "source": "cloud"})
    with Session(engine) as session, session.begin():
        session.add(CloudDocument(
            collection_name="xiaoyuyuan_user_snapshots",
            document_id="dev_alice",
            payload={"_id": "dev_alice", "openid": "dev_alice", "snapshot": initial},
        ))

    incoming = snapshot(pets=[forged_custom, {"id": "builtin-1", "assetRef": {"kind": "builtin"}}])
    response = client.post("/api/user-data", json={"snapshot": incoming}, headers=headers)
    pets = client.get("/api/user-data", headers=headers).json()["snapshot"]["petData"]["pets"]

    assert response.status_code == 200
    assert [pet["id"] for pet in pets] == ["builtin-1", "custom-owned"]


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


def test_cloudbase_extended_json_snapshot_is_decoded_for_api_and_protection(client, login, engine) -> None:
    headers = auth(login, "alice")
    raw_snapshot = {
        "schemaVersion": {"$numberInt": "2"},
        "openid": "dev_alice",
        "createdAt": "2026-10-01T00:00:00.000Z",
        "updatedAt": "2026-10-06T00:00:00.000Z",
        "source": "cloud",
        "trainingRecords": [
            {
                "id": f"record-{index}",
                "gameId": "memory-challenge",
                "score": {"$numberDouble": "8.5"},
                "awardedPoints": {"$numberInt": "2"},
                "playedAt": "2026-10-06T00:00:00.000Z",
                "outcome": "completed",
            }
            for index in range(6)
        ],
        "petData": {
            "pets": [],
            "activePetId": None,
            "balance": {"$numberInt": "400"},
            "reservedBalance": {"$numberLong": "25"},
            "adoptedCount": {"$numberInt": "0"},
            "lastCheckTime": {"$date": {"$numberLong": "1791331200000"}},
        },
        "appSettings": {},
        "stickerRewardLedger": {"claims": []},
    }
    with Session(engine) as session, session.begin():
        session.add(CloudDocument(
            collection_name="xiaoyuyuan_user_snapshots",
            document_id="dev_alice",
            payload={"_id": "dev_alice", "openid": "dev_alice", "snapshot": raw_snapshot},
        ))

    pulled = client.get("/api/user-data", headers=headers)
    decoded = pulled.json()["snapshot"]
    rejected = client.post("/api/user-data", json={"snapshot": snapshot()}, headers=headers)

    assert pulled.status_code == 200
    assert decoded["schemaVersion"] == 2
    assert decoded["petData"]["balance"] == 400
    assert decoded["petData"]["reservedBalance"] == 25
    assert decoded["trainingRecords"][0]["score"] == 8.5
    assert decoded["petData"]["lastCheckTime"] == datetime.fromtimestamp(
        1791331200, tz=UTC
    ).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    assert rejected.status_code == 409


def test_extended_json_decoder_fails_closed_on_unknown_wrappers() -> None:
    from app.db import CloudBaseExtendedJSONError, decode_cloudbase_json
    import pytest

    with pytest.raises(CloudBaseExtendedJSONError, match="unsupported Extended JSON"):
        decode_cloudbase_json({"$numberDecimal": "1.25"})

    with pytest.raises(CloudBaseExtendedJSONError, match="only object key"):
        decode_cloudbase_json({"$numberInt": "1", "other": "value"})
