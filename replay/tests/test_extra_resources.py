"""Synthetic originals, real digest verification and simulated inspector replies."""

import sqlite3
import unittest
from contextlib import nullcontext
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import extra_resources as extra

_RAIL = """
railway_gun_lines = { id = { id = 1 } requested_factories = 4 }
railway_gun_lines = {
    id = { id = 1 } requested_factories = 8 active_factories = 2
    resources = {
        { resource = steel amount = 1.25000 need = 0.75000 }
        { resource = tungsten amount = 0.00000 need = 2.00000 }
        {}
    }
}
railway_gun_lines = {
    resources = { { resource = steel amount = 0 need = 0 } }
    queued_factories = 5
}
"""
_REFIT = """
ship_refit_lines = {
    requested_factories = 150
    resources = { { resource = steel amount = 99.00000 need = 0.00000 } }
    active_factories = 99
}
ship_refit_lines = {
    active_factories = 3
    resources = { { resource = "mod_material" need = 3 } }
}
"""


class ExtraResources(unittest.TestCase):
    def setUp(self):
        temp = Path(self.enterContext(TemporaryDirectory()))
        self.root = temp / "campaign"
        self.source = self.root / "recording"
        self.source.mkdir(parents=True)
        (self.root / "campaign.json").write_text("{}")
        self.db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE frames(frame INTEGER,bytes INTEGER,sha256 TEXT)")
        for i in (1, 2, 3):
            raw = str(i).encode()
            (self.source / f"{i}.hoi4").write_bytes(raw)
            self.db.execute(
                "INSERT INTO frames VALUES(?,?,?)",
                (i, len(raw), sha256(raw).hexdigest()),
            )
        self.db.commit()
        (temp / "hoi4-inspect.exe").touch()
        self.enterContext(patch("replay.library.PARSER", temp / "hoi4-parse.exe"))
        self.enterContext(
            patch(
                "replay.library._dictionary",
                return_value=nullcontext(temp / "tokens.tsv"),
            )
        )
        self.cache = temp / "cache"
        self.enterContext(patch.object(extra, "cache_dir", return_value=self.cache))
        self.reader = self.enterContext(
            patch.object(extra, "_inspect", side_effect=self.inspect)
        )

    def inspect(self, tool, path, tokens, requests):
        self.assertIn(path.read_text(), ("1", "2", "3"))
        replies = {
            "countries/AAA/production/railway_gun_lines": _RAIL,
            "countries/AAA/production/ship_refit_lines": _REFIT,
            "countries/BBB/production/ship_refit_lines": _REFIT,
        }
        return {key: replies.get(key, "") for key in requests}

    def recover(self, *wanted):
        return extra.recover(self.db, self.root, set(wanted))

    def test_order_is_per_country_and_kind_including_inactive_lines(self):
        rows = self.recover((1, "AAA"), (1, "BBB"))
        self.assertEqual(
            rows,
            [
                (1, "AAA", "M", 2, 2, "steel", 1.25, 0.75),
                (1, "AAA", "M", 2, 2, "tungsten", 0.0, 2.0),
                (1, "AAA", "M", 3, 0, "steel", 0.0, 0.0),
                (1, "AAA", "N", 1, 99, "steel", 99.0, 0.0),
                (1, "AAA", "N", 2, 3, "mod_material", 0.0, 3.0),
                (1, "BBB", "N", 1, 99, "steel", 99.0, 0.0),
                (1, "BBB", "N", 2, 3, "mod_material", 0.0, 3.0),
            ],
        )
        self.reader.assert_called_once()
        for key in self.reader.call_args.args[-1]:
            self.assertIn(key.split("/")[-1], {"railway_gun_lines", "ship_refit_lines"})
        self.assertFalse(self.reader.call_args.args[1].exists())

    def test_cache_shares_subsets_and_only_visits_missing_frames(self):
        before = set(self.root.iterdir())
        with patch.object(
            extra, "_selected_saves", wraps=extra._selected_saves
        ) as saves:
            rows = self.recover((1, "AAA"), (3, "CCC"))
            saves.assert_called_once_with(self.root, self.source, {1, 3})
            self.assertEqual(self.recover((1, "AAA")), rows)
            self.assertEqual(self.recover((3, "CCC")), [])
            self.assertEqual(saves.call_count, 1)
            self.assertEqual(self.recover((1, "AAA"), (2, "BBB"))[: len(rows)], rows)
            saves.assert_called_with(self.root, self.source, {2})
        self.assertEqual(set(self.root.iterdir()), before)
        self.assertEqual(len(list(self.cache.iterdir())), 1)

    def test_rejects_wrong_source_bytes_and_wrong_recorded_size(self):
        self.assertTrue(self.recover((1, "AAA")))
        (self.source / "2.hoi4").write_bytes(b"x")
        self.assertEqual(self.recover((2, "AAA")), [])
        self.db.execute("UPDATE frames SET bytes=2 WHERE frame=1")
        self.db.commit()
        self.assertEqual(self.recover((1, "AAA")), [])
        self.db.execute(
            "UPDATE frames SET bytes=1,sha256=? WHERE frame=1",
            (sha256(b"y").hexdigest(),),
        )
        self.db.commit()
        self.assertEqual(self.recover((1, "AAA")), [])
        self.reader.assert_called_once()

    def test_damaged_cache_is_replaced_using_verified_originals(self):
        expected = self.recover((1, "AAA"))
        (path,) = self.cache.iterdir()
        path.write_bytes(path.read_bytes()[:-8])
        self.assertEqual(self.recover((1, "AAA")), expected)
        self.assertEqual(self.recover((1, "AAA")), expected)
        self.assertEqual(self.reader.call_count, 2)

    def test_empty_requests_and_current_imports_need_no_archive(self):
        self.assertEqual(self.recover(), [])
        self.db.execute("CREATE TABLE extra_line_resources(frame INTEGER)")
        self.assertEqual(self.recover((1, "AAA")), [])
        self.reader.assert_not_called()

    def test_truncated_inspection_is_not_cached(self):
        self.reader.side_effect = None
        self.reader.return_value = {
            "countries/AAA/production/ship_refit_lines": _REFIT + "...\n"
        }
        self.assertEqual(self.recover((1, "AAA")), [])
        self.reader.side_effect = self.inspect
        self.assertTrue(self.recover((1, "AAA")))
