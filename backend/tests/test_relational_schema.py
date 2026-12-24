from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import inspect, select, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import models


RELATIONAL_TABLES = {
    "users",
    "user_settings",
    "pet_accounts",
    "points_ledger",
    "training_records",
    "play_observations",
    "pets",
    "sticker_reward_claims",
    "storage_objects",
    "custom_pet_jobs",
    "custom_pet_entitlements",
    "custom_pet_assets",
    "custom_pet_image_versions",
}


class _PrivateTestDatabase:
    def __init__(self, engine) -> None:
        self.engine = engine

    def __repr__(self) -> str:
        return "<private loopback PostgreSQL test database>"


@pytest.fixture
def relational_engine(engine, database_url):
    """Apply only the checked-in relational migration to a cleared test database."""
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_ini = backend_dir / "alembic.ini"
    if not alembic_ini.is_file():
        yield _PrivateTestDatabase(engine)
        return

    from alembic import command
    from alembic.config import Config

    from app.db import Base

    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE IF EXISTS alembic_version"))

    config = Config(str(alembic_ini))
    command.upgrade(config, "head")
    try:
        yield _PrivateTestDatabase(engine)
    finally:
        command.downgrade(config, "base")
        with engine.begin() as connection:
            connection.execute(text("DROP TABLE IF EXISTS alembic_version"))


def _assert_relational_tables(database: _PrivateTestDatabase) -> None:
    present = set(inspect(database.engine).get_table_names())
    business_tables = present - {"cloud_documents", "cloud_storage_objects", "alembic_version"}
    assert business_tables == RELATIONAL_TABLES, (
        "relational business table mismatch: "
        f"missing={sorted(RELATIONAL_TABLES - business_tables)}, "
        f"unexpected={sorted(business_tables - RELATIONAL_TABLES)}"
    )


def test_eleven_relational_business_tables(relational_engine) -> None:
    _assert_relational_tables(relational_engine)

    business_tables = {
        name: models.Base.metadata.tables[name]
        for name in RELATIONAL_TABLES
    }
    assert set(business_tables) == RELATIONAL_TABLES
    for table in business_tables.values():
        assert not {"payload", "collection_name"} & set(table.columns.keys())
        actual_columns = {
            column["name"] for column in inspect(relational_engine.engine).get_columns(table.name)
        }
        assert actual_columns == set(table.columns.keys())

    jsonb_columns = {
        (table.name, column.name)
        for table in business_tables.values()
        for column in table.columns
        if column.type.__class__.__name__ == "JSONB"
    }
    assert jsonb_columns == {
        ("custom_pet_jobs", "traits"),
        ("custom_pet_jobs", "attempts_by_step"),
    }

    inspector = inspect(relational_engine.engine)
    for table in business_tables.values():
        database_columns = {
            column["name"]: column for column in inspector.get_columns(table.name)
        }
        for column in table.columns:
            database_type = database_columns[column.name]["type"]
            assert column.type.compile(dialect=postgresql.dialect()) == database_type.compile(
                dialect=postgresql.dialect()
            )

        expected_constraints = {constraint.name for constraint in table.constraints}
        actual_constraints = {
            inspector.get_pk_constraint(table.name).get("name"),
            *(item["name"] for item in inspector.get_unique_constraints(table.name)),
            *(item["name"] for item in inspector.get_check_constraints(table.name)),
            *(item["name"] for item in inspector.get_foreign_keys(table.name)),
        }
        assert actual_constraints == expected_constraints

        expected_indexes = {index.name for index in table.indexes} | {
            constraint.name
            for constraint in table.constraints
            if constraint.__class__.__name__ == "UniqueConstraint"
        }
        actual_indexes = {index["name"] for index in inspector.get_indexes(table.name)}
        assert actual_indexes == expected_indexes

    database_jsonb_columns = {
        (table_name, column["name"])
        for table_name in RELATIONAL_TABLES
        for column in inspector.get_columns(table_name)
        if column["type"].__class__.__name__.lower() == "jsonb"
    }
    assert database_jsonb_columns == jsonb_columns

    deferred_foreign_keys = {
        "fk_pet_accounts_active_pet",
        "fk_pets_custom_asset",
        "fk_custom_pet_jobs_current_version",
        "fk_custom_pet_jobs_previous_version",
        "fk_custom_pet_jobs_resolved_pet",
        "fk_custom_pet_entitlements_active_job",
        "fk_custom_pet_entitlements_last_job",
        "fk_custom_pet_image_versions_job",
        "fk_custom_pet_assets_image_version",
    }
    for table_name in RELATIONAL_TABLES:
        for foreign_key in inspector.get_foreign_keys(table_name):
            if foreign_key["name"] in deferred_foreign_keys:
                assert foreign_key["options"].get("deferrable") is True
                assert foreign_key["options"].get("initially") == "DEFERRED"


