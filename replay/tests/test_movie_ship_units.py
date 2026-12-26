"""Synthetic dockyard, completion and vessel records for film and static sheets."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.camps import CAMPS
from replay.core import ROOT, store
from replay.movie_naval import prepare
from replay.movie_stats import YEAR

A, B = CAMPS
JAN = (5000 + 1940) * YEAR


class MovieShipUnits(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        store(
            self.root / "rules.gz",
            {
                "equipment": {
                    "transport": {"role": "convoy", "cost_kind": "base", "cost": 47}
                }
            },
        )
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((ROOT / "parser/schema.sql").read_text())
        db.executemany(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,1,'x')",
            [(i, JAN + h) for i, h in enumerate((-24, 0, 0, 24, 48, -24, 0), 1)],
        )
        db.executescript("""
          INSERT INTO designs(revision,type,creator) VALUES
            (1,'ship_hull_light_1','T'),(2,'transport','T'),(3,'ship_hull_light_2','T');
          INSERT INTO models SELECT frame,11,1 FROM frames;
          INSERT INTO models SELECT frame,12,2 FROM frames;
          INSERT INTO models SELECT frame,13,3 FROM frames;
          INSERT INTO ships(frame,ship,tag,model,definition) SELECT frame,1,'T',11,'destroyer' FROM frames;
          INSERT INTO metrics(frame,scope,code,ships_built,convoys_built,convoys) VALUES
            (1,'country','T',20,9,101),(2,'country','T',21,11,98),
            (3,'country','T',21,12,95),(4,'country','T',22,12,800),
            (5,'country','T',22,12,0),(6,'country','T',2,1,6),(7,'country','T',2,1,4);
          INSERT INTO production(frame,tag,kind,line,model,speed,cost,repair,conversion) VALUES
            (1,'T','N',1,11,100,250,0,0),(1,'T','N',2,12,85,47,0,0),
            (2,'T','N',1,12,40,47,0,0),(3,'T','N',1,13,15,50,0,1),
            (3,'T','N',2,11,75,15,1,0),(4,'T','N',3,11,130,250,0,0),
            (6,'T','N',1,12,43,47,0,0);
          INSERT INTO ship_changes VALUES(2,'T',2,NULL,11),(4,'T',2,11,13);
          INSERT INTO ships(frame,ship,tag,model,definition) VALUES
            (2,2,'T',11,'destroyer'),(4,2,'T',13,'destroyer'),(5,2,'T',13,'destroyer');
        """)
        self.plan = {"spans": {"T": [(1, 2, A), (3, 7, B)]}}

    def movie(self, first=1, last=5):
        return prepare(self.db, {}, first, last, self.root, self.plan)

    def test_baselines_duplicates_switches_refits_and_incomplete_orders(self):
        a, b = self.movie().values()
        built = a["output"]
        self.assertEqual(built["value"], 185)
        self.assertEqual(built["countryUnits"], {"T": {"units": 4}})
        self.assertEqual(
            built["classUnits"], {"destroyer": {"units": 1}, "convoy": {"units": 3}}
        )
        self.assertEqual(built["annual"][1939]["units"], 4)
        self.assertNotIn("unitsEstimated", built)
        self.assertEqual(b["output"]["annual"][1940]["units"], 0)
        self.assertEqual(b["output"]["value"], 130)
        self.assertEqual(b["repairs"]["value"], 75)
        self.assertEqual(b["refits"]["value"], 15)
        self.assertNotIn("units", b["refits"])
        self.assertEqual(b["owned"]["units"], 2)
        self.assertEqual(self.movie(3, 5)[B]["output"]["units"], 0)
        self.assertEqual(self.movie(6, 7)[B]["output"]["units"], 0)

    def test_unpriced_ships_keep_exact_class_country_and_loss_counts(self):
        self.db.execute(
            "INSERT INTO sunk_ships(frame,tag,model,definition,hours) VALUES(5,'T',13,'destroyer',?)",
            (JAN + 42,),
        )
        b = self.movie()[B]
        self.assertTrue(b["owned"]["lower"])
        self.assertEqual(b["owned"]["classUnits"]["destroyer"], {"units": 2})
        self.assertEqual(b["owned"]["countryUnits"]["T"], {"units": 2})
        lost = b["lost"]["annual"][1940]
        self.assertIsNone(lost["value"])
        self.assertEqual(lost["units"], 1)
        self.assertNotIn("unitsLower", lost)
        self.assertEqual(lost["classUnits"]["destroyer"], {"units": 1})

    def test_missing_or_reset_counters_never_make_a_zero_or_a_new_baseline(self):
        self.db.execute("UPDATE metrics SET convoys_built=1 WHERE frame=2")
        built = self.movie(1, 2)[A]["output"]
        self.assertEqual(built["units"], 1)
        self.assertTrue(built["unitsLower"])
        self.assertNotIn("units", built["classUnits"]["convoy"])
        self.assertEqual(built["classUnits"]["destroyer"], {"units": 1})
        self.db.executescript(
            "DROP TABLE ship_changes; DELETE FROM metrics WHERE frame=1;"
        )
        built = self.movie(1, 2)[A]["output"]
        self.assertEqual(built["value"], 185)
        self.assertNotIn("units", built)
        self.assertNotIn("units", built["annual"][1939])

    def test_observation_without_report_is_estimated_and_unrelated_grant_excluded(self):
        self.db.executescript("""
           UPDATE metrics SET ships_built=NULL;
           INSERT INTO ship_changes VALUES(2,'T',9,NULL,99);
           INSERT INTO ships(frame,ship,tag,model,definition) VALUES(2,9,'T',99,'carrier');
        """)
        built = self.movie(1, 2)[A]["output"]
        self.assertEqual(built["units"], 3)
        self.assertTrue(built["unitsEstimated"])
        self.assertTrue(built["classUnits"]["destroyer"]["unitsEstimated"])
        self.assertEqual(built["classUnits"]["convoy"], {"units": 2})
        self.assertNotIn("carrier", built["classUnits"])

    def test_gap_across_new_year_preserves_integer_completions_and_flags_dates(self):
        self.db.execute("UPDATE frames SET hours=hours+12 WHERE frame IN (2,3)")
        built = self.movie(1, 2)[A]["output"]
        self.assertEqual(built["units"], 3)
        self.assertNotIn("unitsEstimated", built)
        self.assertEqual([m.get("units") for m in built["annual"].values()], [None, 3])
        self.assertTrue(all(m["unitsEstimated"] for m in built["annual"].values()))

    def test_missing_pool_and_raw_report_are_not_zeroes(self):
        self.db.executescript("""
           INSERT INTO reports(frame,tag,kind,category,total) VALUES (2,'T','equipment','convoy',11);
           UPDATE metrics SET convoys_built=0 WHERE frame=1;
           UPDATE metrics SET convoys=NULL WHERE frame=5;
        """)
        a, b = self.movie().values()
        self.assertNotIn("units", a["output"]["classUnits"]["convoy"])
        self.assertNotIn("units", b["convoyOwned"])
        self.db.execute("UPDATE metrics SET convoys=0 WHERE frame=5")
        self.assertEqual(self.movie()[B]["convoyOwned"]["units"], 0)
