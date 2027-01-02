from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import stat
import struct
import tempfile
import threading
import urllib.parse
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

try:
    from .slideshow_support import (
        SlideshowPost,
        discover_douyin_slideshows,
        read_image_dimensions,
    )
except ImportError:
    from slideshow_support import (
        SlideshowPost,
        discover_douyin_slideshows,
        read_image_dimensions,
    )

ALLOWED_VIDEO_EXTENSIONS: frozenset[str] = frozenset({".mp4", ".mov"})
COVER_IMAGE_EXTENSIONS: tuple[str, ...] = (".jpg", ".jpeg", ".png", ".webp", ".avif")
PREFERRED_COVER_SUFFIXES: tuple[str, ...] = (
    "-cover",
    "-poster",
    "-thumb",
    "-thumbnail",
    "-封面",
)
FOLDER_COVER_NAMES: tuple[str, ...] = ("poster", "folder", "cover", "fanart")

VIDEO_MIME_TYPES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
}

DOUYIN_LINK_HOSTS: frozenset[str] = frozenset({"www.douyin.com", "douyin.com", "v.douyin.com"})
BILIBILI_LINK_HOSTS: frozenset[str] = frozenset(
    {"www.bilibili.com", "bilibili.com", "m.bilibili.com", "b23.tv"}
)
YOUTUBE_LINK_HOSTS: frozenset[str] = frozenset(
    {"www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"}
)

MAX_NFO_BYTES = 10 * 1024 * 1024
MAX_FACTS_BYTES = 128 * 1024 * 1024
MAX_MP4_BOX_COUNT = 4096
MAX_INT32 = 2_147_483_647

UNSAFE_XML_PATTERN = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
BARE_AMP_PATTERN = re.compile(
    r"&(?!(?:[A-Za-z_][A-Za-z0-9._-]*|#\d+|#x[0-9A-Fa-f]+);)"
)
KAOMOJI_LT_PATTERN = re.compile(r"<(?=\))")
ASCII_DIGITS_PATTERN = re.compile(r"^[0-9]+$")
BVID_PATTERN = re.compile(r"\b(BV1[0-9A-Za-z]{9})\b")
YOUTUBE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_BRACKET_ID_PATTERN = re.compile(r"\[([A-Za-z0-9_-]{11})\]")
HASHTAG_PATTERN = re.compile(
    r"""#([^\s#@,，。！？!?;；:："'()\[\]{}（）【】“”‘’]+)"""
)


def _is_ascii_digits(value: Any) -> bool:
    return isinstance(value, str) and bool(ASCII_DIGITS_PATTERN.fullmatch(value))


def _coerce_non_negative_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if value >= 0 else None


def _clean_str(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return value.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n").strip()


def _clean_single_line(value: Any) -> str:
    cleaned = _clean_str(value)
    if not cleaned:
        return ""
    return " ".join(part.strip() for part in cleaned.splitlines() if part.strip()).strip()


def _stable_uuid5(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, key))


def _validate_safe_relative_parts(relative_path: str) -> tuple[str, ...] | None:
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
    return tuple(parts)


def _resolve_safe_regular_path(resolved_root: Path, parts: tuple[str, ...]) -> Path | None:
    if not parts:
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
    if not resolved_target.is_relative_to(resolved_root) or resolved_target == resolved_root:
        return None
    return resolved_target


def _resolve_safe_dir_path(resolved_root: Path, parts: tuple[str, ...]) -> Path | None:
    current = resolved_root
    for part in parts:
        current = current / part
        try:
            st = os.lstat(current)
        except OSError:
            return None
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            return None
    try:
        resolved_dir = current.resolve(strict=True)
    except OSError:
        return None
    if not resolved_dir.is_relative_to(resolved_root) or resolved_dir == resolved_root:
        return None
    return resolved_dir


def _open_regular_fd(path: Path) -> int:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            os.close(fd)
            raise ValueError("Target path must be a regular file")
        return fd
    except OSError:
        os.close(fd)
        raise


def _read_regular_utf8(path: Path) -> str:
    if path.is_symlink() or not path.is_file():
        raise ValueError("Path must be an existing regular non-symlink file")
    resolved = path.resolve(strict=True)
    if resolved.is_symlink() or not resolved.is_file():
        raise ValueError("Path must be an existing regular non-symlink file")
    fd = _open_regular_fd(resolved)
    with os.fdopen(fd, "r", encoding="utf-8", errors="strict", newline="\n") as handle:
        return handle.read()


def _read_regular_bytes(path: Path, max_bytes: int) -> bytes | None:
    try:
        fd = _open_regular_fd(path)
    except (OSError, ValueError):
        return None
    try:
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(max_bytes + 1)
        if len(data) > max_bytes:
            return None
        return data
    except OSError:
        return None


def _read_box_header(
    handle: Any,
    offset: int,
    limit: int,
) -> tuple[str, int, int] | None:
    if offset + 8 > limit:
        return None
    handle.seek(offset)
    header = handle.read(8)
    if len(header) < 8:
        return None
    raw_size, raw_type = struct.unpack(">I4s", header)
    try:
        box_type = raw_type.decode("latin1")
    except UnicodeDecodeError:
        return None
    header_size = 8
    if raw_size == 1:
        if offset + 16 > limit:
            return None
        ext = handle.read(8)
        if len(ext) < 8:
            return None
        box_size = struct.unpack(">Q", ext)[0]
        header_size = 16
    elif raw_size == 0:
        box_size = limit - offset
    else:
        box_size = raw_size
    if box_size < header_size:
        return None
    box_end = offset + box_size
    if box_end > limit:
        return None
    return box_type, offset + header_size, box_end


def _iter_child_boxes(
    handle: Any,
    start: int,
    end: int,
) -> list[tuple[str, int, int]]:
    boxes: list[tuple[str, int, int]] = []
    offset = start
    for _ in range(MAX_MP4_BOX_COUNT):
        box = _read_box_header(handle, offset, end)
        if box is None:
            break
        boxes.append(box)
        if box[2] <= offset:
            break
        offset = box[2]
    return boxes


def _parse_mvhd_duration_ms(
    handle: Any,
    payload_start: int,
    box_end: int,
) -> int | None:
    available = min(32, box_end - payload_start)
    if available < 20:
        return None
    handle.seek(payload_start)
    data = handle.read(available)
    if len(data) < 20:
        return None
    version = data[0]
    if version == 0:
        timescale, duration = struct.unpack(">II", data[12:20])
    elif version == 1 and len(data) >= 32:
        timescale, duration = struct.unpack(">IQ", data[20:32])
    else:
        return None
    if timescale <= 0 or duration <= 0:
        return None
    duration_ms = round((duration * 1000) / timescale)
    if duration_ms <= 0:
        return None
    return min(duration_ms, MAX_INT32)


