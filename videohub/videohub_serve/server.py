from __future__ import annotations

import json
import urllib.parse
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, BinaryIO, Sequence

from .http_range import parse_single_range
from .media import resolve_playable_video
from .models import FeedItem, IndexedVideo
from .static import resolve_static_web_file

STREAM_CHUNK_SIZE = 65536
ALLOWED_HOSTNAMES: frozenset[str] = frozenset({"127.0.0.1", "localhost"})
FORBIDDEN_HOST_CHARS: tuple[str, ...] = ("@", "/", "\\", "?", "#", "[", "]")


@dataclass(frozen=True)
class ServerContext:
    source_root: Path
    web_root: Path
    feed_json_bytes: bytes
    records_by_id: dict[str, IndexedVideo]


def build_feed_json_bytes(feed_items: Sequence[FeedItem]) -> bytes:
    payload = [item.to_public_dict() for item in feed_items]
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def is_allowed_host_header(
    host_values: Sequence[str],
    server_port: int,
) -> bool:
    if len(host_values) != 1:
        return False
    raw = host_values[0]
    if not raw or any(ch.isspace() for ch in raw):
        return False
    if any(ch in raw for ch in FORBIDDEN_HOST_CHARS):
        return False
    if raw.count(":") > 1:
        return False

    if ":" in raw:
        hostname, port_str = raw.split(":", 1)
        if (
            not port_str
            or len(port_str) > 5
            or not (port_str.isascii() and port_str.isdigit())
        ):
            return False
        if int(port_str) != server_port:
            return False
    else:
        hostname = raw

    return hostname.lower() in ALLOWED_HOSTNAMES


class VideoHubThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        port: int,
        context: ServerContext,
    ) -> None:
        self.context = context
        super().__init__(("127.0.0.1", port), VideoHubRequestHandler)

    def handle_error(self, request: Any, client_address: Any) -> None:
        return


class VideoHubRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: VideoHubThreadingHTTPServer

    def log_message(self, format: str, *args: Any) -> None:
        return

    def version_string(self) -> str:
        return "VideoHub"

    def _send_security_headers(
        self,
        cache_control: str = "no-store",
    ) -> None:
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")

    def send_error(
        self,
        code: int,
        message: str | None = None,
        explain: str | None = None,
    ) -> None:
        try:
            status = HTTPStatus(code)
            phrase = status.phrase
        except ValueError:
            phrase = "Error"
        body = f"{code} {phrase}\n".encode("ascii")
        try:
            self.send_response_only(code, phrase)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._send_security_headers()
            self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
                self.wfile.flush()
        except OSError:
            pass
        self.close_connection = True

    def do_GET(self) -> None:
        self._dispatch_read(send_body=True)

    def do_HEAD(self) -> None:
        self._dispatch_read(send_body=False)

    def do_POST(self) -> None:
        self._reject_method()

    def do_PUT(self) -> None:
        self._reject_method()

    def do_DELETE(self) -> None:
        self._reject_method()

    def do_PATCH(self) -> None:
        self._reject_method()

    def do_OPTIONS(self) -> None:
        self._reject_method()

    def do_TRACE(self) -> None:
        self._reject_method()

    def _validate_host_or_reject(self) -> bool:
        host_headers = self.headers.get_all("Host") or []
        if is_allowed_host_header(host_headers, self.server.server_port):
            return True
        self._send_simple_response(
            HTTPStatus.FORBIDDEN,
            b"Forbidden\n",
            close_connection=True,
        )
        return False

    def _reject_method(self) -> None:
        if not self._validate_host_or_reject():
            return
        self._send_simple_response(
            HTTPStatus.METHOD_NOT_ALLOWED,
            b"",
            extra_headers={"Allow": "GET, HEAD"},
        )

    def _dispatch_read(self, send_body: bool) -> None:
        if not self._validate_host_or_reject():
            return

        parsed = urllib.parse.urlsplit(self.path)
        if parsed.scheme or parsed.netloc or not parsed.path.startswith("/"):
            self._send_simple_response(HTTPStatus.NOT_FOUND, b"Not Found\n")
            return

        path = parsed.path
        if path == "/api/feed":
            self._serve_feed(send_body=send_body)
            return

        if path.startswith("/api/video/"):
            raw_id = path[len("/api/video/") :]
            self._serve_video(raw_id=raw_id, send_body=send_body)
            return

        self._serve_static(raw_path=path, send_body=send_body)

    def _serve_feed(self, send_body: bool) -> None:
        body = self.server.context.feed_json_bytes
        try:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._send_security_headers()
            self.end_headers()
            if send_body and body:
                self.wfile.write(body)
                self.wfile.flush()
        except OSError:
            self.close_connection = True

    def _serve_video(self, raw_id: str, send_body: bool) -> None:
        if not raw_id:
            self._send_simple_response(HTTPStatus.NOT_FOUND, b"Not Found\n")
            return

        video_id = urllib.parse.unquote(raw_id)
        indexed = self.server.context.records_by_id.get(video_id)
        if indexed is None:
            self._send_simple_response(HTTPStatus.NOT_FOUND, b"Not Found\n")
            return

        resolved = resolve_playable_video(
            self.server.context.source_root,
            indexed,
        )
        if resolved is None:
            self._send_simple_response(HTTPStatus.NOT_FOUND, b"Not Found\n")
            return

        handle, file_size, mime_type = resolved
        with handle:
            range_headers = self.headers.get_all("Range") or []
            outcome = parse_single_range(range_headers, file_size)

            if outcome.kind == "unsatisfiable":
                self._send_simple_response(
                    HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
                    b"",
                    extra_headers={
                        "Accept-Ranges": "bytes",
                        "Content-Range": f"bytes */{file_size}",
                    },
                )
                return

            if outcome.kind == "partial" and outcome.byte_range is not None:
                byte_range = outcome.byte_range
                try:
                    self.send_response(HTTPStatus.PARTIAL_CONTENT)
                    self.send_header("Content-Type", mime_type)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header(
                        "Content-Range",
                        f"bytes {byte_range.start}-{byte_range.end}/{file_size}",
                    )
                    self.send_header("Content-Length", str(byte_range.length))
                    self._send_security_headers()
                    self.end_headers()
                    if send_body:
                        self._stream_range(
                            handle=handle,
                            start=byte_range.start,
                            length=byte_range.length,
                        )
                except OSError:
                    self.close_connection = True
                return

            try:
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", mime_type)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(file_size))
                self._send_security_headers()
                self.end_headers()
                if send_body:
                    self._stream_range(
                        handle=handle,
                        start=0,
                        length=file_size,
                    )
            except OSError:
                self.close_connection = True

    def _serve_static(self, raw_path: str, send_body: bool) -> None:
        resolved = resolve_static_web_file(
            self.server.context.web_root,
            raw_path,
        )
        if resolved is None:
            self._send_simple_response(HTTPStatus.NOT_FOUND, b"Not Found\n")
            return

        handle, file_size, mime_type = resolved
        with handle:
            try:
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", mime_type)
                self.send_header("Content-Length", str(file_size))
                self._send_security_headers(cache_control="no-cache")
                self.end_headers()
                if send_body:
                    self._stream_range(
                        handle=handle,
                        start=0,
                        length=file_size,
                    )
            except OSError:
                self.close_connection = True

    def _stream_range(
        self,
        handle: BinaryIO,
        start: int,
        length: int,
    ) -> None:
        if length <= 0:
            return
        if start > 0:
            handle.seek(start)
        remaining = length
        while remaining > 0:
            chunk = handle.read(min(STREAM_CHUNK_SIZE, remaining))
            if not chunk:
                self.close_connection = True
                return
            self.wfile.write(chunk)
            remaining -= len(chunk)
        self.wfile.flush()

    def _send_simple_response(
        self,
        status: HTTPStatus,
        body: bytes,
        extra_headers: dict[str, str] | None = None,
        close_connection: bool = False,
    ) -> None:
        send_body = self.command != "HEAD" and len(body) > 0
        try:
            self.send_response(status)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self._send_security_headers()
            if extra_headers:
                for key, value in extra_headers.items():
                    self.send_header(key, value)
            if close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            if send_body:
                self.wfile.write(body)
                self.wfile.flush()
        except OSError:
            self.close_connection = True
            return
        if close_connection:
            self.close_connection = True
