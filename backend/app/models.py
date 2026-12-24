from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Identity,
    Index,
    Integer,
    Numeric,
    PrimaryKeyConstraint,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        PrimaryKeyConstraint("id", name="pk_users"),
        UniqueConstraint("openid", name="uq_users_openid"),
        CheckConstraint("snapshot_schema_version >= 1", name="ck_users_snapshot_schema_version"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), nullable=False)
    openid: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    snapshot_schema_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    snapshot_source: Mapped[str | None] = mapped_column(Text)
    has_snapshot: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))


class UserSettings(Base):
    __tablename__ = "user_settings"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", name="pk_user_settings"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_user_settings_user", ondelete="CASCADE"),
        CheckConstraint("version >= 1", name="ck_user_settings_version"),
        CheckConstraint("recommendation_session_count >= 0", name="ck_user_settings_recommendation_count"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    sound_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    music_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    vibration_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    reduced_motion: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    privacy_accepted: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    recommendation_session_count: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PetAccount(Base):
    __tablename__ = "pet_accounts"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", name="pk_pet_accounts"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_pet_accounts_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "active_pet_id"],
            ["pets.user_id", "pets.pet_id"],
            name="fk_pet_accounts_active_pet",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        CheckConstraint("balance >= 0 AND balance <= 1000000000", name="ck_pet_accounts_balance_range"),
        CheckConstraint("reserved_balance >= 0 AND reserved_balance <= 1000000000", name="ck_pet_accounts_reserved_range"),
        CheckConstraint("adopted_count >= 0", name="ck_pet_accounts_adopted_count"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    balance: Mapped[Decimal] = mapped_column(Numeric(), nullable=False, server_default=text("0"))
    reserved_balance: Mapped[Decimal] = mapped_column(Numeric(), nullable=False, server_default=text("0"))
    adopted_count: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    last_check_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    active_pet_id: Mapped[str | None] = mapped_column(Text)


class PointsLedger(Base):
    __tablename__ = "points_ledger"
    __table_args__ = (
        PrimaryKeyConstraint("id", name="pk_points_ledger"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_points_ledger_user", ondelete="CASCADE"),
        Index("ix_points_ledger_user_id", "user_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity())
    user_id: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(Text)
    delta: Mapped[Decimal] = mapped_column(Numeric())
    reserved_delta: Mapped[Decimal] = mapped_column(Numeric())
    balance: Mapped[Decimal] = mapped_column(Numeric())
    reserved_balance: Mapped[Decimal] = mapped_column(Numeric())
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.clock_timestamp())


class TrainingRecord(Base):
    __tablename__ = "training_records"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", "record_id", name="pk_training_records"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_training_records_user", ondelete="CASCADE"),
        CheckConstraint("outcome IN ('completed', 'interrupted')", name="ck_training_records_outcome"),
        CheckConstraint("difficulty IS NULL OR difficulty IN ('normal', 'hard')", name="ck_training_records_difficulty"),
        CheckConstraint(
            "score::text NOT IN ('NaN', 'Infinity', '-Infinity')",
            name="ck_training_records_score_finite",
        ),
        CheckConstraint(
            "awarded_points::text NOT IN ('NaN', 'Infinity', '-Infinity')",
            name="ck_training_records_points_finite",
        ),
        CheckConstraint(
            "duration_seconds IS NULL OR (duration_seconds >= 0 AND "
            "duration_seconds::text NOT IN ('NaN', 'Infinity', '-Infinity'))",
            name="ck_training_records_duration",
        ),
        CheckConstraint("position >= 0", name="ck_training_records_position"),
        Index("ix_training_records_user_played", "user_id", text("played_at DESC")),
        Index("ix_training_records_user_game_played", "user_id", "game_id", text("played_at DESC")),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    record_id: Mapped[str] = mapped_column(Text, nullable=False)
    game_id: Mapped[str] = mapped_column(Text, nullable=False)
    mode: Mapped[str | None] = mapped_column(Text)
    difficulty: Mapped[str | None] = mapped_column(String(32))
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    score: Mapped[Decimal] = mapped_column(Numeric(), nullable=False)
    awarded_points: Mapped[Decimal] = mapped_column(Numeric(), nullable=False)
    duration_seconds: Mapped[Decimal | None] = mapped_column(Numeric())
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class Pet(Base):
    __tablename__ = "pets"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", "pet_id", name="pk_pets"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_pets_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "custom_asset_id"],
            ["custom_pet_assets.user_id", "custom_pet_assets.asset_id"],
            name="fk_pets_custom_asset",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        CheckConstraint("position >= 0", name="ck_pets_position"),
        CheckConstraint(
            "hunger::text NOT IN ('NaN', 'Infinity', '-Infinity') AND "
            "level::text NOT IN ('NaN', 'Infinity', '-Infinity') AND "
            "experience::text NOT IN ('NaN', 'Infinity', '-Infinity')",
            name="ck_pets_numeric_values_finite",
        ),
        CheckConstraint(
            "legacy_values OR (status IN ('alive','hungry','dead') AND hunger BETWEEN 0 AND 100 "
            "AND level >= 1 AND experience >= 0)", name="ck_pets_ranges",
        ),
        Index("ix_pets_user_status", "user_id", "status"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    pet_id: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    skin: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    legacy_values: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    hunger: Mapped[Decimal] = mapped_column(Numeric(), nullable=False)
    level: Mapped[Decimal] = mapped_column(Numeric(), nullable=False)
    experience: Mapped[Decimal] = mapped_column(Numeric(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_updated: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    death_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    asset_kind: Mapped[str | None] = mapped_column(Text)
    asset_skin: Mapped[str | None] = mapped_column(Text)
    template_skin: Mapped[str | None] = mapped_column(Text)
    custom_asset_id: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class StickerRewardClaim(Base):
    __tablename__ = "sticker_reward_claims"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", "post_url", name="pk_sticker_reward_claims"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_sticker_reward_claims_user", ondelete="CASCADE"),
        CheckConstraint("position >= 0", name="ck_sticker_reward_claims_position"),
        Index("ix_sticker_reward_claims_user_day", "user_id", "day_key"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    post_url: Mapped[str] = mapped_column(Text, nullable=False)
    day_key: Mapped[str] = mapped_column(Text, nullable=False)
    rewarded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class StorageObject(Base):
    __tablename__ = "storage_objects"
    __table_args__ = (
        PrimaryKeyConstraint("id", name="pk_storage_objects"),
        UniqueConstraint("object_path", name="uq_storage_objects_object_path"),
        UniqueConstraint("legacy_file_id", name="uq_storage_objects_legacy_file_id"),
        CheckConstraint("byte_size >= 0", name="ck_storage_objects_byte_size"),
        CheckConstraint("length(sha256) = 64", name="ck_storage_objects_sha256_length"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), nullable=False)
    object_path: Mapped[str] = mapped_column(Text, nullable=False)
    legacy_file_id: Mapped[str | None] = mapped_column(Text)
    relative_path: Mapped[str] = mapped_column(Text, nullable=False)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)


class CustomPetJob(Base):
    __tablename__ = "custom_pet_jobs"
    __table_args__ = (
        PrimaryKeyConstraint("job_id", name="pk_custom_pet_jobs"),
        UniqueConstraint("user_id", "job_id", name="uq_custom_pet_jobs_user_job"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_jobs_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "current_image_version_id"],
            ["custom_pet_image_versions.user_id", "custom_pet_image_versions.id"],
            name="fk_custom_pet_jobs_current_version",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["user_id", "previous_image_version_id"],
            ["custom_pet_image_versions.user_id", "custom_pet_image_versions.id"],
            name="fk_custom_pet_jobs_previous_version",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["user_id", "resolved_pet_id"],
            ["pets.user_id", "pets.pet_id"],
            name="fk_custom_pet_jobs_resolved_pet",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        CheckConstraint(
            "status IN ('upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
            "'generating_variants', 'validating', 'preview_ready', 'rerolling', "
            "'failed', 'cancelled', 'adopted', 'deleting', 'deleted')",
            name="ck_custom_pet_jobs_status",
        ),
        CheckConstraint("candidate_version >= 1", name="ck_custom_pet_jobs_candidate_version"),
        CheckConstraint(
            "previous_candidate_version IS NULL OR previous_candidate_version >= 1",
            name="ck_custom_pet_jobs_previous_candidate_version",
        ),
        CheckConstraint(
            "resolved_pet_id IS NULL OR (pet_id IS NOT NULL AND resolved_pet_id = pet_id)",
            name="ck_custom_pet_jobs_resolved_pet_matches_original",
        ),
        CheckConstraint(
            "reserved_points >= 0 AND reserved_points::text NOT IN ('NaN', 'Infinity', '-Infinity')",
            name="ck_custom_pet_jobs_reserved_points",
        ),
        CheckConstraint(
            "settlement_status IN ('unreserved', 'reserved', 'spent', 'released')",
            name="ck_custom_pet_jobs_settlement_status",
        ),
        CheckConstraint(
            "settlement_status <> 'reserved' OR status IN ('cancelled', 'adopted', 'deleting', 'deleted') "
            "OR reserved_points > 0",
            name="ck_custom_pet_jobs_unpaid_reservation_positive",
        ),
        CheckConstraint("traits IS NULL OR jsonb_typeof(traits) = 'object'", name="ck_custom_pet_jobs_traits_object"),
        CheckConstraint(
            "jsonb_typeof(attempts_by_step) = 'object' AND NOT jsonb_path_exists("
            "attempts_by_step, '$.* ? (@.type() != \"number\" || @ < 0 || @ != @.floor())')",
            name="ck_custom_pet_jobs_attempts_by_step",
        ),
        Index(
            "ix_custom_pet_jobs_claim",
            "status",
            "retry_after",
            "worker_lock_until",
            "created_at",
        ),
        Index("ix_custom_pet_jobs_user_updated", "user_id", text("updated_at DESC"), text("job_id DESC")),
        Index(
            "uq_custom_pet_jobs_one_active_backend_per_user",
            "user_id",
            unique=True,
            postgresql_where=text(
                "backend_managed IS TRUE AND status IN "
                "('upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
                "'generating_variants', 'validating', 'rerolling')"
            ),
        ),
    )

    job_id: Mapped[str] = mapped_column(Text, nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False)
    step: Mapped[str | None] = mapped_column(Text)
    backend_managed: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    source_file_id: Mapped[str | None] = mapped_column(Text)
    object_path: Mapped[str | None] = mapped_column(Text)
    candidate_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    previous_candidate_version: Mapped[int | None] = mapped_column(Integer)
    current_image_version_id: Mapped[int | None] = mapped_column(BigInteger)
    previous_image_version_id: Mapped[int | None] = mapped_column(BigInteger)
    mapped_skin: Mapped[str | None] = mapped_column(Text)
    species_label: Mapped[str | None] = mapped_column(Text)
    reserved_points: Mapped[Decimal] = mapped_column(Numeric(), nullable=False, server_default=text("0"))
    settlement_status: Mapped[str] = mapped_column(String(32), nullable=False, server_default=text("'unreserved'"))
    reroll_used: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    pet_id: Mapped[str | None] = mapped_column(Text)
    resolved_pet_id: Mapped[str | None] = mapped_column(Text)
    upload_intent_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    worker_lock_token: Mapped[str | None] = mapped_column(Text)
    worker_lock_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retry_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_category: Mapped[str | None] = mapped_column(Text)
    error_code: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    deleted_root: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    traits: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    attempts_by_step: Mapped[dict] = mapped_column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))


class CustomPetEntitlement(Base):
    __tablename__ = "custom_pet_entitlements"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", name="pk_custom_pet_entitlements"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_entitlements_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "active_job_id"],
            ["custom_pet_jobs.user_id", "custom_pet_jobs.job_id"],
            name="fk_custom_pet_entitlements_active_job",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["user_id", "last_job_id"],
            ["custom_pet_jobs.user_id", "custom_pet_jobs.job_id"],
            name="fk_custom_pet_entitlements_last_job",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        CheckConstraint("generation_count >= 0", name="ck_custom_pet_entitlements_generation_count"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    generation_count: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    generation_used: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    active_job_id: Mapped[str | None] = mapped_column(Text)
    last_job_id: Mapped[str | None] = mapped_column(Text)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class CustomPetAsset(Base):
    __tablename__ = "custom_pet_assets"
    __table_args__ = (
        PrimaryKeyConstraint("asset_id", name="pk_custom_pet_assets"),
        UniqueConstraint("user_id", "asset_id", name="uq_custom_pet_assets_user_asset"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_assets_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "image_version_id"],
            ["custom_pet_image_versions.user_id", "custom_pet_image_versions.id"],
            name="fk_custom_pet_assets_image_version",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
    )

    asset_id: Mapped[str] = mapped_column(Text, nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    image_version_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    template_skin: Mapped[str | None] = mapped_column(Text)
    species_label: Mapped[str | None] = mapped_column(Text)
    source_file_id: Mapped[str | None] = mapped_column(Text)
    ai_generated: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class CustomPetImageVersion(Base):
    __tablename__ = "custom_pet_image_versions"
    __table_args__ = (
        PrimaryKeyConstraint("id", name="pk_custom_pet_image_versions"),
        UniqueConstraint("user_id", "id", name="uq_custom_pet_image_versions_user_id"),
        UniqueConstraint("job_id", "version", name="uq_custom_pet_image_versions_job_version"),
        ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_image_versions_user", ondelete="CASCADE"),
        ForeignKeyConstraint(
            ["user_id", "job_id"],
            ["custom_pet_jobs.user_id", "custom_pet_jobs.job_id"],
            name="fk_custom_pet_image_versions_job",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        ),
        ForeignKeyConstraint(["idle_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_idle_storage"),
        ForeignKeyConstraint(["feed_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_feed_storage"),
        ForeignKeyConstraint(["cuddle_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_cuddle_storage"),
        ForeignKeyConstraint(["hungry_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_hungry_storage"),
        CheckConstraint("version >= 1", name="ck_custom_pet_image_versions_version"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    job_id: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    idle_file_ref: Mapped[str | None] = mapped_column(Text)
    idle_storage_object_id: Mapped[int | None] = mapped_column(BigInteger)
    feed_file_ref: Mapped[str | None] = mapped_column(Text)
    feed_storage_object_id: Mapped[int | None] = mapped_column(BigInteger)
    cuddle_file_ref: Mapped[str | None] = mapped_column(Text)
    cuddle_storage_object_id: Mapped[int | None] = mapped_column(BigInteger)
    hungry_file_ref: Mapped[str | None] = mapped_column(Text)
    hungry_storage_object_id: Mapped[int | None] = mapped_column(BigInteger)


class PlayObservation(Base):
    __tablename__ = "play_observations"
    __table_args__ = (
        PrimaryKeyConstraint("user_id", "run_id", name="pk_play_observations"),
        ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_play_user"),
        CheckConstraint("state IN ('active','completed','failed','exited')", name="ck_play_state"),
        CheckConstraint("(state = 'active') = (ended_ms IS NULL) AND ended_ms >= started_ms",
                        name="ck_play_times"),
        Index("ix_play_history", "user_id", "game_id", "started_ms"),
    )
    user_id: Mapped[int] = mapped_column(BigInteger)
    run_id: Mapped[str] = mapped_column(String(96))
    game_id: Mapped[str] = mapped_column(String(32))
    started_ms: Mapped[int] = mapped_column(BigInteger)
    ended_ms: Mapped[int | None] = mapped_column(BigInteger)
    state: Mapped[str] = mapped_column(String(12))
