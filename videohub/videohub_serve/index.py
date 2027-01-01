from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .models import ALLOWED_SOURCES, FeedItem, IndexedVideo


def _optional_str(value: Any) -> str | None:
    if isinstance(value, str) and value != "":
        return value
    return None


def _optional_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    return None


def _optional_tags(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str) and item != ""]


def _extract_relative_paths(raw: dict[str, Any]) -> tuple[str, ...]:
    raw_paths = raw.get("relative_paths")
    if isinstance(raw_paths, list):
        candidates = [item for item in raw_paths if isinstance(item, str)]
        if candidates:
            return tuple(candidates)
    raw_single = raw.get("relative_path")
    if isinstance(raw_single, str) and raw_single != "":
        return (raw_single,)
    return ()


def load_index(
    index_path: Path,
) -> tuple[list[FeedItem], dict[str, IndexedVideo]]:
    feed_items: list[FeedItem] = []
    records_by_id: dict[str, IndexedVideo] = {}

    with index_path.open("r", encoding="utf-8") as handle:
        for line_number, raw_line in enumerate(handle, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            try:
                payload = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise ValueError(
                    f"Invalid JSONL syntax at line {line_number}"
                ) from exc
            if not isinstance(payload, dict):
                raise ValueError(
                    f"Invalid JSONL object at line {line_number}"
                )

            record_id = payload.get("id")
            source = payload.get("source")
            if (
                not isinstance(record_id, str)
                or record_id.strip() == ""
                or ":" not in record_id
            ):
                continue
            if not isinstance(source, str) or source not in ALLOWED_SOURCES:
                continue
            if record_id in records_by_id:
                continue

            item = FeedItem(
                id=record_id,
                source=source,
                title=_optional_str(payload.get("title")),
                author=_optional_str(payload.get("author")),
                description=_optional_str(payload.get("description")),
                tags=_optional_tags(payload.get("tags")),
                published_at=_optional_str(payload.get("published_at")),
                like_count=_optional_int(payload.get("like_count")),
            )
            indexed = IndexedVideo(
                item=item,
                relative_paths=_extract_relative_paths(payload),
            )
            feed_items.append(item)
            records_by_id[record_id] = indexed

    return feed_items, records_by_id
