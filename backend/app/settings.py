from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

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
        return value.strip().rstrip("/")

    @model_validator(mode="after")
    def validate_production_settings(self) -> Settings:
        if self.app_env != "production":
            return self
        if self.dev_auth_enabled:
            raise ValueError("DEV_AUTH_ENABLED must be false in production")
        if len(self.jwt_secret.encode("utf-8")) < 32 or self.jwt_secret == LOCAL_JWT_KEY:
            raise ValueError("JWT_SECRET must be a production secret of at least 32 bytes")
        if not self.wechat_app_id.strip() or not self.wechat_app_secret.strip():
            raise ValueError("WECHAT_APP_ID and WECHAT_APP_SECRET are required in production")
        if not self.public_base_url.startswith("https://"):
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
