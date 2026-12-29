from __future__ import annotations

import binascii
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from datetime import UTC, datetime, timedelta
import hashlib
import struct
from threading import Event
from pathlib import Path
import zlib

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.custom_pet_repository import IMAGE_MOOD_COLUMNS, get_or_create_image_version, image_version_files
from app.custom_pets import router as custom_pet_router
from app.files import _encoded_object_relative_path, router as files_router
from app.main import create_app
from app.models import (
    CustomPetAsset,
    CustomPetEntitlement,
    CustomPetImageVersion,
    CustomPetJob,
    PetAccount,
    StorageObject,
    User,
)
from app.user_repository import ensure_user, write_user_snapshot
from app import worker
from app.worker import process_pending_jobs


MOODS = tuple(IMAGE_MOOD_COLUMNS)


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


def source_png_bytes(width: int = 24, height: int = 24) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    row = b"\x00" + b"\x12\x34\x56\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * height))
        + chunk(b"IEND", b"")
    )


def seed_snapshot(
    session: Session,
    *,
    balance: int = 700,
    reserved: int = 300,
    owner_id: str = "user-1",
) -> User:
    user = ensure_user(session, owner_id)
    timestamp = "2026-10-07T00:00:00.000Z"
    write_user_snapshot(session, owner_id, {
        "schemaVersion": 1,
        "openid": owner_id,
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "trainingRecords": [],
        "appSettings": {},
        "petData": {
            "pets": [], "activePetId": None, "balance": balance,
            "reservedBalance": reserved, "adoptedCount": 0, "lastCheckTime": timestamp,
        },
    })
    return user


def store_object(session: Session, settings, object_path: str, content: bytes, *, file_ref: str | None = None) -> StorageObject:
    relative_path = _encoded_object_relative_path(object_path)
    target = Path(settings.data_dir) / relative_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    target.chmod(0o600)
    item = StorageObject(
        object_path=object_path,
        legacy_file_id=file_ref or object_path,
        relative_path=relative_path,
        byte_size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
    )
    session.add(item)
    session.flush()
    return item


def set_version_file(version: CustomPetImageVersion, mood: str, item: StorageObject) -> None:
    file_column, storage_column = IMAGE_MOOD_COLUMNS[mood]
    setattr(version, file_column, item.legacy_file_id or item.object_path)
    setattr(version, storage_column, item.id)


def seed_restartable_job(
    engine,
    settings,
    *,
    lock_until: datetime | None = None,
    backend_managed: bool = True,
    owner_id: str = "user-1",
    job_id: str = "job-1",
) -> None:
    source = source_png_bytes()
    idle = png_bytes()
    with Session(engine) as session, session.begin():
        user = seed_snapshot(session, owner_id=owner_id)
        job = CustomPetJob(
            job_id=job_id,
            user_id=user.id,
            status="generating_variants",
            step="generating_variants",
            backend_managed=backend_managed,
            source_file_id=f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg",
            object_path=f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg",
            candidate_version=1,
            mapped_skin="rabbit",
            species_label="rabbit",
            reserved_points=300,
            settlement_status="reserved",
            reroll_used=False,
            worker_lock_token="expired-worker",
            worker_lock_until=lock_until,
            traits={"primaryColor": "white"},
            attempts_by_step={},
            created_at=datetime.now(UTC),
            updated_at=datetime.now(UTC),
        )
        session.add(job)
        session.flush()
        version = get_or_create_image_version(session, job, 1)
        job.current_image_version_id = version.id
        source_path = job.source_file_id
        source_object = store_object(session, settings, source_path, source)
        idle_path = f"users/{owner_id}/custom-pets/{job_id}/candidates/1/idle.png"
        idle_object = store_object(session, settings, idle_path, idle)
        set_version_file(version, "idle", idle_object)
        session.add(CustomPetEntitlement(
            user_id=user.id,
            generation_count=0,
            generation_used=False,
            active_job_id=job.job_id,
            last_job_id=None,
            updated_at=datetime.now(UTC),
        ))
        session.flush()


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
            f"brain-games-custom-pet-v1\n{job_id}\n{candidate_version}\n{','.join(sorted(moods))}".encode()
        ).hexdigest())
        if self.failure_status:
            error = RuntimeError("provider request failed")
            error.status_code = self.failure_status
            raise error
        assert source_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        assert species_label == "rabbit"
        return {mood: png_bytes() for mood in moods}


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
        return {mood: png_bytes() for mood in kwargs["moods"]}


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


