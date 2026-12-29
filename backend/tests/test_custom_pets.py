from __future__ import annotations

import binascii
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import hashlib
import struct
import zlib
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.custom_pet_repository import IMAGE_MOOD_COLUMNS, get_or_create_image_version
from app.custom_pets import router as custom_pet_router
from app.files import _encoded_object_relative_path, router as files_router
from app.main import create_app
from app.models import (
    CustomPetAsset,
    CustomPetEntitlement,
    CustomPetImageVersion,
    CustomPetJob,
    Pet,
    PetAccount,
    StorageObject,
    User,
)
from app.user_repository import ensure_user, write_user_snapshot


MOODS = tuple(IMAGE_MOOD_COLUMNS)


def png_bytes(width: int = 3, height: int = 3) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    pixels = b"\x10\x20\x30\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress((b"\x00" + pixels) * height))
        + chunk(b"IEND", b"")
    )


def generated_png_bytes() -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    row = b"\x00" + b"\x33\x55\x77\xff" * 768
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 768, 768, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * 768))
        + chunk(b"IEND", b"")
    )


def snapshot(*, balance: int | float = 1000, reserved: int | float = 0, pets: list[dict] | None = None) -> dict:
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


def seed_snapshot(engine, raw_snapshot: dict | None = None, *, owner_id: str = "user-1") -> None:
    value = raw_snapshot or snapshot()
    value["openid"] = owner_id
    with Session(engine) as session, session.begin():
        ensure_user(session, owner_id)
        write_user_snapshot(session, owner_id, value)


def add_job(
    session: Session,
    job_id: str,
    *,
    owner_id: str = "user-1",
    status: str = "preview_ready",
    settlement_status: str = "reserved",
    reserved_points: int | Decimal = 300,
    candidate_version: int = 1,
    backend_managed: bool = False,
    source_file_id: str | None = None,
    mapped_skin: str | None = "rabbit",
    species_label: str | None = "rabbit",
) -> CustomPetJob:
    user = ensure_user(session, owner_id)
    now = datetime.now(UTC)
    job = CustomPetJob(
        job_id=job_id,
        user_id=user.id,
        status=status,
        step=status,
        backend_managed=backend_managed,
        source_file_id=source_file_id,
        object_path=f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg",
        candidate_version=candidate_version,
        mapped_skin=mapped_skin,
        species_label=species_label,
        reserved_points=Decimal(str(reserved_points)),
        settlement_status=settlement_status,
        reroll_used=False,
        traits={"primaryColor": "white"},
        attempts_by_step={},
        created_at=now,
        updated_at=now,
    )
    session.add(job)
    session.flush()
    version = get_or_create_image_version(session, job, candidate_version)
    job.current_image_version_id = version.id
    session.flush()
    return job


def add_entitlement(
    session: Session,
    owner_id: str,
    *,
    generation_count: int = 1,
    generation_used: bool = True,
    active_job_id: str | None,
    last_job_id: str | None,
) -> CustomPetEntitlement:
    user = ensure_user(session, owner_id)
    entitlement = CustomPetEntitlement(
        user_id=user.id,
        generation_count=generation_count,
        generation_used=generation_used,
        active_job_id=active_job_id,
        last_job_id=last_job_id,
        used_at=datetime.now(UTC) if generation_used else None,
        updated_at=datetime.now(UTC),
    )
    session.add(entitlement)
    session.flush()
    return entitlement


def store_object(engine, settings, object_path: str, content: bytes, *, file_id: str | None = None) -> int:
    relative_path = _encoded_object_relative_path(object_path)
    target = Path(settings.data_dir) / relative_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    target.chmod(0o600)
    with Session(engine) as session, session.begin():
        item = StorageObject(
            object_path=object_path,
            legacy_file_id=file_id or object_path,
            relative_path=relative_path,
            byte_size=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
        )
        session.add(item)
        session.flush()
        return item.id


def map_version_file(engine, job_id: str, mood: str, file_ref: str, storage_id: int, *, version: int = 1) -> None:
    file_column, storage_column = IMAGE_MOOD_COLUMNS[mood]
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, job_id)
        image_version = session.scalar(select(CustomPetImageVersion).where(
            CustomPetImageVersion.job_id == job_id,
            CustomPetImageVersion.version == version,
        ))
        assert job is not None and image_version is not None
        setattr(image_version, file_column, file_ref)
        setattr(image_version, storage_column, storage_id)


