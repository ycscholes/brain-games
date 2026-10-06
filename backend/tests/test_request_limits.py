from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

from app.main import SnapshotBodyLimitMiddleware


def test_snapshot_body_limit_counts_chunked_bytes_without_content_length() -> None:
    messages = [
        {"type": "http.request", "body": b"12345678", "more_body": True},
        {"type": "http.request", "body": b"90123456", "more_body": False},
    ]
    sent: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        return messages.pop(0)

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    async def app(scope: dict[str, Any], receive: Any, send: Any) -> None:
        raise AssertionError("oversize request reached the application")

    settings = SimpleNamespace(max_snapshot_bytes=10)
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/user-data",
        "headers": [],
        "app": SimpleNamespace(state=SimpleNamespace(settings=settings)),
    }

    asyncio.run(SnapshotBodyLimitMiddleware(app)(scope, receive, send))

    assert sent[0]["type"] == "http.response.start"
    assert sent[0]["status"] == 413
