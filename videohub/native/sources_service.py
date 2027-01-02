from __future__ import annotations

import base64
import hashlib
import json
import os
import stat
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Sequence

ALLOWED_VIDEO_EXTENSIONS: frozenset[str] = frozenset({'.mp4', '.mov', '.m4v', '.webm', '.mkv'})
COVER_IMAGE_EXTENSIONS: tuple[str, ...] = ('.jpg', '.jpeg', '.png', '.webp', '.avif')

VIDEO_MIME_TYPES: dict[str, str] = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.m4v': 'video/x-m4v',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
}

STATE_VERSION = 1
MAX_SOURCES_DEFAULT = 64
MAX_SCAN_DEPTH = 32
MAX_FILES_PER_SOURCE = 50000


class SourceError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class SourceBusyError(SourceError):
    def __init__(self, message: str = 'Source scan already in progress') -> None:
        super().__init__(409, 'SOURCE_BUSY', message)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def _format_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def _clean_name(value: Any, fallback: str) -> str:
    if isinstance(value, str):
        cleaned = ' '.join(value.replace('\x00', '').splitlines()).strip()
        if cleaned:
            return cleaned[:120]
    return fallback[:120] if fallback else 'source'


def _stable_source_id(canonical_path: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f'videohub:source-root:{canonical_path}'))


def _stable_asset_id(source_id: str, rel_posix: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f'videohub:source-asset:{source_id}:{rel_posix}'))


def _has_symlink_component(path: Path) -> bool:
    current = Path(path.anchor) if path.anchor else Path('.')
    for part in path.parts:
        if part == path.anchor or part in ('', '.'):
            continue
        current = current / part
        try:
            st = os.lstat(current)
        except OSError:
            return False
        if stat.S_ISLNK(st.st_mode):
            return True
    return False


def _validate_allowed_root(root: Path) -> Path:
    raw = Path(root)
    if not raw.is_absolute():
        raise ValueError('Allowed root must be an absolute path')
    if _has_symlink_component(raw):
        raise ValueError('Allowed root must not contain symlinks')
    if not raw.exists() or not raw.is_dir():
        raise ValueError('Allowed root must be an existing directory')
    resolved = raw.resolve(strict=True)
    if not resolved.is_dir():
        raise ValueError('Allowed root must be a directory')
    return resolved


def _resolve_safe_source_dir(raw_path: str, allowed_roots: tuple[Path, ...]) -> Path:
    if not allowed_roots:
        raise SourceError(403, 'ALLOWED_ROOTS_NOT_CONFIGURED', 'No allowed source roots configured')
    if not isinstance(raw_path, str) or not raw_path.strip() or '\x00' in raw_path:
        raise SourceError(400, 'INVALID_PATH', 'A valid absolute directory path is required')
    candidate = Path(raw_path.strip())
    if not candidate.is_absolute():
        raise SourceError(400, 'INVALID_PATH', 'Source path must be an absolute path')
    if '..' in candidate.parts:
        raise SourceError(400, 'INVALID_PATH', 'Source path must not contain parent traversal')
    if _has_symlink_component(candidate):
        raise SourceError(403, 'SYMLINK_FORBIDDEN', 'Source path must not contain symlinks')
    try:
        st = os.lstat(candidate)
    except PermissionError as exc:
        raise SourceError(403, 'PERMISSION_DENIED', 'Permission denied accessing source directory') from exc
    except OSError as exc:
        raise SourceError(404, 'PATH_NOT_FOUND', 'Source directory does not exist') from exc
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
        raise SourceError(400, 'NOT_A_DIRECTORY', 'Source path must be a regular directory')
    try:
        resolved = candidate.resolve(strict=True)
    except OSError as exc:
        raise SourceError(404, 'PATH_NOT_FOUND', 'Source directory is unavailable') from exc
    if not any(resolved.is_relative_to(root) for root in allowed_roots):
        raise SourceError(403, 'PATH_OUTSIDE_ALLOWED_ROOTS', 'Source path is outside allowed roots')
    return resolved