def add_candidate_files(engine, settings, job_id: str, *, version: int = 1, moods=MOODS, file_refs: dict[str, str] | None = None) -> dict[str, str]:
    refs: dict[str, str] = {}
    content = generated_png_bytes()
    for mood in moods:
        object_path = f"users/user-1/custom-pets/{job_id}/candidates/{version}/{mood}.png"
        file_ref = (file_refs or {}).get(mood, object_path)
        storage_id = store_object(engine, settings, object_path, content, file_id=file_ref)
        map_version_file(engine, job_id, mood, file_ref, storage_id, version=version)
        refs[mood] = file_ref
    return refs


def enable_test_ai(settings) -> None:
    settings.custom_pet_generation_enabled = True
    object.__setattr__(settings, "ai_provider_url", "https://ai.example.test/v1/custom-pet")
    object.__setattr__(settings, "ai_provider_token", "test-provider-token")
    object.__setattr__(settings, "ai_provider_timeout_seconds", 3)
    object.__setattr__(settings, "ai_provider_max_response_bytes", 8 * 1024 * 1024)


@pytest.fixture
def pet_client(settings, engine, tmp_path):
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    app = create_app(settings=settings, engine=engine)
    if not any(getattr(route, "path", None) == "/api/custom-pets" for route in app.routes):
        app.include_router(custom_pet_router)
        app.include_router(files_router)
    token = create_access_token("user-1", settings)
    with TestClient(app) as client:
        yield client, token


def test_unconfigured_ai_rejects_new_chargeable_actions_without_reserving_points(settings, engine, pet_client) -> None:
    settings.custom_pet_generation_enabled = True
    seed_snapshot(engine)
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
        account = session.scalar(select(PetAccount))
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert session.scalar(select(CustomPetJob.job_id)) is None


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
    with Session(engine) as session:
        job = session.get(CustomPetJob, job_id)
        assert job.object_path == body["cloudPath"]
        assert job.status == job.step == "upload_intent"
        assert job.upload_intent_expires_at.tzinfo is not None
        assert job.settlement_status == "unreserved"

    upload = client.post(
        "/api/files/upload",
        headers=headers,
        data={"jobId": job_id},
        files={"file": ("reference.jpg", png_bytes(), "image/jpeg")},
    )
    assert upload.status_code == 200, upload.text
    file_id = upload.json()["fileID"]
    assert file_id == body["cloudPath"]
    with Session(engine) as session:
        uploaded_job = session.get(CustomPetJob, job_id)
        assert uploaded_job.status == uploaded_job.step == "upload_intent"
        assert uploaded_job.source_file_id == file_id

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
        user = session.scalar(select(User).where(User.openid == "user-1"))
        account = session.get(PetAccount, user.id)
        job = session.get(CustomPetJob, job_id)
        entitlement = session.get(CustomPetEntitlement, user.id)
        storage = session.scalar(select(StorageObject).where(StorageObject.object_path == body["cloudPath"]))
        assert account.balance == 700
        assert account.reserved_balance == 300
        assert storage.byte_size == len(png_bytes())
        assert job.settlement_status == "reserved"
        assert job.backend_managed is True
        assert entitlement.active_job_id == job_id
    uploaded_path = Path(tmp_path) / "storage" / "objects" / "users" / "user-1" / "custom-pets" / job_id / "source" / "source.jpg"
    assert uploaded_path.read_bytes() == png_bytes()
    assert uploaded_path.stat().st_mode & 0o777 == 0o600


def test_expired_upload_intent_is_retired_before_replacement(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine)
    expired_at = datetime.now(UTC) - timedelta(minutes=31)
    with Session(engine) as session, session.begin():
        expired_job = add_job(
            session,
            "expired-upload-intent",
            status="upload_intent",
            settlement_status="unreserved",
            reserved_points=0,
            backend_managed=True,
        )
        expired_job.upload_intent_expires_at = expired_at
        expired_job.created_at = expired_at - timedelta(minutes=1)
        expired_job.updated_at = expired_job.created_at
    client, token = pet_client

    response = client.post(
        "/api/custom-pets",
        headers={"Authorization": f"Bearer {token}"},
        json={"action": "createUploadIntent"},
    )

    assert response.status_code == 200, response.text
    new_job_id = response.json()["data"]["jobId"]
    with Session(engine) as session:
        expired_job = session.get(CustomPetJob, "expired-upload-intent")
        new_job = session.get(CustomPetJob, new_job_id)
        assert expired_job is not None
        assert expired_job.status == expired_job.step == "cancelled"
        assert expired_job.settlement_status == "unreserved"
        assert new_job is not None
        assert new_job.status == new_job.step == "upload_intent"
        active_jobs = session.scalars(select(CustomPetJob).where(
            CustomPetJob.user_id == expired_job.user_id,
            CustomPetJob.backend_managed.is_(True),
            CustomPetJob.status.in_(
                ("upload_intent", "uploaded", "analyzing", "generating_idle", "generating_variants", "validating", "rerolling", "deleting")
            ),
        )).all()
        assert [job.job_id for job in active_jobs] == [new_job_id]