def test_worker_restart_resumes_partial_generation_without_regenerating_idle(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["processed"] == 1
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        entitlement = session.get(CustomPetEntitlement, user.id)
        account = session.get(PetAccount, user.id)
        version = session.get(CustomPetImageVersion, job.current_image_version_id)
        assert job.status == "preview_ready"
        assert set(image_version_files(version)) == set(MOODS)
        assert entitlement.generation_count == 1
        assert entitlement.generation_used is True
        assert entitlement.last_job_id == "job-1"
        assert account.balance == 700
        assert account.reserved_balance == 300

    again = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)
    assert again["processed"] == 0
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]


def test_worker_ignores_unexpired_lease_and_never_repeats_external_generation(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings, lock_until=datetime.now(UTC) + timedelta(minutes=5))
    provider = ImageProvider()

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["processed"] == 0
    assert provider.calls == []


def test_expired_worker_lease_is_taken_over_with_a_new_token(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings, lock_until=datetime.now(UTC) - timedelta(seconds=1))
    with Session(engine) as session:
        old_token = session.get(CustomPetJob, "job-1").worker_lock_token
    provider = BlockingProvider()

    with ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(process_pending_jobs, engine, settings, provider=provider, max_jobs=1)
        assert provider.started.wait(timeout=10)
        with Session(engine) as session:
            new_token = session.get(CustomPetJob, "job-1").worker_lock_token
        provider.release.set()
        result = running.result(timeout=30)

    assert result["claimed"] == 1
    assert result["processed"] == 1
    assert new_token and new_token != old_token
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-1")
        assert job.status == "preview_ready"
        assert job.worker_lock_token is None


def test_worker_renews_lease_before_external_generation(settings, engine, tmp_path, monkeypatch) -> None:
    settings.data_dir = tmp_path
    settings.worker_lease_seconds = 90
    claim_time = datetime.now(UTC) - timedelta(minutes=3)
    seed_restartable_job(engine, settings, lock_until=claim_time - timedelta(seconds=1))
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, "job-1")
        job.status = "uploaded"
        job.step = "uploaded"
    provider = BlockingProvider()
    original_update = worker._update_claimed_task
    lease_state = {}

    def capture_renewal(session_factory, job_id, token, updates, *, settings=None):
        if not lease_state:
            with Session(engine) as session:
                claimed = session.get(CustomPetJob, job_id)
                lease_state["claimed_until"] = claimed.worker_lock_until
                lease_state["claimed_token"] = claimed.worker_lock_token
        result = original_update(session_factory, job_id, token, updates, settings=settings)
        if "renewed_until" not in lease_state:
            with Session(engine) as session:
                renewed = session.get(CustomPetJob, job_id)
                lease_state["renewed_until"] = renewed.worker_lock_until
                lease_state["renewed_token"] = renewed.worker_lock_token
        return result

    monkeypatch.setattr(worker, "_update_claimed_task", capture_renewal)

    with ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(
            process_pending_jobs, engine, settings, provider=provider, max_jobs=1, now=claim_time,
        )
        assert provider.started.wait(timeout=10)
        with Session(engine) as session:
            current = session.get(CustomPetJob, "job-1")
            current_until = current.worker_lock_until
            current_token = current.worker_lock_token
        provider.release.set()
        result = running.result(timeout=30)

    assert lease_state["claimed_until"] < datetime.now(UTC)
    assert lease_state["renewed_until"] > lease_state["claimed_until"] + timedelta(minutes=2)
    assert lease_state["renewed_until"] > datetime.now(UTC) + timedelta(seconds=70)
    assert lease_state["claimed_token"] == lease_state["renewed_token"] == current_token
    assert current_until >= lease_state["renewed_until"]
    assert result["processed"] == 1


