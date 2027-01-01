from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass
class VideoRecord:
    id: str
    source: str
    relative_path: str
    relative_paths: list[str]
    dir_sources: list[str]
    extension: str
    file_size: int
    media_type: str = "video"
    source_id: str | None = None
    title: str | None = None
    description: str | None = None
    author: str | None = None
    authors: list[str] = field(default_factory=list)
    author_id: str | None = None
    author_unique_ids: list[str] = field(default_factory=list)
    author_sec_uid: str | None = None
    published_at: str | None = None
    create_time: int | None = None
    like_count: int | None = None
    is_liked: bool | None = None
    is_bookmarked: bool | None = None
    liked_in_dir: bool | None = None
    bookmarked_in_dir: bool | None = None
    liked_in_db: bool | None = None
    bookmarked_in_db: bool | None = None
    quality: str | None = None
    audio_id: str | None = None
    tags: list[str] = field(default_factory=list)
    nfo_path: str | None = None
    nfo_status: str | None = None
    missing_metadata: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
