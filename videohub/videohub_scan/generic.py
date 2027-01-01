from __future__ import annotations

import hashlib
import os
from pathlib import Path

from .models import VideoRecord
from .stats import SourceStats

IMAGE_TEXT_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".bmp",
        ".heic",
        ".heif",
        ".avif",
        ".tiff",
        ".tif",
        ".svg",
        ".txt",
        ".md",
        ".pdf",
        ".doc",
        ".docx",
    }
)

LINK_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".url",
        ".webloc",
        ".desktop",
        ".lnk",
        ".html",
        ".htm",
        ".mht",
        ".mhtml",
    }
)

IMAGE_TEXT_DIR_NAMES: frozenset[str] = frozenset({"图文"})
LINK_DIR_NAMES: frozenset[str] = frozenset({"链接"})


def is_ignored_system_file(name: str) -> bool:
    return name.startswith("._") or name in {".DS_Store", "Thumbs.db"}


def classify_excluded_extension(suffix: str) -> str:
    lowered = suffix.lower()
    if lowered in IMAGE_TEXT_EXTENSIONS:
        return "image_text"
    if lowered in LINK_EXTENSIONS:
        return "link"
    return "other"


def record_excluded_file(stats: SourceStats, suffix: str) -> None:
    kind = classify_excluded_extension(suffix)
    if kind == "image_text":
        stats.excluded_image_text += 1
    elif kind == "link":
        stats.excluded_links += 1
    else:
        stats.excluded_other_files += 1


def count_files_in_excluded_dir(directory: Path, category: str, stats: SourceStats) -> None:
    if directory.is_symlink() or not directory.is_dir():
        return
    for root, dirnames, filenames in os.walk(directory, followlinks=False):
        root_path = Path(root)
        dirnames[:] = [
            d for d in sorted(dirnames) if not (root_path / d).is_symlink()
        ]
        for filename in sorted(filenames):
            if is_ignored_system_file(filename):
                continue
            if (root_path / filename).is_symlink():
                continue
            if category == "image_text":
                stats.excluded_image_text += 1
            elif category == "link":
                stats.excluded_links += 1
            else:
                record_excluded_file(stats, Path(filename).suffix)


def find_subdir(parent: Path, expected_name: str) -> Path | None:
    direct = parent / expected_name
    if not direct.is_symlink() and direct.is_dir():
        return direct
    target_lower = expected_name.lower()
    try:
        entries = sorted(parent.iterdir(), key=lambda p: p.name)
    except OSError:
        return None
    for entry in entries:
        if (
            not entry.is_symlink()
            and entry.is_dir()
            and entry.name.lower() == target_lower
        ):
            return entry
    return None


def rel_posix(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def safe_file_size(path: Path, stats: SourceStats) -> int:
    try:
        return path.stat().st_size
    except OSError:
        stats.stat_errors += 1
        return 0


def make_record_id(source: str, relative_path: str) -> str:
    digest = hashlib.sha1(relative_path.encode("utf-8")).hexdigest()[:16]
    return f"{source}:{digest}"


def scan_simple_video_tree(
    source_root: Path,
    source_dir: Path,
    source_name: str,
    dir_label: str,
    allowed_extensions: frozenset[str],
    stats: SourceStats,
) -> list[VideoRecord]:
    records: list[VideoRecord] = []
    for root_str, dirnames, filenames in os.walk(source_dir, followlinks=False):
        root_path = Path(root_str)
        kept_dirs: list[str] = []
        for dirname in sorted(dirnames):
            subdir = root_path / dirname
            if subdir.is_symlink():
                continue
            if dirname in IMAGE_TEXT_DIR_NAMES:
                count_files_in_excluded_dir(subdir, "image_text", stats)
            elif dirname in LINK_DIR_NAMES:
                count_files_in_excluded_dir(subdir, "link", stats)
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
            if suffix not in allowed_extensions:
                record_excluded_file(stats, suffix)
                continue
            stats.discovered_video_files += 1
            relative_path = rel_posix(file_path, source_root)
            file_size = safe_file_size(file_path, stats)
            record = VideoRecord(
                id=make_record_id(source_name, relative_path),
                source=source_name,
                relative_path=relative_path,
                relative_paths=[relative_path],
                dir_sources=[dir_label],
                extension=suffix,
                file_size=file_size,
                title=file_path.stem,
            )
            records.append(record)
            stats.emitted_records += 1

    return records
