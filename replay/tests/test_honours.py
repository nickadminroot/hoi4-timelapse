"""Synthetic campaign. The two armies exchange losses under one side's allied CAS."""

import sqlite3
import unittest
from collections import Counter
from pathlib import Path

from replay.combat import Airspace, Contact, allocate_ic, observations, participants
from replay.honours import efficiency, limits, qualify, roster, table
from replay.movie_stats import YEAR

START = (5000 + 1939) * YEAR
DATES = {1: START, 2: START + 48, 3: START + 72}
RULES = {
    "equipment": {"rifle": {"cost_kind": "base", "cost": 2}},
    "defines": {
        "NDefines.NMilitary.ENEMY_AIR_SUPERIORITY_IMPACT": {"value": -0.4},
        "NDefines.NMilitary.AIR_SUPPORT_BASE": {"value": 0.3},
    },
}


class Honours(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.execute("INSERT INTO designs(revision,type,creator) VALUES(1,'rifle','A')")
        for i, h in DATES.items():
            db.execute(
                "INSERT INTO frames(frame,hours,run,game_id,player) VALUES(?,?,1,'game','A')",
                (i, h),
            )
            db.execute("INSERT INTO models(frame,model,revision) VALUES(?,4,1)", (i,))
            for tag, side in [("A", "west"), ("B", "east"), ("C", "west")]:
                db.execute(
                    "INSERT INTO countries(frame,tag,side) VALUES(?,?,?)",
                    (i, tag, side),
                )
            for n, tag in enumerate(("A", "B"), 1):
                db.execute(
                    "INSERT INTO units(frame,kind,tag,unit,people) VALUES(?,'D',?,?,?)",
                    (i, tag, n, i * 1000),
                )
                db.execute(
                    "INSERT INTO stock VALUES(?,'D',?,0,4,?)", (i, n, i * 500000)
                )
            db.execute(
                "INSERT INTO wars VALUES(?,'A','B',0,?,?,1,0,0)",
                (i, 700 if i == 1 else 800, 90 if i == 1 else 190),
            )
            db.execute(
                "INSERT INTO air_missions VALUES(?,'C',3,6,1,1,'cas',50,0.5,80,0,0)",
                (i,),
            )
            db.execute("INSERT INTO stock VALUES(?,'W',3,0,4,10000000)", (i,))
        # Two copies of the same finished battle must not incur two charges.
        for i in (2, 3):
            db.execute(
                "INSERT INTO battles(frame,battle,hours,province) VALUES(?,?,?,5)",
                (i, i, START + 25),
            )
            for side, tag in enumerate(("A", "B")):
                db.execute(
                    "INSERT INTO battle_countries VALUES(?,?,?,?)", (i, i, side, tag)
                )
                db.execute(
                    "INSERT INTO battle_sides VALUES(?,?,?,1,100,?)",
                    (i, i, side, 0.4 if side else 0),
                )
                db.execute(
                    "INSERT INTO battle_equipment VALUES(?,?,?,0,4,200000)",
                    (i, i, side),
                )
        self.ledger = {
            "countries": [(2, t, "", {"battle": 4, "wear": 1500}) for t in ("A", "B")]
        }

    def test_two_ledgers_air_removal_size_and_red_air(self):
        land, air, _, available = observations(
            self.db, DATES, RULES, {"5": 6}, self.ledger
        )
        self.assertTrue(available)
        self.assertEqual(set(land), {(2, "A"), (2, "B")})
        green, red = land[2, "A"], land[2, "B"]
        self.assertEqual(green["men"], 100)
        self.assertEqual(red["menLost"], 100)
        self.assertEqual(red["soldierDays"], 3000)
        self.assertEqual(red["icDays"], 30)
        self.assertEqual(green["ic"], 4)
        self.assertEqual(red["icLost"], 4)
        self.assertEqual(green["groundMen"], 60)
        self.assertAlmostEqual(red["groundIcLost"], 2.4)
        self.assertEqual(red["adjustedMenLost"], green["adjustedMen"])
        self.assertGreater(red["adjustedIc"], 4)
        self.assertLess(red["adjustedMenLost"], 60)
        self.assertEqual(air[2, "C"]["planeDays"], 200)
        result = {r["tag"]: r for r in table(land, DATES, [1939])["rows"]}
        self.assertGreater(result["B"]["airDelta"], 0)
        self.assertLess(result["A"]["airDelta"], 0)
        self.assertEqual(result["B"]["impact"], 0.625)
        # Both armies are the same size. Without correction each has parity.
        for row in result.values():
            self.assertAlmostEqual(row["score"] - row["airDelta"], 100)
        self.assertGreater(result["B"]["score"], result["A"]["score"])
        self.assertEqual(result["B"]["history"], [0.625])

    def test_allied_air_only_in_the_battle_zone(self):
        def air():
            return Airspace(self.db, 1, 3, RULES, {"5": 6, "6": 7})

        skies = air()
        self.assertEqual(skies.edge(2, 6, "A", "B"), 1)
        self.assertIsNone(skies.edge(2, 98, "B", "A"))
        self.assertAlmostEqual(
            skies.edge(2, 5, "A", "B") * skies.edge(2, 5, "B", "A"), 1
        )
        for i in (1, 2):
            self.db.execute(
                "INSERT INTO air_missions VALUES(?,'B',5,6,1,1,'air_superiority',250,1,250,0,0)",
                (i,),
            )
        self.assertLess(air().edge(2, 5, "A", "B"), 1)
        self.db.execute("UPDATE air_missions SET active=0 WHERE tag='B'")
        self.assertEqual(air().edge(2, 5, "A", "B"), skies.edge(2, 5, "A", "B"))
        self.assertIsNone(Airspace(self.db, 1, 3, {}, {"5": 6}).edge(2, 5, "A", "B"))

    def test_air_counts_enemy_combat_and_own_losses_once(self):
        for frame, side, tag, total, kills in [
            (1, "enemy", "C", 99, 99),
            (2, "enemy", "C", 42, 12),
            (2, "own", "C", 8, 4),
            (2, "own", "B", 42, 12),
        ]:
            self.db.execute(
                "INSERT INTO air_losses VALUES(?,?,6,?,'plane',?,?,0,0,0,0,0)",
                (frame, tag, side, total, kills),
            )
        self.db.execute("INSERT INTO air_damage VALUES(2,'C',6,'enemy',5,20,0,0,1,0)")
        self.db.execute("INSERT INTO air_damage VALUES(2,'B',6,'own',5,20,0,0,1,0)")
        self.db.execute("INSERT INTO air_gaps VALUES(3,'C',6,'reset')")
        _, air, gaps, _ = observations(self.db, DATES, RULES, {}, self.ledger)
        stats = table(air, DATES, [1939], air=True, gaps=gaps)
        self.assertEqual(stats["total"]["kills"], 12)
        self.assertEqual(stats["total"]["lost"], 50)
        self.assertEqual(stats["total"]["divisions"], 20)
        self.assertAlmostEqual(stats["rows"][0]["impact"], 1)
        self.assertEqual(stats["rows"][0]["score"], round(efficiency(1, 8 / 50, 1), 1))
        self.assertTrue(stats["rows"][0]["gap"])
        self.assertFalse(stats["rows"][1]["gap"])
        self.assertIsNone(stats["rows"][1]["score"])  # No aircraft-days for B.

    def test_global_air_gap_marks_available_scores_without_inventing_results(self):
        data = {
            (2, "A"): Counter(kills=2, lost=1, planeDays=5),
            (2, "B"): Counter(planeDays=5),
        }
        rows = table(data, DATES, [1939], air=True, gaps={""})["rows"]
        self.assertTrue(all(row["gap"] for row in rows))
        self.assertEqual(rows[0]["score"], round(efficiency(1, 1, 0.5), 1))
        self.assertIsNone(rows[1]["score"])

    def test_signed_air_region_preserves_kills_losses_and_other_targets(self):
        self.db.executemany(
            "INSERT INTO air_damage VALUES(2,'C',?,'enemy',?,?,0,0,0,0)",
            [(6, 0, 12), (7, 3, -25)],
        )
        self.db.execute("INSERT INTO air_damage VALUES(2,'B',7,'own',3,-25,0,0,0,0)")
        self.db.execute(
            "INSERT INTO air_losses VALUES(2,'C',7,'enemy','fighter',5,5,0,0,0,0,0)"
        )
        self.db.execute(
            "INSERT INTO air_losses VALUES(2,'C',7,'own','cas',4,0,1,3,0,0,0)"
        )
        # Short sortie logs can overlap a regional total, miss some of it,
        # or reveal a real hit hidden by a negative or zero net value.
        self.db.executemany(
            "INSERT INTO air_strikes VALUES(2,'C',?,?)",
            [(6, 700000), (7, 25000), (8, 50000)],
        )
        _, air, gaps, _ = observations(self.db, DATES, RULES, {}, self.ledger)
        stats = table(air, DATES, [1939], air=True, gaps=gaps)
        credited = stats["total"]
        self.assertEqual(credited["divisions"], 12.75)
        self.assertEqual(credited["buildings"], 3)
        self.assertEqual(credited["kills"], 5)
        self.assertEqual(credited["lost"], 4)
        self.assertEqual(stats["rows"][0]["score"], 100)
        self.assertFalse(stats["rows"][0]["gap"])

    def test_shared_report_does_not_duplicate_the_cost(self):
        self.assertEqual(
            dict(
                participants(
                    (["A"], ["B", "C", "C"]), Counter({("A", "B"): 9, ("A", "C"): 1})
                )
            ),
            {("A", "B"): 0.9, ("A", "C"): 0.1},
        )
        self.assertEqual(
            allocate_ic(100, {"B": 60}, {"B": 1, "C": 3}, {}), {"B": 70, "C": 30}
        )
        self.assertEqual(allocate_ic(10, {"B": 40, "C": 60}, {}, {}), {"B": 4, "C": 6})
        self.assertEqual(allocate_ic(100, {}, {}, {}), {})
        estimate = Contact()
        estimate.observe(1000, 0.8, 1, active=True)
        self.assertAlmostEqual(estimate.factors()[0], 0.2)
        estimate.observe(100, 0.3, 1)
        self.assertEqual(estimate.factors(), (0.7, 0.7, 1))

    def test_seats_and_explicit_roster(self):
        self.db.execute("INSERT INTO player_seats VALUES(1,'C',2)")
        self.assertEqual(roster(self.db, {}, 1, 3), {"C"})
        self.assertEqual(roster(self.db, {"playerCountries": ["B", "B"]}, 1, 3), {"B"})
        self.db.execute("DROP TABLE player_seats")
        self.assertEqual(
            roster(self.db, {"playerFronts": {"1": [{"players": ["A", "B"]}]}}, 1, 3),
            {"A", "B"},
        )

    def test_zero_player_threshold_keeps_inactive_players_without_inventing_an_index(
        self,
    ):
        report = table({}, DATES, [1939], air=True, include={"A"})
        qualify(report, {"A"}, limits({"playerMinShare": 0}))
        (row,) = report["rows"]
        self.assertTrue(row["visible"])
        self.assertEqual(row["impact"], 0)
        self.assertIsNone(row["score"])

    def test_thresholds_are_whole_campaign_shares_only(self):
        self.assertAlmostEqual(
            efficiency(0.01, 0.005, 0.005), efficiency(0.2, 0.1, 0.1)
        )
        self.assertEqual(efficiency(0.01, 0.01, 0.01), 100)
        self.assertIsNone(efficiency(0.01, 0.001, 0))
        values = {
            (2, "A"): Counter(groundMen=1, kills=1),
            (3, "A"): Counter(groundMen=1, kills=0),
            (2, "B"): Counter(groundMen=5, kills=19),
            (2, "C"): Counter(groundMen=393, kills=380),
        }
        for air, selected in ((False, {"A", "C"}), (True, {"B", "C"})):
            report = table(values, DATES, [1939], air=air)
            qualify(report, {"A"}, limits({}))
            self.assertEqual(
                {r["tag"] for r in report["rows"] if r["visible"]}, selected
            )
            self.assertAlmostEqual(sum(r["impact"] for r in report["rows"]), 1)
            before = [(r["impact"], r["score"]) for r in report["rows"]]
            qualify(report, {"A"}, limits({"botMinShare": 0, "playerMinShare": 0}))
            self.assertTrue(all(r["visible"] for r in report["rows"]))
            self.assertEqual(
                [(r["impact"], r["score"]) for r in report["rows"]], before
            )
        for v in (-0.5, 1.01, float("nan"), "3%", False):
            with self.assertRaises(ValueError):
                limits({"botMinShare": v})
