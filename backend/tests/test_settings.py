from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.settings import Settings


def base_settings(**overrides) -> Settings:
    values = {
        "app_env": "test",
        "database_url": "postgresql+psycopg://postgres@127.0.0.1/cici_migration_test",
        "jwt_secret": "test-only-signing-secret-at-least-thirty-two-bytes",
        "_env_file": None,
    }
    values.update(overrides)
    return Settings(**values)


@pytest.mark.parametrize(
    "url",
    [
        "https://api.example.test/path",
        "https://user:pass@api.example.test",
        "https://api.example.test?token=x",
        "https://api.example.test#fragment",
        "https://bad host.test",
        "https://api.example.test:99999",
    ],
)
def test_public_base_url_requires_a_valid_origin(url: str) -> None:
    with pytest.raises(ValidationError, match="PUBLIC_BASE_URL"):
        base_settings(public_base_url=url)


def test_worker_lease_must_cover_provider_timeout_and_margin() -> None:
    with pytest.raises(ValidationError, match="WORKER_LEASE_SECONDS"):
        base_settings(ai_provider_timeout_seconds=60, worker_lease_seconds=89)

    settings = base_settings(ai_provider_timeout_seconds=60, worker_lease_seconds=90)
    assert settings.worker_lease_seconds == settings.ai_provider_timeout_seconds + 30


def test_ai_provider_url_and_credential_must_be_configured_together() -> None:
    with pytest.raises(ValidationError, match="AI_PROVIDER_URL"):
        base_settings(ai_provider_url="https://images.example.test/generate")
