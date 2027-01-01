from __future__ import annotations

from dataclasses import dataclass
from typing import Any

ALLOWED_SOURCES: frozenset[str] = frozenset(
    {"douyin", "bilibili", "youtube", "aigc"}
)
ALLOWED_VIDEO_EXTENSIONS: frozenset[str] = frozenset({".mp4", ".mov"})


@dataclass(frozen=True)
class FeedItem:
    id: str
    source: str
    title: str | None
    author: str | None
    description: str | None
    tags: list[str]
    published_at: str | None
    like_count: int | None

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "source": self.source,
            "title": self.title,
            "author": self.author,
            "description": self.description,
            "tags": list(self.tags),
            "published_at": self.published_at,
            "like_count": self.like_count,
        }


@dataclass(frozen=True)
class IndexedVideo:
    item: FeedItem
    relative_paths: tuple[str, ...]
