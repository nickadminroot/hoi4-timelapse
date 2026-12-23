"""Archive/restore safety with synthetic profiles, saves and SQLite indexes."""

import json
import os
import shutil
import sqlite3
import tarfile
import unittest
from contextlib import closing
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from compression import zstd

from replay import library, profiles, storage
from replay.rules import rules
from replay.saves import ZSTD_READ, Saves


def put(root, name, content=b"test"):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


class Archive(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.game = self.root / "game"
        self.mod = self.root / "mod"
        self.lib = self.root / "library"
        self.folder = self.lib / "campaign"
        self.tokens = put(self.root, "parser/tokens.tsv", b"1\ttest\n")
        self.enterContext(patch.object(library, "ROOT", self.root))
        put(self.game, "map/custom.bmp")
        put(self.game, "map/special.dat")
        put(self.game, "map/strategicregions/1.txt")
        put(self.game, "map/world_normal.bmp")
        put(self.game, "common/units/u.txt", b"sub_units={}")
        put(self.game, "localisation/english/n_l_english.yml")
        put(self.game, "localisation/german/n_l_german.yml")
        put(
            self.mod,
            "map/default.map",
            b'provinces = "custom.bmp"\nrivers = "special.dat"',
        )
        put(self.mod, "descriptor.mod", b'name="mod"')
        put(self.mod, "localisation/replace/mod.yml")
        self.fingerprint = rules(self.game, [self.mod])["fingerprint"]
        self.source = self.root / "saves.tar.zst"
        self.database = self.folder / "campaign.sqlite"
        self.pack = put(self.folder, "saves.pack")
        self.frame = put(self.folder, "frames/1.gz")
        put(self.folder, "labels-en.gz")
        put(self.folder, "replacement-v4.gz")
        put(self.folder, "camps.json", b'"ABC"')
        put(self.folder, "notes.txt")
        self.data = [b"HOI4bin" + b"same" * 4096 + bytes([i]) for i in range(2)]
        self.write_database(self.database, self.data)
        checks = []
        raw = BytesIO()
        with tarfile.open(fileobj=raw, mode="w") as archive:
            for i, data in enumerate(self.data):
                entry = tarfile.TarInfo(f"{i}.hoi4")
                entry.size = len(data)
                archive.addfile(entry, BytesIO(data))
                checks.append(f"{sha256(data).hexdigest()}  {entry.name}\n")
        self.raw = raw.getvalue()
        # Deliberately weak compression makes the optional replacement useful.
        self.source.write_bytes(zstd.compress(self.raw, level=-1000))
        self.manifest = put(self.root, "SHA256SUMS", "".join(checks).encode())
        self.info = {
            "id": "campaign",
            "source": str(self.source),
            "game": str(self.game),
            "mods": [str(self.mod)],
            "count": 2,
            "fingerprint": self.fingerprint,
            "title": "Test",
            "created": "2026",
            "featured": 1,
        }
        put(self.folder, "campaign.json", json.dumps(self.info).encode())
        self.library = library.Library(self.lib)

    @staticmethod
    def write_database(path, frames):
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE frames(frame, bytes, sha256)")
            for i, data in enumerate(frames, 1):
                db.execute(
                    "INSERT INTO frames VALUES(?,?,?)",
                    (i, len(data), sha256(data).hexdigest()),
                )

    def manage(self, action="archive", **options):
        with patch("builtins.print"):
            self.library.manage(
                action, dict(id="campaign", **options), background=False
            )
        self.library = library.Library(self.lib)
        return self.library.get("campaign").item

    def test_archive_with_pinned_profile_and_offline_restore(self):
        source = self.source.read_bytes()
        item = self.manage(source="/not-from-request")
        self.assertTrue(item["archived"])
        self.assertEqual(self.source.read_bytes(), source)
        self.assertEqual(
            {p.name for p in self.folder.iterdir()},
            {"campaign.json", "profile", "notes.txt", "camps.json"},
        )
        with (
            self.assertRaisesRegex(ValueError, "восстановите"),
            self.library.reading("campaign"),
        ):
            self.fail("published an archived entry")
        shutil.rmtree(self.game)
        shutil.rmtree(self.mod)
        self.tokens.unlink()

        def rebuild(dest, ident, params, report, game, mods, tokens, *, pinned):
            self.assertTrue(pinned)
            self.assertEqual(
                rules(game, mods)["fingerprint"], params["profileFingerprint"]
            )
            self.assertTrue((game / "map/custom.bmp").is_file())
            self.assertTrue((game / "map/special.dat").is_file())
            self.assertTrue((game / "map/strategicregions/1.txt").is_file())
            self.assertFalse((game / "map/world_normal.bmp").exists())
            self.assertTrue((game / "localisation/english/n_l_english.yml").is_file())
            self.assertFalse((game / "localisation/german/n_l_german.yml").exists())
            self.assertTrue((mods[0] / "localisation/replace/mod.yml").is_file())
            self.assertEqual(tokens.read_bytes(), b"1\ttest\n")
            self.write_database(dest / "campaign.sqlite", self.data)
            put(dest, "frames/1.gz")
            return dict(
                self.info,
                profileArchives=params["profileArchives"],
                profileFingerprint=params["profileFingerprint"],
            )

        with patch.object(library, "_index", rebuild):
            restored = self.manage("restore")
        self.assertFalse(restored.get("archived"))
        self.assertEqual(restored["camps"], "ABC")
        self.assertTrue(restored["revision"])
        self.assertTrue(self.frame.exists())
        self.assertTrue(self.library.storage_info("campaign")["profileBytes"])
        self.assertTrue(self.manage()["archived"])

    def test_bad_manifest_or_database_keeps_cache(self):
        original = self.manifest.read_bytes()
        self.manifest.write_bytes(original[1:])
        with self.assertRaisesRegex(ValueError, "SHA256SUMS"):
            self.manage()
        self.manifest.write_bytes(original)
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("UPDATE frames SET sha256='bad' WHERE frame=2")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.manage()
        self.assertTrue(self.pack.exists() and self.frame.exists())
        self.assertFalse(self.library.get("campaign").item.get("archived"))

    def test_changed_profile_requires_explicit_acknowledgement(self):
        put(self.game, "map/custom.bmp", b"updated")
        self.assertFalse(self.library.storage_info("campaign")["matches"])
        with self.assertRaisesRegex(ValueError, "изменились"):
            self.manage()
        self.assertTrue(self.database.exists())
        self.assertNotIn("profileArchives", self.manage(withoutProfile=True))
        with self.assertRaisesRegex(ValueError, "изменились"):
            self.manage("restore")
        self.assertTrue(self.library.get("campaign").item["archived"])

    def test_corrupt_pinned_copy_blocks_cleanup(self):
        pinned = profiles.capture(
            self.folder, self.game, [self.mod], self.tokens, self.fingerprint
        )
        campaign = self.library.get("campaign")
        campaign.item.update(pinned)
        next(profiles.paths(self.folder, campaign.item)).write_bytes(b"damaged")
        with self.assertRaisesRegex(ValueError, "Повреждён"):
            self.manage(withoutProfile=True)
        self.assertTrue(self.database.exists())

    def test_unexpected_link_or_external_db_blocks_cleanup(self):
        self.frame.unlink()
        self.frame.symlink_to(self.source)
        with self.assertRaisesRegex(ValueError, "файл партии"):
            self.manage()
        self.assertTrue(self.database.exists() and self.source.exists())
        self.library.get("campaign").item["external_database"] = str(self.database)
        with self.assertRaisesRegex(ValueError, "внешняя"):
            self.manage()

    def test_recompression_safe_replacement_and_shared_file(self):
        size = self.source.stat().st_size
        other = self.root / "backup"
        os.link(self.source, other)
        self.assertFalse(self.library.storage_info("campaign")["canCompress"])
        with self.assertRaisesRegex(ValueError, "недоступно"):
            self.manage(compress=True)
        other.unlink()
        with patch.object(storage, "_shared", return_value=False):
            self.manage(compress=True)
        self.assertLess(self.source.stat().st_size, size)
        with zstd.open(self.source, options=ZSTD_READ) as stream:
            self.assertEqual(stream.read(), self.raw)
        self.write_database(self.database, self.data)
        self.assertEqual(
            Saves(self.source, self.database, self.folder).read(2), self.data[1]
        )

    def test_rebuild_with_other_saves_does_not_publish(self):
        item = self.manage()

        def changed(dest, *_):
            self.write_database(dest / "campaign.sqlite", self.data[::-1])
            return dict(self.info)

        with (
            patch.object(library, "_build", changed),
            self.assertRaisesRegex(ValueError, "Оригиналы"),
        ):
            self.manage("restore")
        self.assertEqual(self.library.get("campaign").item, item)
        self.assertFalse(self.database.exists())

    def test_loose_save_changed_after_verification_keeps_index(self):
        source = self.root / "loose"
        for i, data in enumerate(self.data):
            put(source, f"{i}.hoi4", data)
        campaign = library.Campaign(self.folder, dict(self.info, source=str(source)))

        def edit_save():
            put(source, "1.hoi4", b"different")

        with self.assertRaisesRegex(ValueError, "изменились"):
            storage.archive(campaign, source, None, False, lambda *_: None, edit_save)
        self.assertTrue(self.database.exists() and self.pack.exists())
        self.assertFalse(campaign.item.get("archived"))

    def test_shared_base_survives_removing_one_profile(self):
        first = self.manage()
        second = self.lib / "other"
        second.mkdir()
        # This mod selects custom map files in the base layer. Keep the same
        # map selection, changing only the mod's own translations.
        put(self.mod, "localisation/replace/mod.yml", b"updated")
        item = profiles.capture(
            second,
            self.game,
            [self.mod],
            self.tokens,
            rules(self.game, [self.mod])["fingerprint"],
        )
        base, mod = profiles.paths(self.folder, first)
        other, changed = profiles.paths(second, dict(item, mods=[self.mod]))
        self.assertTrue(base.samefile(other))
        self.assertFalse(mod.samefile(changed))
        other.unlink()
        self.assertTrue(base.exists())

    def test_truncated_original_does_not_discard_backup(self):
        self.source.write_bytes(self.source.read_bytes()[:-1])
        with self.assertRaises((EOFError, tarfile.ReadError, zstd.ZstdError)):
            self.manage()
        self.assertTrue(self.database.exists() and self.pack.exists())
