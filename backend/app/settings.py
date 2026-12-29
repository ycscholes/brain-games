from __future__ import annotations

import ipaddress
import os
from pathlib import Path
import re
from typing import Literal
from urllib.parse import urlsplit

from dotenv import dotenv_values
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
LOCAL_JWT_KEY = "REPLACE_ME"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "test", "production"] = "development"
    database_url: str
    jwt_secret: str = LOCAL_JWT_KEY
    jwt_ttl_seconds: int = Field(default=3600, ge=60, le=604800)
    dev_auth_enabled: bool = False
    wechat_app_id: str = ""
    wechat_app_secret: str = ""
    public_base_url: str = "http://127.0.0.1:8000"
    custom_pet_generation_enabled: bool = False
    ai_provider_url: str = ""
    ai_provider_token: str = Field(default="", max_length=4096)
    ai_provider_timeout_seconds: int = Field(default=60, ge=2, le=300)
    ai_provider_max_response_bytes: int = Field(default=16 * 1024 * 1024, ge=1024, le=32 * 1024 * 1024)
    worker_lease_seconds: int = Field(default=360, ge=30, le=1800)
    worker_poll_seconds: int = Field(default=3, ge=1, le=60)
    cors_allowed_origins: list[str] = Field(
        default_factory=lambda: [
            "http://127.0.0.1:10086",
            "http://localhost:10086",
            "http://127.0.0.1:5173",
            "http://localhost:5173",
        ]
    )
    max_snapshot_bytes: int = Field(default=1_048_576, ge=1024, le=10_485_760)
    data_dir: Path = BACKEND_DIR / "data"

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("DATABASE_URL is required")
        if value.startswith("postgresql://"):
            value = "postgresql+psycopg://" + value.removeprefix("postgresql://")
        if not value.startswith("postgresql+psycopg://"):
            raise ValueError("DATABASE_URL must use PostgreSQL with the psycopg driver")
        return value

    @field_validator("public_base_url")
    @classmethod
    def normalize_public_base_url(cls, value: str) -> str:
        normalized = value.strip().rstrip("/")
        try:
            parsed = urlsplit(normalized)
            hostname = parsed.hostname
            parsed.port  # noqa: B018 - accessing port validates its syntax and range.
        except ValueError as error:
            raise ValueError("PUBLIC_BASE_URL must be an absolute HTTP(S) origin") from error
        if (
            parsed.scheme not in ("http", "https")
            or not hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
            or parsed.path not in ("", "/")
        ):
            raise ValueError("PUBLIC_BASE_URL must be an absolute HTTP(S) origin without credentials, path, query, or fragment")
        try:
            ipaddress.ip_address(hostname)
        except ValueError:
            try:
                ascii_host = hostname.encode("idna").decode("ascii")
            except UnicodeError as error:
                raise ValueError("PUBLIC_BASE_URL must contain a valid hostname") from error
            labels = ascii_host.split(".")
            if (
                len(ascii_host) > 253
                or not re.fullmatch(r"[A-Za-z0-9.-]+", ascii_host)
                or any(not label or len(label) > 63 or not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?", label) for label in labels)
            ):
                raise ValueError("PUBLIC_BASE_URL must contain a valid hostname")
        return normalized

    @field_validator("ai_provider_url")
    @classmethod
    def validate_ai_provider_url(cls, value: str) -> str:
        normalized = value.strip().rstrip("/")
        if not normalized:
            return ""
        try:
            parsed = urlsplit(normalized)
            hostname = parsed.hostname
            parsed.port
        except ValueError as error:
            raise ValueError("AI_PROVIDER_URL must be an absolute HTTPS URL") from error
        if (
            parsed.scheme != "https"
            or not hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("AI_PROVIDER_URL must use HTTPS without credentials, query, or fragment")
        return normalized

    @field_validator("ai_provider_token")
    @classmethod
    def normalize_ai_provider_token(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_production_settings(self) -> Settings:
        if self.worker_lease_seconds < self.ai_provider_timeout_seconds + 30:
            raise ValueError("WORKER_LEASE_SECONDS must exceed AI_PROVIDER_TIMEOUT_SECONDS by at least 30 seconds")
        if bool(self.ai_provider_url) != bool(self.ai_provider_token):
            raise ValueError("AI_PROVIDER_URL and AI_PROVIDER_TOKEN must be set together")
        if self.app_env != "production":
            return self
        if self.dev_auth_enabled:
            raise ValueError("DEV_AUTH_ENABLED must be false in production")
        if len(self.jwt_secret.encode("utf-8")) < 32 or self.jwt_secret == LOCAL_JWT_KEY:
            raise ValueError("JWT_SECRET must be a production secret of at least 32 bytes")
        if not self.wechat_app_id.strip() or not self.wechat_app_secret.strip():
            raise ValueError("WECHAT_APP_ID and WECHAT_APP_SECRET are required in production")
        public_url = urlsplit(self.public_base_url)
        hostname = (public_url.hostname or "").lower()
        try:
            is_loopback = ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            is_loopback = False
        if public_url.scheme != "https" or hostname == "localhost" or hostname.endswith(".localhost") or is_loopback:
            raise ValueError("PUBLIC_BASE_URL must use HTTPS in production")
        if "*" in self.cors_allowed_origins:
            raise ValueError("CORS_ALLOWED_ORIGINS must not contain '*' in production")
        return self


def get_settings() -> Settings:
    """Load the backend environment and, as a local fallback, only WeChat keys from the root .env."""
    root_env = PROJECT_ROOT / ".env"
    if root_env.is_file():
        values = dotenv_values(root_env)
        for name in ("WECHAT_APP_ID", "WECHAT_APP_SECRET"):
            if not os.environ.get(name) and values.get(name):
                os.environ[name] = str(values[name])
    return Settings()
