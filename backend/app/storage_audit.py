"""Offline audit. Only stale, unmapped files under deleted jobs can be quarantined."""
import argparse
import json
from pathlib import Path
import tempfile
import time

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.db import Database
from app.models import CustomPetJob, StorageObject, User
from app.settings import get_settings
from app.storage_paths import encoded_object_relative_path
from app.storage_references import storage_references


def audit_storage(session: Session, data_dir: Path, *, quarantine: bool = False) -> dict[str, list[str]]:
    root = Path(data_dir).resolve(strict=True)
    objects = root / "storage/objects"
    if not objects.is_dir() or objects.resolve() != objects:
        raise ValueError("invalid storage root")
    if quarantine:
        session.execute(text("LOCK TABLE custom_pet_jobs, custom_pet_assets, custom_pet_image_versions, "
                             "storage_objects IN SHARE MODE NOWAIT"))
    refs, ids = storage_references(session)
    protected = set()
    for ref in refs:
        if not ref.startswith("cloud://"):
            protected.add(encoded_object_relative_path(ref))
    deleted = {
        encoded_object_relative_path(f"users/{owner}/custom-pets/{job}")
        for owner, job in session.execute(
            select(User.openid, CustomPetJob.job_id).join(CustomPetJob, CustomPetJob.user_id == User.id)
            .where(CustomPetJob.status == "deleted")
        ) if "/" not in owner and "/" not in job
    }
    report = {key: [] for key in ("missing", "unreferenced", "unmapped", "eligible", "quarantined", "unsafe")}
    mapped = set()
    for item in session.scalars(select(StorageObject)):
        relative = item.relative_path
        mapped.add(relative)
        expected = encoded_object_relative_path(item.object_path)
        mapped.add(expected)
        path = root / relative
        if relative != expected or path.resolve() != path:
            report["unsafe"].append(relative)
        elif not path.is_file():
            report["missing"].append(relative)
        elif (item.object_path.startswith("users/") and item.id not in ids
              and item.object_path not in refs and item.legacy_file_id not in refs):
            report["unreferenced"].append(relative)

    cutoff = time.time() - 7 * 86400
    destination = None
    for path in objects.rglob("*"):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink() or path.resolve() != path:
            report["unsafe"].append(relative)
            continue
        if not path.is_file() or relative in mapped:
            continue
        report["unmapped"].append(relative)
        parts = relative.split("/")
        if (relative in protected or len(parts) < 8 or "/".join(parts[:6]) not in deleted
                or parts[6] not in ("source", "candidates") or path.stat().st_mtime >= cutoff):
            continue
        report["eligible"].append(relative)
        if quarantine:
            if destination is None:
                destination = Path(tempfile.mkdtemp(prefix="quarantine-", dir=root))
            target = destination / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            path.rename(target)
            report["quarantined"].append(target.relative_to(root).as_posix())
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quarantine", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    database = Database(settings.database_url)
    try:
        database.create_schema()
        with database.session_factory() as session, session.begin():
            print(json.dumps(audit_storage(session, settings.data_dir, quarantine=args.quarantine), indent=2))
    finally:
        database.dispose()


if __name__ == "__main__":
    main()
