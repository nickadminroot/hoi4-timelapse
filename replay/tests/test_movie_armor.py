"""The movie follows dated division templates, including inferred wipeouts."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.movie_armor import pocket_armor, tank_battalion


class MovieArmor(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE divisions(frame,unit,template_revision);
            CREATE TABLE battalions(revision,kind,type);
            INSERT INTO battalions VALUES(1,'line','mod_tanks'),(1,'line','armor'),
              (2,'line','infantry'),(2,'support','armor'),(3,'line','mod_tanks');
            INSERT INTO divisions VALUES(1,10,1),(2,10,2),
              (1,20,2),(2,20,3),(3,20,2),
              (2,30,2),(3,30,1),(4,30,2),(3,40,3);
        """)
        store(
            self.root / "rules.gz",
            {"sub_units": {"mod_tanks": {"need": {"medium_tank_chassis": 30}}}},
        )
        self.ep = {
            "end": 4,
            "samples": [
                {"frame": 1, "count": 2},
                {"frame": 2, "count": 3},
                {"frame": 3, "count": 1},
            ],
            "roster": [
                {"id": 10, "first": 1, "until": 3, "status": "lost"},
                {"id": 20, "first": 1, "until": 3, "status": "out"},
                {"id": 30, "first": 2, "until": 3, "status": "out"},
                {"id": 40, "first": 3, "until": 4, "status": "lost"},
            ],
        }

    def test_line_equipment_and_fallback_names(self):
        profiles = {
            "hq_armor": {"need": {"light_tank_chassis": 1}},
            "anti_tank": {"need": {"anti_tank_equipment": 8}},
            "foot_armor": {"need": {"heavy_tank_equipment": 0, "rifles": 10}},
            "custom": {"need": {"infantry_equipment": 3, "medium_tank_equipment": 1}},
        }
        self.assertTrue(tank_battalion("custom", profiles))
        self.assertTrue(tank_battalion("light_armor", profiles))
        for name in ("hq_armor", "anti_tank", "foot_armor", "infantry"):
            self.assertFalse(tank_battalion(name, profiles))

    def counts(self, first=1, last=4):
        return pocket_armor(self.db, self.root, {"k": self.ep}, first, last)["k"]

    def test_membership_revisions_departures_and_duplicate_ids(self):
        self.ep["roster"].append(self.ep["roster"][-1].copy())
        self.assertEqual(
            self.counts(), {"samples": {1: 1, 2: 1, 3: 1}, "lost": 1, "out": 1}
        )
        self.assertEqual(self.counts(3, 4), {"samples": {3: 1}, "lost": 1, "out": 1})
        self.assertEqual(self.counts(1, 3), {"samples": {1: 1, 2: 1, 3: 1}})
        self.ep["end"] = None
        self.assertEqual(self.counts(), {"samples": {1: 1, 2: 1, 3: 1}, "lostAt": [4]})

    def test_open_pocket_counts_only_lost_tanks_by_observation(self):
        self.ep["end"] = None
        self.ep["roster"][1].update(status="lost")  # Tank in the last save before exit
        self.ep["roster"][2].update(status="inside", until=None)
        self.assertNotIn("lostAt", self.counts(last=2))
        self.assertEqual(self.counts(last=3)["lostAt"], [3])
        self.assertEqual(self.counts(first=4)["lostAt"], [3, 4])
        self.assertNotIn("lost", self.counts())

    def test_escape_uses_the_first_save_outside_even_when_templates_change(self):
        self.db.execute(
            "UPDATE divisions SET template_revision=1 WHERE frame=3 AND unit=20"
        )
        self.assertEqual(self.counts()["out"], 2)
        self.db.execute(
            "UPDATE divisions SET template_revision=2 WHERE frame=3 AND unit IN (20,30)"
        )
        self.assertNotIn("out", self.counts())

    def test_result_only_pocket_on_first_save_of_scene(self):
        self.ep["samples"] = [{"frame": 4, "count": 0}]
        self.ep["roster"] = self.ep["roster"][-1:]
        self.assertEqual(self.counts(4, 4), {"samples": {}, "lost": 1})

    def test_a_returning_unit_does_not_inflate_a_smaller_observation(self):
        self.ep["samples"][0]["count"] = 1
        self.assertNotIn(1, self.counts()["samples"])
