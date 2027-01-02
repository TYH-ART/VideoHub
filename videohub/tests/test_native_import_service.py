from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from typing import Any

_VIDEOHUB_ROOT = Path(__file__).resolve().parents[1]
_NATIVE_ROOT = _VIDEOHUB_ROOT / "native"
for path_entry in (str(_VIDEOHUB_ROOT), str(_NATIVE_ROOT)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)

from native import catalog as catalog_mod
from native import import_service as import_service_mod


def _box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _build_synthetic_mp4(width: int = 1280, height: int = 720, duration_seconds: int = 8) -> bytes:
    ftyp = _box(b"ftyp", b"isom\x00\x00\x02\x00isommp41")
    mdat = _box(b"mdat", b"\x00" * 32)

    mvhd_payload = bytearray(100)
    mvhd_payload[0] = 0
    struct.pack_into(">II", mvhd_payload, 12, 1000, duration_seconds * 1000)
    mvhd = _box(b"mvhd", bytes(mvhd_payload))

    tkhd_payload = bytearray(84)
    tkhd_payload[0] = 0
    tkhd_payload[3] = 0x03
    struct.pack_into(">9i", tkhd_payload, 40, 65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30)
    struct.pack_into(">II", tkhd_payload, 76, width << 16, height << 16)
    tkhd = _box(b"tkhd", bytes(tkhd_payload))

    hdlr_payload = bytearray(24)
    hdlr_payload[8:12] = b"vide"
    hdlr = _box(b"hdlr", bytes(hdlr_payload))

    entry_payload = bytearray(78)
    struct.pack_into(">HH", entry_payload, 24, width, height)
    avc1 = _box(b"avc1", bytes(entry_payload))
    stsd = _box(b"stsd", struct.pack(">II", 0, 1) + avc1)
    stbl = _box(b"stbl", stsd)
    minf = _box(b"minf", stbl)
    mdia = _box(b"mdia", hdlr + minf)
    trak = _box(b"trak", tkhd + mdia)
    moov = _box(b"moov", mvhd + trak)
    return ftyp + mdat + moov


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    content = "\n".join(json.dumps(row, ensure_ascii=False) for row in rows)
    path.write_text((content + "\n") if content else "", encoding="utf-8")


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    raw = path.read_text(encoding="utf-8")
    return [json.loads(line) for line in raw.splitlines() if line.strip()]


