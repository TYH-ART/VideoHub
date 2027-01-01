from __future__ import annotations

import base64
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_VIDEOHUB_ROOT = Path(__file__).resolve().parents[1]
if str(_VIDEOHUB_ROOT) not in sys.path:
    sys.path.insert(0, str(_VIDEOHUB_ROOT))

from native import sync_douyin


@dataclass
class _SyntheticAsset:
    asset_id: str
    library_id: str
    is_external: bool
    deleted: bool
    status: str
    original_path: str


@dataclass
class _SyntheticExif:
    description: str
    locked_properties: list[str] | None


class _SyntheticPostgresHarness:
    def __init__(self, active_library_ids: set[str], assets: list[_SyntheticAsset]) -> None:
        self.active_library_ids = set(active_library_ids)
        self.assets = list(assets)
        self.exif_by_asset_id: dict[str, _SyntheticExif] = {}
        self.commands_seen: list[list[str]] = []
        self.scripts_seen: list[str] = []

    def __call__(
        self,
        cmd: list[str],
        *,
        input: str,
        text: bool,
        capture_output: bool,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        self.commands_seen.append(list(cmd))
        self.scripts_seen.append(input)

        lines = input.splitlines()
        meta_idx = lines.index("COPY _videohub_douyin_meta (library_id) FROM STDIN WITH (FORMAT csv);")
        library_id = lines[meta_idx + 1].strip()

        staged: dict[str, str] = {}
        i = 0
        while i < len(lines):
            if lines[i] == "COPY _videohub_douyin_stage (source_id, description_b64) FROM STDIN WITH (FORMAT csv);":
                i += 1
                while i < len(lines) and lines[i] != "\\.":
                    sid, b64 = lines[i].split(",", 1)
                    staged[sid] = base64.b64decode(b64.encode("ascii")).decode("utf-8")
                    i += 1
            i += 1

        is_apply = "INSERT INTO \"asset_exif\"" in input
        assert text is True
        assert capture_output is True
        assert check is False

        library_exists = 1 if library_id in self.active_library_ids else 0
        matched_assets = 0
        skipped_existing = 0
        eligible_assets = 0
        inserted_count = 0
        updated_count = 0

        path_re = re.compile(r"^/videohub/douyin/(liked|bookmarked)/([0-9]+)\.mp4$")
        for asset in self.assets:
            if asset.library_id != library_id:
                continue
            if not asset.is_external or asset.deleted or asset.status == "deleted":
                continue
            match = path_re.fullmatch(asset.original_path)
            if match is None:
                continue
            source_id = match.group(2)
            if source_id not in staged:
                continue

            matched_assets += 1
            existing = self.exif_by_asset_id.get(asset.asset_id)
            if existing is not None and existing.description.strip() != "":
                skipped_existing += 1
                continue

            if library_exists == 0 and is_apply:
                continue

            eligible_assets += 1
            if not is_apply:
                continue

            new_desc = staged[source_id]
            if existing is None:
                self.exif_by_asset_id[asset.asset_id] = _SyntheticExif(
                    description=new_desc,
                    locked_properties=["description"],
                )
                inserted_count += 1
            else:
                locked = list(existing.locked_properties or [])
                if "description" not in locked:
                    locked.append("description")
                existing.description = new_desc
                existing.locked_properties = locked
                updated_count += 1

        summary_line = "|".join(
            str(v)
            for v in (
                library_exists,
                matched_assets,
                skipped_existing,
                eligible_assets,
                inserted_count,
                updated_count,
            )
        )
        return subprocess.CompletedProcess(
            args=cmd,
            returncode=0,
            stdout=summary_line + "\n",
            stderr="",
        )


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text(
        "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n",
        encoding="utf-8",
    )


class NativeDouyinSyncTests(unittest.TestCase):
    def test_format_douyin_description_variants(self) -> None:
        self.assertEqual(
            sync_douyin.format_douyin_description(
                "AuthorOne",
                "\n  Line 1 #tag\nLine 2  \r\n",
                "Ignored Title",
            ),
            "@AuthorOne\nLine 1 #tag\nLine 2",
        )
        self.assertEqual(
            sync_douyin.format_douyin_description(
                None,
                "Caption only",
                "Fallback Title",
            ),
            "Caption only",
        )
        self.assertEqual(
            sync_douyin.format_douyin_description(
                "  ",
                "",
                "Fallback Title",
            ),
            "Fallback Title",
        )
        self.assertEqual(
            sync_douyin.format_douyin_description(
                "AuthorTwo",
                None,
                "Fallback Title",
            ),
            "@AuthorTwo\nFallback Title",
        )
        self.assertEqual(
            sync_douyin.format_douyin_description(
                "AuthorThree",
                "   ",
                None,
            ),
            "@AuthorThree",
        )
        self.assertIsNone(
            sync_douyin.format_douyin_description(None, "   ", "")
        )

    def test_load_index_filters_sources_numeric_ids_and_private_fields(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            index_path = Path(tmp) / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "douyin:7000000000000000001",
                        "source": "douyin",
                        "source_id": "7000000000000000001",
                        "author": "Alice",
                        "description": "Hello\nWorld",
                        "title": "Hello",
                        "author_id": "SECRET_AUTHOR_ID",
                        "author_unique_ids": ["SECRET_HANDLE"],
                        "author_sec_uid": "SECRET_SEC_UID",
                        "relative_path": "douyin/douyin/data/点赞/视频/7000000000000000001.mp4",
                    },
                    {
                        "id": "douyin:7000000000000000001",
                        "source": "douyin",
                        "source_id": "7000000000000000001",
                        "author": "DuplicateIgnored",
                        "description": "Duplicate",
                    },
                    {
                        "id": "douyin:non_numeric",
                        "source": "douyin",
                        "source_id": "abc123",
                        "author": "Bob",
                        "description": "Bad ID",
                    },
                    {
                        "id": "douyin:unicode_digit",
                        "source": "douyin",
                        "source_id": "123²",
                        "author": "Bob",
                        "description": "Superscript digit",
                    },
                    {
                        "id": "douyin:missing_sid",
                        "source": "douyin",
                        "source_id": None,
                        "author": "Bob",
                        "description": "No source id",
                    },
                    {
                        "id": "douyin:7000000000000000002",
                        "source": "douyin",
                        "source_id": "7000000000000000002",
                        "author": None,
                        "description": None,
                        "title": None,
                    },
                    {
                        "id": "bilibili:12345",
                        "source": "bilibili",
                        "source_id": "12345",
                        "author": "UP",
                        "description": "Bili",
                    },
                ],
            )

            entries, stats = sync_douyin.load_douyin_index(index_path)
            self.assertEqual(len(entries), 1)
            self.assertEqual(entries[0].source_id, "7000000000000000001")
            self.assertEqual(entries[0].description, "@Alice\nHello\nWorld")
            self.assertNotIn("SECRET_AUTHOR_ID", entries[0].description)
            self.assertNotIn("SECRET_HANDLE", entries[0].description)
            self.assertNotIn("SECRET_SEC_UID", entries[0].description)

            self.assertEqual(stats.jsonl_lines, 7)
            self.assertEqual(stats.douyin_records, 6)
            self.assertEqual(stats.douyin_numeric_records, 3)
            self.assertEqual(stats.non_douyin_skipped, 1)
            self.assertEqual(stats.douyin_non_numeric_skipped, 3)
            self.assertEqual(stats.douyin_duplicate_ids_skipped, 1)
            self.assertEqual(stats.douyin_empty_content_skipped, 1)
            self.assertEqual(stats.staged_records, 1)

    def test_load_index_splits_only_on_lf_with_unicode_line_separators(self) -> None:
        library_id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        assets = [
            _SyntheticAsset("a1", library_id, True, False, "active", "/videohub/douyin/liked/7000000000000000009.mp4"),
            _SyntheticAsset("a2", library_id, True, False, "active", "/videohub/douyin/bookmarked/7000000000000000010.mp4"),
        ]
        harness = _SyntheticPostgresHarness({library_id}, assets)

        with tempfile.TemporaryDirectory() as tmp:
            index_path = Path(tmp) / "unicode_sep.jsonl"
            line_1 = (
                '{"id":"douyin:7000000000000000009","source":"douyin","source_id":"7000000000000000009",'
                '"author":"AuthorLS","description":"Before\u2028After\u2029End\u0085Nel"}'
            )
            line_2 = (
                '{"id":"douyin:7000000000000000010","source":"douyin","source_id":"7000000000000000010",'
                '"author":null,"description":"CRLF line"}'
            )
            index_path.write_bytes((line_1 + "\n" + line_2 + "\r\n").encode("utf-8"))

            entries, stats = sync_douyin.load_douyin_index(index_path)
            self.assertEqual(stats.jsonl_lines, 2)
            self.assertEqual(stats.staged_records, 2)
            self.assertEqual(
                entries[0].description,
                "@AuthorLS\nBefore\u2028After\u2029End\u0085Nel",
            )
            self.assertEqual(entries[1].description, "CRLF line")

            stdout_apply = io.StringIO()
            stderr_apply = io.StringIO()
            with redirect_stdout(stdout_apply), redirect_stderr(stderr_apply):
                rc = sync_douyin.main(
                    ["--index", str(index_path), "--library-id", library_id, "--apply"],
                    runner=harness,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(stderr_apply.getvalue(), "")
            self.assertEqual(
                harness.exif_by_asset_id["a1"].description,
                "@AuthorLS\nBefore\u2028After\u2029End\u0085Nel",
            )
            self.assertEqual(harness.exif_by_asset_id["a2"].description, "CRLF line")

    def test_build_psql_script_batching_escaping_and_command(self) -> None:
        cmd = sync_douyin.build_psql_command()
        self.assertEqual(cmd[:7], ("docker", "compose", "-p", "videohub-native", "exec", "-T", "database"))
        self.assertIn("POSTGRES_USER", cmd[-1])
        self.assertIn("POSTGRES_DB", cmd[-1])

        library_id = "11111111-2222-4333-8444-555555555555"
        tricky_entries = [
            sync_douyin.DouyinSyncEntry(
                source_id="1001",
                description="@User\n'; DROP TABLE asset_exif; --\n\\.\n中文",
            ),
            sync_douyin.DouyinSyncEntry(
                source_id="1002",
                description="Line with \"quotes\" and \\backslash",
            ),
            sync_douyin.DouyinSyncEntry(
                source_id="1003",
                description="Third item",
            ),
        ]

        preview_sql = sync_douyin.build_psql_script(
            library_id=library_id,
            entries=tricky_entries,
            apply=False,
            batch_size=2,
        )
        self.assertIn("ROLLBACK;", preview_sql)
        self.assertNotIn("INSERT INTO \"asset_exif\"", preview_sql)
        self.assertNotIn("DROP TABLE asset_exif", preview_sql)
        self.assertEqual(
            preview_sql.count("COPY _videohub_douyin_stage (source_id, description_b64) FROM STDIN WITH (FORMAT csv);"),
            2,
        )
        self.assertIn("^/videohub/douyin/(liked|bookmarked)/[0-9]+\\.mp4$", preview_sql)

        apply_sql = sync_douyin.build_psql_script(
            library_id=library_id,
            entries=tricky_entries,
            apply=True,
            batch_size=2,
        )
        self.assertIn("COMMIT;", apply_sql)
        self.assertIn('INSERT INTO "asset_exif" ("assetId", "description", "lockedProperties")', apply_sql)
        self.assertIn('ON CONFLICT ("assetId") DO UPDATE', apply_sql)
        self.assertIn("ARRAY['description']::character varying[]", apply_sql)
        self.assertNotIn("DROP TABLE asset_exif", apply_sql)

    def test_preview_apply_idempotent_sync_and_count_only_logging(self) -> None:
        library_id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        other_library_id = "ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        assets = [
            _SyntheticAsset("a1", library_id, True, False, "active", "/videohub/douyin/liked/1001.mp4"),
            _SyntheticAsset("a2", library_id, True, False, "active", "/videohub/douyin/bookmarked/1002.mp4"),
            _SyntheticAsset("a3", library_id, True, False, "active", "/videohub/douyin/liked/1003.mp4"),
            _SyntheticAsset("a4", library_id, True, False, "active", "/videohub/douyin/other/1001.mp4"),
            _SyntheticAsset("a5", library_id, False, False, "active", "/videohub/douyin/liked/1001.mp4"),
            _SyntheticAsset("a6", library_id, True, True, "deleted", "/videohub/douyin/liked/1001.mp4"),
            _SyntheticAsset("a7", other_library_id, True, False, "active", "/videohub/douyin/liked/1001.mp4"),
            _SyntheticAsset("a8", library_id, True, False, "active", "/videohub/douyin/liked/abc.mp4"),
        ]
        harness = _SyntheticPostgresHarness({library_id, other_library_id}, assets)
        harness.exif_by_asset_id["a2"] = _SyntheticExif(
            description="",
            locked_properties=["dateTimeOriginal"],
        )
        harness.exif_by_asset_id["a3"] = _SyntheticExif(
            description="Existing Non-Empty Caption",
            locked_properties=["dateTimeOriginal"],
        )

        with tempfile.TemporaryDirectory() as tmp:
            index_path = Path(tmp) / "phase1.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "douyin:1001",
                        "source": "douyin",
                        "source_id": "1001",
                        "author": "SecretAuthorOne",
                        "description": "SecretCaptionOne",
                        "author_sec_uid": "PrivateSecUid1",
                    },
                    {
                        "id": "douyin:1002",
                        "source": "douyin",
                        "source_id": "1002",
                        "author": None,
                        "description": None,
                        "title": "SecretFallbackTitleTwo",
                    },
                    {
                        "id": "douyin:1003",
                        "source": "douyin",
                        "source_id": "1003",
                        "author": "SecretAuthorThree",
                        "description": "ShouldNotOverwrite",
                    },
                ],
            )

            stdout_preview = io.StringIO()
            stderr_preview = io.StringIO()
            with redirect_stdout(stdout_preview), redirect_stderr(stderr_preview):
                rc = sync_douyin.main(
                    ["--index", str(index_path), "--library-id", library_id.upper()],
                    runner=harness,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(stderr_preview.getvalue(), "")
            preview_out = stdout_preview.getvalue()
            self.assertIn("mode=preview", preview_out)
            self.assertIn("matched=3 skipped_existing=1 eligible=2 inserted=0 updated=0 applied=0", preview_out)
            self.assertNotIn("SecretAuthorOne", preview_out)
            self.assertNotIn("SecretCaptionOne", preview_out)
            self.assertNotIn("PrivateSecUid1", preview_out)
            self.assertNotIn("1001", preview_out)
            self.assertNotIn(library_id, preview_out)
            self.assertNotIn("a1", harness.exif_by_asset_id)
            self.assertEqual(harness.exif_by_asset_id["a2"].description, "")

            stdout_apply = io.StringIO()
            stderr_apply = io.StringIO()
            with redirect_stdout(stdout_apply), redirect_stderr(stderr_apply):
                rc = sync_douyin.main(
                    ["--index", str(index_path), "--library-id", library_id, "--apply"],
                    runner=harness,
                )
            self.assertEqual(rc, 0)
            self.assertEqual(stderr_apply.getvalue(), "")
            apply_out = stdout_apply.getvalue()
            self.assertIn("mode=apply", apply_out)
            self.assertIn("matched=3 skipped_existing=1 eligible=2 inserted=1 updated=1 applied=2", apply_out)
            self.assertNotIn("SecretAuthorOne", apply_out)
            self.assertNotIn("SecretFallbackTitleTwo", apply_out)

            self.assertEqual(harness.exif_by_asset_id["a1"].description, "@SecretAuthorOne\nSecretCaptionOne")
            self.assertEqual(harness.exif_by_asset_id["a1"].locked_properties, ["description"])
            self.assertEqual(harness.exif_by_asset_id["a2"].description, "SecretFallbackTitleTwo")
            self.assertEqual(harness.exif_by_asset_id["a2"].locked_properties, ["dateTimeOriginal", "description"])
            self.assertEqual(harness.exif_by_asset_id["a3"].description, "Existing Non-Empty Caption")
            self.assertEqual(harness.exif_by_asset_id["a3"].locked_properties, ["dateTimeOriginal"])
            for excluded_id in ("a4", "a5", "a6", "a7", "a8"):
                self.assertNotIn(excluded_id, harness.exif_by_asset_id)

            stdout_repeat = io.StringIO()
            with redirect_stdout(stdout_repeat), redirect_stderr(io.StringIO()):
                rc = sync_douyin.main(
                    ["--index", str(index_path), "--library-id", library_id, "--apply"],
                    runner=harness,
                )
            self.assertEqual(rc, 0)
            self.assertIn(
                "matched=3 skipped_existing=3 eligible=0 inserted=0 updated=0 applied=0",
                stdout_repeat.getvalue(),
            )

    def test_validation_and_error_paths_do_not_leak_sensitive_data(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            valid_index = tmp_path / "ok.jsonl"
            _write_jsonl(
                valid_index,
                [
                    {
                        "id": "douyin:999",
                        "source": "douyin",
                        "source_id": "999",
                        "author": "SensitiveAuthor",
                        "description": "SensitiveCaption",
                    }
                ],
            )
            symlink_index = tmp_path / "link.jsonl"
            os.symlink(valid_index, symlink_index)

            with redirect_stderr(io.StringIO()):
                self.assertEqual(
                    sync_douyin.main(["--index", str(valid_index), "--library-id", "not-a-uuid"]),
                    2,
                )
            with redirect_stderr(io.StringIO()):
                self.assertEqual(
                    sync_douyin.main(
                        [
                            "--index",
                            str(symlink_index),
                            "--library-id",
                            "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                        ]
                    ),
                    2,
                )

            missing_lib_harness = _SyntheticPostgresHarness(set(), [])
            stderr_buf = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(stderr_buf):
                rc = sync_douyin.main(
                    [
                        "--index",
                        str(valid_index),
                        "--library-id",
                        "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                        "--apply",
                    ],
                    runner=missing_lib_harness,
                )
            self.assertEqual(rc, 1)
            self.assertIn("target library not found", stderr_buf.getvalue())
            self.assertNotIn("SensitiveAuthor", stderr_buf.getvalue())

            def failing_runner(cmd: list[str], **_: Any) -> subprocess.CompletedProcess[str]:
                return subprocess.CompletedProcess(
                    args=cmd,
                    returncode=3,
                    stdout="",
                    stderr="SensitiveAuthor SensitiveCaption",
                )

            stderr_fail = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(stderr_fail):
                rc = sync_douyin.main(
                    [
                        "--index",
                        str(valid_index),
                        "--library-id",
                        "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                    ],
                    runner=failing_runner,
                )
            self.assertEqual(rc, 1)
            self.assertIn("exit code 3", stderr_fail.getvalue())
            self.assertNotIn("SensitiveAuthor", stderr_fail.getvalue())
            self.assertNotIn("SensitiveCaption", stderr_fail.getvalue())

            parser = sync_douyin.build_parser()
            with redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    parser.parse_args(["--index", str(valid_index), "--library-id", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "--db", "other"])


if __name__ == "__main__":
    unittest.main()
