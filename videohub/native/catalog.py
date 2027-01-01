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

ALLOWED_VIDEO_EXTENSIONS: frozenset[str] = frozenset({".mp4", ".mov"})
COVER_IMAGE_EXTENSIONS: tuple[str, ...] = (".jpg", ".jpeg", ".png", ".webp", ".avif")
PREFERRED_COVER_SUFFIXES: tuple[str, ...] = (
    "-cover",
    "-poster",
    "-thumb",
    "-thumbnail",
    "-封面",
)

VIDEO_MIME_TYPES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
}

MAX_NFO_BYTES = 10 * 1024 * 1024
MAX_MP4_BOX_COUNT = 4096
MAX_INT32 = 2_147_483_647

UNSAFE_XML_PATTERN = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
BARE_AMP_PATTERN = re.compile(
    r"&(?!(?:[A-Za-z_][A-Za-z0-9._-]*|#\d+|#x[0-9A-Fa-f]+);)"
)
KAOMOJI_LT_PATTERN = re.compile(r"<(?=\))")
ASCII_DIGITS_PATTERN = re.compile(r"^[0-9]+$")


def _is_ascii_digits(value: Any) -> bool:
    return isinstance(value, str) and bool(ASCII_DIGITS_PATTERN.fullmatch(value))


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
        box_type = raw_type.decode("ascii")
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


def _read_mp4_duration_ms(video_path: Path) -> int | None:
    try:
        fd = _open_regular_fd(video_path)
    except (OSError, ValueError):
        return None
    try:
        with os.fdopen(fd, "rb") as handle:
            file_size = os.fstat(handle.fileno()).st_size
            if file_size < 16:
                return None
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
                return None
            child_offset, moov_end = moov_range
            for _ in range(MAX_MP4_BOX_COUNT):
                box = _read_box_header(handle, child_offset, moov_end)
                if box is None:
                    break
                box_type, payload_start, box_end = box
                if box_type == "mvhd":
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
                if box_end <= child_offset:
                    break
                child_offset = box_end
            return None
    except OSError:
        return None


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
    source: str = "",
    chosen_parts: tuple[str, ...] = (),
) -> tuple[datetime, datetime]:
    try:
        st = os.stat(video_path)
        mtime_dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
    except OSError:
        mtime_dt = datetime.fromtimestamp(0, tz=timezone.utc)

    if source == "douyin_live":
        post_id, _ = _extract_douyin_live_post_id_and_seq(payload, chosen_parts)
        if post_id is not None:
            ts_seconds = post_id >> 32
            if ts_seconds > 0:
                try:
                    return datetime.fromtimestamp(ts_seconds, tz=timezone.utc), mtime_dt
                except (OSError, OverflowError, ValueError):
                    pass

    create_time = payload.get("create_time")
    if isinstance(create_time, (int, float)) and not isinstance(create_time, bool) and create_time >= 0:
        try:
            return datetime.fromtimestamp(create_time, tz=timezone.utc), mtime_dt
        except (OSError, OverflowError, ValueError):
            pass

    published_dt = _parse_iso_datetime(payload.get("published_at"))
    if published_dt is not None:
        return published_dt, mtime_dt

    return mtime_dt, mtime_dt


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


def _normalize_https_url(raw_url: str) -> str | None:
    cleaned = raw_url.strip()
    if not cleaned or any(ch.isspace() for ch in cleaned):
        return None
    parsed = urllib.parse.urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https") or not parsed.netloc:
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


def _resolve_bilibili_cover(
    resolved_root: Path,
    nfo_rel_path: Any,
    video_rel_parts: tuple[str, ...],
) -> str | None:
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
        return None

    raw_bytes = _read_regular_bytes(nfo_file, MAX_NFO_BYTES)
    if not raw_bytes:
        return None
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    if UNSAFE_XML_PATTERN.search(text):
        return None
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        try:
            root = ET.fromstring(_repair_nfo_xml_in_memory(text))
        except ET.ParseError:
            return None

    for candidate in _iter_non_actor_thumbs(root):
        normalized = _normalize_https_url(candidate)
        if normalized is not None:
            return normalized
    return None


