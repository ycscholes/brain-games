from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
import math
from typing import Any

from fastapi import Request
from sqlalchemy import BigInteger, Engine, String, create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker


class Base(DeclarativeBase):
    pass


class CloudBaseExtendedJSONError(ValueError):
    """A BSON Extended JSON value that cannot safely enter the business model."""


_EXTENDED_JSON_NUMBER_KEYS = {"$numberInt", "$numberLong", "$numberDouble"}


def decode_cloudbase_json(value: Any) -> Any:
    """Decode supported BSON Extended JSON for business use without mutating stored raw documents."""
    if isinstance(value, list):
        return [decode_cloudbase_json(item) for item in value]
    if not isinstance(value, dict):
        return value

    if len(value) == 1:
        key, wrapped = next(iter(value.items()))
        if key in _EXTENDED_JSON_NUMBER_KEYS:
            if not isinstance(wrapped, str):
                raise CloudBaseExtendedJSONError(f"{key} wrapper must contain a string")
            try:
                if key == "$numberInt":
                    result: int | float = int(wrapped)
                    if not -(2**31) <= result < 2**31:
                        raise ValueError
                elif key == "$numberLong":
                    result = int(wrapped)
                    if not -(2**63) <= result < 2**63:
                        raise ValueError
                else:
                    result = float(wrapped)
            except (TypeError, ValueError, OverflowError) as error:
                raise CloudBaseExtendedJSONError(f"{key} wrapper is invalid") from error
            if isinstance(result, float) and not math.isfinite(result):
                raise CloudBaseExtendedJSONError(f"{key} wrapper is not finite")
            return result
        if key == "$date":
            if isinstance(wrapped, dict):
                decoded_date = decode_cloudbase_json(wrapped)
                if isinstance(decoded_date, bool) or not isinstance(decoded_date, int):
                    raise CloudBaseExtendedJSONError("$date epoch must be an integer millisecond value")
                try:
                    return datetime.fromtimestamp(decoded_date / 1000, tz=UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
                except (OverflowError, OSError, ValueError) as error:
                    raise CloudBaseExtendedJSONError("$date epoch is invalid") from error
            if isinstance(wrapped, str):
                try:
                    parsed = datetime.fromisoformat(wrapped.replace("Z", "+00:00"))
                except ValueError as error:
                    raise CloudBaseExtendedJSONError("$date string is invalid") from error
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=UTC)
                return parsed.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            raise CloudBaseExtendedJSONError("$date wrapper has an unsupported value")
        if isinstance(key, str) and key.startswith("$"):
            raise CloudBaseExtendedJSONError(f"unsupported Extended JSON wrapper: {key}")

    for key in value:
        if key in _EXTENDED_JSON_NUMBER_KEYS or key == "$date":
            raise CloudBaseExtendedJSONError("Extended JSON wrappers must be the only object key")
    return {key: decode_cloudbase_json(item) for key, item in value.items()}


class CloudDocument(Base):
    """One unmodified CloudBase document, keyed by collection and CloudBase _id."""

    __tablename__ = "cloud_documents"

    collection_name: Mapped[str] = mapped_column(String(255), primary_key=True)
    document_id: Mapped[str] = mapped_column(String(512), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)


class CloudStorageObject(Base):
    """Maps a CloudBase storage key to the restored file beneath DATA_DIR/storage."""

    __tablename__ = "cloud_storage_objects"

    cloud_path: Mapped[str] = mapped_column(String(1024), primary_key=True)
    relative_path: Mapped[str] = mapped_column(String(1200), nullable=False)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    file_id: Mapped[str | None] = mapped_column(String(1200), unique=True, nullable=True)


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
        from app import models  # noqa: F401 - register relational models without creating them here.

        Base.metadata.create_all(
            self.engine,
            tables=[CloudDocument.__table__, CloudStorageObject.__table__],
        )

    def dispose(self) -> None:
        self.engine.dispose()


def get_db_session(request: Request) -> Iterator[Session]:
    database: Database = request.app.state.database
    with database.session_factory() as session:
        yield session
