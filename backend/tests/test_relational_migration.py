from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
import hashlib
import json
from pathlib import Path

import pytest
from sqlalchemy import BigInteger, Column, MetaData, String, Table, create_engine, inspect, select, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from app import models  # noqa: F401 - register relational tables for cleanup/assertions.
from app.db import Base
from app.models import (
    CustomPetAsset,
    CustomPetImageVersion,
    CustomPetJob,
    Pet,
    PetAccount,
    StorageObject,
    User,
)
from app.relational_migration import inspect_legacy_data, migrate_legacy_data, verify_relational_data
from app.user_repository import load_user_snapshot


LEGACY_COLLECTIONS = (
    "xiaoyuyuan_user_snapshots",
    "custom_pet_jobs",
    "custom_pet_entitlements",
    "custom_pet_assets",
)


def _drop_test_schema(engine) -> None:
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version CASCADE")
        connection.exec_driver_sql("DROP SCHEMA IF EXISTS legacy_archive CASCADE")
        connection.exec_driver_sql("DROP TABLE IF EXISTS cloud_documents CASCADE")
        connection.exec_driver_sql("DROP TABLE IF EXISTS cloud_storage_objects CASCADE")


@pytest.fixture
def legacy_engine(database_url: str):
    engine = create_engine(database_url, hide_parameters=True)
    _drop_test_schema(engine)
    metadata = MetaData()
    Table(
        "cloud_documents",
        metadata,
        Column("collection_name", String(255), primary_key=True),
        Column("document_id", String(512), primary_key=True),
        Column("payload", JSONB, nullable=False),
    )
    Table(
        "cloud_storage_objects",
        metadata,
        Column("cloud_path", String(1024), primary_key=True),
        Column("relative_path", String(1200), nullable=False),
        Column("byte_size", BigInteger, nullable=False),
        Column("sha256", String(64), nullable=False),
        Column("file_id", String(1200), unique=True),
    )
    metadata.create_all(engine)
    yield engine
    _drop_test_schema(engine)
    engine.dispose()


def _snapshot(openid: str = "owner-alice") -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "openid": openid,
        "createdAt": "2026-01-01T00:00:00.000Z",
        "updatedAt": "2026-03-04T05:06:07.000Z",
        "source": "cloud",
        "trainingRecords": [
            {
                "id": "record-1",
                "gameId": "netwalk",
                "mode": "daily",
                "difficulty": "hard",
                "outcome": "completed",
                "score": {"$numberDecimal": "12.375"},
                "awardedPoints": {"$numberDouble": "2.5"},
                "durationSeconds": {"$numberDecimal": "4.125"},
                "playedAt": {"$date": {"$numberLong": "1772600767000"}},
            }
        ],
        "petData": {
            "pets": [
                {
                    "id": "pet-1",
                    "name": "Momo",
                    "skin": "pet-skin",
                    "status": "alive",
                    "hunger": {"$numberInt": "88"},
                    "level": 2,
                    "experience": 0.25,
                    "createdAt": "2026-01-02T00:00:00.000Z",
                    "lastUpdated": "2026-01-03T00:00:00.000Z",
                    "deathTime": None,
                    "assetRef": {
                        "kind": "custom",
                        "skin": "asset-skin",
                        "templateSkin": "template-skin",
                        "customAssetId": "job-1",
                    },
                }
            ],
            "activePetId": "pet-1",
            "balance": {"$numberDecimal": "1.25"},
            "reservedBalance": {"$numberDecimal": "3.5"},
            "adoptedCount": 1,
            "lastCheckTime": "2026-01-04T00:00:00.000Z",
        },
        "appSettings": {
            "version": 2,
            "soundEnabled": False,
            "musicEnabled": True,
            "vibrationEnabled": False,
            "reducedMotion": True,
            "onboardingCompleted": True,
            "privacyAccepted": True,
            "recommendationSessionCount": 3,
            "updatedAt": "2026-01-05T00:00:00.000Z",
        },
        "stickerRewardLedger": {
            "claims": [
                {
                    "postUrl": "https://example.test/post/1",
                    "dayKey": "2026-01-05",
                    "rewardedAt": "2026-01-05T12:00:00.000Z",
                }
            ]
        },
    }


def _document(collection: str, doc_id: str, payload: dict[str, object]) -> dict[str, object]:
    return _with_collection(collection, {"_id": doc_id, **payload})


