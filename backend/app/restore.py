from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from sqlalchemy import MetaData, Table, inspect, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.db import Database
from app.legacy_import import build_legacy_plan, import_legacy_backup
from app.relational_migration import ensure_relational_schema, verify_import_plan
from app.storage_paths import encoded_object_relative_path


@dataclass(frozen=True)
class BackupSummary:
    collection_count: int
    document_count: int
    object_count: int
    object_bytes: int
    configuration_warnings: tuple[str, ...] = ()


def _safe_relative_file(root: Path, relative: Any) -> Path:
    if not isinstance(relative, str) or not relative or "\\" in relative:
        raise ValueError("backup file path is invalid")
    parts = relative.split("/")
    if any(part in ("", ".", "..") for part in parts) or relative.startswith("/"):
        raise ValueError("backup file path escapes the export directory")
    path = root.joinpath(*parts)
    root_resolved = root.resolve()
    resolved = path.resolve(strict=False)
    if not resolved.is_relative_to(root_resolved):
        raise ValueError("backup file path escapes the export directory")
    cursor = root
    for part in parts:
        cursor = cursor / part
        if cursor.is_symlink():
            raise ValueError("backup files must not use symbolic links")
    if not path.is_file():
        raise ValueError("backup file is missing")
    return path


def _safe_cloud_path(value: Any) -> tuple[str, ...]:
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError("CloudBase storage path is invalid")
    parts = value.split("/")
    if value.startswith("/") or any(part in ("", ".", "..") for part in parts):
        raise ValueError("CloudBase storage path is unsafe")
    return tuple(parts)


