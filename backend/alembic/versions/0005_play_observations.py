"""Isolate product metrics from training records and rewards."""
from alembic import op

revision = "0005_play_observations"
down_revision = "0004_account_pet_guards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE play_observations (
            user_id bigint NOT NULL CONSTRAINT fk_play_user REFERENCES users(id) ON DELETE CASCADE,
            run_id varchar(96) NOT NULL,
            game_id varchar(32) NOT NULL,
            started_ms bigint NOT NULL,
            ended_ms bigint,
            state varchar(12) NOT NULL,
            CONSTRAINT pk_play_observations PRIMARY KEY (user_id,run_id),
            CONSTRAINT ck_play_state CHECK (state IN ('active','completed','failed','exited')),
            CONSTRAINT ck_play_times CHECK ((state = 'active') = (ended_ms IS NULL) AND ended_ms >= started_ms)
        )
    """)
    op.create_index("ix_play_history", "play_observations", ["user_id", "game_id", "started_ms"])


def downgrade() -> None:
    op.drop_table("play_observations")