class NativeImportServiceTests(unittest.TestCase):
    def test_scan_local_works_with_and_without_author_covers_and_summary_root_name(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            works_dir = root / "作品"
            author_dir = works_dir / "作者甲"
            nested_movie_name_dir = works_dir / "movie"
            cinema_movie_dir = root / "movie" / "Inception"
            cinema_series_dir = root / "series" / "ShowOne" / "Season 1"
            for d in (works_dir, author_dir, nested_movie_name_dir, cinema_movie_dir, cinema_series_dir):
                d.mkdir(parents=True, exist_ok=True)

            mp4_bytes = _build_synthetic_mp4()
            (author_dir / "创作一.mp4").write_bytes(mp4_bytes)
            (author_dir / "创作一.jpg").write_bytes(b"cover-1")
            (author_dir / "草稿二.mov").write_bytes(mp4_bytes)
            (author_dir / "草稿二-cover.png").write_bytes(b"cover-2")
            (works_dir / "独立作品.mp4").write_bytes(mp4_bytes)
            (works_dir / "独立作品.webp").write_bytes(b"cover-3")
            (works_dir / "单视频无封面.mp4").write_bytes(mp4_bytes)
            (nested_movie_name_dir / "伪电影.mp4").write_bytes(mp4_bytes)
            (nested_movie_name_dir / "poster.jpg").write_bytes(b"folder-poster")

            (cinema_movie_dir / "Inception.mp4").write_bytes(mp4_bytes)
            (cinema_movie_dir / "poster.jpg").write_bytes(b"movie-poster")
            (cinema_series_dir / "S01E01.mp4").write_bytes(mp4_bytes)
            (root / "series" / "ShowOne" / "poster.jpg").write_bytes(b"series-poster")

            index_path = tmp_path / "index.jsonl"
            index_path.write_text("", encoding="utf-8")
            state_path = tmp_path / "state.json"

            svc = import_service_mod.ImportService(index_path, root, "owner-1", state_path)
            resolved_root_str = str(root.resolve())

            initial_summary = svc.get_import_summary()
            self.assertEqual(initial_summary["total"], 0)
            self.assertEqual(initial_summary["rootName"], resolved_root_str)
            self.assertEqual(svc.get_import_summary("owner-1")["rootName"], resolved_root_str)
            self.assertNotIn("rootName", svc.get_import_summary("other-user"))

            preview = svc.run_import(apply=False)
            self.assertEqual(preview["total"], 7)
            self.assertEqual(preview["added"], 7)
            self.assertEqual(preview["removed"], 0)
            self.assertEqual(preview["missingCovers"], 2)
            self.assertEqual(preview["sources"], {"local": 5, "movie": 1, "series": 1})
            self.assertEqual(index_path.read_text(encoding="utf-8"), "")

            applied = svc.run_import(apply=True)
            self.assertEqual(applied["total"], 7)
            self.assertEqual(applied["added"], 7)
            self.assertEqual(applied["removed"], 0)
            self.assertEqual(applied["missingCovers"], 2)
            self.assertEqual(applied["sources"], {"local": 5, "movie": 1, "series": 1})

            summary_after = svc.get_import_summary()
            self.assertEqual(summary_after["total"], 7)
            self.assertEqual(summary_after["missingCovers"], 2)
            self.assertEqual(summary_after["sources"], {"local": 5, "movie": 1, "series": 1})
            self.assertEqual(summary_after["rootName"], resolved_root_str)

            rows = _read_jsonl(index_path)
            by_rel = {row["relative_path"]: row for row in rows}
            self.assertEqual(by_rel["作品/作者甲/创作一.mp4"]["source"], "local")
            self.assertEqual(by_rel["作品/作者甲/创作一.mp4"]["author"], "作者甲")
            self.assertEqual(by_rel["作品/作者甲/创作一.mp4"]["authors"], ["作者甲"])
            self.assertEqual(by_rel["作品/作者甲/草稿二.mov"]["source"], "local")
            self.assertEqual(by_rel["作品/作者甲/草稿二.mov"]["author"], "作者甲")
            self.assertIsNone(by_rel["作品/独立作品.mp4"]["author"])
            self.assertEqual(by_rel["作品/movie/伪电影.mp4"]["source"], "local")
            self.assertEqual(by_rel["作品/movie/伪电影.mp4"]["author"], "movie")

            assets = svc.get_assets_snapshot()
            assets_by_path = {asset["originalPath"]: asset for asset in assets}

            work_with_author = assets_by_path["/videohub/作品/作者甲/创作一.mp4"]
            self.assertEqual(work_with_author["exifInfo"]["description"], "@作者甲\n创作一")
            self.assertEqual(work_with_author["videohub"]["kind"], "video")
            self.assertEqual(work_with_author["videohub"]["caption"], "创作一")
            self.assertEqual(work_with_author["videohub"]["path"], "作品/作者甲/创作一.mp4")
            self.assertTrue(work_with_author["videohub"]["hasCover"])
            self.assertEqual(svc.get_cover(work_with_author["id"]), (author_dir / "创作一.jpg").resolve())

            mov_with_author = assets_by_path["/videohub/作品/作者甲/草稿二.mov"]
            self.assertEqual(mov_with_author["originalMimeType"], "video/quicktime")
            self.assertEqual(mov_with_author["exifInfo"]["description"], "@作者甲\n草稿二")
            self.assertEqual(mov_with_author["videohub"]["kind"], "video")
            self.assertTrue(mov_with_author["videohub"]["hasCover"])
            self.assertEqual(svc.get_cover(mov_with_author["id"]), (author_dir / "草稿二-cover.png").resolve())

            root_work = assets_by_path["/videohub/作品/独立作品.mp4"]
            self.assertEqual(root_work["exifInfo"]["description"], "独立作品")
            self.assertEqual(root_work["videohub"]["kind"], "video")
            self.assertEqual(root_work["videohub"]["caption"], "独立作品")
            self.assertTrue(root_work["videohub"]["hasCover"])
            self.assertEqual(svc.get_cover(root_work["id"]), (works_dir / "独立作品.webp").resolve())

            no_cover_work = assets_by_path["/videohub/作品/单视频无封面.mp4"]
            self.assertFalse(no_cover_work["videohub"]["hasCover"])
            self.assertIsNone(svc.get_cover(no_cover_work["id"]))

            nested_work = assets_by_path["/videohub/作品/movie/伪电影.mp4"]
            self.assertEqual(nested_work["exifInfo"]["description"], "@movie\n伪电影")
            self.assertEqual(nested_work["videohub"]["kind"], "video")
            self.assertFalse(nested_work["videohub"]["hasCover"])

            self.assertEqual(assets_by_path["/videohub/movie/Inception/Inception.mp4"]["videohub"]["kind"], "movie")
            self.assertEqual(assets_by_path["/videohub/series/ShowOne/Season 1/S01E01.mp4"]["videohub"]["kind"], "series")

    def test_local_works_stable_dedup_existing_index_and_reimport(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            works_dir = root / "作品"
            author_dir = works_dir / "作者乙"
            author_dir.mkdir(parents=True, exist_ok=True)

            mp4_bytes = _build_synthetic_mp4()
            (author_dir / "已上传.mp4").write_bytes(mp4_bytes)
            (works_dir / "无作者目录.mp4").write_bytes(mp4_bytes)

            existing_asset_uuid = str(uuid.uuid5(uuid.NAMESPACE_URL, "videohub:asset:upload:existing-1"))
            index_path = tmp_path / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "upload:existing-1",
                        "source": "local",
                        "relative_path": "作品/作者乙/已上传.mp4",
                        "description": "上传自定义描述",
                    },
                    {
                        "id": "local:dup-2",
                        "source": "local",
                        "relative_path": "作品/作者乙/已上传.mp4",
                    },
                    {
                        "id": "upload:existing-2",
                        "source": "local",
                        "relative_path": "作品/无作者目录.mp4",
                        "author": "上传作者",
                        "description": "无作者目录说明",
                    },
                ],
            )
            state_path = tmp_path / "state.json"
            state_path.write_text(json.dumps({"favorites": {existing_asset_uuid: True}}), encoding="utf-8")

            svc = import_service_mod.ImportService(index_path, root, "owner-1", state_path)
            first_apply = svc.run_import(apply=True)
            self.assertEqual(first_apply["total"], 2)
            self.assertEqual(first_apply["sources"], {"local": 2})

            rows = _read_jsonl(index_path)
            self.assertEqual(len(rows), 2)
            by_rel = {row["relative_path"]: row for row in rows}
            self.assertEqual(by_rel["作品/作者乙/已上传.mp4"]["id"], "upload:existing-1")
            self.assertEqual(by_rel["作品/作者乙/已上传.mp4"]["author"], "作者乙")
            self.assertEqual(by_rel["作品/作者乙/已上传.mp4"]["description"], "上传自定义描述")
            self.assertEqual(by_rel["作品/无作者目录.mp4"]["id"], "upload:existing-2")
            self.assertEqual(by_rel["作品/无作者目录.mp4"]["author"], "上传作者")

            assets_by_path = {a["originalPath"]: a for a in svc.get_assets_snapshot()}
            uploaded_authored = assets_by_path["/videohub/作品/作者乙/已上传.mp4"]
            self.assertEqual(uploaded_authored["id"], existing_asset_uuid)
            self.assertTrue(uploaded_authored["isFavorite"])
            self.assertEqual(uploaded_authored["exifInfo"]["description"], "@作者乙\n已上传")
            self.assertEqual(uploaded_authored["videohub"]["caption"], "上传自定义描述")

            uploaded_flat = assets_by_path["/videohub/作品/无作者目录.mp4"]
            self.assertEqual(uploaded_flat["exifInfo"]["description"], "@上传作者\n无作者目录")
            self.assertEqual(uploaded_flat["videohub"]["caption"], "无作者目录说明")

            recheck = svc.run_import(apply=False)
            self.assertEqual(recheck["added"], 0)
            self.assertEqual(recheck["removed"], 0)
            self.assertEqual(recheck["total"], 2)

            second_apply = svc.run_import(apply=True)
            self.assertEqual(second_apply["added"], 0)
            self.assertEqual(second_apply["removed"], 0)
            assets_after = {a["originalPath"]: a for a in svc.get_assets_snapshot()}
            self.assertTrue(assets_after["/videohub/作品/作者乙/已上传.mp4"]["isFavorite"])

    def test_symlink_protection_and_cinema_directory_isolation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            works_dir = root / "作品"
            real_author = works_dir / "真实作者"
            other_dir = root / "自定义文件夹"
            outside_dir = tmp_path / "outside"
            for d in (real_author, other_dir, outside_dir):
                d.mkdir(parents=True, exist_ok=True)

            mp4_bytes = _build_synthetic_mp4()
            outside_video = outside_dir / "secret.mp4"
            outside_video.write_bytes(mp4_bytes)
            outside_cover = outside_dir / "secret.jpg"
            outside_cover.write_bytes(b"secret-img")

            (real_author / "valid.mp4").write_bytes(mp4_bytes)
            (other_dir / "ignored.mp4").write_bytes(mp4_bytes)
            os.symlink(outside_cover, real_author / "valid.jpg")
            os.symlink(outside_video, works_dir / "sym_file.mp4")
            os.symlink(outside_dir, works_dir / "sym_author")

            index_path = tmp_path / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "local:forced-kind",
                        "source": "local",
                        "relative_path": "作品/真实作者/valid.mp4",
                        "kind": "movie",
                    }
                ],
            )
            svc = import_service_mod.ImportService(index_path, root, "owner-1", tmp_path / "state.json")
            result = svc.run_import(apply=True)

            self.assertEqual(result["total"], 1)
            self.assertEqual(result["sources"], {"local": 1})
            assets = svc.get_assets_snapshot()
            self.assertEqual(len(assets), 1)
            only = assets[0]
            self.assertEqual(only["originalPath"], "/videohub/作品/真实作者/valid.mp4")
            self.assertEqual(only["videohub"]["kind"], "video")
            self.assertEqual(only["exifInfo"]["description"], "@真实作者\nvalid")
            self.assertFalse(only["videohub"]["hasCover"])
            self.assertIsNone(svc.get_cover(only["id"]))

            sym_root = tmp_path / "media_sym_works"
            sym_root.mkdir(parents=True, exist_ok=True)
            os.symlink(outside_dir, sym_root / "作品")
            sym_index = tmp_path / "sym_index.jsonl"
            sym_index.write_text("", encoding="utf-8")
            sym_svc = import_service_mod.ImportService(sym_index, sym_root, "owner-1", tmp_path / "sym_state.json")
            sym_preview = sym_svc.run_import(apply=False)
            self.assertEqual(sym_preview["total"], 0)

    def test_catalog_direct_infers_local_author_and_deduplicates_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            author_dir = root / "作品" / "直读作者"
            author_dir.mkdir(parents=True, exist_ok=True)

            (author_dir / "demo.mp4").write_bytes(_build_synthetic_mp4())
            (author_dir / "demo.jpg").write_bytes(b"demo-cover")

            index_path = tmp_path / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "local:first",
                        "source": "local",
                        "relative_path": "作品/直读作者/demo.mp4",
                    },
                    {
                        "id": "local:second",
                        "source": "local",
                        "relative_path": "作品/直读作者/demo.mp4",
                    },
                ],
            )
            cat = catalog_mod.Catalog(index_path, root, "owner-1", tmp_path / "state.json")
            self.assertEqual(len(cat.assets), 1)
            asset = cat.assets[0]
            self.assertEqual(asset["exifInfo"]["description"], "@直读作者\ndemo")
            self.assertEqual(asset["videohub"]["caption"], "demo")
            self.assertEqual(asset["videohub"]["kind"], "video")
            self.assertTrue(asset["videohub"]["hasCover"])
            self.assertEqual(cat.covers[asset["id"]], (author_dir / "demo.jpg").resolve())

    def test_copy_asset_dict_handles_optional_nested_fields(self) -> None:
        minimal = {
            "id": "asset-minimal",
            "videohub": {
                "kind": "slideshow",
                "slides": [{"image": "1.jpg"}],
            },
        }
        copied = catalog_mod._copy_asset_dict(minimal)
        self.assertEqual(copied["id"], "asset-minimal")
        self.assertNotIn("exifInfo", copied)
        self.assertNotIn("tags", copied)
        self.assertNotIn("people", copied)
        copied["videohub"]["slides"][0]["image"] = "mutated.jpg"
        self.assertEqual(minimal["videohub"]["slides"][0]["image"], "1.jpg")


if __name__ == "__main__":
    unittest.main()
