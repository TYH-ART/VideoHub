from __future__ import annotations

import argparse
import base64
import os
import re
import stat
import subprocess
import sys
import uuid
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Sequence

DEFAULT_BATCH_SIZE = 1000

DOUYIN_ORIGINAL_PATH_REGEX = r"^/videohub/douyin/(liked|bookmarked)/[0-9]+\.mp4$"
DOUYIN_ORIGINAL_PATH_EXTRACT_REGEX = r"^/videohub/douyin/(liked|bookmarked)/([0-9]+)\.mp4$"

PSQL_COMMAND: tuple[str, ...] = (
    "docker",
    "compose",
    "-p",
    "videohub-native",
    "exec",
    "-T",
    "database",
    "sh",
    "-c",
    (
        'exec psql -X -q -v ON_ERROR_STOP=1 -A -t -F "|" '
        '-U "${POSTGRES_USER:?POSTGRES_USER is required}" '
        '-d "${POSTGRES_DB:?POSTGRES_DB is required}"'
    ),
)

_ASCII_DIGITS_RE = re.compile(r"^[0-9]+$")


@dataclass(frozen=True)
class DouyinSyncEntry:
    source_id: str
    description: str


@dataclass(frozen=True)
class IndexLoadStats:
    jsonl_lines: int
    douyin_records: int
    douyin_numeric_records: int
    non_douyin_skipped: int
    douyin_non_numeric_skipped: int
    douyin_duplicate_ids_skipped: int
    douyin_empty_content_skipped: int
    staged_records: int


@dataclass(frozen=True)
class DatabaseSyncStats:
    library_exists: int
    matched_assets: int
    skipped_existing: int
    eligible_assets: int
    inserted_count: int
    updated_count: int

    @property
    def applied_count(self) -> int:
        return self.inserted_count + self.updated_count


@dataclass(frozen=True)
class SyncReport:
    apply: bool
    index: IndexLoadStats
    db: DatabaseSyncStats

    def format_summary(self) -> str:
        mode = "apply" if self.apply else "preview"
        lines = [
            f"mode={mode}",
            (
                "[index] "
                f"lines={self.index.jsonl_lines} "
                f"douyin={self.index.douyin_records} "
                f"numeric={self.index.douyin_numeric_records} "
                f"non_douyin_skipped={self.index.non_douyin_skipped} "
                f"non_numeric_skipped={self.index.douyin_non_numeric_skipped} "
                f"duplicate_skipped={self.index.douyin_duplicate_ids_skipped} "
                f"empty_content_skipped={self.index.douyin_empty_content_skipped} "
                f"staged={self.index.staged_records}"
            ),
            (
                "[db] "
                f"matched={self.db.matched_assets} "
                f"skipped_existing={self.db.skipped_existing} "
                f"eligible={self.db.eligible_assets} "
                f"inserted={self.db.inserted_count} "
                f"updated={self.db.updated_count} "
                f"applied={self.db.applied_count}"
            ),
        ]
        return "\n".join(lines)


def parse_library_id(raw_value: str) -> str:
    if not isinstance(raw_value, str) or not raw_value.strip():
        raise ValueError("Invalid library UUID")
    return str(uuid.UUID(raw_value.strip()))


def validate_index_path(index_path: Path) -> Path:
    if index_path.is_symlink() or not index_path.is_file():
        raise ValueError("Index path must be an existing regular non-symlink file")
    resolved = index_path.resolve(strict=True)
    if resolved.is_symlink() or not resolved.is_file():
        raise ValueError("Index path must be an existing regular non-symlink file")
    return resolved


def is_ascii_digits(value: Any) -> bool:
    return isinstance(value, str) and bool(_ASCII_DIGITS_RE.fullmatch(value))


def _clean_multiline_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    normalized = value.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    return normalized.strip()


def _clean_author(value: Any) -> str:
    cleaned = _clean_multiline_text(value)
    if not cleaned:
        return ""
    return " ".join(part for part in cleaned.splitlines() if part.strip()).strip()


def format_douyin_description(
    author: Any,
    description: Any,
    title: Any,
) -> str | None:
    clean_author = _clean_author(author)
    body = _clean_multiline_text(description)
    if not body:
        body = _clean_multiline_text(title)
    if clean_author and body:
        return f"@{clean_author}\n{body}"
    if clean_author:
        return f"@{clean_author}"
    if body:
        return body
    return None


