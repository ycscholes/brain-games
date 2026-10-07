from __future__ import annotations

import base64
import binascii
import hashlib
import json
from collections.abc import Sequence
from typing import Any

import httpx

from app.files import validate_generated_png


class AIProviderError(RuntimeError):
    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


def is_configured(settings: Any) -> bool:
    endpoint = getattr(settings, "ai_provider_url", "")
    credential = getattr(settings, "ai_provider_token", "")
    return isinstance(endpoint, str) and endpoint.startswith("https://") and bool(credential)


def generate_images(
    settings: Any,
    *,
    source_bytes: bytes,
    moods: Sequence[str],
    traits: dict[str, Any],
    species_label: str | None,
    job_id: str,
    candidate_version: int,
) -> dict[str, bytes]:
    if not is_configured(settings):
        raise AIProviderError("AI image provider is not configured", status_code=503)
    if not moods or len(set(moods)) != len(moods) or any(mood not in {"idle", "feed", "cuddle", "hungry"} for mood in moods):
        raise AIProviderError("invalid image generation request")

    endpoint = settings.ai_provider_url
    timeout_seconds = float(getattr(settings, "ai_provider_timeout_seconds", 60))
    response_limit = int(getattr(settings, "ai_provider_max_response_bytes", 16 * 1024 * 1024))
    stable_moods = sorted(moods)
    idempotency_key = hashlib.sha256(
        f"brain-games-custom-pet-v1\n{job_id}\n{candidate_version}\n{','.join(stable_moods)}".encode("utf-8")
    ).hexdigest()
    request_payload = {
        "jobId": job_id,
        "candidateVersion": candidate_version,
        "idempotencyKey": idempotency_key,
        "moods": list(moods),
        "sourceImageBase64": base64.b64encode(source_bytes).decode("ascii"),
        "sourceImageMimeType": "image/png" if source_bytes.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg",
        "traits": traits,
        "speciesLabel": species_label,
        "output": {"format": "png", "width": 768, "height": 768},
    }
    try:
        with httpx.Client(
            timeout=httpx.Timeout(timeout_seconds, connect=min(5.0, timeout_seconds)),
            follow_redirects=False,
            trust_env=False,
        ) as client:
            with client.stream(
                "POST",
                endpoint,
                headers={
                    "Authorization": f"Bearer {settings.ai_provider_token}",
                    "Idempotency-Key": idempotency_key,
                },
                json=request_payload,
            ) as response:
                if not 200 <= response.status_code < 300:
                    raise AIProviderError("AI image provider rejected the request", status_code=response.status_code)
                content_length = response.headers.get("content-length")
                if content_length:
                    try:
                        declared_size = int(content_length)
                    except ValueError as error:
                        raise AIProviderError("AI image provider returned an invalid response size", status_code=502) from error
                    if declared_size < 0 or declared_size > response_limit:
                        raise AIProviderError("AI image provider response is too large", status_code=502)
                chunks: list[bytes] = []
                read_size = 0
                for chunk in response.iter_bytes():
                    read_size += len(chunk)
                    if read_size > response_limit:
                        raise AIProviderError("AI image provider response is too large", status_code=502)
                    chunks.append(chunk)
                body = b"".join(chunks)
    except AIProviderError:
        raise
    except (httpx.TimeoutException, httpx.NetworkError) as error:
        raise AIProviderError("AI image provider is temporarily unavailable", status_code=503) from error
    except (httpx.HTTPError, ImportError, ValueError) as error:
        raise AIProviderError("AI image provider request failed", status_code=502) from error

    try:
        result = json.loads(body)
    except ValueError as error:
        raise AIProviderError("AI image provider returned invalid JSON", status_code=502) from error
    images = result.get("images") if isinstance(result, dict) else None
    if not isinstance(images, dict) or set(images) != set(moods):
        raise AIProviderError("AI image provider returned an incomplete mood set", status_code=502)

    decoded: dict[str, bytes] = {}
    for mood in moods:
        encoded = images.get(mood)
        if not isinstance(encoded, str):
            raise AIProviderError("AI image provider returned invalid image data", status_code=502)
        try:
            image = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError) as error:
            raise AIProviderError("AI image provider returned invalid image data", status_code=502) from error
        try:
            validate_generated_png(image)
        except ValueError as error:
            raise AIProviderError("AI image provider returned an invalid PNG", status_code=502) from error
        decoded[mood] = image
    return decoded
