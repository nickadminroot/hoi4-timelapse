"""Synthetic front inventories for films and static reports."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.movie_stock import front_stock, inventory
from replay.postings import DEFAULT_RADIUS


class MovieStockGroups(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.execute("INSERT INTO frames(frame,hours,run,game_id) VALUES(1,0,1,'game')")
        self.fronts = [{"id": 2, "track": 42, "a": "west", "b": "east"}]

    def model(self, model, name, category, cost):
        revision = 100 + model
        self.db.execute(
            "INSERT INTO designs(revision,type,category,creator) VALUES(?,?,?,'B')",
            (revision, name, category),
        )
        self.db.execute("INSERT INTO models VALUES(1,?,?)", (model, revision))
        if cost:
            self.db.execute(
                """INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair)
                   VALUES(1,'A','M',?,?,?,0,0)""",
                (model, model, cost),
            )

    def unit(self, kind, unit, distance, stock, front=2):
        self.db.execute(
            """INSERT INTO units(frame,kind,unit,tag,side,front,distance_px)
               VALUES(1,?,?,'A','east',?,?)""",
            (kind, unit, front, distance),
        )
        self.db.executemany(
            "INSERT INTO stock VALUES(1,?,?,?,?,?)",
            [(kind, unit, seq, m, n) for seq, (m, n) in enumerate(stock.items())],
        )

    def test_only_front_guns_and_armour_form_subsets_of_ground_ic(self):
        self.model(1, "artillery_equipment_1", "other", 5)
        self.model(2, "spg", "tank_artillery", 19)
        self.model(3, "motorized_rocket_equipment_1", "other", 4)
        self.model(4, "modern", "tank", 12)
        self.model(5, "anti_air_equipment_1", "other", 2)
        self.model(6, "anti_tank_equipment_1", "other", 3)
        self.model(7, "td", "tank_destroyer", 6)
        self.model(8, "spaa", "tank_aa", 7)
        self.model(9, "howitzer", "artillery", None)
        self.model(10, "prototype", "tank", None)
        stock = {1: 112500, 2: 50000, 3: 200000, 4: 300000}
        stock.update({5: 100000, 6: 100000, 7: 100000, 8: 100000})
        stock.update({9: 25000, 10: 75000, 99: 50000})
        self.unit("D", 1, 500, stock)
        self.unit("D", 2, 500.01, stock)
        result = inventory(self.db, {}, 2, lambda _: self.fronts)
        self.assertEqual(
            result[42][1]["east"],
            [77.125, 1.5, 13.625, 0.25, 58.5, 0.75, 0, 0, 3.375, 6.25],
        )
        self.assertEqual(result[42][1]["west"], [0] * 10)

    def test_special_chassis_and_uncategorised_mod_variants(self):
        self.model(1, "flame", "tank_flame", 10)
        self.model(2, "floating", "tank_amphibious", 12)
        self.model(3, "custom_tank_chassis_2", "other", 15)
        self.model(4, "motorized_equipment_1", "other", 3)
        self.unit("D", 1, 0, {m: 100000 for m in range(1, 5)})
        values = inventory(self.db, {}, 2, lambda _: self.fronts)
        self.assertEqual(values[42][1]["east"], [40, 0, 0, 0, 37, 0, 0, 0, 0, 3])

    def test_distant_wings_use_actual_stock_and_owner_prices_in_a_new_cache(self):
        self.model(1, "airframe", "aircraft", 40)
        self.model(2, "airframe", "aircraft", 10)
        self.db.execute(
            """INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair)
               VALUES(1,'B','M',1,1,93,0,0)"""
        )
        self.unit("W", 1, 5000, {1: 150000, 2: 200000, 99: 125000})
        self.unit("W", 2, 1, {1: 100000}, front=None)
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            store(folder / "meta.gz", {"scale": 2})
            (folder / "frames").mkdir()
            store(folder / "frames/1.gz", {"fronts": self.fronts})
            legacy = folder / f"front-stock-{DEFAULT_RADIUS}-v2.gz"
            store(legacy, {42: {1: {"east": [0, 0], "west": [0, 0]}}})
            before = legacy.read_bytes()
            expected = {"east": [0, 0, 0, 0, 0, 0, 80, 1.25, 0, 0], "west": [0] * 10}
            self.assertEqual(front_stock(self.db, folder)[42][1], expected)
            self.assertEqual(front_stock(None, folder)["42"]["1"], expected)
            self.assertEqual(legacy.read_bytes(), before)
