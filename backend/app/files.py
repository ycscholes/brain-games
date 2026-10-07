from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import io
import json
import os
import tempfile
import warnings
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote, unquote, urlsplit

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_openid
from app.db import CloudDocument, CloudStorageObject, decode_cloudbase_json, get_db_session


MAX_UPLOAD_BYTES = 4 * 1024 * 1024
MAX_IMAGE_DIMENSION = 8192
MAX_IMAGE_PIXELS = 40_000_000
SIGNED_ASSET_MAX_AGE = 300
router = APIRouter(tags=["files"])


class FileDeleteBody(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    file_id: str = Field(alias="fileId", min_length=1, max_length=1600)


def _safe_storage_path(path: str) -> str:
    if not isinstance(path, str) or not path or "\\" in path or "\x00" in path:
        raise ValueError("invalid storage path")
    parts = path.split("/")
    if any(not part for part in parts):
        raise ValueError("invalid storage path")
    for part in parts:
        decoded = unquote(part)
        if decoded in (".", "..") or "/" in decoded or "\\" in decoded or "\x00" in decoded:
            raise ValueError("invalid storage path")
    return "/".join(parts)


def _decode_cloudbase_file_id(file_id: str) -> str:
    if not isinstance(file_id, str) or not file_id:
        raise ValueError("invalid storage path")
    if file_id.startswith("cloud://"):
        parsed = urlsplit(file_id)
        if not parsed.netloc:
            raise ValueError("invalid storage path")
        path = unquote(parsed.path).lstrip("/")
    else:
        path = file_id
    return _safe_storage_path(path)


def _encoded_object_relative_path(cloud_path: str) -> str:
    safe = _safe_storage_path(cloud_path)
    encoded = "/".join(quote(part, safe="-._~") for part in safe.split("/"))
    return f"storage/objects/{encoded}"


def _resolve_storage_file(settings: Any, item: CloudStorageObject) -> Path:
    expected = _encoded_object_relative_path(item.cloud_path)
    if item.relative_path != expected:
        raise ValueError("invalid storage mapping")
    root = Path(settings.data_dir).resolve()
    result = (root / item.relative_path).resolve()
    if not result.is_relative_to(root):
        raise ValueError("invalid storage mapping")
    return result


def _check_dimensions(width: int, height: int) -> None:
    if (
        width < 1
        or height < 1
        or width > MAX_IMAGE_DIMENSION
        or height > MAX_IMAGE_DIMENSION
        or width * height > MAX_IMAGE_PIXELS
    ):
        raise ValueError("image dimensions are outside the allowed range")


def _read_image_info(payload: bytes) -> tuple[str, int, int, str]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(payload)) as image:
                image_format = (image.format or "").lower()
                width, height = image.size
                _check_dimensions(width, height)
                mode = image.mode
                image.verify()
            with Image.open(io.BytesIO(payload)) as image:
                image.load()
                if image.size != (width, height):
                    raise ValueError("image dimensions changed during decode")
        if image_format not in ("png", "jpeg"):
            raise ValueError("unsupported image format")
        return image_format, width, height, mode
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
        raise ValueError("image must be a valid PNG or JPEG") from error


def validate_image(payload: bytes, *, max_bytes: int = MAX_UPLOAD_BYTES) -> dict[str, int | str]:
    if not isinstance(payload, bytes) or not payload:
        raise ValueError("image must be a valid PNG or JPEG")
    if len(payload) > max_bytes:
        raise ValueError("image exceeds the 4 MB limit")
    try:
        image_format, width, height, _ = _read_image_info(payload)
        return {"format": image_format, "width": width, "height": height}
    except (ValueError, OverflowError) as error:
        raise ValueError("image must be a valid PNG or JPEG") from error


def validate_generated_png(payload: bytes) -> dict[str, int | str]:
    info = validate_image(payload, max_bytes=8 * 1024 * 1024)
    if info["format"] != "png" or info["width"] != 768 or info["height"] != 768:
        raise ValueError("generated sprites must be 768 by 768 PNG images")
    _, _, _, mode = _read_image_info(payload)
    if mode != "RGBA":
        raise ValueError("generated sprites must use 8-bit RGBA PNG")
    return info


def _private_write(settings: Any, cloud_path: str, payload: bytes) -> tuple[Path, str]:
    relative = _encoded_object_relative_path(cloud_path)
    root = Path(settings.data_dir)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(root, 0o700)
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    parent = target.parent
    while parent != root:
        os.chmod(parent, 0o700)
        parent = parent.parent
    if target.exists():
        raise HTTPException(status_code=409, detail="file already exists")
    with tempfile.NamedTemporaryFile(prefix=".upload-", dir=target.parent, delete=False) as temporary:
        temporary_path = Path(temporary.name)
        os.chmod(temporary_path, 0o600)
        temporary.write(payload)
        temporary.flush()
        os.fsync(temporary.fileno())
    try:
        temporary_path.rename(target)
        target.chmod(0o600)
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise
    return target, relative


