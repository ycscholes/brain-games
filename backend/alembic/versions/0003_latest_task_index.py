"""Match current task ordering without increasing index count."""

from alembic import op
from sqlalchemy import text

revision = "0003_latest_task_index"
down_revision = "0002_relational_storage_guards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_custom_pet_jobs_user_updated", "custom_pet_jobs",
        ["user_id", text("updated_at DESC"), text("job_id DESC")],
    )
    op.drop_index("ix_custom_pet_jobs_user_created", table_name="custom_pet_jobs")


def downgrade() -> None:
    op.create_index(
        "ix_custom_pet_jobs_user_created", "custom_pet_jobs",
        ["user_id", text("created_at DESC")],
    )
    op.drop_index("ix_custom_pet_jobs_user_updated", table_name="custom_pet_jobs")
