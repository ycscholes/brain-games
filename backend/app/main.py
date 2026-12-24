from __future__ import annotations

from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import re
from typing import Annotated, Any

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse

from app.auth import WeChatAuthError, create_access_token, exchange_wechat_code
from app.custom_pets import router as custom_pet_router
from app.db import Database, get_db_session
from app.files import router as files_router
from app.settings import Settings, get_settings
from app.play_observations import router as observation_router
from app.snapshots import router as user_data_router
from app.user_repository import ensure_user


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    code: str | None = Field(default=None, min_length=1, max_length=2048)
    dev_identity: str | None = Field(default=None, alias="devIdentity", min_length=1, max_length=64)


class SnapshotBodyLimitMiddleware:
    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http" or scope.get("method") != "POST":
            await self.app(scope, receive, send)
            return

        app_state = getattr(scope.get("app"), "state", None)
        app_settings = getattr(app_state, "settings", None)
        path = scope.get("path")
        if path == "/api/user-data":
            max_bytes = getattr(app_settings, "max_snapshot_bytes", 1_048_576)
        elif path == "/api/files/upload":
            max_bytes = 4 * 1024 * 1024 + 64 * 1024
        elif path == "/api/custom-pets":
            max_bytes = 64 * 1024
        elif path in ("/api/files", "/api/auth/login", "/api/play-observations"):
            max_bytes = 16 * 1024
        else:
            await self.app(scope, receive, send)
            return
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        declared_length = headers.get(b"content-length")
        if declared_length:
            try:
                if int(declared_length) > max_bytes:
                    await JSONResponse(status_code=413, content={"detail": "request body is too large"})(
                        scope, receive, send
                    )
                    return
            except ValueError:
                await JSONResponse(status_code=400, content={"detail": "invalid content length"})(
                    scope, receive, send
                )
                return

        messages: list[dict[str, Any]] = []
        total_size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            messages.append(message)
            total_size += len(message.get("body", b""))
            if total_size > max_bytes:
                await JSONResponse(status_code=413, content={"detail": "request body is too large"})(
                    scope, receive, send
                )
                return
            if not message.get("more_body", False):
                break

        replay_index = 0

        async def replay_receive() -> dict[str, Any]:
            nonlocal replay_index
            if replay_index < len(messages):
                result = messages[replay_index]
                replay_index += 1
                return result
            return await receive()

        await self.app(scope, replay_receive, send)


def create_app(settings: Settings | None = None, engine: Engine | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app_settings = settings or get_settings()
        database = Database(app_settings.database_url, engine=engine)
        database.create_schema()
        app.state.settings = app_settings
        app.state.database = database
        try:
            yield
        finally:
            if engine is None:
                database.dispose()

    app = FastAPI(title="brain-games API", docs_url=None, redoc_url=None, lifespan=lifespan)
    app.add_middleware(SnapshotBodyLimitMiddleware)
    app.include_router(user_data_router)
    app.include_router(observation_router)
    app.include_router(custom_pet_router)
    app.include_router(files_router)

    auth_router = APIRouter(prefix="/api/auth", tags=["auth"])

    @auth_router.post("/login")
    async def login(
        payload: LoginRequest,
        request: Request,
        session: Annotated[Session, Depends(get_db_session)],
    ) -> dict[str, Any]:
        if bool(payload.code) == bool(payload.dev_identity):
            raise HTTPException(status_code=400, detail="provide exactly one of code or devIdentity")
        app_settings: Settings = request.app.state.settings
        if payload.dev_identity is not None:
            if app_settings.app_env == "production" or not app_settings.dev_auth_enabled:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="development login is disabled")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", payload.dev_identity):
                raise HTTPException(status_code=422, detail="invalid development identity")
            openid = f"dev_{payload.dev_identity}"
        else:
            try:
                openid = await exchange_wechat_code(payload.code or "", app_settings)
            except WeChatAuthError as error:
                raise HTTPException(status_code=502, detail="WeChat login is temporarily unavailable") from error
        with session.begin():
            ensure_user(session, openid)
        return {
            "openid": openid,
            "accessToken": create_access_token(openid, app_settings),
            "expiresIn": app_settings.jwt_ttl_seconds,
        }

    app.include_router(auth_router)

    @app.get("/healthz", tags=["health"])
    def health(request: Request) -> dict[str, str]:
        database: Database = request.app.state.database
        with database.engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return {"status": "ok"}

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_allowed_origins if settings else _environment_cors_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )
    return app


def _environment_cors_origins() -> list[str]:
    raw = os.environ.get("CORS_ALLOWED_ORIGINS")
    if raw is None:
        env_path = Path(__file__).resolve().parents[1] / ".env"
        if env_path.is_file():
            from dotenv import dotenv_values

            raw = dotenv_values(env_path).get("CORS_ALLOWED_ORIGINS")
    if raw is None or raw == "":
        return [
            "http://127.0.0.1:10086", "http://localhost:10086",
            "http://127.0.0.1:5173", "http://localhost:5173",
        ]
    try:
        origins = json.loads(raw)
    except json.JSONDecodeError as error:
        raise ValueError("CORS_ALLOWED_ORIGINS must be a JSON string array") from error
    if not isinstance(origins, list) or any(not isinstance(origin, str) or not origin for origin in origins):
        raise ValueError("CORS_ALLOWED_ORIGINS must be a JSON string array")
    return origins


app = create_app()