def _find_storage_object(session: Session, file_id: str) -> CloudStorageObject | None:
    exact = session.scalar(select(CloudStorageObject).where(CloudStorageObject.file_id == file_id))
    if exact:
        return exact
    try:
        cloud_path = _decode_cloudbase_file_id(file_id)
    except ValueError:
        return None
    return session.get(CloudStorageObject, cloud_path)


def _signed_token(settings: Any, claims: dict[str, Any]) -> str:
    payload = base64.urlsafe_b64encode(json.dumps(claims, separators=(",", ":"), sort_keys=True).encode()).rstrip(b"=")
    signature = hmac.new(settings.jwt_secret.encode(), b"brain-games-file-v1." + payload, hashlib.sha256).digest()
    encoded_signature = base64.urlsafe_b64encode(signature).rstrip(b"=")
    return payload.decode("ascii") + "." + encoded_signature.decode("ascii")


def _verify_signed_token(settings: Any, token: str) -> dict[str, Any]:
    try:
        payload_text, signature_text = token.split(".", 1)
        payload_raw = base64.urlsafe_b64decode(payload_text + "=" * (-len(payload_text) % 4))
        signature = base64.urlsafe_b64decode(signature_text + "=" * (-len(signature_text) % 4))
        expected = hmac.new(settings.jwt_secret.encode(), b"brain-games-file-v1." + payload_text.encode(), hashlib.sha256).digest()
        claims = json.loads(payload_raw)
    except (binascii.Error, ValueError, UnicodeError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=403, detail="invalid signed asset URL") from error
    if not hmac.compare_digest(signature, expected) or not isinstance(claims, dict):
        raise HTTPException(status_code=403, detail="invalid signed asset URL")
    if (
        claims.get("purpose") != "custom-pet-mood"
        or claims.get("mood") not in {"idle", "feed", "cuddle", "hungry"}
        or not isinstance(claims.get("expiresAt"), int)
    ):
        raise HTTPException(status_code=403, detail="invalid signed asset URL")
    if claims["expiresAt"] <= int(datetime.now(UTC).timestamp()):
        raise HTTPException(status_code=403, detail="signed asset URL expired")
    if not all(isinstance(claims.get(key), str) and claims[key] for key in ("ownerId", "assetId", "mood", "cloudPath")):
        raise HTTPException(status_code=403, detail="invalid signed asset URL")
    try:
        cloud_path = _safe_storage_path(claims["cloudPath"])
    except ValueError as error:
        raise HTTPException(status_code=403, detail="invalid signed asset URL") from error
    expected_prefix = f"users/{claims['ownerId']}/custom-pets/{claims['assetId']}/candidates/"
    if not cloud_path.startswith(expected_prefix) or not cloud_path.endswith(f"/{claims['mood']}.png"):
        raise HTTPException(status_code=403, detail="invalid signed asset URL")
    return claims


def create_signed_asset_url(settings: Any, *, owner_id: str, asset_id: str, mood: str, cloud_path: str) -> dict[str, Any]:
    allowed_moods = {"idle", "feed", "cuddle", "hungry"}
    if mood not in allowed_moods:
        raise ValueError("invalid custom pet mood")
    path = _safe_storage_path(cloud_path)
    expected_prefix = f"users/{owner_id}/custom-pets/{asset_id}/candidates/"
    if not path.startswith(expected_prefix) or not path.endswith(f"/{mood}.png"):
        raise ValueError("custom pet image path does not match its owner")
    expiry = int((datetime.now(UTC) + timedelta(seconds=SIGNED_ASSET_MAX_AGE)).timestamp())
    token = _signed_token(settings, {
        "purpose": "custom-pet-mood",
        "ownerId": owner_id,
        "assetId": asset_id,
        "mood": mood,
        "cloudPath": path,
        "expiresAt": expiry,
    })
    return {"url": f"{settings.public_base_url}/api/files/signed/{token}", "maxAge": SIGNED_ASSET_MAX_AGE}


def _current_task(session: Session, owner_id: str, job_id: str) -> tuple[CloudDocument, dict[str, Any]] | None:
    document = session.scalar(
        select(CloudDocument)
        .where(CloudDocument.collection_name == "custom_pet_jobs", CloudDocument.document_id == job_id)
        .with_for_update()
    )
    if not document:
        return None
    task = decode_cloudbase_json(document.payload)
    if not isinstance(task, dict) or task.get("ownerId") != owner_id:
        return None
    return document, task


