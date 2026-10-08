"""Create the first typed relational storage schema."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0001_relational_storage"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("openid", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("snapshot_schema_version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("snapshot_source", sa.String(length=64), nullable=True),
        sa.Column("has_snapshot", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_users"),
        sa.UniqueConstraint("openid", name="uq_users_openid"),
        sa.CheckConstraint("snapshot_schema_version >= 1", name="ck_users_snapshot_schema_version"),
    )
    op.create_table(
        "user_settings",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("sound_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("music_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("vibration_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("reduced_motion", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("onboarding_completed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("privacy_accepted", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("recommendation_session_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name="pk_user_settings"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_user_settings_user", ondelete="CASCADE"),
        sa.CheckConstraint("version >= 1", name="ck_user_settings_version"),
        sa.CheckConstraint("recommendation_session_count >= 0", name="ck_user_settings_recommendation_count"),
    )
    op.create_table(
        "pet_accounts",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("balance", sa.Numeric(), server_default=sa.text("0"), nullable=False),
        sa.Column("reserved_balance", sa.Numeric(), server_default=sa.text("0"), nullable=False),
        sa.Column("adopted_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("last_check_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("active_pet_id", sa.String(length=512), nullable=True),
        sa.PrimaryKeyConstraint("user_id", name="pk_pet_accounts"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_pet_accounts_user", ondelete="CASCADE"),
        sa.CheckConstraint("balance >= 0 AND balance <= 1000000000", name="ck_pet_accounts_balance_range"),
        sa.CheckConstraint("reserved_balance >= 0 AND reserved_balance <= balance", name="ck_pet_accounts_reserved_range"),
        sa.CheckConstraint("adopted_count >= 0", name="ck_pet_accounts_adopted_count"),
    )
    op.create_table(
        "training_records",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("record_id", sa.String(length=512), nullable=False),
        sa.Column("game_id", sa.String(length=255), nullable=False),
        sa.Column("mode", sa.String(length=255), nullable=True),
        sa.Column("difficulty", sa.String(length=32), nullable=True),
        sa.Column("outcome", sa.String(length=32), nullable=False),
        sa.Column("score", sa.Numeric(), nullable=False),
        sa.Column("awarded_points", sa.Numeric(), nullable=False),
        sa.Column("duration_seconds", sa.Numeric(), nullable=True),
        sa.Column("played_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("position", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "record_id", name="pk_training_records"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_training_records_user", ondelete="CASCADE"),
        sa.CheckConstraint("outcome IN ('completed', 'interrupted')", name="ck_training_records_outcome"),
        sa.CheckConstraint("difficulty IS NULL OR difficulty IN ('normal', 'hard')", name="ck_training_records_difficulty"),
        sa.CheckConstraint("score::text NOT IN ('NaN', 'Infinity', '-Infinity')", name="ck_training_records_score_finite"),
        sa.CheckConstraint("awarded_points::text NOT IN ('NaN', 'Infinity', '-Infinity')", name="ck_training_records_points_finite"),
        sa.CheckConstraint(
            "duration_seconds IS NULL OR (duration_seconds >= 0 AND "
            "duration_seconds::text NOT IN ('NaN', 'Infinity', '-Infinity'))",
            name="ck_training_records_duration",
        ),
        sa.CheckConstraint("position >= 0", name="ck_training_records_position"),
    )
    op.create_table(
        "pets",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("pet_id", sa.String(length=512), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("skin", sa.String(length=255), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("hunger", sa.Numeric(), nullable=False),
        sa.Column("level", sa.Numeric(), nullable=False),
        sa.Column("experience", sa.Numeric(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_updated", sa.DateTime(timezone=True), nullable=False),
        sa.Column("death_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("asset_kind", sa.String(length=32), nullable=True),
        sa.Column("asset_skin", sa.String(length=255), nullable=True),
        sa.Column("template_skin", sa.String(length=255), nullable=True),
        sa.Column("custom_asset_id", sa.String(length=512), nullable=True),
        sa.Column("position", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "pet_id", name="pk_pets"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_pets_user", ondelete="CASCADE"),
        sa.CheckConstraint("position >= 0", name="ck_pets_position"),
        sa.CheckConstraint(
            "hunger::text NOT IN ('NaN', 'Infinity', '-Infinity') AND "
            "level::text NOT IN ('NaN', 'Infinity', '-Infinity') AND "
            "experience::text NOT IN ('NaN', 'Infinity', '-Infinity')",
            name="ck_pets_numeric_values_finite",
        ),
    )
    op.create_table(
        "sticker_reward_claims",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("post_url", sa.String(length=2048), nullable=False),
        sa.Column("day_key", sa.String(length=32), nullable=False),
        sa.Column("rewarded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("position", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "post_url", name="pk_sticker_reward_claims"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_sticker_reward_claims_user", ondelete="CASCADE"),
        sa.CheckConstraint("position >= 0", name="ck_sticker_reward_claims_position"),
    )
    op.create_table(
        "storage_objects",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("object_path", sa.String(length=1024), nullable=False),
        sa.Column("legacy_file_id", sa.String(length=1200), nullable=True),
        sa.Column("relative_path", sa.String(length=1200), nullable=False),
        sa.Column("byte_size", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_storage_objects"),
        sa.UniqueConstraint("object_path", name="uq_storage_objects_object_path"),
        sa.UniqueConstraint("legacy_file_id", name="uq_storage_objects_legacy_file_id"),
        sa.CheckConstraint("byte_size >= 0", name="ck_storage_objects_byte_size"),
        sa.CheckConstraint("length(sha256) = 64", name="ck_storage_objects_sha256_length"),
    )
    op.create_table(
        "custom_pet_jobs",
        sa.Column("job_id", sa.String(length=512), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(length=40), nullable=False),
        sa.Column("step", sa.String(length=40), nullable=True),
        sa.Column("backend_managed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("source_file_id", sa.String(length=1200), nullable=True),
        sa.Column("object_path", sa.String(length=1024), nullable=True),
        sa.Column("candidate_version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("previous_candidate_version", sa.Integer(), nullable=True),
        sa.Column("current_image_version_id", sa.BigInteger(), nullable=True),
        sa.Column("previous_image_version_id", sa.BigInteger(), nullable=True),
        sa.Column("mapped_skin", sa.String(length=255), nullable=True),
        sa.Column("species_label", sa.String(length=255), nullable=True),
        sa.Column("reserved_points", sa.Numeric(), server_default=sa.text("0"), nullable=False),
        sa.Column("settlement_status", sa.String(length=32), server_default=sa.text("'unreserved'"), nullable=False),
        sa.Column("reroll_used", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("pet_id", sa.String(length=512), nullable=True),
        sa.Column("upload_intent_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("worker_lock_token", sa.String(length=255), nullable=True),
        sa.Column("worker_lock_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retry_after", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_category", sa.String(length=255), nullable=True),
        sa.Column("error_code", sa.String(length=255), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("deleted_root", sa.String(length=1200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("traits", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("attempts_by_step", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.PrimaryKeyConstraint("job_id", name="pk_custom_pet_jobs"),
        sa.UniqueConstraint("user_id", "job_id", name="uq_custom_pet_jobs_user_job"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_jobs_user", ondelete="CASCADE"),
        sa.CheckConstraint(
            "status IN ('upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
            "'generating_variants', 'validating', 'preview_ready', 'rerolling', "
            "'failed', 'cancelled', 'adopted', 'deleting', 'deleted')",
            name="ck_custom_pet_jobs_status",
        ),
        sa.CheckConstraint("candidate_version >= 1", name="ck_custom_pet_jobs_candidate_version"),
        sa.CheckConstraint(
            "previous_candidate_version IS NULL OR previous_candidate_version >= 1",
            name="ck_custom_pet_jobs_previous_candidate_version",
        ),
        sa.CheckConstraint("reserved_points >= 0", name="ck_custom_pet_jobs_reserved_points"),
        sa.CheckConstraint(
            "settlement_status IN ('unreserved', 'reserved', 'spent', 'released')",
            name="ck_custom_pet_jobs_settlement_status",
        ),
        sa.CheckConstraint("traits IS NULL OR jsonb_typeof(traits) = 'object'", name="ck_custom_pet_jobs_traits_object"),
        sa.CheckConstraint(
            "jsonb_typeof(attempts_by_step) = 'object' AND NOT jsonb_path_exists("
            "attempts_by_step, '$.* ? (@.type() != \"number\" || @ < 0 || @ != @.floor())')",
            name="ck_custom_pet_jobs_attempts_by_step",
        ),
    )
    op.create_table(
        "custom_pet_entitlements",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("generation_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("generation_used", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("active_job_id", sa.String(length=512), nullable=True),
        sa.Column("last_job_id", sa.String(length=512), nullable=True),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name="pk_custom_pet_entitlements"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_entitlements_user", ondelete="CASCADE"),
        sa.CheckConstraint("generation_count >= 0", name="ck_custom_pet_entitlements_generation_count"),
    )
    op.create_table(
        "custom_pet_image_versions",
        sa.Column("id", sa.BigInteger(), sa.Identity(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("job_id", sa.String(length=512), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("idle_file_ref", sa.String(length=1200), nullable=True),
        sa.Column("idle_storage_object_id", sa.BigInteger(), nullable=True),
        sa.Column("feed_file_ref", sa.String(length=1200), nullable=True),
        sa.Column("feed_storage_object_id", sa.BigInteger(), nullable=True),
        sa.Column("cuddle_file_ref", sa.String(length=1200), nullable=True),
        sa.Column("cuddle_storage_object_id", sa.BigInteger(), nullable=True),
        sa.Column("hungry_file_ref", sa.String(length=1200), nullable=True),
        sa.Column("hungry_storage_object_id", sa.BigInteger(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_custom_pet_image_versions"),
        sa.UniqueConstraint("user_id", "id", name="uq_custom_pet_image_versions_user_id"),
        sa.UniqueConstraint("job_id", "version", name="uq_custom_pet_image_versions_job_version"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_image_versions_user", ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["idle_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_idle_storage"),
        sa.ForeignKeyConstraint(["feed_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_feed_storage"),
        sa.ForeignKeyConstraint(["cuddle_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_cuddle_storage"),
        sa.ForeignKeyConstraint(["hungry_storage_object_id"], ["storage_objects.id"], name="fk_custom_pet_image_versions_hungry_storage"),
        sa.CheckConstraint("version >= 1", name="ck_custom_pet_image_versions_version"),
    )
    op.create_table(
        "custom_pet_assets",
        sa.Column("asset_id", sa.String(length=512), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("image_version_id", sa.BigInteger(), nullable=False),
        sa.Column("template_skin", sa.String(length=255), nullable=True),
        sa.Column("species_label", sa.String(length=255), nullable=True),
        sa.Column("source_file_id", sa.String(length=1200), nullable=True),
        sa.Column("ai_generated", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("asset_id", name="pk_custom_pet_assets"),
        sa.UniqueConstraint("user_id", "asset_id", name="uq_custom_pet_assets_user_asset"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_custom_pet_assets_user", ondelete="CASCADE"),
    )

    op.create_foreign_key(
        "fk_pet_accounts_active_pet", "pet_accounts", "pets", ["user_id", "active_pet_id"],
        ["user_id", "pet_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_pets_custom_asset", "pets", "custom_pet_assets", ["user_id", "custom_asset_id"],
        ["user_id", "asset_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_jobs_current_version", "custom_pet_jobs", "custom_pet_image_versions",
        ["user_id", "current_image_version_id"], ["user_id", "id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_jobs_previous_version", "custom_pet_jobs", "custom_pet_image_versions",
        ["user_id", "previous_image_version_id"], ["user_id", "id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_jobs_pet", "custom_pet_jobs", "pets", ["user_id", "pet_id"],
        ["user_id", "pet_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_entitlements_active_job", "custom_pet_entitlements", "custom_pet_jobs",
        ["user_id", "active_job_id"], ["user_id", "job_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_entitlements_last_job", "custom_pet_entitlements", "custom_pet_jobs",
        ["user_id", "last_job_id"], ["user_id", "job_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_image_versions_job", "custom_pet_image_versions", "custom_pet_jobs",
        ["user_id", "job_id"], ["user_id", "job_id"], deferrable=True, initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_custom_pet_assets_image_version", "custom_pet_assets", "custom_pet_image_versions",
        ["user_id", "image_version_id"], ["user_id", "id"], deferrable=True, initially="DEFERRED",
    )

    op.create_index("ix_training_records_user_played", "training_records", ["user_id", sa.text("played_at DESC")])
    op.create_index(
        "ix_training_records_user_game_played", "training_records",
        ["user_id", "game_id", sa.text("played_at DESC")],
    )
    op.create_index("ix_pets_user_status", "pets", ["user_id", "status"])
    op.create_index("ix_sticker_reward_claims_user_day", "sticker_reward_claims", ["user_id", "day_key"])
    op.create_index(
        "ix_custom_pet_jobs_claim", "custom_pet_jobs",
        ["status", "retry_after", "worker_lock_until", "created_at"],
    )
    op.create_index(
        "ix_custom_pet_jobs_user_created", "custom_pet_jobs",
        ["user_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "uq_custom_pet_jobs_one_active_backend_per_user", "custom_pet_jobs", ["user_id"],
        unique=True,
        postgresql_where=sa.text(
            "backend_managed IS TRUE AND status IN "
            "('upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
            "'generating_variants', 'validating', 'rerolling', 'deleting')"
        ),
    )


def downgrade() -> None:
    op.drop_constraint("fk_custom_pet_assets_image_version", "custom_pet_assets", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_image_versions_job", "custom_pet_image_versions", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_entitlements_last_job", "custom_pet_entitlements", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_entitlements_active_job", "custom_pet_entitlements", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_jobs_pet", "custom_pet_jobs", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_jobs_previous_version", "custom_pet_jobs", type_="foreignkey")
    op.drop_constraint("fk_custom_pet_jobs_current_version", "custom_pet_jobs", type_="foreignkey")
    op.drop_constraint("fk_pets_custom_asset", "pets", type_="foreignkey")
    op.drop_constraint("fk_pet_accounts_active_pet", "pet_accounts", type_="foreignkey")

    op.drop_table("custom_pet_assets")
    op.drop_table("custom_pet_image_versions")
    op.drop_table("custom_pet_entitlements")
    op.drop_table("custom_pet_jobs")
    op.drop_table("storage_objects")
    op.drop_table("sticker_reward_claims")
    op.drop_table("pets")
    op.drop_table("training_records")
    op.drop_table("pet_accounts")
    op.drop_table("user_settings")
    op.drop_table("users")