def _is_dir_online(raw_path: str, allowed_roots: tuple[Path, ...]) -> bool:
    try:
        resolved = _resolve_safe_source_dir(raw_path, allowed_roots)
        with os.scandir(resolved) as it:
            next(it, None)
        return True
    except (SourceError, OSError):
        return False


def _resolve_safe_child_file(source_root: Path, rel_posix: str) -> Path | None:
    if not rel_posix or '\x00' in rel_posix or '\\' in rel_posix or rel_posix.startswith('/'):
        return None
    parts = rel_posix.split('/')
    if any(part in ('', '.', '..') for part in parts):
        return None
    current = source_root
    last_index = len(parts) - 1
    for idx, part in enumerate(parts):
        current = current / part
        try:
            st = os.lstat(current)
        except OSError:
            return None
        if stat.S_ISLNK(st.st_mode):
            return None
        if idx < last_index:
            if not stat.S_ISDIR(st.st_mode):
                return None
        elif not stat.S_ISREG(st.st_mode):
            return None
    try:
        resolved = current.resolve(strict=True)
    except OSError:
        return None
    if not resolved.is_relative_to(source_root) or resolved == source_root:
        return None
    return resolved


def _find_cover_in_dir(entries_by_lower: dict[str, Path], stem_lower: str) -> Path | None:
    for ext in COVER_IMAGE_EXTENSIONS:
        candidate = entries_by_lower.get(f'{stem_lower}{ext}')
        if candidate is not None:
            return candidate
    return None


def _build_asset_dto(
    source_id: str,
    source_name: str,
    rel_posix: str,
    file_name: str,
    file_size: int,
    mtime_ts: float,
    owner_id: str,
    has_cover: bool,
    is_favorite: bool,
    is_offline: bool,
    library_id: str | None,
) -> dict[str, Any]:
    asset_id = _stable_asset_id(source_id, rel_posix)
    ext = PurePosixPath(file_name).suffix.lower()
    mime_type = VIDEO_MIME_TYPES.get(ext, 'video/mp4')
    mtime_dt = datetime.fromtimestamp(mtime_ts, tz=timezone.utc)
    iso_time = _format_iso_utc(mtime_dt)
    original_path = f'/videohub/sources/{source_id}/{rel_posix}'
    checksum = base64.b64encode(hashlib.sha1(original_path.encode('utf-8')).digest()).decode('ascii')

    return {
        'id': asset_id,
        'type': 'VIDEO',
        'thumbhash': None,
        'originalMimeType': mime_type,
        'localDateTime': iso_time,
        'duration': None,
        'livePhotoVideoId': None,
        'hasMetadata': True,
        'width': None,
        'height': None,
        'createdAt': iso_time,
        'ownerId': owner_id,
        'libraryId': library_id,
        'originalPath': original_path,
        'originalFileName': file_name,
        'fileCreatedAt': iso_time,
        'fileModifiedAt': iso_time,
        'updatedAt': iso_time,
        'isFavorite': is_favorite,
        'isArchived': False,
        'isTrashed': False,
        'isOffline': is_offline,
        'visibility': 'timeline',
        'exifInfo': {
            'make': None,
            'model': None,
            'exifImageWidth': None,
            'exifImageHeight': None,
            'fileSizeInByte': file_size,
            'orientation': None,
            'dateTimeOriginal': iso_time,
            'modifyDate': iso_time,
            'timeZone': 'UTC',
            'lensModel': None,
            'fNumber': None,
            'focalLength': None,
            'iso': None,
            'exposureTime': None,
            'latitude': None,
            'longitude': None,
            'city': None,
            'state': None,
            'country': None,
            'description': PurePosixPath(file_name).stem,
            'projectionType': None,
            'rating': None,
        },
        'tags': [],
        'people': [],
        'checksum': checksum,
        'stack': None,
        'duplicateId': None,
        'isEdited': False,
        'videohub': {
            'liked': False,
            'bookmarked': False,
            'path': rel_posix,
            'likes': 0,
            'collects': 0,
            'published': iso_time,
            'link': '',
            'hasCover': has_cover,
            'width': 0,
            'height': 0,
            'caption': PurePosixPath(file_name).stem,
            'kind': 'source',
            'sourceId': source_id,
            'sourceName': source_name,
            'online': not is_offline,
        },
    }