def _load_backup(root: Path) -> tuple[BackupSummary, list[tuple[str, list[dict[str, Any]]]], list[dict[str, Any]]]:
    root = root.resolve()
    manifest_path = _safe_relative_file(root, "manifest.json")
    sha_path = _safe_relative_file(root, "sha256.json")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        sha_manifest = json.loads(sha_path.read_text(encoding="utf-8"))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise ValueError("manifest or SHA-256 report is invalid JSON") from error
    if not isinstance(manifest, dict) or manifest.get("formatVersion") != 1:
        raise ValueError("unsupported CloudBase backup format")
    if not isinstance(sha_manifest, dict) or sha_manifest.get("algorithm") != "sha256":
        raise ValueError("SHA-256 report is missing or unsupported")

    verification = manifest.get("verification")
    if not isinstance(verification, dict):
        raise ValueError("backup verification metadata is missing")
    if verification.get("coreComplete") is False:
        raise ValueError("backup core data is incomplete")
    if verification.get("hashesValid") is False:
        raise ValueError("backup hashes are marked invalid")
    modern_schema = any(
        field in verification
        for field in ("coreComplete", "dataComplete", "objectsComplete", "hashesValid")
    )
    modern_complete = (
        verification.get("dataComplete") is True
        and verification.get("objectsComplete") is True
        and verification.get("hashesValid") is True
    )
    legacy_complete = verification.get("complete") is True and not modern_schema
    if modern_schema and not modern_complete:
        raise ValueError("backup data, object, or hash verification is incomplete")
    if not (modern_complete or legacy_complete):
        raise ValueError("backup core data is incomplete")
    errors = manifest.get("errors", [])
    if not isinstance(errors, list) or errors:
        raise ValueError("backup contains core export errors")

    checksums: dict[str, tuple[int, str]] = {}
    checksum_files = sha_manifest.get("files")
    if not isinstance(checksum_files, list):
        raise ValueError("SHA-256 file list is invalid")
    for item in checksum_files:
        if not isinstance(item, dict):
            raise ValueError("SHA-256 entry is invalid")
        relative = item.get("file")
        if not isinstance(relative, str) or relative in checksums:
            raise ValueError("SHA-256 file list has duplicate or invalid entries")
        size = item.get("size")
        digest = item.get("sha256")
        if isinstance(size, bool) or not isinstance(size, int) or size < 0:
            raise ValueError("SHA-256 entry size is invalid")
        if not isinstance(digest, str) or len(digest) != 64:
            raise ValueError("SHA-256 entry digest is invalid")
        file_path = _safe_relative_file(root, relative)
        content = file_path.read_bytes()
        actual = hashlib.sha256(content).hexdigest()
        if len(content) != size or actual != digest:
            raise ValueError("SHA-256 verification failed for a backup file")
        checksums[relative] = (size, digest)

    if modern_complete:
        if "totalFiles" not in sha_manifest or "totalBytes" not in sha_manifest:
            raise ValueError("SHA-256 file totals are missing")

    collections_raw = manifest.get("collections")
    objects_raw = manifest.get("objects")
    if not isinstance(collections_raw, list) or not isinstance(objects_raw, list):
        raise ValueError("backup collection or object inventory is invalid")

    collections: list[tuple[str, list[dict[str, Any]]]] = []
    collection_names: set[str] = set()
    document_count = 0
    required_files: set[str] = set()

    def register_import_file(relative_file: str) -> None:
        if relative_file in required_files:
            raise ValueError("collection and object files must have unique paths")
        required_files.add(relative_file)

    for collection in collections_raw:
        if not isinstance(collection, dict):
            raise ValueError("collection manifest entry is invalid")
        name = collection.get("name")
        if not isinstance(name, str) or not name or len(name) > 255 or name in collection_names:
            raise ValueError("collection name is invalid or duplicated")
        collection_names.add(name)
        if collection.get("status", "complete") != "complete":
            raise ValueError(f"collection {name} export status is incomplete")
        if collection.get("format") != "ndjson":
            raise ValueError("CloudBase collections must be UTF-8 NDJSON")
        relative = collection.get("file")
        if not isinstance(relative, str):
            raise ValueError("collection document file is missing")
        register_import_file(relative)
        path = _safe_relative_file(root, relative)
        if relative not in checksums:
            raise ValueError("collection file has no SHA-256 entry")
        docs: list[dict[str, Any]] = []
        ids: set[str] = set()
        try:
            with path.open("r", encoding="utf-8") as stream:
                for line_number, line in enumerate(stream, start=1):
                    if not line.strip():
                        continue
                    document = json.loads(line)
                    if not isinstance(document, dict):
                        raise ValueError(f"collection {name} line {line_number} is not an object")
                    doc_id = document.get("_id")
                    if not isinstance(doc_id, str) or not doc_id or len(doc_id) > 512:
                        raise ValueError(f"collection {name} has a document without a valid _id")
                    if doc_id in ids:
                        raise ValueError(f"collection {name} contains a duplicate _id")
                    ids.add(doc_id)
                    try:
                        json.dumps(document, allow_nan=False)
                    except (TypeError, ValueError) as error:
                        raise ValueError(f"collection {name} contains a non-JSON document") from error
                    docs.append(document)
        except (UnicodeError, json.JSONDecodeError) as error:
            raise ValueError(f"collection {name} NDJSON is invalid") from error
        count = collection.get("count")
        before = collection.get("countBefore", count)
        after = collection.get("countAfter", count)
        if any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in (count, before, after)):
            raise ValueError(f"collection {name} counts are invalid")
        if len(docs) != count or count != before or count != after:
            raise ValueError(f"collection {name} document count is inconsistent")
        document_count += len(docs)
        collections.append((name, docs))

    object_bytes = 0
    object_paths: set[str] = set()
    for item in objects_raw:
        if not isinstance(item, dict):
            raise ValueError("storage object manifest entry is invalid")
        cloud_path = item.get("cloudPath")
        if not isinstance(cloud_path, str) or cloud_path in object_paths:
            raise ValueError("CloudBase storage path is missing or duplicated")
        _safe_cloud_path(cloud_path)
        object_paths.add(cloud_path)
        if item.get("status", "downloaded") != "downloaded":
            raise ValueError("one or more storage objects were not downloaded")
        relative = item.get("file")
        if not isinstance(relative, str):
            raise ValueError("storage object file is missing")
        register_import_file(relative)
        _safe_relative_file(root, relative)
        if relative not in checksums:
            raise ValueError("storage object file has no SHA-256 entry")
        size = item.get("size")
        digest = item.get("sha256")
        if isinstance(size, bool) or not isinstance(size, int) or size < 0:
            raise ValueError("storage object size is invalid")
        if not isinstance(digest, str) or len(digest) != 64:
            raise ValueError("storage object SHA-256 is invalid")
        if checksums[relative] != (size, digest):
            raise ValueError("storage object metadata does not match SHA-256 report")
        object_bytes += size

    collection_inventory = manifest.get("collectionInventory")
    if isinstance(collection_inventory, dict):
        if collection_inventory.get("stable") is not True:
            raise ValueError("collection inventory changed during export")
        before = collection_inventory.get("countBefore")
        after = collection_inventory.get("countAfter")
        if any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in (before, after)):
            raise ValueError("collection inventory count is invalid")
        if before != len(collections_raw) or after != len(collections_raw):
            raise ValueError("collection inventory count is inconsistent")
    elif "coreComplete" in verification:
        raise ValueError("collection inventory is missing")
    object_inventory = manifest.get("objectInventory")
    if isinstance(object_inventory, dict):
        if object_inventory.get("stable") is not True:
            raise ValueError("storage object inventory changed during export")
        before = object_inventory.get("countBefore")
        after = object_inventory.get("countAfter")
        if any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in (before, after)):
            raise ValueError("storage inventory count is invalid")
        if before != len(objects_raw) or after != len(objects_raw):
            raise ValueError("storage object inventory count is inconsistent")
    elif "coreComplete" in verification:
        raise ValueError("storage object inventory is missing")
    if "storageInventoryCountBefore" in manifest or "storageInventoryCountAfter" in manifest:
        inventory_counts = (manifest.get("storageInventoryCountBefore"), manifest.get("storageInventoryCountAfter"))
        if any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in inventory_counts):
            raise ValueError("storage inventory count is invalid")
        if (
            inventory_counts[0] != len(objects_raw)
            or inventory_counts[1] != len(objects_raw)
        ):
            raise ValueError("storage inventory count is inconsistent")

    total_files = sha_manifest.get("totalFiles")
    total_bytes = sha_manifest.get("totalBytes")
    if total_files is not None and total_files != len(checksums):
        raise ValueError("SHA-256 totalFiles does not match the file list")
    if total_bytes is not None and total_bytes != sum(size for size, _ in checksums.values()):
        raise ValueError("SHA-256 totalBytes does not match the file list")

    unverified_files = required_files - set(checksums)
    if unverified_files:
        raise ValueError("one or more imported files are absent from the SHA-256 report")
    warnings = []
    configuration_errors = manifest.get("configurationErrors", [])
    if isinstance(configuration_errors, list):
        warnings.extend(
            str(item.get("stage", "configuration"))
            for item in configuration_errors
            if isinstance(item, dict)
        )
    config_status = manifest.get("verification", {}).get("configurationsComplete")
    if config_status is False and not warnings:
        warnings.append("configuration export is incomplete")
    summary = BackupSummary(
        collection_count=len(collections),
        document_count=document_count,
        object_count=len(objects_raw),
        object_bytes=object_bytes,
        configuration_warnings=tuple(warnings),
    )
    return summary, collections, objects_raw


