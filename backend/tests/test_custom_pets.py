from __future__ import annotations

import binascii
import hashlib
import struct
import zlib
from pathlib import Path
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.db import CloudDocument, CloudStorageObject
from app.files import router as files_router
from app.main import create_app
from app.custom_pets import router as custom_pet_router


def png_bytes(width: int = 3, height: int = 3) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    pixels = b"\x00" + b"\x10\x20\x30\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(pixels * height))
        + chunk(b"IEND", b"")
    )


def snapshot(*, balance: int = 1000, reserved: int = 0, pets: list[dict] | None = None) -> dict:
    timestamp = "2026-10-07T00:00:00.000Z"
    return {
        "schemaVersion": 1,
        "openid": "user-1",
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "trainingRecords": [],
        "appSettings": {},
        "petData": {
            "pets": pets or [],
            "activePetId": None,
            "balance": balance,
            "reservedBalance": reserved,
            "adoptedCount": len(pets or []),
            "lastCheckTime": timestamp,
        },
    }


def add_doc(session: Session, collection: str, document_id: str, payload: dict) -> None:
    session.add(CloudDocument(collection_name=collection, document_id=document_id, payload={"_id": document_id, **payload}))


def seed_snapshot(engine, raw_snapshot: dict | None = None) -> None:
    with Session(engine) as session, session.begin():
        add_doc(session, "xiaoyuyuan_user_snapshots", "user-1", {
            "openid": "user-1",
            "createdAt": "2026-10-07T00:00:00.000Z",
            "snapshot": raw_snapshot or snapshot(),
        })


def store_object(engine, settings, cloud_path: str, content: bytes) -> None:
    relative = "/".join(quote(part, safe="-._~") for part in cloud_path.split("/"))
    stored = Path(settings.data_dir) / "storage" / "objects" / relative
    stored.parent.mkdir(parents=True, exist_ok=True)
    stored.write_bytes(content)
    stored.chmod(0o600)
    with Session(engine) as session, session.begin():
        session.add(CloudStorageObject(
            cloud_path=cloud_path,
            relative_path=f"storage/objects/{relative}",
            byte_size=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
            file_id=cloud_path,
        ))


def enable_test_ai(settings) -> None:
    object.__setattr__(settings, "ai_provider_url", "https://ai.example.test/v1/custom-pet")
    object.__setattr__(settings, "ai_provider_token", "test-provider-token")
    object.__setattr__(settings, "ai_provider_timeout_seconds", 3)
    object.__setattr__(settings, "ai_provider_max_response_bytes", 8 * 1024 * 1024)


@pytest.fixture
def pet_client(settings, engine, tmp_path) -> tuple[TestClient, str]:
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    app = create_app(settings=settings, engine=engine)
    if not any(getattr(route, "path", None) == "/api/custom-pets" for route in app.routes):
        app.include_router(custom_pet_router)
    if not any(getattr(route, "path", None) == "/api/files/upload" for route in app.routes):
        app.include_router(files_router)
    token = create_access_token("user-1", settings)
    with TestClient(app) as client:
        yield client, token


def test_unconfigured_ai_rejects_new_chargeable_actions_without_reserving_points(settings, engine, pet_client) -> None:
    raw = snapshot()
    raw["petData"]["balance"] = {"$numberInt": "1000"}
    raw["petData"]["reservedBalance"] = {"$numberInt": "0"}
    seed_snapshot(engine, raw)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"})
    submit = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": "unconfigured-job", "sourceFileId": "users/user-1/source.jpg",
    })
    reroll = client.post("/api/custom-pets", headers=headers, json={"action": "reroll", "jobId": "old-job"})

    assert [intent.status_code, submit.status_code, reroll.status_code] == [503, 503, 503]
    assert all(response.json()["ok"] is False and response.json()["error"] for response in (intent, submit, reroll))
    with Session(engine) as session:
        stored = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1"))
        assert stored.payload["snapshot"]["petData"]["balance"] == {"$numberInt": "1000"}
        assert stored.payload["snapshot"]["petData"]["reservedBalance"] == {"$numberInt": "0"}
        assert session.get(CloudDocument, ("custom_pet_jobs", "unconfigured-job")) is None


