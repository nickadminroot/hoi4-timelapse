"""Synthetic save observations with known prices, geography and repeated reports."""

import gzip
import json
import sqlite3
import unittest
from collections import defaultdict
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.loss_cost import ledger, replacement
from replay.movie_matchups import matchups
from replay.movie_stock import front_stock, inventory


def frame(_):
    return {
        "nations": {"A": ["west"], "B": ["east"]},
        "fronts": [
            {"id": 1, "track": 41, "a": "west", "b": "east", "edges": [[1, 5, 6]]},
            {"id": 2, "track": 42, "a": "west", "b": "east", "edges": [[2, 7, 8]]},
        ],
        "stacks": [
            [5, "A", "west", 1, 1, 100, 100, 2, 0, 0, 0, 0, 0, 12],
            [7, "A", "west", 2, 1, 100, 100, 6, 0, 0, 0, 0, 0, 12],
            [10, "A", "west", 2, 1, 200, 200, 0, 0, 0, 0, 0, 0, 1500],
        ],
    }


class LossTest(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.execute("PRAGMA user_version=6")
        db.executemany(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,1)",
            [(1, 0, 1), (2, 24, 1), (3, 48, 1), (4, 0, 2), (5, 24, 2)],
        )
        for rev, name, category, cost in [
            (1, "infantry_equipment_1", "other", 2),
            (2, "tank_chassis", "tank", 15),
            (3, "airframe", "aircraft", 40),
            (4, "airframe", "aircraft", 10),
        ]:
            db.execute(
                "INSERT INTO designs(revision,type,category,creator) VALUES(?,?,?,'A')",
                (rev, name, category),
            )
            db.executemany(
                "INSERT INTO models VALUES(?,?,?)",
                [(i, i * 10 + rev, rev) for i in range(1, 6)],
            )
            db.execute(
                "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(1,'A','M',?,?,?,0,0)",
                (rev, 10 + rev, cost),
            )
        self.rules = {
            "equipment": {
                "motorized_equipment_1": {
                    "archetype": "motorized_equipment",
                    "cost_kind": "base",
                    "cost": 4,
                }
            }
        }

    def values(self):
        res = ledger(self.db, self.rules, {"zone": {"5": 6, "7": 6}}, frame)
        countries = {(i, tag): v for i, tag, _, v in res["countries"]}
        fronts = {(i, t, side): v for i, t, side, v in res["fronts"]}
        return countries, fronts

    def test_front_inventory_uses_combat_side_range_and_price_history(self):
        db = self.db
        db.executemany(
            """INSERT INTO units(frame,kind,unit,tag,side,front,distance_px)
               VALUES(?,?,?,'A',?,?,?)""",
            [
                (2, "D", 1, "east", 1, 500),  # exactly 1,000 km
                (2, "D", 2, "east", 1, 500.01),
                (2, "D", 3, "west", 2, 3),
                (2, "D", 4, "west", None, None),
                (2, "W", 1, "east", 1, 10),
                (5, "D", 1, "east", 1, 0),
            ],
        )
        db.executemany(
            "INSERT INTO stock VALUES(?,?,?,?,?,?)",
            [
                (2, "D", 1, 0, 22, 250000),
                (2, "D", 1, 1, 21, 106000),
                (2, "D", 2, 0, 22, 100000),
                (2, "D", 3, 0, 99, 25000),
                (2, "D", 4, 0, 21, 300000),
                (2, "W", 1, 0, 23, 100000),
                (5, "D", 1, 0, 52, 100000),
            ],
        )
        db.execute("INSERT INTO stockpiles VALUES(2,'A',21,100000,0)")
        db.execute("INSERT INTO deployment_stock VALUES(2,'A',21,100000)")
        values = inventory(
            db, self.rules, 2, lambda i: frame(i)["fronts"] if i > 1 else []
        )
        self.assertNotIn(1, values[41])
        self.assertEqual(
            values[41][2],
            {"west": [0] * 10, "east": [39.62, 0, 0, 0, 37.5, 0, 40, 0, 0, 2.5]},
        )
        self.assertEqual(
            values[42][2], {"west": [0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0], "east": [0] * 10}
        )
        # The tank design has no price yet on the new timeline.
        self.assertEqual(values[41][5]["east"], [0, 1, 0, 0, 0, 1, 0, 0, 0, 1])

    def test_movie_front_stock_uses_archived_rules_and_caches_the_original_sides(self):
        db = self.db
        db.execute("DELETE FROM production")
        db.execute(
            "INSERT INTO units(frame,kind,unit,tag,side,front) VALUES(2,'D',1,'A','east',1)"
        )
        db.execute("INSERT INTO stock VALUES(2,'D',1,0,21,80000)")
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            store(folder / "meta.gz", {"scale": 2})
            store(
                folder / "rules.gz",
                {
                    "equipment": {
                        "infantry_equipment_1": {"cost_kind": "base", "cost": 3}
                    }
                },
            )
            (folder / "frames").mkdir()
            for i in range(1, 6):
                store(folder / "frames" / f"{i}.gz", frame(i))
            original = json.loads(json.dumps(front_stock(db, folder)))
            self.assertEqual(
                original["41"]["2"]["east"], [2.4, 0, 0, 0, 0, 0, 0, 0, 0, 0]
            )
            self.assertEqual(front_stock(None, folder), original)

    def test_report_duplicates_equipment_log_and_unique_opponent(self):
        db = self.db
        for i, b in [(2, 0), (2, 1), (3, 0)]:
            db.execute(
                "INSERT INTO battles(frame,battle,hours,province) VALUES(?,?,22,5)",
                (i, b),
            )
            for side, tag in enumerate(("A", "B")):
                db.execute(
                    "INSERT INTO battle_sides VALUES(?,?,?,1,10,0)", (i, b, side)
                )
                db.execute(
                    "INSERT INTO battle_countries VALUES(?,?,?,?)", (i, b, side, tag)
                )
                db.execute(
                    "INSERT INTO battle_equipment VALUES(?,?,?,0,21,300000)",
                    (i, b, side),
                )
            db.execute("INSERT INTO battle_equipment VALUES(?,?,0,1,21,100000)", (i, b))
        db.execute(
            "INSERT INTO equipment_log VALUES (2,'A',8,'equipment',0,0,21,300000)"
        )
        db.execute("INSERT INTO loss_changes VALUES (2,'A',8,0,0,21,300000)")
        countries, fronts = self.values()
        self.assertEqual(len(countries), 2)
        self.assertEqual(countries[2, "A"]["ground"], 6)
        self.assertEqual(countries[2, "A"]["recovered"], 2)
        self.assertEqual(countries[2, "B"]["battle"], 6)
        self.assertEqual(fronts[2, 41, "west"]["ground"], 6)
        self.assertEqual(fronts[2, 41, "east"]["ground"], 6)
        self.assertNotIn((2, 42, "west"), fronts)

    def test_matchups_reject_partial_prices_mixed_sides_and_cross_branch_totals(self):
        db = self.db
        for b in range(4):
            db.execute(
                "INSERT INTO battles(frame,battle,hours,province) VALUES(2,?,?,5)",
                (b, 21 if b < 2 else 22),
            )
            for side, tag in enumerate(("B", "A")):
                db.execute("INSERT INTO battle_sides VALUES(2,?,?,1,10,0)", (b, side))
                db.execute(
                    "INSERT INTO battle_countries VALUES(2,?,?,?)", (b, side, tag)
                )
            # The first two are copies. Ignore recovered gear and aircraft.
            db.executemany(
                "INSERT INTO battle_equipment VALUES(2,?,?,?,?,100000)",
                [(b, 0, 0, 21), (b, 1, 0, 22), (b, 0, 1, 22), (b, 0, 0, 23)],
            )
        db.execute("INSERT INTO battle_countries VALUES(2,2,1,'C')")
        db.execute("INSERT INTO battle_equipment VALUES(2,3,0,0,99,1)")
        self.assertEqual(
            matchups(db, self.rules, 1, 3),
            [{"reports": 1, "unpriced": 1, "ground_ic": {"A": 15, "B": 2}}],
        )
        self.assertEqual(matchups(db, self.rules, 2, 3), [])
        with self.assertRaises(ValueError):
            matchups(db, self.rules, 2, 4)

    def test_all_causes_original_precision_and_units_outside_the_front(self):
        self.db.executemany(
            "INSERT INTO loss_changes VALUES (?, 'A', 1, ?, 0, ?, ?)",
            [
                (2, 1, 21, 400000),
                (2, 2, 22, 400000),
                (2, 3, 22, 200000),
                (2, 1, 22, -100000),
                (2, 0, 23, 300000),
            ],
        )
        self.db.executemany(
            "INSERT INTO supply_log VALUES(2,'A','trucks_attrition',0,?,?,0)",
            [(29, 100000), (0, 25000)],
        )
        countries, fronts = self.values()
        n = countries[2, "A"]
        self.assertEqual(n["ground"], 99)
        self.assertEqual(n["logistics"], 1)
        self.assertEqual(n["training"], 30)
        self.assertEqual(fronts[2, 41, "west"]["combat_wear"], 15)
        self.assertEqual(fronts[2, 42, "west"]["combat_wear"], 45)
        self.assertEqual(fronts[2, 42, "west"]["wear"], 2)
        self.assertNotIn("training", fronts[2, 42, "west"])

    def test_only_own_air_losses_weighted_by_region_and_counted_once(self):
        db = self.db
        for uid, zone in [(1, 6), (2, 10)]:
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag,role) VALUES(2,'W',?,'A','fighter')",
                (uid,),
            )
            db.execute(
                "INSERT INTO air_missions(frame,tag,unit,region) VALUES(2,'A',?,?)",
                (uid, zone),
            )
        db.executemany(
            "INSERT INTO stock VALUES(2,'W',?,?,?,?)",
            [(1, 0, 23, 300000), (1, 1, 24, 100000), (2, 0, 24, 10000000)],
        )
        for side in ("own", "enemy"):
            db.execute(
                "INSERT INTO air_losses VALUES(2,'A',6,?,'fighter',4,2,1,1,0,0,0)",
                (side,),
            )
        db.execute("INSERT INTO air_gaps VALUES(3,'A',6,'missing')")
        countries, fronts = self.values()
        self.assertEqual(countries[2, "A"]["aircraft"], 4)
        self.assertEqual(fronts[2, 41, "west"]["aircraft"], 2)
        self.assertEqual(fronts[2, 42, "west"]["aircraft"], 2)
        self.assertEqual(countries[2, "A"]["air"], 130)
        self.assertEqual(countries[2, "A"]["accident"], 32.5)
        self.assertEqual(fronts[2, 41, "west"]["fighter"], 65)
        self.assertEqual(fronts[2, 42, "west"]["dogfight"], 32.5)
        self.assertTrue(fronts[3, 42, "west"]["air_gap"])

    def test_aircraft_without_prices_are_still_counted(self):
        db = self.db
        db.execute("DELETE FROM production")
        db.execute("INSERT INTO units(frame,kind,unit,tag) VALUES(2,'W',1,'A')")
        db.execute("INSERT INTO stock VALUES(2,'W',1,0,99,300000)")
        db.execute("INSERT INTO stockpiles VALUES(2,'A',23,400000,0)")
        db.execute(
            "INSERT INTO air_losses VALUES(2,'A',6,'own','fighter',5,3,1,1,0,0,0)"
        )
        result = ledger(db, self.rules, {}, frame)
        self.assertEqual(result["assets"], [(2, "A", "west", 0, 0, 7, 7)])
        self.assertEqual(result["countries"][0][-1], {"aircraft": 5, "unpriced_air": 5})

    def test_deployment_includes_current_holdings_and_only_positive_warehouse_stock(
        self,
    ):
        db = self.db
        for kind in ("W", "D"):
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag) VALUES(2,?,1,'A')", (kind,)
            )
        db.executemany(
            "INSERT INTO stock VALUES (2,?,1,0,?,?)",
            [("D", 22, 250000), ("W", 23, 300000)],
        )
        db.executemany(
            "INSERT INTO stockpiles VALUES (2,'A',?,?,?)",
            [
                (21, 50000, 600000),
                (22, -400000, 0),
                (23, 0, 400000),
                (24, 200000, 0),
                (99, 200000, 0),
            ],
        )
        result = ledger(db, self.rules, {}, frame)
        self.assertTrue(result["stores"])
        self.assertEqual(result["assets"], [(2, "A", "west", 38.5, 140, 2, 5)])
        self.assertEqual(result["countries"], [])
        db.execute("DROP TABLE stockpiles")
        result = ledger(db, self.rules, {}, frame)
        self.assertFalse(result["stores"])
        self.assertEqual(result["assets"], [(2, "A", "west", 37.5, 120, 0, 3)])

    def test_warehouse_to_queue_to_division_and_warehouse_to_wing(self):
        db = self.db
        db.executemany(
            "INSERT INTO stockpiles VALUES (?, 'A', ?,100000,0)", [(1, 12), (1, 13)]
        )
        db.execute("INSERT INTO deployment_stock VALUES (2,'A',22,100000)")
        for i, kind, model in [(2, "W", 23), (3, "W", 33), (3, "D", 32)]:
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag) VALUES (?,?,1,'A')", (i, kind)
            )
            db.execute("INSERT INTO stock VALUES(?,?,1,0,?,100000)", (i, kind, model))
        expected = [(i, "A", "west", 15, 40, 0, 1) for i in (1, 2, 3)]
        self.assertEqual(ledger(db, self.rules, {}, frame)["assets"], expected)
        db.execute("DROP TABLE deployment_stock")
        legacy = defaultdict(list, {2: [("A", 22, 100000)]})
        result = ledger(db, self.rules, {}, frame, legacy)
        self.assertEqual(result["assets"], expected)
        self.assertTrue(result["queue"])
        self.assertFalse(ledger(db, self.rules, {}, frame)["queue"])

    def test_import_writes_complete_inventory_and_reuses_it_on_open(self):
        self.db.execute("PRAGMA user_version=7")
        self.db.execute("INSERT INTO deployment_stock VALUES (1,'A',11,150000)")
        self.db.execute("INSERT INTO stockpiles VALUES (1,'A',11,100000,0)")
        self.db.commit()
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            database = folder / "campaign.sqlite"
            with closing(sqlite3.connect(database)) as target:
                self.db.backup(target)
            store(folder / "labels.gz", {})
            store(folder / "rules.gz", self.rules)
            (folder / "frames").mkdir()
            for i in range(1, 6):
                store(folder / "frames" / f"{i}.gz", frame(i))
            progress = []
            raw = replacement(folder, database, progress=progress.append)
            data = json.loads(gzip.decompress(raw))
            self.assertEqual(data["assets"], [[1, "A", "west", 5, 0, 0, 0]])
            self.assertTrue(data["queue"])
            self.assertEqual(
                replacement(folder, database, progress=progress.append), raw
            )
            self.assertEqual(progress, [1, 2, 3, 4, 5])

    def test_rollback_missing_prices_and_conversion(self):
        db = self.db
        db.execute(
            "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(2,'A','M',3,22,1,1,0)"
        )
        db.executemany(
            "INSERT INTO loss_changes VALUES (?,'A',1,0,0,?,100000)",
            [(1, 12), (2, 22), (4, 42), (5, 52)],
        )
        self.rules["equipment"]["tank_chassis"] = {"cost_kind": "frame", "cost": 4}
        countries, _ = self.values()
        self.assertEqual(len(countries), 2)
        self.assertEqual(countries[2, "A"]["ground"], 15)
        self.assertEqual(countries[5, "A"], {"unpriced_ground": 1})
