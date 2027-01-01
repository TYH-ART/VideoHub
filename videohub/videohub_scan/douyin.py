from __future__ import annotations

import base64
import binascii
import gzip
import json
import os
import re
import zlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .generic import (
    IMAGE_TEXT_DIR_NAMES,
    LINK_DIR_NAMES,
    count_files_in_excluded_dir,
    find_subdir,
    is_ignored_system_file,
    make_record_id,
    record_excluded_file,
    rel_posix,
    safe_file_size,
)
from .models import VideoRecord
from .stats import DouyinStats, SourceStats

EXPECTED_DOUYIN_LIBS: tuple[str, ...] = (
    "videos",
    "texts",
    "authors",
    "qualities",
    "likes",
    "bookmarked",
)

DOUYIN_DB_FILENAMES: dict[str, str] = {
    "db_videos.js": "videos",
    "db_texts.js": "texts",
    "db_authors.js": "authors",
    "db_qualities.js": "qualities",
    "db_likes.js": "likes",
    "db_bookmarked.js": "bookmarked",
}

JS_BASE64_PATTERN = re.compile(
    r"""window\.([A-Za-z0-9_]+)_base64\s*=\s*(["'])([A-Za-z0-9+/=_\-\s]+)\2"""
)
HASHTAG_PATTERN = re.compile(
    r"""#([^\s#@,，。！？!?;；:："'()\[\]{}（）【】“”‘’]+)"""
)


@dataclass
class _GroupedDouyinVideo:
    relative_paths: list[str] = field(default_factory=list)
    dir_sources: list[str] = field(default_factory=list)
    extension: str = ".mp4"
    file_size: int = 0


def _coerce_str(value: Any) -> str | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, str):
        return value if value != "" else None
    if isinstance(value, int):
        return str(value)
    return None


def _coerce_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            return None
        return int(value)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            return int(stripped)
        except ValueError:
            return None
    return None


def _coerce_str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for item in value:
        if isinstance(item, str) and item != "":
            result.append(item)
    return result


def _format_unix_seconds(timestamp: int | None) -> str | None:
    if timestamp is None or timestamp < 0:
        return None
    try:
        return datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat()
    except (OSError, OverflowError, ValueError):
        return None


def _extract_title_and_tags(
    description: str | None, video_id: str
) -> tuple[str, list[str]]:
    title = ""
    tags: list[str] = []
    if description:
        for line in description.splitlines():
            stripped = line.strip()
            if stripped:
                title = stripped
                break
        seen_tags: set[str] = set()
        for match in HASHTAG_PATTERN.finditer(description):
            tag = match.group(1).strip()
            if tag and tag not in seen_tags:
                seen_tags.add(tag)
                tags.append(tag)
    if not title:
        title = f"抖音作品{video_id[-6:]}"
    return title, tags