def test_pet_asset_skin_is_stored_separately() -> None:
    from app.models import Pet

    assert "asset_skin" in Pet.__table__.columns


def test_dangling_job_pet_reference_is_preserved_without_resolving(relational_engine) -> None:
    from app.models import CustomPetJob, User

    with Session(relational_engine.engine) as session, session.begin():
        user = User(openid="dangling-pet-owner")
        session.add(user)
        session.flush()
        job = CustomPetJob(
            job_id="job-with-deleted-pet",
            user_id=user.id,
            status="failed",
            pet_id="historical-pet-no-longer-in-snapshot",
            resolved_pet_id=None,
        )
        session.add(job)
        session.flush()
        user_id = user.id

    with Session(relational_engine.engine) as session:
        job = session.get(CustomPetJob, "job-with-deleted-pet")
        assert job is not None
        assert job.user_id == user_id
        assert job.pet_id == "historical-pet-no-longer-in-snapshot"
        assert job.resolved_pet_id is None


def test_resolved_job_pet_must_match_original_and_belong_to_owner(relational_engine) -> None:
    from app.models import CustomPetJob, Pet, User

    now = datetime.now(UTC)
    with Session(relational_engine.engine) as session, session.begin():
        owner = User(openid="resolved-pet-owner")
        other_owner = User(openid="resolved-pet-other-owner")
        session.add_all([owner, other_owner])
        session.flush()
        session.add_all([
            Pet(
                user_id=owner.id,
                pet_id="owned-pet",
                name="Owned",
                skin="rabbit",
                status="alive",
                hunger=Decimal("80"),
                level=Decimal("1"),
                experience=Decimal("0"),
                created_at=now,
                last_updated=now,
            ),
            Pet(
                user_id=other_owner.id,
                pet_id="foreign-pet",
                name="Foreign",
                skin="rabbit",
                status="alive",
                hunger=Decimal("80"),
                level=Decimal("1"),
                experience=Decimal("0"),
                created_at=now,
                last_updated=now,
            ),
        ])
        owner_id = owner.id

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                CustomPetJob(
                    job_id="job-with-foreign-resolved-pet",
                    user_id=owner_id,
                    status="failed",
                    pet_id="foreign-pet",
                    resolved_pet_id="foreign-pet",
                )
            )

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                CustomPetJob(
                    job_id="job-with-mismatched-resolved-pet",
                    user_id=owner_id,
                    status="failed",
                    pet_id="historical-original-id",
                    resolved_pet_id="owned-pet",
                )
            )

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                CustomPetJob(
                    job_id="job-resolved-without-original-pet-id",
                    user_id=owner_id,
                    status="failed",
                    pet_id=None,
                    resolved_pet_id="owned-pet",
                )
            )


def test_job_traits_distinguish_sql_null_from_nonobject_json(relational_engine) -> None:
    from app.models import CustomPetJob, User

    with Session(relational_engine.engine) as session, session.begin():
        user = User(openid="traits-owner")
        session.add(user)
        session.flush()
        user_id = user.id
        session.add_all([
            CustomPetJob(job_id="traits-sql-null", user_id=user_id, status="failed", traits=None),
            CustomPetJob(job_id="traits-object", user_id=user_id, status="failed", traits={"mood": "calm"}),
        ])

    with Session(relational_engine.engine) as session:
        assert session.scalar(
            text("SELECT traits IS NULL FROM custom_pet_jobs WHERE job_id = :job_id"),
            {"job_id": "traits-sql-null"},
        ) is True
        assert session.scalar(
            select(CustomPetJob.traits).where(CustomPetJob.job_id == "traits-sql-null")
        ) is None
        assert session.scalar(
            select(CustomPetJob.traits).where(CustomPetJob.job_id == "traits-object")
        ) == {"mood": "calm"}

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                CustomPetJob(
                    job_id="traits-array-rejected",
                    user_id=user_id,
                    status="failed",
                    traits=["not", "an", "object"],
                )
            )
            session.flush()