def test_permanent_generation_failure_refunds_reserved_points_and_releases_entitlement(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = ImageProvider(failure_status=400)
    with Session(engine) as session:
        before_updated_at = session.scalar(select(User.updated_at).where(User.openid == "user-1"))

    result = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)

    assert result["failed"] == 1
    assert provider.calls == [("feed",)]
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        entitlement = session.get(CustomPetEntitlement, user.id)
        account = session.get(PetAccount, user.id)
        assert job.status == "failed"
        assert job.settlement_status == "released"
        assert entitlement.active_job_id is None
        assert entitlement.generation_count == 0
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert user.updated_at > before_updated_at
        refunded_updated_at = user.updated_at

    again = process_pending_jobs(engine, settings, provider=provider, max_jobs=5)
    with Session(engine) as session:
        user = session.scalar(select(User).where(User.openid == "user-1"))
        account = session.get(PetAccount, user.id)
        assert again["failed"] == 0
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert user.updated_at == refunded_updated_at


def test_exhausted_temporary_retries_refund_exactly_once(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings)
    provider = ImageProvider(failure_status=503)
    start = datetime.now(UTC)

    for attempt in range(3):
        process_pending_jobs(engine, settings, provider=provider, max_jobs=1, now=start + timedelta(hours=attempt + 1))

    with Session(engine) as session:
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        account = session.get(PetAccount, user.id)
        assert job.status == "failed"
        assert job.settlement_status == "released"
        assert job.attempts_by_step["generating_variants"] == 3
        assert account.balance == 1000
        assert account.reserved_balance == 0
    assert provider.calls == [("feed",)] * 3


def test_imported_ready_or_terminal_jobs_are_never_sent_to_provider(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    seed_restartable_job(engine, settings, backend_managed=False)
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, "job-1")
        job.status = "preview_ready"
        job.step = "preview_ready"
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
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        account = session.get(PetAccount, user.id)
        assert job.status == "generating_variants"
        assert job.backend_managed is False
        assert account.balance == 700
        assert account.reserved_balance == 300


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