def _seed_legacy(engine, data_dir: Path, *, mutate=None) -> dict[str, object]:
    data_dir.mkdir(parents=True, exist_ok=True)
    objects = []
    refs: dict[str, str] = {}
    for mood in ("idle", "feed", "cuddle", "hungry"):
        file_id = f"legacy-file-{mood}"
        cloud_path = f"assets/history/{mood}.png"
        relative = f"storage/objects/{cloud_path}"
        path = data_dir / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        content = f"{mood} bytes".encode()
        path.write_bytes(content)
        refs[mood] = file_id
        objects.append({
            "cloud_path": cloud_path,
            "relative_path": relative,
            "byte_size": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
            "file_id": file_id,
        })
    docs: list[dict[str, object]] = [
        _document(
            "xiaoyuyuan_user_snapshots",
            "owner-alice",
            {
                "openid": "owner-alice",
                "createdAt": "2026-01-01T00:00:00.000Z",
                "updatedAt": "2026-03-04T05:06:07.000Z",
                "snapshot": _snapshot(),
            },
        ),
        _document(
            "custom_pet_jobs",
            "job-1",
            {
                "jobId": "job-1",
                "ownerId": "owner-alice",
                "status": "adopted",
                "step": "adopted",
                "cloudPath": "users/owner-alice/custom-pets/job-1/source/source.jpg",
                "sourceFileId": refs["idle"],
                "candidateVersion": 2,
                "candidateSpriteFileIds": dict(refs),
                "previousCandidateVersion": 1,
                "previousCandidateSpriteFileIds": {"idle": "missing-old-idle"},
                "mappedSkin": "template-skin",
                "speciesLabel": "small pet",
                "traits": None,
                "reservedPoints": {"$numberDecimal": "3.75"},
                "settlementStatus": "spent",
                "rerollUsed": True,
                "petId": "pet-1",
                "uploadIntentExpiresAt": "2026-01-06T00:00:00.000Z",
                "workerLockToken": "historical-lock-token",
                "workerLockUntil": None,
                "retryAfter": None,
                "errorCategory": None,
                "errorCode": None,
                "errorMessage": None,
                "deletedRoot": None,
                "createdAt": "2026-01-06T00:00:00.000Z",
                "updatedAt": "2026-02-06T00:00:00.000Z",
                "attemptsByStep": {"generating_idle": 2},
            },
        ),
        _document(
            "custom_pet_jobs",
            "job-dangling",
            {
                "jobId": "job-dangling",
                "ownerId": "owner-bob",
                "status": "deleted",
                "step": "deleted",
                "candidateVersion": 1,
                "candidateSpriteFileIds": {},
                "traits": {"species": "test", "detail": {"weight": {"$numberDecimal": "1.25"}}},
                "reservedPoints": 0,
                "settlementStatus": "unreserved",
                "rerollUsed": False,
                "petId": "missing-pet",
                "createdAt": "2026-01-07T00:00:00.000Z",
                "updatedAt": "2026-01-08T00:00:00.000Z",
                "attemptsByStep": {},
            },
        ),
        _document(
            "custom_pet_entitlements",
            "owner-alice",
            {
                "ownerId": "owner-alice",
                "customPetGenerationCount": 2,
                "customPetGenerationUsed": True,
                "activeJobId": None,
                "jobId": "job-1",
                "lastJobId": "job-1",
                "usedAt": "2026-01-06T00:00:00.000Z",
                "updatedAt": "2026-02-06T00:00:00.000Z",
            },
        ),
        _document(
            "custom_pet_assets",
            "job-1",
            {
                "assetId": "job-1",
                "ownerId": "owner-alice",
                "templateSkin": "template-skin",
                "speciesLabel": "small pet",
                "moodFileIds": {**refs, "idle": "asset-idle-v2"},
                "sourceFileId": refs["feed"],
                "aiGenerated": True,
                "createdAt": "2026-01-06T00:00:00.000Z",
                "updatedAt": "2026-02-06T00:00:00.000Z",
            },
        ),
        _document(
            "custom_pet_assets",
            "asset-without-job",
            {
                "assetId": "asset-without-job",
                "ownerId": "owner-alice",
                "templateSkin": "other-skin",
                "moodFileIds": {"idle": "legacy-file-idle"},
                "sourceFileId": None,
                "aiGenerated": False,
                "createdAt": "2026-02-07T00:00:00.000Z",
                "updatedAt": "2026-02-07T00:00:00.000Z",
            },
        ),
    ]
    if mutate:
        docs = mutate(docs)
    metadata = MetaData()
    cloud_documents = Table("cloud_documents", metadata, autoload_with=engine)
    cloud_storage_objects = Table("cloud_storage_objects", metadata, autoload_with=engine)
    with engine.begin() as connection:
        connection.execute(cloud_documents.insert(), [
            {"collection_name": doc["_collection"], "document_id": doc["_id"], "payload": doc["payload"]}
            for doc in docs
        ])
        connection.execute(cloud_storage_objects.insert(), objects)
    return {"refs": refs, "objects": objects, "documents": docs}


def _with_collection(collection: str, document: dict[str, object]) -> dict[str, object]:
    return {"_collection": collection, "_id": document["_id"], "payload": document}


def test_inspection_reports_counts_and_diagnostic_fields_without_raw_values(legacy_engine, tmp_path: Path) -> None:
    _seed_legacy(legacy_engine, tmp_path / "data")

    report = inspect_legacy_data(legacy_engine)

    assert report["counts"]["snapshots"] == 1
    assert report["counts"]["jobs"] == 2
    assert report["counts"]["entitlements"] == 1
    assert report["counts"]["assets"] == 2
    assert report["counts"]["storageObjects"] == 4
    assert report["counts"]["fileReferences"] == 12
    assert report["counts"]["resolvedFileReferences"] == 10
    assert report["counts"]["unresolvedFileReferences"] == 2
    assert "owner-alice" not in json.dumps(report)
    assert "historical-lock-token" not in json.dumps(report)