def test_submit_rejects_a_source_that_has_no_uploaded_storage_object(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"}).json()["data"]

    response = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": intent["jobId"], "sourceFileId": intent["cloudPath"],
    })

    assert response.status_code == 422
    with Session(engine) as session:
        assert session.get(CustomPetJob, intent["jobId"]).status == "upload_intent"
        account = session.scalar(select(PetAccount))
        assert account.balance == 1000 and account.reserved_balance == 0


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
        add_job(session, "job-1", status="uploaded", settlement_status="reserved", source_file_id="users/user-1/custom-pets/job-1/source/source.jpg", backend_managed=True)
        add_entitlement(session, "user-1", generation_count=0, generation_used=False, active_job_id="job-1", last_job_id=None)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    with Session(engine) as session:
        before_updated_at = session.scalar(select(User.updated_at).where(User.openid == "user-1"))

    first = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": "job-1"})
    second = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": "job-1"})

    assert first.status_code == second.status_code == 200
    assert first.json()["data"]["task"]["status"] == "cancelled"
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert job.settlement_status == "released"
        assert user.updated_at > before_updated_at
        expected_updated_at = user.updated_at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        assert first.json()["data"]["snapshot"]["updatedAt"] == expected_updated_at
        assert second.json()["data"]["snapshot"]["updatedAt"] == first.json()["data"]["snapshot"]["updatedAt"]


def test_adopt_is_idempotent_and_deletion_moves_task_to_worker_queue(settings, engine, pet_client) -> None:
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_job(session, "job-2", status="preview_ready", settlement_status="reserved", backend_managed=True)
        add_entitlement(session, "user-1", generation_count=1, generation_used=True, active_job_id="job-2", last_job_id="job-2")
    moods = add_candidate_files(engine, settings, "job-2")
    with Session(engine) as session:
        version_id = session.get(CustomPetJob, "job-2").current_image_version_id
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    adopted = client.post("/api/custom-pets", headers=headers, json={"action": "adopt", "jobId": "job-2", "name": "小兔"})
    repeated = client.post("/api/custom-pets", headers=headers, json={"action": "adopt", "jobId": "job-2", "name": "换名"})
    assert adopted.status_code == repeated.status_code == 200
    pet_id = adopted.json()["data"]["petId"]
    assert repeated.json()["data"]["petId"] == pet_id
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-2")
        asset = session.get(CustomPetAsset, "job-2")
        pet = session.get(Pet, (session.scalar(select(User.id).where(User.openid == "user-1")), pet_id))
        account = session.scalar(select(PetAccount))
        assert job.status == "adopted"
        assert asset.image_version_id == version_id == job.current_image_version_id
        assert pet.custom_asset_id == "job-2"
        assert account.reserved_balance == 0
        assert set(moods) == set(MOODS)

    deleted = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": pet_id})
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["data"]["task"]["status"] == "deleting"
    with Session(engine) as session:
        deleted_job = session.get(CustomPetJob, "job-2")
        assert deleted_job.pet_id == pet_id
        assert deleted_job.resolved_pet_id is None
    repeated_delete = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": pet_id})
    assert repeated_delete.status_code == 200
    assert repeated_delete.json()["data"]["task"]["status"] == "deleting"


def test_adopt_rejects_incomplete_actual_file_mappings_without_spending_reserved_points(settings, engine, pet_client) -> None:
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_job(session, "job-missing", status="preview_ready", settlement_status="reserved")
        add_entitlement(session, "user-1", generation_count=1, generation_used=True, active_job_id="job-missing", last_job_id="job-missing")
    add_candidate_files(engine, settings, "job-missing", moods=MOODS[:-1])
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "adopt", "jobId": "job-missing", "name": "缺图宠物",
    })

    assert response.status_code == 409
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-missing")
        account = session.scalar(select(PetAccount))
        assert job.status == "preview_ready"
        assert account.balance == 700
        assert account.reserved_balance == 300


