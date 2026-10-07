from __future__ import annotations

import binascii
from concurrent.futures import ThreadPoolExecutor
import hashlib
import struct
from threading import Event
import zlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import quote

from sqlalchemy.orm import Session
from fastapi.testclient import TestClient

from app.auth import create_access_token
from app.custom_pets import router as custom_pet_router
from app.db import CloudDocument, CloudStorageObject
from app.main import create_app
from app import worker
from app.worker import process_pending_jobs


MOODS = ("idle", "feed", "cuddle", "hungry")


def png_bytes(width: int = 768, height: int = 768) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    row = b"\x00" + b"\x33\x55\x77\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * height))
        + chunk(b"IEND", b"")
    )


def add_doc(session: Session, collection: str, document_id: str, payload: dict) -> None:
    session.add(CloudDocument(collection_name=collection, document_id=document_id, payload={"_id": document_id, **payload}))


def store_object(session: Session, settings, cloud_path: str, file_id: str, content: bytes) -> None:
    encoded = "/".join(quote(part, safe="-._~") for part in cloud_path.split("/"))
    path = Path(settings.data_dir) / "storage" / "objects" / encoded
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    path.chmod(0o600)
    session.add(CloudStorageObject(
        cloud_path=cloud_path,
        relative_path=f"storage/objects/{encoded}",
        byte_size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        file_id=file_id,
    ))


def seed_restartable_job(engine, settings, *, lock_until: str | None = None, backend_managed: bool = True) -> None:
    source = png_bytes(24, 24)
    idle = png_bytes(768, 768)
    with Session(engine) as session, session.begin():
        add_doc(session, "xiaoyuyuan_user_snapshots", "user-1", {
            "openid": "user-1",
            "createdAt": "2026-10-07T00:00:00.000Z",
            "snapshot": {
                "schemaVersion": 1,
                "openid": "user-1",
                "createdAt": "2026-10-07T00:00:00.000Z",
                "updatedAt": "2026-10-07T00:00:00.000Z",
                "trainingRecords": [],
                "appSettings": {},
                "petData": {"pets": [], "activePetId": None, "balance": 700, "reservedBalance": 300, "adoptedCount": 0, "lastCheckTime": "2026-10-07T00:00:00.000Z"},
            },
        })
        task = {
            "jobId": "job-1", "ownerId": "user-1", "status": "generating_variants", "step": "generating_variants",
            "settlementStatus": "reserved", "reservedPoints": 300, "sourceFileId": "users/user-1/custom-pets/job-1/source/source.jpg",
            "candidateVersion": 1,
            "candidateSpriteFileIds": {"idle": "users/user-1/custom-pets/job-1/candidates/1/idle.png"},
            "traits": {"primaryColor": "white"}, "speciesLabel": "rabbit", "attemptsByStep": {},
            "workerLockToken": "expired-worker", "workerLockUntil": lock_until,
            "createdAt": "2026-10-07T00:00:00.000Z",
        }
        if backend_managed:
            task["backendManaged"] = True
        add_doc(session, "custom_pet_jobs", "job-1", task)
        add_doc(session, "custom_pet_entitlements", "user-1", {
            "ownerId": "user-1", "jobId": "job-1", "activeJobId": "job-1", "customPetGenerationUsed": False,
            "customPetGenerationCount": 0,
        })
        store_object(session, settings, "users/user-1/custom-pets/job-1/source/source.jpg", task["sourceFileId"], source)
        store_object(session, settings, task["candidateSpriteFileIds"]["idle"], task["candidateSpriteFileIds"]["idle"], idle)


class ImageProvider:
    def __init__(self, *, failure_status: int | None = None) -> None:
        self.failure_status = failure_status
        self.calls: list[tuple[str, ...]] = []
        self.idempotency_keys: list[str] = []

    def generate_images(
        self, *, source_bytes: bytes, moods: tuple[str, ...], traits: dict,
        species_label: str, job_id: str, candidate_version: int,
    ) -> dict[str, bytes]:
        self.calls.append(moods)
        self.idempotency_keys.append(hashlib.sha256(
            f"brain-games-custom-pet-v1\njob-1\n{candidate_version}\n{','.join(sorted(moods))}".encode()
        ).hexdigest())
        if self.failure_status:
            error = RuntimeError("provider request failed")
            error.status_code = self.failure_status
            raise error
        assert source_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        assert species_label == "rabbit"
        return {mood: png_bytes(768, 768) for mood in moods}


class BlockingProvider(ImageProvider):
    def __init__(self) -> None:
        super().__init__()
        self.started = Event()
        self.release = Event()

    def generate_images(self, **kwargs) -> dict[str, bytes]:
        self.calls.append(tuple(kwargs["moods"]))
        self.started.set()
        if not self.release.wait(timeout=10):
            raise RuntimeError("test provider timed out")
        return {mood: png_bytes(768, 768) for mood in kwargs["moods"]}