def _scan_directory_readonly(
    source_id: str,
    source_name: str,
    source_root: Path,
    owner_id: str,
    favorite_overrides: dict[str, bool],
    library_id: str | None,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, str]]:
    assets: list[dict[str, Any]] = []
    rel_media_by_id: dict[str, str] = {}
    rel_cover_by_id: dict[str, str] = {}
    scanned_files = 0

    stack: list[tuple[Path, str, int]] = [(source_root, '', 0)]
    while stack:
        current_dir, rel_dir, depth = stack.pop()
        if depth > MAX_SCAN_DEPTH:
            raise SourceError(
                400,
                'SCAN_LIMIT_EXCEEDED',
                f'Source directory exceeds maximum scan depth ({MAX_SCAN_DEPTH})',
            )
        try:
            dir_entries = list(os.scandir(current_dir))
        except PermissionError as exc:
            raise SourceError(
                403,
                'PERMISSION_DENIED',
                'Permission denied while scanning source directory',
            ) from exc
        except OSError as exc:
            raise SourceError(
                503,
                'SCAN_FAILED',
                'Source directory became unavailable during scan',
            ) from exc

        dir_entries.sort(key=lambda entry: entry.name.lower())
        regular_files: list[os.DirEntry[str]] = []
        image_by_lower: dict[str, Path] = {}
        subdirs: list[tuple[Path, str]] = []

        for entry in dir_entries:
            if entry.name.startswith('.'):
                continue
            try:
                if entry.is_symlink():
                    continue
                if entry.is_dir(follow_symlinks=False):
                    next_rel = f'{rel_dir}/{entry.name}' if rel_dir else entry.name
                    subdirs.append((Path(entry.path), next_rel))
                elif entry.is_file(follow_symlinks=False):
                    regular_files.append(entry)
                    suffix = Path(entry.name).suffix.lower()
                    if suffix in COVER_IMAGE_EXTENSIONS:
                        image_by_lower[entry.name.lower()] = Path(entry.path)
            except PermissionError as exc:
                raise SourceError(
                    403,
                    'PERMISSION_DENIED',
                    'Permission denied while scanning source directory',
                ) from exc
            except OSError as exc:
                raise SourceError(
                    503,
                    'SCAN_FAILED',
                    'Source directory became unavailable during scan',
                ) from exc

        for sub_path, sub_rel in reversed(subdirs):
            stack.append((sub_path, sub_rel, depth + 1))

        for entry in regular_files:
            suffix = Path(entry.name).suffix.lower()
            if suffix not in ALLOWED_VIDEO_EXTENSIONS:
                continue
            if scanned_files >= MAX_FILES_PER_SOURCE:
                raise SourceError(
                    400,
                    'SCAN_LIMIT_EXCEEDED',
                    f'Source directory exceeds maximum file limit ({MAX_FILES_PER_SOURCE})',
                )
            try:
                st = entry.stat(follow_symlinks=False)
            except PermissionError as exc:
                raise SourceError(
                    403,
                    'PERMISSION_DENIED',
                    'Permission denied while scanning source directory',
                ) from exc
            except OSError as exc:
                raise SourceError(
                    503,
                    'SCAN_FAILED',
                    'Source directory became unavailable during scan',
                ) from exc
            if not stat.S_ISREG(st.st_mode):
                continue
            rel_posix = f'{rel_dir}/{entry.name}' if rel_dir else entry.name
            stem_lower = Path(entry.name).stem.lower()
            cover_path = _find_cover_in_dir(image_by_lower, stem_lower)
            cover_rel: str | None = None
            if cover_path is not None:
                cover_rel = f'{rel_dir}/{cover_path.name}' if rel_dir else cover_path.name

            asset_id = _stable_asset_id(source_id, rel_posix)
            dto = _build_asset_dto(
                source_id=source_id,
                source_name=source_name,
                rel_posix=rel_posix,
                file_name=entry.name,
                file_size=st.st_size,
                mtime_ts=st.st_mtime,
                owner_id=owner_id,
                has_cover=cover_rel is not None,
                is_favorite=bool(favorite_overrides.get(asset_id, False)),
                is_offline=False,
                library_id=library_id,
            )
            assets.append(dto)
            rel_media_by_id[asset_id] = rel_posix
            if cover_rel is not None:
                rel_cover_by_id[asset_id] = cover_rel
            scanned_files += 1

    assets.sort(key=lambda item: (item.get('createdAt', ''), item.get('id', '')), reverse=True)
    return assets, rel_media_by_id, rel_cover_by_id


