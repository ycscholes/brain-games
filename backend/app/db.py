from __future__ import annotations

from collections.abc import Iterator

from fastapi import Request
from sqlalchemy import Engine, create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


EXPECTED_SCHEMA_VERSION = "0004_account_pet_guards"


class Base(DeclarativeBase):
    pass


class Database:
    def __init__(self, database_url: str, engine: Engine | None = None) -> None:
        owns_engine = engine is None
        self.engine = engine if engine is not None else create_engine(
            database_url,
            pool_pre_ping=True,
            hide_parameters=True,
        )
        if self.engine.dialect.name != "postgresql":
            if owns_engine:
                self.engine.dispose()
            raise ValueError("PostgreSQL is required for the backend database")
        self.session_factory = sessionmaker(self.engine, expire_on_commit=False)

    def create_schema(self) -> None:
        """Validate the migrated schema; startup never creates or changes tables."""
        from app import models  # noqa: F401 - register current relational tables.

        inspector = inspect(self.engine)
        if not inspector.has_table("alembic_version"):
            raise RuntimeError("database schema is not versioned; run the explicit relational migration")
        with self.engine.connect() as connection:
            version = connection.scalar(text("SELECT version_num FROM alembic_version LIMIT 1"))
        if version != EXPECTED_SCHEMA_VERSION:
            raise RuntimeError("database schema version is unsupported")
        tables = set(inspector.get_table_names(schema="public"))
        missing = set(Base.metadata.tables) - tables
        if missing:
            raise RuntimeError("database schema is incomplete; apply the versioned migration")
        if {"cloud_documents", "cloud_storage_objects"} & tables:
            raise RuntimeError("legacy storage tables must be archived before startup")

    def dispose(self) -> None:
        self.engine.dispose()


def get_db_session(request: Request) -> Iterator[Session]:
    database: Database = request.app.state.database
    with database.session_factory() as session:
        yield session
