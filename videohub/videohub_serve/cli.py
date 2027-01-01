from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Sequence

from .index import load_index
from .server import (
    ServerContext,
    VideoHubThreadingHTTPServer,
    build_feed_json_bytes,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="videohub_serve",
        description="Local read-only HTTP playback server for VideoHub.",
    )
    parser.add_argument(
        "--source",
        required=True,
        type=Path,
        help="Read-only media root directory.",
    )
    parser.add_argument(
        "--index",
        required=True,
        type=Path,
        help="Read-only Phase-1 JSONL index file.",
    )
    parser.add_argument(
        "--web",
        required=True,
        type=Path,
        help="Static frontend build directory containing index.html and assets.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Localhost TCP port to bind on 127.0.0.1.",
    )
    return parser


def _find_repo_root(start: Path | None = None) -> Path:
    current = (start or Path(__file__)).resolve()
    if current.is_file():
        current = current.parent
    for candidate in (current, *current.parents):
        if (candidate / ".git").exists() or (candidate / "AGENTS.md").is_file():
            return candidate
    return Path(__file__).resolve().parents[2]


def _validate_cli_paths(
    source_path: Path,
    index_path: Path,
    web_path: Path,
) -> str | None:
    if source_path.is_symlink() or not source_path.is_dir():
        return "Error: --source must be an existing non-symlink directory."
    if index_path.is_symlink() or not index_path.is_file():
        return "Error: --index must be an existing non-symlink file."
    if web_path.is_symlink() or not web_path.is_dir():
        return "Error: --web must be an existing non-symlink directory."

    index_html = web_path / "index.html"
    if index_html.is_symlink() or not index_html.is_file():
        return "Error: --web must contain a regular non-symlink index.html file."

    try:
        resolved_source = source_path.resolve(strict=True)
        resolved_web = web_path.resolve(strict=True)
    except OSError:
        return "Error: failed to resolve input paths."

    if resolved_web.is_relative_to(resolved_source):
        return "Error: --web must not be the source directory or inside it."

    repo_root = _find_repo_root().resolve()
    if resolved_web == repo_root:
        return "Error: --web must not be the repository root."

    return None


def create_server(
    source_path: Path,
    index_path: Path,
    web_path: Path,
    port: int,
) -> tuple[VideoHubThreadingHTTPServer, int]:
    feed_items, records_by_id = load_index(index_path.resolve(strict=True))
    context = ServerContext(
        source_root=source_path.resolve(strict=True),
        web_root=web_path.resolve(strict=True),
        feed_json_bytes=build_feed_json_bytes(feed_items),
        records_by_id=records_by_id,
    )
    server = VideoHubThreadingHTTPServer(port=port, context=context)
    return server, len(feed_items)


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.port < 0 or args.port > 65535:
        print("Error: --port must be between 0 and 65535.", file=sys.stderr)
        return 2

    path_error = _validate_cli_paths(args.source, args.index, args.web)
    if path_error is not None:
        print(path_error, file=sys.stderr)
        return 2

    try:
        server, item_count = create_server(
            source_path=args.source,
            index_path=args.index,
            web_path=args.web,
            port=args.port,
        )
    except ValueError as exc:
        print(f"Error initializing server: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        reason = exc.strerror or type(exc).__name__
        print(f"Error initializing server: {reason}", file=sys.stderr)
        return 2

    print(
        f"VideoHub server listening on http://127.0.0.1:{server.server_port} "
        f"(items={item_count})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

    return 0