class SourcesService:
    def __init__(
        self,
        state_path: Path,
        owner_id: str,
        allowed_roots: Sequence[Path] = (),
        max_sources: int = MAX_SOURCES_DEFAULT,
    ) -> None:
        self._state_path = Path(state_path)
        self._owner_id = str(owner_id).strip()
        if not self._owner_id:
            raise ValueError('owner_id must not be empty')
        self._allowed_roots = tuple(_validate_allowed_root(root) for root in allowed_roots)
        self._max_sources = max_sources

        self._validate_state_path()

        self._data_lock = threading.Lock()
        self._scan_lock = threading.Lock()

        self._sources: dict[str, dict[str, Any]] = {}
        self._favorites: dict[str, bool] = {}
        self._assets_by_id: dict[str, dict[str, Any]] = {}
        self._asset_source_by_id: dict[str, str] = {}
        self._asset_rel_media: dict[str, str] = {}
        self._asset_rel_cover: dict[str, str] = {}

        self._load_state()

    def _validate_state_path(self) -> None:
        if self._state_path.is_symlink():
            raise ValueError('sources state path must not be a symlink')
        if self._state_path.exists() and not self._state_path.is_file():
            raise ValueError('sources state path must be a regular file')
        parent = self._state_path.parent
        if parent.is_symlink():
            raise ValueError('sources state parent must not be a symlink')
        resolved_target = parent.resolve() / self._state_path.name
        for root in self._allowed_roots:
            if resolved_target.is_relative_to(root):
                raise ValueError('sources state path must be outside allowed source roots')

    def _load_state(self) -> None:
        if not self._state_path.exists():
            return
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
        fd = os.open(self._state_path, flags)
        with os.fdopen(fd, 'r', encoding='utf-8') as handle:
            raw = json.load(handle)
        if not isinstance(raw, dict):
            return
        favorites = raw.get('favorites')
        if isinstance(favorites, dict):
            self._favorites = {str(k): bool(v) for k, v in favorites.items()}
        sources_list = raw.get('sources')
        if not isinstance(sources_list, list):
            return
        for entry in sources_list:
            if not isinstance(entry, dict):
                continue
            source_id = entry.get('id')
            path_str = entry.get('path')
            if not isinstance(source_id, str) or not isinstance(path_str, str):
                continue
            name = _clean_name(entry.get('name'), Path(path_str).name or source_id)
            online = bool(entry.get('online', False))
            count = int(entry.get('count', 0)) if isinstance(entry.get('count'), int) else 0
            library_id = entry.get('libraryId') if isinstance(entry.get('libraryId'), str) else None
            cached_items = entry.get('items') if isinstance(entry.get('items'), list) else []

            self._sources[source_id] = {
                'id': source_id,
                'name': name,
                'path': path_str,
                'online': online,
                'count': count,
                'libraryId': library_id,
                'lastScannedAt': entry.get('lastScannedAt') if isinstance(entry.get('lastScannedAt'), str) else None,
                'items': cached_items,
            }
            self._rebuild_source_index_locked(source_id)

    def _rebuild_source_index_locked(self, source_id: str) -> None:
        to_remove = [aid for aid, sid in self._asset_source_by_id.items() if sid == source_id]
        for aid in to_remove:
            self._assets_by_id.pop(aid, None)
            self._asset_source_by_id.pop(aid, None)
            self._asset_rel_media.pop(aid, None)
            self._asset_rel_cover.pop(aid, None)

        source = self._sources.get(source_id)
        if source is None:
            return
        is_offline = not bool(source['online'])
        for item in source['items']:
            if not isinstance(item, dict):
                continue
            rel_posix = item.get('relPath')
            file_name = item.get('fileName')
            if not isinstance(rel_posix, str) or not isinstance(file_name, str):
                continue
            if PurePosixPath(rel_posix).suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
                continue
            file_size = item.get('fileSize') if isinstance(item.get('fileSize'), int) else 0
            mtime_ts = float(item.get('mtime', 0.0)) if isinstance(item.get('mtime'), (int, float)) else 0.0
            cover_rel = item.get('coverRel') if isinstance(item.get('coverRel'), str) else None
            if cover_rel is not None and PurePosixPath(cover_rel).suffix.lower() not in COVER_IMAGE_EXTENSIONS:
                cover_rel = None
            asset_id = _stable_asset_id(source_id, rel_posix)
            dto = _build_asset_dto(
                source_id=source_id,
                source_name=source['name'],
                rel_posix=rel_posix,
                file_name=file_name,
                file_size=file_size,
                mtime_ts=mtime_ts,
                owner_id=self._owner_id,
                has_cover=cover_rel is not None,
                is_favorite=bool(self._favorites.get(asset_id, False)),
                is_offline=is_offline,
                library_id=source.get('libraryId'),
            )
            self._assets_by_id[asset_id] = dto
            self._asset_source_by_id[asset_id] = source_id
            self._asset_rel_media[asset_id] = rel_posix
            if cover_rel is not None:
                self._asset_rel_cover[asset_id] = cover_rel

    def _persist_state_locked(self) -> None:
        self._state_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            'version': STATE_VERSION,
            'favorites': self._favorites,
            'sources': list(self._sources.values()),
        }
        data = json.dumps(payload, ensure_ascii=False, indent=2).encode('utf-8')
        fd, tmp_name = tempfile.mkstemp(
            prefix=f'.{self._state_path.name}.',
            suffix='.tmp',
            dir=str(self._state_path.parent),
        )
        try:
            with os.fdopen(fd, 'wb') as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_name, self._state_path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    def _public_source_dict(self, source: dict[str, Any], online_override: bool | None = None) -> dict[str, Any]:
        online = bool(source['online']) if online_override is None else online_override
        result: dict[str, Any] = {
            'id': source['id'],
            'name': source['name'],
            'path': source['path'],
            'online': online,
            'count': int(source['count']),
        }
        if source.get('libraryId'):
            result['libraryId'] = source['libraryId']
        return result

    def list_sources(self) -> list[dict[str, Any]]:
        with self._data_lock:
            snapshot = [dict(s) for s in self._sources.values()]
        result: list[dict[str, Any]] = []
        for source in snapshot:
            live_online = _is_dir_online(source['path'], self._allowed_roots) if self._allowed_roots else bool(source['online'])
            effective_online = bool(source['online']) and live_online
            result.append(self._public_source_dict(source, online_override=effective_online))
        result.sort(key=lambda item: (item['name'].lower(), item['id']))
        return result

    def add_source(self, raw_path: str, name: str | None = None, library_id: str | None = None) -> dict[str, Any]:
        if not self._scan_lock.acquire(blocking=False):
            raise SourceBusyError()
        try:
            resolved = _resolve_safe_source_dir(raw_path, self._allowed_roots)
            canonical_path = str(resolved)
            source_id = _stable_source_id(canonical_path)
            display_name = _clean_name(name, resolved.name or canonical_path)
            clean_library_id = library_id.strip() if isinstance(library_id, str) and library_id.strip() else None

            with self._data_lock:
                if source_id in self._sources:
                    raise SourceError(409, 'SOURCE_EXISTS', 'Source directory already registered')
                if len(self._sources) >= self._max_sources:
                    raise SourceError(400, 'MAX_SOURCES_REACHED', 'Maximum number of sources reached')
                favorites_copy = dict(self._favorites)

            assets, rel_media, rel_cover = _scan_directory_readonly(
                source_id=source_id,
                source_name=display_name,
                source_root=resolved,
                owner_id=self._owner_id,
                favorite_overrides=favorites_copy,
                library_id=clean_library_id,
            )
            cached_items = self._serialize_items(assets, rel_media, rel_cover)

            with self._data_lock:
                self._sources[source_id] = {
                    'id': source_id,
                    'name': display_name,
                    'path': canonical_path,
                    'online': True,
                    'count': len(cached_items),
                    'libraryId': clean_library_id,
                    'lastScannedAt': _utc_now_iso(),
                    'items': cached_items,
                }
                self._rebuild_source_index_locked(source_id)
                self._persist_state_locked()
                return self._public_source_dict(self._sources[source_id])
        finally:
            self._scan_lock.release()

    def scan_sources(self, source_id: str | None = None) -> dict[str, Any]:
        if not self._scan_lock.acquire(blocking=False):
            raise SourceBusyError()
        try:
            with self._data_lock:
                if source_id is not None:
                    if source_id not in self._sources:
                        raise SourceError(404, 'SOURCE_NOT_FOUND', 'Source not found')
                    target_ids = [source_id]
                else:
                    target_ids = list(self._sources.keys())
                targets = [(sid, dict(self._sources[sid])) for sid in target_ids]
                favorites_copy = dict(self._favorites)

            scanned_ids: list[str] = []
            offline_ids: list[str] = []

            for sid, source in targets:
                raw_path = source['path']
                prev_count = int(source['count'])
                try:
                    resolved = _resolve_safe_source_dir(raw_path, self._allowed_roots)
                    assets, rel_media, rel_cover = _scan_directory_readonly(
                        source_id=sid,
                        source_name=source['name'],
                        source_root=resolved,
                        owner_id=self._owner_id,
                        favorite_overrides=favorites_copy,
                        library_id=source.get('libraryId'),
                    )
                except SourceError:
                    with self._data_lock:
                        if sid in self._sources:
                            self._sources[sid]['online'] = False
                            self._rebuild_source_index_locked(sid)
                    offline_ids.append(sid)
                    continue
                if prev_count > 0 and len(assets) == 0:
                    with self._data_lock:
                        if sid in self._sources:
                            self._sources[sid]['online'] = False
                            self._rebuild_source_index_locked(sid)
                    offline_ids.append(sid)
                    continue

                cached_items = self._serialize_items(assets, rel_media, rel_cover)
                with self._data_lock:
                    if sid in self._sources:
                        self._sources[sid]['online'] = True
                        self._sources[sid]['count'] = len(cached_items)
                        self._sources[sid]['lastScannedAt'] = _utc_now_iso()
                        self._sources[sid]['items'] = cached_items
                        self._rebuild_source_index_locked(sid)
                scanned_ids.append(sid)

            with self._data_lock:
                self._persist_state_locked()
                sources_out = [self._public_source_dict(s) for s in self._sources.values()]
                sources_out.sort(key=lambda item: (item['name'].lower(), item['id']))

            return {
                'sources': sources_out,
                'scanned': scanned_ids,
                'offline': offline_ids,
            }
        finally:
            self._scan_lock.release()

    def remove_source(self, source_id: str) -> dict[str, Any]:
        if not isinstance(source_id, str) or not source_id.strip():
            raise SourceError(400, 'INVALID_ID', 'Source id is required')
        if not self._scan_lock.acquire(blocking=False):
            raise SourceBusyError()
        try:
            with self._data_lock:
                if source_id not in self._sources:
                    raise SourceError(404, 'SOURCE_NOT_FOUND', 'Source not found')
                del self._sources[source_id]
                self._rebuild_source_index_locked(source_id)
                self._persist_state_locked()
                sources_out = [self._public_source_dict(s) for s in self._sources.values()]
                sources_out.sort(key=lambda item: (item['name'].lower(), item['id']))
            return {'removed': source_id, 'sources': sources_out}
        finally:
            self._scan_lock.release()

    def _serialize_items(
        self,
        assets: list[dict[str, Any]],
        rel_media: dict[str, str],
        rel_cover: dict[str, str],
    ) -> list[dict[str, Any]]:
        serialized: list[dict[str, Any]] = []
        for asset in assets:
            aid = asset['id']
            rel_posix = rel_media.get(aid)
            if not rel_posix:
                continue
            exif = asset.get('exifInfo') or {}
            file_size = exif.get('fileSizeInByte') if isinstance(exif.get('fileSizeInByte'), int) else 0
            created_str = str(asset.get('createdAt') or '')
            try:
                mtime_ts = datetime.fromisoformat(created_str.replace('Z', '+00:00')).timestamp()
            except ValueError:
                mtime_ts = 0.0
            serialized.append(
                {
                    'relPath': rel_posix,
                    'fileName': asset['originalFileName'],
                    'fileSize': file_size,
                    'mtime': mtime_ts,
                    'coverRel': rel_cover.get(aid),
                }
            )
        return serialized

    def has_asset(self, asset_id: str) -> bool:
        with self._data_lock:
            return asset_id in self._assets_by_id

    def get_assets_snapshot(self) -> list[dict[str, Any]]:
        with self._data_lock:
            return [json.loads(json.dumps(dto)) for dto in self._assets_by_id.values()]

    def get_media_path(self, asset_id: str) -> Path | None:
        with self._data_lock:
            sid = self._asset_source_by_id.get(asset_id)
            rel_posix = self._asset_rel_media.get(asset_id)
            source = self._sources.get(sid) if sid else None
            if source is None or not source.get('online') or not rel_posix:
                return None
            raw_root = source['path']
        if PurePosixPath(rel_posix).suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
            return None
        try:
            resolved_root = _resolve_safe_source_dir(raw_root, self._allowed_roots)
        except SourceError:
            return None
        resolved_file = _resolve_safe_child_file(resolved_root, rel_posix)
        if resolved_file is None or resolved_file.suffix.lower() not in ALLOWED_VIDEO_EXTENSIONS:
            return None
        return resolved_file

    def get_cover(self, asset_id: str) -> Path | None:
        with self._data_lock:
            sid = self._asset_source_by_id.get(asset_id)
            rel_cover = self._asset_rel_cover.get(asset_id)
            source = self._sources.get(sid) if sid else None
            if source is None or not source.get('online') or not rel_cover:
                return None
            raw_root = source['path']
        if PurePosixPath(rel_cover).suffix.lower() not in COVER_IMAGE_EXTENSIONS:
            return None
        try:
            resolved_root = _resolve_safe_source_dir(raw_root, self._allowed_roots)
        except SourceError:
            return None
        resolved_file = _resolve_safe_child_file(resolved_root, rel_cover)
        if resolved_file is None or resolved_file.suffix.lower() not in COVER_IMAGE_EXTENSIONS:
            return None
        return resolved_file

    def favorite(self, asset_id: str, value: bool) -> dict[str, Any]:
        with self._data_lock:
            asset = self._assets_by_id.get(asset_id)
            if asset is None:
                raise KeyError(asset_id)
            next_val = bool(value)
            self._favorites[asset_id] = next_val
            asset['isFavorite'] = next_val
            self._persist_state_locked()
            return json.loads(json.dumps(asset))
