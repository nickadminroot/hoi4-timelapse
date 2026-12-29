"""Only observed division stock, dated in the branch of the pocket."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.image_pockets import pocket_units
from replay.movie_armor import pocket_armor


class PocketUnits(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE frames(frame,run);
            INSERT INTO frames VALUES(1,1),(2,1),(3,1),(4,2);
            CREATE TABLE divisions(frame,unit,tag,people,template_revision);
            INSERT INTO divisions VALUES(1,17,'A',50,1),(2,17,'A',42,1),
              (1,28,'B',40,2),(2,28,'B',50,2),(3,28,'B',35,2),
              (1,5,'B',10,3),(2,5,'B',8,4),(4,5,'B',2,4);
            CREATE TABLE battalions(revision,kind,type);
            INSERT INTO battalions VALUES(1,'line','custom_armor'),(2,'line','infantry'),
              (2,'support','custom_armor'),(3,'line','anti'),(4,'line','hq_light_armor');
            CREATE TABLE stock(frame,kind,unit,model,amount_raw);
            INSERT INTO stock VALUES(1,'D',17,10,600000),(2,'D',17,11,450000),
               (1,'D',28,10,200000),(2,'D',28,11,200000),(3,'D',28,11,100000),
               (2,'D',5,30,100000),(4,'D',5,11,100000);
            CREATE TABLE designs(revision,type,creator,category);
            INSERT INTO designs VALUES(100,'light_tank_chassis','A','tank');
            CREATE TABLE models(frame,model,revision);
            INSERT INTO models VALUES(1,10,100),(2,11,100),(3,11,100),(4,11,100);
            CREATE TABLE production(frame,kind,tag,model,cost,repair,conversion);
            INSERT INTO production VALUES(1,'M','A',10,20,0,0),(2,'M','A',11,10,0,0);
        """)
        store(
            self.root / "rules.gz",
            {
                "sub_units": {
                    "custom_armor": {"need": {"custom_tank_chassis": 23}},
                    "anti": {"need": {"anti_tank_equipment": 5}},
                }
            },
        )
        self.event = {
            "frame": 1,
            "episode": {
                "type": "pocket",
                "samples": [{"frame": 1}, {"frame": 2}],
                "roster": [
                    {
                        "first": 1,
                        "id": unit,
                        "until": 3,
                        "status": "out" if unit == 28 else "lost",
                    }
                    for unit in (17, 28, 5)
                ],
            },
        }

    def test_movie_and_map_count_amphibious_and_destroyer_losses_once(self):
        self.db.executescript("""
            DELETE FROM battalions;
            INSERT INTO battalions VALUES
              (1,'line','amphibious_medium_armor'),
              (2,'support','medium_tank_destroyer_brigade'),
              (2,'line','infantry'),
              (3,'line','amphibious_medium_armor'),
              (3,'line','medium_tank_destroyer_brigade'),
              (4,'line','medium_tank_destroyer_brigade');
        """)
        store(
            self.root / "rules.gz",
            {
                "sub_units": {
                    "amphibious_medium_armor": {
                        "need": {"medium_tank_amphibious_chassis": 50}
                    },
                    "medium_tank_destroyer_brigade": {
                        "need": {"medium_tank_destroyer_chassis": 50}
                    },
                }
            },
        )
        episode = self.event["episode"]
        episode["end"] = 3
        for sample in episode["samples"]:
            sample["count"] = 3
        rows = pocket_units(self.db, self.root, 1, 3, [self.event])
        for frame in (1, 2):
            self.assertTrue(rows[frame][17]["tank"])
            self.assertTrue(rows[frame][5]["tank"])
            self.assertFalse(rows[frame][28]["tank"])
        counts = pocket_armor(self.db, self.root, {"k": episode}, 1, 3)
        self.assertEqual(counts["k"], {"samples": {1: 2, 2: 2}, "lost": 2})

    def test_issued_stock_and_same_price_on_both_saves(self):
        rows = pocket_units(self.db, self.root, 1, 4, [self.event])
        self.assertTrue(rows[1][17]["tank"])
        self.assertFalse(rows[1][28]["tank"])
        self.assertFalse(rows[1][5]["tank"])
        self.assertFalse(rows[2][5]["tank"])
        self.assertEqual(rows[1][17]["drop"], {"people": 8, "ic": 15})
        self.assertEqual(
            rows[2][17]["lost"], {"people": 42, "ic": 45, "partial": False}
        )
        self.assertEqual(rows[1][28]["drop"], {"people": 0, "ic": 0})
        self.assertEqual(rows[2][28]["drop"], {"people": 15, "ic": 10})
        self.assertNotIn("lost", rows[2][28])
        self.assertNotIn("drop", rows[1][5])  # template changed
        self.assertIsNone(rows[2][5]["lost"]["ic"])
        self.assertTrue(rows[2][5]["lost"]["partial"])

    def test_no_future_wipeout_and_no_preceding_run_prices(self):
        rows = pocket_units(self.db, self.root, 1, 2, [self.event])
        self.assertNotIn("lost", rows[2][17])
        self.assertNotIn("drop", rows[2][28])
        store(
            self.root / "meta.gz",
            {
                "events": [
                    {
                        "frame": 4,
                        "episode": {
                            "type": "pocket",
                            "samples": [{"frame": 4}],
                            "roster": [
                                {"first": 4, "id": 5, "until": 5, "status": "lost"}
                            ],
                        },
                    }
                ]
            },
        )
        rows = pocket_units(self.db, self.root, 4, 5)
        self.assertIsNone(rows[4][5]["lost"]["ic"])