def _resolve_same_or_dash_cover(
    resolved_root: Path,
    video_rel_parts: tuple[str, ...],
) -> Path | None:
    parent_parts = video_rel_parts[:-1]
    parent_dir = _resolve_safe_dir_path(resolved_root, parent_parts)
    if parent_dir is None:
        return None
    stem = PurePosixPath(video_rel_parts[-1]).stem

    for ext in COVER_IMAGE_EXTENSIONS:
        resolved = _resolve_safe_regular_path(resolved_root, parent_parts + (f"{stem}{ext}",))
        if resolved is not None:
            return resolved

    try:
        dir_entries = sorted(parent_dir.iterdir(), key=lambda p: p.name.lower())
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
        resolved = _resolve_safe_regular_path(resolved_root, parent_parts + (name,))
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


def _format_exif_description(payload: dict[str, Any]) -> str:
    author = _clean_single_line(payload.get("author"))
    title = _clean_str(payload.get("title"))
    description = _clean_str(payload.get("description"))
    heading = title if title else description
    if author and heading:
        return f"@{author}\n{heading}"
    if author:
        return f"@{author}"
    return heading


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


def _copy_asset_dict(asset: dict[str, Any]) -> dict[str, Any]:
    copied = dict(asset)
    copied["exifInfo"] = dict(asset["exifInfo"])
    copied["tags"] = [dict(tag) for tag in asset["tags"]]
    copied["people"] = list(asset["people"])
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
        sortable_entries: list[
            tuple[int, float, int, str, dict[str, Any], Path, Path | str | None]
        ] = []
        seen_ids: set[str] = set()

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
            elif source == "douyin_live":
                post_id = chosen_parts[-2]
                file_name = chosen_parts[-1]
                original_path = f"/videohub/douyin_live/douyin/{post_id}/{file_name}"
                original_file_name = file_name
            else:
                original_path = f"/videohub/{chosen_rel_path}"
                original_file_name = chosen_parts[-1]

            created_dt, modified_dt = _extract_timestamps(
                payload,
                chosen_real_path,
                source=source,
                chosen_parts=chosen_parts,
            )
            created_iso = _format_iso_utc(created_dt)
            modified_iso = _format_iso_utc(modified_dt)

            try:
                file_size = os.stat(chosen_real_path).st_size
            except OSError:
                raw_size = payload.get("file_size")
                file_size = raw_size if isinstance(raw_size, int) and raw_size >= 0 else 0

            duration_ms = _read_mp4_duration_ms(chosen_real_path)

            if source in ("douyin", "douyin_live"):
                default_favorite = bool(
                    has_bookmarked_dir or payload.get("is_bookmarked")
                )
            elif source == "bilibili":
                default_favorite = any(
                    _is_bilibili_favorite_dir(rel_path) for rel_path in ordered_rel_paths
                )
            else:
                default_favorite = False

            effective_favorite = self._favorite_overrides.get(asset_id, default_favorite)

            cover: Path | str | None = None
            if source == "douyin":
                cover = _resolve_douyin_cover(
                    self._resolved_root,
                    ordered_rel_paths,
                    source_id if isinstance(source_id, str) else None,
                )
            elif source == "douyin_live":
                cover = _resolve_douyin_live_cover(self._resolved_root, chosen_parts)
            elif source == "bilibili":
                cover = _resolve_bilibili_cover(
                    self._resolved_root,
                    payload.get("nfo_path"),
                    chosen_parts,
                )
            elif source in ("aigc", "youtube"):
                cover = _resolve_same_or_dash_cover(self._resolved_root, chosen_parts)

            mime_type = VIDEO_MIME_TYPES.get(
                PurePosixPath(chosen_parts[-1]).suffix.lower(),
                "video/mp4",
            )
            checksum = base64.b64encode(
                hashlib.sha1(original_path.encode("utf-8")).digest()
            ).decode("ascii")
            exif_description = _format_exif_description(payload)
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
                "width": None,
                "height": None,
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
                    "exifImageWidth": None,
                    "exifImageHeight": None,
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
            }

            is_live_photo = 1 if source == "douyin_live" else 0
            live_seq = 0
            if is_live_photo:
                _, live_seq = _extract_douyin_live_post_id_and_seq(payload, chosen_parts)

            sortable_entries.append(
                (
                    is_live_photo,
                    -created_dt.timestamp(),
                    live_seq,
                    asset_id,
                    asset_dto,
                    chosen_real_path,
                    cover,
                )
            )

        sortable_entries.sort(key=lambda item: (item[0], item[1], item[2], item[3]))

        for _, _, _, asset_id, asset_dto, real_path, cover in sortable_entries:
            self.assets.append(asset_dto)
            self._assets_by_id[asset_id] = asset_dto
            self.paths[asset_id] = real_path
            if cover is not None:
                self.covers[asset_id] = cover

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