def _parse_tkhd_dimensions(
    handle: Any,
    payload_start: int,
    box_end: int,
) -> tuple[int, int, bool]:
    available = min(96, box_end - payload_start)
    if available < 84:
        return 0, 0, False
    handle.seek(payload_start)
    data = handle.read(available)
    if len(data) < 84:
        return 0, 0, False
    version = data[0]
    if version == 0:
        matrix = struct.unpack(">9i", data[40:76])
        raw_w, raw_h = struct.unpack(">II", data[76:84])
    elif version == 1 and len(data) >= 96:
        matrix = struct.unpack(">9i", data[52:88])
        raw_w, raw_h = struct.unpack(">II", data[88:96])
    else:
        return 0, 0, False
    width = raw_w >> 16
    height = raw_h >> 16
    rotated = matrix[0] == 0 and matrix[4] == 0 and matrix[1] != 0 and matrix[3] != 0
    if rotated:
        width, height = height, width
    return min(width, MAX_INT32), min(height, MAX_INT32), rotated


def _parse_stsd_video_dimensions(
    handle: Any,
    mdia_start: int,
    mdia_end: int,
    rotated: bool,
) -> tuple[int, int]:
    is_video_track = False
    minf_range: tuple[int, int] | None = None
    for box_type, payload_start, box_end in _iter_child_boxes(handle, mdia_start, mdia_end):
        if box_type == "hdlr" and box_end - payload_start >= 12:
            handle.seek(payload_start + 8)
            if handle.read(4) == b"vide":
                is_video_track = True
        elif box_type == "minf":
            minf_range = (payload_start, box_end)
    if not is_video_track or minf_range is None:
        return 0, 0

    stbl_range: tuple[int, int] | None = None
    for box_type, payload_start, box_end in _iter_child_boxes(handle, minf_range[0], minf_range[1]):
        if box_type == "stbl":
            stbl_range = (payload_start, box_end)
            break
    if stbl_range is None:
        return 0, 0

    for box_type, payload_start, box_end in _iter_child_boxes(handle, stbl_range[0], stbl_range[1]):
        if box_type != "stsd" or box_end - payload_start < 16:
            continue
        first_entry = _read_box_header(handle, payload_start + 8, box_end)
        if first_entry is None:
            return 0, 0
        _, entry_payload_start, entry_end = first_entry
        if entry_end - entry_payload_start < 28:
            return 0, 0
        handle.seek(entry_payload_start + 24)
        dims = handle.read(4)
        if len(dims) < 4:
            return 0, 0
        width, height = struct.unpack(">HH", dims)
        if rotated:
            width, height = height, width
        return width, height
    return 0, 0


def _read_mp4_metadata(video_path: Path) -> tuple[int | None, int, int]:
    try:
        fd = _open_regular_fd(video_path)
    except (OSError, ValueError):
        return None, 0, 0
    try:
        with os.fdopen(fd, "rb") as handle:
            file_size = os.fstat(handle.fileno()).st_size
            if file_size < 16:
                return None, 0, 0
            offset = 0
            moov_range: tuple[int, int] | None = None
            for _ in range(MAX_MP4_BOX_COUNT):
                box = _read_box_header(handle, offset, file_size)
                if box is None:
                    break
                box_type, payload_start, box_end = box
                if box_type == "moov":
                    moov_range = (payload_start, box_end)
                    break
                if box_end <= offset:
                    break
                offset = box_end
            if moov_range is None:
                return None, 0, 0

            duration_ms: int | None = None
            trak_ranges: list[tuple[int, int]] = []
            for box_type, payload_start, box_end in _iter_child_boxes(
                handle, moov_range[0], moov_range[1]
            ):
                if box_type == "mvhd" and duration_ms is None:
                    duration_ms = _parse_mvhd_duration_ms(handle, payload_start, box_end)
                elif box_type == "trak":
                    trak_ranges.append((payload_start, box_end))

            width = 0
            height = 0
            for trak_start, trak_end in trak_ranges:
                tkhd_dims: tuple[int, int, bool] | None = None
                mdia_range: tuple[int, int] | None = None
                for box_type, payload_start, box_end in _iter_child_boxes(
                    handle, trak_start, trak_end
                ):
                    if box_type == "tkhd" and tkhd_dims is None:
                        tkhd_dims = _parse_tkhd_dimensions(handle, payload_start, box_end)
                    elif box_type == "mdia" and mdia_range is None:
                        mdia_range = (payload_start, box_end)
                if tkhd_dims is not None and tkhd_dims[0] > 0 and tkhd_dims[1] > 0:
                    width, height = tkhd_dims[0], tkhd_dims[1]
                    break
                if mdia_range is not None:
                    rotated = tkhd_dims[2] if tkhd_dims is not None else False
                    stsd_w, stsd_h = _parse_stsd_video_dimensions(
                        handle, mdia_range[0], mdia_range[1], rotated
                    )
                    if stsd_w > 0 and stsd_h > 0:
                        width, height = stsd_w, stsd_h
                        break

            return duration_ms, width, height
    except OSError:
        return None, 0, 0


def _parse_iso_datetime(raw_value: Any) -> datetime | None:
    if not isinstance(raw_value, str):
        return None
    cleaned = raw_value.strip()
    if not cleaned:
        return None
    candidate = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError:
        try:
            parsed = datetime.strptime(cleaned, "%Y/%m/%d")
        except ValueError:
            return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _format_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _extract_douyin_live_post_id_and_seq(
    payload: dict[str, Any],
    chosen_parts: tuple[str, ...],
) -> tuple[int | None, int]:
    post_id: int | None = None
    seq = 0
    raw_id = payload.get("id")
    if isinstance(raw_id, str):
        id_parts = raw_id.strip().split(":")
        if len(id_parts) >= 2 and _is_ascii_digits(id_parts[1]):
            post_id = int(id_parts[1])
        if len(id_parts) >= 3 and _is_ascii_digits(id_parts[2]):
            seq = int(id_parts[2])
    if post_id is None:
        source_id = payload.get("source_id")
        if _is_ascii_digits(source_id):
            post_id = int(source_id)
    if post_id is None and len(chosen_parts) >= 2 and _is_ascii_digits(chosen_parts[-2]):
        post_id = int(chosen_parts[-2])
    return post_id, seq