def test_snapshot_strings_beyond_prior_varchar_limits_persist(relational_engine) -> None:
    from app.files import FileDeleteBody
    from app.models import CustomPetImageVersion, CustomPetJob, Pet, PetAccount, TrainingRecord, User
    from app.snapshots import validate_snapshot

    record_id = "r" * 513
    game_id = "g" * 256
    pet_id = "p" * 513
    pet_name = "n" * 256
    pet_skin = "s" * 256
    pet_status = "t" * 33
    job_id = "j" * 513
    file_id = "f" * 1600
    now = datetime.now(UTC)
    snapshot = {
        "schemaVersion": 1,
        "createdAt": now.isoformat(),
        "updatedAt": now.isoformat(),
        "trainingRecords": [{
            "id": record_id,
            "gameId": game_id,
            "playedAt": now.isoformat(),
            "outcome": "completed",
            "score": 1,
            "awardedPoints": 0,
        }],
        "petData": {
            "pets": [{
                "id": pet_id,
                "name": pet_name,
                "skin": pet_skin,
                "status": pet_status,
                "hunger": 80,
                "level": 1,
                "experience": 0,
                "createdAt": now.isoformat(),
                "lastUpdated": now.isoformat(),
            }],
            "activePetId": pet_id,
            "balance": 0,
            "reservedBalance": 0,
        },
        "appSettings": {},
    }
    assert validate_snapshot(snapshot)["trainingRecords"][0]["id"] == record_id
    assert FileDeleteBody(fileId=file_id).file_id == file_id

    with Session(relational_engine.engine) as session, session.begin():
        user = User(openid="long-string-owner")
        session.add(user)
        session.flush()
        session.add_all([
            TrainingRecord(
                user_id=user.id,
                record_id=record_id,
                game_id=game_id,
                outcome="completed",
                score=Decimal("1"),
                awarded_points=Decimal("0"),
                played_at=now,
            ),
            Pet(
                user_id=user.id,
                pet_id=pet_id,
                name=pet_name,
                skin=pet_skin,
                status=pet_status,
                legacy_values=True,  # Preserve arbitrary historical status strings.
                hunger=Decimal("80"),
                level=Decimal("1"),
                experience=Decimal("0"),
                created_at=now,
                last_updated=now,
            ),
            PetAccount(user_id=user.id, active_pet_id=pet_id),
            CustomPetJob(
                job_id=job_id,
                user_id=user.id,
                status="failed",
                source_file_id=file_id,
                object_path="o" * 1100,
                pet_id=pet_id,
                resolved_pet_id=pet_id,
            ),
        ])
        session.flush()
        session.add(
            CustomPetImageVersion(
                user_id=user.id,
                job_id=job_id,
                version=1,
                idle_file_ref=file_id,
            )
        )
        user_id = user.id

    with Session(relational_engine.engine) as session:
        record = session.get(TrainingRecord, (user_id, record_id))
        pet = session.get(Pet, (user_id, pet_id))
        job = session.get(CustomPetJob, job_id)
        assert record is not None and record.game_id == game_id
        assert pet is not None and (pet.name, pet.skin, pet.status) == (pet_name, pet_skin, pet_status)
        assert job is not None and job.source_file_id == file_id and job.resolved_pet_id == pet_id


