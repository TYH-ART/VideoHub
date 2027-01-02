from __future__ import annotations

import hashlib
import io
import json
import shutil
import sys
import tempfile
import types
import unittest
from email.message import Message
from pathlib import Path
from typing import Any

from duplicates_service import DuplicatesService
from sources_service import SourcesService


class _StubImportService:
    def __init__(self, root_path: Path, media_by_id: dict[str, Path]) -> None:
        self._root_path = root_path
        self._media_by_id = dict(media_by_id)

    def has_asset(self, asset_id: str) -> bool:
        return asset_id in self._media_by_id

    def get_media_path(self, asset_id: str) -> Path | None:
        return self._media_by_id.get(asset_id)

    def get_assets_snapshot(self) -> list[dict[str, Any]]:
        return []

    def get_cover(self, asset_id: str) -> Path | None:
        return None


def _load_full_preview() -> Any:
    if 'full_preview' in sys.modules:
        return sys.modules['full_preview']
    if 'import_service' not in sys.modules:
        stub_mod = types.ModuleType('import_service')
        stub_mod.ImportBusyError = type('ImportBusyError', (Exception,), {})
        stub_mod.ImportSafetyError = type('ImportSafetyError', (Exception,), {})
        stub_mod.ImportService = _StubImportService
        sys.modules['import_service'] = stub_mod
    if 'upload_service' not in sys.modules:
        stub_upload = types.ModuleType('upload_service')
        stub_upload.UploadError = type('UploadError', (Exception,), {})
        stub_upload.UploadService = type('UploadService', (), {'__init__': lambda self, root: None})
        sys.modules['upload_service'] = stub_upload
    import full_preview

    return full_preview


class DuplicatesApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name).resolve()
        self.mounts = self.base / 'mounts'
        self.primary_dir = self.mounts / 'primary_videos'
        self.disk_b = self.mounts / 'disk_b' / 'clips'
        self.disk_offline = self.mounts / 'disk_offline' / 'clips'
        self.outside_dir = self.base / 'outside'
        self.state_dir = self.base / 'state'

        for directory in (
            self.primary_dir,
            self.disk_b,
            self.disk_offline,
            self.outside_dir,
            self.state_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

        self.content_a = b'A' * 300000 + b'1234'
        self.content_b = b'B' * 300000 + b'1234'
        self.assertEqual(len(self.content_a), len(self.content_b))

        self.primary_a = self.primary_dir / 'video_a.mp4'
        self.primary_b = self.primary_dir / 'video_b.mp4'
        self.primary_a.write_bytes(self.content_a)
        self.primary_b.write_bytes(self.content_b)

        self.outside_secret = self.outside_dir / 'secret.mp4'
        self.outside_secret.write_bytes(b'secret-outside-data')
        self.primary_symlink = self.primary_dir / 'link_secret.mp4'
        self.primary_symlink.symlink_to(self.outside_secret)

        self.disk_b_copy = self.disk_b / 'copy_of_a.mp4'
        self.disk_b_copy.write_bytes(self.content_a)

        self.disk_offline_file = self.disk_offline / 'offline_clip.mp4'
        self.disk_offline_file.write_bytes(b'offline-video-content')

        self.sources_service = SourcesService(
            self.state_dir / 'sources.json',
            'owner-1',
            allowed_roots=[self.mounts],
        )
        self.sources_service.add_source(raw_path=str(self.disk_b), name='Disk B')
        offline_src = self.sources_service.add_source(raw_path=str(self.disk_offline), name='Offline Disk')
        self.offline_source_id = offline_src['id']

        src_assets = self.sources_service.get_assets_snapshot()
        self.disk_b_asset_id = next(
            item['id'] for item in src_assets if item['originalFileName'] == 'copy_of_a.mp4'
        )
        self.offline_asset_id = next(
            item['id'] for item in src_assets if item['originalFileName'] == 'offline_clip.mp4'
        )

        self.import_service = _StubImportService(
            self.primary_dir,
            {
                'primary-a': self.primary_a,
                'primary-b': self.primary_b,
                'primary-symlink': self.primary_symlink,
                'primary-outside': self.outside_secret,
            },
        )
        self.duplicates_service = DuplicatesService(
            self.import_service,
            sources_service=self.sources_service,
            max_workers=2,
        )

        self.fp = _load_full_preview()
        self.fake_server = types.SimpleNamespace(
            import_service=self.import_service,
            sources_service=self.sources_service,
            duplicates_service=self.duplicates_service,
            owner='owner-1',
            upload_service=None,
        )
        self._orig_auth = self.fp.PreviewRequestHandler._authenticate_owner

        def _fake_auth(handler: Any) -> bool:
            cookie = handler.headers.get('Cookie') or ''
            if 'session=valid' in cookie:
                return True
            handler._send_json(401, {'message': 'Authentication required', 'statusCode': 401})
            return False

        self.fp.PreviewRequestHandler._authenticate_owner = _fake_auth

    def tearDown(self) -> None:
        self.duplicates_service.close()
        self.fp.PreviewRequestHandler._authenticate_owner = self._orig_auth
        self._tmp.cleanup()

    def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        auth: bool = True,
    ) -> tuple[int, dict[str, Any]]:
        raw_body = json.dumps(body).encode('utf-8') if body is not None else b''
        msg = Message()
        msg['Host'] = self.fp.ALLOWED_HOST
        if auth:
            msg['Cookie'] = 'session=valid'
        if body is not None:
            msg['Content-Type'] = 'application/json'
            msg['Content-Length'] = str(len(raw_body))
        if headers:
            for key, value in headers.items():
                if key.lower() == 'host':
                    del msg['Host']
                msg[key] = value

        handler = self.fp.PreviewRequestHandler.__new__(self.fp.PreviewRequestHandler)
        handler.server = self.fake_server
        handler.command = method
        handler.path = path
        handler.request_version = 'HTTP/1.1'
        handler.requestline = f'{method} {path} HTTP/1.1'
        handler.headers = msg
        handler.rfile = io.BytesIO(raw_body)
        handler.wfile = io.BytesIO()
        handler.close_connection = False

        handler._dispatch(method)

        raw_response = handler.wfile.getvalue()
        header_bytes, _, body_bytes = raw_response.partition(b'\r\n\r\n')
        status_line = header_bytes.split(b'\r\n', 1)[0].decode('latin1')
        status_code = int(status_line.split(' ')[1])
        return status_code, json.loads(body_bytes.decode('utf-8'))

    def test_same_size_different_content_have_different_sha256(self) -> None:
        status, data = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a', 'primary-b']},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data['skipped'], [])
        expected_a = hashlib.sha256(self.content_a).hexdigest()
        expected_b = hashlib.sha256(self.content_b).hexdigest()
        self.assertNotEqual(expected_a, expected_b)
        self.assertEqual(
            data['results'],
            [
                {'id': 'primary-a', 'sha256': expected_a},
                {'id': 'primary-b', 'sha256': expected_b},
            ],
        )

    def test_cross_disk_identical_file_matches_sha256(self) -> None:
        status, data = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a', self.disk_b_asset_id]},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data['skipped'], [])
        expected = hashlib.sha256(self.content_a).hexdigest()
        self.assertEqual(
            data['results'],
            [
                {'id': 'primary-a', 'sha256': expected},
                {'id': self.disk_b_asset_id, 'sha256': expected},
            ],
        )

    def test_auth_same_origin_and_method_enforcement(self) -> None:
        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a']},
            auth=False,
        )
        self.assertEqual(status, 401)

        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a']},
            headers={'Origin': 'https://evil.example'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a']},
            headers={'Sec-Fetch-Site': 'cross-site'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a']},
            headers={'Referer': 'https://evil.example/page'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request('GET', '/videohub-api/duplicates')
        self.assertEqual(status, 405)

    def test_offline_source_and_unsafe_paths_are_skipped(self) -> None:
        shutil.rmtree(self.disk_offline.parent)
        self.sources_service.scan_sources(source_id=self.offline_source_id)

        status, data = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={
                'ids': [
                    'primary-a',
                    self.offline_asset_id,
                    'primary-symlink',
                    'primary-outside',
                    '../etc/passwd',
                    str(self.outside_secret),
                    'unknown-id',
                ]
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(
            data['results'],
            [{'id': 'primary-a', 'sha256': hashlib.sha256(self.content_a).hexdigest()}],
        )
        self.assertEqual(
            data['skipped'],
            [
                self.offline_asset_id,
                'primary-symlink',
                'primary-outside',
                '../etc/passwd',
                str(self.outside_secret),
                'unknown-id',
            ],
        )

    def test_validation_limits_and_size_mode(self) -> None:
        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': [f'id-{i}' for i in range(9)]},
        )
        self.assertEqual(status, 400)

        status, _ = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a', 123]},
        )
        self.assertEqual(status, 400)

        status, data = self._request(
            'POST',
            '/videohub-api/duplicates',
            body={'ids': ['primary-a', self.disk_b_asset_id, 'missing'], 'mode': 'size'},
        )
        self.assertEqual(status, 200)
        self.assertEqual(
            data['results'],
            [
                {'id': 'primary-a', 'size': len(self.content_a)},
                {'id': self.disk_b_asset_id, 'size': len(self.content_a)},
            ],
        )
        self.assertEqual(data['skipped'], ['missing'])
