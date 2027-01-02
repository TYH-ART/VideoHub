from __future__ import annotations

import argparse
import http.client
import json
import mimetypes
import os
import re
import signal
import stat
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from duplicates_service import DuplicatesService, MAX_DUPLICATE_IDS
from import_service import ImportBusyError, ImportSafetyError, ImportService
from sources_service import SourceError, SourcesService
from upload_service import UploadError, UploadService

LISTEN_HOST = '127.0.0.1'
LISTEN_PORT = 18475
ALLOWED_HOST = f'{LISTEN_HOST}:{LISTEN_PORT}'
ALLOWED_ORIGIN = f'http://{ALLOWED_HOST}'
UPSTREAM_HOST = '127.0.0.1'
UPSTREAM_PORT = 18474
UPSTREAM_ORIGIN = f'http://{UPSTREAM_HOST}:{UPSTREAM_PORT}'

STREAM_CHUNK_BYTES = 65536
MAX_JSON_BODY_BYTES = 1024 * 1024
MAX_PROXY_BODY_BYTES = 32 * 1024 * 1024
MAX_COVER_BYTES = 5 * 1024 * 1024
MAX_LOCAL_IMAGE_BYTES = 20 * 1024 * 1024
COVER_TIMEOUT_SECONDS = 5.0
UPSTREAM_TIMEOUT_SECONDS = 30.0

ASSET_FAVORITE_RE = re.compile(r'^/api/assets/([^/]+)$')
ASSET_ORIGINAL_RE = re.compile(r'^/api/assets/([^/]+)/original$')
ASSET_THUMBNAIL_RE = re.compile(r'^/api/assets/([^/]+)/thumbnail$')
SLIDE_FILE_RE = re.compile(r'^/api/videohub/slides/([^/]+)/([^/]+)$')
LIBRARY_SCAN_RE = re.compile(r'^/api/libraries/[^/]+/scan/?$')
BILIBILI_COVER_RE = re.compile(r'^https://i[0-2]\.hdslb\.com/bfs/.+$')

RESERVED_ASSET_SEGMENTS = frozenset({'copy', 'jobs', 'metadata', 'statistics', 'bulk-upload-check'})
ALLOWED_BILIBILI_HOSTS = frozenset({'i0.hdslb.com', 'i1.hdslb.com', 'i2.hdslb.com'})
ALLOWED_REMOTE_IMAGE_TYPES = frozenset(
    {'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif'}
)
ALLOWED_LOCAL_IMAGE_TYPES = ALLOWED_REMOTE_IMAGE_TYPES | {'image/bmp', 'image/svg+xml'}

HOP_BY_HOP_HEADERS = frozenset(
    {
        'connection',
        'keep-alive',
        'proxy-authenticate',
        'proxy-authorization',
        'te',
        'trailers',
        'transfer-encoding',
        'upgrade',
    }
)

VIDEO_MIME_OVERRIDES = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/x-m4v',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
}

IMAGE_MIME_OVERRIDES = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
}

SLIDE_MIME_OVERRIDES = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.mp4': 'video/mp4',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
}

PLACEHOLDER_SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 640" fill="none">'
    b'<rect width="360" height="640" fill="#18181b"/>'
    b'<circle cx="180" cy="320" r="36" fill="#27272a"/>'
    b'<path d="M170 302l28 18-28 18V302z" fill="#a1a1aa"/>'
    b'</svg>'
)


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        raise urllib.error.HTTPError(req.full_url, code, 'Redirects are disabled', headers, fp)


NO_REDIRECT_OPENER = urllib.request.build_opener(NoRedirectHandler())


