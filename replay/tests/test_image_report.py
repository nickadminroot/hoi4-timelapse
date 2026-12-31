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
        for plan in self.plans:
            self.assertEqual(
                [p.get("compare") for p in plan["finale"]].count("lendLease"), 1
            )
        self.assertTrue(all("playerCountries" not in p for p in self.plans))
        self.assertFalse((self.folder / "camps.json").exists())
        job = self.lib.listing()["job"]
        self.assertEqual((job["done"], job["total"], job["status"]), (2, 2, "done"))
        output = Path(job["output"])
        self.assertEqual(output.parent, self.home / "Documents/Chronos/Отчёты")
        self.assertEqual(len(list(output.glob("*/page.png"))), 2)

    def test_quick_four_leaders_and_three_navies_use_original_codes(self):
        tags = ["ENG", "ITA", "SOV", "GER", "JAP"]
        plan = {
            "groups": [{"leader": t, "code": f"F:M{i}"} for i, t in enumerate(tags, 1)],
            "actors": tags,
            "spans": {t: [[1, 3, f"F:M{i}"]] for i, t in enumerate(tags, 1)},
            "navy": {"F:M2": {}, "F:M4": {}},
        }
        with patch.object(image_report, "camps", return_value=plan):
            chapters = image_report.multi_finale(self.folder, 1, 3, [])
            self.assertEqual(
                [p["side"] for p in chapters if "side" in p],
                ["F:M4", "F:M1", "F:M3", "F:M5"],
            )
            navy = next(p for p in chapters if p.get("compare") == "naval")
            self.assertEqual(navy["navalSides"], ["F:M1", "F:M4", "F:M5"])
            plan["groups"][0]["leader"] = "USA"
            chapters = image_report.multi_finale(self.folder, 1, 3, [])
            navy = next(p for p in chapters if p.get("compare") == "naval")
            self.assertEqual(navy["navalSides"], ["F:M1", "F:M4", "F:M5"])
            self.assertEqual(chapters[2]["title"], "USA")
        subset = image_report.report_camps(plan, 1, 3)
        self.assertEqual(subset["spans"]["ITA"], [])
        self.assertEqual(list(subset["navy"]), ["F:M4"])
        self.assertEqual(plan["spans"]["ITA"], [[1, 3, "F:M2"]])
        plan["spans"]["JAP"] = [[4, 5, "F:M5"]]
        self.assertIs(image_report.report_camps(plan, 1, 3), plan)

    def test_multi_keeps_only_active_groups_on_each_rollback(self):
        campaign = self.lib.get("example")
        self.lib.set_camps(campaign, "multi")
        db = sqlite3.connect(campaign.database)
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE countries(frame,tag,side,original,fighting,cosmetic);
            CREATE TABLE nations(frame,tag,autonomy,ruling_party);
            CREATE TABLE sunk_ships(frame,hours,tag,killer_tag);
            CREATE TABLE sunk_convoys(frame,month,owner,convoys);
            INSERT INTO wars VALUES (4,'A','C',0,2,1),(4,'B','C',0,1,2);
            INSERT INTO countries
                SELECT frame,t,t,t,1,'' FROM frames
                CROSS JOIN (SELECT 'A' AS t UNION SELECT 'B' UNION SELECT 'C')
                WHERE run=2;
            INSERT INTO countries
                SELECT frame,t,t,t,1,'' FROM frames
                CROSS JOIN (SELECT 'X' AS t UNION SELECT 'Y') WHERE run=3;
        """)
        with patch.object(image_report, "_render", self.render):
            self.lib.manage("images", self.params, background=False)
        self.assertEqual([p["camps"] for p in self.plans], ["multi", "multi"])
        self.assertEqual([p["scene"]["from"] for p in self.plans], [3, 5])
        for plan, leaders in zip(self.plans, ["BAC", "XY"]):
            chapters = plan["finale"]
            self.assertEqual(chapters[0]["compare"], "camps")
            self.assertEqual(
                [p["title"] for p in chapters if "side" in p], list(leaders)
            )
            self.assertEqual(
                [p.get("compare") for p in chapters[1 + len(leaders) :]],
                [
                    "lendLease",
                    None,
                    "naval",
                    "industry",
                    "bombing",
                    "construction",
                    "resources",
                    "trade",
                    "fuel",
                    "frontHistory",
                    "designs",
                    "honours",
                ],
            )
        # The strongest producer is on the last branch. Never renumber the
        # first branch's sheets to start at M1, or mix in the other branch.
        self.assertEqual(
            image_report.multi_finale(campaign.database, 3, 4, None),
            self.plans[0]["finale"],
        )
        self.assertEqual(self.plans[0]["finale"][1]["side"], "F:M2")
        self.assertEqual(self.plans[1]["finale"][1]["side"], "F:M1")
        self.assertEqual(
            {p["side"] for plan in self.plans for p in plan["finale"] if "side" in p},
            {f"F:M{i}" for i in range(1, 6)},
        )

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
