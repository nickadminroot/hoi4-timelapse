"""Directed aircraft IC for the country rankings. No game data required."""

import sqlite3
import unittest
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.combat import air_results
from replay.honour_air import _directed, _exchange, add_costs
from replay.honours import table
from replay.movie_air import _receipts
from replay.movie_stats import YEAR


class AirExchange(unittest.TestCase):
    def test_allied_wings_trade_with_one_opponent_without_friendly_fire(self):
        own = Counter(A=3, B=4, C=2)
        kills = Counter(A=6, B=1, C=2)
        self.assertEqual(
            _exchange(own, kills),
            {("A", "B"): 4, ("A", "C"): 2, ("B", "A"): 1, ("C", "A"): 2},
        )

    def test_only_charge_pairs_consistent_with_both_sides_of_the_exchange(self):
        own = Counter(A=1, B=1)
        kills = Counter(C=1, D=1)
        self.assertIsNone(_exchange(own, kills))
        self.assertIsNone(_exchange(own, Counter(C=3)))
        self.assertIsNone(_exchange(own, Counter(A=2)))
        for invalid in [
            {("A", "A"): 1},
            {("C", "A"): 2},
            {("C", "A"): 1, ("C", "B"): 1},
            {("D", "E"): 1},
        ]:
            self.assertIsNone(_exchange(own, kills, invalid))
        self.assertEqual(
            _exchange(own, kills, {("C", "A"): 1}), {("C", "A"): 1, ("D", "B"): 1}
        )

    def test_short_history_matches_owner_wing_and_deducts_repeated_boundary_on_old_and_new_imports(
        self,
    ):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.executescript("""
            INSERT INTO units(frame,kind,unit,tag,role) VALUES
              (1,'W',20,'B','heavy_fighter'), (2,'W',21,'A','fighter'),
              (2,'W',22,'A','bomber'), (1,'W',23,'A','fighter'), (2,'W',23,'A','cas');
            INSERT INTO air_victories VALUES
              (1,'C','B',7,12,20,3), (2,'C','B',7,12,20,4),
              (2,'D','A',7,13,21,1), (2,'C','A',7,14,21,1),
              (2,'D','A',7,12,22,3), (2,'D','A',7,12,23,7),
              (2,'C','B',7,11,20,5), (2,'C','B',7,15,20,5),
              (2,'C','B',8,14,20,7), (2,'C','A',7,14,20,2);
        """)
        key = 2, 7, "fighter"
        own, enemy = {key: Counter(A=2, B=1)}, {key: Counter(C=2, D=1)}
        targets = {i: {("C", 7), ("D", 7)} for i in (1, 2)}

        def pair(tables):
            return _directed(db, None, tables, targets, {1: 12, 2: 14}, own, enemy)[key]

        direct = pair({"air_victories"})
        self.assertEqual(direct, {("C", "B"): 1, ("C", "A"): 1, ("D", "A"): 1})
        self.assertEqual(_exchange(own[key], enemy[key], direct), direct)
        archived = list(
            db.execute(
                "SELECT frame,tag,region,hours,unit,victim,amount FROM air_victories"
            )
        )
        with patch("replay.honour_air._combat", return_value=archived) as inspect:
            self.assertEqual(pair(set()), direct)
            inspect.assert_called_once_with(db, None, targets, victories=True)

    def test_inspector_rejects_claims_own_entries_and_noncombat_receipts(self):
        entry = """enemy = {
  id = 20
  time = 100
  tag = "BBB"
  sender = { type = 4 value = 5.00000 }
  receiver = { type = 4 value = 3.00000 }
  receiver = { type = 4 value = 8.30000 }
  receiver = { type = 5 value = 1.00000 }
  receiver = { type = 10 value = 7.00000 }
}
"""
        self.assertEqual(
            list(_receipts(entry + entry.replace("BBB", "AAA"), "AAA", victories=True)),
            [(100, 20, "BBB", 3)],
        )
        self.assertEqual(list(_receipts(entry, "BBB")), [])

    def test_own_all_causes_enemy_combat_only_by_region_at_the_observation_price(self):
        with TemporaryDirectory() as name:
            db = sqlite3.connect(":memory:")
            self.addCleanup(db.close)
            db.executescript(
                (Path(__file__).parents[2] / "parser/schema.sql").read_text()
            )
            dates = {i: 6940 * YEAR + (i - 1) * 24 for i in (1, 2, 3)}
            for i, h in dates.items():
                db.execute("INSERT INTO frames(frame,hours,run) VALUES(?,?,1)", (i, h))
            for unit, region, price in ((1, 7, 31), (2, 8, 63)):
                db.execute(
                    "INSERT INTO designs(revision,type,category,creator) VALUES(?,'fighter','aircraft','V')",
                    (unit,),
                )
                for i in dates:
                    db.execute("INSERT INTO models VALUES(?,?,?)", (i, unit, unit))
                    db.execute(
                        "INSERT INTO units(frame,kind,unit,tag,role) VALUES(?,'W',?,'V','fighter')",
                        (i, unit),
                    )
                    db.execute(
                        "INSERT INTO stock VALUES(?,'W',?,1,?,100000)", (i, unit, unit)
                    )
                    db.execute(
                        "INSERT INTO air_missions(frame,tag,unit,region) VALUES(?,'V',?,?)",
                        (i, unit, region),
                    )
                    db.execute(
                        "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(?,'V','M',?,?,?,0,0)",
                        (i, unit, unit, price + (10 if i == 3 else 0)),
                    )
            db.executescript("""
                INSERT INTO air_losses VALUES
                 (1,'V',7,'own','fighter',10,10,0,0,0,0,0),
                 (2,'V',7,'own','fighter',4,2,1,1,0,0,0),
                 (2,'A',7,'enemy','fighter',3,2,1,0,0,0,0),
                 (2,'V',8,'own','fighter',3,3,0,0,0,0,0),
                 (2,'B',8,'enemy','fighter',3,3,0,0,0,0,0),
                 (3,'V',7,'own','fighter',1,1,0,0,0,0,0),
                 (3,'A',7,'enemy','fighter',1,1,0,0,0,0,0),
                 (3,'B',8,'enemy','fighter',3,3,0,0,0,0,0),
                 (3,'V',8,'own','bomber',3,3,0,0,0,0,0);
            """)
            rows, _ = air_results(db, 1, 3)

            def report():
                return {
                    row["tag"]: row
                    for row in table(rows, dates, [1940], air=True, timeline=True)[
                        "rows"
                    ]
                }

            baseline = report()
            add_costs(db, Path(name), dates, rows)
            actual = report()
            self.assertEqual(actual["A"]["events"], [(1, 2), (2, 1)])
            self.assertEqual(actual["A"]["icEvents"], [(1, 62), (2, 41)])
            self.assertEqual(actual["A"]["values"]["ic"], 103)
            self.assertEqual(actual["V"]["values"]["icLost"], 31 * 4 + 63 * 3 + 41)
            self.assertEqual(actual["V"]["values"]["icLostGap"], 1)
            self.assertEqual(actual["B"]["icEvents"], [(1, 189)])
            self.assertEqual(actual["B"]["values"]["icGap"], 1)
            for tag in actual:
                for field in ("impact", "score", "history", "increments", "gap"):
                    self.assertEqual(actual[tag][field], baseline[tag][field])
