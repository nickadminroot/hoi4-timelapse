"""Synthetic saves and archives. Run with python -m unittest replay.tests.test_saves."""

import os
import sqlite3
import tarfile
import tempfile
import threading
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from replay import saves
from replay.saves import Saves

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"


def _zip(*items):
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in items:
            archive.writestr(name, data)
    return buf.getvalue()


def _tar(path, items):
    with tarfile.open(path, "w:zst" if path.suffix == ".zst" else "w:xz") as archive:
        for name, data in items:
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            archive.addfile(entry, BytesIO(data))


class TestSaves(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.db = self.root / "кампания #1.sqlite"
        self.cache = self.root / "cache"
        self.pack = self.cache / "saves.pack"
        self.source = self.root / "saves.tar.zst"
        self.data = [
            b"HOI4bin" + bytes(range(256)) * 64 + bytes([i]) * (i + 1)
            for i in range(35)
        ]
        with closing(sqlite3.connect(self.db)) as db:
            db.executescript(_SCHEMA.read_text())
        self.saves = Saves(self.source, self.db, self.cache)

    def test_scan_for_legacy_deployment_before_and_after_packing(self):
        self.solid(self.data)
        self.assertEqual(list(self.saves.published_frames()), self.data)
        self.saves.prepare()
        self.source.unlink()
        self.assertEqual(list(self.saves.published_frames()), self.data)

    def campaign(self, data):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("DELETE FROM frames")
            db.executemany(
                "INSERT INTO frames(frame, source, bytes, sha256) VALUES(?,?,?,?)",
                [
                    (i, f"{i}.hoi4", len(d), sha256(d).hexdigest())
                    for i, d in enumerate(data, 1)
                ],
            )

    def solid(self, data):
        self.campaign(data)
        _tar(self.source, [(f"{i}.hoi4", d) for i, d in enumerate(data, 1)])

    def test_random_access_and_reuse(self):
        self.solid(self.data)
        (self.root / "extra.hoi4").write_bytes(b"ignored by parser")
        s = Saves(self.root, self.db, self.cache)
        self.assertEqual(s.read(35), self.data[-1])
        self.assertFalse(self.cache.exists())
        calls = []
        s.prepare(lambda i, n: calls.append((i, n)))
        self.assertEqual(calls, [(i, 35) for i in range(36)])
        self.assertEqual(list(self.cache.iterdir()), [self.pack])
        with patch.object(saves, "_originals", side_effect=AssertionError("fallback")):
            calls.clear()
            self.saves.prepare(lambda i, n: calls.append((i, n)))
            self.assertEqual(calls, [(35, 35)])
            with patch.object(saves, "_decode", wraps=saves._decode) as decode:
                self.assertEqual(self.saves.read(32), self.data[31])
                self.assertEqual(decode.call_count, 2)
            with ThreadPoolExecutor(4) as pool:
                results = pool.map(self.saves.read, range(35, 0, -1))
                self.assertEqual(list(results), self.data[::-1])
        for bad in (0, -1, 36, True, 1.0, "1"):
            with self.subTest(frame=bad), self.assertRaises(IndexError):
                s.read(bad)

    def test_windows_and_xz_sources(self):
        a, b, c = self.data[:3]
        self.campaign([a, b, c])
        windows = self.root / "windows"
        windows.mkdir()
        single = _zip(("sub/1.hoi4", a))
        (windows / "003.zip").write_bytes(_zip(("3.hoi4", c)))
        (windows / "002.hoi4").write_bytes(b)
        (windows / "001.zip").write_bytes(single)
        (windows / "log.txt").write_bytes(b"unrelated")
        items = [
            ("notes.txt", b"test"),
            ("z.zip", single),
            ("b.hoi4", b),
            ("a.hoi4", c),
        ]
        outer = self.root / "session.zip"
        outer.write_bytes(_zip(*items))
        xz = self.root / "session.tar.xz"
        _tar(xz, items)
        for src in (windows, outer, xz):
            with self.subTest(source=src):
                s = Saves(src, self.db, self.cache)
                self.assertEqual(s.read(2), b)
                s.prepare()
                with patch.object(
                    saves, "_originals", side_effect=AssertionError("fallback")
                ):
                    self.assertEqual([s.read(i) for i in (1, 2, 3)], [a, b, c])

    def test_replaced_source_and_changed_database(self):
        source = self.root / "save.hoi4"
        first, second = b"abc", b"xyz"
        source.write_bytes(first)
        self.campaign([first])
        s = Saves(source, self.db, self.cache)
        s.prepare()
        self.assertEqual(s.read(1), first)
        original_pack = self.pack.read_bytes()
        new = self.root / "new.hoi4"
        new.write_bytes(second)
        stat = source.stat()
        os.utime(new, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        new.replace(source)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            s.read(1)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            s.prepare()
        self.assertEqual(self.pack.read_bytes(), original_pack)
        self.assertEqual(list(self.cache.iterdir()), [self.pack])
        self.campaign([second])
        s.prepare()
        self.assertEqual(s.read(1), second)
        self.campaign([first])
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            s.read(1)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            s.prepare()

    def test_published_pack_can_move_without_the_original(self):
        self.solid(self.data[:3])
        self.saves.prepare()
        self.source.rename(self.root / "elsewhere.tar.zst")
        self.assertEqual(self.saves.read(3, published=True), self.data[2])
        self.campaign([self.data[0], self.data[1], b"x" * len(self.data[2])])
        with self.assertRaises((FileNotFoundError, ValueError)):
            self.saves.read(3, published=True)

    def test_partial_or_damaged_cache(self):
        self.solid(self.data[:3])
        self.saves.prepare()
        original = self.pack.read_bytes()
        for broken in (
            b"",
            original[:50],
            original[:-1],
            original[:-1] + bytes([original[-1] ^ 0x80]),
        ):
            with self.subTest(size=len(broken)):
                self.pack.write_bytes(broken)
                self.assertEqual(self.saves.read(3), self.data[2])
                self.saves.prepare()
                self.assertEqual(self.pack.read_bytes(), original)

    def test_count_and_size_validation(self):
        self.solid(self.data[:2])
        for expected in (self.data[:1], self.data[:3]):
            self.campaign(expected)
            with self.assertRaises(ValueError):
                self.saves.prepare()
            self.assertEqual(list(self.cache.iterdir()), [])
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute(
                "UPDATE frames SET bytes = ? WHERE frame = 2", ((512 << 20) + 1,)
            )
        with self.assertRaisesRegex(ValueError, "size"):
            self.saves.read(2)
        self.campaign([b"small"])
        with (
            patch.object(saves, "_MAX_SIZE", 100),
            self.assertRaisesRegex(ValueError, "size"),
        ):
            self.saves.prepare()
        self.assertFalse(self.pack.exists())

    def test_truncated_zstd_trailer(self):
        self.solid(self.data[:3])
        self.source.write_bytes(self.source.read_bytes()[:-1])
        with self.assertRaises((EOFError, tarfile.ReadError, saves.zstd.ZstdError)):
            self.saves.prepare()
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_short_anchor_and_stale_size(self):
        self.solid([b"abc", b"xyz"])
        self.saves.prepare()
        with patch.object(saves, "_originals", side_effect=AssertionError("fallback")):
            self.assertEqual(self.saves.read(2), b"xyz")
        self.campaign([b"ab", b"xyz"])
        with self.assertRaisesRegex(ValueError, "Size"):
            self.saves.read(1)
        with self.assertRaisesRegex(ValueError, "Size"):
            self.saves.prepare()

    def test_input_changed_during_build(self):
        self.solid(self.data[:4])

        def change_db(i, total):
            if i == 2:
                self.campaign(self.data[:3])

        with self.assertRaisesRegex(ValueError, "changed"):
            self.saves.prepare(change_db)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_read_during_preparation(self):
        self.solid(self.data[:5])
        paused = threading.Event()
        resume = threading.Event()

        def pause(i, total):
            if i == 2:
                paused.set()
                self.assertTrue(resume.wait(10))
            if i == total:
                self.assertTrue(self.pack.exists())

        with ThreadPoolExecutor(3) as pool:
            first = pool.submit(self.saves.prepare, pause)
            try:
                self.assertTrue(paused.wait(5))
                self.assertFalse(self.pack.exists())
                second = pool.submit(self.saves.prepare)
                fetch = pool.submit(self.saves.read, 5)
                self.assertEqual(fetch.result(timeout=5), self.data[4])
            finally:
                resume.set()
            first.result(timeout=5)
            second.result(timeout=5)
        self.assertEqual(list(self.cache.iterdir()), [self.pack])