def test_submit_reserves_three_hundred_points_once_after_owner_bound_upload(settings, engine, pet_client, tmp_path) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"})
    assert intent.status_code == 200, intent.text
    body = intent.json()["data"]
    job_id = body["jobId"]
    assert body["cloudPath"] == f"users/user-1/custom-pets/{job_id}/source/source.jpg"
    assert body["maxBytes"] == 4 * 1024 * 1024

    upload = client.post(
        "/api/files/upload",
        headers=headers,
        data={"jobId": job_id},
        files={"file": ("reference.jpg", png_bytes(), "image/jpeg")},
    )
    assert upload.status_code == 200, upload.text
    file_id = upload.json()["fileID"]
    assert file_id == body["cloudPath"]

    submitted = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": job_id, "sourceFileId": file_id,
    })
    repeated = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": job_id, "sourceFileId": file_id,
    })

    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["data"]["task"]["status"] == "uploaded"
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["data"]["task"]["jobId"] == job_id
    with Session(engine) as session:
        stored = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1"))
        pet_data = stored.payload["snapshot"]["petData"]
        assert pet_data["balance"] == 700
        assert pet_data["reservedBalance"] == 300
        assert session.get(CloudStorageObject, file_id).byte_size == len(png_bytes())
        assert session.get(CloudDocument, ("custom_pet_jobs", job_id)).payload["settlementStatus"] == "reserved"
        assert session.get(CloudDocument, ("custom_pet_jobs", job_id)).payload["backendManaged"] is True
    uploaded_path = Path(tmp_path) / "storage" / "objects" / "users" / "user-1" / "custom-pets" / job_id / "source" / "source.jpg"
    assert uploaded_path.read_bytes() == png_bytes()
    assert uploaded_path.stat().st_mode & 0o777 == 0o600


def test_upload_rejects_wrong_owner_fake_images_and_oversize_files(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"})
    job_id = intent.json()["data"]["jobId"]

    wrong_owner = client.post("/api/files/upload", headers=headers, data={"jobId": "other-job"}, files={
        "file": ("source.jpg", png_bytes(), "image/jpeg"),
    })
    fake = client.post("/api/files/upload", headers=headers, data={"jobId": job_id}, files={
        "file": ("source.jpg", b"\xff\xd8\xffnot-a-jpeg", "image/jpeg"),
    })
    too_large = client.post("/api/files/upload", headers=headers, data={"jobId": job_id}, files={
        "file": ("source.jpg", b"x" * (4 * 1024 * 1024 + 1), "image/jpeg"),
    })

    assert wrong_owner.status_code == 404
    assert fake.status_code == 422
    assert too_large.status_code == 413


def test_cancel_refunds_a_reserved_job_once(settings, engine, pet_client) -> None:
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "job-1", {
            "jobId": "job-1", "ownerId": "user-1", "status": "uploaded", "step": "uploaded",
            "settlementStatus": "reserved", "reservedPoints": 300, "sourceFileId": "users/user-1/custom-pets/job-1/source/source.jpg",
            "candidateSpriteFileIds": {}, "candidateVersion": {"$numberInt": "1"}, "createdAt": "2026-10-07T00:00:00.000Z",
        })
        add_doc(session, "custom_pet_entitlements", "user-1", {"ownerId": "user-1", "activeJobId": "job-1", "customPetGenerationCount": {"$numberInt": "0"}})
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    first = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": "job-1"})
    second = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": "job-1"})

    assert first.status_code == second.status_code == 200
    assert first.json()["data"]["task"]["status"] == "cancelled"
    with Session(engine) as session:
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert pet_data["balance"] == 1000
        assert pet_data["reservedBalance"] == 0
        assert session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload["settlementStatus"] == "released"