def test_migrate_all_collections_without_dto_loss(legacy_engine, tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    def local_source(docs):
        snapshot_doc = next(doc for doc in docs if doc["_collection"] == "xiaoyuyuan_user_snapshots")
        snapshot_doc["payload"]["snapshot"]["source"] = "local"
        snapshot_doc["payload"]["_id"] = "legacy-snapshot-metadata-id"
        return docs

    _seed_legacy(legacy_engine, data_dir, mutate=local_source)

    result = migrate_legacy_data(legacy_engine, data_dir)
    verified = verify_relational_data(legacy_engine, data_dir)

    assert result["counts"] == {
        "snapshots": 1,
        "jobs": 2,
        "entitlements": 1,
        "assets": 2,
        "storageObjects": 4,
        "fileReferences": 12,
        "resolvedFileReferences": 10,
        "unresolvedFileReferences": 2,
    }
    assert verified["ok"] is True
    assert any(
        item["type"] == "legacy_metadata_id_divergence"
        and item["field"] == "_id"
        and item["blocking"] is False
        for item in result["diagnostics"]
    )
    assert verified["counts"] == result["counts"]
    with Session(legacy_engine) as session:
        alice = session.scalar(select(User).where(User.openid == "owner-alice"))
        bob = session.scalar(select(User).where(User.openid == "owner-bob"))
        pet = session.scalar(select(Pet).where(Pet.user_id == alice.id, Pet.pet_id == "pet-1"))
        job = session.get(CustomPetJob, "job-1")
        dangling = session.get(CustomPetJob, "job-dangling")
        assets = session.scalars(select(CustomPetAsset).order_by(CustomPetAsset.asset_id)).all()
        versions = session.scalars(select(CustomPetImageVersion)).all()
        assert alice.has_snapshot is True
        assert session.scalar(select(User.snapshot_source).where(User.openid == "owner-alice")) == "local"
        assert bob.has_snapshot is False
        assert load_user_snapshot(session, "owner-bob") is None
        assert session.scalar(select(Pet.pet_id).where(Pet.user_id == bob.id)) is None
        assert session.get(PetAccount, bob.id) is None
        assert pet.skin == "pet-skin"
        assert pet.asset_skin == "asset-skin"
        assert job.backend_managed is False
        assert job.pet_id == "pet-1" and job.resolved_pet_id == "pet-1"
        assert job.traits is None
        assert job.reserved_points == Decimal("3.75")
        assert dangling.pet_id == "missing-pet" and dangling.resolved_pet_id is None
        assert dangling.traits["detail"]["weight"] == 1.25
        assert len(assets) == 2
        assert len(versions) == 4
        assert len({version.job_id for version in versions}) == 2
        assert any(version.job_id == "job-1" for version in versions)
        assert any(version.job_id is None for version in versions)
        assert session.get(CustomPetAsset, "job-1").image_version_id != job.current_image_version_id
        assert inspect(legacy_engine).has_table("cloud_documents", schema="legacy_archive")
        assert not inspect(legacy_engine).has_table("cloud_documents")
    archived_documents = Table(
        "cloud_documents", MetaData(), schema="legacy_archive", autoload_with=legacy_engine,
    )
    with legacy_engine.connect() as connection:
        archived_payload = connection.scalar(
            select(archived_documents.c.payload).where(
                archived_documents.c.collection_name == "xiaoyuyuan_user_snapshots",
                archived_documents.c.document_id == "owner-alice",
            )
        )
    assert archived_payload["_id"] == "legacy-snapshot-metadata-id"


def test_migration_accepts_omitted_and_null_training_duration(legacy_engine, tmp_path: Path) -> None:
    def optional_durations(docs):
        snapshot_doc = next(doc for doc in docs if doc["_collection"] == "xiaoyuyuan_user_snapshots")
        record = snapshot_doc["payload"]["snapshot"]["trainingRecords"][0]
        without_duration = {**record, "id": "duration-omitted"}
        without_duration.pop("durationSeconds")
        null_duration = {**record, "id": "duration-null", "durationSeconds": None}
        snapshot_doc["payload"]["snapshot"]["trainingRecords"] = [without_duration, null_duration]
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=optional_durations)
    assert inspect_legacy_data(legacy_engine)["ok"] is True

    migrate_legacy_data(legacy_engine, data_dir)

    with Session(legacy_engine) as session:
        snapshot = load_user_snapshot(session, "owner-alice")
    records = {item["id"]: item for item in snapshot["trainingRecords"]}
    assert "durationSeconds" not in records["duration-omitted"]
    assert "durationSeconds" not in records["duration-null"]


def test_migration_precheck_rejects_noncanonical_storage_mapping(legacy_engine, tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir)
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_storage_objects SET relative_path = :relative WHERE cloud_path = :path"),
            {"relative": "storage/objects/other-file.png", "path": "assets/history/idle.png"},
        )

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "invalid_storage_mapping"
        and item["collection"] == "cloud_storage_objects"
        and item["field"] == "relativePath"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, data_dir)
    assert not inspect(legacy_engine).has_table("users")


def test_migration_accepts_canonical_encoded_storage_mapping(legacy_engine, tmp_path: Path) -> None:
    from app.storage_paths import encoded_object_relative_path

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir)
    old_relative = "storage/objects/assets/history/idle.png"
    new_object_path = "assets/space folder/idle #1.png"
    new_relative = encoded_object_relative_path(new_object_path)
    destination = data_dir / new_relative
    destination.parent.mkdir(parents=True, exist_ok=True)
    (data_dir / old_relative).replace(destination)
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_storage_objects SET cloud_path = :new_path, relative_path = :relative WHERE cloud_path = :old_path"),
            {"new_path": new_object_path, "relative": new_relative, "old_path": "assets/history/idle.png"},
        )

    assert inspect_legacy_data(legacy_engine)["ok"] is True
    migrate_legacy_data(legacy_engine, data_dir)

    with Session(legacy_engine) as session:
        item = session.scalar(select(StorageObject).where(StorageObject.object_path == new_object_path))
        assert item.relative_path == new_relative
        assert (data_dir / item.relative_path).is_file()


