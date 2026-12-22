from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys
from typing import Any

from alembic import command
from alembic.config import Config
from sqlalchemy import MetaData, Table, create_engine, func, inspect, select, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session

from app import models as _models  # noqa: F401 - register relational metadata.
from app.custom_pet_repository import image_version_files, job_to_dto
from app.db import EXPECTED_SCHEMA_VERSION
from app.legacy_import import (
    LEGACY_COLLECTIONS,
    LegacyPlan,
    _iso,
    build_legacy_plan,
    expected_snapshot_dto,
    import_legacy_plan,
)
from app.models import (
    CustomPetAsset,
    CustomPetEntitlement,
    CustomPetImageVersion,
    CustomPetJob,
    Pet,
    PetAccount,
    StickerRewardClaim,
    StorageObject,
    TrainingRecord,
    User,
    UserSettings,
)
from app.storage_paths import storage_reference_aliases
from app.settings import get_settings
from app.user_repository import load_user_snapshot


BACKEND_DIR = Path(__file__).resolve().parents[1]
LEGACY_TABLES = ("cloud_documents", "cloud_storage_objects")
BUSINESS_TABLES = (
    "users", "user_settings", "pet_accounts", "points_ledger", "training_records", "pets", "sticker_reward_claims",
    "storage_objects", "custom_pet_jobs", "custom_pet_entitlements", "custom_pet_assets",
    "custom_pet_image_versions",
)


def ensure_relational_schema(connection: Connection) -> None:
    """Apply the versioned business schema on a caller-owned transaction."""
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


def _version(engine: Engine) -> str | None:
    if not inspect(engine).has_table("alembic_version"):
        return None
    with engine.connect() as connection:
        return connection.scalar(text("SELECT version_num FROM alembic_version LIMIT 1"))


def _read_legacy(engine: Engine, *, data_dir: Path | None, check_files: bool) -> tuple[LegacyPlan, bool]:
    inspector = inspect(engine)
    tables = set(inspector.get_table_names(schema="public"))
    metadata = MetaData()
    collections: dict[str, list[dict[str, Any]]] = {}
    storage: list[dict[str, Any]] = []
    structural_missing = False
    diagnostics: list[dict[str, Any]] = []
    if "cloud_documents" not in tables:
        structural_missing = True
        diagnostics.append({"type": "missing_legacy_table", "collection": "public", "row": 0, "field": "cloud_documents", "blocking": True})
    else:
        columns = {column["name"] for column in inspector.get_columns("cloud_documents", schema="public")}
        expected = {"collection_name", "document_id", "payload"}
        for name in sorted(columns - expected):
            diagnostics.append({"type": "unknown_column", "collection": "cloud_documents", "row": 0, "field": name, "blocking": True})
        if not expected <= columns:
            structural_missing = True
            diagnostics.append({"type": "missing_column", "collection": "cloud_documents", "row": 0, "field": "legacy_shape", "blocking": True})
        else:
            table = Table("cloud_documents", metadata, schema="public", autoload_with=engine)
            with engine.connect() as connection:
                rows = connection.execute(
                    select(table.c.collection_name, table.c.document_id, table.c.payload)
                    .order_by(table.c.collection_name, table.c.document_id)
                ).mappings().all()
            row_indexes: Counter[str] = Counter()
            for row in rows:
                collection = row["collection_name"]
                row_indexes[collection] += 1
                payload = row["payload"]
                if not isinstance(collection, str) or not isinstance(payload, dict):
                    diagnostics.append({"type": "invalid_type", "collection": str(collection)[:80], "row": row_indexes[collection], "field": "payload", "blocking": True})
                    continue
                if collection == "xiaoyuyuan_user_snapshots":
                    if payload.get("openid") != row["document_id"]:
                        diagnostics.append({"type": "document_id_openid_mismatch", "collection": collection, "row": row_indexes[collection], "field": "openid", "blocking": True})
                elif payload.get("_id") != row["document_id"]:
                    diagnostics.append({"type": "id_mismatch", "collection": collection, "row": row_indexes[collection], "field": "_id", "blocking": True})
                collections.setdefault(collection, []).append(payload)
    if "cloud_storage_objects" not in tables:
        structural_missing = True
        diagnostics.append({"type": "missing_legacy_table", "collection": "public", "row": 0, "field": "cloud_storage_objects", "blocking": True})
    else:
        columns = {column["name"] for column in inspector.get_columns("cloud_storage_objects", schema="public")}
        expected = {"cloud_path", "relative_path", "byte_size", "sha256", "file_id"}
        for name in sorted(columns - expected):
            diagnostics.append({"type": "unknown_column", "collection": "cloud_storage_objects", "row": 0, "field": name, "blocking": True})
        if not expected <= columns:
            structural_missing = True
            diagnostics.append({"type": "missing_column", "collection": "cloud_storage_objects", "row": 0, "field": "legacy_shape", "blocking": True})
        else:
            table = Table("cloud_storage_objects", metadata, schema="public", autoload_with=engine)
            with engine.connect() as connection:
                storage = [dict(row) for row in connection.execute(select(table).order_by(table.c.cloud_path)).mappings()]
    for name in LEGACY_COLLECTIONS:
        collections.setdefault(name, [])
    plan = build_legacy_plan(collections, storage, data_dir or Path("."), check_files=check_files)
    plan.diagnostics.extend(diagnostics)
    return plan, structural_missing