def test_owner_constraints_and_numeric_roundtrip(relational_engine) -> None:
    _assert_relational_tables(relational_engine)

    from app.models import (
        CustomPetAsset,
        CustomPetImageVersion,
        CustomPetJob,
        Pet,
        PetAccount,
        TrainingRecord,
        User,
    )

    now = datetime.now(UTC)
    with Session(relational_engine.engine) as session, session.begin():
        first_user = User(openid="owner-a")
        second_user = User(openid="owner-b")
        reserved_user = User(openid="owner-c")
        session.add_all([first_user, second_user, reserved_user])
        session.flush()

        for user in (first_user, second_user):
            session.add(
                TrainingRecord(
                    user_id=user.id,
                    record_id="same-record-id",
                    game_id="netwalk",
                    mode="classic",
                    difficulty="normal",
                    outcome="completed",
                    score=Decimal("1.25"),
                    awarded_points=Decimal("0.75"),
                    duration_seconds=Decimal("4.5"),
                    played_at=now,
                    position=0,
                )
            )
            session.add(
                Pet(
                    user_id=user.id,
                    pet_id="same-pet-id",
                    name="Mochi",
                    skin="rabbit",
                    status="alive",
                    hunger=Decimal("80.25"),
                    level=Decimal("1"),
                    experience=Decimal("2.5"),
                    created_at=now,
                    last_updated=now,
                    position=0,
                )
            )
        first_account = PetAccount(
            user_id=first_user.id,
            balance=Decimal("301.125"),
            reserved_balance=Decimal("10.25"),
            adopted_count=0,
        )
        reservation_account = PetAccount(
            user_id=reserved_user.id,
            balance=Decimal("0"),
            reserved_balance=Decimal("300"),
            adopted_count=0,
        )
        session.add_all([first_account, reservation_account])
        partial_version = CustomPetImageVersion(
            user_id=second_user.id,
            job_id=None,
            version=1,
            idle_file_ref="legacy-idle-file",
        )
        session.add(partial_version)
        session.flush()

        assert first_account.balance == Decimal("301.125")
        assert first_account.reserved_balance == Decimal("10.25")
        assert reservation_account.balance == Decimal("0")
        assert reservation_account.reserved_balance == Decimal("300")
        assert session.scalar(
            select(TrainingRecord.score).where(
                TrainingRecord.user_id == first_user.id,
                TrainingRecord.record_id == "same-record-id",
            )
        ) == Decimal("1.25")
        assert partial_version.feed_file_ref is None

        second_asset = CustomPetAsset(
            asset_id="asset-owned-by-b",
            user_id=second_user.id,
            image_version_id=partial_version.id,
            template_skin="rabbit",
            species_label=None,
            source_file_id=None,
            ai_generated=True,
            created_at=now,
            updated_at=now,
        )
        session.add(second_asset)
        session.flush()

        first_user_id = first_user.id
        second_user_id = second_user.id
        partial_version_id = partial_version.id

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                CustomPetAsset(
                    asset_id="cross-owner-image-version",
                    user_id=first_user_id,
                    image_version_id=partial_version_id,
                    template_skin="rabbit",
                    species_label=None,
                    source_file_id=None,
                    ai_generated=True,
                    created_at=now,
                    updated_at=now,
                )
            )
            session.flush()
    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                Pet(
                    user_id=first_user_id,
                    pet_id="cross-owner-asset",
                    name="Mochi",
                    skin="rabbit",
                    status="alive",
                    hunger=Decimal("80"),
                    level=Decimal("1"),
                    experience=Decimal("0"),
                    created_at=now,
                    last_updated=now,
                    asset_kind="custom",
                    custom_asset_id="asset-owned-by-b",
                    position=1,
                )
            )
            session.flush()

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                PetAccount(
                    user_id=second_user_id,
                    balance=Decimal("-0.01"),
                    reserved_balance=Decimal("0"),
                    adopted_count=0,
                )
            )
            session.flush()

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                TrainingRecord(
                    user_id=first_user_id,
                    record_id="non-finite-score",
                    game_id="netwalk",
                    outcome="completed",
                    score=Decimal("NaN"),
                    awarded_points=Decimal("0"),
                    played_at=now,
                    position=1,
                )
            )
            session.flush()

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                PetAccount(
                    user_id=second_user_id,
                    balance=Decimal("300"),
                    reserved_balance=Decimal("-0.01"),
                    adopted_count=0,
                )
            )
            session.flush()

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            session.add(
                TrainingRecord(
                    user_id=first_user_id,
                    record_id="negative-retry-count",
                    game_id="netwalk",
                    outcome="completed",
                    score=Decimal("1"),
                    awarded_points=Decimal("0"),
                    played_at=now,
                    position=1,
                )
            )
            session.add(
                CustomPetJob(
                    job_id="negative-retry-count",
                    user_id=first_user_id,
                    status="failed",
                    attempts_by_step={"generating_idle": -1},
                )
            )
            session.flush()