@pytest.mark.parametrize("reference_kind", ["object_path", "file_id", "cloud_uri"])
@pytest.mark.parametrize("wrong_component", ["owner", "job", "version"])
def test_preview_candidate_path_check_resolves_every_reference_alias(
    legacy_engine, tmp_path: Path, reference_kind: str, wrong_component: str,
) -> None:
    from app.storage_paths import encoded_object_relative_path

    data_dir = tmp_path / "data"
    if wrong_component == "owner":
        object_path = "users/owner-bob/custom-pets/job-1/candidates/2/idle.png"
    elif wrong_component == "job":
        object_path = "users/owner-alice/custom-pets/other-job/candidates/2/idle.png"
    else:
        object_path = "users/owner-alice/custom-pets/job-1/candidates/9/idle.png"
    if reference_kind == "object_path":
        reference = object_path
    elif reference_kind == "file_id":
        reference = "legacy-file-idle"
    else:
        reference = f"cloud://example-env/{object_path}"

    def make_preview(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")
        job["payload"]["status"] = "preview_ready"
        job["payload"]["candidateVersion"] = 2
        job["payload"]["candidateSpriteFileIds"] = {"idle": reference}
        job["payload"]["previousCandidateVersion"] = None
        job["payload"]["previousCandidateSpriteFileIds"] = {}
        return docs

    _seed_legacy(legacy_engine, data_dir, mutate=make_preview)
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_storage_objects SET cloud_path = :new_path, relative_path = :relative WHERE cloud_path = :old_path"),
            {
                "new_path": object_path,
                "relative": encoded_object_relative_path(object_path),
                "old_path": "assets/history/idle.png",
            },
        )

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert report["counts"]["resolvedFileReferences"] > 0
    assert any(
        item["type"] == "candidate_path_mismatch"
        and item["collection"] == "custom_pet_jobs"
        and item["field"] == "candidateSpriteFileIds.idle"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )


@pytest.mark.parametrize("reference_kind", ["object_path", "file_id", "cloud_uri"])
def test_preview_candidate_path_check_accepts_matching_reference_aliases(
    legacy_engine, tmp_path: Path, reference_kind: str,
) -> None:
    from app.storage_paths import encoded_object_relative_path

    data_dir = tmp_path / "data"
    object_path = "users/owner-alice/custom-pets/job-1/candidates/2/idle.png"
    if reference_kind == "object_path":
        reference = object_path
    elif reference_kind == "file_id":
        reference = "legacy-file-idle"
    else:
        reference = f"cloud://example-env/{object_path}"

    def make_preview(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")
        job["payload"]["status"] = "preview_ready"
        job["payload"]["candidateVersion"] = 2
        job["payload"]["candidateSpriteFileIds"] = {"idle": reference}
        job["payload"]["previousCandidateVersion"] = None
        job["payload"]["previousCandidateSpriteFileIds"] = {}
        return docs

    _seed_legacy(legacy_engine, data_dir, mutate=make_preview)
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_storage_objects SET cloud_path = :new_path, relative_path = :relative WHERE cloud_path = :old_path"),
            {
                "new_path": object_path,
                "relative": encoded_object_relative_path(object_path),
                "old_path": "assets/history/idle.png",
            },
        )

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is True
    assert not any(item["type"] == "candidate_path_mismatch" for item in report["diagnostics"])


def test_backup_restore_accepts_omitted_and_null_training_duration(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup

    backup = _make_backup(tmp_path / "backup")

    def optional_durations(docs):
        record = docs[0]["snapshot"]["trainingRecords"][0]
        without_duration = {**record, "id": "duration-omitted"}
        without_duration.pop("durationSeconds")
        null_duration = {**record, "id": "duration-null", "durationSeconds": None}
        docs[0]["snapshot"]["trainingRecords"] = [without_duration, null_duration]
        return docs

    _rewrite_backup_collection(backup, "xiaoyuyuan_user_snapshots", optional_durations)
    data_dir = tmp_path / "restored-data"

    restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)

    with Session(engine) as session:
        snapshot = load_user_snapshot(session, "owner-alice")
    records = {item["id"]: item for item in snapshot["trainingRecords"]}
    assert "durationSeconds" not in records["duration-omitted"]
    assert "durationSeconds" not in records["duration-null"]


def test_backup_dry_run_rejects_noncanonical_storage_mapping(tmp_path: Path, database_url: str) -> None:
    from app.restore import dry_run_backup

    backup = _make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objects"][0]["relativePath"] = "storage/objects/other-file.png"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(ValueError, match="unsupported or invalid business data"):
        dry_run_backup(backup, database_url=database_url, data_dir=tmp_path / "data")


def test_backup_restore_rejects_noncanonical_storage_mapping(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup

    backup = _make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objects"][0]["relativePath"] = "storage/objects/other-file.png"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    data_dir = tmp_path / "data"

    with pytest.raises(ValueError, match="unsupported or invalid business data"):
        restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)
    with Session(engine) as session:
        assert session.scalar(select(User.id)) is None
    assert not (data_dir / "storage").exists()


def test_backup_restore_uses_encoded_runtime_storage_path(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup
    from app.storage_paths import encoded_object_relative_path

    backup = _make_backup(tmp_path / "backup")
    cloud_path = "assets/space folder/pet #1.png"
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objects"][0]["cloudPath"] = cloud_path
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    data_dir = tmp_path / "restored-data"

    restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)

    relative_path = encoded_object_relative_path(cloud_path)
    assert (data_dir / relative_path).is_file()
    with Session(engine) as session:
        obj = session.scalar(select(StorageObject).where(StorageObject.object_path == cloud_path))
        assert obj.relative_path == relative_path


def test_high_precision_nested_decimal_traits_block_migration_without_rounding(legacy_engine, tmp_path: Path) -> None:
    def add_high_precision_trait(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")
        job["payload"]["traits"] = {"nested": [{"weight": {"$numberDecimal": "0.1000000000000000001"}}]}
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=add_high_precision_trait)
    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "decimal_precision_loss"
        and item["collection"] == "custom_pet_jobs"
        and item["field"] == "traits.nested[0].weight"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )
    assert "0.1000000000000000001" not in json.dumps(report)
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, data_dir)
    assert not inspect(legacy_engine).has_table("users")


