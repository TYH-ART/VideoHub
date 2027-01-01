from __future__ import annotations

from pathlib import Path

from .bilibili import scan_bilibili
from .douyin import scan_douyin
from .generic import find_subdir, scan_simple_video_tree
from .models import VideoRecord
from .stats import ScanReport

SIMPLE_VIDEO_EXTENSIONS: frozenset[str] = frozenset({".mp4", ".mov"})


def scan_media_root(source_root: Path) -> tuple[list[VideoRecord], ScanReport]:
    report = ScanReport()
    records: list[VideoRecord] = []

    douyin_dir = find_subdir(source_root, "douyin")
    if douyin_dir is not None:
        records.extend(
            scan_douyin(
                source_root=source_root,
                douyin_root=douyin_dir,
                src_stats=report.sources["douyin"],
                dy_stats=report.douyin,
            )
        )
    else:
        report.missing_source_dirs.append("douyin")

    bilibili_dir = find_subdir(source_root, "bilibili")
    if bilibili_dir is not None:
        records.extend(
            scan_bilibili(
                source_root=source_root,
                bilibili_root=bilibili_dir,
                src_stats=report.sources["bilibili"],
                bl_stats=report.bilibili,
            )
        )
    else:
        report.missing_source_dirs.append("bilibili")

    youtube_dir = find_subdir(source_root, "youtube")
    if youtube_dir is not None:
        records.extend(
            scan_simple_video_tree(
                source_root=source_root,
                source_dir=youtube_dir,
                source_name="youtube",
                dir_label="youtube",
                allowed_extensions=SIMPLE_VIDEO_EXTENSIONS,
                stats=report.sources["youtube"],
            )
        )
    else:
        report.missing_source_dirs.append("youtube")

    aigc_dir = find_subdir(source_root, "AIGC")
    if aigc_dir is not None:
        records.extend(
            scan_simple_video_tree(
                source_root=source_root,
                source_dir=aigc_dir,
                source_name="aigc",
                dir_label="AIGC",
                allowed_extensions=SIMPLE_VIDEO_EXTENSIONS,
                stats=report.sources["aigc"],
            )
        )
    else:
        report.missing_source_dirs.append("AIGC")

    records.sort(key=lambda r: (r.source, r.relative_path, r.id))
    report.total_emitted = len(records)
    return records, report