def verify_backup(backup_dir: Path | str) -> BackupSummary:
    summary, _, _ = _load_backup(Path(backup_dir))
    return summary


def _database_has_records(engine: Engine) -> bool:
    inspector = inspect(engine)
    for table_name in inspector.get_table_names():
        if table_name.startswith("pg_") or table_name == "alembic_version":
            continue
        table = Table(table_name, MetaData(), autoload_with=engine)
        with engine.connect() as connection:
            if connection.execute(select(table).limit(1)).first() is not None:
                return True
    return False


def dry_run_backup(
    backup_dir: Path | str,
    *,
    database_url: str,
    data_dir: Path | str,
) -> BackupSummary:
    summary, collections, objects = _load_backup(Path(backup_dir))
    plan = build_legacy_plan(
        {name: documents for name, documents in collections}, objects, data_dir,
        check_files=False, backup_objects=True,
    )
    if plan.blocking:
        raise ValueError("backup contains unsupported or invalid business data")
    database = Database(database_url)
    try:
        if _database_has_records(database.engine):
            raise ValueError("restore target database is non-empty")
        storage_root = Path(data_dir) / "storage"
        if storage_root.exists() and any(storage_root.iterdir()):
            raise ValueError("restore target storage is non-empty")
    finally:
        database.dispose()
    return summary


