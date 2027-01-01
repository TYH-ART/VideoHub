from __future__ import annotations

import http.client
import io
import json
import os
import socket
import tempfile
import threading
import unittest
import urllib.parse
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from pathlib import Path
from typing import Any, Iterator

from videohub_serve.cli import create_server, main


def _write_jsonl(path: Path, records: list[dict[str, Any]]) -> None:
    lines = [json.dumps(record, ensure_ascii=False) for record in records]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


@contextmanager
def _running_server(
    source_root: Path,
    index_path: Path,
    web_root: Path,
) -> Iterator[tuple[int, io.StringIO, io.StringIO]]:
    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    server, _ = create_server(
        source_path=source_root,
        index_path=index_path,
        web_path=web_root,
        port=0,
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
        thread.start()
        try:
            yield server.server_port, stdout_buf, stderr_buf
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


def _request(
    port: int,
    method: str,
    path: str,
    headers: dict[str, str] | None = None,
    host: str | None = None,
) -> tuple[int, dict[str, str], bytes]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        merged_headers = dict(headers or {})
        if host is not None:
            merged_headers["Host"] = host
        conn.request(method, path, headers=merged_headers)
        resp = conn.getresponse()
        body = resp.read()
        resp_headers = {k.lower(): v for k, v in resp.getheaders()}
        return resp.status, resp_headers, body
    finally:
        conn.close()


class VideoHubServeTests(unittest.TestCase):
    def _build_fixture(self, tmp_path: Path) -> tuple[Path, Path, Path]:
        source = tmp_path / "media_source"
        (source / "douyin" / "douyin" / "data" / "点赞" / "视频").mkdir(parents=True)
        (source / "douyin" / "douyin" / "data" / "收藏" / "视频").mkdir(parents=True)
        (source / "bilibili" / "sub").mkdir(parents=True)
        (source / "youtube").mkdir(parents=True)
        (source / "AIGC").mkdir(parents=True)

        (source / "douyin" / "douyin" / "data" / "收藏" / "视频" / "1001.mp4").write_bytes(
            b"0123456789ABCDEF"
        )
        (source / "bilibili" / "sub" / "bili.mp4").write_bytes(b"BILIBILI_BYTES")
        (source / "youtube" / "yt.mp4").write_bytes(b"YOUTUBE_MP4")
        (source / "AIGC" / "clip.mov").write_bytes(b"QUICKTIME_MOV_DATA")
        (source / "youtube" / "empty.mp4").write_bytes(b"")

        web = tmp_path / "web_dist"
        (web / "assets" / "nested").mkdir(parents=True)
        (web / "index.html").write_text("<html><body>VideoHub</body></html>", encoding="utf-8")
        (web / "assets" / "app.js").write_text("console.log('ok');", encoding="utf-8")
        (web / "assets" / "style.css").write_text("body { margin: 0; }", encoding="utf-8")
        (web / "assets" / "nested" / "icon.svg").write_text("<svg/>", encoding="utf-8")
        (web / "secret.txt").write_text("PRIVATE_WEB_FILE", encoding="utf-8")

        index = tmp_path / "index.jsonl"
        _write_jsonl(
            index,
            [
                {
                    "id": "douyin:1001",
                    "source": "douyin",
                    "title": "Douyin Sample",
                    "author": "Alice",
                    "description": "Caption #tag1",
                    "tags": ["tag1"],
                    "published_at": "2025-01-01T00:00:00+00:00",
                    "like_count": 42,
                    "relative_path": "douyin/douyin/data/点赞/视频/1001.mp4",
                    "relative_paths": [
                        "douyin/douyin/data/点赞/视频/1001.mp4",
                        "douyin/douyin/data/收藏/视频/1001.mp4",
                    ],
                    "nfo_path": "should/never/leak",
                },
                {
                    "id": "bilibili:abc123",
                    "source": "bilibili",
                    "title": None,
                    "author": "",
                    "description": None,
                    "tags": [],
                    "published_at": None,
                    "like_count": None,
                    "relative_paths": ["bilibili/sub/bili.mp4"],
                },
                {
                    "id": "youtube:yt1",
                    "source": "youtube",
                    "title": "YT",
                    "relative_paths": ["youtube/yt.mp4"],
                },
                {
                    "id": "aigc:mov1",
                    "source": "aigc",
                    "title": "AIGC Clip",
                    "relative_paths": ["AIGC/clip.mov"],
                },
                {
                    "id": "youtube:empty1",
                    "source": "youtube",
                    "relative_paths": ["youtube/empty.mp4"],
                },
                {
                    "id": "invalid_no_colon",
                    "source": "youtube",
                    "relative_paths": ["youtube/yt.mp4"],
                },
                {
                    "id": "tiktok:badsource",
                    "source": "tiktok",
                    "relative_paths": ["youtube/yt.mp4"],
                },
            ],
        )
        return source, index, web

    def test_binds_loopback_and_serves_feed_without_paths_or_cors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source, index, web = self._build_fixture(Path(tmp))
            server, count = create_server(source, index, web, 0)
            try:
                self.assertEqual(server.server_address[0], "127.0.0.1")
                self.assertEqual(count, 5)
            finally:
                server.server_close()

            with _running_server(source, index, web) as (port, _, _):
                status, headers, body = _request(port, "GET", "/api/feed")
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "application/json; charset=utf-8")
                self.assertEqual(headers.get("cross-origin-resource-policy"), "same-origin")
                self.assertEqual(headers.get("x-content-type-options"), "nosniff")
                self.assertNotIn("access-control-allow-origin", headers)

                payload = json.loads(body.decode("utf-8"))
                self.assertIsInstance(payload, list)
                self.assertEqual(len(payload), 5)
                expected_keys = {
                    "id",
                    "source",
                    "title",
                    "author",
                    "description",
                    "tags",
                    "published_at",
                    "like_count",
                }
                for item in payload:
                    self.assertEqual(set(item.keys()), expected_keys)
                raw_text = body.decode("utf-8")
                self.assertNotIn("relative_path", raw_text)
                self.assertNotIn("nfo_path", raw_text)
                self.assertNotIn("media_source", raw_text)

                self.assertEqual(payload[0]["id"], "douyin:1001")
                self.assertEqual(payload[0]["like_count"], 42)
                self.assertIsNone(payload[1]["title"])
                self.assertIsNone(payload[1]["author"])
                self.assertEqual(payload[1]["tags"], [])
                self.assertIsNone(payload[1]["like_count"])

                head_status, head_headers, head_body = _request(port, "HEAD", "/api/feed")
                self.assertEqual(head_status, 200)
                self.assertEqual(int(head_headers["content-length"]), len(body))
                self.assertEqual(head_body, b"")

    def test_video_playback_backup_fallback_and_range_requests(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source, index, web = self._build_fixture(Path(tmp))
            with _running_server(source, index, web) as (port, _, _):
                dy_url = "/api/video/" + urllib.parse.quote("douyin:1001", safe="")
                status, headers, body = _request(port, "GET", dy_url)
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "video/mp4")
                self.assertEqual(headers.get("accept-ranges"), "bytes")
                self.assertEqual(headers.get("cross-origin-resource-policy"), "same-origin")
                self.assertEqual(headers.get("content-length"), "16")
                self.assertEqual(body, b"0123456789ABCDEF")

                status, headers, body = _request(
                    port, "GET", dy_url, headers={"Range": "bytes=2-5"}
                )
                self.assertEqual(status, 206)
                self.assertEqual(headers.get("content-range"), "bytes 2-5/16")
                self.assertEqual(headers.get("content-length"), "4")
                self.assertEqual(body, b"2345")

                status, headers, body = _request(
                    port, "GET", dy_url, headers={"Range": "bytes=12-"}
                )
                self.assertEqual(status, 206)
                self.assertEqual(headers.get("content-range"), "bytes 12-15/16")
                self.assertEqual(headers.get("content-length"), "4")
                self.assertEqual(body, b"CDEF")

                status, headers, body = _request(
                    port, "GET", dy_url, headers={"Range": "bytes=-5"}
                )
                self.assertEqual(status, 206)
                self.assertEqual(headers.get("content-range"), "bytes 11-15/16")
                self.assertEqual(headers.get("content-length"), "5")
                self.assertEqual(body, b"BCDEF")

                status, headers, body = _request(
                    port, "GET", dy_url, headers={"Range": "bytes=-999"}
                )
                self.assertEqual(status, 206)
                self.assertEqual(headers.get("content-range"), "bytes 0-15/16")
                self.assertEqual(headers.get("content-length"), "16")
                self.assertEqual(body, b"0123456789ABCDEF")

                head_status, head_headers, head_body = _request(
                    port, "HEAD", dy_url, headers={"Range": "bytes=0-3"}
                )
                self.assertEqual(head_status, 206)
                self.assertEqual(head_headers.get("content-range"), "bytes 0-3/16")
                self.assertEqual(head_headers.get("content-length"), "4")
                self.assertEqual(head_body, b"")

                for bad_range in (
                    "bytes=16-",
                    "bytes=999-1000",
                    "bytes=8-3",
                    "bytes=-0",
                    "bytes=-",
                    f"bytes={'9' * 5000}-",
                ):
                    status, headers, body = _request(
                        port, "GET", dy_url, headers={"Range": bad_range}
                    )
                    self.assertEqual(status, 416)
                    self.assertEqual(headers.get("content-range"), "bytes */16")
                    self.assertEqual(body, b"")

                mov_url = "/api/video/" + urllib.parse.quote("aigc:mov1", safe="")
                status, headers, body = _request(port, "GET", mov_url)
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "video/quicktime")
                self.assertEqual(body, b"QUICKTIME_MOV_DATA")

                empty_url = "/api/video/" + urllib.parse.quote("youtube:empty1", safe="")
                status, headers, body = _request(port, "GET", empty_url)
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-length"), "0")
                self.assertEqual(body, b"")

                status, headers, _ = _request(
                    port, "GET", empty_url, headers={"Range": "bytes=0-0"}
                )
                self.assertEqual(status, 416)
                self.assertEqual(headers.get("content-range"), "bytes */0")

    def test_video_path_validation_and_symlink_blocking(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "media_source"
            (source / "douyin").mkdir(parents=True)
            (source / "bilibili").mkdir(parents=True)
            (source / "youtube").mkdir(parents=True)
            (source / "AIGC").mkdir(parents=True)
            (source / "other").mkdir(parents=True)

            outside_file = tmp_path / "outside.mp4"
            outside_file.write_bytes(b"OUTSIDE_SECRET")
            (source / "other" / "wrong_dir.mp4").write_bytes(b"WRONG_DIR")
            (source / "youtube" / "wrong_ext.mkv").write_bytes(b"WRONG_EXT")
            (source / "youtube" / "dir_as_file.mp4").mkdir()
            (source / "youtube" / "backup.mp4").write_bytes(b"GOOD_BACKUP")

            sym_file = source / "youtube" / "sym.mp4"
            os.symlink(outside_file, sym_file)

            sym_dir_target = tmp_path / "outside_dir"
            sym_dir_target.mkdir()
            (sym_dir_target / "secret.mp4").write_bytes(b"SYM_DIR_SECRET")
            os.symlink(sym_dir_target, source / "bilibili" / "linked_dir")

            if hasattr(os, "mkfifo"):
                os.mkfifo(source / "AIGC" / "pipe.mp4")

            web = tmp_path / "web_dist"
            web.mkdir()
            (web / "index.html").write_text("<html/>", encoding="utf-8")

            index = tmp_path / "index.jsonl"
            _write_jsonl(
                index,
                [
                    {
                        "id": "youtube:escape",
                        "source": "youtube",
                        "relative_paths": ["../outside.mp4"],
                    },
                    {
                        "id": "youtube:nested_escape",
                        "source": "youtube",
                        "relative_paths": ["youtube/../../outside.mp4"],
                    },
                    {
                        "id": "youtube:backslash",
                        "source": "youtube",
                        "relative_paths": ["youtube\\backup.mp4"],
                    },
                    {
                        "id": "youtube:wrong_top",
                        "source": "youtube",
                        "relative_paths": ["other/wrong_dir.mp4"],
                    },
                    {
                        "id": "youtube:cross_source",
                        "source": "douyin",
                        "relative_paths": ["youtube/backup.mp4"],
                    },
                    {
                        "id": "youtube:wrong_ext",
                        "source": "youtube",
                        "relative_paths": ["youtube/wrong_ext.mkv"],
                    },
                    {
                        "id": "youtube:symlink_file",
                        "source": "youtube",
                        "relative_paths": ["youtube/sym.mp4"],
                    },
                    {
                        "id": "bilibili:symlink_dir",
                        "source": "bilibili",
                        "relative_paths": ["bilibili/linked_dir/secret.mp4"],
                    },
                    {
                        "id": "youtube:dir_not_file",
                        "source": "youtube",
                        "relative_paths": ["youtube/dir_as_file.mp4"],
                    },
                    {
                        "id": "aigc:fifo_file",
                        "source": "aigc",
                        "relative_paths": ["AIGC/pipe.mp4"],
                    },
                    {
                        "id": "youtube:fallback_after_invalid",
                        "source": "youtube",
                        "relative_paths": [
                            "../outside.mp4",
                            "youtube/sym.mp4",
                            "youtube/backup.mp4",
                        ],
                    },
                ],
            )

            with _running_server(source, index, web) as (port, _, _):
                for blocked_id in (
                    "youtube:escape",
                    "youtube:nested_escape",
                    "youtube:backslash",
                    "youtube:wrong_top",
                    "youtube:cross_source",
                    "youtube:wrong_ext",
                    "youtube:symlink_file",
                    "bilibili:symlink_dir",
                    "youtube:dir_not_file",
                    "aigc:fifo_file",
                    "youtube:nonexistent",
                ):
                    url = "/api/video/" + urllib.parse.quote(blocked_id, safe="")
                    status, _, body = _request(port, "GET", url)
                    self.assertEqual(status, 404, msg=blocked_id)
                    self.assertNotIn(b"OUTSIDE_SECRET", body)
                    self.assertNotIn(b"media_source", body)

                good_url = "/api/video/" + urllib.parse.quote(
                    "youtube:fallback_after_invalid", safe=""
                )
                status, _, body = _request(port, "GET", good_url)
                self.assertEqual(status, 200)
                self.assertEqual(body, b"GOOD_BACKUP")

    def test_host_validation_methods_and_static_security(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source, index, web = self._build_fixture(tmp_path)
            outside_asset = tmp_path / "outside.js"
            outside_asset.write_text("alert(1);", encoding="utf-8")
            os.symlink(outside_asset, web / "assets" / "linked.js")

            with _running_server(source, index, web) as (port, stdout_buf, stderr_buf):
                status, headers, body = _request(port, "GET", "/")
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "text/html; charset=utf-8")
                self.assertIn(b"VideoHub", body)

                status, headers, body = _request(port, "GET", "/index.html")
                self.assertEqual(status, 200)
                self.assertIn(b"VideoHub", body)

                status, headers, body = _request(port, "GET", "/assets/app.js")
                self.assertEqual(status, 200)
                self.assertEqual(
                    headers.get("content-type"),
                    "application/javascript; charset=utf-8",
                )
                self.assertEqual(body, b"console.log('ok');")

                status, headers, _ = _request(port, "GET", "/assets/style.css")
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "text/css; charset=utf-8")

                status, headers, _ = _request(port, "GET", "/assets/nested/icon.svg")
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-type"), "image/svg+xml")

                for forbidden_static in (
                    "/assets/",
                    "/assets",
                    "/assets/nested/",
                    "/assets/linked.js",
                    "/assets/../secret.txt",
                    "/assets/%2e%2e/secret.txt",
                    "/secret.txt",
                    "/../index.jsonl",
                    "/media_source/youtube/yt.mp4",
                ):
                    status, _, _ = _request(port, "GET", forbidden_static)
                    self.assertEqual(status, 404, msg=forbidden_static)

                status, headers, _ = _request(
                    port, "GET", "/api/feed", host=f"localhost:{port}"
                )
                self.assertEqual(status, 200)

                for bad_host in (
                    f"evil.com:{port}",
                    f"127.0.0.1.nip.io:{port}",
                    f"localhost.evil.com:{port}",
                    "127.0.0.1:9999",
                    f"127.0.0.1:{'8' * 5000}",
                    f"user@127.0.0.1:{port}",
                    "",
                ):
                    status, headers, _ = _request(
                        port, "GET", "/api/feed", host=bad_host
                    )
                    self.assertEqual(status, 403, msg=bad_host)
                    self.assertNotIn("access-control-allow-origin", headers)

                for method in ("POST", "PUT", "DELETE", "OPTIONS"):
                    status, headers, _ = _request(port, method, "/api/feed")
                    self.assertEqual(status, 405, msg=method)
                    self.assertNotIn("access-control-allow-origin", headers)

                self.assertEqual(stderr_buf.getvalue(), "")
                self.assertEqual(stdout_buf.getvalue(), "")

    def test_chunked_streaming_and_client_disconnect_safety(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "source"
            (source / "youtube").mkdir(parents=True)
            large_data = b"ABCDEFGH" * 32768
            (source / "youtube" / "large.mp4").write_bytes(large_data)
            web = tmp_path / "web"
            web.mkdir()
            (web / "index.html").write_text("<html/>", encoding="utf-8")
            index = tmp_path / "index.jsonl"
            _write_jsonl(
                index,
                [
                    {
                        "id": "youtube:large1",
                        "source": "youtube",
                        "title": "SecretUserTitle",
                        "relative_paths": ["youtube/large.mp4"],
                    }
                ],
            )

            with _running_server(source, index, web) as (port, _, stderr_buf):
                sock = socket.create_connection(("127.0.0.1", port), timeout=5)
                try:
                    req = (
                        f"GET /api/video/youtube%3Alarge1 HTTP/1.1\r\n"
                        f"Host: 127.0.0.1:{port}\r\n"
                        f"Connection: close\r\n\r\n"
                    ).encode("ascii")
                    sock.sendall(req)
                    first_chunk = sock.recv(256)
                    self.assertIn(b"200 OK", first_chunk)
                finally:
                    sock.close()

                status, _, body = _request(port, "GET", "/api/video/youtube%3Alarge1")
                self.assertEqual(status, 200)
                self.assertEqual(len(body), len(large_data))
                self.assertEqual(body, large_data)
                self.assertEqual(stderr_buf.getvalue(), "")

    def test_cli_validation_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source, index, web = self._build_fixture(tmp_path)
            stderr_buf = io.StringIO()
            with redirect_stderr(stderr_buf):
                rc = main(
                    [
                        "--source",
                        str(source),
                        "--index",
                        str(index),
                        "--web",
                        str(web),
                        "--port",
                        "70000",
                    ]
                )
            self.assertEqual(rc, 2)

            sym_index = tmp_path / "sym_index.jsonl"
            os.symlink(index, sym_index)
            stderr_buf = io.StringIO()
            with redirect_stderr(stderr_buf):
                rc = main(
                    [
                        "--source",
                        str(source),
                        "--index",
                        str(sym_index),
                        "--web",
                        str(web),
                        "--port",
                        "8000",
                    ]
                )
            self.assertEqual(rc, 2)

            empty_web = tmp_path / "empty_web"
            empty_web.mkdir()
            with redirect_stderr(io.StringIO()):
                rc = main(
                    [
                        "--source",
                        str(source),
                        "--index",
                        str(index),
                        "--web",
                        str(empty_web),
                        "--port",
                        "8000",
                    ]
                )
            self.assertEqual(rc, 2)

            nested_web = source / "web_inside_source"
            nested_web.mkdir()
            (nested_web / "index.html").write_text("<html/>", encoding="utf-8")
            with redirect_stderr(io.StringIO()):
                rc = main(
                    [
                        "--source",
                        str(source),
                        "--index",
                        str(index),
                        "--web",
                        str(nested_web),
                        "--port",
                        "8000",
                    ]
                )
            self.assertEqual(rc, 2)

            repo_root = Path(__file__).resolve().parents[2]
            with redirect_stderr(io.StringIO()):
                rc = main(
                    [
                        "--source",
                        str(source),
                        "--index",
                        str(index),
                        "--web",
                        str(repo_root),
                        "--port",
                        "8000",
                    ]
                )
            self.assertEqual(rc, 2)