def _public_diagnostics(plan: LegacyPlan) -> list[dict[str, Any]]:
    fields = ("type", "collection", "row", "field", "blocking")
    return [
        {key: issue[key] for key in fields if key in issue}
        for issue in sorted(plan.diagnostics, key=lambda item: (
            str(item.get("collection", "")), int(item.get("row", 0)), str(item.get("field", "")), str(item.get("type", "")),
        ))
    ]


def _summary(plan: LegacyPlan) -> dict[str, Any]:
    return {"ok": not plan.blocking, "counts": dict(plan.counts), "diagnostics": _public_diagnostics(plan)}


def inspect_legacy_data(engine: Engine) -> dict[str, Any]:
    """Read and validate old rows; output contains aggregate counts and safe field diagnostics only."""
    plan, _ = _read_legacy(engine, data_dir=None, check_files=False)
    return _summary(plan)


def _schema_is_migrated(engine: Engine) -> bool:
    version = _version(engine)
    if version is not None:
        return True
    inspector = inspect(engine)
    return bool(set(inspector.get_table_names(schema="public")) & set(BUSINESS_TABLES))


def _semantic(value: Any) -> Any:
    from datetime import datetime
    from decimal import Decimal

    if isinstance(value, datetime):
        return _iso(value)
    if isinstance(value, Decimal):
        return Decimal(str(value.normalize()))
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        return Decimal(str(value)).normalize()
    if isinstance(value, dict):
        return {key: _semantic(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_semantic(item) for item in value]
    return value


def _count(session: Session, model: Any) -> int:
    return int(session.scalar(select(func.count()).select_from(model)) or 0)


def _expected_job_dto(item: dict[str, Any], plan: LegacyPlan) -> dict[str, Any]:
    pets = {
        pet["id"] for snapshot in plan.snapshots if snapshot["owner"] == item["owner"]
        for pet in snapshot["snapshot"]["petData"]["pets"]
    }

    def files(mapping: dict[str, str | None]) -> dict[str, str]:
        return {key: value for key, value in mapping.items() if value}

    def number(value: Any) -> int | float:
        return int(value) if value == value.to_integral_value() else float(value)

    return {
        "jobId": item["job_id"], "ownerId": item["owner"], "status": item["status"],
        "step": item["step"] or item["status"], "backendManaged": item["backend_managed"],
        "sourceFileId": item["source_file_id"], "cloudPath": item["object_path"],
        "candidateVersion": item["candidate_version"], "candidateSpriteFileIds": files(item["current_files"]),
        "previousCandidateVersion": item["previous_candidate_version"],
        "previousCandidateSpriteFileIds": files(item["previous_files"]),
        "mappedSkin": item["mapped_skin"], "speciesLabel": item["species_label"], "traits": item["traits"],
        "reservedPoints": number(item["reserved_points"]), "settlementStatus": item["settlement_status"],
        "rerollUsed": item["reroll_used"], "petId": item["pet_id"],
        "resolvedPetId": item["pet_id"] if item["pet_id"] in pets else None,
        "uploadIntentExpiresAt": _iso(item["upload_intent_expires_at"]) if item["upload_intent_expires_at"] else None,
        "workerLockToken": item["worker_lock_token"], "workerLockUntil": _iso(item["worker_lock_until"]) if item["worker_lock_until"] else None,
        "retryAfter": _iso(item["retry_after"]) if item["retry_after"] else None,
        "errorCategory": item["error_category"], "errorCode": item["error_code"], "errorMessage": item["error_message"],
        "deletedRoot": item["deleted_root"], "createdAt": _iso(item["created_at"]), "updatedAt": _iso(item["updated_at"]),
        "attemptsByStep": item["attempts_by_step"],
    }


def _verify_plan(session: Session, plan: LegacyPlan, data_dir: Path | str) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    for name, model in (
        ("jobs", CustomPetJob), ("entitlements", __import__("app.models", fromlist=["CustomPetEntitlement"]).CustomPetEntitlement),
        ("assets", CustomPetAsset), ("storageObjects", StorageObject),
    ):
        actual = _count(session, model)
        if actual != plan.counts[name]:
            errors.append({"type": "count_mismatch", "collection": model.__tablename__, "row": 0, "field": name, "blocking": True})
    expected_owners = {
        item["owner"] for item in (*plan.snapshots, *plan.jobs, *plan.entitlements, *plan.assets)
    }
    if _count(session, User) != len(expected_owners):
        errors.append({"type": "count_mismatch", "collection": "users", "row": 0, "field": "snapshots", "blocking": True})
    expected_rows = {
        "user_settings": len(plan.snapshots),
        "pet_accounts": len(plan.snapshots),
        "training_records": sum(len(row["snapshot"]["trainingRecords"]) for row in plan.snapshots),
        "pets": sum(len(row["snapshot"]["petData"]["pets"]) for row in plan.snapshots),
        "sticker_reward_claims": sum(len(row["snapshot"]["stickerRewardLedger"]["claims"]) for row in plan.snapshots),
    }
    expected_job_versions: dict[tuple[str, str, int], dict[str, str | None]] = {}
    for item in plan.jobs:
        for number, refs in (
            (item["candidate_version"], item["current_files"]),
            (item["previous_candidate_version"], item["previous_files"]),
        ):
            if number is not None and refs:
                expected_job_versions[(item["owner"], item["job_id"], number)] = refs
    independent_asset_versions = 0
    for item in plan.assets:
        matching_job = next(
            (job_item for job_item in plan.jobs
             if job_item["owner"] == item["owner"] and job_item["job_id"] == item["asset_id"]),
            None,
        )
        shares_current = matching_job is not None and bool(item["files"]) and matching_job["current_files"] == item["files"]
        if not shares_current:
            independent_asset_versions += 1
    if _count(session, CustomPetImageVersion) != len(expected_job_versions) + independent_asset_versions:
        errors.append({"type": "count_mismatch", "collection": "custom_pet_image_versions", "row": 0, "field": "imageVersions", "blocking": True})
    for table_name, model in (
        ("user_settings", UserSettings), ("pet_accounts", PetAccount),
        ("training_records", TrainingRecord), ("pets", Pet), ("sticker_reward_claims", StickerRewardClaim),
    ):
        if _count(session, model) != expected_rows[table_name]:
            errors.append({"type": "count_mismatch", "collection": table_name, "row": 0, "field": table_name, "blocking": True})

    storage_by_ref: dict[str, StorageObject] = {}
    for storage_object in session.scalars(select(StorageObject)).all():
        for reference in (storage_object.object_path, storage_object.legacy_file_id):
            if reference:
                for alias in storage_reference_aliases(reference):
                    storage_by_ref[alias] = storage_object

    def verify_version_references(
        version: CustomPetImageVersion | None,
        refs: dict[str, str | None],
        collection: str,
        row_index: int,
    ) -> None:
        if version is None:
            errors.append({"type": "missing_image_version", "collection": collection, "row": row_index, "field": "imageVersionId", "blocking": True})
            return
        for mood in ("idle", "feed", "cuddle", "hungry"):
            expected_ref = refs.get(mood)
            actual_ref = getattr(version, f"{mood}_file_ref")
            if actual_ref != expected_ref:
                errors.append({"type": "image_reference_mismatch", "collection": collection, "row": row_index, "field": f"{mood}FileRef", "blocking": True})
            expected_object = next(
                (storage_by_ref[alias] for alias in storage_reference_aliases(expected_ref) if alias in storage_by_ref),
                None,
            ) if expected_ref else None
            actual_object_id = getattr(version, f"{mood}_storage_object_id")
            if actual_object_id != (expected_object.id if expected_object else None):
                errors.append({"type": "file_reference_mapping_mismatch", "collection": collection, "row": row_index, "field": f"{mood}StorageObjectId", "blocking": True})
    for index, snapshot in enumerate(plan.snapshots, start=1):
        actual = load_user_snapshot(session, snapshot["owner"])
        expected = expected_snapshot_dto(snapshot["snapshot"])
        if _semantic(actual) != _semantic(expected):
            errors.append({"type": "dto_mismatch", "collection": "xiaoyuyuan_user_snapshots", "row": index, "field": "snapshot", "blocking": True})
    for index, item in enumerate(plan.jobs, start=1):
        job = session.get(CustomPetJob, item["job_id"])
        if job is None or _semantic(job_to_dto(session, job)) != _semantic(_expected_job_dto(item, plan)):
            errors.append({"type": "dto_mismatch", "collection": "custom_pet_jobs", "row": index, "field": "job", "blocking": True})
        if job is not None:
            for pointer, refs in (
                ("current_image_version_id", item["current_files"]),
                ("previous_image_version_id", item["previous_files"]),
            ):
                if refs:
                    version = session.get(CustomPetImageVersion, getattr(job, pointer))
                    verify_version_references(version, refs, "custom_pet_jobs", index)
    for index, item in enumerate(plan.assets, start=1):
        asset = session.get(CustomPetAsset, item["asset_id"])
        version = session.get(CustomPetImageVersion, asset.image_version_id) if asset else None
        actual = None if asset is None or version is None else {
            "assetId": asset.asset_id, "owner": session.get(User, asset.user_id).openid,
            "templateSkin": asset.template_skin, "speciesLabel": asset.species_label,
            "moodFileIds": image_version_files(version), "sourceFileId": asset.source_file_id,
            "aiGenerated": asset.ai_generated, "createdAt": _iso(asset.created_at), "updatedAt": _iso(asset.updated_at),
        }
        expected = {
            "assetId": item["asset_id"], "owner": item["owner"], "templateSkin": item["template_skin"],
            "speciesLabel": item["species_label"], "moodFileIds": {key: value for key, value in item["files"].items() if value},
            "sourceFileId": item["source_file_id"], "aiGenerated": item["ai_generated"],
            "createdAt": _iso(item["created_at"]), "updatedAt": _iso(item["updated_at"]),
        }
        if _semantic(actual) != _semantic(expected):
            errors.append({"type": "dto_mismatch", "collection": "custom_pet_assets", "row": index, "field": "asset", "blocking": True})
        if version is not None:
            verify_version_references(version, item["files"], "custom_pet_assets", index)
            matching_job = next(
                (job_item for job_item in plan.jobs
                 if job_item["owner"] == item["owner"] and job_item["job_id"] == item["asset_id"]),
                None,
            )
            matching_job_row = session.get(CustomPetJob, matching_job["job_id"]) if matching_job is not None else None
            shares_current = (
                matching_job is not None and matching_job_row is not None
                and matching_job["current_files"] == item["files"]
                and matching_job_row.current_image_version_id is not None
            )
            if shares_current and asset.image_version_id != matching_job_row.current_image_version_id:
                errors.append({"type": "image_version_sharing_mismatch", "collection": "custom_pet_assets", "row": index, "field": "imageVersionId", "blocking": True})
            elif not shares_current and version.job_id is not None:
                errors.append({"type": "independent_image_version_mismatch", "collection": "custom_pet_assets", "row": index, "field": "jobId", "blocking": True})
    for index, item in enumerate(plan.entitlements, start=1):
        entitlement = session.get(CustomPetEntitlement, session.scalar(select(User.id).where(User.openid == item["owner"])))
        actual = None if entitlement is None else {
            "generationCount": entitlement.generation_count, "generationUsed": entitlement.generation_used,
            "activeJobId": entitlement.active_job_id, "lastJobId": entitlement.last_job_id,
            "usedAt": _iso(entitlement.used_at) if entitlement.used_at else None, "updatedAt": _iso(entitlement.updated_at),
        }
        expected = {
            "generationCount": item["generation_count"], "generationUsed": item["generation_used"],
            "activeJobId": item["active_job_id"], "lastJobId": item["last_job_id"],
            "usedAt": _iso(item["used_at"]) if item["used_at"] else None, "updatedAt": _iso(item["updated_at"]),
        }
        if _semantic(actual) != _semantic(expected):
            errors.append({"type": "dto_mismatch", "collection": "custom_pet_entitlements", "row": index, "field": "entitlement", "blocking": True})
    for index, item in enumerate(plan.objects, start=1):
        obj = session.scalar(select(StorageObject).where(StorageObject.object_path == item["object_path"]))
        if obj is None or (obj.relative_path, obj.byte_size, obj.sha256, obj.legacy_file_id) != (
            item["relative_path"], item["byte_size"], item["sha256"], item["legacy_file_id"],
        ):
            errors.append({"type": "file_index_mismatch", "collection": "storage_objects", "row": index, "field": "objectPath", "blocking": True})
            continue
        path = Path(data_dir) / obj.relative_path
        try:
            contents = path.read_bytes()
            if len(contents) != obj.byte_size or hashlib.sha256(contents).hexdigest() != obj.sha256:
                errors.append({"type": "file_integrity_mismatch", "collection": "storage_objects", "row": index, "field": "relativePath", "blocking": True})
        except OSError:
            errors.append({"type": "missing_file", "collection": "storage_objects", "row": index, "field": "relativePath", "blocking": True})
    return errors


def verify_import_plan(session: Session, plan: LegacyPlan, data_dir: Path | str) -> list[dict[str, Any]]:
    return _verify_plan(session, plan, data_dir)


def migrate_legacy_data(engine: Engine, data_dir: Path) -> dict[str, Any]:
    if _schema_is_migrated(engine):
        raise ValueError("database is already migrated")
    plan, missing = _read_legacy(engine, data_dir=data_dir, check_files=True)
    if missing or plan.blocking:
        raise ValueError("legacy precheck failed; run precheck for field diagnostics")
    with engine.begin() as connection:
        ensure_relational_schema(connection)
        with Session(bind=connection, expire_on_commit=False) as session:
            with session.begin():
                import_legacy_plan(session, plan)
                errors = _verify_plan(session, plan, data_dir)
                if errors:
                    raise ValueError("relational semantic verification failed")
        connection.exec_driver_sql("CREATE SCHEMA IF NOT EXISTS legacy_archive")
        for table_name in LEGACY_TABLES:
            connection.exec_driver_sql(f'ALTER TABLE public."{table_name}" SET SCHEMA legacy_archive')
    return {"ok": True, "counts": dict(plan.counts), "diagnostics": _public_diagnostics(plan)}


def _archived_plan(engine: Engine, data_dir: Path | str) -> LegacyPlan | None:
    inspector = inspect(engine)
    if not inspector.has_table("cloud_documents", schema="legacy_archive") or not inspector.has_table("cloud_storage_objects", schema="legacy_archive"):
        return None
    metadata = MetaData()
    docs_table = Table("cloud_documents", metadata, schema="legacy_archive", autoload_with=engine)
    objects_table = Table("cloud_storage_objects", metadata, schema="legacy_archive", autoload_with=engine)
    with engine.connect() as connection:
        rows = connection.execute(
            select(docs_table.c.collection_name, docs_table.c.document_id, docs_table.c.payload)
            .order_by(docs_table.c.collection_name, docs_table.c.document_id)
        ).mappings().all()
        storage = [dict(row) for row in connection.execute(select(objects_table).order_by(objects_table.c.cloud_path)).mappings()]
    collections: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        collections.setdefault(row["collection_name"], []).append(row["payload"])
    for name in LEGACY_COLLECTIONS:
        collections.setdefault(name, [])
    plan = build_legacy_plan(collections, storage, data_dir, check_files=True)
    return plan


def verify_relational_data(engine: Engine, data_dir: Path) -> dict[str, Any]:
    if _version(engine) != EXPECTED_SCHEMA_VERSION:
        return {"ok": False, "counts": {}, "diagnostics": [{
            "type": "schema_version_mismatch", "collection": "alembic_version", "row": 0,
            "field": "version_num", "blocking": True,
        }]}
    plan = _archived_plan(engine, data_dir)
    if plan is None:
        return {"ok": False, "counts": {}, "diagnostics": [{
            "type": "legacy_archive_missing", "collection": "legacy_archive", "row": 0,
            "field": "cloud_documents", "blocking": True,
        }]}
    with Session(engine) as session:
        errors = list(plan.diagnostics)
        errors.extend(_verify_plan(session, plan, data_dir))
    return {"ok": not any(item["blocking"] for item in errors), "counts": dict(plan.counts), "diagnostics": _public_diagnostics(LegacyPlan(diagnostics=errors))}


def _cli_result(result: dict[str, Any]) -> str:
    return json.dumps(result, ensure_ascii=False, sort_keys=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Inspect and migrate legacy relational storage")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("precheck")
    migrate = commands.add_parser("migrate")
    migrate.add_argument("--writes-stopped", action="store_true")
    migrate.add_argument("--backup-verified", action="store_true")
    commands.add_parser("verify")
    args = parser.parse_args(argv)
    if args.command == "migrate" and not (args.writes_stopped and args.backup_verified):
        print(_cli_result({"ok": False, "error": "migrate requires --writes-stopped and --backup-verified"}), file=sys.stderr)
        return 2
    try:
        settings = get_settings()
        engine = create_engine(settings.database_url, pool_pre_ping=True, hide_parameters=True)
        try:
            if args.command == "precheck":
                plan, _ = _read_legacy(engine, data_dir=settings.data_dir, check_files=True)
                result = _summary(plan)
            elif args.command == "migrate":
                result = migrate_legacy_data(engine, settings.data_dir)
            else:
                result = verify_relational_data(engine, settings.data_dir)
        finally:
            engine.dispose()
        print(_cli_result(result))
        return 0 if result.get("ok") else 2
    except ValueError:
        print(_cli_result({"ok": False, "error": "precheck_or_migration_failed"}), file=sys.stderr)
        return 2
    except Exception as error:
        print(_cli_result({"ok": False, "error": type(error).__name__}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
