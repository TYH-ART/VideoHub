from __future__ import annotations

import os
import stat
from pathlib import Path, PurePosixPath
from typing import BinaryIO

from .models import ALLOWED_SOURCES, ALLOWED_VIDEO_EXTENSIONS, IndexedVideo

VIDEO_MIME_TYPES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
}


def validate_relative_video_path(
    relative_path: str,
    expected_source: str,
) -> tuple[str, ...] | None:
    if (
        not relative_path
        or "\x00" in relative_path
        or "\\" in relative_path
        or relative_path.startswith("/")
        or relative_path.endswith("/")
    ):
        return None
    parts = relative_path.split("/")
    if len(parts) < 2:
        return None
    if any(part in ("", ".", "..") for part in parts):
        return None
    top_dir = parts[0].lower()
    if top_dir not in ALLOWED_SOURCES or top_dir != expected_source:
        return None
    suffix = PurePosixPath(parts[-1]).suffix.lower()
    if suffix not in ALLOWED_VIDEO_EXTENSIONS:
        return None
    return tuple(parts)


def open_safe_regular_file(
    root_dir: Path,
    parts: tuple[str, ...],
) -> tuple[BinaryIO, int] | None:
    if not parts:
        return None
    try:
        resolved_root = root_dir.resolve(strict=True)
    except OSError:
        return None

    current = resolved_root
    last_index = len(parts) - 1
    for index, part in enumerate(parts):
        current = current / part
        try:
            st = os.lstat(current)
        except OSError:
            return None
        if stat.S_ISLNK(st.st_mode):
            return None
        if index < last_index:
            if not stat.S_ISDIR(st.st_mode):
                return None
        elif not stat.S_ISREG(st.st_mode):
            return None

    try:
        resolved_target = current.resolve(strict=True)
    except OSError:
        return None

    if (
        not resolved_target.is_relative_to(resolved_root)
        or resolved_target == resolved_root
    ):
        return None

    flags = (
        os.O_RDONLY
        | getattr(os, "O_NOFOLLOW", 0)
        | getattr(os, "O_NONBLOCK", 0)
    )
    try:
        fd = os.open(resolved_target, flags)
    except OSError:
        return None

    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            os.close(fd)
            return None
        handle = os.fdopen(fd, "rb")
    except OSError:
        os.close(fd)
        return None

    return handle, st.st_size


def resolve_playable_video(
    source_root: Path,
    indexed: IndexedVideo,
) -> tuple[BinaryIO, int, str] | None:
    for rel_path in indexed.relative_paths:
        parts = validate_relative_video_path(rel_path, indexed.item.source)
        if parts is None:
            continue
        opened = open_safe_regular_file(source_root, parts)
        if opened is None:
            continue
        handle, file_size = opened
        suffix = PurePosixPath(parts[-1]).suffix.lower()
        mime_type = VIDEO_MIME_TYPES.get(suffix)
        if mime_type is None:
            handle.close()
            continue
        return handle, file_size, mime_type
    return None
