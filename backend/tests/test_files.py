from __future__ import annotations

import binascii
import asyncio
import base64
import hashlib
import json
import struct
import zlib
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlsplit

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import ai_provider
from app.files import (
    MAX_UPLOAD_BYTES,
    _decode_cloudbase_file_id,
    _encoded_object_relative_path,
    _find_storage_object,
    _safe_storage_path,
    create_signed_asset_url,
    validate_image,
)
from app.models import CustomPetJob, StorageObject
from app.main import SnapshotBodyLimitMiddleware
from app.user_repository import ensure_user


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


def test_storage_lookup_resolves_explicit_legacy_file_id(engine) -> None:
    object_path = "users/dev_alice/custom-pets/job-1/source/source.jpg"
    file_id = f"cloud://brain-game-env/{object_path}"
    item = StorageObject(
        object_path=object_path,
        legacy_file_id=file_id,
        relative_path=_encoded_object_relative_path(object_path),
        byte_size=8,
        sha256="a" * 64,
    )
    with Session(engine) as session, session.begin():
        session.add(item)

    with Session(engine) as session:
        found = _find_storage_object(session, file_id)

    assert found is not None
    assert found.object_path == object_path
    assert found.legacy_file_id == file_id


def test_upload_uses_owned_relational_job_and_storage_object(client, engine, login, tmp_path) -> None:
    alice_token, _ = login("alice")
    bob_token, _ = login("bob")
    client.app.state.settings.data_dir = str(tmp_path)
    object_path = "users/dev_alice/custom-pets/job-1/source/source.jpg"

    with Session(engine) as session, session.begin():
        owner = ensure_user(session, "dev_alice")
        session.add(CustomPetJob(
            job_id="job-1",
            user_id=owner.id,
            status="upload_intent",
            step="upload_intent",
            backend_managed=True,
            object_path=object_path,
            upload_intent_expires_at=datetime.now(UTC) + timedelta(minutes=10),
        ))

    denied = client.post(
        "/api/files/upload",
        data={"jobId": "job-1"},
        files={"file": ("source.png", png_bytes(), "image/png")},
        headers={"Authorization": f"Bearer {bob_token}"},
    )
    uploaded = client.post(
        "/api/files/upload",
        data={"jobId": "job-1"},
        files={"file": ("source.png", png_bytes(), "image/png")},
        headers={"Authorization": f"Bearer {alice_token}"},
    )

    assert denied.status_code == 404
    assert uploaded.status_code == 200
    assert uploaded.json() == {"fileID": object_path}
    with Session(engine) as session:
        item = session.scalar(select(StorageObject).where(StorageObject.object_path == object_path))
        job = session.get(CustomPetJob, "job-1")
    assert item is not None
    assert item.legacy_file_id == object_path
    assert item.sha256 == hashlib.sha256(png_bytes()).hexdigest()
    assert job is not None and job.source_file_id == object_path
    assert job.status == "upload_intent"
    assert job.step == "upload_intent"


def test_public_and_signed_files_resolve_relational_storage_objects(client, engine, tmp_path) -> None:
    client.app.state.settings.data_dir = str(tmp_path)
    public_path = "assets/example.png"
    private_path = "users/dev_alice/custom-pets/asset-1/candidates/1/idle.png"
    public_bytes = png_bytes(3, 2)
    private_bytes = png_bytes(4, 3)

    with Session(engine) as session, session.begin():
        for object_path, payload, legacy_file_id in (
            (public_path, public_bytes, None),
            (private_path, private_bytes, f"cloud://brain-game-env/{private_path}"),
        ):
            relative_path = _encoded_object_relative_path(object_path)
            target = tmp_path / relative_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(payload)
            session.add(StorageObject(
                object_path=object_path,
                legacy_file_id=legacy_file_id,
                relative_path=relative_path,
                byte_size=len(payload),
                sha256=hashlib.sha256(payload).hexdigest(),
            ))

    public = client.get("/assets/example.png")
    signed = create_signed_asset_url(
        client.app.state.settings,
        owner_id="dev_alice",
        asset_id="asset-1",
        mood="idle",
        cloud_path=private_path,
    )
    private = client.get(urlsplit(signed["url"]).path)

    assert public.status_code == private.status_code == 200
    assert public.content == public_bytes
    assert public.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert private.content == private_bytes
    assert private.headers["cache-control"].startswith("private, max-age=")
    assert signed["maxAge"] == 300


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