def test_backup_restore_rejects_high_precision_nested_decimal_traits(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup

    backup = _make_backup(tmp_path / "backup")

    def add_high_precision_trait(docs):
        job = next(item for item in docs if item["_id"] == "job-1")
        job["traits"] = {"nested": [{"weight": {"$numberDecimal": "0.1000000000000000001"}}]}
        return docs

    _rewrite_backup_collection(backup, "custom_pet_jobs", add_high_precision_trait)
    data_dir = tmp_path / "restored-data"

    with pytest.raises(ValueError, match="unsupported or invalid business data"):
        restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)
    with Session(engine) as session:
        assert session.scalar(select(User.id)) is None
    assert not (data_dir / "storage").exists()


def test_same_user_duplicate_snapshot_ids_block_migration(legacy_engine, tmp_path: Path) -> None:
    def duplicate(docs):
        snapshot_doc = next(doc for doc in docs if doc["_collection"] == "xiaoyuyuan_user_snapshots")
        snapshot_doc["payload"]["snapshot"]["trainingRecords"].append(
            {**snapshot_doc["payload"]["snapshot"]["trainingRecords"][0], "score": 2}
        )
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=duplicate)
    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(item["type"] == "duplicate_id" and item["field"] == "trainingRecords.id" for item in report["diagnostics"])
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, tmp_path / "data")
    assert not inspect(legacy_engine).has_table("users")


@pytest.mark.parametrize("bad_field", ["futureSecretMarker", "invalidDate"])
def test_unknown_fields_and_invalid_dates_block_migration(legacy_engine, tmp_path: Path, bad_field: str) -> None:
    def invalidate(docs):
        snapshot_doc = next(doc for doc in docs if doc["_collection"] == "xiaoyuyuan_user_snapshots")
        if bad_field == "futureSecretMarker":
            snapshot_doc["payload"]["snapshot"]["futureSecretMarker"] = "RAW_PRIVATE_VALUE"
        else:
            snapshot_doc["payload"]["snapshot"]["trainingRecords"][0]["playedAt"] = "not-a-date"
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=invalidate)
    report = inspect_legacy_data(legacy_engine)
    serialized = json.dumps(report)

    assert report["ok"] is False
    assert (bad_field if bad_field == "futureSecretMarker" else "playedAt") in serialized
    assert "RAW_PRIVATE_VALUE" not in serialized
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, tmp_path / "data")


def test_snapshot_table_key_must_match_openid(legacy_engine, tmp_path: Path) -> None:
    _seed_legacy(legacy_engine, tmp_path / "data")
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_documents SET document_id = :different_id "
                 "WHERE collection_name = :collection AND document_id = :owner"),
            {"different_id": "different-snapshot-key", "collection": "xiaoyuyuan_user_snapshots", "owner": "owner-alice"},
        )

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "document_id_openid_mismatch"
        and item["collection"] == "xiaoyuyuan_user_snapshots"
        and item["field"] == "openid"
        for item in report["diagnostics"]
    )
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, tmp_path / "data")


def test_missing_snapshot_payload_id_is_preserved_as_nonblocking_metadata(legacy_engine, tmp_path: Path) -> None:
    def omit_payload_id(docs):
        snapshot_doc = next(doc for doc in docs if doc["_collection"] == "xiaoyuyuan_user_snapshots")
        snapshot_doc["payload"].pop("_id")
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=omit_payload_id)
    report = inspect_legacy_data(legacy_engine)
    assert report["ok"] is True
    assert any(
        item["type"] == "legacy_metadata_id_divergence"
        and item["field"] == "_id"
        and item["blocking"] is False
        for item in report["diagnostics"]
    )

    migrate_legacy_data(legacy_engine, data_dir)
    archived_documents = Table(
        "cloud_documents", MetaData(), schema="legacy_archive", autoload_with=legacy_engine,
    )
    with legacy_engine.connect() as connection:
        archived_payload = connection.scalar(
            select(archived_documents.c.payload).where(
                archived_documents.c.collection_name == "xiaoyuyuan_user_snapshots",
                archived_documents.c.document_id == "owner-alice",
            )
        )
    assert "_id" not in archived_payload


def test_cross_owner_resolved_pet_value_blocks_migration(legacy_engine, tmp_path: Path) -> None:
    def mismatch(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")
        job["payload"]["resolvedPetId"] = "pet-from-another-owner"
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=mismatch)
    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "resolved_pet_reference_mismatch"
        and item["collection"] == "custom_pet_jobs"
        and item["field"] == "resolvedPetId"
        for item in report["diagnostics"]
    )


def test_migration_refuses_rerun_and_rolls_back_on_archive_failure(legacy_engine, tmp_path: Path) -> None:
    _seed_legacy(legacy_engine, tmp_path / "first-data")
    migrate_legacy_data(legacy_engine, tmp_path / "first-data")
    with pytest.raises(ValueError, match="already migrated"):
        migrate_legacy_data(legacy_engine, tmp_path / "first-data")

    _drop_test_schema(legacy_engine)
    # Rebuild the raw source, then force the final archive rename to fail.
    metadata = MetaData()
    Table("cloud_documents", metadata,
          Column("collection_name", String(255), primary_key=True),
          Column("document_id", String(512), primary_key=True),
          Column("payload", JSONB, nullable=False))
    Table("cloud_storage_objects", metadata,
          Column("cloud_path", String(1024), primary_key=True),
          Column("relative_path", String(1200), nullable=False),
          Column("byte_size", BigInteger, nullable=False),
          Column("sha256", String(64), nullable=False),
          Column("file_id", String(1200), unique=True))
    metadata.create_all(legacy_engine)
    _seed_legacy(legacy_engine, tmp_path / "second-data")
    with legacy_engine.begin() as connection:
        connection.exec_driver_sql("CREATE SCHEMA legacy_archive")
        connection.exec_driver_sql("CREATE TABLE legacy_archive.cloud_documents (occupied integer)")

    with pytest.raises(Exception):
        migrate_legacy_data(legacy_engine, tmp_path / "second-data")
    assert not inspect(legacy_engine).has_table("users")
    assert inspect(legacy_engine).has_table("cloud_documents")
    with legacy_engine.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM cloud_documents")) == 6
        assert not inspect(legacy_engine).has_table("alembic_version")