def _open_regular_file_utf8(resolved_path: Path) -> str:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(resolved_path, flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise ValueError("Index path must be a regular file")
        with os.fdopen(fd, "r", encoding="utf-8", errors="strict", newline="\n") as handle:
            fd = -1
            return handle.read()
    finally:
        if fd >= 0:
            os.close(fd)


def load_douyin_index(index_path: Path) -> tuple[list[DouyinSyncEntry], IndexLoadStats]:
    resolved_path = validate_index_path(index_path)
    content = _open_regular_file_utf8(resolved_path)

    jsonl_lines = 0
    douyin_records = 0
    douyin_numeric_records = 0
    non_douyin_skipped = 0
    douyin_non_numeric_skipped = 0
    douyin_duplicate_ids_skipped = 0
    douyin_empty_content_skipped = 0

    entries: list[DouyinSyncEntry] = []
    seen_source_ids: set[str] = set()

    for line_number, raw_line in enumerate(content.split("\n"), start=1):
        stripped = raw_line.strip()
        if not stripped:
            continue
        jsonl_lines += 1

        try:
            payload = json.loads(stripped)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSONL syntax at line {line_number}") from exc
        if not isinstance(payload, dict):
            raise ValueError(f"Invalid JSONL object at line {line_number}")

        if payload.get("source") != "douyin":
            non_douyin_skipped += 1
            continue

        douyin_records += 1
        source_id = payload.get("source_id")
        if not is_ascii_digits(source_id):
            douyin_non_numeric_skipped += 1
            continue

        assert isinstance(source_id, str)
        douyin_numeric_records += 1

        if source_id in seen_source_ids:
            douyin_duplicate_ids_skipped += 1
            continue
        seen_source_ids.add(source_id)

        formatted = format_douyin_description(
            author=payload.get("author"),
            description=payload.get("description"),
            title=payload.get("title"),
        )
        if formatted is None:
            douyin_empty_content_skipped += 1
            continue

        entries.append(DouyinSyncEntry(source_id=source_id, description=formatted))

    stats = IndexLoadStats(
        jsonl_lines=jsonl_lines,
        douyin_records=douyin_records,
        douyin_numeric_records=douyin_numeric_records,
        non_douyin_skipped=non_douyin_skipped,
        douyin_non_numeric_skipped=douyin_non_numeric_skipped,
        douyin_duplicate_ids_skipped=douyin_duplicate_ids_skipped,
        douyin_empty_content_skipped=douyin_empty_content_skipped,
        staged_records=len(entries),
    )
    return entries, stats


def build_psql_command() -> tuple[str, ...]:
    return PSQL_COMMAND


def build_psql_script(
    library_id: str,
    entries: Sequence[DouyinSyncEntry],
    apply: bool,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> str:
    if batch_size <= 0:
        raise ValueError("batch_size must be positive")
    canonical_library_id = parse_library_id(library_id)

    seen_ids: set[str] = set()
    lines: list[str] = [
        "SET client_min_messages TO WARNING;",
        "BEGIN;",
        "CREATE TEMP TABLE _videohub_douyin_meta (",
        "  library_id uuid NOT NULL",
        ") ON COMMIT DROP;",
        "COPY _videohub_douyin_meta (library_id) FROM STDIN WITH (FORMAT csv);",
        canonical_library_id,
        "\\.",
        "CREATE TEMP TABLE _videohub_douyin_stage (",
        "  source_id text PRIMARY KEY,",
        "  description_b64 text NOT NULL",
        ") ON COMMIT DROP;",
    ]

    for start in range(0, len(entries), batch_size):
        batch = entries[start : start + batch_size]
        lines.append(
            "COPY _videohub_douyin_stage (source_id, description_b64) FROM STDIN WITH (FORMAT csv);"
        )
        for entry in batch:
            if not is_ascii_digits(entry.source_id):
                raise ValueError("source_id must contain ASCII digits only")
            if entry.source_id in seen_ids:
                raise ValueError("Duplicate source_id in batch")
            seen_ids.add(entry.source_id)
            encoded = base64.b64encode(entry.description.encode("utf-8")).decode("ascii")
            lines.append(f"{entry.source_id},{encoded}")
        lines.append("\\.")

    lines.extend(
        [
            "CREATE TEMP TABLE _videohub_douyin_matched ON COMMIT DROP AS",
            "SELECT",
            '  a."id" AS asset_id,',
            '  convert_from(decode(s."description_b64", \'base64\'), \'UTF8\') AS new_description,',
            '  (coalesce(btrim(e."description"), \'\') <> \'\') AS has_non_empty_description',
            'FROM "asset" a',
            "INNER JOIN _videohub_douyin_meta m",
            '  ON a."libraryId" = m."library_id"',
            "INNER JOIN _videohub_douyin_stage s",
            (
                '  ON s."source_id" = (regexp_match(a."originalPath", '
                f"'{DOUYIN_ORIGINAL_PATH_EXTRACT_REGEX}'))[2]"
            ),
            'LEFT JOIN "asset_exif" e',
            '  ON e."assetId" = a."id"',
            'WHERE a."isExternal" IS TRUE',
            '  AND a."deletedAt" IS NULL',
            '  AND a."status" <> \'deleted\'',
            f'  AND a."originalPath" ~ \'{DOUYIN_ORIGINAL_PATH_REGEX}\';',
        ]
    )

    if apply:
        lines.extend(
            [
                "WITH active_library AS (",
                "  SELECT 1",
                '  FROM "library" l',
                "  INNER JOIN _videohub_douyin_meta m",
                '    ON l."id" = m."library_id"',
                '  WHERE l."deletedAt" IS NULL',
                "  LIMIT 1",
                "),",
                "target_rows AS (",
                "  SELECT asset_id, new_description",
                "  FROM _videohub_douyin_matched",
                "  WHERE NOT has_non_empty_description",
                "    AND EXISTS (SELECT 1 FROM active_library)",
                "),",
                "upserted AS (",
                '  INSERT INTO "asset_exif" ("assetId", "description", "lockedProperties")',
                "  SELECT",
                "    t.asset_id,",
                "    t.new_description,",
                "    ARRAY['description']::character varying[]",
                "  FROM target_rows t",
                '  ON CONFLICT ("assetId") DO UPDATE',
                "  SET",
                '    "description" = EXCLUDED."description",',
                '    "lockedProperties" = nullif(',
                "      array(",
                "        select elem",
                "        from unnest(",
                '          coalesce("asset_exif"."lockedProperties", ARRAY[]::character varying[])',
                "          || ARRAY['description']::character varying[]",
                "        ) with ordinality as u(elem, ord)",
                "        where elem is not null",
                "        group by elem",
                "        order by min(ord)",
                "      ),",
                "      '{}'::character varying[]",
                "    )",
                '  WHERE coalesce(btrim("asset_exif"."description"), \'\') = \'\'',
                "  RETURNING (xmax = 0) AS inserted",
                ")",
                "SELECT",
                "  (SELECT count(*)::int FROM active_library),",
                "  (SELECT count(*)::int FROM _videohub_douyin_matched),",
                "  (SELECT count(*)::int FROM _videohub_douyin_matched WHERE has_non_empty_description),",
                "  (SELECT count(*)::int FROM target_rows),",
                "  coalesce((SELECT count(*)::int FROM upserted WHERE inserted), 0),",
                "  coalesce((SELECT count(*)::int FROM upserted WHERE NOT inserted), 0);",
                "COMMIT;",
            ]
        )
    else:
        lines.extend(
            [
                "SELECT",
                "  (",
                "    SELECT count(*)::int",
                '    FROM "library" l',
                "    INNER JOIN _videohub_douyin_meta m",
                '      ON l."id" = m."library_id"',
                '    WHERE l."deletedAt" IS NULL',
                "    LIMIT 1",
                "  ),",
                "  (SELECT count(*)::int FROM _videohub_douyin_matched),",
                "  (SELECT count(*)::int FROM _videohub_douyin_matched WHERE has_non_empty_description),",
                "  (SELECT count(*)::int FROM _videohub_douyin_matched WHERE NOT has_non_empty_description),",
                "  0,",
                "  0;",
                "ROLLBACK;",
            ]
        )

    return "\n".join(lines) + "\n"


def parse_psql_summary(stdout: str) -> DatabaseSyncStats:
    non_empty_lines = [line.strip() for line in stdout.split("\n") if line.strip()]
    if len(non_empty_lines) != 1:
        raise ValueError("Unexpected database summary output")
    parts = non_empty_lines[0].split("|")
    if len(parts) != 6:
        raise ValueError("Unexpected database summary column count")
    try:
        values = [int(part) for part in parts]
    except ValueError as exc:
        raise ValueError("Invalid integer in database summary") from exc
    if any(value < 0 for value in values):
        raise ValueError("Negative count in database summary")
    return DatabaseSyncStats(
        library_exists=values[0],
        matched_assets=values[1],
        skipped_existing=values[2],
        eligible_assets=values[3],
        inserted_count=values[4],
        updated_count=values[5],
    )


def run_psql_sync(
    sql_script: str,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> DatabaseSyncStats:
    completed = runner(
        list(build_psql_command()),
        input=sql_script,
        text=True,
        capture_output=True,
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(f"Database command failed with exit code {completed.returncode}")
    return parse_psql_summary(completed.stdout)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sync_douyin",
        description="Idempotently sync Douyin descriptions from Phase-1 JSONL into Immich asset_exif.",
    )
    parser.add_argument(
        "--index",
        required=True,
        type=Path,
        help="Phase-1 JSONL index file.",
    )
    parser.add_argument(
        "--library-id",
        required=True,
        help="Target Immich external library UUID.",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Persist updates to asset_exif (default is preview counts only).",
    )
    return parser


def main(
    argv: Sequence[str] | None = None,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        library_id = parse_library_id(args.library_id)
    except ValueError:
        print("Error: --library-id must be a valid UUID.", file=sys.stderr)
        return 2

    try:
        entries, index_stats = load_douyin_index(args.index)
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        if isinstance(exc, ValueError):
            print(f"Error: {exc}", file=sys.stderr)
        else:
            print("Error: failed to read --index file.", file=sys.stderr)
        return 2

    sql_script = build_psql_script(
        library_id=library_id,
        entries=entries,
        apply=bool(args.apply),
    )

    try:
        db_stats = run_psql_sync(sql_script, runner=runner)
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    if db_stats.library_exists != 1:
        print("Error: target library not found or deleted.", file=sys.stderr)
        return 1

    report = SyncReport(
        apply=bool(args.apply),
        index=index_stats,
        db=db_stats,
    )
    print(report.format_summary())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
