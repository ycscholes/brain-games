"""Tighten reservation safety and separate deletion jobs from generation work."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0002_relational_storage_guards"
down_revision = "0001_relational_storage"
branch_labels = None
depends_on = None


ACTIVE_BACKEND_STATUSES = (
    "'upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
    "'generating_variants', 'validating', 'rerolling'"
)
NON_REFUNDABLE_STATUSES = "'cancelled', 'adopted', 'deleting', 'deleted'"


def upgrade() -> None:
    op.drop_index("uq_custom_pet_jobs_one_active_backend_per_user", table_name="custom_pet_jobs")
    op.create_index(
        "uq_custom_pet_jobs_one_active_backend_per_user",
        "custom_pet_jobs",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text(
            "backend_managed IS TRUE AND status IN "
            f"({ACTIVE_BACKEND_STATUSES})"
        ),
    )
    op.create_check_constraint(
        "ck_custom_pet_jobs_unpaid_reservation_positive",
        "custom_pet_jobs",
        "settlement_status <> 'reserved' OR "
        f"status IN ({NON_REFUNDABLE_STATUSES}) OR reserved_points > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_custom_pet_jobs_unpaid_reservation_positive", "custom_pet_jobs", type_="check")
    op.drop_index("uq_custom_pet_jobs_one_active_backend_per_user", table_name="custom_pet_jobs")
    op.create_index(
        "uq_custom_pet_jobs_one_active_backend_per_user",
        "custom_pet_jobs",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text(
            "backend_managed IS TRUE AND status IN "
            "('upload_intent', 'uploaded', 'analyzing', 'generating_idle', "
            "'generating_variants', 'validating', 'rerolling', 'deleting')"
        ),
    )