def test_worker_skips_locked_ineligible_owner_and_sql_filters_lease_retry_backend(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    now = datetime.now(UTC)
    seed_restartable_job(
        engine,
        settings,
        lock_until=now + timedelta(minutes=5),
        owner_id="locked-lease-owner",
        job_id="locked-lease-job",
    )
    seed_restartable_job(
        engine,
        settings,
        lock_until=now - timedelta(seconds=1),
        owner_id="busy-eligible-owner",
        job_id="busy-eligible-job",
    )
    seed_restartable_job(
        engine,
        settings,
        owner_id="future-retry-owner",
        job_id="future-retry-job",
    )
    seed_restartable_job(
        engine,
        settings,
        backend_managed=False,
        owner_id="imported-owner",
        job_id="imported-job",
    )
    seed_restartable_job(
        engine,
        settings,
        owner_id="eligible-owner",
        job_id="eligible-job",
    )
    with Session(engine) as session, session.begin():
        jobs = {
            job.job_id: job
            for job in session.scalars(select(CustomPetJob)).all()
        }
        jobs["locked-lease-job"].created_at = now - timedelta(minutes=4)
        jobs["busy-eligible-job"].created_at = now - timedelta(minutes=3)
        jobs["future-retry-job"].created_at = now - timedelta(minutes=2)
        jobs["future-retry-job"].retry_after = now + timedelta(minutes=5)
        jobs["imported-job"].created_at = now - timedelta(minutes=1)
        jobs["eligible-job"].created_at = now

    lock_session = Session(engine)
    lock_session.scalars(select(User).where(
        User.openid.in_(("locked-lease-owner", "busy-eligible-owner")),
    ).with_for_update()).all()
    provider = ImageProvider()
    timed_out = False
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            running = pool.submit(
                process_pending_jobs, engine, settings, provider=provider, max_jobs=1, now=now,
            )
            try:
                result = running.result(timeout=2)
            except FutureTimeout:
                timed_out = True
                result = None
            finally:
                lock_session.rollback()
            if timed_out:
                result = running.result(timeout=5)
    finally:
        lock_session.close()

    assert timed_out is False, "worker blocked on an ineligible locked owner"
    assert result is not None and result["processed"] == 1
    assert provider.calls == [("feed",), ("cuddle",), ("hungry",)]
    with Session(engine) as session:
        assert session.get(CustomPetJob, "eligible-job").status == "preview_ready"
        for job_id in ("locked-lease-job", "busy-eligible-job", "future-retry-job", "imported-job"):
            job = session.get(CustomPetJob, job_id)
            assert job.status == "generating_variants"
            assert job.worker_lock_token == "expired-worker"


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


def seed_deleting_job(engine, settings, job_id: str, *, owner_id: str = "user-1") -> list[Path]:
    paths = [
        f"users/{owner_id}/custom-pets/{job_id}/source/source.jpg",
        f"users/{owner_id}/custom-pets/{job_id}/candidates/1/idle.png",
    ]
    with Session(engine) as session, session.begin():
        user = ensure_user(session, owner_id)
        job = CustomPetJob(
            job_id=job_id,
            user_id=user.id,
            status="deleting",
            step="deleting",
            backend_managed=False,
            source_file_id=paths[0],
            object_path=paths[0],
            candidate_version=1,
            reserved_points=0,
            settlement_status="unreserved",
            reroll_used=False,
            traits=None,
            attempts_by_step={},
            created_at=datetime.now(UTC),
            updated_at=datetime.now(UTC),
        )
        session.add(job)
        session.flush()
        version = get_or_create_image_version(session, job, 1)
        job.current_image_version_id = version.id
        source = store_object(session, settings, paths[0], source_png_bytes(24, 24))
        idle = store_object(session, settings, paths[1], png_bytes())
        set_version_file(version, "idle", idle)
    return [Path(settings.data_dir) / _encoded_object_relative_path(path) for path in paths]


def attach_independent_asset_version(engine, job_id: str, *, share_with_live_asset: bool = False) -> int:
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, job_id)
        assert job is not None
        idle_path = f"users/{session.get(User, job.user_id).openid}/custom-pets/{job_id}/candidates/1/idle.png"
        idle_object = session.scalar(select(StorageObject).where(StorageObject.object_path == idle_path))
        assert idle_object is not None
        version = CustomPetImageVersion(user_id=job.user_id, job_id=None, version=9)
        session.add(version)
        session.flush()
        set_version_file(version, "idle", idle_object)
        job.current_image_version_id = version.id
        session.add(CustomPetAsset(
            asset_id=job_id,
            user_id=job.user_id,
            image_version_id=version.id,
            ai_generated=True,
        ))
        if share_with_live_asset:
            session.add(CustomPetAsset(
                asset_id=f"live-{job_id}",
                user_id=job.user_id,
                image_version_id=version.id,
                ai_generated=True,
            ))
        return version.id


