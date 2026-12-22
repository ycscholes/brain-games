import os
from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import CustomPetJob, StorageObject
from app.storage_audit import audit_storage
from app.user_repository import ensure_user


def test_upgrade_preserves_old_pet_and_balances(engine):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    with engine.begin() as db:
        config.attributes["connection"] = db
        command.downgrade(config, "0003_latest_task_index")
        db.execute(text("INSERT INTO users(openid) VALUES ('legacy')"))
        db.execute(text("INSERT INTO pet_accounts(user_id,balance,reserved_balance) SELECT id,2.75,6 FROM users"))
        db.execute(text("""
            INSERT INTO pets(user_id,pet_id,name,skin,status,hunger,level,experience,created_at,last_updated)
            SELECT id,'p','name','skin','historic',105,0,-2,now(),now() FROM users
        """))
    with engine.begin() as db:
        config.attributes["connection"] = db
        command.upgrade(config, "head")
        assert db.execute(text("SELECT legacy_values,status,hunger,level,experience FROM pets")).one() == (
            True, "historic", 105, 0, -2
        )
        with pytest.raises(IntegrityError), db.begin_nested():
            db.execute(text("UPDATE pets SET legacy_values=false"))
        db.execute(text("UPDATE pet_accounts SET balance=balance"))
        db.execute(text("UPDATE pet_accounts SET balance=1.75,reserved_balance=7"))
        db.execute(text("UPDATE pet_accounts SET balance=2.75,reserved_balance=6"))
        db.execute(text("UPDATE pet_accounts SET reserved_balance=0"))
        save = db.begin_nested()
        db.execute(text("UPDATE pet_accounts SET balance=99"))
        save.rollback()
        assert db.execute(text("SELECT kind,delta,reserved_delta FROM points_ledger ORDER BY id")).all() == [
            ("opening", 2.75, 6), ("reserve", -1, 1), ("release", 1, -1), ("settle", 0, -6)
        ]


def test_only_stale_unmapped_deleted_files_are_quarantined(engine, tmp_path):
    prefix = "users/alice/custom-pets/old/source/"
    folder = tmp_path / "storage/objects" / prefix
    folder.mkdir(parents=True)
    for name in ("orphan", "shared", "mapped", "recent"):
        path = folder / name
        path.write_bytes(b"file")
        if name != "recent":
            os.utime(path, (1, 1))
    (folder / "link").symlink_to(folder / "orphan")
    with Session(engine) as session, session.begin():
        user = ensure_user(session, "alice")
        session.add_all([
            CustomPetJob(user_id=user.id, job_id="old", status="deleted"),
            CustomPetJob(user_id=user.id, job_id="current", status="uploaded",
                         source_file_id="cloud://bucket/" + prefix + "shared"),
            StorageObject(object_path=prefix + "mapped", relative_path="storage/objects/" + prefix + "mapped",
                          byte_size=4, sha256="a" * 64),
        ])
        session.flush()
        assert audit_storage(session, tmp_path)["eligible"] == ["storage/objects/" + prefix + "orphan"]
        assert (folder / "orphan").exists()
        report = audit_storage(session, tmp_path, quarantine=True)
        assert len(report["quarantined"]) == 1
        assert (tmp_path / report["quarantined"][0]).read_bytes() == b"file"
        assert not (folder / "orphan").exists()
        assert all((folder / name).exists() for name in ("shared", "mapped", "recent"))
        assert audit_storage(session, tmp_path, quarantine=True)["quarantined"] == []
