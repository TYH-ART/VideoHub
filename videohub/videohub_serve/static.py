from __future__ import annotations

import mimetypes
import urllib.parse
from pathlib import Path, PurePosixPath
from typing import BinaryIO

from .media import open_safe_regular_file

STATIC_MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}


def _guess_static_mime(filename: str) -> str:
    suffix = PurePosixPath(filename).suffix.lower()
    if suffix in STATIC_MIME_TYPES:
        return STATIC_MIME_TYPES[suffix]
    guessed, _ = mimetypes.guess_type(filename)
    return guessed or "application/octet-stream"


def resolve_static_web_file(
    web_root: Path,
    raw_url_path: str,
) -> tuple[BinaryIO, int, str] | None:
    if "\x00" in raw_url_path or "\\" in raw_url_path:
        return None
    decoded_path = urllib.parse.unquote(raw_url_path)
    if "\x00" in decoded_path or "\\" in decoded_path:
        return None

    if decoded_path in ("/", "/index.html"):
        opened = open_safe_regular_file(web_root, ("index.html",))
        if opened is None:
            return None
        handle, file_size = opened
        return handle, file_size, STATIC_MIME_TYPES[".html"]

    if not decoded_path.startswith("/assets/"):
        return None

    subpath = decoded_path[len("/assets/") :]
    if not subpath or subpath.endswith("/"):
        return None
    subparts = subpath.split("/")
    if any(part in ("", ".", "..") for part in subparts):
        return None

    parts = ("assets", *subparts)
    opened = open_safe_regular_file(web_root, parts)
    if opened is None:
        return None
    handle, file_size = opened
    return handle, file_size, _guess_static_mime(parts[-1])