def test_delete_prefix_with_underscore_preserves_similar_other_path(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job_test")
    sibling = "users/user-1/custom-pets/jobXtest/candidates/1/hungry.png"
    with Session(engine) as session, session.begin():
        store_object(session, settings, sibling, png_bytes())
    sibling_file = Path(settings.data_dir) / _encoded_object_relative_path(sibling)

    result = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert result["deleted"] == 1, result
    assert all(not path.exists() for path in paths)
    assert sibling_file.is_file()
    with Session(engine) as session:
        job = session.get(CustomPetJob, "job_test")
        assert job.status == "deleted"
        assert session.scalar(select(StorageObject).where(StorageObject.object_path == sibling)) is not None
        assert session.scalar(select(CustomPetImageVersion).where(CustomPetImageVersion.job_id == "job_test")) is None


def test_delete_removes_independent_historical_asset_version_before_storage_rows(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job-independent-version")
    independent_version_id = attach_independent_asset_version(engine, "job-independent-version")

    result = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert result["deleted"] == 1, result
    assert all(not path.exists() for path in paths)
    with Session(engine) as session:
        assert session.get(CustomPetJob, "job-independent-version").status == "deleted"
        assert session.get(CustomPetAsset, "job-independent-version") is None
        assert session.get(CustomPetImageVersion, independent_version_id) is None
        assert session.scalar(select(StorageObject).where(
            StorageObject.object_path == "users/user-1/custom-pets/job-independent-version/candidates/1/idle.png",
        )) is None


def test_delete_preserves_shared_historical_version_and_live_asset_files(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job-shared-version")
    independent_version_id = attach_independent_asset_version(
        engine, "job-shared-version", share_with_live_asset=True,
    )

    result = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert result["deleted"] == 1
    assert not paths[0].exists()
    assert paths[1].is_file()
    with Session(engine) as session:
        version = session.get(CustomPetImageVersion, independent_version_id)
        live_asset = session.get(CustomPetAsset, "live-job-shared-version")
        assert session.get(CustomPetAsset, "job-shared-version") is None
        assert version is not None
        assert version.idle_file_ref == "users/user-1/custom-pets/job-shared-version/candidates/1/idle.png"
        assert live_asset.image_version_id == independent_version_id
        assert session.scalar(select(StorageObject).where(
            StorageObject.object_path == version.idle_file_ref,
        )) is not None
        assert session.scalar(select(CustomPetImageVersion).where(
            CustomPetImageVersion.job_id == "job-shared-version",
        )) is None


def test_delete_preserves_later_raw_only_reference_across_all_historical_versions(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    paths = seed_deleting_job(engine, settings, "job-many-history-versions")
    raw_only_reference_path = "users/user-1/custom-pets/job-many-history-versions/candidates/1/idle.png"
    with Session(engine) as session, session.begin():
        job = session.get(CustomPetJob, "job-many-history-versions")
        assert job is not None
        surviving_version_ids = []
        for version_number in range(1, 6):
            version = CustomPetImageVersion(
                user_id=job.user_id,
                job_id=None,
                version=version_number,
            )
            session.add(version)
            session.flush()
            surviving_version_ids.append(version.id)
            if version_number == 5:
                version.idle_file_ref = raw_only_reference_path
            session.add(CustomPetAsset(
                asset_id=f"live-history-{version_number}",
                user_id=job.user_id,
                image_version_id=version.id,
                ai_generated=True,
            ))
        ordered_version_ids = session.scalars(
            select(CustomPetImageVersion.id)
            .where(CustomPetImageVersion.id.in_(surviving_version_ids))
            .order_by(CustomPetImageVersion.id)
        ).all()
        assert ordered_version_ids == surviving_version_ids
        raw_only_version_id = surviving_version_ids[-1]

    result = process_pending_jobs(engine, settings, provider=None, max_jobs=1)

    assert result["deleted"] == 1, result
    assert not paths[0].exists()
    assert paths[1].is_file()
    with Session(engine) as session:
        version = session.get(CustomPetImageVersion, raw_only_version_id)
        live_asset = session.get(CustomPetAsset, "live-history-5")
        assert version is not None
        assert version.idle_file_ref == raw_only_reference_path
        assert version.idle_storage_object_id is None
        assert live_asset.image_version_id == raw_only_version_id
        assert session.scalar(select(StorageObject).where(
            StorageObject.object_path == raw_only_reference_path,
        )) is not None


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
        job = session.get(CustomPetJob, "job-unlink")
        assert job.status == "deleting"
        assert job.worker_lock_token is None
        assert session.scalar(select(StorageObject).where(StorageObject.object_path == "users/user-1/custom-pets/job-unlink/source/source.jpg")) is not None
    assert paths[0].is_file()

    monkeypatch.setattr(Path, "unlink", original_unlink)
    second = process_pending_jobs(engine, settings, provider=None, max_jobs=1, now=datetime.now(UTC) + timedelta(minutes=2))

    assert second["deleted"] == 1
    assert all(not path.exists() for path in paths)
    with Session(engine) as session:
        assert session.get(CustomPetJob, "job-unlink").status == "deleted"
        assert session.scalar(select(StorageObject).where(StorageObject.object_path == "users/user-1/custom-pets/job-unlink/source/source.jpg")) is None


def seed_preview_for_reroll(engine, settings) -> None:
    with Session(engine) as session, session.begin():
        user = seed_snapshot(session)
        job = CustomPetJob(
            job_id="reroll-worker",
            user_id=user.id,
            status="preview_ready",
            step="preview_ready",
            backend_managed=True,
            source_file_id="users/user-1/custom-pets/reroll-worker/source/source.jpg",
            object_path="users/user-1/custom-pets/reroll-worker/source/source.jpg",
            candidate_version=1,
            mapped_skin="rabbit",
            species_label="rabbit",
            reserved_points=300,
            settlement_status="reserved",
            reroll_used=False,
            traits={"primaryColor": "white"},
            attempts_by_step={},
            created_at=datetime.now(UTC),
            updated_at=datetime.now(UTC),
        )
        session.add(job)
        session.flush()
        old_version = get_or_create_image_version(session, job, 1)
        job.current_image_version_id = old_version.id
        store_object(session, settings, job.source_file_id, source_png_bytes(24, 24))
        for mood in MOODS:
            object_path = f"users/user-1/custom-pets/reroll-worker/candidates/1/{mood}.png"
            set_version_file(old_version, mood, store_object(session, settings, object_path, png_bytes()))
        session.add(CustomPetEntitlement(
            user_id=user.id,
            generation_count=1,
            generation_used=True,
            active_job_id=job.job_id,
            last_job_id=job.job_id,
            used_at=datetime.now(UTC),
            updated_at=datetime.now(UTC),
        ))


def test_reroll_worker_failure_restores_previous_version_and_preview(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    settings.ai_provider_url = "https://provider.invalid"
    settings.ai_provider_token = "test-token"
    settings.custom_pet_generation_enabled = True
    seed_preview_for_reroll(engine, settings)
    app = create_app(settings=settings, engine=engine)
    token = create_access_token("user-1", settings)
    with TestClient(app) as client:
        response = client.post("/api/custom-pets", headers={"Authorization": f"Bearer {token}"}, json={
            "action": "reroll", "jobId": "reroll-worker",
        })
    assert response.status_code == 200, response.text
    with Session(engine) as session:
        reroll = session.get(CustomPetJob, "reroll-worker")
        old_version_id = reroll.previous_image_version_id
        new_version_id = reroll.current_image_version_id
        assert old_version_id != new_version_id
        assert reroll.candidate_version == 2

    result = process_pending_jobs(engine, settings, provider=ImageProvider(failure_status=400), max_jobs=1)

    assert result["processed"] == 0
    assert result["failed"] == 1
    with Session(engine) as session:
        job = session.get(CustomPetJob, "reroll-worker")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        entitlement = session.get(CustomPetEntitlement, user.id)
        version = session.get(CustomPetImageVersion, old_version_id)
        assert job.status == "preview_ready"
        assert job.candidate_version == 1
        assert job.current_image_version_id == old_version_id
        assert set(image_version_files(version)) == set(MOODS)
        assert entitlement.active_job_id == job.job_id
        assert entitlement.generation_count == 1
        assert job.settlement_status == "reserved"


def test_cancelling_during_provider_call_refunds_once_without_reviving_job(settings, engine, tmp_path) -> None:
    settings.data_dir = tmp_path
    settings.public_base_url = "http://testserver"
    seed_restartable_job(engine, settings)
    provider = BlockingProvider()
    app = create_app(settings=settings, engine=engine)
    token = create_access_token("user-1", settings)

    with ThreadPoolExecutor(max_workers=1) as pool, TestClient(app) as client:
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
        job = session.get(CustomPetJob, "job-1")
        user = session.scalar(select(User).where(User.openid == "user-1"))
        entitlement = session.get(CustomPetEntitlement, user.id)
        account = session.get(PetAccount, user.id)
        version = session.get(CustomPetImageVersion, job.current_image_version_id)
        assert job.status == "cancelled"
        assert job.settlement_status == "released"
        assert image_version_files(version) == {"idle": "users/user-1/custom-pets/job-1/candidates/1/idle.png"}
        assert account.balance == 1000
        assert account.reserved_balance == 0
        assert entitlement.active_job_id is None
