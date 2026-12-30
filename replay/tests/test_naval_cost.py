"""Synthetic fleet, dockyard, transport and sinking records across New Year."""

import gzip
import json
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.camps import CAMPS
from replay.core import ROOT, store
from replay.movie_naval import prepare
from replay.movie_stats import YEAR
from replay.naval_cost import ledger, naval_cost, ship_class

A, B = CAMPS
JAN = (5000 + 1940) * YEAR


class NavalCosts(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((ROOT / "parser/schema.sql").read_text())
        db.executemany(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,?)",
            [
                (i, JAN + h, 1, "x")
                for i, h in enumerate([-12, 12, 12, 36, 60, -12, 12], 1)
            ],
        )
        db.executescript("""
          INSERT INTO countries(frame,tag,side) SELECT frame,'T',CASE WHEN frame<3 THEN 'F:L' ELSE 'F:R' END FROM frames;
          INSERT INTO designs(revision,type,creator) VALUES
            (1,'ship_hull_light_1','T'), (2,'ship_hull_light_1','T'),
            (3,'merchant','T'), (4,'ship_hull_light_1','T'), (5,'ship_hull_light_1','T');
          INSERT INTO modules VALUES (1,'a','gun'), (1,'b','gun'), (1,'c','engine'),
            (2,'a','unrecorded'), (5,'a','gun');
          INSERT INTO models SELECT frame,11,CASE WHEN frame=5 THEN 5 ELSE 1 END FROM frames;
          INSERT INTO models SELECT frame,12,2 FROM frames;
          INSERT INTO models SELECT frame,13,3 FROM frames;
          INSERT INTO models SELECT frame,14,4 FROM frames;
          INSERT INTO models VALUES(4,99,1);
          INSERT INTO ships(frame,ship,tag,model,definition) SELECT frame,1,'T',11,'destroyer' FROM frames;
          INSERT INTO production(frame,tag,kind,line,model,speed,cost,repair,conversion) VALUES
            (1,'T','N',1,11,8,180,0,0),(1,'T','N',2,11,2,220,0,0),
            (1,'T','N',3,11,4,15,1,0),(1,'T','N',4,11,5,25,0,1),
            (1,'T','N',5,13,6,35,0,0),(1,'T','M',6,11,900,1,0,0),
            (2,'T','N',1,11,900,200,0,0), (3,'T','N',1,11,9,300,0,0);
        """)
        store(
            self.root / "rules.gz",
            {
                "equipment": {
                    "ship_hull_light_1": {"cost": 100, "cost_kind": "frame"},
                    "merchant": {
                        "archetype": "convoy",
                        "cost": 40,
                        "cost_kind": "base",
                    },
                },
                "equipment_modules": {
                    "gun": {"add_stats": {"build_cost_ic": 10}},
                    "engine": {"multiply_stats": {"build_cost_ic": 0.25}},
                },
            },
        )
        self.plan = {
            "spans": {"T": [(1, 2, A), (3, 7, B)], "L": [(1, 7, A)], "R": [(1, 7, B)]}
        }

    def movie(self, first=1, last=5):
        data = {}
        result = prepare(self.db, data, first, last, self.root, self.plan)
        self.assertIs(data["naval"], result)
        return result

    def sink(self, frame, hour, model=11, name="HMS Test"):
        self.db.execute(
            """INSERT INTO sunk_ships(frame,tag,definition,model,hours,name,battle,province)
            VALUES (?,'T','destroyer',?,?,?,0,15)""",
            (frame, model, JAN + hour, name),
        )

    def test_output_crosses_new_year_and_keeps_original_builder(self):
        first, second = self.movie().values()
        built = first["output"]
        self.assertEqual(built["classes"], {"destroyer": 10, "convoy": 6})
        self.assertEqual(built["byCountry"]["T"], built["classes"])
        self.assertEqual(built["annual"][1939]["value"], 8)
        self.assertEqual(built["annual"][1940]["countries"], {"T": 8})
        self.assertEqual(second["output"]["value"], 9)
        self.assertEqual(first["repairs"]["value"], 4)
        self.assertEqual(first["refits"]["value"], 5)
        self.assertTrue(first["refits"]["lower"])
        self.assertIsNone(second["repairs"]["value"])
        self.assertEqual(first["owned"]["value"], 0)
        self.assertEqual(second["owned"]["annual"], {})
        self.assertEqual(second["owned"]["value"], 110)
        self.assertEqual(second["lost"]["value"], 0)
        self.assertEqual(self.movie(2, 5)[A]["output"]["value"], 0)

    def test_local_revision_and_prices_never_cross_branches(self):
        # No price from repairs, conversions, non-naval lines or later dates.
        data = ledger(self.db, self.root)
        self.assertEqual(data["starts"], [1, 6])
        self.assertEqual(
            [v[3] for v in data["assets"]], [200, 200, 300, 300, 110, 150, 150]
        )
        self.assertEqual(data["assets"][2][2], "F:R")
        with self.assertRaises(ValueError):
            self.movie(4, 7)
        self.assertEqual(self.movie(6, 7)[B]["owned"]["value"], 150)

    def test_observed_class_overrides_hull_and_missing_rates_are_unknown(self):
        self.db.executescript("""
          UPDATE designs SET type='ship_hull_cruiser_1' WHERE revision=1;
          UPDATE ships SET definition='light_cruiser' WHERE frame<6;
          INSERT INTO production(frame,tag,kind,line,model,speed) VALUES
            (1,'T','N',10,11,NULL), (4,'T','N',11,11,NULL);
        """)
        first, second = self.movie().values()
        self.assertEqual(first["output"]["classes"], {"light_cruiser": 10, "convoy": 6})
        self.assertTrue(first["output"]["lower"])
        self.assertEqual(second["output"]["classes"], {"light_cruiser": 9})
        self.assertIsNone(self.movie(4, 5)[B]["output"]["value"])
        self.assertIsNone(second["convoyOwned"]["value"])

    def test_confirmed_losses_keep_peak_multiplicity_and_event_date(self):
        self.sink(1, -15)
        self.sink(2, -15)
        self.sink(2, 0)
        self.sink(2, 0)  # two indistinguishable ships
        self.sink(4, 0, 99)  # the same log reappears with renumbered models
        self.sink(4, -1, name="Late")
        self.sink(4, 35)
        self.sink(7, 0)
        data = ledger(self.db, self.root)
        self.assertEqual(
            data["countries"],
            [
                [2, "T", "F:L", {"naval": 600, "ship_count": 3}],
                [4, "T", "F:R", {"naval": 300, "ship_count": 1}],
                [7, "T", "F:R", {"naval": 150, "ship_count": 1}],
            ],
        )
        first, second = self.movie().values()
        self.assertEqual(first["lost"]["annual"][1939]["units"], 3)
        self.assertEqual(first["lost"]["annual"][1940]["value"], 0)
        self.assertEqual(second["lost"]["value"], 300)
        self.assertEqual(self.movie(2, 5)[A]["lost"]["value"], 0)
        self.assertEqual(self.movie(2, 5)[B]["lost"]["value"], 300)

    def test_transport_pool_and_monthly_peaks_separate_from_warships(self):
        self.db.executemany(
            "INSERT INTO sunk_convoys VALUES (?,'T','K',?,?)",
            [
                (1, 1940 * 12 - 1, 4),
                (2, 1940 * 12 - 1, 6),
                (2, 1940 * 12, 2),
                (3, 1940 * 12, 2),
                (4, 1940 * 12, 1),
                (5, 1940 * 12, 3),
                (7, 1940 * 12, 1),
            ],
        )
        self.db.execute(
            "INSERT INTO metrics(frame,scope,code,convoys) SELECT frame,'country','T',4 FROM frames"
        )
        first, second = self.movie().values()
        self.assertEqual(first["lost"]["value"], 0)
        self.assertTrue(
            all(
                "ship_count" not in r[3]
                for r in ledger(self.db, self.root)["countries"]
            )
        )
        self.assertEqual(first["convoyLost"]["units"], 4)
        self.assertEqual(first["convoyLost"]["annual"][1939]["value"], 70)
        self.assertEqual(first["convoyLost"]["annual"][1940]["value"], 70)
        self.assertEqual(second["convoyLost"]["value"], 35)
        self.assertEqual(second["convoyOwned"]["value"], 140)
        self.assertEqual(second["owned"]["value"], 110)
        self.assertEqual(self.movie(6, 7)[B]["convoyOwned"]["value"], 160)

    def test_convoy_start_uses_selected_date_and_membership(self):
        self.db.executescript("""
          INSERT INTO metrics(frame,scope,code,convoys) VALUES
          (1,'country','T',7),(1,'country','L',3),(1,'country','R',0),
          (3,'country','T',9),(3,'country','L',NULL),(3,'country','R',4),
          (5,'country','T',20),(5,'country','R',2);
        """)
        first, second = self.movie().values()
        self.assertEqual(first["convoyStart"], 10)
        self.assertEqual(second["convoyStart"], 0)
        first, second = self.movie(first=3).values()
        self.assertIsNone(first["convoyStart"])
        self.assertEqual(second["convoyStart"], 13)
        self.assertEqual(second["convoyOwned"]["units"], 22)

    def test_missing_modules_bare_hulls_and_missing_models_are_unpriced(self):
        self.db.executescript(
            """INSERT INTO ships(frame,ship,tag,model) VALUES (5,2,'T',12),(5,3,'T',14),(5,4,'T',88);"""
        )
        self.sink(4, 20, 12)
        self.sink(4, 20, 14, "Bare hull")
        result = self.movie()[B]
        self.assertEqual(result["owned"]["value"], 110)
        self.assertTrue(result["owned"]["lower"])
        self.assertEqual(result["owned"]["unpriced"], 3)
        self.assertEqual(result["owned"]["units"], 4)
        self.assertIsNone(result["lost"]["value"])
        self.assertEqual(result["lost"]["unpriced"], 2)
        self.assertTrue(result["lost"]["lower"])
        self.assertEqual(
            ledger(self.db, self.root)["countries"][0][-1],
            {"unpriced_naval": 2, "ship_count": 2},
        )
        (self.root / "rules.gz").unlink()
        self.assertIsNone(self.movie()[B]["owned"]["value"])
        self.assertEqual(self.movie(1, 2)[A]["owned"]["value"], 200)

    def test_legacy_read_only_response_and_unsupported_sources(self):
        self.db.executescript(
            "DROP TABLE sunk_convoys; DROP TABLE sunk_ships; DROP TABLE models; PRAGMA user_version=2;"
        )
        path = self.root / "campaign.sqlite"
        self.db.commit()
        copy = sqlite3.connect(path)
        self.db.backup(copy)
        copy.close()
        before = {f.name: f.stat().st_mtime_ns for f in self.root.iterdir()}
        data = json.loads(gzip.decompress(naval_cost(self.root, path)))
        self.assertFalse(data["lost"])
        self.assertFalse(data["convoyLost"])
        self.assertEqual(data["assets"][0][3:5], [0, 1])
        self.assertEqual(
            before, {f.name: f.stat().st_mtime_ns for f in self.root.iterdir()}
        )
        self.assertIsNone(self.movie()[B]["lost"]["value"])

    def test_hulls_and_unknown_class(self):
        self.assertEqual(ship_class("ship_hull_cruiser_submarine", [], {}), "submarine")
        self.assertEqual(
            ship_class("ship_hull_heavy_1", ["ship_armor_bc_1"], {}), "battle_cruiser"
        )
        self.assertEqual(
            ship_class("ship_hull_cruiser_2", ["ship_medium_battery_3"], {}),
            "heavy_cruiser",
        )
        self.assertEqual(ship_class("ship_hull_cruiser_2", [], {}), "cruiser")
        self.assertEqual(ship_class("mod_ship_4", [], {}), "other")
