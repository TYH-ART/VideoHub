from __future__ import annotations

import io
import json
import sys
import tempfile
import types
import unittest
from email.message import Message
from pathlib import Path
from typing import Any
from unittest import mock

from sources_service import SourcesService


class _StubImportService:
    def __init__(self, root_path: Path, count: int = 2) -> None:
        self._root_path = root_path
        self._assets: list[dict[str, Any]] = [
            {
                'id': f'primary-asset-{idx}',
                'type': 'VIDEO',
                'originalPath': f'/videohub/primary/v{idx}.mp4',
                'originalFileName': f'v{idx}.mp4',
                'isFavorite': False,
                'isTrashed': False,
                'isOffline': False,
            }
            for idx in range(count)
        ]

    def has_asset(self, asset_id: str) -> bool:
        return any(item['id'] == asset_id for item in self._assets)

    def get_assets_snapshot(self) -> list[dict[str, Any]]:
        return [dict(item) for item in self._assets]

    def get_media_path(self, asset_id: str) -> Path | None:
        return None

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


class SourcesApiIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name).resolve()
        self.mounts = self.base / 'mounts'
        self.primary_parent = self.mounts / 'primary_parent'
        self.primary_dir = self.primary_parent / 'primary_videos'
        self.primary_child = self.primary_dir / 'sub_clips'
        self.disk_a = self.mounts / 'disk_a'
        self.disk_a_sub = self.disk_a / 'clips'
        self.disk_b = self.mounts / 'disk_b'
        self.state_dir = self.base / 'state'

        for directory in (
            self.primary_child,
            self.disk_a_sub,
            self.disk_b,
            self.state_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

        (self.disk_a_sub / 'a1.mp4').write_bytes(b'video-a1')
        (self.disk_b / 'b1.mp4').write_bytes(b'video-b1')

        self.fp = _load_full_preview()
        self.sources_service = SourcesService(
            self.state_dir / 'sources.json',
            'owner-1',
            allowed_roots=[self.mounts],
        )
        self.import_service = _StubImportService(self.primary_dir, count=3)
        self.fake_server = types.SimpleNamespace(
            import_service=self.import_service,
            sources_service=self.sources_service,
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
        self.fp.PreviewRequestHandler._authenticate_owner = self._orig_auth
        self._tmp.cleanup()

    def _request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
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

    def test_get_sources_includes_primary_and_allowed_roots(self) -> None:
        status, data = self._request('GET', '/videohub-api/sources')
        self.assertEqual(status, 200)
        self.assertEqual(data['sources'], [])
        self.assertEqual(
            data['primary'],
            {
                'name': 'primary_videos',
                'path': str(self.primary_dir),
                'online': True,
                'count': 3,
            },
        )
        self.assertEqual(data['allowedRoots'], [str(self.mounts)])

    def test_sources_endpoints_require_auth_and_same_origin(self) -> None:
        status, _ = self._request('GET', '/videohub-api/sources', auth=False)
        self.assertEqual(status, 401)

        status, _ = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_b)},
            auth=False,
        )
        self.assertEqual(status, 401)

        status, _ = self._request(
            'GET',
            '/videohub-api/sources',
            headers={'Sec-Fetch-Site': 'cross-site'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request(
            'GET',
            '/videohub-api/sources',
            headers={'Referer': 'https://evil.example/page'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_b)},
            headers={'Origin': 'https://evil.example'},
        )
        self.assertEqual(status, 403)

        status, _ = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_b)},
            headers={'Referer': 'https://evil.example/page'},
        )
        self.assertEqual(status, 403)

    def test_reject_primary_and_existing_source_overlaps(self) -> None:
        for overlapping in (self.primary_dir, self.primary_child, self.primary_parent):
            status, payload = self._request(
                'POST',
                '/videohub-api/sources',
                body={'action': 'add', 'path': str(overlapping)},
            )
            self.assertEqual(status, 409)
            self.assertEqual(payload['error'], 'SOURCE_OVERLAPS_PRIMARY')

        status, added = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_a_sub), 'name': 'Clips'},
        )
        self.assertEqual(status, 201)
        self.assertEqual(added['source']['count'], 1)

        for overlapping in (self.disk_a_sub, self.disk_a):
            status, payload = self._request(
                'POST',
                '/videohub-api/sources',
                body={'action': 'add', 'path': str(overlapping)},
            )
            self.assertEqual(status, 409)
            self.assertEqual(payload['error'], 'SOURCE_OVERLAPS_EXISTING')

        nested_child = self.disk_a_sub / 'nested'
        nested_child.mkdir()
        status, payload = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(nested_child)},
        )
        self.assertEqual(status, 409)
        self.assertEqual(payload['error'], 'SOURCE_OVERLAPS_EXISTING')

    def test_reject_mount_volumes_and_volumes_root(self) -> None:
        for forbidden_path in ('/', '/Volumes', '/Volumes/ExternalDisk', str(self.mounts)):
            status, payload = self._request(
                'POST',
                '/videohub-api/sources',
                body={'action': 'add', 'path': forbidden_path},
            )
            self.assertEqual(status, 400)
            self.assertEqual(payload['error'], 'MOUNT_ROOT_FORBIDDEN')

    def test_remove_and_scan_cannot_target_primary(self) -> None:
        for target in ('primary', 'PRIMARY', str(self.primary_dir)):
            status, payload = self._request(
                'POST',
                '/videohub-api/sources',
                body={'action': 'remove', 'id': target},
            )
            self.assertEqual(status, 403)
            self.assertEqual(payload['error'], 'PRIMARY_SOURCE_READONLY')

            status, payload = self._request(
                'POST',
                '/videohub-api/sources',
                body={'action': 'scan', 'id': target},
            )
            self.assertEqual(status, 403)
            self.assertEqual(payload['error'], 'PRIMARY_SOURCE_READONLY')

    def test_disconnected_disk_startup_does_not_exit_main_service(self) -> None:
        missing_root = self.base / 'disconnected_volume'
        filtered = self.fp._filter_existing_allowed_roots([str(missing_root), str(self.mounts)])
        self.assertEqual(filtered, [self.mounts])

        offline_state = self.state_dir / 'offline_sources.json'
        offline_state.write_text(
            json.dumps(
                {
                    'version': 1,
                    'favorites': {},
                    'sources': [
                        {
                            'id': 'offline-src-1',
                            'name': 'Detached Disk',
                            'path': str(missing_root / 'videos'),
                            'online': True,
                            'count': 2,
                            'items': [],
                        }
                    ],
                }
            ),
            encoding='utf-8',
        )

        created_servers: list[Any] = []

        class _FakeServer:
            def __init__(self, addr: Any, import_svc: Any, owner: str, **kwargs: Any) -> None:
                self.addr = addr
                self.import_service = import_svc
                self.owner = owner
                self.sources_service = kwargs.get('sources_service')
                created_servers.append(self)

            def serve_forever(self) -> None:
                return

            def server_close(self) -> None:
                return

        with (
            mock.patch.object(self.fp, 'ImportService', side_effect=lambda *a, **kw: self.import_service),
            mock.patch.object(self.fp, 'UploadService', side_effect=lambda *a, **kw: object()),
            mock.patch.object(self.fp, 'PreviewServer', _FakeServer),
        ):
            rc = self.fp.main(
                [
                    '--index',
                    str(self.state_dir / 'index.jsonl'),
                    '--root',
                    str(self.primary_dir),
                    '--owner',
                    'owner-1',
                    '--state',
                    str(self.state_dir / 'state.json'),
                    '--sources-state',
                    str(offline_state),
                    '--allowed-roots',
                    str(missing_root),
                ]
            )

        self.assertEqual(rc, 0)
        self.assertEqual(len(created_servers), 1)
        svc = created_servers[0].sources_service
        self.assertIsNotNone(svc)
        listed = svc.list_sources()
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]['id'], 'offline-src-1')


if __name__ == '__main__':
    unittest.main()