def test_adopt_rejects_a_released_preview_without_spending_points(settings, engine, pet_client) -> None:
    seed_snapshot(engine, snapshot(balance=1000, reserved=0))
    with Session(engine) as session, session.begin():
        add_job(session, "job-released", status="preview_ready", settlement_status="released")
        add_entitlement(session, "user-1", generation_count=1, generation_used=True, active_job_id="job-released", last_job_id="job-released")
    add_candidate_files(engine, settings, "job-released")
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "adopt", "jobId": "job-released", "name": "不可领养",
    })

    assert response.status_code == 409
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        job = session.get(CustomPetJob, "job-released")
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert job.status == "preview_ready"


def test_reroll_uses_a_new_version_and_preserves_adopted_asset_version(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine, snapshot(balance=700, reserved=300))
    with Session(engine) as session, session.begin():
        add_job(session, "adopted-a", status="preview_ready", settlement_status="reserved", backend_managed=True)
        add_entitlement(session, "user-1", generation_count=1, generation_used=True, active_job_id="adopted-a", last_job_id="adopted-a")
    add_candidate_files(engine, settings, "adopted-a")
    client, token = pet_client

    adopted = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "adopt", "jobId": "adopted-a", "name": "已领养",
    })
    assert adopted.status_code == 200, adopted.text
    with Session(engine) as session, session.begin():
        add_job(session, "reroll-b", status="preview_ready", settlement_status="reserved", backend_managed=False)
        entitlement = session.scalar(select(CustomPetEntitlement))
        entitlement.generation_count = 2
        entitlement.generation_used = True
        entitlement.active_job_id = "reroll-b"
        entitlement.last_job_id = "reroll-b"
    add_candidate_files(engine, settings, "reroll-b")
    with Session(engine) as session:
        adopted_asset_version_id = session.get(CustomPetAsset, "adopted-a").image_version_id
        reroll_old_version_id = session.get(CustomPetJob, "reroll-b").current_image_version_id

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "reroll", "jobId": "reroll-b",
    })

    assert response.status_code == 200, response.text
    with Session(engine) as session:
        reroll = session.get(CustomPetJob, "reroll-b")
        asset = session.get(CustomPetAsset, "adopted-a")
        old_version = session.get(CustomPetImageVersion, reroll_old_version_id)
        new_version = session.get(CustomPetImageVersion, reroll.current_image_version_id)
        assert reroll.status == "rerolling"
        assert reroll.candidate_version == 2
        assert reroll.previous_candidate_version == 1
        assert reroll.previous_image_version_id == reroll_old_version_id
        assert new_version.id != old_version.id
        assert new_version.version == 2
        assert asset.image_version_id == adopted_asset_version_id
        assert session.scalar(select(CustomPetEntitlement).where(CustomPetEntitlement.user_id == asset.user_id)).active_job_id == "reroll-b"


def test_canceling_old_task_does_not_clear_a_new_job_entitlement(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_job(session, "old-job", status="failed", settlement_status="released", reserved_points=0)
        add_job(session, "new-job", status="uploaded", settlement_status="reserved", backend_managed=True)
        add_entitlement(session, "user-1", generation_count=7, generation_used=True, active_job_id="new-job", last_job_id="old-job")
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "cancel", "jobId": "old-job",
    })

    assert response.status_code == 200
    with Session(engine) as session:
        user = session.scalar(select(User).where(User.openid == "user-1"))
        entitlement = session.get(CustomPetEntitlement, user.id)
        assert entitlement.active_job_id == "new-job"
        assert entitlement.last_job_id == "old-job"
        assert entitlement.generation_used is True
        assert entitlement.generation_count == 7


def test_generation_limit_rejects_an_eleventh_upload_intent(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        user = ensure_user(session, "user-1")
        session.add(CustomPetEntitlement(
            user_id=user.id,
            generation_count=10,
            generation_used=False,
            active_job_id=None,
            last_job_id=None,
            updated_at=datetime.now(UTC),
        ))
    enable_test_ai(settings)
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "createUploadIntent",
    })

    assert response.status_code == 409
    assert response.json()["error"] == "自定义宠物生成次数已用完"
    with Session(engine) as session:
        assert session.scalar(select(CustomPetJob.job_id)) is None


def test_custom_pet_job_cannot_be_cancelled_by_another_owner(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        add_job(session, "other-owner-job", owner_id="another-user", status="uploaded", settlement_status="reserved", backend_managed=True)
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "cancel", "jobId": "other-owner-job",
    })

    assert response.status_code == 404
    with Session(engine) as session:
        assert session.get(CustomPetJob, "other-owner-job").status == "uploaded"


