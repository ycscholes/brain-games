from __future__ import annotations

from urllib.parse import quote, unquote, urlsplit


def safe_storage_path(path: str) -> str:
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


def decode_cloudbase_file_id(file_id: str) -> str:
    if not isinstance(file_id, str) or not file_id:
        raise ValueError("invalid storage path")
    if file_id.startswith("cloud://"):
        parsed = urlsplit(file_id)
        if not parsed.netloc:
            raise ValueError("invalid storage path")
        path = unquote(parsed.path).lstrip("/")
    else:
        path = file_id
    return safe_storage_path(path)


def storage_reference_aliases(reference: str) -> tuple[str, ...]:
    aliases = [reference]
    try:
        canonical_path = decode_cloudbase_file_id(reference)
    except ValueError:
        return tuple(aliases)
    if canonical_path not in aliases:
        aliases.append(canonical_path)
    return tuple(aliases)


def encoded_object_relative_path(cloud_path: str) -> str:
    safe = safe_storage_path(cloud_path)
    encoded = "/".join(quote(part, safe="-._~") for part in safe.split("/"))
    return f"storage/objects/{encoded}"