def test_restore_imports_legacy_backup_as_relational_rows(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup

    backup = _make_backup(tmp_path / "backup")
    data_dir = tmp_path / "restored-data"
    result = restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)

    assert result.document_count == 6
    with Session(engine) as session:
        assert session.scalar(select(User.openid).where(User.openid == "owner-alice")) == "owner-alice"
        assert session.get(CustomPetJob, "job-1") is not None
        assert session.get(CustomPetAsset, "asset-without-job") is not None
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == "0002_relational_storage_guards"
    assert not inspect(engine).has_table("cloud_documents")
    assert (data_dir / "storage/objects/assets/history/idle.png").is_file()
    snapshot_doc = json.loads(
        (backup / "database/collections/xiaoyuyuan_user_snapshots.ndjson").read_text(encoding="utf-8")
    )
    assert snapshot_doc["_id"] == "legacy-snapshot-metadata-id"
    from app.restore import verify_backup
    assert verify_backup(backup).document_count == 6


def test_backup_restore_blocks_unpaid_reservation_for_owner_without_account(engine, tmp_path: Path) -> None:
    from app.restore import restore_backup

    backup = _make_backup(tmp_path / "backup")

    def unpaid_stub_job(docs):
        job = next(item for item in docs if item["_id"] == "job-dangling")
        job.update({"status": "failed", "step": "failed", "settlementStatus": "reserved", "reservedPoints": 300})
        return docs

    _rewrite_backup_collection(backup, "custom_pet_jobs", unpaid_stub_job)
    data_dir = tmp_path / "restored-data"

    with pytest.raises(ValueError, match="unsupported or invalid business data"):
        restore_backup(backup, database_url="unused", data_dir=data_dir, engine=engine)

    with Session(engine) as session:
        assert session.scalar(select(User.id)) is None
    assert not (data_dir / "storage").exists()


def test_restore_dry_run_rejects_unknown_legacy_collection(tmp_path: Path, database_url: str) -> None:
    from app.restore import dry_run_backup

    backup = _make_backup(tmp_path / "backup")
    collection_file = backup / "database/collections/future_collection.ndjson"
    collection_file.write_text('{"_id":"unknown-1","secret":"private-value"}\n', encoding="utf-8")
    digest = hashlib.sha256(collection_file.read_bytes()).hexdigest()
    manifest = json.loads((backup / "manifest.json").read_text(encoding="utf-8"))
    manifest["collections"].append({
        "name": "future_collection", "count": 1, "countBefore": 1, "countAfter": 1,
        "format": "ndjson", "status": "complete", "file": "database/collections/future_collection.ndjson",
    })
    manifest["collectionInventory"]["countBefore"] += 1
    manifest["collectionInventory"]["countAfter"] += 1
    (backup / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    checksum = json.loads((backup / "sha256.json").read_text(encoding="utf-8"))
    checksum["files"].append({
        "file": "database/collections/future_collection.ndjson",
        "size": collection_file.stat().st_size,
        "sha256": digest,
    })
    checksum["totalFiles"] += 1
    checksum["totalBytes"] += collection_file.stat().st_size
    (backup / "sha256.json").write_text(json.dumps(checksum), encoding="utf-8")

    with pytest.raises(ValueError, match="unsupported or invalid"):
        dry_run_backup(backup, database_url=database_url, data_dir=tmp_path / "target-data")


def test_migration_cli_requires_stopped_writes_and_verified_backup(capsys) -> None:
    from app.relational_migration import main

    assert main(["migrate"]) == 2
    captured = capsys.readouterr()
    assert "--writes-stopped" in captured.err
    assert "--backup-verified" in captured.err


def test_matching_asset_and_job_candidate_share_one_immutable_version(legacy_engine, tmp_path: Path) -> None:
    def match_asset(docs):
        asset = next(doc for doc in docs if doc["_collection"] == "custom_pet_assets" and doc["_id"] == "job-1")
        asset["payload"]["moodFileIds"]["idle"] = "legacy-file-idle"
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=match_asset)
    migrate_legacy_data(legacy_engine, tmp_path / "data")

    with Session(legacy_engine) as session:
        job = session.get(CustomPetJob, "job-1")
        asset = session.get(CustomPetAsset, "job-1")
        assert asset.image_version_id == job.current_image_version_id
        assert session.scalar(select(CustomPetImageVersion).where(
            CustomPetImageVersion.job_id == "job-1"
        )) is not None