def test_adopt_is_idempotent_and_deletion_moves_the_task_to_worker_queue(settings, engine, pet_client) -> None:
    moods = {mood: f"users/user-1/custom-pets/job-2/candidates/1/{mood}.png" for mood in ("idle", "feed", "cuddle", "hungry")}
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "job-2", {
            "jobId": "job-2", "ownerId": "user-1", "status": "preview_ready", "step": "preview_ready",
            "settlementStatus": "reserved", "reservedPoints": 300, "sourceFileId": "users/user-1/custom-pets/job-2/source/source.jpg",
            "candidateSpriteFileIds": moods, "candidateVersion": 1, "mappedSkin": "rabbit", "speciesLabel": "rabbit",
            "createdAt": "2026-10-07T00:00:00.000Z",
        })
        add_doc(session, "custom_pet_entitlements", "user-1", {
            "ownerId": "user-1", "jobId": "job-2", "activeJobId": "job-2", "customPetGenerationUsed": True,
            "customPetGenerationCount": 1,
        })
    for mood, cloud_path in moods.items():
        store_object(engine, settings, cloud_path, png_bytes(768, 768))
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    adopted = client.post("/api/custom-pets", headers=headers, json={"action": "adopt", "jobId": "job-2", "name": "小兔"})
    repeated = client.post("/api/custom-pets", headers=headers, json={"action": "adopt", "jobId": "job-2", "name": "换名"})
    assert adopted.status_code == repeated.status_code == 200
    pet_id = adopted.json()["data"]["petId"]
    assert repeated.json()["data"]["petId"] == pet_id
    with Session(engine) as session:
        assert session.get(CloudDocument, ("custom_pet_jobs", "job-2")).payload["status"] == "adopted"
        assert session.get(CloudDocument, ("custom_pet_assets", "job-2")) is not None
        assert session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]["reservedBalance"] == 0

    deleted = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": pet_id})
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["data"]["task"]["status"] == "deleting"
    repeated_delete = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": pet_id})
    assert repeated_delete.status_code == 200
    assert repeated_delete.json()["data"]["task"]["status"] == "deleting"


def test_adopt_rejects_a_preview_with_missing_mood_files_without_spending_reserved_points(settings, engine, pet_client) -> None:
    moods = {mood: f"users/user-1/custom-pets/job-missing/candidates/1/{mood}.png" for mood in ("idle", "feed", "cuddle", "hungry")}
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "job-missing", {
            "jobId": "job-missing", "ownerId": "user-1", "status": "preview_ready", "step": "preview_ready",
            "settlementStatus": "reserved", "reservedPoints": 300,
            "candidateSpriteFileIds": moods, "candidateVersion": 1, "mappedSkin": "rabbit",
        })
        add_doc(session, "custom_pet_entitlements", "user-1", {
            "ownerId": "user-1", "jobId": "job-missing", "activeJobId": "job-missing",
            "customPetGenerationUsed": True, "customPetGenerationCount": 1,
        })
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "adopt", "jobId": "job-missing", "name": "缺图宠物",
    })

    assert response.status_code == 409
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-missing")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "preview_ready"
        assert pet_data["balance"] == 700
        assert pet_data["reservedBalance"] == 300


def test_adopt_rejects_a_released_preview_without_spending_points(settings, engine, pet_client) -> None:
    moods = {mood: f"users/user-1/custom-pets/job-released/candidates/1/{mood}.png" for mood in ("idle", "feed", "cuddle", "hungry")}
    seed_snapshot(engine, snapshot(balance=1000, reserved=0))
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "job-released", {
            "jobId": "job-released", "ownerId": "user-1", "status": "preview_ready", "step": "preview_ready",
            "settlementStatus": "released", "reservedPoints": 300,
            "candidateSpriteFileIds": moods, "candidateVersion": 1, "mappedSkin": "rabbit",
        })
        add_doc(session, "custom_pet_entitlements", "user-1", {
            "ownerId": "user-1", "jobId": "job-released", "activeJobId": "job-released",
            "customPetGenerationUsed": True, "customPetGenerationCount": 1,
        })
    for cloud_path in moods.values():
        store_object(engine, settings, cloud_path, png_bytes(768, 768))
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "adopt", "jobId": "job-released", "name": "不可领养",
    })

    assert response.status_code == 409
    with Session(engine) as session:
        snapshot_payload = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-released")).payload
        assert snapshot_payload["balance"] == 1000
        assert snapshot_payload["reservedBalance"] == 0
        assert task["status"] == "preview_ready"


