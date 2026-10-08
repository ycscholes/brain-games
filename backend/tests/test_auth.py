from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import WeChatAuthError, exchange_wechat_code
from app.models import User
from app.settings import Settings


def test_development_login_is_explicit_and_ignores_client_openid(client: TestClient) -> None:
    response = client.post(
        "/api/auth/login",
        json={"devIdentity": "alice", "openid": "forged-openid"},
    )

    assert response.status_code == 200
    assert response.json()["openid"] == "dev_alice"
    assert response.json()["accessToken"]
    assert response.json()["expiresIn"] == 120


def test_login_upserts_relational_user_without_marking_snapshot_restored(client: TestClient, engine) -> None:
    first = client.post("/api/auth/login", json={"devIdentity": "alice"})
    second = client.post("/api/auth/login", json={"devIdentity": "alice"})

    with Session(engine) as session:
        users = session.scalars(select(User).where(User.openid == "dev_alice")).all()

    assert first.status_code == second.status_code == 200
    assert len(users) == 1
    assert users[0].has_snapshot is False


def test_development_login_is_disabled_unless_explicitly_enabled(client: TestClient, settings: Settings) -> None:
    settings.dev_auth_enabled = False
    app = client.app
    app.state.settings.dev_auth_enabled = False

    response = client.post("/api/auth/login", json={"devIdentity": "alice"})

    assert response.status_code == 403


def test_production_settings_reject_development_auth() -> None:
    with pytest.raises(ValidationError, match="DEV_AUTH_ENABLED"):
        Settings(
            app_env="production",
            database_url="postgresql+psycopg://app:secret@db/app",
            jwt_secret="example-production-signing-secret-with-more-than-32-bytes",
            wechat_app_id="wx-example",
            wechat_app_secret="example-secret",
            dev_auth_enabled=True,
            public_base_url="https://api.example.test",
            _env_file=None,
        )


def test_production_settings_require_https_database_and_wechat_credentials() -> None:
    with pytest.raises(ValidationError):
        Settings(
            app_env="production",
            database_url="sqlite:///tmp.db",
            jwt_secret="example-production-signing-secret-with-more-than-32-bytes",
            dev_auth_enabled=False,
            public_base_url="http://api.example.test",
            _env_file=None,
        )


def test_production_settings_reject_wildcard_cors_origin() -> None:
    with pytest.raises(ValidationError, match="CORS_ALLOWED_ORIGINS"):
        Settings(
            app_env="production",
            database_url="postgresql+psycopg://app:secret@db/app",
            jwt_secret="example-production-signing-secret-with-more-than-32-bytes",
            wechat_app_id="wx-example",
            wechat_app_secret="example-secret",
            dev_auth_enabled=False,
            public_base_url="https://api.example.test",
            cors_allowed_origins=["*"],
            _env_file=None,
        )


def test_expired_bearer_token_is_rejected(client: TestClient, settings: Settings) -> None:
    token = jwt.encode(
        {
            "sub": "dev_alice",
            "iss": "brain-games-api",
            "iat": datetime.now(UTC) - timedelta(minutes=2),
            "exp": datetime.now(UTC) - timedelta(minutes=1),
        },
        settings.jwt_secret,
        algorithm="HS256",
    )

    response = client.get("/api/user-data", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401


def test_wechat_login_uses_configured_app_and_returns_openid(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def exchange(code: str, settings: Settings) -> str:
        assert code == "one-time-code"
        assert settings.wechat_app_id == "configured-app-id"
        return "openid-from-wechat"

    monkeypatch.setattr("app.main.exchange_wechat_code", exchange)
    client.app.state.settings.wechat_app_id = "configured-app-id"
    client.app.state.settings.wechat_app_secret = "test-server-only-secret"

    response = client.post("/api/auth/login", json={"code": "one-time-code", "openid": "forged"})

    assert response.status_code == 200
    assert response.json()["openid"] == "openid-from-wechat"


def test_wechat_code_exchange_sends_only_server_configured_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(
        app_env="test",
        database_url="postgresql+psycopg://postgres@127.0.0.1/cici_migration_test",
        jwt_secret="test-only-signing-secret-at-least-thirty-two-bytes",
        wechat_app_id="configured-app-id",
        wechat_app_secret="test-server-only-secret",
        _env_file=None,
    )

    class Response:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, str]:
            return {"openid": "openid-from-wechat"}

    class Client:
        async def __aenter__(self) -> Client:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def get(self, url: str, *, params: dict[str, str]) -> Response:
            assert url == "https://api.weixin.qq.com/sns/jscode2session"
            assert params == {
                "appid": "configured-app-id",
                "secret": "test-server-only-secret",
                "js_code": "one-time-code",
                "grant_type": "authorization_code",
            }
            return Response()

    client_options: list[dict[str, object]] = []

    def fake_client(**kwargs: object) -> Client:
        client_options.append(kwargs)
        return Client()

    monkeypatch.setattr("app.auth.httpx.AsyncClient", fake_client)

    assert asyncio.run(exchange_wechat_code("one-time-code", settings)) == "openid-from-wechat"
    assert client_options[0]["trust_env"] is False


def test_wechat_code_exchange_rejects_openid_too_long_for_access_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(
        app_env="test",
        database_url="postgresql+psycopg://postgres@127.0.0.1/cici_migration_test",
        jwt_secret="test-only-signing-secret-at-least-thirty-two-bytes",
        wechat_app_id="configured-app-id",
        wechat_app_secret="test-server-only-secret",
        _env_file=None,
    )

    class Response:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, str]:
            return {"openid": "x" * 129}

    class Client:
        async def __aenter__(self) -> Client:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def get(self, url: str, *, params: dict[str, str]) -> Response:
            return Response()

    monkeypatch.setattr("app.auth.httpx.AsyncClient", lambda **kwargs: Client())

    with pytest.raises(WeChatAuthError, match="rejected the login code"):
        asyncio.run(exchange_wechat_code("one-time-code", settings))


def test_wechat_client_initialization_failure_is_mapped_to_502(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    client.app.state.settings.wechat_app_id = "configured-app-id"
    client.app.state.settings.wechat_app_secret = "test-server-only-secret"

    def broken_client(**kwargs: object) -> object:
        raise ImportError("proxy extras are unavailable")

    monkeypatch.setattr("app.auth.httpx.AsyncClient", broken_client)

    response = client.post("/api/auth/login", json={"code": "one-time-code"})

    assert response.status_code == 502
    assert response.json()["detail"] == "WeChat login is temporarily unavailable"
