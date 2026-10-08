from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated

import httpx
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import InvalidTokenError

from app.settings import Settings


TOKEN_ISSUER = "brain-games-api"
WECHAT_SESSION_URL = "https://api.weixin.qq.com/sns/jscode2session"
MAX_OPENID_LENGTH = 128
bearer_scheme = HTTPBearer(auto_error=False)


class WeChatAuthError(Exception):
    pass


def create_access_token(openid: str, settings: Settings) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": openid,
            "iss": TOKEN_ISSUER,
            "iat": now,
            "exp": now + timedelta(seconds=settings.jwt_ttl_seconds),
        },
        settings.jwt_secret,
        algorithm="HS256",
    )


def decode_access_token(token: str, settings: Settings) -> str:
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            issuer=TOKEN_ISSUER,
            options={"require": ["sub", "iss", "iat", "exp"]},
        )
    except InvalidTokenError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from error
    openid = payload.get("sub")
    if not isinstance(openid, str) or not openid or len(openid) > MAX_OPENID_LENGTH:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid bearer token")
    return openid


async def exchange_wechat_code(code: str, settings: Settings) -> str:
    if not settings.wechat_app_id or not settings.wechat_app_secret:
        raise WeChatAuthError("WeChat login is not configured")
    params = {
        "appid": settings.wechat_app_id,
        "secret": settings.wechat_app_secret,
        "js_code": code,
        "grant_type": "authorization_code",
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(5.0, connect=2.0), trust_env=False) as client:
            response = await client.get(WECHAT_SESSION_URL, params=params)
            response.raise_for_status()
            result = response.json()
    except (httpx.HTTPError, ImportError, ValueError) as error:
        raise WeChatAuthError("WeChat login service is unavailable") from error
    openid = result.get("openid") if isinstance(result, dict) else None
    if not isinstance(openid, str) or not openid or len(openid) > MAX_OPENID_LENGTH:
        raise WeChatAuthError("WeChat rejected the login code")
    return openid


def get_current_openid(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Bearer token required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    settings: Settings = request.app.state.settings
    return decode_access_token(credentials.credentials, settings)
