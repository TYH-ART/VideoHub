from __future__ import annotations

import errno
import os
import stat
import sys
import threading
import uuid
from pathlib import Path
from typing import BinaryIO

VIDEOHUB_DIR = Path(__file__).resolve().parent.parent
if str(VIDEOHUB_DIR) not in sys.path:
    sys.path.insert(0, str(VIDEOHUB_DIR))

from videohub_scan.scanner import SIMPLE_VIDEO_EXTENSIONS

MAX_UPLOAD_BYTES = 20 * 1024 * 1024 * 1024
UPLOAD_CHUNK_BYTES = 262144
UPLOAD_CANDIDATE_EXTENSIONS: frozenset[str] = frozenset({'.mp4', '.mov', '.m4v', '.webm', '.mkv'})
ALLOWED_UPLOAD_EXTENSIONS: frozenset[str] = UPLOAD_CANDIDATE_EXTENSIONS & SIMPLE_VIDEO_EXTENSIONS
VALID_UPLOAD_KINDS: frozenset[str] = frozenset({'local', 'movie', 'series'})


class UploadError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _has_control_chars(value: str) -> bool:
    return any(ord(ch) < 32 or ord(ch) == 127 for ch in value)


def _validate_segment(raw_value: str | None, field_name: str) -> str:
    if not isinstance(raw_value, str):
        raise UploadError(400, f'INVALID_{field_name.upper()}', f'{field_name} is required')
    if raw_value != raw_value.strip() or not raw_value:
        raise UploadError(400, f'INVALID_{field_name.upper()}', f'{field_name} must be a non-empty name without leading or trailing whitespace')
    if _has_control_chars(raw_value) or '/' in raw_value or '\\' in raw_value:
        raise UploadError(400, 'INVALID_PATH', f'{field_name} contains forbidden path characters')
    if raw_value in {'.', '..'} or raw_value.startswith('.'):
        raise UploadError(400, 'INVALID_PATH', f'{field_name} must not start with a dot or use relative segments')
    if len(raw_value.encode('utf-8')) > 255:
        raise UploadError(400, 'NAME_TOO_LONG', f'{field_name} exceeds maximum byte length')
    return raw_value


