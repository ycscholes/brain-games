from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from app.db import Database
from app.models import CustomPetJob, StorageObject, User
from app.restore import restore_backup, verify_backup


def make_backup(root: Path) -> Path:
    collection_dir = root / "database" / "collections"
    object_dir = root / "storage" / "assets" / "pets" / "v1"
    collection_dir.mkdir(parents=True)
    object_dir.mkdir(parents=True)

    snapshot_docs = [
        {
            "_id": "openid-alice",
            "openid": "openid-alice",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-02T00:00:00.000Z",
            "snapshot": {
                "schemaVersion": 1,
                "openid": "openid-alice",
                "trainingRecords": [],
                "petData": {"pets": [], "balance": 0, "reservedBalance": 0},
                "appSettings": {},
                "stickerRewardLedger": {"claims": []},
            },
        }
    ]
    task_docs = [{
        "_id": "job-1", "jobId": "job-1", "ownerId": "openid-alice", "status": "failed",
        "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-01-02T00:00:00.000Z",
    }]
    files: list[dict[str, object]] = []
    collections = []
    for name, docs in (("xiaoyuyuan_user_snapshots", snapshot_docs), ("custom_pet_jobs", task_docs)):
        relative = f"database/collections/{name}.ndjson"
        file_path = root / relative
        file_path.write_text("".join(json.dumps(doc, ensure_ascii=False) + "\n" for doc in docs), encoding="utf-8")
        files.append({"file": relative, "size": file_path.stat().st_size,
                      "sha256": hashlib.sha256(file_path.read_bytes()).hexdigest()})
        collections.append({
            "name": name,
            "count": len(docs),
            "countBefore": len(docs),
            "countAfter": len(docs),
            "format": "ndjson",
            "status": "complete",
            "file": relative,
        })

    object_relative = "storage/assets/pets/v1/idle.png"
    object_path = root / object_relative
    object_path.write_bytes(b"fake image bytes for import test")
    objects = [{
        "cloudPath": "assets/pets/v1/idle.png",
        "file": object_relative,
        "size": object_path.stat().st_size,
        "sha256": hashlib.sha256(object_path.read_bytes()).hexdigest(),
        "status": "downloaded",
    }]
    files.append({"file": object_relative, "size": object_path.stat().st_size,
                  "sha256": hashlib.sha256(object_path.read_bytes()).hexdigest()})

    (root / "sha256.json").write_text(json.dumps({
        "algorithm": "sha256",
        "files": files,
        "totalFiles": len(files),
        "totalBytes": sum(int(file["size"]) for file in files),
    }), encoding="utf-8")
    manifest = {
        "formatVersion": 1,
        "generatedAt": "2026-10-07T00:00:00.000Z",
        "sourceEnvironment": "brain-game-example",
        "collections": collections,
        "collectionInventory": {"countBefore": 2, "countAfter": 2, "stable": True},
        "objects": objects,
        "objectInventory": {"countBefore": 1, "countAfter": 1, "stable": True},
        "storageInventoryCountBefore": 1,
        "storageInventoryCountAfter": 1,
        "configurations": {},
        "errors": [],
        "configurationErrors": [],
        "verification": {
            "complete": True,
            "coreComplete": True,
            "dataComplete": True,
            "collectionsComplete": True,
            "objectsComplete": True,
            "hashesValid": True,
            "configurationsComplete": True,
        },
    }
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return root


