from __future__ import annotations

import binascii
import asyncio
import base64
import hashlib
import json
import struct
import zlib
from types import SimpleNamespace
from typing import Any

import httpx
import pytest

from app import ai_provider
from app.files import MAX_UPLOAD_BYTES, _decode_cloudbase_file_id, _safe_storage_path, validate_image
from app.main import SnapshotBodyLimitMiddleware


def png_bytes(width: int = 2, height: int = 3) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        content = kind + payload
        return struct.pack(">I", len(payload)) + content + struct.pack(">I", binascii.crc32(content) & 0xFFFFFFFF)

    scanline = b"\x00" + b"\x00\x00\x00\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(scanline * height))
        + chunk(b"IEND", b"")
    )


def test_image_validation_checks_real_png_structure_and_dimensions() -> None:
    info = validate_image(png_bytes(32, 24), max_bytes=MAX_UPLOAD_BYTES)

    assert info == {"format": "png", "width": 32, "height": 24}


@pytest.mark.parametrize("payload", [b"\x89PNG\r\n\x1a\nnot an image", b"", b"GIF89a" + b"0" * 32])
def test_image_validation_rejects_fake_or_unsupported_image_data(payload: bytes) -> None:
    with pytest.raises(ValueError, match="valid PNG or JPEG"):
        validate_image(payload, max_bytes=MAX_UPLOAD_BYTES)


def test_image_validation_rejects_jpeg_with_only_a_fake_frame_header() -> None:
    payload = (
        b"\xff\xd8\xff\xc0\x00\x11\x08\x00\x02\x00\x02\x03"
        b"\x01\x11\x00\x02\x11\x00\x03\x11\x00\xff\xd9"
    )

    with pytest.raises(ValueError, match="valid PNG or JPEG"):
        validate_image(payload, max_bytes=MAX_UPLOAD_BYTES)


def test_image_validation_enforces_actual_upload_size() -> None:
    with pytest.raises(ValueError, match="4 MB"):
        validate_image(b"x" * (MAX_UPLOAD_BYTES + 1), max_bytes=MAX_UPLOAD_BYTES)


def test_cloudbase_file_id_resolves_only_its_exact_object_path() -> None:
    expected_path = "users/user-1/custom-pets/job-1/source/source.jpg"
    cloud_file_id = f"cloud://brain-game-env/{expected_path}"

    assert _decode_cloudbase_file_id(cloud_file_id) == expected_path


@pytest.mark.parametrize(
    "path",
    ["../secrets", "/etc/passwd", "users/user/../../other", "users/%2e%2e/secret", "assets\\..\\secret"],
)
def test_storage_path_rejects_traversal(path: str) -> None:
    with pytest.raises(ValueError, match="invalid storage path"):
        _safe_storage_path(path)


def test_ai_provider_uses_fixed_https_contract_and_decodes_real_mood_pngs(monkeypatch) -> None:
    source = png_bytes(2, 3)
    image = png_bytes(768, 768)
    seen: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        moods = json.loads(request.content)["moods"]
        return httpx.Response(200, json={"images": {mood: base64.b64encode(image).decode("ascii") for mood in moods}})

    transport = httpx.MockTransport(respond)
    client_type = httpx.Client
    monkeypatch.setattr(ai_provider.httpx, "Client", lambda **kwargs: client_type(transport=transport, **kwargs))
    settings = SimpleNamespace(
        ai_provider_url="https://images.example.test/v1/generate",
        ai_provider_token="a-test-only-provider-token",
        ai_provider_timeout_seconds=5,
        ai_provider_max_response_bytes=1024 * 1024,
    )

    images = ai_provider.generate_images(
        settings,
        source_bytes=source,
        moods=("idle",),
        traits={"primaryColor": "white"},
        species_label="rabbit",
        job_id="job-1",
        candidate_version=4,
    )
    repeated = ai_provider.generate_images(
        settings,
        source_bytes=source,
        moods=("idle",),
        traits={"primaryColor": "white"},
        species_label="rabbit",
        job_id="job-1",
        candidate_version=4,
    )

    assert set(images) == {"idle"}
    assert images["idle"] == image
    assert repeated == images
    assert len(seen) == 2
    assert str(seen[0].url) == "https://images.example.test/v1/generate"
    assert seen[0].headers["authorization"] == "Bearer a-test-only-provider-token"
    request_json = json.loads(seen[0].content)
    assert request_json["sourceImageBase64"] == base64.b64encode(source).decode("ascii")
    assert request_json["moods"] == ["idle"]
    expected_key = hashlib.sha256(b"brain-games-custom-pet-v1\njob-1\n4\nidle").hexdigest()
    assert request_json["candidateVersion"] == 4
    assert request_json["idempotencyKey"] == expected_key
    assert seen[0].headers["idempotency-key"] == expected_key
    assert seen[1].headers["idempotency-key"] == expected_key


def test_ai_provider_rejects_redirects_without_following_them(monkeypatch) -> None:
    seen: list[str] = []
    transport = httpx.MockTransport(lambda request: (seen.append(str(request.url)) or httpx.Response(
        302,
        headers={"Location": "http://169.254.169.254/latest/meta-data"},
    )))
    client_type = httpx.Client
    monkeypatch.setattr(ai_provider.httpx, "Client", lambda **kwargs: client_type(transport=transport, **kwargs))
    settings = SimpleNamespace(
        ai_provider_url="https://images.example.test/generate",
        ai_provider_token="test-token",
        ai_provider_timeout_seconds=5,
        ai_provider_max_response_bytes=1024,
    )

    with pytest.raises(ai_provider.AIProviderError) as error:
        ai_provider.generate_images(
            settings,
            source_bytes=png_bytes(),
            moods=("idle",),
            traits={},
            species_label=None,
            job_id="job-1",
            candidate_version=1,
        )

    assert error.value.status_code == 302
    assert seen == ["https://images.example.test/generate"]


def test_upload_request_stream_limit_counts_chunked_bytes_without_content_length() -> None:
    upload_limit = 4 * 1024 * 1024 + 64 * 1024
    messages = [
        {"type": "http.request", "body": b"x" * upload_limit, "more_body": True},
        {"type": "http.request", "body": b"y", "more_body": False},
    ]
    sent: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        return messages.pop(0)

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    async def app(scope: dict[str, Any], receive: Any, send: Any) -> None:
        raise AssertionError("oversized multipart request reached the application")

    scope = {
        "type": "http", "method": "POST", "path": "/api/files/upload", "headers": [],
        "app": SimpleNamespace(state=SimpleNamespace(settings=SimpleNamespace(max_snapshot_bytes=1_048_576))),
    }

    asyncio.run(SnapshotBodyLimitMiddleware(app)(scope, receive, send))

    assert sent[0]["type"] == "http.response.start"
    assert sent[0]["status"] == 413