def test_imported_legacy_mood_file_id_resolves_to_private_signed_url(settings, engine, pet_client, tmp_path) -> None:
    png = png_bytes(5, 4)
    object_path = "users/user-1/custom-pets/legacy-job/candidates/1/idle.png"
    file_ref = f"cloud://brain-game-env/{object_path}"
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        job = add_job(session, "legacy-job", status="preview_ready", settlement_status="unreserved", reserved_points=0)
    storage_id = store_object(engine, settings, object_path, png, file_id=file_ref)
    map_version_file(engine, "legacy-job", "idle", file_ref, storage_id)
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, "legacy-job")
        version = session.get(CustomPetImageVersion, job.current_image_version_id)
        session.add(CustomPetAsset(
            asset_id="legacy-job", user_id=job.user_id, image_version_id=version.id,
            source_file_id=None, ai_generated=False,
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


def test_unresolved_historic_file_reference_remains_unavailable(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        job = add_job(session, "missing-legacy", status="preview_ready", settlement_status="unreserved", reserved_points=0)
        version = session.get(CustomPetImageVersion, job.current_image_version_id)
        version.idle_file_ref = (
            "cloud://legacy-env/"
            "users/user-1/custom-pets/missing-legacy/candidates/1/idle.png"
        )
        session.add(CustomPetAsset(asset_id=job.job_id, user_id=job.user_id, image_version_id=version.id, ai_generated=False))
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "getAssetUrls", "assetId": "missing-legacy", "moods": ["idle"],
    })

    assert response.status_code == 200
    assert response.json()["data"]["urls"] == {}
    with Session(engine) as session:
        version = session.scalar(select(CustomPetImageVersion).where(CustomPetImageVersion.job_id == "missing-legacy"))
        assert version.idle_file_ref.startswith("cloud://legacy-env/")
        assert version.idle_storage_object_id is None


def test_private_asset_and_signed_url_are_owner_scoped(settings, engine, pet_client) -> None:
    seed_snapshot(engine)
    with Session(engine) as session, session.begin():
        other = ensure_user(session, "another-user")
        version = CustomPetImageVersion(user_id=other.id, job_id=None, version=1)
        session.add(version)
        session.flush()
        session.add(CustomPetAsset(asset_id="someone-elses-asset", user_id=other.id, image_version_id=version.id, ai_generated=False))
    client, token = pet_client

    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
        "action": "getAssetUrls", "assetId": "someone-elses-asset",
    })

    assert response.status_code == 404
    assert response.json()["ok"] is False


def test_fractional_balances_survive_submit_and_cancel(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine, snapshot(balance=500.75, reserved=0.25))
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"}).json()["data"]
    uploaded = client.post("/api/files/upload", headers=headers, data={"jobId": intent["jobId"]}, files={
        "file": ("source.png", png_bytes(), "image/png"),
    })
    assert uploaded.status_code == 200
    submitted = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": intent["jobId"], "sourceFileId": uploaded.json()["fileID"],
    })
    assert submitted.status_code == 200, submitted.text
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        assert account.balance == Decimal("200.75")
        assert account.reserved_balance == Decimal("300.25")
    cancelled = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": intent["jobId"]})
    assert cancelled.status_code == 200
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        assert account.balance == Decimal("500.75")
        assert account.reserved_balance == Decimal("0.25")


def _seed_adopted_pets(engine, count: int) -> list[str]:
    now = datetime.now(UTC)
    pets = []
    job_ids = []
    with Session(engine) as session, session.begin():
        user = ensure_user(session, "user-1")
        for index in range(count):
            job_id = f"adopted-{index}"
            pet_id = f"pet-{index}"
            job = add_job(
                session,
                job_id,
                status="adopted",
                settlement_status="spent",
                backend_managed=True,
            )
            job.pet_id = pet_id
            job.resolved_pet_id = pet_id
            session.add(CustomPetAsset(
                asset_id=job_id,
                user_id=user.id,
                image_version_id=job.current_image_version_id,
                template_skin="rabbit",
                ai_generated=True,
                created_at=now,
                updated_at=now,
            ))
            pets.append({
                "id": pet_id,
                "name": f"小雨{index}",
                "skin": "rabbit",
                "status": "alive",
                "hunger": 100,
                "level": 1,
                "experience": 0,
                "createdAt": now.isoformat(),
                "lastUpdated": now.isoformat(),
                "deathTime": None,
                "assetRef": {"kind": "custom", "templateSkin": "rabbit", "customAssetId": job_id},
            })
            job_ids.append(job_id)
        write_user_snapshot(session, "user-1", snapshot(balance=1000, pets=pets))
    return job_ids