def _encoded_object_path(cloud_path: str) -> Path:
    return Path(encoded_object_relative_path(cloud_path))


def restore_backup(
    backup_dir: Path | str,
    *,
    database_url: str,
    data_dir: Path | str,
    engine: Engine | None = None,
) -> BackupSummary:
    summary, collections, objects = _load_backup(Path(backup_dir))
    plan = build_legacy_plan(
        {name: documents for name, documents in collections}, objects, data_dir,
        check_files=False, backup_objects=True,
    )
    if plan.blocking:
        raise ValueError("backup contains unsupported or invalid business data")
    target_data = Path(data_dir).resolve()
    target_storage = target_data / "storage"
    if target_storage.exists() and any(target_storage.iterdir()):
        raise ValueError("restore target storage is non-empty")
    database = Database(database_url, engine=engine)
    target_data.mkdir(parents=True, exist_ok=True, mode=0o700)
    target_data.chmod(0o700)
    staging = Path(tempfile.mkdtemp(prefix=".restore-", dir=target_data))
    target_installed = False
    try:
        if _database_has_records(database.engine):
            raise ValueError("restore target database is non-empty")
        if set(inspect(database.engine).get_table_names()) & {"cloud_documents", "cloud_storage_objects"}:
            raise ValueError("restore target contains unarchived legacy tables")
        objects_for_import: list[dict[str, Any]] = []
        for object_entry in objects:
            cloud_path = object_entry["cloudPath"]
            relative_path = _encoded_object_path(cloud_path)
            source = _safe_relative_file(Path(backup_dir).resolve(), object_entry["file"])
            destination = staging / relative_path.relative_to("storage")
            destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copyfile(source, destination)
            destination.chmod(0o600)
            parent = destination.parent
            while parent != staging:
                parent.chmod(0o700)
                parent = parent.parent
            objects_for_import.append({**object_entry, "relativePath": relative_path.as_posix()})

        if target_storage.exists():
            target_storage.rmdir()
        staging.chmod(0o700)
        with database.engine.begin() as connection:
            ensure_relational_schema(connection)
            with Session(bind=connection, expire_on_commit=False) as session:
                with session.begin():
                    plan, _ = import_legacy_backup(session, collections, objects_for_import, target_data)
                    staging.rename(target_storage)
                    target_installed = True
                    errors = verify_import_plan(session, plan, target_data)
                    if errors:
                        raise ValueError("relational restore verification failed")
        return summary
    except Exception:
        if target_installed and target_storage.exists():
            shutil.rmtree(target_storage, ignore_errors=True)
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        raise
    finally:
        if engine is None:
            database.dispose()


def _summary_dict(summary: BackupSummary) -> dict[str, Any]:
    return {
        "collections": summary.collection_count,
        "documents": summary.document_count,
        "objects": summary.object_count,
        "objectBytes": summary.object_bytes,
        "configurationWarnings": list(summary.configuration_warnings),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify or restore a CloudBase backup")
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("verify", "dry-run", "restore"):
        subparser = commands.add_parser(command)
        subparser.add_argument("backup_dir", type=Path)
        if command != "verify":
            subparser.add_argument("--database-url", required=True)
            subparser.add_argument("--data-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "verify":
            result = verify_backup(args.backup_dir)
        elif args.command == "dry-run":
            result = dry_run_backup(args.backup_dir, database_url=args.database_url, data_dir=args.data_dir)
        else:
            result = restore_backup(args.backup_dir, database_url=args.database_url, data_dir=args.data_dir)
    except ValueError as error:
        print(f"{args.command} failed: {error}", file=sys.stderr)
        return 2
    except Exception:
        print(f"{args.command} failed due to a database or filesystem error", file=sys.stderr)
        return 2
    print(json.dumps(_summary_dict(result), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
