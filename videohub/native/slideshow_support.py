from __future__ import annotations

import os
import re
import stat
import struct
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SLIDESHOW_IMAGE_EXTENSIONS: tuple[str, ...] = (".jpg", ".jpeg", ".png", ".webp", ".avif")
SLIDESHOW_SOUNDTRACK_NAMES: tuple[str, ...] = ("s.mp3", "s.m4a")
SLIDESHOW_COLLECTIONS: tuple[tuple[str, bool], ...] = (
    ("收藏", True),
    ("点赞", False),
)

_ASCII_DIGITS_RE = re.compile(r"^[0-9]+$")
_HASHTAG_RE = re.compile(
    r"""#([^\s#@,，。！？!?;；:："'()\[\]{}（）【】“”‘’]+)"""
)
_JPEG_SOF_MARKERS: frozenset[int] = frozenset(
    {
        0xC0,
        0xC1,
        0xC2,
        0xC3,
        0xC5,
        0xC6,
        0xC7,
        0xC9,
        0xCA,
        0xCB,
        0xCD,
        0xCE,
        0xCF,
    }
)


@dataclass(frozen=True)
class SlideshowPost:
    post_id: str
    asset_id: str
    original_path: str
    original_file_name: str
    relative_dir: str
    liked: bool
    bookmarked: bool
    likes: int | None
    collects: int | None
    create_time: int | float | None
    author: str
    description: str
    title: str
    tags: list[str]
    link: str
    cover_path: Path
    primary_video_path: Path | None
    slides_files: dict[str, Path]
    slides_payload: list[dict[str, str]]
    soundtrack_url: str | None
    legacy_ids: list[str]


def _is_ascii_digits(value: Any) -> bool:
    return isinstance(value, str) and bool(_ASCII_DIGITS_RE.fullmatch(value))


def _is_ignored_name(name: str) -> bool:
    return name.startswith("._") or name in {".DS_Store", "Thumbs.db"}


def _is_safe_flat_filename(name: str) -> bool:
    return bool(name) and "\x00" not in name and "/" not in name and "\\" not in name and name not in {".", ".."}


