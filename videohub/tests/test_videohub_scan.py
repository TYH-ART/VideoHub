from __future__ import annotations

import base64
import gzip
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from typing import Any

from videohub_scan.cli import find_repo_root, main, validate_output_path
from videohub_scan.scanner import scan_media_root


def encode_douyin_js(var_name: str, payload: dict[str, Any]) -> str:
    raw_json = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    compressed = gzip.compress(raw_json)
    b64 = base64.b64encode(compressed).decode("ascii")
    return f'window.{var_name}_base64="{b64}";\n'


class VideoHubScanTests(unittest.TestCase):
    def _create_base_dirs(self, root: Path) -> dict[str, Path]:
        douyin_data = root / "douyin" / "douyin" / "data"
        paths = {
            "appdata": douyin_data / ".appdata",
            "dy_like_video": douyin_data / "点赞" / "视频",
            "dy_like_img": douyin_data / "点赞" / "图文",
            "dy_like_link": douyin_data / "点赞" / "链接",
            "dy_bm_video": douyin_data / "收藏" / "视频",
            "bilibili": root / "bilibili",
            "youtube": root / "youtube",
            "aigc": root / "AIGC",
        }
        for path in paths.values():
            path.mkdir(parents=True, exist_ok=True)
        return paths

    def test_douyin_merge_decode_and_fault_tolerance(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "source"
            dirs = self._create_base_dirs(source)

            (dirs["dy_like_video"] / "7000000000000000001.mp4").write_bytes(b"v1a")
            (dirs["dy_bm_video"] / "7000000000000000001.mp4").write_bytes(b"v1b")
            (dirs["dy_like_video"] / "7000000000000000002.mp4").write_bytes(b"v2")
            (dirs["dy_like_video"] / "not_an_id.mp4").write_bytes(b"badid")
            (dirs["dy_like_video"] / "._7000000000000000001.mp4").write_bytes(b"mac")
            (dirs["dy_like_img"] / "photo.jpg").write_bytes(b"img")
            (dirs["dy_like_link"] / "share.url").write_text("https://example.com", encoding="utf-8")
            (dirs["dy_bm_video"] / "readme.txt").write_text("note", encoding="utf-8")

            (dirs["appdata"] / "db_videos.js").write_text(
                encode_douyin_js(
                    "videos",
                    {
                        "7000000000000000001": {
                            "authorId": "author_1",
                            "createTime": 1700000000,
                            "diggCount": 42,
                            "audioId": "audio_99",
                        },
                        "7000000000000000002": {
                            "authorId": "missing_author",
                            "createTime": "bad_ts",
                            "diggCount": None,
                        },
                    },
                ),
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_texts.js").write_text(
                encode_douyin_js(
                    "texts",
                    {
                        "7000000000000000001": (
                            "\n  First caption line #Travel #Food\n"
                            "Second line #Travel #Tech"
                        )
                    },
                ),
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_extra_ignored.js").write_text(
                'window.ignored_base64="SHOULD_BE_SKIPPED";',
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_authors.js").write_text(
                encode_douyin_js(
                    "authors",
                    {
                        "author_1": {
                            "nicknames": ["CreatorOne", "OldName"],
                            "uniqueIds": ["creator_uid"],
                            "secUid": "SEC123",
                        }
                    },
                ),
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_qualities.js").write_text(
                encode_douyin_js(
                    "qualities",
                    {"7000000000000000001": "1080p"},
                ),
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_likes.js").write_text(
                encode_douyin_js(
                    "likes",
                    {
                        "likes": {
                            "masterList": [
                                "7000000000000000001",
                                "7999999999999999999",
                            ]
                        }
                    },
                ),
                encoding="utf-8",
            )
            (dirs["appdata"] / "db_bookmarked.js").write_text(
                'window.bookmarked_base64="NOT_VALID_BASE64!!!";',
                encoding="utf-8",
            )

            records, report = scan_media_root(source)
            dy_records = {r.id: r for r in records if r.source == "douyin"}

            self.assertIn("douyin:7000000000000000001", dy_records)
            merged = dy_records["douyin:7000000000000000001"]
            self.assertEqual(merged.source_id, "7000000000000000001")
            self.assertEqual(merged.dir_sources, ["点赞", "收藏"])
            self.assertEqual(
                merged.relative_paths,
                [
                    "douyin/douyin/data/点赞/视频/7000000000000000001.mp4",
                    "douyin/douyin/data/收藏/视频/7000000000000000001.mp4",
                ],
            )
            self.assertEqual(merged.author, "CreatorOne")
            self.assertEqual(merged.authors, ["CreatorOne", "OldName"])
            self.assertEqual(merged.author_unique_ids, ["creator_uid"])
            self.assertEqual(merged.author_sec_uid, "SEC123")
            self.assertEqual(merged.title, "First caption line #Travel #Food")
            self.assertEqual(
                merged.description,
                "\n  First caption line #Travel #Food\nSecond line #Travel #Tech",
            )
            self.assertEqual(merged.tags, ["Travel", "Food", "Tech"])
            self.assertEqual(merged.create_time, 1700000000)
            self.assertEqual(merged.published_at, "2023-11-14T22:13:20+00:00")
            self.assertEqual(merged.like_count, 42)
            self.assertEqual(merged.quality, "1080p")
            self.assertEqual(merged.audio_id, "audio_99")
            self.assertTrue(merged.liked_in_dir)
            self.assertTrue(merged.bookmarked_in_dir)
            self.assertTrue(merged.liked_in_db)
            self.assertIsNone(merged.bookmarked_in_db)

            partial = dy_records["douyin:7000000000000000002"]
            self.assertEqual(partial.dir_sources, ["点赞"])
            self.assertEqual(partial.title, "抖音作品000002")
            self.assertEqual(partial.tags, [])
            self.assertIsNone(partial.create_time)
            self.assertIn("texts", partial.missing_metadata)
            self.assertIn("authors", partial.missing_metadata)
            self.assertIn("qualities", partial.missing_metadata)

            self.assertEqual(report.douyin.merged_both_dirs, 1)
            self.assertEqual(report.douyin.non_numeric_video_files, 1)
            self.assertEqual(report.douyin.db_files_found, 6)
            self.assertEqual(report.douyin.db_files_loaded, 5)
            self.assertEqual(report.douyin.db_files_failed, 1)
            self.assertEqual(report.douyin.db_missing_names, ["bookmarked"])
            self.assertEqual(report.douyin.master_list_likes_missing_file, 1)
            self.assertEqual(report.sources["douyin"].excluded_image_text, 2)
            self.assertEqual(report.sources["douyin"].excluded_links, 1)
            self.assertEqual(report.sources["douyin"].emitted_records, 3)

    def test_bilibili_nfo_variants_repair_and_security(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "source"
            dirs = self._create_base_dirs(source)
            bili = dirs["bilibili"]

            (bili / "normal.mp4").write_bytes(b"b1")
            (bili / "normal.元数据.nfo").write_text(
                (
                    "<movie>"
                    "<title>Bili Title</title>"
                    "<plot>Bili Plot</plot>"
                    "<premiered>2024-05-01</premiered>"
                    "<tag>Tech</tag><tag>Python</tag>"
                    "<actor><name>VoiceActor</name><role>CV</role></actor>"
                    "<actor><name>UpAuthor</name><role>UP主</role></actor>"
                    "</movie>"
                ),
                encoding="utf-8",
            )

            sub_dir = bili / "folder"
            (sub_dir / "yaunshuju").mkdir(parents=True)
            (sub_dir / "typo_dir.mp4").write_bytes(b"b2")
            (sub_dir / "yaunshuju" / "typo_dir.nfo").write_text(
                "<movie><title>Typo Folder Video</title></movie>",
                encoding="utf-8",
            )

            (bili / "ambig.mp4").write_bytes(b"b3")
            (bili / "ambig.nfo").write_text("<movie><title>A</title></movie>", encoding="utf-8")
            (bili / "yuanshuju").mkdir(exist_ok=True)
            (bili / "yuanshuju" / "ambig.元数据.nfo").write_text(
                "<movie><title>B</title></movie>", encoding="utf-8"
            )

            repaired_raw = (
                "<movie>"
                "<title>Q&A &amp; Emoji (<) &#123;</title>"
                "<plot>Kaomoji o<) & more</plot>"
                "<actor><name>RepairUP</name><role>UP主</role></actor>"
                "</movie>"
            )
            repaired_nfo_path = bili / "yuanshuju" / "need_repair.nfo"
            (bili / "need_repair.mp4").write_bytes(b"b4")
            repaired_nfo_path.write_text(repaired_raw, encoding="utf-8")

            (bili / "unsafe.mp4").write_bytes(b"b5")
            (bili / "unsafe.nfo").write_text(
                '<!DOCTYPE foo [<!ENTITY xxe "bad">]><movie><title>&xxe;</title></movie>',
                encoding="utf-8",
            )

            (bili / "broken.mp4").write_bytes(b"b6")
            (bili / "broken.nfo").write_text("<movie><title>unclosed", encoding="utf-8")

            (bili / "no_nfo.mp4").write_bytes(b"b7")

            records, report = scan_media_root(source)
            bili_by_path = {
                r.relative_path: r for r in records if r.source == "bilibili"
            }

            self.assertEqual(len(bili_by_path), 7)

            normal = bili_by_path["bilibili/normal.mp4"]
            self.assertEqual(normal.title, "Bili Title")
            self.assertEqual(normal.description, "Bili Plot")
            self.assertEqual(normal.published_at, "2024-05-01")
            self.assertEqual(normal.tags, ["Tech", "Python"])
            self.assertEqual(normal.author, "UpAuthor")
            self.assertEqual(normal.authors, ["UpAuthor"])
            self.assertEqual(normal.nfo_status, "parsed")

            typo = bili_by_path["bilibili/folder/typo_dir.mp4"]
            self.assertEqual(typo.title, "Typo Folder Video")
            self.assertEqual(typo.nfo_status, "parsed")

            ambig = bili_by_path["bilibili/ambig.mp4"]
            self.assertEqual(ambig.nfo_status, "ambiguous")
            self.assertIsNone(ambig.title)

            repaired = bili_by_path["bilibili/need_repair.mp4"]
            self.assertEqual(repaired.nfo_status, "repaired")
            self.assertEqual(repaired.title, "Q&A & Emoji (<) {")
            self.assertEqual(repaired.description, "Kaomoji o<) & more")
            self.assertEqual(repaired.author, "RepairUP")
            self.assertEqual(
                repaired_nfo_path.read_text(encoding="utf-8"), repaired_raw
            )

            unsafe = bili_by_path["bilibili/unsafe.mp4"]
            self.assertEqual(unsafe.nfo_status, "error")
            self.assertIsNone(unsafe.title)

            broken = bili_by_path["bilibili/broken.mp4"]
            self.assertEqual(broken.nfo_status, "error")

            missing = bili_by_path["bilibili/no_nfo.mp4"]
            self.assertEqual(missing.nfo_status, "missing")

            self.assertEqual(report.bilibili.nfo_parsed, 3)
            self.assertEqual(report.bilibili.nfo_repaired, 1)
            self.assertEqual(report.bilibili.nfo_missing, 1)
            self.assertEqual(report.bilibili.nfo_ambiguous, 1)
            self.assertEqual(report.bilibili.nfo_unsafe_xml, 1)
            self.assertEqual(report.bilibili.nfo_parse_errors, 2)
            self.assertEqual(report.bilibili.nfo_variant_yaunshuju_used, 1)

    def test_youtube_aigc_exclusions_and_symlinks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "source"
            dirs = self._create_base_dirs(source)

            (dirs["youtube"] / "nested").mkdir()
            (dirs["youtube"] / "nested" / "clip1.mp4").write_bytes(b"yt1")
            (dirs["youtube"] / "clip2.MOV").write_bytes(b"yt2")
            (dirs["youtube"] / "thumb.png").write_bytes(b"png")
            (dirs["youtube"] / "watch.webloc").write_text("url", encoding="utf-8")

            (dirs["aigc"] / "gen1.mov").write_bytes(b"ai1")
            (dirs["aigc"] / "图文").mkdir()
            (dirs["aigc"] / "图文" / "img.webp").write_bytes(b"img")

            outside = tmp_path / "outside_secret.mp4"
            outside.write_bytes(b"secret")
            try:
                os.symlink(outside, dirs["youtube"] / "link_video.mp4")
                os.symlink(
                    dirs["youtube"] / "nested",
                    dirs["aigc"] / "link_dir",
                    target_is_directory=True,
                )
            except OSError:
                pass

            records, report = scan_media_root(source)
            yt = [r for r in records if r.source == "youtube"]
            ai = [r for r in records if r.source == "aigc"]

            self.assertEqual(
                [r.relative_path for r in yt],
                ["youtube/clip2.MOV", "youtube/nested/clip1.mp4"],
            )
            self.assertEqual([r.relative_path for r in ai], ["AIGC/gen1.mov"])
            self.assertEqual(report.sources["youtube"].excluded_image_text, 1)
            self.assertEqual(report.sources["youtube"].excluded_links, 1)
            self.assertEqual(report.sources["aigc"].excluded_image_text, 1)

    def test_cli_output_constraints_and_jsonl_write(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            source = tmp_path / "source"
            dirs = self._create_base_dirs(source)
            (dirs["aigc"] / "sample.mp4").write_bytes(b"1234")

            with self.assertRaises(ValueError):
                validate_output_path(source / "out.jsonl", source)

            repo_root = find_repo_root()
            with self.assertRaises(ValueError):
                validate_output_path(repo_root / "videohub" / "out.jsonl", source)

            out_file = tmp_path / "outputs" / "scan.jsonl"
            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
                code = main(["--source", str(source), "--output", str(out_file)])

            self.assertEqual(code, 0)
            self.assertTrue(out_file.is_file())
            lines = out_file.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines), 1)
            row = json.loads(lines[0])
            self.assertEqual(row["source"], "aigc")
            self.assertEqual(row["relative_path"], "AIGC/sample.mp4")
            self.assertEqual(row["file_size"], 4)
            self.assertIn("Total emitted records: 1", stdout_buf.getvalue())
            self.assertNotIn("sample.mp4", stdout_buf.getvalue())

            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                overwrite_code = main(
                    ["--source", str(source), "--output", str(out_file)]
                )
            self.assertNotEqual(overwrite_code, 0)


if __name__ == "__main__":
    unittest.main()
