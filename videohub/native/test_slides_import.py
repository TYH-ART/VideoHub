from __future__ import annotations

import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from unittest.mock import patch

NATIVE_DIR = Path(__file__).resolve().parent
if str(NATIVE_DIR) not in sys.path:
    sys.path.insert(0, str(NATIVE_DIR))

import full_preview
import import_service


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


class FakeCatalog:
    def __init__(self, index_path: Path, root_path: Path, owner_id: str, state_path: Path) -> None:
        self._index_path = index_path
        self._root_path = root_path
        self._owner_id = owner_id
        self._state_path = state_path
        self._favorite_overrides: dict[str, bool] = {}

        slide_dir = root_path / 'Douyin' / 'author' / 'slideshow' / '7400001'
        video_file = root_path / 'Douyin' / 'author' / 'clip.mp4'
        movie_file = root_path / '电影' / 'movie.mp4'
        cover_file = slide_dir / 'slide_1.jpg'
        slide_video = slide_dir / 'slide_1.mp4'
        slide_second = slide_dir / 'slide_2.jpg'
        audio_m4a = slide_dir / 'bgm.m4a'
        audio_mp3 = slide_dir / 'extra.mp3'
        disallowed_txt = slide_dir / 'blocked.txt'
        symlink_escape = slide_dir / 'escape.jpg'
        outside_file = root_path.parent / 'outside.jpg'

        self.assets: list[dict[str, Any]] = [
            {
                'id': 'asset-slide-1',
                'ownerId': owner_id,
                'type': 'VIDEO',
                'originalPath': '/videohub/douyin/slideshow/7400001.mp4',
                'originalFileName': '7400001.mp4',
                'isFavorite': False,
                'isTrashed': False,
                'videohub': {
                    'kind': 'slideshow',
                    'published': '2025-05-01T12:00:00Z',
                    'soundtrack': 'bgm.m4a',
                    'hasCover': True,
                    'slides': [
                        {'image': 'slide_1.jpg', 'video': 'slide_1.mp4'},
                        {'image': 'slide_2.jpg'},
                    ],
                },
            },
            {
                'id': 'asset-douyin-1',
                'ownerId': owner_id,
                'type': 'VIDEO',
                'originalPath': '/videohub/douyin/clip.mp4',
                'originalFileName': 'clip.mp4',
                'isFavorite': False,
                'isTrashed': False,
                'videohub': {
                    'kind': 'douyin',
                    'hasCover': False,
                },
            },
            {
                'id': 'asset-movie-1',
                'ownerId': owner_id,
                'type': 'VIDEO',
                'originalPath': '/videohub/电影/movie.mp4',
                'originalFileName': 'movie.mp4',
                'isFavorite': False,
                'isTrashed': False,
                'videohub': {
                    'kind': 'movie',
                    'hasCover': False,
                },
            },
        ]

        self._assets_by_id: dict[str, dict[str, Any]] = {asset['id']: asset for asset in self.assets}
        self.paths: dict[str, Path] = {
            'asset-douyin-1': video_file,
            'asset-movie-1': movie_file,
        }
        self.covers: dict[str, Path | str] = {
            'asset-slide-1': cover_file,
        }
        self.slides: dict[str, dict[str, Path]] = {
            'asset-slide-1': {
                'slide_1.jpg': cover_file,
                'slide_1.mp4': slide_video,
                'slide_2.jpg': slide_second,
                'bgm.m4a': audio_m4a,
                'extra.mp3': audio_mp3,
                'blocked.txt': disallowed_txt,
                'escape.jpg': symlink_escape,
                'outside.jpg': outside_file,
            }
        }

    def favorite(self, asset_id: str, value: bool) -> dict[str, Any]:
        asset = self._assets_by_id.get(asset_id)
        if asset is None:
            raise KeyError(asset_id)
        if not isinstance(value, bool):
            raise ValueError('value must be boolean')
        asset['isFavorite'] = value
        self._favorite_overrides[asset_id] = value
        return dict(asset)


class SlidesAndImportServerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix='videohub-slides-test-')
        base = Path(self.temp_dir.name)
        self.root_dir = base / 'media_root'
        self.root_dir.mkdir(parents=True)

        slide_dir = self.root_dir / 'Douyin' / 'author' / 'slideshow' / '7400001'
        slide_dir.mkdir(parents=True)

        self.jpg_bytes = b'\xff\xd8\xff\xe0JPGSLIDE1PAYLOAD'
        self.jpg2_bytes = b'\xff\xd8\xff\xe0JPGSLIDE2PAYLOAD'
        self.mp4_bytes = b'0000ftypmp42SLIDEVIDEOBYTES'
        self.m4a_bytes = b'0000ftypM4A AUDIOSTREAMDATA'
        self.mp3_bytes = b'ID3\x03\x00MP3AUDIOSTREAMDATA'

        (slide_dir / 'slide_1.jpg').write_bytes(self.jpg_bytes)
        (slide_dir / 'slide_2.jpg').write_bytes(self.jpg2_bytes)
        (slide_dir / 'slide_1.mp4').write_bytes(self.mp4_bytes)
        (slide_dir / 'bgm.m4a').write_bytes(self.m4a_bytes)
        (slide_dir / 'extra.mp3').write_bytes(self.mp3_bytes)
        (slide_dir / 'blocked.txt').write_bytes(b'not-allowed')

        outside_file = base / 'outside.jpg'
        outside_file.write_bytes(b'SECRET-OUTSIDE-BYTES')
        os.symlink(outside_file, slide_dir / 'escape.jpg')

        douyin_video = self.root_dir / 'Douyin' / 'author' / 'clip.mp4'
        douyin_video.parent.mkdir(parents=True, exist_ok=True)
        douyin_video.write_bytes(b'0000ftypisomDOUYINCLIP')

        movie_video = self.root_dir / '电影' / 'movie.mp4'
        movie_video.parent.mkdir(parents=True, exist_ok=True)
        movie_video.write_bytes(b'0000ftypisomMOVIECLIP')

        self.index_path = base / 'index.jsonl'
        stale_record = {
            'source': 'douyin_live',
            'id': 'stale-live-1',
            'relative_paths': ['Douyin/author/slideshow/7400001/slide_1.mp4'],
        }
        douyin_record = {
            'source': 'douyin',
            'id': 'douyin-rec-1',
            'relative_paths': ['Douyin/author/clip.mp4'],
        }
        self.index_path.write_text(
            json.dumps(stale_record) + '\n' + json.dumps(douyin_record) + '\n',
            encoding='utf-8',
        )

        self.state_path = base / 'state.json'
        self.state_path.write_text('{}', encoding='utf-8')

        self.upstream_server = ThreadingHTTPServer(('127.0.0.1', 0), MockUpstreamHandler)
        self.upstream_port = self.upstream_server.server_address[1]
        self.upstream_thread = threading.Thread(target=self.upstream_server.serve_forever, daemon=True)
        self.upstream_thread.start()

        self.catalog_patcher = patch.object(import_service, 'Catalog', FakeCatalog)
        self.catalog_patcher.start()

        self.service = import_service.ImportService(
            index_path=self.index_path,
            root_path=self.root_dir,
            owner_id='owner-1',
            state_path=self.state_path,
        )

        self.preview_server = full_preview.PreviewServer(('127.0.0.1', 0), self.service, 'owner-1')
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
        self.catalog_patcher.stop()
        self.upstream_server.shutdown()
        self.upstream_server.server_close()
        self.temp_dir.cleanup()

    def _request(
        self,
        method: str,
        path: str,
        *,
        cookie: str | None = 'session=owner-session',
        host: str | None = None,
        origin: str | None = None,
        headers: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        conn = http.client.HTTPConnection('127.0.0.1', self.preview_port, timeout=10)
        req_headers: dict[str, str] = {'Host': host or self.allowed_host}
        if cookie is not None:
            req_headers['Cookie'] = cookie
        if origin is not None:
            req_headers['Origin'] = origin
        if headers:
            req_headers.update(headers)
        body_bytes = b''
        if json_body is not None:
            body_bytes = json.dumps(json_body).encode('utf-8')
            req_headers['Content-Type'] = 'application/json'
        try:
            conn.request(method, path, body=body_bytes, headers=req_headers)
            resp = conn.getresponse()
            data = resp.read()
            resp_headers = {k.lower(): v for k, v in resp.getheaders()}
            return resp.status, resp_headers, data
        finally:
            conn.close()

    def test_slides_auth_origin_whitelist_and_boundary_guards(self) -> None:
        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/slide_1.jpg', cookie=None)
        self.assertEqual(status, 401)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/slide_1.jpg', cookie='session=other-session')
        self.assertEqual(status, 403)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/slide_1.jpg', host='evil.example:80')
        self.assertEqual(status, 403)

        status, _, _ = self._request(
            'GET',
            '/api/videohub/slides/asset-slide-1/slide_1.jpg',
            origin='http://evil.example',
        )
        self.assertEqual(status, 403)

        status, _, _ = self._request('POST', '/api/videohub/slides/asset-slide-1/slide_1.jpg')
        self.assertEqual(status, 405)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/unlisted.jpg')
        self.assertEqual(status, 404)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/blocked.txt')
        self.assertEqual(status, 404)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/escape.jpg')
        self.assertEqual(status, 404)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/outside.jpg')
        self.assertEqual(status, 404)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/..')
        self.assertEqual(status, 403)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/sub%2fslide_1.jpg')
        self.assertEqual(status, 403)

        status, _, _ = self._request('GET', '/api/videohub/slides/asset-slide-1/nested/slide_1.jpg')
        self.assertEqual(status, 403)

    def test_slides_mime_types_head_and_range_requests(self) -> None:
        expected_media = [
            ('slide_1.jpg', 'image/jpeg', self.jpg_bytes),
            ('slide_1.mp4', 'video/mp4', self.mp4_bytes),
            ('bgm.m4a', 'audio/mp4', self.m4a_bytes),
            ('extra.mp3', 'audio/mpeg', self.mp3_bytes),
        ]
        for filename, mime_type, raw_bytes in expected_media:
            url = f'/api/videohub/slides/asset-slide-1/{filename}'

            status, headers, body = self._request('GET', url)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get('content-type'), mime_type)
            self.assertEqual(headers.get('accept-ranges'), 'bytes')
            self.assertEqual(body, raw_bytes)

            status, headers, body = self._request('HEAD', url)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get('content-type'), mime_type)
            self.assertEqual(headers.get('content-length'), str(len(raw_bytes)))
            self.assertEqual(body, b'')

            status, headers, body = self._request('GET', url, headers={'Range': 'bytes=0-3'})
            self.assertEqual(status, 206)
            self.assertEqual(headers.get('content-type'), mime_type)
            self.assertEqual(headers.get('accept-ranges'), 'bytes')
            self.assertEqual(headers.get('content-range'), f'bytes 0-3/{len(raw_bytes)}')
            self.assertEqual(body, raw_bytes[:4])

            status, headers, body = self._request('HEAD', url, headers={'Range': 'bytes=2-5'})
            self.assertEqual(status, 206)
            self.assertEqual(headers.get('content-range'), f'bytes 2-5/{len(raw_bytes)}')
            self.assertEqual(headers.get('content-length'), '4')
            self.assertEqual(body, b'')

            status, headers, _ = self._request('GET', url, headers={'Range': 'bytes=999999-'})
            self.assertEqual(status, 416)
            self.assertEqual(headers.get('content-range'), f'bytes */{len(raw_bytes)}')
            self.assertEqual(headers.get('accept-ranges'), 'bytes')

    def test_slideshow_search_thumbnail_favorite_and_import_flows(self) -> None:
        status, _, raw = self._request(
            'POST',
            '/api/search/metadata',
            json_body={'type': 'VIDEO', 'page': 1, 'size': 50},
        )
        self.assertEqual(status, 200)
        all_payload = json.loads(raw.decode('utf-8'))
        all_items = all_payload['assets']['items']
        self.assertEqual(len(all_items), 3)

        status, _, raw = self._request(
            'POST',
            '/api/search/metadata',
            json_body={'type': 'VIDEO', 'originalPath': '/videohub/douyin/', 'page': 1, 'size': 50},
        )
        self.assertEqual(status, 200)
        douyin_payload = json.loads(raw.decode('utf-8'))
        douyin_items = douyin_payload['assets']['items']
        self.assertEqual(len(douyin_items), 2)

        slide_items = [item for item in douyin_items if item['id'] == 'asset-slide-1']
        self.assertEqual(len(slide_items), 1)
        slide_asset = slide_items[0]
        self.assertEqual(slide_asset['originalPath'], '/videohub/douyin/slideshow/7400001.mp4')
        self.assertEqual(slide_asset['videohub']['kind'], 'slideshow')
        self.assertEqual(slide_asset['videohub']['published'], '2025-05-01T12:00:00Z')
        self.assertEqual(slide_asset['videohub']['soundtrack'], 'bgm.m4a')
        self.assertEqual(
            slide_asset['videohub']['slides'],
            [{'image': 'slide_1.jpg', 'video': 'slide_1.mp4'}, {'image': 'slide_2.jpg'}],
        )

        status, _, _ = self._request('GET', '/api/assets/asset-slide-1/thumbnail', cookie=None)
        self.assertEqual(status, 401)

        status, headers, body = self._request('GET', '/api/assets/asset-slide-1/thumbnail')
        self.assertEqual(status, 200)
        self.assertEqual(headers.get('content-type'), 'image/jpeg')
        self.assertEqual(body, self.jpg_bytes)

        status, _, raw = self._request(
            'PUT',
            '/api/assets/asset-slide-1',
            json_body={'isFavorite': True},
        )
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(raw.decode('utf-8'))['isFavorite'])

        status, _, raw = self._request(
            'POST',
            '/api/search/metadata',
            json_body={'type': 'VIDEO', 'isFavorite': True, 'page': 1, 'size': 50},
        )
        self.assertEqual(status, 200)
        fav_items = json.loads(raw.decode('utf-8'))['assets']['items']
        self.assertEqual([item['id'] for item in fav_items], ['asset-slide-1'])

        status, _, raw = self._request(
            'PATCH',
            '/api/assets/asset-slide-1',
            json_body={'isFavorite': False},
        )
        self.assertEqual(status, 200)
        self.assertFalse(json.loads(raw.decode('utf-8'))['isFavorite'])

        status, _, raw = self._request('GET', '/api/videohub/import')
        self.assertEqual(status, 200)
        summary = json.loads(raw.decode('utf-8'))
        self.assertEqual(summary['total'], 3)
        self.assertEqual(summary['sources'], {'douyin': 1, 'douyin_live': 1, 'movie': 1})

        pre_apply_index = self.index_path.read_text(encoding='utf-8')
        self.assertIn('"douyin_live"', pre_apply_index)

        status, _, raw = self._request(
            'POST',
            '/api/videohub/import',
            json_body={'apply': False},
        )
        self.assertEqual(status, 200)
        preview = json.loads(raw.decode('utf-8'))
        self.assertEqual(preview['total'], 3)
        self.assertEqual(preview['sources'], {'douyin': 1, 'douyin_live': 1, 'movie': 1})
        self.assertEqual(self.index_path.read_text(encoding='utf-8'), pre_apply_index)

        status, _, raw = self._request(
            'POST',
            '/api/videohub/import',
            json_body={'apply': True},
        )
        self.assertEqual(status, 200)
        applied = json.loads(raw.decode('utf-8'))
        self.assertEqual(applied['total'], 3)
        self.assertEqual(applied['sources'], {'douyin': 1, 'douyin_live': 1, 'movie': 1})

        written_records = [
            json.loads(line)
            for line in self.index_path.read_text(encoding='utf-8').splitlines()
            if line.strip()
        ]
        self.assertTrue(len(written_records) > 0)
        self.assertTrue(all(record.get('source') != 'douyin_live' for record in written_records))


if __name__ == '__main__':
    unittest.main()
