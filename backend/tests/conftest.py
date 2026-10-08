from __future__ import annotations

import os
from pathlib import Path
import re
from collections.abc import Iterator
from urllib.parse import unquote, urlsplit

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine
from alembic import command
from alembic.config import Config

from app.db import Base
from app.main import create_app
from app.settings import Settings


@pytest.fixture
def database_url() -> str:
    value = os.environ.get("TEST_DATABASE_URL")
    if not value:
        pytest.skip("TEST_DATABASE_URL must point to an isolated PostgreSQL database")
    if not value.startswith(("postgresql://", "postgresql+psycopg://")):
        pytest.fail("TEST_DATABASE_URL must use PostgreSQL")
    parsed = urlsplit(value)
    database_name = unquote(parsed.path.removeprefix("/"))
    if parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        pytest.fail("TEST_DATABASE_URL must point to loopback, isolated PostgreSQL")
    if not re.fullmatch(r"cici_migration_test(?:_[A-Za-z0-9_-]+)?", database_name):
        pytest.fail("refusing table cleanup outside a cici_migration_test database")
    return value


@pytest.fixture
def engine(database_url: str) -> Iterator[Engine]:
    engine = create_engine(database_url, hide_parameters=True)
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version CASCADE")
        connection.exec_driver_sql("DROP SCHEMA IF EXISTS legacy_archive CASCADE")
        connection.exec_driver_sql("DROP TABLE IF EXISTS cloud_documents CASCADE")
        connection.exec_driver_sql("DROP TABLE IF EXISTS cloud_storage_objects CASCADE")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
    yield engine
    Base.metadata.drop_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version CASCADE")
        connection.exec_driver_sql("DROP SCHEMA IF EXISTS legacy_archive CASCADE")
    engine.dispose()


@pytest.fixture
def settings(database_url: str) -> Settings:
    return Settings(
        app_env="development",
        database_url=database_url,
        jwt_secret="test-only-signing-secret-at-least-thirty-two-bytes",
        jwt_ttl_seconds=120,
        dev_auth_enabled=True,
        public_base_url="http://127.0.0.1:8000",
        _env_file=None,
    )


@pytest.fixture
def client(settings: Settings, engine: Engine) -> Iterator[TestClient]:
    app = create_app(settings=settings, engine=engine)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def login(client: TestClient):
    def login_as(identity: str) -> tuple[str, dict[str, object]]:
        response = client.post(
            "/api/auth/login",
            json={"devIdentity": identity, "openid": "attacker-controlled"},
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        return payload["accessToken"], payload

    return login_as