def pet_client(settings, engine, tmp_path):
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    app = create_app(settings=settings, engine=engine)
    if not any(getattr(route, "path", None) == "/api/custom-pets" for route in app.routes):
        app.include_router(custom_pet_router)
    client = TestClient(app)
    token = create_access_token("user-1", settings)
    return client, token


def test_worker_restart_resumes_persisted_partial_generation_without_regenerating_idle(settings, engine, tmp_path) -> None:
    settings = settings.model_copy(update={"data_dir": tmp_path})
    seed_restartable_job(engine, settings)
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["processed"] == 1
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload
        entitlement = session.get(CloudDocument, ("custom_pet_entitlements", "user-1")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "preview_ready"
        assert set(task["candidateSpriteFileIds"]) == set(MOODS)
        assert entitlement["customPetGenerationCount"] == 1
        assert entitlement["customPetGenerationUsed"] is True
        assert pet_data["balance"] == 700
        assert pet_data["reservedBalance"] == 300

    again = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)
    assert again["processed"] == 0
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]


def test_worker_ignores_unexpired_lease_and_never_repeats_external_generation(settings, engine, tmp_path) -> None:
    settings = settings.model_copy(update={"data_dir": tmp_path})
    lock_until = (datetime.now(UTC) + timedelta(minutes=5)).isoformat()
    seed_restartable_job(engine, settings, lock_until=lock_until)
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["processed"] == 0
    assert provider.calls == []