def _decode_js_base64_json(
    js_path: Path, expected_lib: str
) -> dict[str, Any]:
    content = js_path.read_text(encoding="utf-8", errors="replace")
    match = JS_BASE64_PATTERN.search(content)
    if match is None:
        raise ValueError("Missing window.<name>_base64 assignment")
    raw_b64 = re.sub(r"\s+", "", match.group(3))
    if "-" in raw_b64 or "_" in raw_b64:
        compressed = base64.urlsafe_b64decode(raw_b64)
    else:
        compressed = base64.b64decode(raw_b64, validate=True)
    decompressed = gzip.decompress(compressed)
    payload = json.loads(decompressed.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("Decoded Douyin DB payload is not a JSON object")
    if not expected_lib:
        raise ValueError("Missing expected Douyin DB library name")
    return payload


def _load_douyin_databases(
    appdata_dir: Path, dy_stats: DouyinStats
) -> dict[str, dict[str, Any]]:
    loaded: dict[str, dict[str, Any]] = {}
    if appdata_dir.is_symlink() or not appdata_dir.is_dir():
        dy_stats.db_missing_names = list(EXPECTED_DOUYIN_LIBS)
        return loaded

    for filename, lib_name in DOUYIN_DB_FILENAMES.items():
        js_path = appdata_dir / filename
        if js_path.is_symlink() or not js_path.is_file():
            continue
        dy_stats.db_files_found += 1
        try:
            payload = _decode_js_base64_json(js_path, lib_name)
        except (
            OSError,
            ValueError,
            binascii.Error,
            gzip.BadGzipFile,
            EOFError,
            zlib.error,
            UnicodeDecodeError,
            json.JSONDecodeError,
        ):
            dy_stats.db_files_failed += 1
            continue
        loaded[lib_name] = payload
        dy_stats.db_files_loaded += 1

    dy_stats.db_loaded_names = [
        name for name in EXPECTED_DOUYIN_LIBS if name in loaded
    ]
    dy_stats.db_missing_names = [
        name for name in EXPECTED_DOUYIN_LIBS if name not in loaded
    ]
    return loaded


def _extract_master_list(
    payload: dict[str, Any] | None, section_key: str
) -> set[str]:
    if not isinstance(payload, dict):
        return set()
    section = payload.get(section_key)
    raw_list: Any = None
    if isinstance(section, dict):
        raw_list = section.get("masterList")
    elif isinstance(payload.get("masterList"), list):
        raw_list = payload.get("masterList")
    if not isinstance(raw_list, list):
        return set()
    result: set[str] = set()
    for item in raw_list:
        coerced = _coerce_str(item)
        if coerced is not None:
            result.add(coerced)
    return result


def scan_douyin(
    source_root: Path,
    douyin_root: Path,
    src_stats: SourceStats,
    dy_stats: DouyinStats,
) -> list[VideoRecord]:
    inner_douyin = find_subdir(douyin_root, "douyin")
    data_dir = find_subdir(inner_douyin, "data") if inner_douyin else None
    if data_dir is None:
        dy_stats.db_missing_names = list(EXPECTED_DOUYIN_LIBS)
        return []

    loaded_libs = _load_douyin_databases(data_dir / ".appdata", dy_stats)

    videos_db = loaded_libs.get("videos", {})
    texts_db = loaded_libs.get("texts", {})
    authors_db = loaded_libs.get("authors", {})
    qualities_db = loaded_libs.get("qualities", {})
    likes_set = _extract_master_list(loaded_libs.get("likes"), "likes")
    bookmarked_set = _extract_master_list(
        loaded_libs.get("bookmarked"), "bookmarked"
    )

    grouped: dict[str, _GroupedDouyinVideo] = {}
    unmerged_records: list[VideoRecord] = []

    for collection_name in ("点赞", "收藏"):
        collection_dir = data_dir / collection_name
        if collection_dir.is_symlink() or not collection_dir.is_dir():
            continue

        for img_dir_name in IMAGE_TEXT_DIR_NAMES:
            excluded_dir = collection_dir / img_dir_name
            if not excluded_dir.is_symlink() and excluded_dir.is_dir():
                count_files_in_excluded_dir(
                    excluded_dir, "image_text", src_stats
                )
        for link_dir_name in LINK_DIR_NAMES:
            excluded_dir = collection_dir / link_dir_name
            if not excluded_dir.is_symlink() and excluded_dir.is_dir():
                count_files_in_excluded_dir(excluded_dir, "link", src_stats)

        video_dir = collection_dir / "视频"
        if video_dir.is_symlink() or not video_dir.is_dir():
            continue

        for root_str, dirnames, filenames in os.walk(
            video_dir, followlinks=False
        ):
            root_path = Path(root_str)
            kept_dirs: list[str] = []
            for dirname in sorted(dirnames):
                subdir = root_path / dirname
                if subdir.is_symlink():
                    continue
                if dirname in IMAGE_TEXT_DIR_NAMES:
                    count_files_in_excluded_dir(
                        subdir, "image_text", src_stats
                    )
                elif dirname in LINK_DIR_NAMES:
                    count_files_in_excluded_dir(subdir, "link", src_stats)
                else:
                    kept_dirs.append(dirname)
            dirnames[:] = kept_dirs

            for filename in sorted(filenames):
                if is_ignored_system_file(filename):
                    continue
                file_path = root_path / filename
                if file_path.is_symlink():
                    continue
                suffix = file_path.suffix.lower()
                if suffix != ".mp4":
                    record_excluded_file(src_stats, suffix)
                    continue

                src_stats.discovered_video_files += 1
                if collection_name == "点赞":
                    dy_stats.liked_dir_files += 1
                else:
                    dy_stats.bookmarked_dir_files += 1

                rel_path = rel_posix(file_path, source_root)
                file_size = safe_file_size(file_path, src_stats)
                stem = file_path.stem

                if not stem.isdigit():
                    dy_stats.non_numeric_video_files += 1
                    unmerged_records.append(
                        VideoRecord(
                            id=make_record_id("douyin", rel_path),
                            source="douyin",
                            relative_path=rel_path,
                            relative_paths=[rel_path],
                            dir_sources=[collection_name],
                            extension=suffix,
                            file_size=file_size,
                            title="抖音作品",
                            liked_in_dir=(collection_name == "点赞"),
                            bookmarked_in_dir=(collection_name == "收藏"),
                            is_liked=(collection_name == "点赞"),
                            is_bookmarked=(collection_name == "收藏"),
                            missing_metadata=["non_numeric_id"],
                        )
                    )
                    src_stats.emitted_records += 1
                    continue

                entry = grouped.get(stem)
                if entry is None:
                    entry = _GroupedDouyinVideo(
                        relative_paths=[rel_path],
                        dir_sources=[collection_name],
                        extension=suffix,
                        file_size=file_size,
                    )
                    grouped[stem] = entry
                else:
                    if rel_path not in entry.relative_paths:
                        entry.relative_paths.append(rel_path)
                    if collection_name not in entry.dir_sources:
                        entry.dir_sources.append(collection_name)
                    if entry.file_size == 0 and file_size > 0:
                        entry.file_size = file_size

    records: list[VideoRecord] = []
    for video_id in sorted(grouped.keys()):
        entry = grouped[video_id]
        if len(entry.dir_sources) > 1:
            dy_stats.merged_both_dirs += 1

        missing_metadata: list[str] = []

        raw_video = videos_db.get(video_id)
        video_meta = raw_video if isinstance(raw_video, dict) else None
        if video_meta is None:
            missing_metadata.append("videos")
            dy_stats.missing_videos_meta += 1

        author_id = (
            _coerce_str(video_meta.get("authorId"))
            if video_meta is not None
            else None
        )
        create_time = (
            _coerce_int(video_meta.get("createTime"))
            if video_meta is not None
            else None
        )
        digg_count = (
            _coerce_int(video_meta.get("diggCount"))
            if video_meta is not None
            else None
        )
        audio_id = (
            _coerce_str(video_meta.get("audioId"))
            if video_meta is not None
            else None
        )

        raw_text = texts_db.get(video_id)
        description = raw_text if isinstance(raw_text, str) else None
        if description is None:
            missing_metadata.append("texts")
            dy_stats.missing_texts_meta += 1
        title, tags = _extract_title_and_tags(description, video_id)

        raw_author = authors_db.get(author_id) if author_id else None
        author_meta = raw_author if isinstance(raw_author, dict) else None
        if author_meta is None:
            missing_metadata.append("authors")
            dy_stats.missing_authors_meta += 1

        nicknames = (
            _coerce_str_list(author_meta.get("nicknames"))
            if author_meta is not None
            else []
        )
        unique_ids = (
            _coerce_str_list(author_meta.get("uniqueIds"))
            if author_meta is not None
            else []
        )
        sec_uid = (
            _coerce_str(author_meta.get("secUid"))
            if author_meta is not None
            else None
        )

        raw_quality = qualities_db.get(video_id)
        quality = (
            raw_quality
            if isinstance(raw_quality, str) and raw_quality != ""
            else None
        )
        if quality is None:
            missing_metadata.append("qualities")
            dy_stats.missing_qualities_meta += 1

        liked_in_dir = "点赞" in entry.dir_sources
        bookmarked_in_dir = "收藏" in entry.dir_sources
        liked_in_db = (video_id in likes_set) if "likes" in loaded_libs else None
        bookmarked_in_db = (
            (video_id in bookmarked_set)
            if "bookmarked" in loaded_libs
            else None
        )

        records.append(
            VideoRecord(
                id=f"douyin:{video_id}",
                source="douyin",
                source_id=video_id,
                relative_path=entry.relative_paths[0],
                relative_paths=entry.relative_paths,
                dir_sources=entry.dir_sources,
                extension=entry.extension,
                file_size=entry.file_size,
                title=title,
                description=description,
                author=nicknames[0] if nicknames else None,
                authors=nicknames,
                author_id=author_id,
                author_unique_ids=unique_ids,
                author_sec_uid=sec_uid,
                published_at=_format_unix_seconds(create_time),
                create_time=create_time,
                like_count=digg_count,
                is_liked=liked_in_dir or bool(liked_in_db),
                is_bookmarked=bookmarked_in_dir or bool(bookmarked_in_db),
                liked_in_dir=liked_in_dir,
                bookmarked_in_dir=bookmarked_in_dir,
                liked_in_db=liked_in_db,
                bookmarked_in_db=bookmarked_in_db,
                quality=quality,
                audio_id=audio_id,
                tags=tags,
                missing_metadata=missing_metadata,
            )
        )
        src_stats.emitted_records += 1

    present_ids = set(grouped.keys())
    if "likes" in loaded_libs:
        dy_stats.master_list_likes_missing_file = len(likes_set - present_ids)
    if "bookmarked" in loaded_libs:
        dy_stats.master_list_bookmarked_missing_file = len(
            bookmarked_set - present_ids
        )

    records.extend(unmerged_records)
    return records
