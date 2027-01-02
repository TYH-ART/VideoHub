from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_VIDEOHUB_ROOT = Path(__file__).resolve().parents[1]
_NATIVE_ROOT = _VIDEOHUB_ROOT / "native"
for path_entry in (str(_VIDEOHUB_ROOT), str(_NATIVE_ROOT)):
    if path_entry not in sys.path:
        sys.path.insert(0, path_entry)

from native import catalog as catalog_mod


def _box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _build_synthetic_mp4(
    width: int,
    height: int,
    duration_seconds: int = 12,
    timescale: int = 1000,
    rotated: bool = False,
    mdat_size: int = 64,
    use_stsd_fallback: bool = False,
) -> bytes:
    ftyp = _box(b"ftyp", b"isom\x00\x00\x02\x00isommp41")
    mdat = _box(b"mdat", b"\x00" * mdat_size)

    mvhd_payload = bytearray(100)
    mvhd_payload[0] = 0
    struct.pack_into(">II", mvhd_payload, 12, timescale, duration_seconds * timescale)
    mvhd = _box(b"mvhd", bytes(mvhd_payload))

    tkhd_payload = bytearray(84)
    tkhd_payload[0] = 0
    tkhd_payload[3] = 0x03
    if rotated:
        matrix = (0, 65536, 0, -65536, 0, 0, 0, 0, 1 << 30)
    else:
        matrix = (65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30)
    struct.pack_into(">9i", tkhd_payload, 40, *matrix)
    if not use_stsd_fallback:
        struct.pack_into(">II", tkhd_payload, 76, width << 16, height << 16)
    tkhd = _box(b"tkhd", bytes(tkhd_payload))

    hdlr_payload = bytearray(24)
    hdlr_payload[8:12] = b"vide"
    hdlr = _box(b"hdlr", bytes(hdlr_payload))

    entry_payload = bytearray(78)
    struct.pack_into(">HH", entry_payload, 24, width, height)
    avc1 = _box(b"avc1", bytes(entry_payload))
    stsd_payload = struct.pack(">II", 0, 1) + avc1
    stsd = _box(b"stsd", stsd_payload)
    stbl = _box(b"stbl", stsd)
    minf = _box(b"minf", stbl)
    mdia = _box(b"mdia", hdlr + minf)
    trak = _box(b"trak", tkhd + mdia)

    moov = _box(b"moov", mvhd + trak)
    return ftyp + mdat + moov


def _build_minimal_png(width: int, height: int) -> bytes:
    ihdr_data = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_chunk = struct.pack(">I", len(ihdr_data)) + b"IHDR" + ihdr_data + b"\x00\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + ihdr_chunk


def _build_minimal_jpeg(width: int, height: int) -> bytes:
    sof0_payload = struct.pack(">BHHB", 8, height, width, 1) + b"\x01\x11\x00"
    sof0 = b"\xff\xc0" + struct.pack(">H", 2 + len(sof0_payload)) + sof0_payload
    return b"\xff\xd8" + sof0 + b"\xff\xd9"


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text(
        "\n".join(json.dumps(row, ensure_ascii=False) for row in rows) + "\n",
        encoding="utf-8",
    )