def _expired_upload_intent(expires_at: Any) -> bool:
    if not isinstance(expires_at, str):
        return True
    try:
        expiry = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
    except ValueError:
        return True
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=UTC)
    return expiry.astimezone(UTC) <= datetime.now(UTC)


@router.post("/api/files/upload")
async def upload_file(
    request: Request,
    openid: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
    job_id: Annotated[str, Form(alias="jobId", min_length=1, max_length=128)],
    file: Annotated[UploadFile, File()],
) -> dict[str, str]:
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    await file.close()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="image exceeds the 4 MB limit")
    try:
        validate_image(content)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    target: Path | None = None
    digest = hashlib.sha256(content).hexdigest()
    cloud_path = ""
    try:
        with session.begin():
            found = _current_task(session, openid, job_id)
            if not found:
                raise HTTPException(status_code=404, detail="upload intent not found")
            document, task = found
            if task.get("status") != "upload_intent":
                raise HTTPException(status_code=409, detail="upload intent is no longer active")
            if _expired_upload_intent(task.get("uploadIntentExpiresAt")):
                raise HTTPException(status_code=410, detail="upload intent expired")
            cloud_path = _safe_storage_path(str(task.get("cloudPath") or ""))
            if cloud_path != f"users/{openid}/custom-pets/{job_id}/source/source.jpg":
                raise HTTPException(status_code=403, detail="upload intent path is invalid")
            if session.get(CloudStorageObject, cloud_path):
                raise HTTPException(status_code=409, detail="file already uploaded")
            settings = request.app.state.settings
            target, relative = _private_write(settings, cloud_path, content)
            session.add(CloudStorageObject(
                cloud_path=cloud_path,
                relative_path=relative,
                byte_size=len(content),
                sha256=digest,
                file_id=cloud_path,
            ))
            task["uploadedFileId"] = cloud_path
            task["sourceImageFormat"] = str(validate_image(content)["format"])
            task["sourceImageSha256"] = digest
            document.payload = task
            session.flush()
    except Exception:
        if target is not None and target.exists():
            target.unlink(missing_ok=True)
        raise
    return {"fileID": cloud_path}


@router.delete("/api/files")
def delete_file(
    payload: FileDeleteBody,
    request: Request,
    openid: Annotated[str, Depends(get_current_openid)],
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, bool]:
    stored_path: Path | None = None
    try:
        with session.begin():
            item = _find_storage_object(session, payload.file_id)
            if not item:
                return {"deleted": True}
            safe_path = _safe_storage_path(item.cloud_path)
            pieces = safe_path.split("/")
            if len(pieces) < 6 or pieces[:2] != ["users", openid] or pieces[2] != "custom-pets":
                raise HTTPException(status_code=404, detail="file not found")
            if pieces[4] != "source":
                raise HTTPException(status_code=403, detail="generated pet assets are deleted with their pet")
            found = _current_task(session, openid, pieces[3])
            if found:
                _, task = found
                if task.get("status") not in ("upload_intent", "cancelled", "failed", "deleted"):
                    raise HTTPException(status_code=409, detail="file is in use by an active task")
            stored_path = _resolve_storage_file(request.app.state.settings, item)
            session.delete(item)
            session.flush()
    except Exception:
        raise
    if stored_path:
        stored_path.unlink(missing_ok=True)
    return {"deleted": True}


@router.get("/api/files/signed/{token}")
def get_signed_asset(
    token: str,
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
) -> FileResponse:
    settings = request.app.state.settings
    claims = _verify_signed_token(settings, token)
    item = session.get(CloudStorageObject, claims["cloudPath"])
    if not item:
        raise HTTPException(status_code=404, detail="asset not found")
    try:
        path = _resolve_storage_file(settings, item)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="asset not found") from error
    if not path.is_file():
        raise HTTPException(status_code=404, detail="asset not found")
    age = max(0, min(SIGNED_ASSET_MAX_AGE, claims["expiresAt"] - int(datetime.now(UTC).timestamp())))
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": f"private, max-age={age}"})


@router.get("/assets/{asset_path:path}")
def get_public_asset(
    asset_path: str,
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
) -> FileResponse:
    try:
        cloud_path = _safe_storage_path(f"assets/{asset_path}")
    except ValueError as error:
        raise HTTPException(status_code=404, detail="asset not found") from error
    if cloud_path.split("/", 1)[0] != "assets":
        raise HTTPException(status_code=404, detail="asset not found")
    item = session.get(CloudStorageObject, cloud_path)
    if not item:
        raise HTTPException(status_code=404, detail="asset not found")
    try:
        path = _resolve_storage_file(request.app.state.settings, item)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="asset not found") from error
    if not path.is_file():
        raise HTTPException(status_code=404, detail="asset not found")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=31536000, immutable"})