def test_permanent_generation_failure_refunds_reserved_points_and_releases_entitlement(settings, engine, tmp_path) -> None:
    settings = settings.model_copy(update={"data_dir": tmp_path})
    seed_restartable_job(engine, settings)
    provider = ImageProvider(failure_status=400)

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["failed"] == 1
    assert provider.calls == [("feed",)]
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload
        entitlement = session.get(CloudDocument, ("custom_pet_entitlements", "user-1")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "failed"
        assert task["settlementStatus"] == "released"
        assert entitlement["activeJobId"] is None
        assert entitlement["customPetGenerationCount"] == 0
        assert pet_data["balance"] == 1000
    assert pet_data["reservedBalance"] == 0


def test_exhausted_temporary_retries_refund_exactly_once(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = ImageProvider(failure_status=503)
    start = datetime.now(UTC)

    for attempt in range(3):
        process_pending_jobs(engine, settings, provider=provider, max_jobs=1, now=start + timedelta(hours=attempt + 1))

    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "failed"
        assert task["settlementStatus"] == "released"
        assert task["attemptsByStep"]["generating_variants"] == 3
        assert pet_data["balance"] == 1000
        assert pet_data["reservedBalance"] == 0
    assert provider.calls == [("feed",)] * 3


def test_imported_ready_or_terminal_jobs_are_never_sent_to_the_provider(settings, engine, tmp_path) -> None:
    settings = settings.model_copy(update={"data_dir": tmp_path})
    seed_restartable_job(engine, settings)
    with Session(engine) as session, session.begin():
        ready = session.get(CloudDocument, ("custom_pet_jobs", "job-1"))
        ready.payload = {**ready.payload, "status": "preview_ready", "step": "preview_ready"}
        ready.payload.pop("backendManaged", None)
        ready.payload["candidateSpriteFileIds"] = {mood: f"users/user-1/custom-pets/job-1/candidates/1/{mood}.png" for mood in MOODS}
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["processed"] == 0
    assert provider.calls == []


def test_restored_active_job_without_backend_marker_is_never_charged_or_replayed(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings, backend_managed=False)
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["claimed"] == 0
    assert provider.calls == []
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "generating_variants"
        assert "backendManaged" not in task
        assert pet_data["balance"] == 700
        assert pet_data["reservedBalance"] == 300


def test_two_workers_claim_the_same_persisted_job_once(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = BlockingProvider()

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(process_pending_jobs, engine, settings, provider=provider, max_jobs=1)
        assert provider.started.wait(timeout=10)
        second = process_pending_jobs(engine, settings, provider=provider, max_jobs=1)
        provider.release.set()
        first_result = first.result(timeout=30)

    assert second["claimed"] == 0
    assert first_result["processed"] == 1
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]


def test_worker_retries_same_mood_key_after_response_storage_failure(settings, engine, tmp_path, monkeypatch) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = ImageProvider()
    original_store = worker._store_candidate
    fail_once = {"value": True}

    def fail_once_after_provider(*args, **kwargs):
        if kwargs["mood"] == "feed" and fail_once["value"]:
            fail_once["value"] = False
            error = RuntimeError("simulated transient storage failure")
            error.status_code = 503
            raise error
        return original_store(*args, **kwargs)

    monkeypatch.setattr(worker, "_store_candidate", fail_once_after_provider)
    start = datetime.now(UTC)

    first = process_pending_jobs(engine, settings, provider=provider, max_jobs=1, now=start)
    assert first["retried"] == 1
    second = process_pending_jobs(engine, settings, provider=provider, max_jobs=1, now=start + timedelta(minutes=2))

    assert second["processed"] == 1
    assert provider.calls == [("feed",), ("feed",), ("cuddle",), ("hungry",)]
    assert provider.idempotency_keys[0] == provider.idempotency_keys[1]
    assert len(provider.idempotency_keys) == len(set(provider.idempotency_keys)) + 1


def seed_deleting_job(engine, settings, job_id: str) -> list[Path]:
    paths = [
        f"users/user-1/custom-pets/{job_id}/source/source.jpg",
        f"users/user-1/custom-pets/{job_id}/candidates/1/idle.png",
    ]
    with Session(engine) as session, session.begin():
        add_doc(session, "custom_pet_jobs", job_id, {
            "jobId": job_id, "ownerId": "user-1", "status": "deleting", "step": "deleting",
            "sourceFileId": paths[0], "candidateSpriteFileIds": {"idle": paths[1]},
        })
        for index, cloud_path in enumerate(paths):
            store_object(session, settings, cloud_path, cloud_path, png_bytes(24, 24))
    return [Path(settings.data_dir) / "storage" / "objects" / "/".join(quote(part, safe="-._~") for part in path.split("/")) for path in paths]


def test_delete_prefix_with_underscore_preserves_similar_other_cloud_path(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job_test")
    sibling = "users/user-1/custom-pets/jobXtest/candidates/1/hungry.png"
    with Session(engine) as session, session.begin():
        store_object(session, settings, sibling, sibling, png_bytes(24, 24))
    sibling_file = Path(settings.data_dir) / "storage" / "objects" / "/".join(quote(part, safe="-._~") for part in sibling.split("/"))

    result = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert result["deleted"] == 1
    assert all(not path.exists() for path in paths)
    assert sibling_file.is_file()
    with Session(engine) as session:
        assert session.get(CloudDocument, ("custom_pet_jobs", "job_test")).payload["status"] == "deleted"
        assert session.get(CloudStorageObject, sibling) is not None


def test_delete_keeps_deleting_state_and_mapping_until_unlink_can_retry(settings, engine, tmp_path, monkeypatch) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job-unlink")
    original_unlink = Path.unlink
    fail_once = {"value": True}

    def flaky_unlink(path: Path, *args, **kwargs):
        if path == paths[0] and fail_once["value"]:
            fail_once["value"] = False
            raise OSError("simulated filesystem failure")
        return original_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", flaky_unlink)
    first = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert first["retried"] == 1
    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-unlink")).payload
        assert task["status"] == "deleting"
        assert task["workerLockToken"] is None
        assert session.get(CloudStorageObject, "users/user-1/custom-pets/job-unlink/source/source.jpg") is not None
    assert paths[0].is_file()

    monkeypatch.setattr(Path, "unlink", original_unlink)
    second = process_pending_jobs(engine, settings, provider=None, max_jobs=1, now=datetime.now(UTC) + timedelta(minutes=2))

    assert second["deleted"] == 1
    assert all(not path.exists() for path in paths)
    with Session(engine) as session:
        assert session.get(CloudDocument, ("custom_pet_jobs", "job-unlink")).payload["status"] == "deleted"
        assert session.get(CloudStorageObject, "users/user-1/custom-pets/job-unlink/source/source.jpg") is None


def test_cancelling_during_provider_call_refunds_once_without_reviving_job(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    seed_restartable_job(engine, settings)
    provider = BlockingProvider()
    client, token = pet_client(settings, engine, tmp_path)

    with ThreadPoolExecutor(max_workers=1) as pool, client:
        running = pool.submit(process_pending_jobs, engine, settings, provider=provider, max_jobs=1)
        assert provider.started.wait(timeout=10)
        cancelled = client.post(
            "/api/custom-pets",
            headers={"Authorization": f"Bearer {token}"},
            json={"action": "cancel", "jobId": "job-1"},
        )
        assert cancelled.status_code == 200, cancelled.text
        provider.release.set()
        running.result(timeout=30)

    with Session(engine) as session:
        task = session.get(CloudDocument, ("custom_pet_jobs", "job-1")).payload
        pet_data = session.get(CloudDocument, ("xiaoyuyuan_user_snapshots", "user-1")).payload["snapshot"]["petData"]
        assert task["status"] == "cancelled"
        assert task["settlementStatus"] == "released"
        assert task["candidateSpriteFileIds"] == {"idle": "users/user-1/custom-pets/job-1/candidates/1/idle.png"}
        assert pet_data["balance"] == 1000
        assert pet_data["reservedBalance"] == 0