def _extract_timestamps(
    payload: dict[str, Any],
    video_path: Path,
    nfo_published: str | None = None,
) -> tuple[datetime, datetime, str]:
    try:
        st = os.stat(video_path)
        mtime_dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
    except OSError:
        mtime_dt = datetime.fromtimestamp(0, tz=timezone.utc)

    create_time = payload.get("create_time")
    if isinstance(create_time, (int, float)) and not isinstance(create_time, bool) and create_time >= 0:
        try:
            dt = datetime.fromtimestamp(create_time, tz=timezone.utc)
            return dt, mtime_dt, _format_iso_utc(dt)
        except (OSError, OverflowError, ValueError):
            pass

    published_dt = _parse_iso_datetime(payload.get("published_at"))
    if published_dt is not None:
        return published_dt, mtime_dt, _format_iso_utc(published_dt)

    if nfo_published:
        nfo_dt = _parse_iso_datetime(nfo_published)
        if nfo_dt is not None:
            return nfo_dt, mtime_dt, _format_iso_utc(nfo_dt)

    return mtime_dt, mtime_dt, ""


def _extract_relative_paths(payload: dict[str, Any]) -> list[str]:
    candidates: list[str] = []
    raw_list = payload.get("relative_paths")
    if isinstance(raw_list, list):
        for item in raw_list:
            if isinstance(item, str) and item and item not in candidates:
                candidates.append(item)
    raw_single = payload.get("relative_path")
    if isinstance(raw_single, str) and raw_single and raw_single not in candidates:
        candidates.append(raw_single)
    return candidates


def _is_douyin_bookmarked_path(relative_path: str) -> bool:
    parts = PurePosixPath(relative_path).parts
    return "收藏" in parts


def _is_douyin_liked_path(relative_path: str) -> bool:
    parts = PurePosixPath(relative_path).parts
    return "点赞" in parts


def _order_douyin_paths(relative_paths: list[str], prefer_bookmarked: bool) -> list[str]:
    if not prefer_bookmarked:
        return list(relative_paths)
    bookmarked = [p for p in relative_paths if _is_douyin_bookmarked_path(p)]
    others = [p for p in relative_paths if not _is_douyin_bookmarked_path(p)]
    return bookmarked + others