@pytest.mark.parametrize("reserved_points", [Decimal("NaN"), Decimal("Infinity")])
def test_custom_pet_reserved_points_reject_non_finite_values_in_postgresql(relational_engine, reserved_points: Decimal) -> None:
    now = datetime.now(UTC)
    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            job_id = f"non-finite-points-{str(reserved_points).lower()}"
            user = models.User(openid=job_id)
            session.add(user)
            session.flush()
            session.add(models.CustomPetJob(
                job_id=job_id,
                user_id=user.id,
                status="failed",
                step="failed",
                backend_managed=False,
                candidate_version=1,
                reserved_points=reserved_points,
                settlement_status="unreserved",
                reroll_used=False,
                attempts_by_step={},
                created_at=now,
                updated_at=now,
            ))
            session.flush()


def test_actionable_reserved_jobs_require_positive_amount_but_terminal_markers_are_preserved(relational_engine) -> None:
    now = datetime.now(UTC)
    with Session(relational_engine.engine) as session, session.begin():
        user = models.User(openid="reservation-amount-owner")
        session.add(user)
        session.flush()
        user_id = user.id
        session.add(models.CustomPetJob(
            job_id="terminal-zero-reservation",
            user_id=user_id,
            status="cancelled",
            step="cancelled",
            backend_managed=False,
            candidate_version=1,
            reserved_points=Decimal("0"),
            settlement_status="reserved",
            reroll_used=False,
            attempts_by_step={},
            created_at=now,
            updated_at=now,
        ))
        session.flush()

    with pytest.raises(IntegrityError):
        with Session(relational_engine.engine) as session, session.begin():
            user = session.scalar(select(models.User).where(models.User.openid == "reservation-amount-owner"))
            session.add(models.CustomPetJob(
                job_id="actionable-zero-reservation",
                user_id=user.id,
                status="failed",
                step="failed",
                backend_managed=False,
                candidate_version=1,
                reserved_points=Decimal("0"),
                settlement_status="reserved",
                reroll_used=False,
                attempts_by_step={},
                created_at=now,
                updated_at=now,
            ))
            session.flush()


def test_upgrade_from_applied_0001_allows_work_while_deletion_is_queued(engine) -> None:
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text
    from sqlalchemy.exc import IntegrityError
    from app.db import Base

    backend_dir = Path(__file__).resolve().parents[1]
    config = Config(str(backend_dir / "alembic.ini"))
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version CASCADE")
        config.attributes["connection"] = connection
        command.upgrade(config, "0001_relational_storage")

    now = datetime.now(UTC)
    with Session(engine) as session, session.begin():
        user = models.User(openid="migration-owner")
        session.add(user)
        session.flush()
        session.add(models.CustomPetJob(
            job_id="deleting-job",
            user_id=user.id,
            status="deleting",
            step="deleting",
            backend_managed=True,
            candidate_version=1,
            reserved_points=Decimal("0"),
            settlement_status="unreserved",
            reroll_used=False,
            attempts_by_step={},
            created_at=now,
            updated_at=now,
        ))

    with pytest.raises(IntegrityError):
        with Session(engine) as session, session.begin():
            user = session.scalar(select(models.User).where(models.User.openid == "migration-owner"))
            session.add(models.CustomPetJob(
                job_id="active-job-before-upgrade",
                user_id=user.id,
                status="upload_intent",
                step="upload_intent",
                backend_managed=True,
                candidate_version=1,
                reserved_points=Decimal("0"),
                settlement_status="unreserved",
                reroll_used=False,
                attempts_by_step={},
                created_at=now,
                updated_at=now,
            ))

    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
    with Session(engine) as session, session.begin():
        user = session.scalar(select(models.User).where(models.User.openid == "migration-owner"))
        session.add(models.CustomPetJob(
            job_id="active-job-after-upgrade",
            user_id=user.id,
            status="upload_intent",
            step="upload_intent",
            backend_managed=True,
            candidate_version=1,
            reserved_points=Decimal("0"),
            settlement_status="unreserved",
            reroll_used=False,
            attempts_by_step={},
            created_at=now,
            updated_at=now,
        ))
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == "0005_play_observations"
