from __future__ import annotations

import pytest
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Database
from app.models import User


def test_owned_engine_hides_bound_sql_parameters_from_database_errors(engine, database_url: str) -> None:
    database = Database(database_url)
    secret_marker = "SYNTHETIC_PRIVATE_SNAPSHOT_SENTINEL_9d683f"
    try:
        assert database.engine.hide_parameters is True
        with pytest.raises(IntegrityError) as raised:
            with database.session_factory() as session, session.begin():
                session.add(User(openid=secret_marker))
                session.flush()
            with database.session_factory() as session, session.begin():
                session.add(User(openid=secret_marker))
                session.flush()
        assert "SQL parameters hidden due to hide_parameters=True" in str(raised.value)
        assert "[parameters:" not in str(raised.value)
    finally:
        database.dispose()


def test_startup_rejects_unversioned_schema_without_creating_tables(engine) -> None:
    from app.db import Base

    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version CASCADE")
        connection.exec_driver_sql(
            "CREATE TABLE cloud_documents "
            "(collection_name text, document_id text, payload jsonb)"
        )
    before = set(inspect(engine).get_table_names())
    with pytest.raises(RuntimeError, match="not versioned"):
        Database("postgresql+psycopg://unused", engine=engine).create_schema()
    assert set(inspect(engine).get_table_names()) == before
    assert "users" not in inspect(engine).get_table_names()