def test_deleting_two_adopted_pets_during_new_upload_intent_queues_both(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    _seed_adopted_pets(engine, 2)
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"})
    assert intent.status_code == 200, intent.text
    new_job_id = intent.json()["data"]["jobId"]

    first = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": "pet-0"})
    second = client.post("/api/custom-pets", headers=headers, json={"action": "delete", "petId": "pet-1"})

    assert first.status_code == second.status_code == 200
    assert first.json()["data"]["task"]["status"] == "deleting"
    assert second.json()["data"]["task"]["status"] == "deleting"
    with Session(engine) as session:
        assert session.get(CustomPetJob, new_job_id).status == "upload_intent"
        assert session.get(CustomPetJob, "adopted-0").status == "deleting"
        assert session.get(CustomPetJob, "adopted-1").status == "deleting"


def test_generation_paused_even_with_provider(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    settings.custom_pet_generation_enabled = False
    seed_snapshot(engine)
    client, token = pet_client
    for action in ("createUploadIntent", "submit", "reroll"):
        response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={"action": action})
        assert response.status_code == 503
    with Session(engine) as session:
        assert session.scalar(select(CustomPetJob)) is None
        assert session.scalar(select(PetAccount)).balance == 1000


def test_exact_price_cannot_start_generation(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine, snapshot(balance=300))
    client, token = pet_client
    response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={"action": "createUploadIntent"})
    assert response.status_code == 409


def test_balance_above_price_can_be_reserved_and_refunded(settings, engine, pet_client) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine, snapshot(balance=301, reserved=0))
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}
    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"}).json()["data"]
    upload = client.post("/api/files/upload", headers=headers, data={"jobId": intent["jobId"]}, files={
        "file": ("source.png", png_bytes(), "image/png"),
    })
    assert upload.status_code == 200
    submitted = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": intent["jobId"], "sourceFileId": upload.json()["fileID"],
    })
    assert submitted.status_code == 200, submitted.text
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        assert account.balance == Decimal(1)
        assert account.reserved_balance == Decimal(300)

    cancelled = client.post("/api/custom-pets", headers=headers, json={"action": "cancel", "jobId": intent["jobId"]})

    assert cancelled.status_code == 200
    with Session(engine) as session:
        account = session.scalar(select(PetAccount))
        assert account.balance == Decimal(301)
        assert account.reserved_balance == Decimal(0)


@pytest.mark.parametrize(
    ("balance", "reserved"),
    [(301, 0), (500.75, 0.25)],
)
def test_reserved_balance_snapshot_can_sync_after_custom_pet_submission(
    settings, engine, pet_client, balance: int | float, reserved: int | float,
) -> None:
    enable_test_ai(settings)
    seed_snapshot(engine, snapshot(balance=balance, reserved=reserved))
    client, token = pet_client
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post("/api/custom-pets", headers=headers, json={"action": "createUploadIntent"}).json()["data"]
    uploaded = client.post("/api/files/upload", headers=headers, data={"jobId": intent["jobId"]}, files={
        "file": ("source.png", png_bytes(), "image/png"),
    })
    assert uploaded.status_code == 200
    submitted = client.post("/api/custom-pets", headers=headers, json={
        "action": "submit", "jobId": intent["jobId"], "sourceFileId": uploaded.json()["fileID"],
    })
    assert submitted.status_code == 200, submitted.text

    incoming = client.get("/api/user-data", headers=headers).json()["snapshot"]
    assert incoming["petData"]["balance"] == pytest.approx(float(balance) - 300)
    assert incoming["petData"]["reservedBalance"] == pytest.approx(float(reserved) + 300)
    incoming["appSettings"]["soundEnabled"] = not incoming["appSettings"]["soundEnabled"]
    synced = client.post("/api/user-data", headers=headers, json={"snapshot": incoming})

    assert synced.status_code == 200, synced.text
    current = client.get("/api/user-data", headers=headers).json()["snapshot"]
    assert current["appSettings"]["soundEnabled"] == incoming["appSettings"]["soundEnabled"]
    assert current["petData"]["balance"] == pytest.approx(float(balance) - 300)
    assert current["petData"]["reservedBalance"] == pytest.approx(float(reserved) + 300)