def test_file_references_resolve_by_id_object_path_and_cloud_uri(legacy_engine, tmp_path: Path) -> None:
    refs = {
        "idle": "cloud://legacy-environment/assets/history/idle.png",
        "feed": "assets/history/feed.png",
        "cuddle": "legacy-file-cuddle",
        "hungry": "legacy-file-hungry",
    }

    def change_job_references(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")
        job["payload"]["candidateSpriteFileIds"] = refs.copy()
        job["payload"]["previousCandidateSpriteFileIds"] = {}
        job["payload"]["sourceFileId"] = refs["idle"]
        asset = next(doc for doc in docs if doc["_collection"] == "custom_pet_assets" and doc["_id"] == "job-1")
        asset["payload"]["moodFileIds"] = refs.copy()
        asset["payload"]["sourceFileId"] = refs["idle"]
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=change_job_references)
    with legacy_engine.begin() as connection:
        connection.execute(
            text("UPDATE cloud_storage_objects SET file_id = NULL "
                 "WHERE cloud_path IN (:idle_path, :feed_path)"),
            {"idle_path": "assets/history/idle.png", "feed_path": "assets/history/feed.png"},
        )

    report = inspect_legacy_data(legacy_engine)
    assert not any(
        item["collection"] == "custom_pet_jobs" and item["field"] == "fileRef"
        for item in report["diagnostics"]
    )
    migrate_legacy_data(legacy_engine, data_dir)

    expected_paths = {mood: f"assets/history/{mood}.png" for mood in refs}
    with Session(legacy_engine) as session:
        job = session.get(CustomPetJob, "job-1")
        version = session.get(CustomPetImageVersion, job.current_image_version_id)
        for mood, raw_ref in refs.items():
            assert getattr(version, f"{mood}_file_ref") == raw_ref
            object_id = getattr(version, f"{mood}_storage_object_id")
            storage_object = session.get(StorageObject, object_id)
            assert storage_object.object_path == expected_paths[mood]


def _rewrite_backup_collection(root: Path, name: str, mutate):
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entry = next(item for item in manifest["collections"] if item["name"] == name)
    collection_path = root / entry["file"]
    documents = [json.loads(line) for line in collection_path.read_text(encoding="utf-8").splitlines()]
    documents = mutate(documents)
    collection_path.write_text("".join(json.dumps(item) + "\n" for item in documents), encoding="utf-8")
    checksum_path = root / "sha256.json"
    checksums = json.loads(checksum_path.read_text(encoding="utf-8"))
    checksum = next(item for item in checksums["files"] if item["file"] == entry["file"])
    checksum["size"] = collection_path.stat().st_size
    checksum["sha256"] = hashlib.sha256(collection_path.read_bytes()).hexdigest()
    checksums["totalBytes"] = sum(item["size"] for item in checksums["files"])
    checksum_path.write_text(json.dumps(checksums), encoding="utf-8")
    return documents


def _make_backup(root: Path) -> Path:
    from app.restore import verify_backup

    root.mkdir(parents=True)
    database = root / "database/collections"
    database.mkdir(parents=True)
    file_path = root / "storage/assets/history/idle.png"
    file_path.parent.mkdir(parents=True)
    file_path.write_bytes(b"idle bytes")
    docs = []
    for collection in LEGACY_COLLECTIONS:
        docs.append((collection, []))
    docs[0] = (LEGACY_COLLECTIONS[0], [
        {"_id": "legacy-snapshot-metadata-id", "openid": "owner-alice", "snapshot": _snapshot(),
         "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-03-04T05:06:07.000Z"}
    ])
    docs[1] = (LEGACY_COLLECTIONS[1], [
        {"_id": "job-1", "jobId": "job-1", "ownerId": "owner-alice", "status": "failed",
         "createdAt": "2026-01-06T00:00:00.000Z", "updatedAt": "2026-02-06T00:00:00.000Z"},
        {"_id": "job-dangling", "jobId": "job-dangling", "ownerId": "owner-bob", "status": "deleted",
         "createdAt": "2026-01-07T00:00:00.000Z", "updatedAt": "2026-01-08T00:00:00.000Z"},
    ])
    docs[2] = (LEGACY_COLLECTIONS[2], [
        {"_id": "owner-alice", "ownerId": "owner-alice", "customPetGenerationCount": 1,
         "customPetGenerationUsed": False, "updatedAt": "2026-01-06T00:00:00.000Z"}
    ])
    docs[3] = (LEGACY_COLLECTIONS[3], [
        {"_id": "job-1", "assetId": "job-1", "ownerId": "owner-alice",
         "moodFileIds": {"idle": "legacy-file-id-idle"}, "createdAt": "2026-01-06T00:00:00.000Z",
         "updatedAt": "2026-01-06T00:00:00.000Z"},
        {"_id": "asset-without-job", "assetId": "asset-without-job", "ownerId": "owner-alice",
         "moodFileIds": {"idle": "legacy-file-id-idle"}, "createdAt": "2026-02-07T00:00:00.000Z",
         "updatedAt": "2026-02-07T00:00:00.000Z"}
    ])
    files = []
    collection_entries = []
    for name, rows in docs:
        relative = f"database/collections/{name}.ndjson"
        collection_path = root / relative
        collection_path.parent.mkdir(parents=True, exist_ok=True)
        collection_path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
        digest = hashlib.sha256(collection_path.read_bytes()).hexdigest()
        files.append({"file": relative, "size": collection_path.stat().st_size, "sha256": digest})
        collection_entries.append({"name": name, "count": len(rows), "countBefore": len(rows),
                                   "countAfter": len(rows), "format": "ndjson", "status": "complete",
                                   "file": relative})
    object_relative = "storage/assets/history/idle.png"
    object_digest = hashlib.sha256(file_path.read_bytes()).hexdigest()
    files.append({"file": object_relative, "size": file_path.stat().st_size, "sha256": object_digest})
    (root / "sha256.json").write_text(json.dumps({
        "algorithm": "sha256", "files": files, "totalFiles": len(files),
        "totalBytes": sum(item["size"] for item in files),
    }), encoding="utf-8")
    (root / "manifest.json").write_text(json.dumps({
        "formatVersion": 1,
        "collections": collection_entries,
        "collectionInventory": {"countBefore": len(docs), "countAfter": len(docs), "stable": True},
        "objects": [{"cloudPath": "assets/history/idle.png", "fileID": "legacy-file-id-idle",
                     "file": object_relative, "size": file_path.stat().st_size,
                     "sha256": object_digest, "status": "downloaded"}],
        "objectInventory": {"countBefore": 1, "countAfter": 1, "stable": True},
        "verification": {"coreComplete": True, "dataComplete": True, "objectsComplete": True,
                          "hashesValid": True},
        "errors": [],
    }), encoding="utf-8")
    verify_backup(root)
    return root


