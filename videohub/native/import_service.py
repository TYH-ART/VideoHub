from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import threading
import uuid
from pathlib import Path, PurePosixPath
from typing import Any

VIDEOHUB_DIR = Path(__file__).resolve().parent.parent
if str(VIDEOHUB_DIR) not in sys.path:
    sys.path.insert(0, str(VIDEOHUB_DIR))

from catalog import (
    ALLOWED_VIDEO_EXTENSIONS,
    Catalog,
    _copy_asset_dict,
    _extract_relative_paths,
    _is_ascii_digits,
    _is_douyin_bookmarked_path,
    _order_douyin_paths,
    _read_regular_utf8,
    _resolve_safe_regular_path,
    _validate_safe_relative_parts,
)
from videohub_scan.generic import scan_simple_video_tree
from videohub_scan.scanner import SIMPLE_VIDEO_EXTENSIONS, scan_media_root
from videohub_scan.stats import SourceStats


SLIDE_ALLOWED_EXTENSIONS: frozenset[str] = frozenset({'.jpg', '.jpeg', '.mp4', '.m4a', '.mp3'})


class ImportBusyError(Exception):
    pass


class ImportSafetyError(Exception):
    pass


def _compute_asset_id(payload: dict[str, Any], source: str, chosen_rel_path: str) -> str:
    raw_record_id = payload.get('id')
    source_id = payload.get('source_id')
    if isinstance(raw_record_id, str) and raw_record_id.strip():
        stable_key = f'videohub:asset:{raw_record_id.strip()}'
    elif source == 'douyin' and _is_ascii_digits(source_id):
        stable_key = f'videohub:asset:douyin:{source_id}'
    else:
        stable_key = f'videohub:asset:{source}:{chosen_rel_path}'
    return str(uuid.uuid5(uuid.NAMESPACE_URL, stable_key))


def _resolve_chosen_media(
    payload: dict[str, Any],
    source: str,
    resolved_root: Path,
) -> tuple[str, Path, list[Path]] | None:
    rel_paths = _extract_relative_paths(payload)
    if not rel_paths:
        return None
    dir_sources_raw = payload.get('dir_sources')
    dir_sources = [s for s in dir_sources_raw if isinstance(s, str)] if isinstance(dir_sources_raw, list) else []
    has_bookmarked_dir = (
        bool(payload.get('bookmarked_in_dir'))
        or '收藏' in dir_sources
        or any(_is_douyin_bookmarked_path(p) for p in rel_paths)
    )
    ordered_paths = _order_douyin_paths(rel_paths, prefer_bookmarked=has_bookmarked_dir) if source == 'douyin' else rel_paths

    chosen_rel_path: str | None = None
    chosen_real_path: Path | None = None
    all_real_paths: list[Path] = []
    for rel_path in ordered_paths:
        parts = _validate_safe_relative_parts(rel_path)
        if parts is None:
            continue
        suffix = PurePosixPath(parts[-1]).suffix.lower()
        if suffix not in ALLOWED_VIDEO_EXTENSIONS:
            continue
        resolved = _resolve_safe_regular_path(resolved_root, parts)
        if resolved is not None:
            all_real_paths.append(resolved)
            if chosen_rel_path is None:
                chosen_rel_path = rel_path
                chosen_real_path = resolved
    if chosen_rel_path is None or chosen_real_path is None:
        return None
    return chosen_rel_path, chosen_real_path, all_real_paths


def _parse_index_sources(index_path: Path, resolved_root: Path) -> dict[str, str]:
    raw_index = _read_regular_utf8(index_path)
    sources_by_id: dict[str, str] = {}
    for raw_line in raw_index.split('\n'):
        stripped = raw_line.strip()
        if not stripped:
            continue
        payload = json.loads(stripped)
        if not isinstance(payload, dict):
            continue
        source = payload.get('source')
        if not isinstance(source, str) or not source:
            continue
        resolved_media = _resolve_chosen_media(payload, source, resolved_root)
        if resolved_media is None:
            continue
        chosen_rel_path, _, _ = resolved_media
        asset_id = _compute_asset_id(payload, source, chosen_rel_path)
        if asset_id not in sources_by_id:
            sources_by_id[asset_id] = source
    return sources_by_id