class NativeCatalogTests(unittest.TestCase):
    def test_videohub_metadata_slideshow_merge_and_legacy_favorites(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            appdata = root / "douyin" / "douyin" / "data" / ".appdata"
            dy_liked_v = root / "douyin" / "douyin" / "data" / "点赞" / "视频"
            dy_liked_c = root / "douyin" / "douyin" / "data" / "点赞" / "封面"
            dy_bm_v = root / "douyin" / "douyin" / "data" / "收藏" / "视频"
            dy_bm_c = root / "douyin" / "douyin" / "data" / "收藏" / "封面"
            live_bm_dir = root / "douyin" / "douyin" / "data" / "收藏" / "图文" / "7350000000000000001"
            live_like_dir = root / "douyin" / "douyin" / "data" / "点赞" / "图文" / "7350000000000000001"
            static_like_dir = root / "douyin" / "douyin" / "data" / "点赞" / "图文" / "7340000000000000002"
            bili_fav = root / "bilibili" / "默认收藏夹"
            for d in (
                appdata,
                dy_liked_v,
                dy_liked_c,
                dy_bm_v,
                dy_bm_c,
                live_bm_dir,
                live_like_dir,
                static_like_dir,
                bili_fav,
            ):
                d.mkdir(parents=True, exist_ok=True)

            (dy_liked_v / "7300000000000000001.mp4").write_bytes(
                _build_synthetic_mp4(1080, 1920, duration_seconds=15)
            )
            (dy_bm_v / "7300000000000000001.mp4").write_bytes(
                _build_synthetic_mp4(1080, 1920, duration_seconds=15)
            )
            (dy_bm_c / "7300000000000000001.jpg").write_bytes(b"bm_cover")
            (dy_liked_c / "7300000000000000001.jpg").write_bytes(b"liked_cover")

            (live_bm_dir / "1.jpg").write_bytes(_build_minimal_jpeg(720, 1280))
            (live_bm_dir / "1.mp4").write_bytes(
                _build_synthetic_mp4(720, 1280, duration_seconds=3, rotated=True)
            )
            (live_bm_dir / "2.jpg").write_bytes(_build_minimal_jpeg(720, 1280))
            (live_like_dir / "2.jpg").write_bytes(_build_minimal_jpeg(720, 1280))
            (live_like_dir / "3.jpg").write_bytes(_build_minimal_jpeg(720, 1280))
            (live_like_dir / "3.mp4").write_bytes(
                _build_synthetic_mp4(720, 1280, duration_seconds=4)
            )
            (live_bm_dir / "s.mp3").write_bytes(b"ID3_AUDIO")

            (static_like_dir / "1.png").write_bytes(_build_minimal_png(1080, 1440))
            (static_like_dir / "2.png").write_bytes(_build_minimal_png(1080, 1440))
            (static_like_dir / "s.m4a").write_bytes(b"M4A_AUDIO")

            (bili_fav / "demo [BV1xx411c7mD].mp4").write_bytes(
                _build_synthetic_mp4(1920, 1080, duration_seconds=45, use_stsd_fallback=True)
            )
            (bili_fav / "demo [BV1xx411c7mD].nfo").write_text(
                (
                    "<movie>"
                    "<title>Bili Fav Video</title>"
                    "<plot>Full Bili Plot</plot>"
                    "<premiered>2024-06-01</premiered>"
                    "<actor><name>UPName</name><role>UP主</role><thumb>http://i0.hdslb.com/bfs/face/avatar.jpg</thumb></actor>"
                    "<thumb>http://i2.hdslb.com/bfs/archive/cover123.jpg</thumb>"
                    "</movie>"
                ),
                encoding="utf-8",
            )

            (appdata / "facts.json").write_text(
                json.dumps(
                    {
                        "videos": {
                            "7300000000000000001": {"collectCount": 0},
                        },
                        "slideshows": {
                            "7350000000000000001": {
                                "authorId": "author_live_1",
                                "createTime": 1715000000,
                                "diggCount": 88,
                                "collectCount": 0,
                                "layout": {"slideCount": 3, "soundtrack": "mp3", "motion": [1, 3]},
                                "copies": {"L": True, "B": True},
                            },
                            "7340000000000000002": {
                                "authorId": "author_live_1",
                                "diggCount": 12,
                                "collectCount": 5,
                                "layout": {"slideCount": 2, "soundtrack": "m4a", "motion": []},
                                "copies": {"L": True, "B": False},
                            },
                        },
                        "authors": {
                            "author_live_1": {"nicknames": ["LiveAuthor"]},
                        },
                        "videoDescriptions": {
                            "7350000000000000001": "Live headline #LiveTag\nSecond line\u2028kept",
                            "7340000000000000002": "Static slideshow #Photo",
                        },
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            index_path = tmp_path / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "douyin:7300000000000000001",
                        "source": "douyin",
                        "source_id": "7300000000000000001",
                        "relative_path": "douyin/douyin/data/点赞/视频/7300000000000000001.mp4",
                        "relative_paths": [
                            "douyin/douyin/data/点赞/视频/7300000000000000001.mp4",
                            "douyin/douyin/data/收藏/视频/7300000000000000001.mp4",
                        ],
                        "dir_sources": ["点赞", "收藏"],
                        "author": "DyAuthor",
                        "title": "DyTitle",
                        "description": "DyTitle\nMore text",
                        "create_time": 1700000000,
                        "like_count": 0,
                        "is_liked": True,
                        "is_bookmarked": True,
                        "liked_in_dir": True,
                        "bookmarked_in_dir": True,
                    },
                    {
                        "id": "bilibili:fav1",
                        "source": "bilibili",
                        "relative_path": "bilibili/默认收藏夹/demo [BV1xx411c7mD].mp4",
                        "relative_paths": ["bilibili/默认收藏夹/demo [BV1xx411c7mD].mp4"],
                        "nfo_path": "bilibili/默认收藏夹/demo [BV1xx411c7mD].nfo",
                        "title": "Bili Fav Video",
                        "description": "Full Bili Plot",
                        "author": "UPName",
                    },
                    {
                        "id": "douyin_live:7350000000000000001:1",
                        "source": "douyin_live",
                        "relative_path": "douyin/douyin/data/收藏/图文/7350000000000000001/1.mp4",
                    },
                    {
                        "id": "douyin_live:7350000000000000001:3",
                        "source": "douyin_live",
                        "relative_path": "douyin/douyin/data/点赞/图文/7350000000000000001/3.mp4",
                    },
                ],
            )

            legacy_uuid_1 = str(
                uuid.uuid5(uuid.NAMESPACE_URL, "videohub:asset:douyin_live:7350000000000000001:1")
            )
            legacy_uuid_3 = str(
                uuid.uuid5(uuid.NAMESPACE_URL, "videohub:asset:douyin_live:7350000000000000001:3")
            )
            state_path = tmp_path / "state.json"
            state_path.write_text(
                json.dumps({"favorites": {legacy_uuid_1: True}}),
                encoding="utf-8",
            )

            cat = catalog_mod.Catalog(index_path, root, "owner-1", state_path)

            self.assertEqual(len(cat.assets), 4)
            self.assertEqual(
                cat.assets[0]["originalPath"],
                "/videohub/bilibili/默认收藏夹/demo [BV1xx411c7mD].mp4",
            )
            self.assertEqual(
                cat.assets[1]["originalPath"],
                "/videohub/douyin/bookmarked/7300000000000000001.mp4",
            )
            self.assertEqual(
                cat.assets[2]["originalPath"],
                "/videohub/douyin/slideshow/7350000000000000001.mp4",
            )
            self.assertEqual(
                cat.assets[3]["originalPath"],
                "/videohub/douyin/slideshow/7340000000000000002.mp4",
            )

            bili = cat.assets[0]
            self.assertFalse(bili["isFavorite"])
            self.assertEqual(bili["duration"], 45000)
            self.assertEqual(bili["width"], 1920)
            self.assertEqual(bili["height"], 1080)
            self.assertEqual(cat.covers[bili["id"]], "https://i2.hdslb.com/bfs/archive/cover123.jpg")
            self.assertEqual(
                bili["videohub"],
                {
                    "liked": False,
                    "bookmarked": True,
                    "path": "bilibili/默认收藏夹/demo [BV1xx411c7mD].mp4",
                    "likes": None,
                    "collects": None,
                    "published": "2024-06-01T00:00:00.000Z",
                    "link": "https://www.bilibili.com/video/BV1xx411c7mD",
                    "hasCover": True,
                    "width": 1920,
                    "height": 1080,
                    "caption": "Full Bili Plot",
                    "kind": "video",
                },
            )

            dy = cat.assets[1]
            self.assertFalse(dy["isFavorite"])
            self.assertEqual(cat.covers[dy["id"]], (dy_bm_c / "7300000000000000001.jpg").resolve())
            self.assertEqual(dy["videohub"]["liked"], True)
            self.assertEqual(dy["videohub"]["bookmarked"], True)
            self.assertEqual(dy["videohub"]["likes"], 0)
            self.assertEqual(dy["videohub"]["collects"], 0)
            self.assertEqual(dy["videohub"]["link"], "https://www.douyin.com/video/7300000000000000001")

            slide_motion = cat.assets[2]
            slide_id = slide_motion["id"]
            self.assertTrue(slide_motion["isFavorite"])
            self.assertEqual(slide_motion["exifInfo"]["description"], "@LiveAuthor\nLive headline #LiveTag")
            self.assertEqual(slide_motion["videohub"]["caption"], "Live headline #LiveTag\nSecond line\u2028kept")
            self.assertEqual([t["name"] for t in slide_motion["tags"]], ["LiveTag"])
            self.assertEqual(slide_motion["videohub"]["kind"], "slideshow")
            self.assertEqual(slide_motion["videohub"]["liked"], True)
            self.assertEqual(slide_motion["videohub"]["bookmarked"], True)
            self.assertEqual(slide_motion["videohub"]["likes"], 88)
            self.assertEqual(slide_motion["videohub"]["collects"], 0)
            self.assertEqual(slide_motion["videohub"]["link"], "https://www.douyin.com/note/7350000000000000001")
            self.assertEqual(slide_motion["videohub"]["width"], 1280)
            self.assertEqual(slide_motion["videohub"]["height"], 720)
            self.assertEqual(slide_motion["videohub"]["legacyIds"], [legacy_uuid_1, legacy_uuid_3])
            self.assertEqual(
                slide_motion["videohub"]["published"],
                datetime.fromtimestamp(1715000000, tz=timezone.utc)
                .isoformat(timespec="milliseconds")
                .replace("+00:00", "Z"),
            )
            self.assertEqual(
                slide_motion["videohub"]["soundtrack"],
                f"/api/videohub/slides/{slide_id}/s.mp3",
            )
            self.assertEqual(
                slide_motion["videohub"]["slides"],
                [
                    {
                        "image": f"/api/videohub/slides/{slide_id}/1.jpg",
                        "video": f"/api/videohub/slides/{slide_id}/1.mp4",
                    },
                    {
                        "image": f"/api/videohub/slides/{slide_id}/2.jpg",
                    },
                    {
                        "image": f"/api/videohub/slides/{slide_id}/3.jpg",
                        "video": f"/api/videohub/slides/{slide_id}/3.mp4",
                    },
                ],
            )
            self.assertEqual(cat.covers[slide_id], (live_bm_dir / "1.jpg").resolve())
            self.assertEqual(
                cat.slides[slide_id],
                {
                    "1.jpg": (live_bm_dir / "1.jpg").resolve(),
                    "1.mp4": (live_bm_dir / "1.mp4").resolve(),
                    "2.jpg": (live_bm_dir / "2.jpg").resolve(),
                    "3.jpg": (live_like_dir / "3.jpg").resolve(),
                    "3.mp4": (live_like_dir / "3.mp4").resolve(),
                    "s.mp3": (live_bm_dir / "s.mp3").resolve(),
                },
            )

            slide_static = cat.assets[3]
            static_id = slide_static["id"]
            self.assertFalse(slide_static["isFavorite"])
            self.assertEqual(slide_static["videohub"]["kind"], "slideshow")
            self.assertEqual(slide_static["videohub"]["published"], "")
            self.assertEqual(slide_static["videohub"]["width"], 1080)
            self.assertEqual(slide_static["videohub"]["height"], 1440)
            self.assertEqual(slide_static["videohub"]["legacyIds"], [])
            self.assertEqual(
                slide_static["videohub"]["soundtrack"],
                f"/api/videohub/slides/{static_id}/s.m4a",
            )
            self.assertEqual(
                slide_static["videohub"]["slides"],
                [
                    {"image": f"/api/videohub/slides/{static_id}/1.png"},
                    {"image": f"/api/videohub/slides/{static_id}/2.png"},
                ],
            )
            self.assertNotIn(static_id, cat.paths)
            self.assertEqual(cat.covers[static_id], (static_like_dir / "1.png").resolve())

            updated_dy = cat.favorite(dy["id"], True)
            self.assertTrue(updated_dy["isFavorite"])
            updated_slide = cat.favorite(slide_id, False)
            self.assertFalse(updated_slide["isFavorite"])
            cat_reloaded = catalog_mod.Catalog(index_path, root, "owner-1", state_path)
            self.assertFalse(cat_reloaded.assets[0]["isFavorite"])
            self.assertTrue(cat_reloaded.assets[1]["isFavorite"])
            self.assertFalse(cat_reloaded.assets[2]["isFavorite"])

    def test_cover_improvements_published_empty_without_real_date_and_security(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            root = tmp_path / "media"
            bili_a = root / "bilibili" / "UploaderA"
            bili_b = root / "bilibili" / "UploaderB"
            movie_dir = root / "movie" / "Inception"
            series_dir = root / "series" / "ShowOne" / "Season 1"
            local_dir = root / "local"
            bad_slide_dir = root / "douyin" / "douyin" / "data" / "收藏" / "图文" / "7390000000000000003"
            for d in (bili_a, bili_b, movie_dir, series_dir, local_dir, bad_slide_dir):
                d.mkdir(parents=True, exist_ok=True)

            mp4_bytes = _build_synthetic_mp4(640, 360, duration_seconds=5)
            (bili_a / "clip_no_nfo.mp4").write_bytes(mp4_bytes)
            (bili_a / "clip_no_nfo.png").write_bytes(b"same_name_png")

            (bili_b / "ep2.mp4").write_bytes(mp4_bytes)
            (bili_b / "folder.jpg").write_bytes(b"folder_jpg")

            (movie_dir / "Inception.mp4").write_bytes(mp4_bytes)
            (movie_dir / "poster.jpg").write_bytes(b"movie_poster")

            (series_dir / "S01E01.mp4").write_bytes(mp4_bytes)
            (root / "series" / "ShowOne" / "poster.webp").write_bytes(b"series_poster")

            (local_dir / "home_clip.mp4").write_bytes(mp4_bytes)
            (local_dir / "home_clip.jpg").write_bytes(b"local_cover")

            (local_dir / "no_cover.mp4").write_bytes(mp4_bytes)

            outside_img = tmp_path / "secret.jpg"
            outside_img.write_bytes(b"outside")
            os.symlink(outside_img, local_dir / "sym_cover.jpg")
            (local_dir / "sym_cover.mp4").write_bytes(mp4_bytes)

            (bad_slide_dir / "1.jpg").write_bytes(_build_minimal_jpeg(500, 500))
            os.symlink(outside_img, bad_slide_dir / "2.jpg")

            index_path = tmp_path / "index.jsonl"
            _write_jsonl(
                index_path,
                [
                    {
                        "id": "bilibili:no_nfo",
                        "source": "bilibili",
                        "relative_path": "bilibili/UploaderA/clip_no_nfo.mp4",
                        "title": "No NFO",
                    },
                    {
                        "id": "bilibili:folder_cov",
                        "source": "bilibili",
                        "relative_path": "bilibili/UploaderB/ep2.mp4",
                        "title": "Folder Cover",
                    },
                    {
                        "id": "movie:inc",
                        "source": "movie",
                        "relative_path": "movie/Inception/Inception.mp4",
                        "title": "Inception",
                        "url": "javascript:alert(1)",
                    },
                    {
                        "id": "series:s1e1",
                        "source": "series",
                        "relative_path": "series/ShowOne/Season 1/S01E01.mp4",
                        "title": "Episode 1",
                    },
                    {
                        "id": "local:home",
                        "source": "local",
                        "relative_path": "local/home_clip.mp4",
                        "title": "Home Clip",
                    },
                    {
                        "id": "local:nocov",
                        "source": "local",
                        "relative_path": "local/no_cover.mp4",
                        "title": "No Cover",
                    },
                    {
                        "id": "local:symcov",
                        "source": "local",
                        "relative_path": "local/sym_cover.mp4",
                        "title": "Sym Cover",
                    },
                ],
            )

            cat = catalog_mod.Catalog(index_path, root, "owner-1", tmp_path / "state.json")
            by_title = {a["exifInfo"]["description"]: a for a in cat.assets}

            self.assertEqual(by_title["No NFO"]["videohub"]["published"], "")
            self.assertEqual(by_title["Home Clip"]["videohub"]["published"], "")
            self.assertEqual(
                cat.covers[by_title["No NFO"]["id"]],
                (bili_a / "clip_no_nfo.png").resolve(),
            )
            self.assertEqual(
                cat.covers[by_title["Folder Cover"]["id"]],
                (bili_b / "folder.jpg").resolve(),
            )
            self.assertEqual(by_title["Inception"]["videohub"]["kind"], "movie")
            self.assertEqual(by_title["Inception"]["videohub"]["link"], "")
            self.assertEqual(
                cat.covers[by_title["Inception"]["id"]],
                (movie_dir / "poster.jpg").resolve(),
            )
            self.assertEqual(by_title["Episode 1"]["videohub"]["kind"], "series")
            self.assertEqual(
                cat.covers[by_title["Episode 1"]["id"]],
                (root / "series" / "ShowOne" / "poster.webp").resolve(),
            )
            self.assertEqual(by_title["Home Clip"]["videohub"]["kind"], "video")
            self.assertEqual(
                cat.covers[by_title["Home Clip"]["id"]],
                (local_dir / "home_clip.jpg").resolve(),
            )
            self.assertFalse(by_title["No Cover"]["videohub"]["hasCover"])
            self.assertNotIn(by_title["No Cover"]["id"], cat.covers)
            self.assertFalse(by_title["Sym Cover"]["videohub"]["hasCover"])
            self.assertNotIn(by_title["Sym Cover"]["id"], cat.covers)

            bad_slide = [
                a
                for a in cat.assets
                if a["originalPath"] == "/videohub/douyin/slideshow/7390000000000000003.mp4"
            ][0]
            self.assertEqual(len(bad_slide["videohub"]["slides"]), 1)
            self.assertNotIn("2.jpg", cat.slides[bad_slide["id"]])


if __name__ == "__main__":
    unittest.main()