def _clean_str(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return value.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n").strip()


def _clean_single_line(value: Any) -> str:
    cleaned = _clean_str(value)
    if not cleaned:
        return ""
    return " ".join(part.strip() for part in cleaned.splitlines() if part.strip()).strip()


def _coerce_non_negative_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if value >= 0 else None


def _coerce_timestamp_number(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value < 0:
        return None
    return value


def _first_non_empty_line(text: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped
    return ""


def _extract_hashtags(text: str) -> list[str]:
    if not text:
        return []
    seen: set[str] = set()
    tags: list[str] = []
    for match in _HASHTAG_RE.finditer(text):
        tag = match.group(1).strip()
        if tag and tag not in seen:
            seen.add(tag)
            tags.append(tag)
    return tags


def _stable_uuid5(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, key))


def _resolve_safe_dir_path(resolved_root: Path, parts: tuple[str, ...]) -> Path | None:
    current = resolved_root
    for part in parts:
        if not _is_safe_flat_filename(part):
            return None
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


def _resolve_safe_regular_path(resolved_root: Path, parts: tuple[str, ...]) -> Path | None:
    if not parts:
        return None
    current = resolved_root
    last_index = len(parts) - 1
    for index, part in enumerate(parts):
        if not _is_safe_flat_filename(part):
            return None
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


def read_image_dimensions(image_path: Path) -> tuple[int, int]:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(image_path, flags)
    except OSError:
        return 0, 0
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            os.close(fd)
            return 0, 0
        with os.fdopen(fd, "rb") as handle:
            header = handle.read(32)
            if len(header) >= 24 and header[:8] == b"\x89PNG\r\n\x1a\n" and header[12:16] == b"IHDR":
                w, h = struct.unpack(">II", header[16:24])
                return (w, h) if w > 0 and h > 0 else (0, 0)

            if len(header) >= 30 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
                chunk = header[12:16]
                if chunk == b"VP8 " and header[23:26] == b"\x9d\x01\x2a":
                    raw_w, raw_h = struct.unpack("<HH", header[26:30])
                    return raw_w & 0x3FFF, raw_h & 0x3FFF
                if chunk == b"VP8L" and header[20] == 0x2F:
                    b0, b1, b2, b3 = header[21:25]
                    w = ((b1 & 0x3F) << 8 | b0) + 1
                    h = ((b3 & 0x0F) << 10 | (b2 << 2) | ((b1 & 0xC0) >> 6)) + 1
                    return w, h
                if chunk == b"VP8X":
                    w = int.from_bytes(header[24:27], "little") + 1
                    h = int.from_bytes(header[27:30], "little") + 1
                    return w, h

            if len(header) >= 4 and header[:2] == b"\xff\xd8":
                handle.seek(2)
                for _ in range(4096):
                    byte = handle.read(1)
                    if not byte:
                        break
                    while byte == b"\xff":
                        byte = handle.read(1)
                        if not byte:
                            return 0, 0
                    marker = byte[0]
                    if marker == 0xD9 or marker == 0xDA:
                        break
                    if marker == 0x00 or marker == 0x01 or (0xD0 <= marker <= 0xD7):
                        continue
                    len_bytes = handle.read(2)
                    if len(len_bytes) < 2:
                        break
                    seg_len = struct.unpack(">H", len_bytes)[0]
                    if seg_len < 2:
                        break
                    if marker in _JPEG_SOF_MARKERS and seg_len >= 7:
                        sof = handle.read(5)
                        if len(sof) < 5:
                            break
                        h, w = struct.unpack(">HH", sof[1:5])
                        return (w, h) if w > 0 and h > 0 else (0, 0)
                    handle.seek(seg_len - 2, os.SEEK_CUR)
    except OSError:
        return 0, 0
    return 0, 0


def _collect_post_dirs(
    resolved_root: Path,
) -> dict[str, dict[str, Any]]:
    posts: dict[str, dict[str, Any]] = {}

    for collection_name, is_bookmarked_dir in SLIDESHOW_COLLECTIONS:
        base_parts = ("douyin", "douyin", "data", collection_name, "图文")
        tuwen_dir = _resolve_safe_dir_path(resolved_root, base_parts)
        if tuwen_dir is None:
            continue

        try:
            subdirs = sorted(tuwen_dir.iterdir(), key=lambda p: p.name)
        except OSError:
            continue

        for subdir in subdirs:
            post_id = subdir.name
            if not _is_ascii_digits(post_id):
                continue
            post_parts = base_parts + (post_id,)
            resolved_post_dir = _resolve_safe_dir_path(resolved_root, post_parts)
            if resolved_post_dir is None:
                continue

            entry = posts.get(post_id)
            if entry is None:
                entry = {
                    "has_bookmarked_dir": False,
                    "has_liked_dir": False,
                    "relative_dir": None,
                    "images": {},
                    "videos": {},
                    "soundtracks": {},
                }
                posts[post_id] = entry

            if is_bookmarked_dir:
                entry["has_bookmarked_dir"] = True
            else:
                entry["has_liked_dir"] = True
            if entry["relative_dir"] is None:
                entry["relative_dir"] = "/".join(post_parts)

            try:
                files = sorted(resolved_post_dir.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                continue

            for file_entry in files:
                fname = file_entry.name
                if _is_ignored_name(fname) or file_entry.is_symlink():
                    continue
                resolved_file = _resolve_safe_regular_path(resolved_root, post_parts + (fname,))
                if resolved_file is None:
                    continue

                lowered = fname.lower()
                if lowered in SLIDESHOW_SOUNDTRACK_NAMES:
                    if lowered not in entry["soundtracks"]:
                        entry["soundtracks"][lowered] = (fname, resolved_file)
                    continue

                suffix_lower = file_entry.suffix.lower()
                stem = file_entry.stem
                if not _is_ascii_digits(stem):
                    continue
                slide_num = int(stem)

                if suffix_lower in SLIDESHOW_IMAGE_EXTENSIONS:
                    ext_rank = SLIDESHOW_IMAGE_EXTENSIONS.index(suffix_lower)
                    existing_img = entry["images"].get(slide_num)
                    if existing_img is None or ext_rank < existing_img[0]:
                        if existing_img is None:
                            entry["images"][slide_num] = (ext_rank, fname, resolved_file)
                        elif existing_img[0] > ext_rank and existing_img[2].parent == resolved_file.parent:
                            entry["images"][slide_num] = (ext_rank, fname, resolved_file)
                elif suffix_lower == ".mp4":
                    if slide_num not in entry["videos"]:
                        entry["videos"][slide_num] = (fname, resolved_file)

    return posts


def discover_douyin_slideshows(
    resolved_root: Path,
    facts_slideshows: dict[str, dict[str, Any]],
    facts_authors: dict[str, dict[str, Any]],
    facts_descriptions: dict[str, str],
    legacy_ids_by_post: dict[str, list[str]],
) -> list[SlideshowPost]:
    raw_posts = _collect_post_dirs(resolved_root)
    results: list[SlideshowPost] = []

    for post_id in sorted(raw_posts.keys()):
        raw = raw_posts[post_id]
        images_by_num: dict[int, tuple[int, str, Path]] = raw["images"]
        if not images_by_num:
            continue

        asset_id = _stable_uuid5(f"videohub:slideshow:douyin:{post_id}")
        slides_files: dict[str, Path] = {}
        slides_payload: list[dict[str, str]] = []
        cover_path: Path | None = None
        primary_video_path: Path | None = None

        legacy_ids: list[str] = []
        seen_legacy: set[str] = set()
        for existing_legacy in legacy_ids_by_post.get(post_id, []):
            if existing_legacy not in seen_legacy:
                seen_legacy.add(existing_legacy)
                legacy_ids.append(existing_legacy)

        videos_by_num: dict[int, tuple[str, Path]] = raw["videos"]
        for slide_num in sorted(images_by_num.keys()):
            _, img_name, img_path = images_by_num[slide_num]
            flat_img_name = img_name
            if not _is_safe_flat_filename(flat_img_name):
                continue
            slides_files[flat_img_name] = img_path
            if cover_path is None:
                cover_path = img_path

            slide_item: dict[str, str] = {
                "image": f"/api/videohub/slides/{asset_id}/{flat_img_name}",
            }

            video_entry = videos_by_num.get(slide_num)
            if video_entry is not None:
                vid_name, vid_path = video_entry
                if _is_safe_flat_filename(vid_name):
                    slides_files[vid_name] = vid_path
                    slide_item["video"] = f"/api/videohub/slides/{asset_id}/{vid_name}"
                    if primary_video_path is None:
                        primary_video_path = vid_path
                    legacy_uuid = _stable_uuid5(
                        f"videohub:asset:douyin_live:{post_id}:{slide_num}"
                    )
                    if legacy_uuid not in seen_legacy:
                        seen_legacy.add(legacy_uuid)
                        legacy_ids.append(legacy_uuid)

            slides_payload.append(slide_item)

        for vid_num in sorted(videos_by_num.keys()):
            if vid_num not in images_by_num:
                legacy_uuid = _stable_uuid5(
                    f"videohub:asset:douyin_live:{post_id}:{vid_num}"
                )
                if legacy_uuid not in seen_legacy:
                    seen_legacy.add(legacy_uuid)
                    legacy_ids.append(legacy_uuid)

        if cover_path is None or not slides_payload:
            continue

        slideshow_fact = facts_slideshows.get(post_id)
        if not isinstance(slideshow_fact, dict):
            slideshow_fact = {}

        layout = slideshow_fact.get("layout")
        preferred_ext = ""
        if isinstance(layout, dict):
            raw_soundtrack = layout.get("soundtrack")
            if isinstance(raw_soundtrack, str):
                preferred_ext = raw_soundtrack.strip().lower()

        soundtracks: dict[str, tuple[str, Path]] = raw["soundtracks"]
        soundtrack_order = ["s.mp3", "s.m4a"]
        if preferred_ext == "m4a":
            soundtrack_order = ["s.m4a", "s.mp3"]
        soundtrack_url: str | None = None
        for st_key in soundtrack_order:
            st_entry = soundtracks.get(st_key)
            if st_entry is not None:
                st_name, st_path = st_entry
                if _is_safe_flat_filename(st_name):
                    slides_files[st_name] = st_path
                    soundtrack_url = f"/api/videohub/slides/{asset_id}/{st_name}"
                    break

        copies = slideshow_fact.get("copies")
        copy_liked = isinstance(copies, dict) and bool(copies.get("L"))
        copy_bookmarked = isinstance(copies, dict) and bool(copies.get("B"))

        liked = bool(raw["has_liked_dir"] or copy_liked)
        bookmarked = bool(raw["has_bookmarked_dir"] or copy_bookmarked)

        likes = _coerce_non_negative_int(slideshow_fact.get("diggCount"))
        if likes is None:
            likes = _coerce_non_negative_int(slideshow_fact.get("likeCount"))
        collects = _coerce_non_negative_int(slideshow_fact.get("collectCount"))
        create_time = _coerce_timestamp_number(slideshow_fact.get("createTime"))

        author = ""
        author_id = slideshow_fact.get("authorId")
        if isinstance(author_id, str):
            author_fact = facts_authors.get(author_id)
            if isinstance(author_fact, dict):
                nicknames = author_fact.get("nicknames")
                if isinstance(nicknames, list):
                    for nickname in nicknames:
                        cleaned_name = _clean_single_line(nickname)
                        if cleaned_name:
                            author = cleaned_name
                            break

        raw_desc = facts_descriptions.get(post_id)
        description = _clean_str(raw_desc) if isinstance(raw_desc, str) else ""
        title = _first_non_empty_line(description) if description else f"抖音图文{post_id[-6:]}"
        tags = _extract_hashtags(description)

        results.append(
            SlideshowPost(
                post_id=post_id,
                asset_id=asset_id,
                original_path=f"/videohub/douyin/slideshow/{post_id}.mp4",
                original_file_name=f"{post_id}.mp4",
                relative_dir=raw["relative_dir"] or f"douyin/douyin/data/收藏/图文/{post_id}",
                liked=liked,
                bookmarked=bookmarked,
                likes=likes,
                collects=collects,
                create_time=create_time,
                author=author,
                description=description,
                title=title,
                tags=tags,
                link=f"https://www.douyin.com/note/{post_id}",
                cover_path=cover_path,
                primary_video_path=primary_video_path,
                slides_files=slides_files,
                slides_payload=slides_payload,
                soundtrack_url=soundtrack_url,
                legacy_ids=legacy_ids,
            )
        )

    return results
