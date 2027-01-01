from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

from .generic import (
    IMAGE_TEXT_DIR_NAMES,
    LINK_DIR_NAMES,
    count_files_in_excluded_dir,
    is_ignored_system_file,
    make_record_id,
    record_excluded_file,
    rel_posix,
    safe_file_size,
)
from .models import VideoRecord
from .stats import BilibiliStats, SourceStats

MAX_NFO_BYTES = 10 * 1024 * 1024
UNSAFE_XML_PATTERN = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
BARE_AMP_PATTERN = re.compile(
    r"&(?!(?:[A-Za-z_][A-Za-z0-9._-]*|#\d+|#x[0-9A-Fa-f]+);)"
)
KAOMOJI_LT_PATTERN = re.compile(r"<(?=\))")


@dataclass
class _ParsedNfo:
    title: str | None = None
    plot: str | None = None
    premiered: str | None = None
    tags: list[str] = field(default_factory=list)
    authors: list[str] = field(default_factory=list)


def _find_candidate_nfos(video_path: Path) -> list[Path]:
    stem = video_path.stem
    parent = video_path.parent
    candidate_dirs = (
        parent,
        parent / "yuanshuju",
        parent / "yaunshuju",
    )
    candidate_names = (
        f"{stem}.元数据.nfo",
        f"{stem}.nfo",
    )
    matches: list[Path] = []
    seen_resolved: set[Path] = set()
    for directory in candidate_dirs:
        if directory.is_symlink() or not directory.is_dir():
            continue
        for name in candidate_names:
            candidate = directory / name
            if candidate.is_symlink() or not candidate.is_file():
                continue
            try:
                resolved = candidate.resolve()
            except OSError:
                resolved = candidate
            if resolved not in seen_resolved:
                seen_resolved.add(resolved)
                matches.append(candidate)
    return matches


def _repair_nfo_xml_in_memory(raw_text: str) -> str:
    repaired = BARE_AMP_PATTERN.sub("&amp;", raw_text)
    repaired = KAOMOJI_LT_PATTERN.sub("&lt;", repaired)
    return repaired


def _extract_nfo_fields(root: ET.Element) -> _ParsedNfo:
    title_raw = root.findtext("title")
    plot_raw = root.findtext("plot")
    premiered_raw = root.findtext("premiered")

    title = title_raw.strip() if title_raw and title_raw.strip() else None
    plot = plot_raw.strip() if plot_raw and plot_raw.strip() else None
    premiered = (
        premiered_raw.strip()
        if premiered_raw and premiered_raw.strip()
        else None
    )

    tags: list[str] = []
    for tag_el in root.findall("tag"):
        if tag_el.text and tag_el.text.strip():
            tags.append(tag_el.text.strip())

    authors: list[str] = []
    for actor_el in root.findall("actor"):
        role = actor_el.findtext("role")
        if role is None or role.strip() != "UP主":
            continue
        name = actor_el.findtext("name")
        if name and name.strip():
            cleaned = name.strip()
            if cleaned not in authors:
                authors.append(cleaned)

    return _ParsedNfo(
        title=title,
        plot=plot,
        premiered=premiered,
        tags=tags,
        authors=authors,
    )


def _parse_nfo_safely(
    nfo_path: Path, bl_stats: BilibiliStats
) -> tuple[_ParsedNfo | None, str]:
    try:
        raw_bytes = nfo_path.read_bytes()
    except OSError:
        bl_stats.nfo_parse_errors += 1
        return None, "error"

    if len(raw_bytes) > MAX_NFO_BYTES or not raw_bytes:
        bl_stats.nfo_parse_errors += 1
        return None, "error"

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        bl_stats.nfo_parse_errors += 1
        return None, "error"

    if UNSAFE_XML_PATTERN.search(text):
        bl_stats.nfo_unsafe_xml += 1
        bl_stats.nfo_parse_errors += 1
        return None, "error"

    try:
        root = ET.fromstring(text)
        bl_stats.nfo_parsed += 1
        return _extract_nfo_fields(root), "parsed"
    except ET.ParseError:
        repaired_text = _repair_nfo_xml_in_memory(text)
        try:
            root = ET.fromstring(repaired_text)
        except ET.ParseError:
            bl_stats.nfo_parse_errors += 1
            return None, "error"
        bl_stats.nfo_parsed += 1
        bl_stats.nfo_repaired += 1
        return _extract_nfo_fields(root), "repaired"


def scan_bilibili(
    source_root: Path,
    bilibili_root: Path,
    src_stats: SourceStats,
    bl_stats: BilibiliStats,
) -> list[VideoRecord]:
    records: list[VideoRecord] = []
    for root_str, dirnames, filenames in os.walk(
        bilibili_root, followlinks=False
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
                count_files_in_excluded_dir(
                    subdir, "link", src_stats
                )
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
            if suffix == ".nfo":
                continue
            if suffix != ".mp4":
                record_excluded_file(src_stats, suffix)
                continue

            src_stats.discovered_video_files += 1
            relative_path = rel_posix(file_path, source_root)
            file_size = safe_file_size(file_path, src_stats)

            candidates = _find_candidate_nfos(file_path)
            parsed_nfo: _ParsedNfo | None = None
            nfo_rel_path: str | None = None
            nfo_status: str
            missing_metadata: list[str] = []

            if len(candidates) == 0:
                nfo_status = "missing"
                bl_stats.nfo_missing += 1
                missing_metadata.append("nfo")
            elif len(candidates) > 1:
                nfo_status = "ambiguous"
                bl_stats.nfo_ambiguous += 1
                missing_metadata.append("nfo_ambiguous")
            else:
                nfo_file = candidates[0]
                if nfo_file.parent.name == "yaunshuju":
                    bl_stats.nfo_variant_yaunshuju_used += 1
                nfo_rel_path = rel_posix(nfo_file, source_root)
                parsed_nfo, nfo_status = _parse_nfo_safely(nfo_file, bl_stats)
                if parsed_nfo is None:
                    missing_metadata.append("nfo_error")

            records.append(
                VideoRecord(
                    id=make_record_id("bilibili", relative_path),
                    source="bilibili",
                    relative_path=relative_path,
                    relative_paths=[relative_path],
                    dir_sources=["bilibili"],
                    extension=suffix,
                    file_size=file_size,
                    title=parsed_nfo.title if parsed_nfo else None,
                    description=parsed_nfo.plot if parsed_nfo else None,
                    author=(
                        parsed_nfo.authors[0]
                        if parsed_nfo and parsed_nfo.authors
                        else None
                    ),
                    authors=parsed_nfo.authors if parsed_nfo else [],
                    published_at=parsed_nfo.premiered if parsed_nfo else None,
                    tags=parsed_nfo.tags if parsed_nfo else [],
                    nfo_path=nfo_rel_path,
                    nfo_status=nfo_status,
                    missing_metadata=missing_metadata,
                )
            )
            src_stats.emitted_records += 1

    return records
