from __future__ import annotations

import hashlib
import os
import stat
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

MAX_DUPLICATE_IDS = 8
HASH_CHUNK_BYTES = 262144
MAX_HASH_WORKERS = 4


def is_valid_asset_id(asset_id: str) -> bool:
    if not asset_id or asset_id != asset_id.strip():
        return False
    if '/' in asset_id or '\\' in asset_id or '\x00' in asset_id:
        return False
    if asset_id in {'.', '..'}:
        return False
    return True


def _get_primary_root(import_service: Any) -> Path | None:
    root_path = getattr(import_service, '_resolved_root', None)
    if root_path is None:
        root_path = getattr(import_service, '_root_path', None)
    if root_path is None:
        catalog = getattr(import_service, 'catalog', None)
        root_path = getattr(catalog, '_root_path', None)
    if root_path is None:
        return None
    return Path(root_path)


def _has_no_symlink_components(root_resolved: Path, target_path: Path) -> bool:
    try:
        rel_parts = target_path.relative_to(root_resolved).parts
    except ValueError:
        return False
    if not rel_parts:
        return False
    current = root_resolved
    for part in rel_parts:
        if part in {'', '.', '..'}:
            return False
        current = current / part
        try:
            if current.is_symlink():
                return False
        except OSError:
            return False
    return True


def _resolve_safe_primary_file(media_path: Any, primary_root: Path | None) -> Path | None:
    if not isinstance(media_path, Path):
        return None
    try:
        if media_path.is_symlink():
            return None
        if primary_root is not None:
            if primary_root.is_symlink():
                return None
            root_resolved = primary_root.resolve(strict=True)
            if not _has_no_symlink_components(root_resolved, media_path):
                return None
            file_resolved = media_path.resolve(strict=True)
            if not file_resolved.is_relative_to(root_resolved) or file_resolved == root_resolved:
                return None
            return file_resolved
        file_resolved = media_path.resolve(strict=True)
        if not file_resolved.is_file():
            return None
        return file_resolved
    except OSError:
        return None


def _open_regular_file_nofollow(file_path: Path) -> tuple[int, int] | None:
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
    try:
        fd = os.open(file_path, flags)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            os.close(fd)
            return None
        return fd, st.st_size
    except OSError:
        os.close(fd)
        return None


def hash_file_streaming(file_path: Path) -> str | None:
    opened = _open_regular_file_nofollow(file_path)
    if opened is None:
        return None
    fd, _ = opened
    digest = hashlib.sha256()
    try:
        with os.fdopen(fd, 'rb') as fp:
            while True:
                chunk = fp.read(HASH_CHUNK_BYTES)
                if not chunk:
                    break
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return None


def stat_file_size(file_path: Path) -> int | None:
    opened = _open_regular_file_nofollow(file_path)
    if opened is None:
        return None
    fd, file_size = opened
    os.close(fd)
    return file_size


class DuplicatesService:
    def __init__(
        self,
        import_service: Any,
        sources_service: Any | None = None,
        max_workers: int = MAX_HASH_WORKERS,
    ) -> None:
        self._import_service = import_service
        self._sources_service = sources_service
        self._max_workers = max(1, min(max_workers, MAX_DUPLICATE_IDS))
        self._executor = ThreadPoolExecutor(
            max_workers=self._max_workers,
            thread_name_prefix='videohub-dup',
        )

    def _resolve_asset_path(self, asset_id: str) -> Path | None:
        if not is_valid_asset_id(asset_id):
            return None
        if self._import_service.has_asset(asset_id):
            media_path = self._import_service.get_media_path(asset_id)
            primary_root = _get_primary_root(self._import_service)
            return _resolve_safe_primary_file(media_path, primary_root)
        if self._sources_service is not None and self._sources_service.has_asset(asset_id):
            media_path = self._sources_service.get_media_path(asset_id)
            if not isinstance(media_path, Path):
                return None
            try:
                if media_path.is_symlink():
                    return None
            except OSError:
                return None
            return media_path
        return None

    def _dedupe_ids(self, asset_ids: list[str]) -> list[str]:
        seen: set[str] = set()
        ordered: list[str] = []
        for asset_id in asset_ids:
            if asset_id not in seen:
                seen.add(asset_id)
                ordered.append(asset_id)
        return ordered

    def _hash_one(self, asset_id: str) -> tuple[str, str | None]:
        file_path = self._resolve_asset_path(asset_id)
        if file_path is None:
            return asset_id, None
        return asset_id, hash_file_streaming(file_path)

    def _stat_one(self, asset_id: str) -> tuple[str, int | None]:
        file_path = self._resolve_asset_path(asset_id)
        if file_path is None:
            return asset_id, None
        return asset_id, stat_file_size(file_path)

    def hash_assets(self, asset_ids: list[str]) -> dict[str, Any]:
        ordered_ids = self._dedupe_ids(asset_ids)
        if not ordered_ids:
            return {'results': [], 'skipped': []}
        futures = [self._executor.submit(self._hash_one, asset_id) for asset_id in ordered_ids]
        results: list[dict[str, str]] = []
        skipped: list[str] = []
        for future in futures:
            asset_id, digest = future.result()
            if digest is None:
                skipped.append(asset_id)
            else:
                results.append({'id': asset_id, 'sha256': digest})
        return {'results': results, 'skipped': skipped}

    def stat_assets(self, asset_ids: list[str]) -> dict[str, Any]:
        ordered_ids = self._dedupe_ids(asset_ids)
        if not ordered_ids:
            return {'results': [], 'skipped': []}
        futures = [self._executor.submit(self._stat_one, asset_id) for asset_id in ordered_ids]
        results: list[dict[str, Any]] = []
        skipped: list[str] = []
        for future in futures:
            asset_id, file_size = future.result()
            if file_size is None:
                skipped.append(asset_id)
            else:
                results.append({'id': asset_id, 'size': file_size})
        return {'results': results, 'skipped': skipped}

    def close(self) -> None:
        self._executor.shutdown(wait=False)
