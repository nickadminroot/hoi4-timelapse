"""Synthetic inspector replies and verified snapshot bytes only."""

import sqlite3
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from replay import legacy_overlords


class LegacyOverlords(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "recording"
        self.source.mkdir()
        self.tokens = self.root / "tokens.tsv"
        self.tokens.touch()
        self.inspector = self.root / "hoi4-inspect.exe"
        self.inspector.touch()
        self.enterContext(patch("replay.library.PARSER", self.root / "hoi4-parse.exe"))
        self.db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript(
            "CREATE TABLE frames(frame,bytes,sha256); CREATE TABLE nations(tag);"
        )
        for i in (1, 2, 3):
            raw = str(i).encode()
            (self.source / f"{i}.hoi4").write_bytes(raw)
            self.db.execute(
                "INSERT INTO frames VALUES(?,?,?)",
                (i, len(raw), sha256(raw).hexdigest()),
            )
        self.db.commit()
        self.countries = {
            "AAA": SimpleNamespace(frame=1, autonomy="colony"),
            "BBB": SimpleNamespace(frame=2, autonomy=None),
            "D01": SimpleNamespace(frame=3, autonomy="dominion"),
            "CCC": SimpleNamespace(frame=3, autonomy="colony"),
        }

    def recover(self):
        return legacy_overlords.recover(
            self.db, self.root, self.source, self.tokens, self.countries
        )

    def test_one_pass_for_last_active_frames(self):
        replies = {
            "1": """puppet = { first = "XXX" second = "AAA" }
                    puppet = { first = "XXX" second = "D01" }""",
            "3": """puppet = { second = "D01" value = 0.2 first = "YYY" }
                    puppet = { first = "YYY" second = "AAA" }
                    puppet = { first = "ZZZ" second = "CCC" }""",
        }

        def inspect(tool, path, tokens, requests):
            self.assertEqual((tool, tokens), (self.inspector, self.tokens))
            selector = "countries/*/diplomacy/active_relations/*/puppet"
            self.assertEqual(list(requests), [selector])
            return {selector: replies[path.read_text()]}

        with (
            patch.object(
                legacy_overlords,
                "_selected_saves",
                wraps=legacy_overlords._selected_saves,
            ) as saves,
            patch.object(legacy_overlords, "_inspect", side_effect=inspect) as reader,
        ):
            self.assertEqual(
                self.recover(),
                {(1, "AAA"): "XXX", (3, "D01"): "YYY", (3, "CCC"): "ZZZ"},
            )
        saves.assert_called_once_with(self.root, self.source, {1, 3})
        self.assertEqual(reader.call_count, 2)
        self.assertFalse(reader.call_args.args[1].exists())

    def test_no_inference_from_incomplete_or_conflicting_relations(self):
        text = """puppet = { first = "XXX" } puppet = { second = "AAA" }
                  guarantee = { first = "XXX" second = "AAA" }
                  puppet = { first = "CCC" second = "CCC" }
                  puppet = { first = "XXX" second = "D01" }
                  puppet = { first = "YYY" second = "D01" }"""
        with patch.object(
            legacy_overlords, "_inspect", return_value={legacy_overlords._PUPPETS: text}
        ):
            self.assertEqual(self.recover(), {})

    def test_skip_without_subjects_or_legacy_schema(self):
        with patch.object(legacy_overlords, "_selected_saves") as saves:
            self.db.execute("CREATE TABLE industry_accounts(tag)")
            self.assertEqual(self.recover(), {})
            self.db.execute("DROP TABLE industry_accounts")
            countries = self.countries
            self.countries = {"BBB": countries["BBB"]}
            self.assertEqual(self.recover(), {})
            self.countries = countries
            self.db.execute("DROP TABLE nations")
            self.assertEqual(self.recover(), {})
        saves.assert_not_called()

    def test_missing_inspector_or_unverified_save(self):
        with patch.object(legacy_overlords, "_inspect", side_effect=ValueError):
            self.assertEqual(self.recover(), {})
        with patch.object(legacy_overlords, "_inspect") as reader:
            (self.source / "1.hoi4").write_bytes(b"changed")
            self.assertEqual(self.recover(), {})
            self.inspector.unlink()
            self.assertEqual(self.recover(), {})
        reader.assert_not_called()