def guess_video_mime(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    if ext in VIDEO_MIME_OVERRIDES:
        return VIDEO_MIME_OVERRIDES[ext]
    guessed, _ = mimetypes.guess_type(str(file_path))
    return guessed or 'application/octet-stream'


def guess_image_mime(file_path: Path) -> str | None:
    ext = file_path.suffix.lower()
    if ext in IMAGE_MIME_OVERRIDES:
        return IMAGE_MIME_OVERRIDES[ext]
    guessed, _ = mimetypes.guess_type(str(file_path))
    if guessed and guessed in ALLOWED_LOCAL_IMAGE_TYPES:
        return guessed
    return None


def is_valid_bilibili_cover_url(raw_url: str) -> bool:
    if not BILIBILI_COVER_RE.match(raw_url):
        return False
    parsed = urllib.parse.urlsplit(raw_url)
    if parsed.scheme != 'https':
        return False
    if parsed.netloc not in ALLOWED_BILIBILI_HOSTS:
        return False
    if parsed.username is not None or parsed.password is not None or parsed.port is not None:
        return False
    if not parsed.path.startswith('/bfs/') or '..' in parsed.path:
        return False
    return True


def fetch_bilibili_cover(url: str, method: str) -> tuple[str, bytes] | None:
    if not is_valid_bilibili_cover_url(url):
        return None
    req = urllib.request.Request(
        url,
        method=method,
        headers={
            'Accept': 'image/*',
            'User-Agent': 'VideoHub-Preview/1.0',
        },
    )
    try:
        with NO_REDIRECT_OPENER.open(req, timeout=COVER_TIMEOUT_SECONDS) as resp:
            if resp.status != 200:
                return None
            raw_type = resp.headers.get('Content-Type', '')
            media_type = raw_type.split(';', 1)[0].strip().lower()
            if media_type not in ALLOWED_REMOTE_IMAGE_TYPES:
                return None
            if method == 'HEAD':
                return media_type, b''
            chunks: list[bytes] = []
            total = 0
            while True:
                chunk = resp.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_COVER_BYTES:
                    return None
                chunks.append(chunk)
            return media_type, b''.join(chunks)
    except Exception:
        return None


def parse_byte_range(range_header: str, file_size: int) -> tuple[int, int] | None:
    if file_size <= 0:
        return None
    if not range_header.startswith('bytes='):
        return None
    spec = range_header[6:].strip()
    if not spec or ',' in spec or '-' not in spec:
        return None
    start_str, end_str = spec.split('-', 1)
    start_str = start_str.strip()
    end_str = end_str.strip()
    try:
        if not start_str:
            if not end_str:
                return None
            suffix_len = int(end_str)
            if suffix_len <= 0:
                return None
            start = max(0, file_size - suffix_len)
            end = file_size - 1
            return start, end
        start = int(start_str)
        if start < 0 or start >= file_size:
            return None
        if not end_str:
            return start, file_size - 1
        end = int(end_str)
        if end < start:
            return None
        return start, min(end, file_size - 1)
    except ValueError:
        return None


def _is_mount_or_volume_root(path: Path, allowed_roots: tuple[Path, ...]) -> bool:
    if path == Path('/') or path == Path('/Volumes') or path.parent == Path('/Volumes'):
        return True
    try:
        if os.path.ismount(path):
            return True
    except OSError:
        pass
    for root in allowed_roots:
        if path == root:
            return True
    return False


def _paths_overlap(path_a: Path, path_b: Path) -> bool:
    return path_a == path_b or path_a.is_relative_to(path_b) or path_b.is_relative_to(path_a)


def _filter_existing_allowed_roots(raw_roots: list[str]) -> list[Path]:
    existing: list[Path] = []
    for raw in raw_roots:
        if not raw:
            continue
        candidate = Path(raw)
        try:
            if candidate.is_absolute() and candidate.exists() and candidate.is_dir() and not candidate.is_symlink():
                existing.append(candidate)
        except OSError:
            continue
    return existing


def is_video_metadata_search(payload: dict[str, Any]) -> bool:
    if payload.get('type') == 'VIDEO':
        return True
    filter_obj = payload.get('filter')
    if isinstance(filter_obj, dict):
        type_filter = filter_obj.get('type')
        if isinstance(type_filter, dict) and type_filter.get('eq') == 'VIDEO':
            return True
    return False


class PreviewServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        import_service: ImportService,
        owner: str,
        upload_service: UploadService | None = None,
        sources_service: SourcesService | None = None,
    ) -> None:
        self.import_service = import_service
        self.owner = owner
        self.sources_service = sources_service
        self.duplicates_service = DuplicatesService(import_service, sources_service=sources_service)
        if upload_service is not None:
            self.upload_service = upload_service
        else:
            root_path = getattr(import_service, '_root_path', None)
            if root_path is None:
                catalog = getattr(import_service, 'catalog', None)
                root_path = getattr(catalog, '_root_path', None)
            if root_path is None:
                raise ValueError('upload_service or import_service root path is required')
            self.upload_service = UploadService(Path(root_path))
        super().__init__(server_address, PreviewRequestHandler)


class PreviewRequestHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server: PreviewServer

    def log_message(self, format: str, *args: Any) -> None:
        return

    def do_GET(self) -> None:
        self._dispatch('GET')

    def do_HEAD(self) -> None:
        self._dispatch('HEAD')

    def do_POST(self) -> None:
        self._dispatch('POST')

    def do_PUT(self) -> None:
        self._dispatch('PUT')

    def do_PATCH(self) -> None:
        self._dispatch('PATCH')

    def do_DELETE(self) -> None:
        self._dispatch('DELETE')

    def do_OPTIONS(self) -> None:
        self._dispatch('OPTIONS')

    def _validate_host_and_origin(self) -> bool:
        host = (self.headers.get('Host') or '').strip().lower()
        if host != ALLOWED_HOST:
            self._send_json(403, {'message': 'Forbidden host', 'statusCode': 403})
            return False

        origin = self.headers.get('Origin')
        if origin is not None:
            normalized_origin = origin.strip().rstrip('/').lower()
            if normalized_origin != ALLOWED_ORIGIN:
                self._send_json(403, {'message': 'Forbidden origin', 'statusCode': 403})
                return False

        sec_fetch_site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if sec_fetch_site == 'cross-site' and self.command in {'POST', 'PUT', 'PATCH', 'DELETE'}:
            self._send_json(403, {'message': 'Cross-site write forbidden', 'statusCode': 403})
            return False

        return True

    def _authenticate_owner(self) -> bool:
        cookie = self.headers.get('Cookie')
        if not cookie or not cookie.strip():
            self._send_json(401, {'message': 'Authentication required', 'statusCode': 401})
            return False

        conn: http.client.HTTPConnection | None = None
        try:
            conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=UPSTREAM_TIMEOUT_SECONDS)
            conn.request(
                'GET',
                '/api/users/me',
                headers={
                    'Host': f'{UPSTREAM_HOST}:{UPSTREAM_PORT}',
                    'Cookie': cookie,
                    'Accept': 'application/json',
                },
            )
            resp = conn.getresponse()
            raw = resp.read(MAX_JSON_BODY_BYTES)
        except Exception:
            self._send_json(502, {'message': 'Upstream auth unavailable', 'statusCode': 502})
            return False
        finally:
            if conn is not None:
                conn.close()

        if resp.status != 200:
            self._send_json(401, {'message': 'Unauthorized', 'statusCode': 401})
            return False

        try:
            user_data = json.loads(raw.decode('utf-8'))
        except Exception:
            self._send_json(401, {'message': 'Unauthorized', 'statusCode': 401})
            return False

        if not isinstance(user_data, dict) or str(user_data.get('id', '')) != self.server.owner:
            self._send_json(403, {'message': 'Forbidden owner mismatch', 'statusCode': 403})
            return False

        return True

    def _read_request_body(self, max_bytes: int) -> bytes | None:
        raw_len = self.headers.get('Content-Length')
        if raw_len is None:
            return b''
        try:
            length = int(raw_len)
        except ValueError:
            self._send_json(400, {'message': 'Invalid Content-Length', 'statusCode': 400})
            return None
        if length < 0 or length > max_bytes:
            self._send_json(413, {'message': 'Payload too large', 'statusCode': 413})
            return None
        if length == 0:
            return b''
        return self.rfile.read(length)

    def _is_disabled_endpoint(self, req_path: str) -> bool:
        if req_path == '/api/uploads' or req_path.startswith('/api/uploads/'):
            return True
        if req_path == '/api/assets' and self.command == 'POST':
            return True
        if req_path == '/api/assets/bulk-upload-check' and self.command == 'POST':
            return True
        if LIBRARY_SCAN_RE.match(req_path) and self.command == 'POST':
            return True
        return False

    def _is_catalog_asset(self, asset_id: str) -> bool:
        if self.server.import_service.has_asset(asset_id):
            return True
        if self.server.sources_service is not None and self.server.sources_service.has_asset(asset_id):
            return True
        return False

    def _dispatch(self, method: str) -> None:
        if not self._validate_host_and_origin():
            self.close_connection = True
            return

        parsed = urllib.parse.urlsplit(self.path)
        req_path = parsed.path

        if self._is_disabled_endpoint(req_path):
            self._send_json(403, {'message': 'Read-only preview disables uploads and scans', 'statusCode': 403})
            return

        if req_path == '/api/videohub/upload':
            if method != 'POST':
                self._send_upload_error(405, 'METHOD_NOT_ALLOWED', 'Method not allowed')
                return
            self._handle_upload(parsed.query)
            return

        if req_path.startswith('/api/videohub/slides/'):
            if method not in {'GET', 'HEAD'}:
                self._send_json(405, {'message': 'Method not allowed', 'statusCode': 405})
                return
            slide_match = SLIDE_FILE_RE.match(req_path)
            if not slide_match:
                if not self._authenticate_owner():
                    return
                self._send_json(403, {'message': 'Invalid slide path', 'statusCode': 403})
                return
            asset_id = urllib.parse.unquote(slide_match.group(1))
            filename = urllib.parse.unquote(slide_match.group(2))
            self._handle_slide(asset_id, filename, method == 'HEAD')
            return

        if req_path == '/videohub-api/sources':
            if method == 'GET':
                self._handle_sources_get()
                return
            if method == 'POST':
                self._handle_sources_post()
                return
            self._send_json(405, {'message': 'Method not allowed', 'statusCode': 405})
            return

        if req_path == '/videohub-api/duplicates':
            if method == 'POST':
                self._handle_duplicates_post()
                return
            self._send_json(405, {'message': 'Method not allowed', 'statusCode': 405})
            return

        if req_path == '/api/videohub/import':
            if method == 'GET':
                self._handle_import_get()
                return
            if method == 'POST':
                self._handle_import_post()
                return

        if method == 'POST' and req_path == '/api/search/metadata':
            self._handle_metadata_search()
            return

        if method in {'GET', 'HEAD'}:
            orig_match = ASSET_ORIGINAL_RE.match(req_path)
            if orig_match:
                asset_id = urllib.parse.unquote(orig_match.group(1))
                if self._is_catalog_asset(asset_id):
                    self._handle_original(asset_id, method == 'HEAD')
                    return

            thumb_match = ASSET_THUMBNAIL_RE.match(req_path)
            if thumb_match:
                asset_id = urllib.parse.unquote(thumb_match.group(1))
                if self._is_catalog_asset(asset_id):
                    self._handle_thumbnail(asset_id, method == 'HEAD')
                    return

        if method in {'PUT', 'PATCH'}:
            fav_match = ASSET_FAVORITE_RE.match(req_path)
            if fav_match:
                asset_id = urllib.parse.unquote(fav_match.group(1))
                if asset_id not in RESERVED_ASSET_SEGMENTS and self._is_catalog_asset(asset_id):
                    self._handle_favorite(asset_id)
                    return

        self._proxy_upstream()

    def _validate_same_origin(self) -> bool:
        sec_fetch_site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if sec_fetch_site and sec_fetch_site not in {'same-origin', 'none'}:
            self._send_json(403, {'message': 'Cross-origin request forbidden', 'statusCode': 403})
            return False
        referer = self.headers.get('Referer')
        if referer is not None:
            parsed_ref = urllib.parse.urlsplit(referer.strip())
            ref_origin = f'{parsed_ref.scheme}://{parsed_ref.netloc}'.lower()
            if ref_origin != ALLOWED_ORIGIN:
                self._send_json(403, {'message': 'Forbidden referer origin', 'statusCode': 403})
                return False
        return True

    def _get_primary_root_path(self) -> Path | None:
        import_service = self.server.import_service
        root_path = getattr(import_service, '_resolved_root', None)
        if root_path is None:
            root_path = getattr(import_service, '_root_path', None)
        if root_path is None:
            catalog = getattr(import_service, 'catalog', None)
            root_path = getattr(catalog, '_root_path', None)
        if root_path is None:
            return None
        return Path(root_path)

    def _get_primary_source_info(self) -> dict[str, Any]:
        root_path = self._get_primary_root_path()
        online = False
        path_str = ''
        name = ''
        if root_path is not None:
            path_str = str(root_path)
            name = root_path.name or path_str
            try:
                if not root_path.is_symlink() and root_path.is_dir():
                    resolved = root_path.resolve(strict=True)
                    with os.scandir(resolved) as it:
                        next(it, None)
                    path_str = str(resolved)
                    name = resolved.name or path_str
                    online = True
            except OSError:
                online = False
        try:
            count = len(self.server.import_service.get_assets_snapshot())
        except Exception:
            count = 0
        return {
            'name': name,
            'path': path_str,
            'online': online,
            'count': count,
        }

    def _get_allowed_roots(self) -> list[str]:
        if self.server.sources_service is None:
            return []
        return [str(p) for p in getattr(self.server.sources_service, '_allowed_roots', ())]

    def _is_primary_target(self, target_id: Any) -> bool:
        if not isinstance(target_id, str):
            return False
        cleaned = target_id.strip()
        if not cleaned:
            return False
        if cleaned.lower() == 'primary':
            return True
        primary_root = self._get_primary_root_path()
        if primary_root is None:
            return False
        if cleaned == str(primary_root):
            return True
        try:
            if primary_root.exists() and cleaned == str(primary_root.resolve()):
                return True
        except OSError:
            pass
        return False

    def _validate_new_source_path(self, raw_path: Any) -> tuple[int, str, str] | None:
        if not isinstance(raw_path, str) or not raw_path.strip() or '\x00' in raw_path:
            return None
        candidate = Path(raw_path.strip())
        if not candidate.is_absolute() or '..' in candidate.parts:
            return None

        allowed_roots: tuple[Path, ...] = tuple(getattr(self.server.sources_service, '_allowed_roots', ()))
        if _is_mount_or_volume_root(candidate, allowed_roots):
            return 400, 'MOUNT_ROOT_FORBIDDEN', 'Only specific video subdirectories can be added, not mount volumes or root directories'

        resolved = candidate
        try:
            if not candidate.is_symlink() and candidate.exists():
                resolved = candidate.resolve(strict=True)
        except OSError:
            return None

        if _is_mount_or_volume_root(resolved, allowed_roots):
            return 400, 'MOUNT_ROOT_FORBIDDEN', 'Only specific video subdirectories can be added, not mount volumes or root directories'

        primary_root = self._get_primary_root_path()
        if primary_root is not None:
            primary_cmp = primary_root
            try:
                if primary_root.exists():
                    primary_cmp = primary_root.resolve(strict=True)
            except OSError:
                pass
            if _paths_overlap(resolved, primary_cmp):
                return 409, 'SOURCE_OVERLAPS_PRIMARY', 'Source path overlaps with primary directory'

        if self.server.sources_service is not None:
            for existing in self.server.sources_service.list_sources():
                existing_raw = existing.get('path')
                if not isinstance(existing_raw, str) or not existing_raw:
                    continue
                existing_path = Path(existing_raw)
                try:
                    if existing_path.exists():
                        existing_path = existing_path.resolve(strict=True)
                except OSError:
                    pass
                if _paths_overlap(resolved, existing_path):
                    return 409, 'SOURCE_OVERLAPS_EXISTING', 'Source path overlaps with an existing source'

        return None

    def _handle_sources_get(self) -> None:
        if not self._validate_same_origin():
            return
        if not self._authenticate_owner():
            return
        sources = self.server.sources_service.list_sources() if self.server.sources_service is not None else []
        self._send_json(
            200,
            {
                'sources': sources,
                'primary': self._get_primary_source_info(),
                'allowedRoots': self._get_allowed_roots(),
            },
        )

    def _handle_sources_post(self) -> None:
        if not self._validate_same_origin():
            return

        if not self._authenticate_owner():
            return
        if self.server.sources_service is None:
            self._send_json(503, {'message': 'Multi-disk sources service is not configured', 'statusCode': 503})
            return

        body = self._read_request_body(MAX_JSON_BODY_BYTES)
        if body is None:
            return
        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except Exception:
            self._send_json(400, {'message': 'Invalid JSON payload', 'statusCode': 400})
            return
        if not isinstance(payload, dict):
            self._send_json(400, {'message': 'JSON object payload is required', 'statusCode': 400})
            return

        action = payload.get('action')
        try:
            if action == 'add':
                validation_error = self._validate_new_source_path(payload.get('path'))
                if validation_error is not None:
                    status_code, err_code, err_msg = validation_error
                    self._send_json(status_code, {'error': err_code, 'message': err_msg, 'statusCode': status_code})
                    return
                source = self.server.sources_service.add_source(
                    raw_path=payload.get('path'),
                    name=payload.get('name'),
                    library_id=payload.get('libraryId'),
                )
                self._send_json(201, {'source': source, 'sources': self.server.sources_service.list_sources()})
                return
            if action == 'scan':
                source_id = payload.get('id')
                if source_id is not None and not isinstance(source_id, str):
                    self._send_json(400, {'message': 'id must be a string', 'statusCode': 400})
                    return
                if self._is_primary_target(source_id):
                    self._send_json(
                        403,
                        {
                            'error': 'PRIMARY_SOURCE_READONLY',
                            'message': 'Primary directory cannot be scanned via sources API',
                            'statusCode': 403,
                        },
                    )
                    return
                result = self.server.sources_service.scan_sources(source_id=source_id)
                self._send_json(200, result)
                return
            if action == 'remove':
                source_id = payload.get('id')
                if self._is_primary_target(source_id):
                    self._send_json(
                        403,
                        {
                            'error': 'PRIMARY_SOURCE_READONLY',
                            'message': 'Primary directory cannot be removed',
                            'statusCode': 403,
                        },
                    )
                    return
                result = self.server.sources_service.remove_source(source_id)
                self._send_json(200, result)
                return
        except SourceError as exc:
            self._send_json(exc.status_code, {'error': exc.code, 'message': exc.message, 'statusCode': exc.status_code})
            return
        except Exception:
            self._send_json(500, {'message': 'Sources operation failed', 'statusCode': 500})
            return

        self._send_json(400, {'message': 'action must be add, scan, or remove', 'statusCode': 400})

    def _handle_duplicates_post(self) -> None:
        if not self._validate_same_origin():
            return
        if not self._authenticate_owner():
            return

        body = self._read_request_body(MAX_JSON_BODY_BYTES)
        if body is None:
            return
        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except Exception:
            self._send_json(400, {'message': 'Invalid JSON payload', 'statusCode': 400})
            return
        if not isinstance(payload, dict):
            self._send_json(400, {'message': 'JSON object payload is required', 'statusCode': 400})
            return

        raw_ids = payload.get('ids')
        if not isinstance(raw_ids, list):
            self._send_json(400, {'message': 'ids must be an array of strings', 'statusCode': 400})
            return
        if len(raw_ids) > MAX_DUPLICATE_IDS:
            self._send_json(
                400,
                {'message': f'ids must contain at most {MAX_DUPLICATE_IDS} items', 'statusCode': 400},
            )
            return
        if any(not isinstance(item, str) for item in raw_ids):
            self._send_json(400, {'message': 'ids must contain only strings', 'statusCode': 400})
            return

        mode = payload.get('mode', 'hash')
        if not isinstance(mode, str) or mode not in {'hash', 'size'}:
            self._send_json(400, {'message': 'mode must be hash or size', 'statusCode': 400})
            return

        service = getattr(self.server, 'duplicates_service', None)
        ephemeral = service is None
        if ephemeral:
            service = DuplicatesService(
                self.server.import_service,
                sources_service=self.server.sources_service,
            )
        try:
            if mode == 'size':
                result = service.stat_assets(raw_ids)
            else:
                result = service.hash_assets(raw_ids)
        except Exception:
            self._send_json(500, {'message': 'Duplicates operation failed', 'statusCode': 500})
            return
        finally:
            if ephemeral:
                service.close()

        self._send_json(200, result)

    def _handle_import_get(self) -> None:
        if not self._authenticate_owner():
            return
        summary = self.server.import_service.get_import_summary()
        self._send_json(200, summary)

    def _handle_import_post(self) -> None:
        if not self._authenticate_owner():
            return

        body = self._read_request_body(MAX_JSON_BODY_BYTES)
        if body is None:
            return

        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except Exception:
            self._send_json(400, {'message': 'Invalid JSON payload', 'statusCode': 400})
            return

        if not isinstance(payload, dict) or not isinstance(payload.get('apply'), bool):
            self._send_json(400, {'message': 'apply boolean is required', 'statusCode': 400})
            return

        try:
            result = self.server.import_service.run_import(apply=payload['apply'])
        except ImportBusyError:
            self._send_json(409, {'message': 'Import scan already in progress', 'statusCode': 409})
            return
        except ImportSafetyError:
            self._send_json(503, {'message': 'Media root unavailable or empty; aborted to protect index', 'statusCode': 503})
            return
        except ValueError:
            self._send_json(400, {'message': 'Invalid import configuration', 'statusCode': 400})
            return
        except Exception:
            self._send_json(500, {'message': 'Import scan failed', 'statusCode': 500})
            return

        self._send_json(200, result)

    def _handle_upload(self, query_string: str) -> None:
        sec_fetch_site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if sec_fetch_site and sec_fetch_site not in {'same-origin', 'none'}:
            self._send_upload_error(403, 'FORBIDDEN_ORIGIN', 'Cross-origin upload request forbidden')
            return

        referer = self.headers.get('Referer')
        if referer is not None:
            parsed_ref = urllib.parse.urlsplit(referer.strip())
            ref_origin = f'{parsed_ref.scheme}://{parsed_ref.netloc}'.lower()
            if ref_origin != ALLOWED_ORIGIN:
                self._send_upload_error(403, 'FORBIDDEN_ORIGIN', 'Forbidden referer origin')
                return

        if not self._authenticate_owner():
            self.close_connection = True
            return

        raw_content_type = self.headers.get('Content-Type') or ''
        media_type = raw_content_type.split(';', 1)[0].strip().lower()
        if media_type != 'application/octet-stream':
            self._send_upload_error(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/octet-stream')
            return

        transfer_encoding = (self.headers.get('Transfer-Encoding') or '').strip().lower()
        if 'chunked' in transfer_encoding:
            self._send_upload_error(
                400,
                'UNSUPPORTED_TRANSFER_ENCODING',
                'Chunked transfer encoding is not supported; provide Content-Length',
            )
            return

        raw_len = self.headers.get('Content-Length')
        if raw_len is None or not raw_len.strip():
            self._send_upload_error(411, 'LENGTH_REQUIRED', 'Content-Length header is required')
            return
        try:
            content_length = int(raw_len.strip())
        except ValueError:
            self._send_upload_error(400, 'INVALID_CONTENT_LENGTH', 'Invalid Content-Length header')
            return
        if content_length <= 0:
            self._send_upload_error(400, 'INVALID_CONTENT_LENGTH', 'Content-Length must be positive')
            return
        if content_length > self.server.upload_service.max_bytes:
            self._send_upload_error(
                413,
                'PAYLOAD_TOO_LARGE',
                f'Upload exceeds maximum size of {self.server.upload_service.max_bytes} bytes',
            )
            return

        query_params = urllib.parse.parse_qs(query_string, keep_blank_values=True)
        for key in query_params:
            if key not in {'kind', 'author', 'name'}:
                self._send_upload_error(400, 'INVALID_QUERY', f'Unsupported query parameter: {key}')
                return
            if len(query_params[key]) > 1:
                self._send_upload_error(400, 'INVALID_QUERY', f'Duplicate query parameter: {key}')
                return

        kind_list = query_params.get('kind')
        name_list = query_params.get('name')
        author_list = query_params.get('author')
        if not kind_list:
            self._send_upload_error(400, 'MISSING_KIND', 'kind query parameter is required')
            return
        if not name_list:
            self._send_upload_error(400, 'MISSING_NAME', 'name query parameter is required')
            return

        kind = kind_list[0]
        name = name_list[0]
        author = author_list[0] if author_list else None

        try:
            self.server.upload_service.resolve_target(kind, author, name)
        except UploadError as exc:
            self._send_upload_error(exc.status_code, exc.code, exc.message)
            return

        if (self.headers.get('Expect') or '').strip().lower() == '100-continue':
            self.send_response_only(100)
            self.end_headers()
            self.wfile.flush()

        try:
            rel_path = self.server.upload_service.save_stream(kind, author, name, self.rfile, content_length)
        except UploadError as exc:
            self._send_upload_error(exc.status_code, exc.code, exc.message)
            return
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
            return
        except Exception:
            self._send_upload_error(500, 'UPLOAD_FAILED', 'Failed to store uploaded video')
            return

        self._send_json(201, {'path': rel_path})

    def _handle_metadata_search(self) -> None:
        body = self._read_request_body(MAX_JSON_BODY_BYTES)
        if body is None:
            return

        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except Exception:
            self._send_json(400, {'message': 'Invalid JSON payload', 'statusCode': 400})
            return

        if not isinstance(payload, dict) or not is_video_metadata_search(payload):
            self._proxy_upstream(pre_read_body=body)
            return

        if not self._authenticate_owner():
            return

        raw_size = payload.get('size', 250)
        raw_page = payload.get('page', 1)
        if not isinstance(raw_size, int) or isinstance(raw_size, bool) or raw_size < 1 or raw_size > 1000:
            self._send_json(400, {'message': 'Invalid size parameter', 'statusCode': 400})
            return
        if not isinstance(raw_page, int) or isinstance(raw_page, bool) or raw_page < 1:
            self._send_json(400, {'message': 'Invalid page parameter', 'statusCode': 400})
            return

        path_prefix = payload.get('originalPath')
        if path_prefix is not None and not isinstance(path_prefix, str):
            self._send_json(400, {'message': 'Invalid originalPath parameter', 'statusCode': 400})
            return

        is_favorite_filter = payload.get('isFavorite')
        with_deleted = bool(payload.get('withDeleted', False))

        assets_snapshot = self.server.import_service.get_assets_snapshot()
        if self.server.sources_service is not None:
            seen_ids = {item.get('id') for item in assets_snapshot}
            for src_item in self.server.sources_service.get_assets_snapshot():
                if src_item.get('id') not in seen_ids:
                    assets_snapshot.append(src_item)
                    seen_ids.add(src_item.get('id'))

        filtered: list[dict[str, Any]] = []
        for item in assets_snapshot:
            if item.get('type') != 'VIDEO':
                continue
            if not with_deleted and item.get('isTrashed'):
                continue
            if path_prefix and not str(item.get('originalPath', '')).startswith(path_prefix):
                continue
            if isinstance(is_favorite_filter, bool) and bool(item.get('isFavorite')) != is_favorite_filter:
                continue
            filtered.append(item)

        start = (raw_page - 1) * raw_size
        end = start + raw_size
        page_items = filtered[start:end]
        next_page = str(raw_page + 1) if end < len(filtered) else None

        response_payload = {
            'assets': {
                'count': len(page_items),
                'items': page_items,
                'nextPage': next_page,
                'nextCursor': None,
            },
            'albums': {
                'count': 0,
                'items': [],
                'total': 0,
                'facets': [],
            },
        }
        self._send_json(200, response_payload)

    def _handle_favorite(self, asset_id: str) -> None:
        if not self._authenticate_owner():
            return

        body = self._read_request_body(MAX_JSON_BODY_BYTES)
        if body is None:
            return

        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except Exception:
            self._send_json(400, {'message': 'Invalid JSON payload', 'statusCode': 400})
            return

        if not isinstance(payload, dict) or set(payload.keys()) != {'isFavorite'} or not isinstance(payload['isFavorite'], bool):
            self._send_json(400, {'message': 'Only isFavorite boolean updates are allowed', 'statusCode': 400})
            return

        try:
            if self.server.import_service.has_asset(asset_id):
                updated = self.server.import_service.favorite(asset_id, payload['isFavorite'])
            elif self.server.sources_service is not None and self.server.sources_service.has_asset(asset_id):
                updated = self.server.sources_service.favorite(asset_id, payload['isFavorite'])
            else:
                raise KeyError(asset_id)
        except KeyError:
            self._send_json(404, {'message': 'Asset not found', 'statusCode': 404})
            return
        except ValueError:
            self._send_json(400, {'message': 'Invalid favorite request', 'statusCode': 400})
            return

        self._send_json(200, updated)

    def _handle_slide(self, asset_id: str, filename: str, head_only: bool) -> None:
        if not self._authenticate_owner():
            return

        if '/' in asset_id or '\\' in asset_id or '\x00' in asset_id or asset_id in {'.', '..'}:
            self._send_json(403, {'message': 'Forbidden slide path', 'statusCode': 403})
            return
        if '/' in filename or '\\' in filename or '\x00' in filename or filename in {'.', '..'}:
            self._send_json(403, {'message': 'Forbidden slide path', 'statusCode': 403})
            return

        slide_path = self.server.import_service.get_slide_path(asset_id, filename)
        if slide_path is None:
            self._send_json(404, {'message': 'Slide media not found', 'statusCode': 404})
            return

        mime_type = SLIDE_MIME_OVERRIDES.get(slide_path.suffix.lower())
        if mime_type is None:
            self._send_json(404, {'message': 'Slide media not found', 'statusCode': 404})
            return

        self._serve_file_with_range(slide_path, mime_type, head_only)

    def _handle_original(self, asset_id: str, head_only: bool) -> None:
        if not self._authenticate_owner():
            return

        media_path = self.server.import_service.get_media_path(asset_id)
        if media_path is None and self.server.sources_service is not None:
            media_path = self.server.sources_service.get_media_path(asset_id)

        if media_path is None or not isinstance(media_path, Path) or media_path.is_symlink() or not media_path.is_file():
            self._send_json(404, {'message': 'Original asset not found', 'statusCode': 404})
            return

        mime_type = guess_video_mime(media_path)
        self._serve_file_with_range(media_path, mime_type, head_only)

    def _serve_file_with_range(self, media_path: Path, mime_type: str, head_only: bool) -> None:
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
        try:
            fd = os.open(media_path, flags)
        except OSError:
            self._send_json(404, {'message': 'Media asset unavailable', 'statusCode': 404})
            return

        try:
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode):
                os.close(fd)
                self._send_json(404, {'message': 'Media asset not found', 'statusCode': 404})
                return
            file_size = st.st_size
        except OSError:
            os.close(fd)
            self._send_json(404, {'message': 'Media asset unavailable', 'statusCode': 404})
            return

        range_header = self.headers.get('Range')
        if range_header is not None:
            byte_range = parse_byte_range(range_header, file_size)
            if byte_range is None:
                os.close(fd)
                self.send_response(416)
                self.send_header('Content-Range', f'bytes */{file_size}')
                self.send_header('Content-Length', '0')
                self.send_header('Accept-Ranges', 'bytes')
                self.end_headers()
                return
            start, end = byte_range
            content_length = end - start + 1
            self.send_response(206)
            self.send_header('Content-Type', mime_type)
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('Content-Range', f'bytes {start}-{end}/{file_size}')
            self.send_header('Content-Length', str(content_length))
            self.send_header('Cache-Control', 'private, max-age=3600')
            self.end_headers()
            if not head_only:
                self._stream_fd_range(fd, start, content_length)
            else:
                os.close(fd)
            return

        self.send_response(200)
        self.send_header('Content-Type', mime_type)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(file_size))
        self.send_header('Cache-Control', 'private, max-age=3600')
        self.end_headers()
        if not head_only:
            self._stream_fd_range(fd, 0, file_size)
        else:
            os.close(fd)

    def _stream_fd_range(self, fd: int, offset: int, remaining: int) -> None:
        try:
            with os.fdopen(fd, 'rb') as fp:
                if offset > 0:
                    fp.seek(offset)
                left = remaining
                while left > 0:
                    chunk = fp.read(min(STREAM_CHUNK_BYTES, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return

    def _stream_file_range(self, file_path: Path, offset: int, remaining: int) -> None:
        try:
            with file_path.open('rb') as fp:
                if offset > 0:
                    fp.seek(offset)
                left = remaining
                while left > 0:
                    chunk = fp.read(min(STREAM_CHUNK_BYTES, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return

    def _handle_thumbnail(self, asset_id: str, head_only: bool) -> None:
        if not self._authenticate_owner():
            return

        cover = self.server.import_service.get_cover(asset_id)
        if cover is None and self.server.sources_service is not None:
            cover = self.server.sources_service.get_cover(asset_id)

        if isinstance(cover, Path):
            if cover.is_file():
                mime_type = guess_image_mime(cover)
                if mime_type is not None:
                    try:
                        size = cover.stat().st_size
                        if 0 < size <= MAX_LOCAL_IMAGE_BYTES:
                            self.send_response(200)
                            self.send_header('Content-Type', mime_type)
                            self.send_header('Content-Length', str(size))
                            self.send_header('Cache-Control', 'private, max-age=3600')
                            self.end_headers()
                            if not head_only:
                                self._stream_file_range(cover, 0, size)
                            return
                    except OSError:
                        pass
        elif isinstance(cover, str):
            remote_cover = fetch_bilibili_cover(cover, 'HEAD' if head_only else 'GET')
            if remote_cover is not None:
                media_type, payload = remote_cover
                self.send_response(200)
                self.send_header('Content-Type', media_type)
                if head_only:
                    self.send_header('Cache-Control', 'private, max-age=3600')
                    self.send_header('Connection', 'close')
                    self.close_connection = True
                    self.end_headers()
                    return
                self.send_header('Content-Length', str(len(payload)))
                self.send_header('Cache-Control', 'private, max-age=3600')
                self.end_headers()
                self._write_bytes(payload)
                return

        self._send_placeholder(head_only)

    def _send_placeholder(self, head_only: bool) -> None:
        self.send_response(200)
        self.send_header('Content-Type', 'image/svg+xml')
        self.send_header('Content-Length', str(len(PLACEHOLDER_SVG)))
        self.send_header('Cache-Control', 'private, max-age=300')
        self.end_headers()
        if not head_only:
            self._write_bytes(PLACEHOLDER_SVG)

    def _proxy_upstream(self, pre_read_body: bytes | None = None) -> None:
        if pre_read_body is not None:
            body = pre_read_body
        else:
            body = self._read_request_body(MAX_PROXY_BODY_BYTES)
            if body is None:
                return

        forward_headers: dict[str, str] = {}
        for key, value in self.headers.items():
            lower = key.lower()
            if lower in HOP_BY_HOP_HEADERS or lower in {'host', 'content-length'}:
                continue
            if lower == 'origin' and value.strip().rstrip('/').lower() == ALLOWED_ORIGIN:
                forward_headers[key] = UPSTREAM_ORIGIN
                continue
            if lower == 'referer' and value.startswith(ALLOWED_ORIGIN):
                forward_headers[key] = UPSTREAM_ORIGIN + value[len(ALLOWED_ORIGIN) :]
                continue
            forward_headers[key] = value

        forward_headers['Host'] = f'{UPSTREAM_HOST}:{UPSTREAM_PORT}'
        forward_headers['X-Forwarded-Host'] = ALLOWED_HOST
        forward_headers['X-Forwarded-Proto'] = 'http'
        if body:
            forward_headers['Content-Length'] = str(len(body))

        conn: http.client.HTTPConnection | None = None
        headers_sent = False
        try:
            conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=UPSTREAM_TIMEOUT_SECONDS)
            conn.request(self.command, self.path, body=body if body else None, headers=forward_headers)
            resp = conn.getresponse()

            self.send_response(resp.status, resp.reason)
            has_content_length = False
            for header_name, header_value in resp.headers.items():
                lower = header_name.lower()
                if lower in HOP_BY_HOP_HEADERS:
                    continue
                if lower == 'location' and header_value.startswith(UPSTREAM_ORIGIN):
                    header_value = ALLOWED_ORIGIN + header_value[len(UPSTREAM_ORIGIN) :]
                if lower == 'content-length':
                    has_content_length = True
                self.send_header(header_name, header_value)

            if not has_content_length and self.command != 'HEAD':
                self.send_header('Connection', 'close')
                self.close_connection = True

            self.end_headers()
            headers_sent = True
            if self.command != 'HEAD':
                while True:
                    chunk = resp.read(STREAM_CHUNK_BYTES)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:
            if not headers_sent:
                self._send_json(502, {'message': 'Upstream server error', 'statusCode': 502})
            else:
                self.close_connection = True
        finally:
            if conn is not None:
                conn.close()

    def _write_bytes(self, payload: bytes) -> None:
        try:
            self.wfile.write(payload)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self._write_bytes(body)

    def _send_upload_error(self, status: int, error_code: str, message: str) -> None:
        self.close_connection = True
        payload = {'error': error_code, 'message': message, 'statusCode': status}
        body = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self._write_bytes(body)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description='VideoHub local read-only preview proxy')
    parser.add_argument('--index', required=True, help='Path to catalog index file')
    parser.add_argument('--root', required=True, help='Path to media root directory')
    parser.add_argument('--owner', required=True, help='Authorized Immich owner user ID')
    parser.add_argument('--state', required=True, help='Path to state persistence file')
    parser.add_argument('--sources-state', default=None, help='Optional path to multi-disk sources state file')
    parser.add_argument(
        '--allowed-roots',
        action='append',
        default=[],
        help='Allowed root directory for multi-disk sources (repeatable)',
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    root_path = Path(args.root)
    import_service = ImportService(Path(args.index), root_path, args.owner, Path(args.state))
    upload_service = UploadService(root_path)
    sources_service: SourcesService | None = None
    if args.sources_state:
        allowed_roots = _filter_existing_allowed_roots(args.allowed_roots)
        try:
            sources_service = SourcesService(Path(args.sources_state), args.owner, allowed_roots=allowed_roots)
        except (OSError, ValueError) as exc:
            sys.stderr.write(f'Warning: failed to initialize sources service: {exc}\n')
            sys.stderr.flush()
            sources_service = None
    server = PreviewServer(
        (LISTEN_HOST, LISTEN_PORT),
        import_service,
        args.owner,
        upload_service=upload_service,
        sources_service=sources_service,
    )

    def handle_signal(_signum: int, _frame: Any) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGINT, handle_signal)
        signal.signal(signal.SIGTERM, handle_signal)

    sys.stdout.write(f'VideoHub preview proxy listening on http://{ALLOWED_HOST}\n')
    sys.stdout.flush()
    try:
        server.serve_forever()
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