def test_verifier_checks_manifest_counts_and_sha256(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")

    summary = verify_backup(backup)

    assert summary.collection_count == 2
    assert summary.document_count == 2
    assert summary.object_count == 1
    assert summary.object_bytes == len(b"fake image bytes for import test")


def test_database_rejects_non_postgresql_urls() -> None:
    with pytest.raises(ValueError, match="PostgreSQL"):
        Database("sqlite:///:memory:")


def test_restore_cli_verify_runs_from_repository_root(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    script = Path(__file__).resolve().parents[1] / "scripts" / "restore_cloudbase_backup.py"
    repository_root = Path(__file__).resolve().parents[2]
    env = os.environ.copy()
    env.pop("PYTHONPATH", None)

    result = subprocess.run(
        [sys.executable, str(script), "verify", str(backup)],
        cwd=repository_root,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["documents"] == 2


def test_verifier_rejects_incomplete_export(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["verification"]["complete"] = False
    manifest["verification"]["coreComplete"] = False
    manifest["errors"] = [{"stage": "database", "message": "truncated page"}]
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(ValueError, match="incomplete"):
        verify_backup(backup)


def test_verifier_rejects_incomplete_modern_flags_even_if_complete_is_true(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["verification"].pop("coreComplete")
    manifest["verification"]["dataComplete"] = False
    manifest["verification"]["complete"] = True
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(ValueError, match="incomplete"):
        verify_backup(backup)


def test_verifier_rejects_boolean_inventory_counts(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objectInventory"]["countBefore"] = True
    manifest["objectInventory"]["countAfter"] = True
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(ValueError, match="inventory"):
        verify_backup(backup)


def test_restore_imports_every_collection_and_object_mapping(
    tmp_path: Path, engine, database_url: str
) -> None:
    backup = make_backup(tmp_path / "backup")
    data_dir = tmp_path / "data"

    result = restore_backup(backup, database_url=database_url, data_dir=data_dir)

    with Session(engine) as session:
        user = session.scalar(select(User).where(User.openid == "openid-alice"))
        job = session.get(CustomPetJob, "job-1")
        objects = session.scalars(select(StorageObject)).all()
    assert result.document_count == 2
    assert user is not None and user.has_snapshot is True
    assert job is not None and job.backend_managed is False
    assert len(objects) == 1
    assert objects[0].object_path == "assets/pets/v1/idle.png"
    restored_file = data_dir / objects[0].relative_path
    assert restored_file.read_bytes() == b"fake image bytes for import test"
    assert hashlib.sha256(restored_file.read_bytes()).hexdigest() == objects[0].sha256
    assert (data_dir / "storage/objects/assets/pets/v1/idle.png").read_bytes() == restored_file.read_bytes()
    assert (data_dir / "storage").stat().st_mode & 0o777 == 0o700
    assert restored_file.stat().st_mode & 0o777 == 0o600


def test_restore_refuses_to_overwrite_nonempty_database(tmp_path: Path, database_url: str, engine) -> None:
    from sqlalchemy.orm import Session

    backup = make_backup(tmp_path / "backup")
    with Session(engine) as session, session.begin():
        session.add(User(openid="already-there"))

    with pytest.raises(ValueError, match="non-empty"):
        restore_backup(backup, database_url=database_url, data_dir=tmp_path / "data")


def test_verifier_rejects_hash_mismatch_and_path_escape(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    object_path = backup / "storage/assets/pets/v1/idle.png"
    object_path.write_bytes(b"modified")

    with pytest.raises(ValueError, match="SHA-256"):
        verify_backup(backup)

    other = make_backup(tmp_path / "other")
    manifest_path = other / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["collections"][0]["file"] = "../../private.ndjson"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError, match="path"):
        verify_backup(other)


def test_configuration_incompleteness_is_a_warning_for_core_restore(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["verification"]["complete"] = False
    manifest["verification"]["configurationsComplete"] = False
    manifest["configurationErrors"] = [{"stage": "function-config", "message": "unavailable"}]
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    summary = verify_backup(backup)

    assert summary.configuration_warnings == ("function-config",)


def test_verifier_rejects_inventory_hash_totals_and_object_status_errors(tmp_path: Path) -> None:
    backup = make_backup(tmp_path / "backup")
    manifest_path = backup / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objectInventory"]["stable"] = False
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError, match="inventory"):
        verify_backup(backup)

    other = make_backup(tmp_path / "other")
    sha_path = other / "sha256.json"
    sha = json.loads(sha_path.read_text(encoding="utf-8"))
    sha["totalBytes"] += 1
    sha_path.write_text(json.dumps(sha), encoding="utf-8")
    with pytest.raises(ValueError, match="totalBytes"):
        verify_backup(other)

    third = make_backup(tmp_path / "third")
    manifest_path = third / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["objects"][0]["status"] = "failed"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError, match="not downloaded"):
        verify_backup(third)
