from __future__ import annotations

import os
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

from alembic import context
from sqlalchemy import create_engine, pool


BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import models as _models  # noqa: F401 - register relational metadata.
from app.db import Base


config = context.config
target_metadata = Base.metadata


def _database_url() -> str:
    test_url = os.environ.get("TEST_DATABASE_URL")
    if test_url:
        parsed = urlsplit(test_url)
        database_name = unquote(parsed.path.removeprefix("/"))
        if parsed.hostname not in ("localhost", "127.0.0.1", "::1") or not re.fullmatch(
            r"cici_migration_test(?:_[A-Za-z0-9_-]+)?", database_name
        ):
            raise RuntimeError("TEST_DATABASE_URL must target a loopback cici_migration_test database")
        url = test_url
    else:
        url = os.environ.get("DATABASE_URL")
        if not url:
            from app.settings import Settings

            url = Settings().database_url

    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url.removeprefix("postgresql://")
    if not url.startswith("postgresql+psycopg://"):
        raise RuntimeError("Alembic requires PostgreSQL with the psycopg driver")
    return url


def run_migrations_offline() -> None:
    context.configure(
        url=_database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    existing_connection = config.attributes.get("connection")
    if existing_connection is not None:
        context.configure(connection=existing_connection, target_metadata=target_metadata, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()
        return
    connectable = create_engine(_database_url(), poolclass=pool.NullPool, hide_parameters=True)
    try:
        with connectable.connect() as connection:
            context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
            with context.begin_transaction():
                context.run_migrations()
    finally:
        connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