class UploadService:
    def __init__(
        self,
        root_path: Path,
        max_bytes: int = MAX_UPLOAD_BYTES,
        chunk_bytes: int = UPLOAD_CHUNK_BYTES,
    ) -> None:
        if max_bytes <= 0:
            raise ValueError('max_bytes must be positive')
        if chunk_bytes <= 0:
            raise ValueError('chunk_bytes must be positive')

        self._root_path = Path(root_path)
        if self._root_path.is_symlink() or not self._root_path.is_dir():
            raise ValueError('root must be an existing non-symlink directory')
        self._resolved_root = self._root_path.resolve(strict=True)
        if self._resolved_root.is_symlink() or not self._resolved_root.is_dir():
            raise ValueError('root must be an existing non-symlink directory')

        self.max_bytes = max_bytes
        self.chunk_bytes = chunk_bytes
        self._place_lock = threading.Lock()

    def _build_relative_parts(self, kind: str, author: str | None, name: str) -> tuple[str, ...]:
        if kind not in VALID_UPLOAD_KINDS:
            raise UploadError(400, 'INVALID_KIND', 'kind must be one of local, movie, series')

        safe_name = _validate_segment(name, 'name')
        ext = Path(safe_name).suffix.lower()
        if ext not in ALLOWED_UPLOAD_EXTENSIONS:
            raise UploadError(400, 'INVALID_EXTENSION', 'Unsupported video file extension')

        if kind == 'local':
            if author is None or author.strip() == '':
                if isinstance(author, str) and _has_control_chars(author):
                    raise UploadError(400, 'INVALID_PATH', 'author contains forbidden characters')
                return ('作品', safe_name)
            safe_author = _validate_segment(author, 'author')
            return ('作品', safe_author, safe_name)

        if kind == 'movie':
            if isinstance(author, str) and (_has_control_chars(author) or '/' in author or '\\' in author):
                raise UploadError(400, 'INVALID_PATH', 'author contains forbidden characters')
            return ('电影', safe_name)

        if author is None or author.strip() == '':
            raise UploadError(400, 'MISSING_AUTHOR', 'author is required as series title when kind is series')
        safe_series = _validate_segment(author, 'author')
        return ('电视剧', safe_series, safe_name)

    def _verify_resolved_within_root(self, candidate: Path) -> None:
        resolved = candidate.resolve(strict=True)
        if not resolved.is_relative_to(self._resolved_root) or resolved == self._resolved_root:
            raise UploadError(403, 'PATH_OUTSIDE_ROOT', 'Resolved target escapes media root')

    def _check_existing_ancestors_and_dest(self, parts: tuple[str, ...]) -> Path:
        current = self._resolved_root
        parent_missing = False
        for dir_part in parts[:-1]:
            current = current / dir_part
            try:
                st = os.lstat(current)
            except FileNotFoundError:
                parent_missing = True
                continue
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to inspect target directory: {exc}') from exc

            if stat.S_ISLNK(st.st_mode):
                raise UploadError(403, 'SYMLINK_FORBIDDEN', 'Symlink directory is forbidden')
            if not stat.S_ISDIR(st.st_mode):
                raise UploadError(409, 'PARENT_CONFLICT', 'Parent path exists as a non-directory entry')
            self._verify_resolved_within_root(current)

        dest_path = current / parts[-1]
        if not parent_missing:
            try:
                os.lstat(dest_path)
            except FileNotFoundError:
                pass
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to inspect destination path: {exc}') from exc
            else:
                raise UploadError(409, 'ALREADY_EXISTS', 'Target file already exists')
        return dest_path

    def _ensure_safe_parent_dirs(self, dir_parts: tuple[str, ...]) -> Path:
        current = self._resolved_root
        for dir_part in dir_parts:
            current = current / dir_part
            try:
                os.mkdir(current, 0o755)
            except FileExistsError:
                pass
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to create target directory: {exc}') from exc

            try:
                st = os.lstat(current)
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to verify target directory: {exc}') from exc

            if stat.S_ISLNK(st.st_mode):
                raise UploadError(403, 'SYMLINK_FORBIDDEN', 'Symlink directory is forbidden')
            if not stat.S_ISDIR(st.st_mode):
                raise UploadError(409, 'PARENT_CONFLICT', 'Parent path exists as a non-directory entry')
            self._verify_resolved_within_root(current)
        return current

    def resolve_target(self, kind: str, author: str | None, name: str) -> tuple[Path, str]:
        parts = self._build_relative_parts(kind, author, name)
        dest_path = self._check_existing_ancestors_and_dest(parts)
        return dest_path, '/'.join(parts)

    def save_stream(
        self,
        kind: str,
        author: str | None,
        name: str,
        stream: BinaryIO,
        content_length: int,
    ) -> str:
        if isinstance(content_length, bool) or not isinstance(content_length, int) or content_length <= 0:
            raise UploadError(400, 'INVALID_CONTENT_LENGTH', 'Content-Length must be a positive integer')
        if content_length > self.max_bytes:
            raise UploadError(413, 'PAYLOAD_TOO_LARGE', f'Upload exceeds maximum size of {self.max_bytes} bytes')

        parts = self._build_relative_parts(kind, author, name)
        rel_posix = '/'.join(parts)

        with self._place_lock:
            self._check_existing_ancestors_and_dest(parts)
            parent_dir = self._ensure_safe_parent_dirs(parts[:-1])
            dest_path = parent_dir / parts[-1]
            try:
                os.lstat(dest_path)
            except FileNotFoundError:
                pass
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to inspect destination path: {exc}') from exc
            else:
                raise UploadError(409, 'ALREADY_EXISTS', 'Target file already exists')

            tmp_path = parent_dir / f'.videohub-upload-{uuid.uuid4().hex}.tmp'
            open_flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
            try:
                fd = os.open(tmp_path, open_flags, 0o644)
            except FileExistsError as exc:
                raise UploadError(500, 'TEMP_FILE_CONFLICT', 'Temporary upload file collision') from exc
            except OSError as exc:
                raise UploadError(500, 'STORAGE_ERROR', f'Failed to create temporary upload file: {exc}') from exc

        tmp_removed = False
        try:
            remaining = content_length
            written = 0
            with os.fdopen(fd, 'wb') as handle:
                while remaining > 0:
                    chunk = stream.read(min(self.chunk_bytes, remaining))
                    if not chunk:
                        raise UploadError(400, 'INCOMPLETE_UPLOAD', 'Upload stream ended before Content-Length bytes were received')
                    written += len(chunk)
                    if written > self.max_bytes:
                        raise UploadError(413, 'PAYLOAD_TOO_LARGE', 'Upload exceeds maximum allowed size')
                    handle.write(chunk)
                    remaining -= len(chunk)
                handle.flush()

            with self._place_lock:
                self._ensure_safe_parent_dirs(parts[:-1])
                try:
                    tmp_st = os.lstat(tmp_path)
                except OSError as exc:
                    raise UploadError(500, 'STORAGE_ERROR', f'Failed to stat staged file: {exc}') from exc
                if stat.S_ISLNK(tmp_st.st_mode) or not stat.S_ISREG(tmp_st.st_mode):
                    raise UploadError(403, 'SYMLINK_FORBIDDEN', 'Staged upload is not a regular file')

                try:
                    os.link(tmp_path, dest_path)
                except FileExistsError as exc:
                    raise UploadError(409, 'ALREADY_EXISTS', 'Target file already exists') from exc
                except OSError as exc:
                    if exc.errno not in {errno.ENOTSUP, errno.EOPNOTSUPP}:
                        raise UploadError(500, 'STORAGE_ERROR', f'Failed to finalize uploaded file: {exc}') from exc
                    try:
                        os.lstat(dest_path)
                    except FileNotFoundError:
                        pass
                    else:
                        raise UploadError(409, 'ALREADY_EXISTS', 'Target file already exists') from exc
                    os.replace(tmp_path, dest_path)
                    tmp_removed = True
                else:
                    os.unlink(tmp_path)
                    tmp_removed = True

            return rel_posix
        finally:
            if not tmp_removed:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
