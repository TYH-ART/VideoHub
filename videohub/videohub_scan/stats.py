from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class SourceStats:
    discovered_video_files: int = 0
    emitted_records: int = 0
    excluded_image_text: int = 0
    excluded_links: int = 0
    excluded_other_files: int = 0
    stat_errors: int = 0


@dataclass
class DouyinStats:
    liked_dir_files: int = 0
    bookmarked_dir_files: int = 0
    merged_both_dirs: int = 0
    non_numeric_video_files: int = 0
    db_files_found: int = 0
    db_files_loaded: int = 0
    db_files_failed: int = 0
    db_loaded_names: list[str] = field(default_factory=list)
    db_missing_names: list[str] = field(default_factory=list)
    missing_videos_meta: int = 0
    missing_texts_meta: int = 0
    missing_authors_meta: int = 0
    missing_qualities_meta: int = 0
    master_list_likes_missing_file: int = 0
    master_list_bookmarked_missing_file: int = 0


@dataclass
class BilibiliStats:
    nfo_parsed: int = 0
    nfo_repaired: int = 0
    nfo_missing: int = 0
    nfo_ambiguous: int = 0
    nfo_parse_errors: int = 0
    nfo_unsafe_xml: int = 0
    nfo_variant_yaunshuju_used: int = 0


@dataclass
class ScanReport:
    total_emitted: int = 0
    sources: dict[str, SourceStats] = field(
        default_factory=lambda: {
            "douyin": SourceStats(),
            "bilibili": SourceStats(),
            "youtube": SourceStats(),
            "aigc": SourceStats(),
        }
    )
    douyin: DouyinStats = field(default_factory=DouyinStats)
    bilibili: BilibiliStats = field(default_factory=BilibiliStats)
    missing_source_dirs: list[str] = field(default_factory=list)

    def format_summary(self) -> str:
        lines: list[str] = [
            f"Total emitted records: {self.total_emitted}",
        ]
        if self.missing_source_dirs:
            lines.append(
                "Missing top-level source directories: "
                + ", ".join(self.missing_source_dirs)
            )
        for name in ("douyin", "bilibili", "youtube", "aigc"):
            src = self.sources[name]
            lines.append(
                f"[{name}] discovered={src.discovered_video_files} "
                f"emitted={src.emitted_records} "
                f"excluded_image_text={src.excluded_image_text} "
                f"excluded_links={src.excluded_links} "
                f"excluded_other={src.excluded_other_files} "
                f"stat_errors={src.stat_errors}"
            )
        dy = self.douyin
        lines.append(
            f"[douyin:detail] liked_dir={dy.liked_dir_files} "
            f"bookmarked_dir={dy.bookmarked_dir_files} "
            f"merged_both={dy.merged_both_dirs} "
            f"non_numeric_mp4={dy.non_numeric_video_files}"
        )
        lines.append(
            f"[douyin:db] found={dy.db_files_found} "
            f"loaded={dy.db_files_loaded} "
            f"failed={dy.db_files_failed} "
            f"loaded_libs={','.join(dy.db_loaded_names) or 'none'} "
            f"missing_libs={','.join(dy.db_missing_names) or 'none'}"
        )
        lines.append(
            f"[douyin:missing] videos={dy.missing_videos_meta} "
            f"texts={dy.missing_texts_meta} "
            f"authors={dy.missing_authors_meta} "
            f"qualities={dy.missing_qualities_meta} "
            f"likes_master_no_file={dy.master_list_likes_missing_file} "
            f"bookmarked_master_no_file={dy.master_list_bookmarked_missing_file}"
        )
        bl = self.bilibili
        lines.append(
            f"[bilibili:nfo] parsed={bl.nfo_parsed} "
            f"repaired={bl.nfo_repaired} "
            f"missing={bl.nfo_missing} "
            f"ambiguous={bl.nfo_ambiguous} "
            f"errors={bl.nfo_parse_errors} "
            f"unsafe_xml={bl.nfo_unsafe_xml} "
            f"yaunshuju_variant={bl.nfo_variant_yaunshuju_used}"
        )
        return "\n".join(lines)