def test_explicit_reroll_marks_imported_preview_for_the_new_persistent_worker(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    old_candidates = {mood: f"users/user-1/custom-pets/legacy-reroll/candidates/1/{mood}.png" for mood in ("idle", "feed", "cuddle", "hungry")}
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "legacy-reroll", {
            "jobId": "legacy-reroll", "ownerId": "user-1", "status": "preview_ready", "step": "preview_ready",
            "settlementStatus": "reserved", "reservedPoints": 300, "candidateVersion": 1,
            "candidateSpriteFileIds": old_candidates, "rerollUsed": False,
        })
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "reroll", "jobId": "legacy-reroll",
    })

    assert response.status_code == 200, response.text
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "legacy-reroll")).payload
        assert task["backendManaged"] is True
        assert task["candidateVersion"] == 2
        assert task["status"] == "rerolling"
        assert task["previousCandidateSpriteFileIds"] == old_candidates


def test_canceling_old_task_does_not_clear_a_new_job_entitlement(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "old-job", {
            "jobId": "old-job", "ownerId": "user-1", "status": "failed", "settlementStatus": "released",
        })
        add_doc(session, "custom_pet_entitlements", "user-1", {
            "ownerId": "user-1", "jobId": "old-job", "activeJobId": "new-job",
            "customPetGenerationUsed": True, "customPetGenerationCount": 7,
        })
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "cancel", "jobId": "old-job",
    })

    assert response.status_code == 200
    with Session(engine) as session:
        entitlement = session.get(CloudDocument, ("custom_pet_entitlements", "user-1")).payload
        assert entitlement["activeJobId"] == "new-job"
        assert entitlement["jobId"] == "old-job"
        assert entitlement["customPetGenerationUsed"] is True
        assert entitlement["customPetGenerationCount"] == 7


def test_imported_legacy_mood_file_ids_are_resolved_to_private_signed_urls(settings, engine, pet_client, tmp_path) -> None:
    png = png_bytes(5, 4)
    cloud_path = "users/user-1/custom-pets/legacy-job/candidates/1/idle.png"
    file_id = f"cloud://brain-game-env/{cloud_path}"
    encoded = "/".join(quote(part, safe="-._~") for part in cloud_path.split("/"))
    path = Path(tmp_path) / "storage" / "objects" / encoded
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)
    path.chmod(0o600)
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", "legacy-job", {
            "jobId": "legacy-job", "ownerId": "user-1", "status": "preview_ready", "candidateVersion": {"$numberInt": "1"},
            "candidateSpriteFileIds": {"idle": file_id}, "createdAt": "2026-10-07T00:00:00.000Z",
        })
        add_doc(session, "custom_pet_assets", "legacy-job", {
            "assetId": "legacy-job", "ownerId": "user-1", "moodFileIds": {"idle": file_id},
        })
        session.add(CloudStorageObject(
            cloud_path=cloud_path,
            relative_path=f"storage/objects/{encoded}",
            byte_size=len(png),
            sha256=hashlib.sha256(png).hexdigest(),
            file_id=file_id,
        ))
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    status = client.post("/api/custom-pets", headers=headers, json={"action": "getStatus"})
    urls = client.post("/api/custom-pets", headers=headers, json={"action": "getAssetUrls", "assetId": "legacy-job", "moods": ["idle"]})

    assert status.status_code == 200
    assert status.json()["data"]["task"]["candidateVersion"] == 1
    assert status.json()["data"]["generationAvailable"] is False
    assert status.json()["data"]["unavailableReason"] == "ai_not_configured"
    assert urls.status_code == 200, urls.text
    signed = urls.json()["data"]["urls"]["idle"]["url"]
    image = client.get(signed)
    assert image.status_code == 200
    assert image.content == png
    assert "sourceFileId" not in signed


def test_private_asset_and_signed_url_are_owner_scoped(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_assets", "someone-elses-asset", {
            "assetId": "someone-elses-asset", "ownerId": "another-user", "moodFileIds": {"idle": "users/another-user/custom-pets/x/candidates/1/idle.png"},
        })
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "getAssetUrls", "assetId": "someone-elses-asset",
    })

    assert response.status_code == 404
    assert response.json()["ok"] is False
