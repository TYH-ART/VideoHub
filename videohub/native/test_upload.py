from __future__ import annotations

import http.client
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from unittest.mock import patch

NATIVE_DIR = Path(__file__).resolve().parent
VIDEOHUB_DIR = NATIVE_DIR.parent
for candidate in (str(NATIVE_DIR), str(VIDEOHUB_DIR)):
    if candidate not in sys.path:
        sys.path.insert(0, candidate)

import full_preview
import upload_service
from videohub_scan.scanner import SIMPLE_VIDEO_EXTENSIONS


class MockUpstreamHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, format: str, *args: Any) -> None:
        return

    def do_GET(self) -> None:
        if self.path != '/api/users/me':
            payload = json.dumps({'message': 'Not Found'}).encode('utf-8')
            self.send_response(404)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        cookie = self.headers.get('Cookie', '')
        if 'owner-session' in cookie:
            status = 200
            body = {'id': 'owner-1'}
        elif 'other-session' in cookie:
            status = 200
            body = {'id': 'other-2'}
        else:
            status = 401
            body = {'message': 'Unauthorized'}

        payload = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class StubImportService:
    def __init__(self, root_path: Path) -> None:
        self._root_path = root_path
        self.run_import_calls = 0

    def has_asset(self, _asset_id: str) -> bool:
        return False

    def run_import(self, apply: bool) -> dict[str, Any]:
        self.run_import_calls += 1
        return {'total': 0, 'missingCovers': 0, 'sources': {}, 'added': 0, 'removed': 0}


class UploadServiceUnitTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix='videohub-upload-unit-')
        self.base = Path(self.temp_dir.name)
        self.root_dir = self.base / 'media_root'
        self.root_dir.mkdir(parents=True)

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_constants_and_allowed_extensions_intersection(self) -> None:
        self.assertEqual(upload_service.MAX_UPLOAD_BYTES, 20 * 1024 * 1024 * 1024)
        expected = frozenset({'.mp4', '.mov', '.m4v', '.webm', '.mkv'}) & SIMPLE_VIDEO_EXTENSIONS
        self.assertEqual(upload_service.ALLOWED_UPLOAD_EXTENSIONS, expected)

    def test_streaming_chunks_and_cleanup_on_incomplete_stream(self) -> None:
        service = upload_service.UploadService(self.root_dir, max_bytes=1024, chunk_bytes=5)
        payload = b'0123456789ABCDEF-STREAM-VIDEO'
        rel_path = service.save_stream('local', '作者甲', 'clip.mp4', io.BytesIO(payload), len(payload))
        self.assertEqual(rel_path, '作品/作者甲/clip.mp4')
        dest_file = self.root_dir / '作品' / '作者甲' / 'clip.mp4'
        self.assertEqual(dest_file.read_bytes(), payload)
        self.assertEqual([p.name for p in dest_file.parent.iterdir()], ['clip.mp4'])

        with self.assertRaises(upload_service.UploadError) as ctx:
            service.save_stream('local', '作者甲', 'truncated.mp4', io.BytesIO(b'short'), 100)
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(ctx.exception.code, 'INCOMPLETE_UPLOAD')
        self.assertEqual([p.name for p in dest_file.parent.iterdir()], ['clip.mp4'])

    def test_concurrent_same_target_only_one_succeeds_no_overwrite(self) -> None:
        service = upload_service.UploadService(self.root_dir, chunk_bytes=4)
        barrier = threading.Barrier(2)
        results: list[str] = []
        errors: list[upload_service.UploadError] = []
        lock = threading.Lock()

        def worker(data: bytes) -> None:
            barrier.wait()
            try:
                rel = service.save_stream('movie', None, 'race.mp4', io.BytesIO(data), len(data))
                with lock:
                    results.append(rel)
            except upload_service.UploadError as exc:
                with lock:
                    errors.append(exc)

        first = b'FIRST-PAYLOAD-DATA'
        second = b'SECOND-PAYLOAD-DATA'
        t1 = threading.Thread(target=worker, args=(first,))
        t2 = threading.Thread(target=worker, args=(second,))
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        self.assertEqual(results, ['电影/race.mp4'])
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0].status_code, 409)
        self.assertEqual(errors[0].code, 'ALREADY_EXISTS')
        written = (self.root_dir / '电影' / 'race.mp4').read_bytes()
        self.assertIn(written, (first, second))


class UploadEndpointIntegrationTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix='videohub-upload-http-')
        self.base = Path(self.temp_dir.name)
        self.root_dir = self.base / 'media_root'
        self.root_dir.mkdir(parents=True)

        self.outside_dir = self.base / 'outside_dir'
        self.outside_dir.mkdir(parents=True)
        self.outside_file = self.base / 'outside_target.mp4'
        self.outside_file.write_bytes(b'OUTSIDE-ORIGINAL')

        self.upstream_server = ThreadingHTTPServer(('127.0.0.1', 0), MockUpstreamHandler)
        self.upstream_port = self.upstream_server.server_address[1]
        self.upstream_thread = threading.Thread(target=self.upstream_server.serve_forever, daemon=True)
        self.upstream_thread.start()

        self.stub_import = StubImportService(self.root_dir)
        self.upload_srv = upload_service.UploadService(self.root_dir)
        self.preview_server = full_preview.PreviewServer(
            ('127.0.0.1', 0),
            self.stub_import,
            'owner-1',
            upload_service=self.upload_srv,
        )
        self.preview_port = self.preview_server.server_address[1]
        self.allowed_host = f'127.0.0.1:{self.preview_port}'
        self.allowed_origin = f'http://{self.allowed_host}'

        self.globals_patcher = patch.multiple(
            full_preview,
            ALLOWED_HOST=self.allowed_host,
            ALLOWED_ORIGIN=self.allowed_origin,
            UPSTREAM_HOST='127.0.0.1',
            UPSTREAM_PORT=self.upstream_port,
            UPSTREAM_ORIGIN=f'http://127.0.0.1:{self.upstream_port}',
        )
        self.globals_patcher.start()

        self.preview_thread = threading.Thread(target=self.preview_server.serve_forever, daemon=True)
        self.preview_thread.start()

    def tearDown(self) -> None:
        self.preview_server.shutdown()
        self.preview_server.server_close()
        self.globals_patcher.stop()
        self.upstream_server.shutdown()
        self.upstream_server.server_close()
        self.temp_dir.cleanup()

    def _upload_path(self, params: dict[str, str]) -> str:
        if not params:
            return '/api/videohub/upload'
        return f'/api/videohub/upload?{urllib.parse.urlencode(params)}'

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: bytes = b'0000ftypmp42VALIDVIDEO',
        cookie: str | None = 'session=owner-session',
        host: str | None = None,
        origin: str | None = None,
        content_type: str | None = 'application/octet-stream',
        extra_headers: dict[str, str] | None = None,
        omit_content_length: bool = False,
        override_content_length: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        conn = http.client.HTTPConnection('127.0.0.1', self.preview_port, timeout=10)
        headers: dict[str, str] = {'Host': host or self.allowed_host}
        if cookie is not None:
            headers['Cookie'] = cookie
        if origin is not None:
            headers['Origin'] = origin
        if content_type is not None:
            headers['Content-Type'] = content_type
        if extra_headers:
            headers.update(extra_headers)
        try:
            if omit_content_length or override_content_length is not None:
                if override_content_length is not None:
                    headers['Content-Length'] = override_content_length
                conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
                for key, value in headers.items():
                    conn.putheader(key, value)
                conn.endheaders()
            else:
                conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            payload = json.loads(raw.decode('utf-8')) if raw else {}
            return resp.status, payload
        finally:
            conn.close()

    def test_upload_auth_origin_method_and_headers(self) -> None:
        valid_path = self._upload_path({'kind': 'movie', 'name': 'auth.mp4'})

        status, _ = self._request('POST', valid_path, cookie=None)
        self.assertEqual(status, 401)

        status, _ = self._request('POST', valid_path, cookie='session=other-session')
        self.assertEqual(status, 403)

        status, _ = self._request('POST', valid_path, host='evil.example:80')
        self.assertEqual(status, 403)

        status, _ = self._request('POST', valid_path, origin='http://evil.example')
        self.assertEqual(status, 403)

        status, payload = self._request(
            'POST',
            valid_path,
            extra_headers={'Referer': 'http://evil.example/page'},
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload.get('error'), 'FORBIDDEN_ORIGIN')

        status, payload = self._request(
            'POST',
            valid_path,
            extra_headers={'Sec-Fetch-Site': 'cross-site'},
        )
        self.assertEqual(status, 403)

        status, payload = self._request(
            'POST',
            valid_path,
            extra_headers={'Sec-Fetch-Site': 'same-site'},
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload.get('error'), 'FORBIDDEN_ORIGIN')

        status, payload = self._request('GET', valid_path)
        self.assertEqual(status, 405)
        self.assertEqual(payload.get('error'), 'METHOD_NOT_ALLOWED')

        status, payload = self._request('POST', valid_path, content_type='application/json')
        self.assertEqual(status, 415)
        self.assertEqual(payload.get('error'), 'UNSUPPORTED_MEDIA_TYPE')

        status, payload = self._request('POST', valid_path, omit_content_length=True)
        self.assertEqual(status, 411)
        self.assertEqual(payload.get('error'), 'LENGTH_REQUIRED')

        status, payload = self._request('POST', valid_path, body=b'')
        self.assertEqual(status, 400)
        self.assertEqual(payload.get('error'), 'INVALID_CONTENT_LENGTH')

        oversized = str(upload_service.MAX_UPLOAD_BYTES + 1)
        status, payload = self._request('POST', valid_path, override_content_length=oversized)
        self.assertEqual(status, 413)
        self.assertEqual(payload.get('error'), 'PAYLOAD_TOO_LARGE')

        self.assertFalse((self.root_dir / '电影' / 'auth.mp4').exists())

    def test_upload_kinds_atomic_no_overwrite_and_no_auto_scan(self) -> None:
        local_bytes = b'0000ftypmp42LOCALAUTHORVIDEO'
        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'local', 'author': '创作者A', 'name': 'clip.mp4'}),
            body=local_bytes,
            origin=self.allowed_origin,
            extra_headers={'Referer': f'{self.allowed_origin}/videohub', 'Sec-Fetch-Site': 'same-origin'},
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload, {'path': '作品/创作者A/clip.mp4'})
        self.assertEqual((self.root_dir / '作品' / '创作者A' / 'clip.mp4').read_bytes(), local_bytes)

        solo_bytes = b'0000ftypqt  SOLOLOCALMOV'
        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'local', 'author': '', 'name': 'solo.mov'}),
            body=solo_bytes,
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload, {'path': '作品/solo.mov'})
        self.assertEqual((self.root_dir / '作品' / 'solo.mov').read_bytes(), solo_bytes)

        movie_bytes = b'0000ftypmp42MOVIEBYTES'
        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'movie', 'name': 'Feature.mp4'}),
            body=movie_bytes,
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload, {'path': '电影/Feature.mp4'})
        self.assertEqual((self.root_dir / '电影' / 'Feature.mp4').read_bytes(), movie_bytes)

        series_bytes = b'0000ftypmp42EPISODE01'
        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'series', 'author': '连续剧甲', 'name': 'E01.mp4'}),
            body=series_bytes,
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload, {'path': '电视剧/连续剧甲/E01.mp4'})
        self.assertEqual((self.root_dir / '电视剧' / '连续剧甲' / 'E01.mp4').read_bytes(), series_bytes)

        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'series', 'author': '', 'name': 'E02.mp4'}),
            body=series_bytes,
        )
        self.assertEqual(status, 400)
        self.assertEqual(payload.get('error'), 'MISSING_AUTHOR')

        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'movie', 'name': 'Feature.mp4'}),
            body=b'OVERWRITE-ATTEMPT',
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload.get('error'), 'ALREADY_EXISTS')
        self.assertEqual((self.root_dir / '电影' / 'Feature.mp4').read_bytes(), movie_bytes)

        self.assertEqual(self.stub_import.run_import_calls, 0)

    def test_upload_rejects_traversal_symlinks_and_unsupported_extensions(self) -> None:
        bad_requests = [
            {'kind': 'unknown', 'name': 'a.mp4'},
            {'kind': 'movie', 'name': '../escape.mp4'},
            {'kind': 'movie', 'name': 'sub/nested.mp4'},
            {'kind': 'movie', 'name': 'sub\\nested.mp4'},
            {'kind': 'movie', 'name': '.hidden.mp4'},
            {'kind': 'local', 'author': '../evil', 'name': 'a.mp4'},
            {'kind': 'series', 'author': 'a/b', 'name': 'e1.mp4'},
            {'kind': 'movie', 'name': 'bad.avi'},
            {'kind': 'movie', 'name': 'bad.exe'},
            {'kind': 'movie', 'name': 'noext'},
            {'kind': 'movie', 'name': 'not_in_simple.webm'},
        ]
        for params in bad_requests:
            status, payload = self._request('POST', self._upload_path(params))
            self.assertEqual(status, 400, msg=f'expected 400 for {params}, got {status}: {payload}')
            self.assertIn('error', payload)

        works_dir = self.root_dir / '作品'
        works_dir.mkdir(parents=True, exist_ok=True)
        os.symlink(self.outside_dir, works_dir / 'sym_author')

        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'local', 'author': 'sym_author', 'name': 'evil.mp4'}),
        )
        self.assertEqual(status, 403)
        self.assertEqual(payload.get('error'), 'SYMLINK_FORBIDDEN')
        self.assertEqual(list(self.outside_dir.iterdir()), [])

        movie_dir = self.root_dir / '电影'
        movie_dir.mkdir(parents=True, exist_ok=True)
        os.symlink(self.outside_file, movie_dir / 'sym_file.mp4')

        status, payload = self._request(
            'POST',
            self._upload_path({'kind': 'movie', 'name': 'sym_file.mp4'}),
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload.get('error'), 'ALREADY_EXISTS')
        self.assertEqual(self.outside_file.read_bytes(), b'OUTSIDE-ORIGINAL')


if __name__ == '__main__':
    unittest.main()