def test_extended_json_decoder_preserves_decimal_and_normalizes_date() -> None:
    from app.legacy_import import decode_cloudbase_json

    result = decode_cloudbase_json({
        "value": {"$numberDecimal": "0.1000000000000000001"},
        "date": {"$date": {"$numberLong": "1772600767000"}},
    })

    assert result["value"] == Decimal("0.1000000000000000001")
    assert result["date"] == "2026-03-04T05:06:07.000Z"


def test_migration_blocks_actionable_unpaid_reservations_above_owner_hold(legacy_engine, tmp_path: Path) -> None:
    def underhold(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")["payload"]
        job.update({"status": "failed", "step": "failed", "settlementStatus": "reserved", "reservedPoints": 3.75})
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=underhold)

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "unpaid_reservation_exceeds_hold"
        and item["collection"] == "custom_pet_jobs"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )
    assert "owner-alice" not in json.dumps(report)
    assert "3.75" not in json.dumps(report)
    with pytest.raises(ValueError, match="precheck"):
        migrate_legacy_data(legacy_engine, data_dir)
    assert not inspect(legacy_engine).has_table("users")
    assert inspect(legacy_engine).has_table("cloud_documents")
    assert not inspect(legacy_engine).has_table("alembic_version")


def test_migration_sums_all_actionable_unpaid_reservations_for_owner(legacy_engine, tmp_path: Path) -> None:
    def combined_obligations(docs):
        first = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")["payload"]
        first.update({"status": "failed", "step": "failed", "settlementStatus": "reserved", "reservedPoints": 2})
        second = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-dangling")["payload"]
        second.update({
            "ownerId": "owner-alice", "status": "preview_ready", "step": "preview_ready",
            "settlementStatus": "reserved", "reservedPoints": 1.75,
        })
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=combined_obligations)

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(item["type"] == "unpaid_reservation_exceeds_hold" and item["blocking"] for item in report["diagnostics"])


def test_migration_ignores_reserved_markers_on_non_refundable_terminal_jobs(legacy_engine, tmp_path: Path) -> None:
    def terminal_marker(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")["payload"]
        job.update({"status": "cancelled", "step": "cancelled", "settlementStatus": "reserved", "reservedPoints": 300})
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=terminal_marker)

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is True
    assert not any(item["type"].startswith("unpaid_reservation_") for item in report["diagnostics"])


def test_migration_preserves_an_extra_quarter_point_hold(legacy_engine, tmp_path: Path) -> None:
    def preserve_extra_hold(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")["payload"]
        job.update({"status": "failed", "step": "failed", "settlementStatus": "reserved", "reservedPoints": 3.25})
        return docs

    data_dir = tmp_path / "data"
    _seed_legacy(legacy_engine, data_dir, mutate=preserve_extra_hold)

    report = inspect_legacy_data(legacy_engine)
    assert report["ok"] is True
    result = migrate_legacy_data(legacy_engine, data_dir)

    assert result["ok"] is True
    with Session(legacy_engine) as session:
        account = session.scalar(select(PetAccount))
        job = session.get(CustomPetJob, "job-1")
        assert account.balance == Decimal("1.25")
        assert account.reserved_balance == Decimal("3.5")
        assert job.reserved_points == Decimal("3.25")


@pytest.mark.parametrize("amount", [0, None])
def test_migration_blocks_actionable_reservation_without_positive_amount(legacy_engine, tmp_path: Path, amount) -> None:
    def invalid_amount(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-1")["payload"]
        job.update({"status": "failed", "step": "failed", "settlementStatus": "reserved"})
        if amount is None:
            job.pop("reservedPoints", None)
        else:
            job["reservedPoints"] = amount
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=invalid_amount)

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "invalid_unpaid_reservation_amount"
        and item["collection"] == "custom_pet_jobs"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )


def test_migration_blocks_unpaid_reservation_for_owner_without_account(legacy_engine, tmp_path: Path) -> None:
    def no_account(docs):
        job = next(doc for doc in docs if doc["_collection"] == "custom_pet_jobs" and doc["_id"] == "job-dangling")["payload"]
        job.update({"status": "failed", "step": "failed", "settlementStatus": "reserved", "reservedPoints": 3.75})
        return docs

    _seed_legacy(legacy_engine, tmp_path / "data", mutate=no_account)

    report = inspect_legacy_data(legacy_engine)

    assert report["ok"] is False
    assert any(
        item["type"] == "unpaid_reservation_without_account"
        and item["collection"] == "custom_pet_jobs"
        and item["blocking"] is True
        for item in report["diagnostics"]
    )


def test_empty_legacy_migration_applies_latest_revision(legacy_engine, tmp_path: Path) -> None:
    result = migrate_legacy_data(legacy_engine, tmp_path / "data")

    assert result["ok"] is True
    with legacy_engine.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == "0002_relational_storage_guards"
    assert inspect(legacy_engine).has_table("users")
    assert inspect(legacy_engine).has_table("cloud_documents", schema="legacy_archive")
