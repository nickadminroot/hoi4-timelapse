"""One-click library export with synthetic campaigns, no Chromium or game files."""

import json
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import image_report, library


class LibraryReport(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(Path, "home", return_value=self.home))
        self.enterContext(patch.object(library, "ensure_built"))
        self.enterContext(patch("builtins.print"))
        self.folder = self.home / "example"
        self.folder.mkdir()
        (self.folder / "campaign.json").write_text(
            json.dumps(
                {
                    "id": "example",
                    "title": "../../game",
                    "created": "2026",
                    "source": "no-recording",
                }
            )
        )
        db = sqlite3.connect(self.folder / "campaign.sqlite")
        self.addCleanup(db.close)
        db.executescript("""
            PRAGMA user_version=9;
            CREATE TABLE frames(frame INTEGER PRIMARY KEY, run,hours);
            INSERT INTO frames VALUES (1,1,0),(2,1,24),(3,2,0),(4,2,24),(5,3,0),(6,3,24),(7,4,0);
            CREATE TABLE wars(frame,a,b,start_hours,casualties_a,casualties_b);
            INSERT INTO wars VALUES (4,'A','B',0,12,3),(6,'X','Y',0,57,23);
            CREATE TABLE output_rates(frame,tag,kind,speed);
            INSERT INTO output_rates VALUES (3,'B','M',20),(5,'X','M',200);
        """)
        self.lib = library.Library(self.home)
        self.params = {
            "id": "example",
            "language": "en",
            "title": "bad",
            "camps": "Y",
            "output": "bad",
            "plan": "bad",
        }
        self.plans = []

    def render(self, folder, script, destination, progress):
        self.assertEqual(folder, self.folder)
        self.assertEqual(self.lib.job["action"], "images")
        with self.lib.reading("example") as item:
            self.assertIsNotNone(item)
        self.plans.append(json.loads(script.read_text()))
        destination.mkdir(parents=True)
        (destination / "page.png").touch()
        progress()
        return 1

    def test_after_import_without_preferences(self):
        with patch.object(image_report, "_render", self.render):
            self.lib.manage("images", self.params, background=False)
        self.assertEqual(
            [(p["scene"], p["camps"]) for p in self.plans],
            [({"from": 3, "to": 4}, "B"), ({"from": 5, "to": 6}, "X")],
        )
        self.assertTrue(all(p["language"] == "en" and p["quick"] for p in self.plans))
        self.assertTrue(all("playerCountries" not in p for p in self.plans))
        self.assertFalse((self.folder / "camps.json").exists())
        job = self.lib.listing()["job"]
        self.assertEqual((job["done"], job["total"], job["status"]), (2, 2, "done"))
        output = Path(job["output"])
        self.assertEqual(output.parent, self.home / "Documents/Chronos/Отчёты")
        self.assertEqual(len(list(output.glob("*/page.png"))), 2)

    def test_preserve_explicit_preference_and_no_half_report(self):
        self.lib.set_camps(self.lib.get("example"), "A")

        def fail(*args):
            self.render(*args)
            if len(self.plans) == 2:
                raise RuntimeError("interrupted")
            return 1

        with (
            patch.object(image_report, "_render", fail),
            self.assertRaises(RuntimeError),
        ):
            self.lib.manage("images", self.params, background=False)
        self.assertEqual([p["camps"] for p in self.plans], ["A", "X"])
        self.assertEqual(self.lib.job["status"], "error")
        self.assertEqual(list((self.home / "Documents/Chronos/Отчёты").iterdir()), [])
        self.assertEqual(json.loads((self.folder / "camps.json").read_text()), "A")

    def test_refuse_unknown_archived_or_invalid_language(self):
        for request in ({"id": "unknown"}, {"id": "example", "language": "bad"}):
            with self.assertRaises(ValueError):
                self.lib.manage("images", request, background=False)
        self.lib.get("example").item["archived"] = True
        with self.assertRaises(ValueError):
            self.lib.manage("images", self.params, background=False)