class ImportService:
    def __init__(
        self,
        index_path: Path,
        root_path: Path,
        owner_id: str,
        state_path: Path,
    ) -> None:
        self._index_path = Path(index_path)
        self._root_path = Path(root_path)
        self._owner_id = str(owner_id).strip()
        if not self._owner_id:
            raise ValueError('owner_id must not be empty')
        self._state_path = Path(state_path)

        if self._root_path.is_symlink() or not self._root_path.is_dir():
            raise ValueError('root must be an existing non-symlink directory')
        self._resolved_root = self._root_path.resolve(strict=True)
        if self._resolved_root.is_symlink() or not self._resolved_root.is_dir():
            raise ValueError('root must be an existing non-symlink directory')

        self._validate_external_file_path(self._index_path, 'index')
        self._validate_external_file_path(self._state_path, 'state')

        self._catalog_lock = threading.Lock()
        self._scan_lock = threading.Lock()

        initial_catalog = Catalog(self._index_path, self._root_path, self._owner_id, self._state_path)
        sources_count, missing_covers, metadata_by_id = self._summarize_catalog(initial_catalog, self._index_path)

        self.catalog = initial_catalog
        self._sources_count = sources_count
        self._missing_covers_count = missing_covers
        self._metadata_by_id = metadata_by_id

    def _validate_external_file_path(self, target_path: Path, label: str) -> None:
        if target_path.is_symlink():
            raise ValueError(f'{label} path must not be a symlink')
        if target_path.exists() and not target_path.is_file():
            raise ValueError(f'{label} path must be a regular file')
        parent = target_path.parent
        if parent.is_symlink():
            raise ValueError(f'{label} parent directory must not be a symlink')
        resolved_target = parent.resolve() / target_path.name
        if resolved_target.is_relative_to(self._resolved_root):
            raise ValueError(f'{label} path must be outside root directory')

    def _summarize_catalog(
        self,
        catalog_obj: Catalog,
        index_path: Path,
    ) -> tuple[dict[str, int], int, dict[str, dict[str, Any]]]:
        sources_by_id = _parse_index_sources(index_path, self._resolved_root)
        sources_count: dict[str, int] = {}
        missing_covers = 0
        metadata_by_id: dict[str, dict[str, Any]] = {}

        for asset in catalog_obj.assets:
            asset_id = asset['id']
            vh = asset.get('videohub')
            vh_dict = dict(vh) if isinstance(vh, dict) else {}
            kind = str(vh_dict.get('kind') or '')
            original_path = str(asset.get('originalPath') or '')

            if (
                kind == 'slideshow'
                or original_path.startswith('/videohub/douyin/slideshow/')
                or original_path.startswith('/videohub/douyin_live/')
            ):
                source = 'douyin_live'
            elif asset_id in sources_by_id:
                source = sources_by_id[asset_id]
            elif kind in {'movie', 'series'}:
                source = kind
            elif original_path.startswith('/videohub/douyin/'):
                source = 'douyin'
            elif original_path.startswith('/videohub/bilibili/'):
                source = 'bilibili'
            elif original_path.startswith('/videohub/youtube/'):
                source = 'youtube'
            elif original_path.startswith('/videohub/AIGC/'):
                source = 'aigc'
            elif original_path.startswith('/videohub/作品/') or original_path.startswith('/videohub/local/'):
                source = 'local'
            else:
                source = kind or 'video'

            sources_count[source] = sources_count.get(source, 0) + 1

            has_cover = bool(vh_dict.get('hasCover')) if 'hasCover' in vh_dict else (asset_id in catalog_obj.covers)
            if not has_cover:
                missing_covers += 1

            metadata_by_id[asset_id] = {
                'source': source,
                'videohub': vh_dict,
            }

        return dict(sorted(sources_count.items())), missing_covers, metadata_by_id

    def has_asset(self, asset_id: str) -> bool:
        with self._catalog_lock:
            slides_map = getattr(self.catalog, 'slides', None)
            in_slides = isinstance(slides_map, dict) and asset_id in slides_map
            return (
                asset_id in self.catalog.paths
                or asset_id in self.catalog.covers
                or asset_id in self._metadata_by_id
                or in_slides
            )

    def get_media_path(self, asset_id: str) -> Path | None:
        with self._catalog_lock:
            return self.catalog.paths.get(asset_id)

    def get_cover(self, asset_id: str) -> Path | str | None:
        with self._catalog_lock:
            return self.catalog.covers.get(asset_id)

    def get_slide_path(self, asset_id: str, filename: str) -> Path | None:
        if not asset_id or not filename:
            return None
        if '/' in asset_id or '\\' in asset_id or '\x00' in asset_id or asset_id in {'.', '..'}:
            return None
        if '/' in filename or '\\' in filename or '\x00' in filename or filename in {'.', '..'}:
            return None
        with self._catalog_lock:
            slides_map = getattr(self.catalog, 'slides', None)
            if not isinstance(slides_map, dict):
                return None
            asset_slides = slides_map.get(asset_id)
            if not isinstance(asset_slides, dict):
                return None
            target = asset_slides.get(filename)
        if not isinstance(target, Path):
            return None
        if target.suffix.lower() not in SLIDE_ALLOWED_EXTENSIONS:
            return None
        if target.is_symlink():
            return None
        try:
            resolved = target.resolve(strict=True)
        except OSError:
            return None
        if not resolved.is_relative_to(self._resolved_root) or resolved == self._resolved_root:
            return None
        rel_parts = resolved.relative_to(self._resolved_root).parts
        if _resolve_safe_regular_path(self._resolved_root, rel_parts) != resolved:
            return None
        return resolved

    def get_assets_snapshot(self) -> list[dict[str, Any]]:
        with self._catalog_lock:
            snapshot: list[dict[str, Any]] = []
            for asset in self.catalog.assets:
                copied = _copy_asset_dict(asset)
                vh = copied.get('videohub')
                if isinstance(vh, dict) and isinstance(vh.get('slides'), list):
                    vh['slides'] = [dict(slide) if isinstance(slide, dict) else slide for slide in vh['slides']]
                snapshot.append(copied)
            return snapshot

    def favorite(self, asset_id: str, value: bool) -> dict[str, Any]:
        with self._catalog_lock:
            return self.catalog.favorite(asset_id, value)

    def get_import_summary(self, requester_id: str | None = None) -> dict[str, Any]:
        with self._catalog_lock:
            summary: dict[str, Any] = {
                'total': len(self.catalog.assets),
                'missingCovers': self._missing_covers_count,
                'sources': dict(self._sources_count),
            }
            if requester_id is None or requester_id == self._owner_id:
                summary['rootName'] = str(self._resolved_root)
            return summary

    def _load_existing_index_records(
        self,
    ) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], dict[tuple[str, Path], dict[str, Any]]]:
        if not self._index_path.exists():
            return [], {}, {}
        raw_index = _read_regular_utf8(self._index_path)
        douyin_live_records: list[dict[str, Any]] = []
        existing_by_record_id: dict[str, dict[str, Any]] = {}
        existing_by_source_path: dict[tuple[str, Path], dict[str, Any]] = {}

        for raw_line in raw_index.split('\n'):
            stripped = raw_line.strip()
            if not stripped:
                continue
            payload = json.loads(stripped)
            if not isinstance(payload, dict):
                continue
            source = payload.get('source')
            if not isinstance(source, str) or not source:
                continue

            if source == 'douyin_live':
                continue

            resolved_media = _resolve_chosen_media(payload, source, self._resolved_root)
            if resolved_media is None:
                continue
            _, _, all_real_paths = resolved_media

            record_id = payload.get('id')
            if isinstance(record_id, str) and record_id.strip():
                existing_by_record_id.setdefault(record_id.strip(), payload)
            for real_path in all_real_paths:
                existing_by_source_path.setdefault((source, real_path), payload)

        return douyin_live_records, existing_by_record_id, existing_by_source_path

    def _scan_cinema_records(self) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        try:
            top_entries = sorted(self._resolved_root.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            return records

        for entry in top_entries:
            try:
                st = os.lstat(entry)
            except OSError:
                continue
            if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
                continue
            name_lower = entry.name.lower()
            if entry.name == '电影' or name_lower in {'movie', 'movies'}:
                source_name = 'movie'
            elif entry.name == '电视剧' or name_lower in {'tv', 'series'}:
                source_name = 'series'
            else:
                continue

            stats = SourceStats()
            scanned = scan_simple_video_tree(
                source_root=self._resolved_root,
                source_dir=entry,
                source_name=source_name,
                dir_label=entry.name,
                allowed_extensions=SIMPLE_VIDEO_EXTENSIONS,
                stats=stats,
            )
            for item in scanned:
                records.append(item.to_dict())
        return records

    def _scan_local_works_records(self) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        works_dir = self._resolved_root / '作品'
        try:
            st = os.lstat(works_dir)
        except OSError:
            return records
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            return records
        try:
            resolved_works = works_dir.resolve(strict=True)
        except OSError:
            return records
        if resolved_works.is_symlink() or not resolved_works.is_dir() or not resolved_works.is_relative_to(self._resolved_root):
            return records

        stats = SourceStats()
        scanned = scan_simple_video_tree(
            source_root=self._resolved_root,
            source_dir=resolved_works,
            source_name='local',
            dir_label='作品',
            allowed_extensions=SIMPLE_VIDEO_EXTENSIONS,
            stats=stats,
        )
        for item in scanned:
            parts = _validate_safe_relative_parts(item.relative_path)
            if parts is None:
                continue
            if _resolve_safe_regular_path(self._resolved_root, parts) is None:
                continue
            if len(parts) >= 3 and parts[0] == '作品':
                author_name = parts[1].strip()
                if author_name:
                    item.author = author_name
                    item.authors = [author_name]
            records.append(item.to_dict())
        return records

    def _merge_with_existing_record(
        self,
        fresh_record: dict[str, Any],
        source: str,
        all_real_paths: list[Path],
        existing_by_record_id: dict[str, dict[str, Any]],
        existing_by_source_path: dict[tuple[str, Path], dict[str, Any]],
    ) -> dict[str, Any]:
        existing: dict[str, Any] | None = None
        raw_id = fresh_record.get('id')
        if isinstance(raw_id, str) and raw_id.strip():
            existing = existing_by_record_id.get(raw_id.strip())
        if existing is None:
            for real_path in all_real_paths:
                existing = existing_by_source_path.get((source, real_path))
                if existing is not None:
                    break
        if existing is None:
            return fresh_record

        merged = dict(fresh_record)
        existing_id = existing.get('id')
        if isinstance(existing_id, str) and existing_id.strip():
            merged['id'] = existing_id.strip()

        for key, value in existing.items():
            if key in {'id', 'source', 'relative_path', 'relative_paths', 'dir_sources', 'extension', 'file_size'}:
                continue
            if value is None:
                continue
            current = merged.get(key)
            if current is None or current == '' or current == []:
                merged[key] = value
        return merged

    def _build_merged_records(self) -> list[dict[str, Any]]:
        douyin_live_records, existing_by_record_id, existing_by_source_path = self._load_existing_index_records()
        scanned_records, _ = scan_media_root(self._resolved_root)
        combined: list[dict[str, Any]] = [record.to_dict() for record in scanned_records]
        combined.extend(douyin_live_records)
        combined.extend(self._scan_cinema_records())
        combined.extend(self._scan_local_works_records())

        deduped: list[dict[str, Any]] = []
        seen_record_ids: set[str] = set()
        seen_asset_ids: set[str] = set()
        seen_real_paths: set[Path] = set()

        for record in combined:
            source = record.get('source')
            if not isinstance(source, str) or not source:
                continue
            resolved_media = _resolve_chosen_media(record, source, self._resolved_root)
            if resolved_media is None:
                continue
            chosen_rel_path, chosen_real_path, all_real_paths = resolved_media

            if source != 'douyin_live':
                record = self._merge_with_existing_record(
                    record,
                    source,
                    all_real_paths,
                    existing_by_record_id,
                    existing_by_source_path,
                )
                resolved_after = _resolve_chosen_media(record, source, self._resolved_root)
                if resolved_after is None:
                    continue
                chosen_rel_path, chosen_real_path, _ = resolved_after

            if chosen_real_path in seen_real_paths:
                continue

            record_id = str(record.get('id') or '')
            if record_id and record_id in seen_record_ids:
                continue
            asset_id = _compute_asset_id(record, source, chosen_rel_path)
            if asset_id in seen_asset_ids:
                continue

            if record_id:
                seen_record_ids.add(record_id)
            seen_asset_ids.add(asset_id)
            seen_real_paths.add(chosen_real_path)
            deduped.append(record)

        deduped.sort(key=lambda item: (str(item.get('source', '')), str(item.get('relative_path', '')), str(item.get('id', ''))))
        return deduped

    def _write_index_atomic(self, target_path: Path, records: list[dict[str, Any]]) -> None:
        self._validate_external_file_path(target_path, 'index')
        parent = target_path.parent
        parent.mkdir(parents=True, exist_ok=True)
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode='w',
                encoding='utf-8',
                dir=parent,
                prefix=f'.{target_path.name}.',
                suffix='.tmp',
                delete=False,
                newline='\n',
            ) as handle:
                tmp_path = handle.name
                for record in records:
                    handle.write(json.dumps(record, ensure_ascii=False))
                    handle.write('\n')
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, target_path)
            tmp_path = None
        finally:
            if tmp_path is not None:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    def _verify_root_available(self) -> None:
        if self._root_path.is_symlink() or not self._root_path.is_dir():
            raise ImportSafetyError('Media root directory is unavailable')
        try:
            resolved_now = self._root_path.resolve(strict=True)
        except OSError as exc:
            raise ImportSafetyError('Media root directory is unavailable') from exc
        if resolved_now != self._resolved_root or resolved_now.is_symlink() or not resolved_now.is_dir():
            raise ImportSafetyError('Media root directory changed or is unavailable')
        try:
            has_entries = any(True for _ in resolved_now.iterdir())
        except OSError as exc:
            raise ImportSafetyError('Media root directory is unreadable') from exc
        with self._catalog_lock:
            had_assets = len(self.catalog.assets) > 0
        if had_assets and not has_entries:
            raise ImportSafetyError('Media root directory is empty; refusing to clear catalog')

    def _execute_import(self, apply: bool) -> dict[str, Any]:
        self._verify_root_available()
        records = self._build_merged_records()

        with tempfile.TemporaryDirectory(prefix='videohub-preview-') as tmp_dir:
            preview_index = Path(tmp_dir) / 'preview-index.jsonl'
            with preview_index.open('w', encoding='utf-8', newline='\n') as handle:
                for record in records:
                    handle.write(json.dumps(record, ensure_ascii=False))
                    handle.write('\n')
            candidate_catalog = Catalog(preview_index, self._root_path, self._owner_id, self._state_path)
            sources_count, missing_covers, metadata_by_id = self._summarize_catalog(candidate_catalog, preview_index)

        with self._catalog_lock:
            current_ids = set(self._metadata_by_id.keys())
            had_assets = len(current_ids) > 0

        candidate_ids = set(metadata_by_id.keys())
        if had_assets and len(candidate_ids) == 0:
            raise ImportSafetyError('No media assets discovered; refusing to clear non-empty catalog')

        if apply:
            self._verify_root_available()
            self._write_index_atomic(self._index_path, records)
            candidate_catalog._index_path = self._index_path

            with self._catalog_lock:
                current_ids = set(self._metadata_by_id.keys())
                for asset_id, fav_value in self.catalog._favorite_overrides.items():
                    if candidate_catalog._favorite_overrides.get(asset_id) != fav_value:
                        candidate_catalog._favorite_overrides[asset_id] = fav_value
                        target_asset = candidate_catalog._assets_by_id.get(asset_id)
                        if target_asset is not None:
                            target_asset['isFavorite'] = fav_value
                added = len(candidate_ids - current_ids)
                removed = len(current_ids - candidate_ids)
                self.catalog = candidate_catalog
                self._sources_count = sources_count
                self._missing_covers_count = missing_covers
                self._metadata_by_id = metadata_by_id
                total = len(candidate_catalog.assets)
        else:
            added = len(candidate_ids - current_ids)
            removed = len(current_ids - candidate_ids)
            total = len(candidate_catalog.assets)

        return {
            'total': total,
            'missingCovers': missing_covers,
            'sources': sources_count,
            'added': added,
            'removed': removed,
        }

    def run_import(self, apply: bool) -> dict[str, Any]:
        if not self._scan_lock.acquire(blocking=False):
            raise ImportBusyError('Import scan already in progress')

        result_holder: dict[str, Any] = {}
        error_holder: list[BaseException] = []

        def worker() -> None:
            try:
                result_holder['data'] = self._execute_import(apply)
            except BaseException as exc:
                error_holder.append(exc)

        try:
            thread = threading.Thread(target=worker, name='videohub-import', daemon=True)
            thread.start()
            thread.join()
            if error_holder:
                raise error_holder[0]
            return result_holder['data']
        finally:
            self._scan_lock.release()
