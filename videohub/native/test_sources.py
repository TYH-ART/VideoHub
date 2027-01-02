from __future__ import annotations

import http.client
import io
import json
import os
import shutil
import sys
import tempfile
import types
import unittest
from email.message import Message
from pathlib import Path
from typing import Any
from unittest import mock

import sources_service
from sources_service import SourceError, SourcesService


class _StubImportService:
    def __init__(self, root_path: Path) -> None:
        self._root_path = root_path
        self._base_assets: list[dict[str, Any]] = [
            {
                'id': 'base-asset-1',
                'type': 'VIDEO',
                'originalPath': '/videohub/douyin/base.mp4',
                'originalFileName': 'base.mp4',
                'isFavorite': False,
                'isTrashed': False,
                'isOffline': False,
            }
        ]

    def has_asset(self, asset_id: str) -> bool:
        return asset_id == 'base-asset-1'

    def get_assets_snapshot(self) -> list[dict[str, Any]]:
        return [dict(item) for item in self._base_assets]

    def get_media_path(self, asset_id: str) -> Path | None:
        return None

    def get_cover(self, asset_id: str) -> Path | None:
        return None

    def favorite(self, asset_id: str, value: bool) -> dict[str, Any]:
        if asset_id != 'base-asset-1':
            raise KeyError(asset_id)
        self._base_assets[0]['isFavorite'] = bool(value)
        return dict(self._base_assets[0])


def _load_full_preview_module() -> Any:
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


class SourcesServiceUnitTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name).resolve()
        self.mounts = self.base / 'mounts'
        self.disk_a = self.mounts / 'disk_a'
        self.disk_b = self.mounts / 'disk_b'
        self.outside = self.base / 'outside'
        self.state_dir = self.base / 'state'

        (self.disk_a / 'clips').mkdir(parents=True)
        (self.disk_b / 'movies').mkdir(parents=True)
        self.outside.mkdir(parents=True)
        self.state_dir.mkdir(parents=True)

        (self.disk_a / 'clips' / 'a1.mp4').write_bytes(b'video-a1-bytes')
        (self.disk_a / 'clips' / 'a1.jpg').write_bytes(b'\xff\xd8\xff\xd9')
        (self.disk_b / 'movies' / 'b1.mp4').write_bytes(b'video-b1-bytes')
        (self.disk_b / 'movies' / 'b2.mov').write_bytes(b'video-b2-bytes')
        (self.outside / 'secret.mp4').write_bytes(b'secret-bytes')

        self.state_path = self.state_dir / 'sources.json'

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_dual_disk_merge_rescan_disconnect_protection_and_remove(self) -> None:
        service = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])

        src_a = service.add_source(str(self.disk_a), name='Disk A')
        src_b = service.add_source(str(self.disk_b), name='Disk B')

        self.assertTrue(src_a['online'])
        self.assertEqual(src_a['count'], 1)
        self.assertTrue(src_b['online'])
        self.assertEqual(src_b['count'], 2)

        merged = service.get_assets_snapshot()
        self.assertEqual(len(merged), 3)
        names = {item['originalFileName'] for item in merged}
        self.assertEqual(names, {'a1.mp4', 'b1.mp4', 'b2.mov'})

        a1_id = next(item['id'] for item in merged if item['originalFileName'] == 'a1.mp4')
        b1_id = next(item['id'] for item in merged if item['originalFileName'] == 'b1.mp4')
        self.assertEqual(service.get_media_path(a1_id), self.disk_a / 'clips' / 'a1.mp4')
        self.assertEqual(service.get_cover(a1_id), self.disk_a / 'clips' / 'a1.jpg')

        (self.disk_a / 'clips' / 'a2.mp4').write_bytes(b'video-a2-bytes')
        scan_res = service.scan_sources(src_a['id'])
        self.assertIn(src_a['id'], scan_res['scanned'])
        self.assertEqual(len(service.get_assets_snapshot()), 4)

        unmounted_b = self.base / 'disk_b_detached'
        shutil.move(str(self.disk_b), str(unmounted_b))

        listed_offline = {s['id']: s for s in service.list_sources()}
        self.assertFalse(listed_offline[src_b['id']]['online'])
        self.assertEqual(listed_offline[src_b['id']]['count'], 2)

        offline_scan = service.scan_sources()
        self.assertIn(src_b['id'], offline_scan['offline'])
        self.assertIn(src_a['id'], offline_scan['scanned'])
        self.assertEqual(len(service.get_assets_snapshot()), 4)
        self.assertIsNone(service.get_media_path(b1_id))

        self.disk_b.mkdir()
        empty_mount_scan = service.scan_sources(src_b['id'])
        self.assertIn(src_b['id'], empty_mount_scan['offline'])
        by_id = {s['id']: s for s in empty_mount_scan['sources']}
        self.assertFalse(by_id[src_b['id']]['online'])
        self.assertEqual(by_id[src_b['id']]['count'], 2)

        self.disk_b.rmdir()
        shutil.move(str(unmounted_b), str(self.disk_b))
        reconnected_scan = service.scan_sources(src_b['id'])
        self.assertIn(src_b['id'], reconnected_scan['scanned'])
        self.assertEqual(service.get_media_path(b1_id), self.disk_b / 'movies' / 'b1.mp4')

        reloaded = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        self.assertEqual(len(reloaded.list_sources()), 2)
        self.assertEqual(len(reloaded.get_assets_snapshot()), 4)

        removed = reloaded.remove_source(src_b['id'])
        self.assertEqual(removed['removed'], src_b['id'])
        self.assertEqual(len(removed['sources']), 1)
        self.assertTrue((self.disk_b / 'movies' / 'b1.mp4').exists())

    def test_security_boundaries(self) -> None:
        locked_service = SourcesService(self.state_path, 'owner-1', allowed_roots=[])
        with self.assertRaises(SourceError) as ctx:
            locked_service.add_source(str(self.disk_a))
        self.assertEqual(ctx.exception.status_code, 403)

        service = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        with self.assertRaises(SourceError) as ctx_out:
            service.add_source(str(self.outside))
        self.assertEqual(ctx_out.exception.status_code, 403)

        symlink_dir = self.mounts / 'evil_link'
        os.symlink(self.outside, symlink_dir)
        with self.assertRaises(SourceError) as ctx_sym:
            service.add_source(str(symlink_dir))
        self.assertEqual(ctx_sym.exception.status_code, 403)

        with self.assertRaises(SourceError) as ctx_rel:
            service.add_source('relative/path')
        self.assertEqual(ctx_rel.exception.status_code, 400)

    def test_scan_disconnect_and_permission_error_preserve_old_index(self) -> None:
        service = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        src_a = service.add_source(str(self.disk_a), name='Disk A')
        orig_scandir = os.scandir

        def _disconnect_on_clips(path: Any) -> Any:
            if Path(path) == self.disk_a / 'clips':
                raise OSError('Device not configured')
            return orig_scandir(path)

        with mock.patch('sources_service.os.scandir', side_effect=_disconnect_on_clips):
            res = service.scan_sources(src_a['id'])
        self.assertIn(src_a['id'], res['offline'])
        self.assertEqual(res['scanned'], [])
        self.assertEqual(len(service.get_assets_snapshot()), 1)
        by_id = {s['id']: s for s in res['sources']}
        self.assertFalse(by_id[src_a['id']]['online'])
        self.assertEqual(by_id[src_a['id']]['count'], 1)

        def _permission_on_subdir(path: Any) -> Any:
            if Path(path) in (self.disk_a / 'clips', self.disk_b / 'movies'):
                raise PermissionError('Permission denied')
            return orig_scandir(path)

        with mock.patch('sources_service.os.scandir', side_effect=_permission_on_subdir):
            perm_res = service.scan_sources(src_a['id'])
        self.assertIn(src_a['id'], perm_res['offline'])
        self.assertEqual(len(service.get_assets_snapshot()), 1)

        with mock.patch('sources_service.os.scandir', side_effect=_permission_on_subdir):
            with self.assertRaises(SourceError) as ctx:
                service.add_source(str(self.disk_b), name='Disk B')
            self.assertEqual(ctx.exception.code, 'PERMISSION_DENIED')

    def test_scan_limits_raise_on_add_and_preserve_on_rescan(self) -> None:
        (self.disk_a / 'clips' / 'a2.mp4').write_bytes(b'video-a2-bytes')
        service = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        src_b = service.add_source(str(self.disk_b), name='Disk B')
        self.assertEqual(src_b['count'], 2)

        with mock.patch.object(sources_service, 'MAX_FILES_PER_SOURCE', 1):
            with self.assertRaises(SourceError) as ctx_add:
                service.add_source(str(self.disk_a), name='Disk A')
            self.assertEqual(ctx_add.exception.code, 'SCAN_LIMIT_EXCEEDED')

            res_files = service.scan_sources(src_b['id'])
        self.assertIn(src_b['id'], res_files['offline'])
        self.assertEqual(len(service.get_assets_snapshot()), 2)
        by_id = {s['id']: s for s in res_files['sources']}
        self.assertFalse(by_id[src_b['id']]['online'])
        self.assertEqual(by_id[src_b['id']]['count'], 2)

        with mock.patch.object(sources_service, 'MAX_SCAN_DEPTH', 0):
            res_depth = service.scan_sources(src_b['id'])
        self.assertIn(src_b['id'], res_depth['offline'])
        self.assertEqual(len(service.get_assets_snapshot()), 2)

    def test_persisted_source_revalidates_video_and_cover_extensions(self) -> None:
        (self.disk_a / 'clips' / 'secret.txt').write_bytes(b'not-a-video')
        (self.disk_a / 'clips' / 'secret.env').write_bytes(b'SECRET=1')

        service = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        src_a = service.add_source(str(self.disk_a), name='Disk A')

        raw_state = json.loads(self.state_path.read_text(encoding='utf-8'))
        source_entry = next(s for s in raw_state['sources'] if s['id'] == src_a['id'])
        source_entry['items'][0]['coverRel'] = 'clips/secret.env'
        source_entry['items'].append(
            {
                'relPath': 'clips/secret.txt',
                'fileName': 'secret.txt',
                'fileSize': 11,
                'mtime': 1700000000.0,
                'coverRel': None,
            }
        )
        self.state_path.write_text(json.dumps(raw_state), encoding='utf-8')

        reloaded = SourcesService(self.state_path, 'owner-1', allowed_roots=[self.mounts])
        assets = reloaded.get_assets_snapshot()
        self.assertEqual(len(assets), 1)
        self.assertEqual(assets[0]['originalFileName'], 'a1.mp4')
        self.assertFalse(assets[0]['videohub']['hasCover'])
        self.assertIsNone(reloaded.get_cover(assets[0]['id']))
        self.assertEqual(reloaded.get_media_path(assets[0]['id']), self.disk_a / 'clips' / 'a1.mp4')

        asset_id = assets[0]['id']
        reloaded._asset_rel_media[asset_id] = 'clips/secret.txt'
        reloaded._asset_rel_cover[asset_id] = 'clips/secret.env'
        self.assertIsNone(reloaded.get_media_path(asset_id))
        self.assertIsNone(reloaded.get_cover(asset_id))


class SourcesHttpIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name).resolve()
        self.mounts = self.base / 'mounts'
        self.disk_a = self.mounts / 'disk_a'
        self.disk_b = self.mounts / 'disk_b'
        self.root_dir = self.base / 'primary_root'
        self.state_dir = self.base / 'state'

        self.disk_a.mkdir(parents=True)
        self.disk_b.mkdir(parents=True)
        self.root_dir.mkdir(parents=True)
        self.state_dir.mkdir(parents=True)

        (self.disk_a / 'alpha.mp4').write_bytes(b'0123456789abcdef')
        (self.disk_b / 'beta.mp4').write_bytes(b'fedcba9876543210')

        self.fp = _load_full_preview_module()
        self.sources_service = SourcesService(
            self.state_dir / 'sources.json',
            'owner-1',
            allowed_roots=[self.mounts],
        )
        self.import_service = _StubImportService(self.root_dir)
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
    ) -> tuple[int, dict[str, Any] | bytes]:
        raw_body = json.dumps(body).encode('utf-8') if body is not None else b''
        msg = Message()
        msg['Host'] = self.fp.ALLOWED_HOST
        if auth:
            msg['Cookie'] = 'session=valid'
        if body is not None:
            msg['Content-Type'] = 'application/json'
            msg['Content-Length'] = str(len(raw_body))
        if headers:
            for k, v in headers.items():
                msg[k] = v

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
        if b'application/json' in header_bytes.lower():
            return status_code, json.loads(body_bytes.decode('utf-8'))
        return status_code, body_bytes

    def test_http_sources_lifecycle_and_merged_playback(self) -> None:
        status, _ = self._request('GET', '/videohub-api/sources', auth=False)
        self.assertEqual(status, 401)

        status, _ = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_a)},
            headers={'Sec-Fetch-Site': 'cross-site'},
        )
        self.assertEqual(status, 403)

        status, data = self._request('GET', '/videohub-api/sources')
        self.assertEqual(status, 200)
        self.assertEqual(
            data,
            {
                'sources': [],
                'primary': {
                    'name': self.root_dir.name,
                    'path': str(self.root_dir),
                    'online': True,
                    'count': 1,
                },
                'allowedRoots': [str(self.mounts)],
            },
        )

        status, added_a = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_a), 'name': 'Disk Alpha'},
        )
        self.assertEqual(status, 201)
        self.assertEqual(added_a['source']['name'], 'Disk Alpha')
        self.assertEqual(added_a['source']['count'], 1)

        status, added_b = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_b), 'name': 'Disk Beta'},
        )
        self.assertEqual(status, 201)

        status, search_res = self._request('POST', '/api/search/metadata', body={'type': 'VIDEO'})
        self.assertEqual(status, 200)
        items = search_res['assets']['items']
        self.assertEqual(len(items), 3)

        alpha_item = next(item for item in items if item['originalFileName'] == 'alpha.mp4')
        status, stream_bytes = self._request(
            'GET',
            f"/api/assets/{alpha_item['id']}/original",
            headers={'Range': 'bytes=0-3'},
        )
        self.assertEqual(status, 206)
        self.assertEqual(stream_bytes, b'0123')

        status, scan_res = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'scan', 'id': added_b['source']['id']},
        )
        self.assertEqual(status, 200)
        self.assertIn(added_b['source']['id'], scan_res['scanned'])

        status, remove_res = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'remove', 'id': added_b['source']['id']},
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(remove_res['sources']), 1)

    def test_dual_disk_same_filename_independent_playback_and_favorite(self) -> None:
        (self.disk_a / 'shared.mp4').write_bytes(b'disk-a-shared-payload')
        (self.disk_b / 'shared.mp4').write_bytes(b'disk-b-shared-payload')

        status, added_a = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_a), 'name': 'Disk Alpha'},
        )
        self.assertEqual(status, 201)
        source_a_id = added_a['source']['id']

        status, added_b = self._request(
            'POST',
            '/videohub-api/sources',
            body={'action': 'add', 'path': str(self.disk_b), 'name': 'Disk Beta'},
        )
        self.assertEqual(status, 201)
        source_b_id = added_b['source']['id']

        status, search_res = self._request('POST', '/api/search/metadata', body={'type': 'VIDEO'})
        self.assertEqual(status, 200)
        shared_items = [
            item for item in search_res['assets']['items'] if item['originalFileName'] == 'shared.mp4'
        ]
        self.assertEqual(len(shared_items), 2)

        item_a = next(item for item in shared_items if item['videohub']['sourceId'] == source_a_id)
        item_b = next(item for item in shared_items if item['videohub']['sourceId'] == source_b_id)
        self.assertNotEqual(item_a['id'], item_b['id'])

        status, stream_a = self._request('GET', f"/api/assets/{item_a['id']}/original")
        self.assertEqual(status, 200)
        self.assertEqual(stream_a, b'disk-a-shared-payload')

        status, stream_b = self._request('GET', f"/api/assets/{item_b['id']}/original")
        self.assertEqual(status, 200)
        self.assertEqual(stream_b, b'disk-b-shared-payload')

        status, fav_res = self._request(
            'PUT',
            f"/api/assets/{item_a['id']}",
            body={'isFavorite': True},
        )
        self.assertEqual(status, 200)
        self.assertTrue(fav_res['isFavorite'])

        status, after_search = self._request('POST', '/api/search/metadata', body={'type': 'VIDEO'})
        self.assertEqual(status, 200)
        by_id = {item['id']: item for item in after_search['assets']['items']}
        self.assertTrue(by_id[item_a['id']]['isFavorite'])
        self.assertFalse(by_id[item_b['id']]['isFavorite'])


if __name__ == '__main__':
    unittest.main()