def _resolve_douyin_live_cover(
    resolved_root: Path,
    video_rel_parts: tuple[str, ...],
) -> Path | None:
    parent_parts = video_rel_parts[:-1]
    parent_dir = _resolve_safe_dir_path(resolved_root, parent_parts)
    if parent_dir is None:
        return None
    stem = PurePosixPath(video_rel_parts[-1]).stem
    direct = _resolve_safe_regular_path(resolved_root, parent_parts + (f"{stem}.jpg",))
    if direct is not None:
        return direct
    target_lower = f"{stem}.jpg".lower()
    try:
        entries = sorted(parent_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return None
    for entry in entries:
        if entry.name.startswith("._") or entry.is_symlink():
            continue
        if entry.name.lower() == target_lower:
            resolved = _resolve_safe_regular_path(resolved_root, parent_parts + (entry.name,))
            if resolved is not None:
                return resolved
    return None


def _resolve_douyin_cover(
    resolved_root: Path,
    relative_paths: list[str],
    source_id: str | None,
) -> Path | None:
    for rel_path in relative_paths:
        parts = _validate_safe_relative_parts(rel_path)
        if parts is None:
            continue
        stem = source_id if _is_ascii_digits(source_id) else PurePosixPath(parts[-1]).stem
        if "视频" in parts:
            video_idx = len(parts) - 1 - parts[::-1].index("视频")
            base_parts = parts[:video_idx] + ("封面",)
            tail_parts = parts[video_idx + 1 : -1]
            cover_candidates: list[tuple[str, ...]] = []
            if tail_parts:
                cover_candidates.append(base_parts + tail_parts + (f"{stem}.jpg",))
            cover_candidates.append(base_parts + (f"{stem}.jpg",))
            for ext in COVER_IMAGE_EXTENSIONS[1:]:
                if tail_parts:
                    cover_candidates.append(base_parts + tail_parts + (f"{stem}{ext}",))
                cover_candidates.append(base_parts + (f"{stem}{ext}",))
            for candidate_parts in cover_candidates:
                resolved = _resolve_safe_regular_path(resolved_root, candidate_parts)
                if resolved is not None:
                    return resolved
    return None


def _repair_nfo_xml_in_memory(raw_text: str) -> str:
    repaired = BARE_AMP_PATTERN.sub("&amp;", raw_text)
    return KAOMOJI_LT_PATTERN.sub("&lt;", repaired)


def _iter_non_actor_thumbs(element: ET.Element) -> list[str]:
    thumbs: list[str] = []
    for child in element:
        if child.tag == "actor":
            continue
        if child.tag == "thumb":
            if child.text and child.text.strip():
                thumbs.append(child.text.strip())
            continue
        thumbs.extend(_iter_non_actor_thumbs(child))
    return thumbs


def _normalize_https_url(
    raw_url: str,
    allowed_hosts: frozenset[str] | None = None,
) -> str | None:
    cleaned = raw_url.strip()
    if not cleaned or any(ch.isspace() for ch in cleaned):
        return None
    parsed = urllib.parse.urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if scheme not in ("http", "https") or not parsed.netloc or not host:
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if allowed_hosts is not None and host not in allowed_hosts:
        return None
    return urllib.parse.urlunsplit(
        ("https", parsed.netloc, parsed.path, parsed.query, parsed.fragment)
    )


def _find_bilibili_nfo_candidates(
    resolved_root: Path,
    video_rel_parts: tuple[str, ...],
) -> list[Path]:
    parent_parts = video_rel_parts[:-1]
    stem = PurePosixPath(video_rel_parts[-1]).stem
    candidate_dirs = (
        parent_parts,
        parent_parts + ("yuanshuju",),
        parent_parts + ("yaunshuju",),
    )
    candidate_names = (f"{stem}.元数据.nfo", f"{stem}.nfo")
    matches: list[Path] = []
    seen: set[Path] = set()
    for dir_parts in candidate_dirs:
        if _resolve_safe_dir_path(resolved_root, dir_parts) is None:
            continue
        for name in candidate_names:
            resolved = _resolve_safe_regular_path(resolved_root, dir_parts + (name,))
            if resolved is not None and resolved not in seen:
                seen.add(resolved)
                matches.append(resolved)
    return matches


def _extract_bilibili_nfo_metadata(
    resolved_root: Path,
    nfo_rel_path: Any,
    video_rel_parts: tuple[str, ...],
) -> tuple[str | None, str | None, str | None]:
    nfo_file: Path | None = None
    if isinstance(nfo_rel_path, str) and nfo_rel_path:
        nfo_parts = _validate_safe_relative_parts(nfo_rel_path)
        if nfo_parts is not None:
            nfo_file = _resolve_safe_regular_path(resolved_root, nfo_parts)
    if nfo_file is None:
        candidates = _find_bilibili_nfo_candidates(resolved_root, video_rel_parts)
        if len(candidates) == 1:
            nfo_file = candidates[0]
    if nfo_file is None:
        return None, None, None

    raw_bytes = _read_regular_bytes(nfo_file, MAX_NFO_BYTES)
    if not raw_bytes:
        return None, None, None
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None, None, None
    if UNSAFE_XML_PATTERN.search(text):
        return None, None, None
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        try:
            root = ET.fromstring(_repair_nfo_xml_in_memory(text))
        except ET.ParseError:
            return None, None, None

    cover_url: str | None = None
    for candidate in _iter_non_actor_thumbs(root):
        normalized = _normalize_https_url(candidate)
        if normalized is not None:
            cover_url = normalized
            break

    source_link: str | None = None
    for tag_name in ("url", "website", "source", "bvid", "uniqueid", "id"):
        for element in root.findall(f".//{tag_name}"):
            if element.text and element.text.strip():
                raw_text = element.text.strip()
                normalized_link = _normalize_https_url(raw_text, BILIBILI_LINK_HOSTS)
                if normalized_link is not None:
                    source_link = normalized_link
                    break
                bvid_match = BVID_PATTERN.search(raw_text)
                if bvid_match is not None:
                    source_link = f"https://www.bilibili.com/video/{bvid_match.group(1)}"
                    break
        if source_link is not None:
            break

    nfo_published: str | None = None
    for date_tag in ("premiered", "aired", "releasedate"):
        raw_date = root.findtext(date_tag)
        if raw_date and raw_date.strip():
            nfo_published = raw_date.strip()
            break

    return cover_url, source_link, nfo_published


def _resolve_same_or_dash_in_dir(
    resolved_root: Path,
    dir_parts: tuple[str, ...],
    stem: str,
) -> Path | None:
    target_dir = _resolve_safe_dir_path(resolved_root, dir_parts)
    if target_dir is None:
        return None

    for ext in COVER_IMAGE_EXTENSIONS:
        resolved = _resolve_safe_regular_path(resolved_root, dir_parts + (f"{stem}{ext}",))
        if resolved is not None:
            return resolved

    try:
        dir_entries = sorted(target_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return None

    exact_matches: list[tuple[int, str, Path]] = []
    dash_matches: list[tuple[int, int, str, Path]] = []
    stem_lower = stem.lower()

    for entry in dir_entries:
        name = entry.name
        if name.startswith("._") or entry.is_symlink():
            continue
        suffix_lower = entry.suffix.lower()
        if suffix_lower not in COVER_IMAGE_EXTENSIONS:
            continue
        entry_stem_lower = entry.stem.lower()
        ext_rank = COVER_IMAGE_EXTENSIONS.index(suffix_lower)
        resolved = _resolve_safe_regular_path(resolved_root, dir_parts + (name,))
        if resolved is None:
            continue
        if entry_stem_lower == stem_lower:
            exact_matches.append((ext_rank, name.lower(), resolved))
        elif entry_stem_lower.startswith(f"{stem_lower}-"):
            rest = entry_stem_lower[len(stem_lower) :]
            suffix_rank = len(PREFERRED_COVER_SUFFIXES)
            for idx, preferred in enumerate(PREFERRED_COVER_SUFFIXES):
                if rest == preferred:
                    suffix_rank = idx
                    break
            dash_matches.append((suffix_rank, ext_rank, name.lower(), resolved))

    if exact_matches:
        exact_matches.sort(key=lambda item: (item[0], item[1]))
        return exact_matches[0][2]
    if dash_matches:
        dash_matches.sort(key=lambda item: (item[0], item[1], item[2]))
        return dash_matches[0][3]
    return None


def _resolve_folder_cover_in_dir(
    resolved_root: Path,
    dir_parts: tuple[str, ...],
) -> Path | None:
    target_dir = _resolve_safe_dir_path(resolved_root, dir_parts)
    if target_dir is None:
        return None

    for base_name in FOLDER_COVER_NAMES:
        for ext in COVER_IMAGE_EXTENSIONS:
            resolved = _resolve_safe_regular_path(resolved_root, dir_parts + (f"{base_name}{ext}",))
            if resolved is not None:
                return resolved

    try:
        dir_entries = sorted(target_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return None

    matches: list[tuple[int, int, str, Path]] = []
    for entry in dir_entries:
        name = entry.name
        if name.startswith("._") or entry.is_symlink():
            continue
        suffix_lower = entry.suffix.lower()
        if suffix_lower not in COVER_IMAGE_EXTENSIONS:
            continue
        stem_lower = entry.stem.lower()
        if stem_lower not in FOLDER_COVER_NAMES:
            continue
        resolved = _resolve_safe_regular_path(resolved_root, dir_parts + (name,))
        if resolved is None:
            continue
        matches.append(
            (
                FOLDER_COVER_NAMES.index(stem_lower),
                COVER_IMAGE_EXTENSIONS.index(suffix_lower),
                name.lower(),
                resolved,
            )
        )
    if matches:
        matches.sort(key=lambda item: (item[0], item[1], item[2]))
        return matches[0][3]
    return None


def _resolve_same_or_dash_cover(
    resolved_root: Path,
    video_rel_parts: tuple[str, ...],
    allow_folder_cover: bool = False,
    allow_meta_subdirs: bool = False,
) -> Path | None:
    parent_parts = video_rel_parts[:-1]
    stem = PurePosixPath(video_rel_parts[-1]).stem

    direct = _resolve_same_or_dash_in_dir(resolved_root, parent_parts, stem)
    if direct is not None:
        return direct

    if allow_meta_subdirs:
        for meta_dir in ("yuanshuju", "yaunshuju"):
            meta_cover = _resolve_same_or_dash_in_dir(
                resolved_root, parent_parts + (meta_dir,), stem
            )
            if meta_cover is not None:
                return meta_cover

    if allow_folder_cover:
        folder_cover = _resolve_folder_cover_in_dir(resolved_root, parent_parts)
        if folder_cover is not None:
            return folder_cover
        if len(parent_parts) >= 2:
            parent_cover = _resolve_folder_cover_in_dir(resolved_root, parent_parts[:-1])
            if parent_cover is not None:
                return parent_cover

    return None


def _resolve_source_link(
    source: str,
    payload: dict[str, Any],
    source_id: Any,
    chosen_parts: tuple[str, ...],
    nfo_link: str | None = None,
) -> str:
    explicit_candidates = (payload.get("url"), payload.get("source_url"), payload.get("link"))

    if source == "douyin":
        for raw in explicit_candidates:
            if isinstance(raw, str):
                normalized = _normalize_https_url(raw, DOUYIN_LINK_HOSTS)
                if normalized is not None:
                    return normalized
        if _is_ascii_digits(source_id):
            return f"https://www.douyin.com/video/{source_id}"
        return ""

    if source == "douyin_live":
        for raw in explicit_candidates:
            if isinstance(raw, str):
                normalized = _normalize_https_url(raw, DOUYIN_LINK_HOSTS)
                if normalized is not None:
                    return normalized
        post_id, _ = _extract_douyin_live_post_id_and_seq(payload, chosen_parts)
        if post_id is not None:
            return f"https://www.douyin.com/note/{post_id}"
        return ""

    if source == "bilibili":
        for raw in explicit_candidates:
            if isinstance(raw, str):
                normalized = _normalize_https_url(raw, BILIBILI_LINK_HOSTS)
                if normalized is not None:
                    return normalized
        if nfo_link:
            return nfo_link
        for text in (source_id, chosen_parts[-1]):
            if isinstance(text, str):
                bvid_match = BVID_PATTERN.search(text)
                if bvid_match is not None:
                    return f"https://www.bilibili.com/video/{bvid_match.group(1)}"
        return ""

    if source == "youtube":
        for raw in explicit_candidates:
            if isinstance(raw, str):
                normalized = _normalize_https_url(raw, YOUTUBE_LINK_HOSTS)
                if normalized is not None:
                    return normalized
        if isinstance(source_id, str) and YOUTUBE_ID_PATTERN.fullmatch(source_id):
            return f"https://www.youtube.com/watch?v={source_id}"
        stem = PurePosixPath(chosen_parts[-1]).stem
        bracket_match = YOUTUBE_BRACKET_ID_PATTERN.search(stem)
        if bracket_match is not None:
            return f"https://www.youtube.com/watch?v={bracket_match.group(1)}"
        return ""

    return ""


def _resolve_kind(source: str, payload: dict[str, Any]) -> str:
    if source == "movie":
        return "movie"
    if source == "series":
        return "series"
    if source == "douyin_live":
        return "live"
    raw_kind = _clean_single_line(payload.get("kind")).lower()
    if raw_kind and raw_kind not in ("movie", "series"):
        return raw_kind
    return "video"


def _resolve_payload_author(
    source: str,
    payload: dict[str, Any],
    chosen_parts: tuple[str, ...] = (),
) -> str:
    author = _clean_single_line(payload.get("author"))
    if author:
        return author
    raw_authors = payload.get("authors")
    if isinstance(raw_authors, list):
        for candidate in raw_authors:
            cleaned = _clean_single_line(candidate)
            if cleaned:
                return cleaned
    if source == "local" and len(chosen_parts) >= 3 and chosen_parts[0] == "作品":
        return _clean_single_line(chosen_parts[1])
    return ""


def _format_exif_description(
    payload: dict[str, Any],
    resolved_author: str | None = None,
    fallback_title: str = "",
) -> str:
    author = _clean_single_line(resolved_author) if resolved_author is not None else _resolve_payload_author("", payload)
    title = _clean_str(payload.get("title"))
    description = _clean_str(payload.get("description"))
    heading = title if title else (description if description else _clean_str(fallback_title))
    if author and heading:
        if heading == f"@{author}" or heading.startswith(f"@{author}\n"):
            return heading
        return f"@{author}\n{heading}"
    if author:
        return f"@{author}"
    return heading


def _format_caption(payload: dict[str, Any], fallback_title: str = "") -> str:
    description = _clean_str(payload.get("description"))
    if description:
        return description
    title = _clean_str(payload.get("title"))
    if title:
        return title
    return _clean_str(fallback_title)


def _build_tags_dto(
    raw_tags: Any,
    created_at_iso: str,
    updated_at_iso: str,
) -> list[dict[str, Any]]:
    if not isinstance(raw_tags, list):
        return []
    seen: set[str] = set()
    result: list[dict[str, Any]] = []
    for raw_tag in raw_tags:
        cleaned = _clean_single_line(raw_tag)
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        result.append(
            {
                "id": _stable_uuid5(f"videohub:tag:{cleaned}"),
                "name": cleaned,
                "value": cleaned,
                "createdAt": created_at_iso,
                "updatedAt": updated_at_iso,
            }
        )
    return result


def _is_bilibili_favorite_dir(relative_path: str) -> bool:
    dir_parts = PurePosixPath(relative_path).parts[:-1]
    return any("收藏夹" in part for part in dir_parts)


def _extract_hashtags(text: str) -> list[str]:
    if not text:
        return []
    seen: set[str] = set()
    tags: list[str] = []
    for match in HASHTAG_PATTERN.finditer(text):
        tag = match.group(1).strip()
        if tag and tag not in seen:
            seen.add(tag)
            tags.append(tag)
    return tags


def _first_non_empty_line(text: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped
    return ""


def _load_douyin_facts(
    resolved_root: Path,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]], dict[str, dict[str, Any]], dict[str, str]]:
    facts_path = _resolve_safe_regular_path(
        resolved_root,
        ("douyin", "douyin", "data", ".appdata", "facts.json"),
    )
    if facts_path is None:
        return {}, {}, {}, {}
    raw_bytes = _read_regular_bytes(facts_path, MAX_FACTS_BYTES)
    if not raw_bytes:
        return {}, {}, {}, {}
    try:
        parsed = json.loads(raw_bytes.decode("utf-8", errors="strict"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {}, {}, {}, {}
    if not isinstance(parsed, dict):
        return {}, {}, {}, {}
    videos = parsed.get("videos")
    slideshows = parsed.get("slideshows")
    authors = parsed.get("authors")
    video_descriptions = parsed.get("videoDescriptions")
    return (
        videos if isinstance(videos, dict) else {},
        slideshows if isinstance(slideshows, dict) else {},
        authors if isinstance(authors, dict) else {},
        video_descriptions if isinstance(video_descriptions, dict) else {},
    )


def _copy_asset_dict(asset: dict[str, Any]) -> dict[str, Any]:
    copied = dict(asset)
    if isinstance(asset.get("exifInfo"), dict):
        copied["exifInfo"] = dict(asset["exifInfo"])
    if isinstance(asset.get("tags"), list):
        copied["tags"] = [dict(tag) if isinstance(tag, dict) else tag for tag in asset["tags"]]
    if isinstance(asset.get("people"), list):
        copied["people"] = [dict(person) if isinstance(person, dict) else person for person in asset["people"]]
    if isinstance(asset.get("videohub"), dict):
        vh = dict(asset["videohub"])
        if isinstance(vh.get("slides"), list):
            vh["slides"] = [dict(slide) if isinstance(slide, dict) else slide for slide in vh["slides"]]
        if isinstance(vh.get("legacyIds"), list):
            vh["legacyIds"] = list(vh["legacyIds"])
        copied["videohub"] = vh
    return copied


class Catalog:
    def __init__(
        self,
        index: Path,
        root: Path,
        owner_id: str,
        state: Path,
    ) -> None:
        self._index_path = Path(index)
        self._root_path = Path(root)
        self._owner_id = str(owner_id).strip()
        if not self._owner_id:
            raise ValueError("owner_id must not be empty")
        self._state_path = Path(state)
        self._lock = threading.Lock()

        if self._root_path.is_symlink() or not self._root_path.is_dir():
            raise ValueError("root must be an existing non-symlink directory")
        self._resolved_root = self._root_path.resolve(strict=True)
        if self._resolved_root.is_symlink() or not self._resolved_root.is_dir():
            raise ValueError("root must be an existing non-symlink directory")

        self._validate_state_path()
        self._favorite_overrides = self._load_state()

        self.assets: list[dict[str, Any]] = []
        self.paths: dict[str, Path] = {}
        self.covers: dict[str, Path | str] = {}
        self.slides: dict[str, dict[str, Path]] = {}
        self._assets_by_id: dict[str, dict[str, Any]] = {}

        self._load_catalog()

    def _validate_state_path(self) -> None:
        if self._state_path.is_symlink():
            raise ValueError("state path must not be a symlink")
        if self._state_path.exists() and not self._state_path.is_file():
            raise ValueError("state path must be a regular file")
        parent = self._state_path.parent
        if parent.is_symlink():
            raise ValueError("state parent directory must not be a symlink")
        resolved_parent = parent.resolve()
        resolved_state = resolved_parent / self._state_path.name
        if resolved_state.is_relative_to(self._resolved_root):
            raise ValueError("state path must be outside root directory")

    def _load_state(self) -> dict[str, bool]:
        if not self._state_path.exists():
            return {}
        raw_text = _read_regular_utf8(self._state_path)
        if not raw_text.strip():
            return {}
        parsed = json.loads(raw_text)
        if not isinstance(parsed, dict):
            raise ValueError("state JSON must be an object")
        raw_favorites = parsed.get("favorites")
        if raw_favorites is None:
            return {}
        if not isinstance(raw_favorites, dict):
            raise ValueError("state favorites must be an object")
        overrides: dict[str, bool] = {}
        for key, val in raw_favorites.items():
            if isinstance(key, str) and isinstance(val, bool):
                overrides[key] = val
        return overrides

    def _persist_state_atomic(self, overrides: dict[str, bool]) -> None:
        self._validate_state_path()
        parent = self._state_path.parent
        parent.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(
            {"favorites": dict(sorted(overrides.items()))},
            ensure_ascii=False,
            indent=2,
        )
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=parent,
                prefix=f".{self._state_path.name}.",
                suffix=".tmp",
                delete=False,
                newline="\n",
            ) as handle:
                tmp_path = handle.name
                handle.write(payload)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, self._state_path)
            tmp_path = None
        finally:
            if tmp_path is not None:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    def _load_catalog(self) -> None:
        raw_index = _read_regular_utf8(self._index_path)
        facts_videos, facts_slideshows, facts_authors, facts_descriptions = _load_douyin_facts(
            self._resolved_root
        )
        sortable_entries: list[
            tuple[
                int,
                float,
                str,
                str,
                dict[str, Any],
                Path | None,
                Path | str | None,
                dict[str, Path] | None,
            ]
        ] = []
        seen_ids: set[str] = set()
        seen_real_paths: set[Path] = set()
        legacy_ids_by_post: dict[str, list[str]] = {}

        for line_number, raw_line in enumerate(raw_index.split("\n"), start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            try:
                payload = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSONL syntax at line {line_number}") from exc
            if not isinstance(payload, dict):
                raise ValueError(f"Invalid JSONL object at line {line_number}")

            source = payload.get("source")
            if not isinstance(source, str) or not source:
                continue

            raw_rel_paths = _extract_relative_paths(payload)

            if source == "douyin_live":
                raw_record_id = payload.get("id")
                post_id_val: int | None = None
                if raw_rel_paths:
                    parts_hint = _validate_safe_relative_parts(raw_rel_paths[0]) or ()
                    post_id_val, _ = _extract_douyin_live_post_id_and_seq(payload, parts_hint)
                else:
                    post_id_val, _ = _extract_douyin_live_post_id_and_seq(payload, ())
                if post_id_val is not None and isinstance(raw_record_id, str) and raw_record_id.strip():
                    legacy_uuid = _stable_uuid5(f"videohub:asset:{raw_record_id.strip()}")
                    bucket_list = legacy_ids_by_post.setdefault(str(post_id_val), [])
                    if legacy_uuid not in bucket_list:
                        bucket_list.append(legacy_uuid)
                continue

            if not raw_rel_paths:
                continue

            source_id = payload.get("source_id")
            dir_sources_raw = payload.get("dir_sources")
            dir_sources = (
                [s for s in dir_sources_raw if isinstance(s, str)]
                if isinstance(dir_sources_raw, list)
                else []
            )

            has_bookmarked_dir = (
                bool(payload.get("bookmarked_in_dir"))
                or "收藏" in dir_sources
                or any(_is_douyin_bookmarked_path(p) for p in raw_rel_paths)
            )
            has_liked_dir = (
                bool(payload.get("liked_in_dir"))
                or "点赞" in dir_sources
                or any(_is_douyin_liked_path(p) for p in raw_rel_paths)
            )

            ordered_rel_paths = (
                _order_douyin_paths(raw_rel_paths, prefer_bookmarked=has_bookmarked_dir)
                if source == "douyin"
                else raw_rel_paths
            )

            chosen_rel_path: str | None = None
            chosen_parts: tuple[str, ...] | None = None
            chosen_real_path: Path | None = None
            for rel_path in ordered_rel_paths:
                parts = _validate_safe_relative_parts(rel_path)
                if parts is None:
                    continue
                suffix = PurePosixPath(parts[-1]).suffix.lower()
                if suffix not in ALLOWED_VIDEO_EXTENSIONS:
                    continue
                real_path = _resolve_safe_regular_path(self._resolved_root, parts)
                if real_path is not None:
                    chosen_rel_path = rel_path
                    chosen_parts = parts
                    chosen_real_path = real_path
                    break

            if chosen_rel_path is None or chosen_parts is None or chosen_real_path is None:
                continue
            if chosen_real_path in seen_real_paths:
                continue

            raw_record_id = payload.get("id")
            if isinstance(raw_record_id, str) and raw_record_id.strip():
                stable_key = f"videohub:asset:{raw_record_id.strip()}"
            elif source == "douyin" and _is_ascii_digits(source_id):
                stable_key = f"videohub:asset:douyin:{source_id}"
            else:
                stable_key = f"videohub:asset:{source}:{chosen_rel_path}"

            asset_id = _stable_uuid5(stable_key)
            if asset_id in seen_ids:
                continue
            seen_ids.add(asset_id)
            seen_real_paths.add(chosen_real_path)

            if source == "douyin":
                bucket = (
                    "bookmarked"
                    if has_bookmarked_dir
                    else ("liked" if has_liked_dir else "liked")
                )
                if _is_ascii_digits(source_id):
                    file_stem = str(source_id)
                else:
                    file_stem = PurePosixPath(chosen_parts[-1]).stem
                original_path = f"/videohub/douyin/{bucket}/{file_stem}.mp4"
                original_file_name = f"{file_stem}.mp4"
            else:
                original_path = f"/videohub/{chosen_rel_path}"
                original_file_name = chosen_parts[-1]

            cover: Path | str | None = None
            nfo_link: str | None = None
            nfo_published: str | None = None
            if source == "douyin":
                cover = _resolve_douyin_cover(
                    self._resolved_root,
                    ordered_rel_paths,
                    source_id if isinstance(source_id, str) else None,
                )
            elif source == "bilibili":
                cover, nfo_link, nfo_published = _extract_bilibili_nfo_metadata(
                    self._resolved_root,
                    payload.get("nfo_path"),
                    chosen_parts,
                )
                if cover is None:
                    cover = _resolve_same_or_dash_cover(
                        self._resolved_root,
                        chosen_parts,
                        allow_folder_cover=True,
                        allow_meta_subdirs=True,
                    )
            elif source in ("movie", "series"):
                cover = _resolve_same_or_dash_cover(
                    self._resolved_root,
                    chosen_parts,
                    allow_folder_cover=True,
                )
            elif source in ("aigc", "youtube", "local"):
                cover = _resolve_same_or_dash_cover(self._resolved_root, chosen_parts)

            created_dt, modified_dt, published_iso = _extract_timestamps(
                payload,
                chosen_real_path,
                nfo_published=nfo_published,
            )
            created_iso = _format_iso_utc(created_dt)
            modified_iso = _format_iso_utc(modified_dt)

            try:
                file_size = os.stat(chosen_real_path).st_size
            except OSError:
                raw_size = payload.get("file_size")
                file_size = raw_size if isinstance(raw_size, int) and raw_size >= 0 else 0

            duration_ms, media_width, media_height = _read_mp4_metadata(chosen_real_path)

            if source == "douyin":
                platform_bookmarked = bool(
                    has_bookmarked_dir
                    or payload.get("is_bookmarked")
                    or payload.get("bookmarked_in_db")
                )
                platform_liked = bool(
                    has_liked_dir
                    or payload.get("is_liked")
                    or payload.get("liked_in_db")
                )
            elif source == "bilibili":
                platform_bookmarked = bool(
                    any(_is_bilibili_favorite_dir(rel_path) for rel_path in ordered_rel_paths)
                    or payload.get("is_bookmarked")
                    or payload.get("bookmarked_in_dir")
                    or payload.get("bookmarked_in_db")
                )
                platform_liked = bool(
                    payload.get("is_liked")
                    or payload.get("liked_in_dir")
                    or payload.get("liked_in_db")
                )
            else:
                platform_bookmarked = bool(
                    payload.get("is_bookmarked")
                    or payload.get("bookmarked_in_dir")
                    or payload.get("bookmarked_in_db")
                )
                platform_liked = bool(
                    payload.get("is_liked")
                    or payload.get("liked_in_dir")
                    or payload.get("liked_in_db")
                )

            effective_favorite = self._favorite_overrides.get(asset_id, False)

            likes_count = _coerce_non_negative_int(payload.get("like_count"))
            if likes_count is None:
                likes_count = _coerce_non_negative_int(payload.get("likes"))
            if likes_count is None:
                likes_count = _coerce_non_negative_int(payload.get("digg_count"))

            collects_count: int | None = None
            for collect_key in (
                "collect_count",
                "collects",
                "favorite_count",
                "bookmark_count",
            ):
                collects_count = _coerce_non_negative_int(payload.get(collect_key))
                if collects_count is not None:
                    break

            if source == "douyin" and _is_ascii_digits(source_id):
                video_fact = facts_videos.get(str(source_id))
                if isinstance(video_fact, dict) and collects_count is None:
                    collects_count = _coerce_non_negative_int(video_fact.get("collectCount"))

            resolved_author = _resolve_payload_author(source, payload, chosen_parts)
            fallback_title = PurePosixPath(chosen_parts[-1]).stem if source == "local" else ""
            source_link = _resolve_source_link(
                source=source,
                payload=payload,
                source_id=source_id,
                chosen_parts=chosen_parts,
                nfo_link=nfo_link,
            )
            caption = _format_caption(payload, fallback_title=fallback_title)
            kind = _resolve_kind(source, payload)

            mime_type = VIDEO_MIME_TYPES.get(
                PurePosixPath(chosen_parts[-1]).suffix.lower(),
                "video/mp4",
            )
            checksum = base64.b64encode(
                hashlib.sha1(original_path.encode("utf-8")).digest()
            ).decode("ascii")
            exif_description = _format_exif_description(
                payload,
                resolved_author=resolved_author,
                fallback_title=fallback_title,
            )
            tags = _build_tags_dto(payload.get("tags"), created_iso, modified_iso)

            asset_dto: dict[str, Any] = {
                "id": asset_id,
                "type": "VIDEO",
                "thumbhash": None,
                "originalMimeType": mime_type,
                "localDateTime": created_iso,
                "duration": duration_ms,
                "livePhotoVideoId": None,
                "hasMetadata": True,
                "width": media_width if media_width > 0 else None,
                "height": media_height if media_height > 0 else None,
                "createdAt": created_iso,
                "ownerId": self._owner_id,
                "libraryId": None,
                "originalPath": original_path,
                "originalFileName": original_file_name,
                "fileCreatedAt": created_iso,
                "fileModifiedAt": modified_iso,
                "updatedAt": modified_iso,
                "isFavorite": effective_favorite,
                "isArchived": False,
                "isTrashed": False,
                "isOffline": False,
                "visibility": "timeline",
                "exifInfo": {
                    "make": None,
                    "model": None,
                    "exifImageWidth": media_width if media_width > 0 else None,
                    "exifImageHeight": media_height if media_height > 0 else None,
                    "fileSizeInByte": file_size,
                    "orientation": None,
                    "dateTimeOriginal": created_iso,
                    "modifyDate": modified_iso,
                    "timeZone": "UTC",
                    "lensModel": None,
                    "fNumber": None,
                    "focalLength": None,
                    "iso": None,
                    "exposureTime": None,
                    "latitude": None,
                    "longitude": None,
                    "city": None,
                    "state": None,
                    "country": None,
                    "description": exif_description,
                    "projectionType": None,
                    "rating": None,
                },
                "tags": tags,
                "people": [],
                "checksum": checksum,
                "stack": None,
                "duplicateId": None,
                "isEdited": False,
                "videohub": {
                    "liked": platform_liked,
                    "bookmarked": platform_bookmarked,
                    "path": chosen_rel_path,
                    "likes": likes_count,
                    "collects": collects_count,
                    "published": published_iso,
                    "link": source_link,
                    "hasCover": cover is not None,
                    "width": media_width,
                    "height": media_height,
                    "caption": caption,
                    "kind": kind,
                },
            }

            sortable_entries.append(
                (
                    0,
                    -created_dt.timestamp(),
                    "",
                    asset_id,
                    asset_dto,
                    chosen_real_path,
                    cover,
                    None,
                )
            )

        slideshow_posts = discover_douyin_slideshows(
            resolved_root=self._resolved_root,
            facts_slideshows=facts_slideshows,
            facts_authors=facts_authors,
            facts_descriptions=facts_descriptions,
            legacy_ids_by_post=legacy_ids_by_post,
        )

        for post in slideshow_posts:
            if post.asset_id in seen_ids:
                continue
            seen_ids.add(post.asset_id)

            stat_target = post.primary_video_path or post.cover_path
            try:
                st = os.stat(stat_target)
                mtime_dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
                file_size = st.st_size
            except OSError:
                mtime_dt = datetime.fromtimestamp(0, tz=timezone.utc)
                file_size = 0

            if post.create_time is not None:
                try:
                    created_dt = datetime.fromtimestamp(post.create_time, tz=timezone.utc)
                    published_iso = _format_iso_utc(created_dt)
                except (OSError, OverflowError, ValueError):
                    created_dt = mtime_dt
                    published_iso = ""
            else:
                published_iso = ""
                created_dt = mtime_dt
                if _is_ascii_digits(post.post_id):
                    ts_seconds = int(post.post_id) >> 32
                    if ts_seconds > 0:
                        try:
                            created_dt = datetime.fromtimestamp(ts_seconds, tz=timezone.utc)
                        except (OSError, OverflowError, ValueError):
                            created_dt = mtime_dt

            created_iso = _format_iso_utc(created_dt)
            modified_iso = _format_iso_utc(mtime_dt)

            if post.primary_video_path is not None:
                duration_ms, media_width, media_height = _read_mp4_metadata(
                    post.primary_video_path
                )
            else:
                duration_ms, media_width, media_height = None, 0, 0

            if media_width <= 0 or media_height <= 0:
                img_w, img_h = read_image_dimensions(post.cover_path)
                if img_w > 0 and img_h > 0:
                    media_width, media_height = img_w, img_h

            if post.asset_id in self._favorite_overrides:
                effective_favorite = self._favorite_overrides[post.asset_id]
            else:
                effective_favorite = any(
                    self._favorite_overrides.get(lid) is True for lid in post.legacy_ids
                )

            checksum = base64.b64encode(
                hashlib.sha1(post.original_path.encode("utf-8")).digest()
            ).decode("ascii")
            exif_description = (
                f"@{post.author}\n{post.title}" if post.author else post.title
            )
            tags = _build_tags_dto(post.tags, created_iso, modified_iso)
            caption = post.description if post.description else post.title

            videohub_meta: dict[str, Any] = {
                "liked": post.liked,
                "bookmarked": post.bookmarked,
                "path": post.relative_dir,
                "likes": post.likes,
                "collects": post.collects,
                "published": published_iso,
                "link": post.link,
                "hasCover": True,
                "width": media_width,
                "height": media_height,
                "caption": caption,
                "kind": "slideshow",
                "slides": post.slides_payload,
                "legacyIds": post.legacy_ids,
            }
            if post.soundtrack_url is not None:
                videohub_meta["soundtrack"] = post.soundtrack_url

            asset_dto = {
                "id": post.asset_id,
                "type": "VIDEO",
                "thumbhash": None,
                "originalMimeType": "video/mp4",
                "localDateTime": created_iso,
                "duration": duration_ms,
                "livePhotoVideoId": None,
                "hasMetadata": True,
                "width": media_width if media_width > 0 else None,
                "height": media_height if media_height > 0 else None,
                "createdAt": created_iso,
                "ownerId": self._owner_id,
                "libraryId": None,
                "originalPath": post.original_path,
                "originalFileName": post.original_file_name,
                "fileCreatedAt": created_iso,
                "fileModifiedAt": modified_iso,
                "updatedAt": modified_iso,
                "isFavorite": effective_favorite,
                "isArchived": False,
                "isTrashed": False,
                "isOffline": False,
                "visibility": "timeline",
                "exifInfo": {
                    "make": None,
                    "model": None,
                    "exifImageWidth": media_width if media_width > 0 else None,
                    "exifImageHeight": media_height if media_height > 0 else None,
                    "fileSizeInByte": file_size,
                    "orientation": None,
                    "dateTimeOriginal": created_iso,
                    "modifyDate": modified_iso,
                    "timeZone": "UTC",
                    "lensModel": None,
                    "fNumber": None,
                    "focalLength": None,
                    "iso": None,
                    "exposureTime": None,
                    "latitude": None,
                    "longitude": None,
                    "city": None,
                    "state": None,
                    "country": None,
                    "description": exif_description,
                    "projectionType": None,
                    "rating": None,
                },
                "tags": tags,
                "people": [],
                "checksum": checksum,
                "stack": None,
                "duplicateId": None,
                "isEdited": False,
                "videohub": videohub_meta,
            }

            sortable_entries.append(
                (
                    1,
                    -created_dt.timestamp(),
                    post.post_id,
                    post.asset_id,
                    asset_dto,
                    post.primary_video_path,
                    post.cover_path,
                    dict(post.slides_files),
                )
            )

        sortable_entries.sort(key=lambda item: (item[0], item[1], item[2], item[3]))

        for _, _, _, asset_id, asset_dto, real_path, cover, slides_map in sortable_entries:
            self.assets.append(asset_dto)
            self._assets_by_id[asset_id] = asset_dto
            if real_path is not None:
                self.paths[asset_id] = real_path
            if cover is not None:
                self.covers[asset_id] = cover
            if slides_map is not None:
                self.slides[asset_id] = slides_map

    def favorite(self, id: str, value: bool) -> dict[str, Any]:
        with self._lock:
            asset = self._assets_by_id.get(id)
            if asset is None:
                raise KeyError(id)
            next_value = bool(value)
            next_overrides = dict(self._favorite_overrides)
            next_overrides[id] = next_value
            self._persist_state_atomic(next_overrides)
            self._favorite_overrides = next_overrides
            asset["isFavorite"] = next_value
            return _copy_asset_dict(asset)
