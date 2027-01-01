from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

from .models import VideoRecord
from .scanner import scan_media_root


def find_repo_root(start: Path | None = None) -> Path:
    current = (start or Path(__file__)).resolve()
    if current.is_file():
        current = current.parent
    for candidate in (current, *current.parents):
        if (candidate / ".git").exists() or (candidate / "AGENTS.md").is_file():
            return candidate
    return Path(__file__).resolve().parents[2]


def validate_output_path(
    output_path: Path,
    source_path: Path,
    repo_root: Path | None = None,
) -> Path:
    if output_path.is_symlink():
        raise ValueError("Output path must not be a symlink")
    if output_path.exists():
        raise ValueError("Output path already exists; refuse to overwrite")

    resolved_output = output_path.resolve()
    resolved_source = source_path.resolve()
    resolved_repo = (repo_root or find_repo_root()).resolve()

    if resolved_output.exists():
        raise ValueError("Resolved output path already exists; refuse to overwrite")
    if resolved_output.is_relative_to(resolved_source):
        raise ValueError("Output path must be outside the source directory")
    if resolved_output.is_relative_to(resolved_repo):
        raise ValueError("Output path must be outside the repository")

    return output_path


def write_jsonl(output_path: Path, records: Sequence[VideoRecord]) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("x", encoding="utf-8") as handle:
        for record in records:
            line = json.dumps(record.to_dict(), ensure_ascii=False)
            handle.write(line)
            handle.write("\n")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="videohub_scan",
        description="Offline Phase-1 media metadata scanner outputting unified JSONL.",
    )
    parser.add_argument(
        "--source",
        required=True,
        type=Path,
        help="Read-only media root directory.",
    )
    parser.add_argument(
        "--output",
        required=True,
        type=Path,
        help="New JSONL file path strictly outside source and repository.",
    )
    parser.add_argument(
        "--quiet",
        action="store_true",
        help="Suppress summary statistics output.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    source_path: Path = args.source
    output_path: Path = args.output

    if not source_path.exists() or not source_path.is_dir():
        print(
            "Error: --source must be an existing directory.",
            file=sys.stderr,
        )
        return 2

    try:
        validated_output = validate_output_path(output_path, source_path)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    records, report = scan_media_root(source_path)

    try:
        validated_output = validate_output_path(validated_output, source_path)
        write_jsonl(validated_output, records)
    except (OSError, ValueError) as exc:
        print(f"Error writing output JSONL: {exc}", file=sys.stderr)
        return 1

    if not args.quiet:
        print(report.format_summary())

    return 0
