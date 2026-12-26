"""Synthetic two-camp archive with a New Year crossing and a defection."""

import sqlite3
import unittest

from replay.camps import CAMPS
from replay.movie_stats import YEAR, breakdown, family

A, B = CAMPS


class Finale(unittest.TestCase):
    def setUp(self):
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
         CREATE TABLE frames(frame, hours, run);
         CREATE TABLE output_rates(frame,tag,kind,category,type,speed);
         CREATE TABLE countries(frame,tag,cosmetic);
         CREATE TABLE nations(frame,tag,original,ruling_party);
         CREATE TABLE equipment(frame,kind,type,role);
         CREATE TABLE wars(frame,a,b,start_hours,casualties_a,casualties_b);
         INSERT INTO countries VALUES (1,'C','first'),(4,'C','last');
         INSERT INTO equipment VALUES (2,'W','small_plane_airframe','fighter');
         INSERT INTO output_rates VALUES
            (1,'C','M','aircraft','small_plane_airframe',8),
            (1,'X','M','tank','heavy_tank',900),
            (2,'C','M','tank','medium_tank_chassis',10),
            (2,'C','M','other','custom',2),
            (2,'C','D','ships','destroyer',35),
            (4,'C','M','tank','light_tank',5);
         INSERT INTO wars VALUES (1,'A','B',1,70,50),(2,'A','B',1,71,60),
             (3,'A','B',1,40,57),(4,'B','A',1,72,70), (3,'B','X',1,150,330);
        """)
        self.midnight = (5000 + 1940) * YEAR
        db.executemany(
            "INSERT INTO frames VALUES(?,?,1)",
            [(i + 1, self.midnight + 24 * i - 12) for i in range(4)],
        )
        self.plan = {
            "actors": ["A", "B", "C", "X"],
            "spans": {"A": [(1, 4, A)], "B": [(1, 4, B)], "C": [(1, 1, A), (2, 4, B)]},
        }

    def test_three_camps_and_transfer_with_gaps(self):
        a, b, c = codes = ("F:M1", "F:M2", "F:M3")
        plan = {
            "anchor": "multi",
            "actors": self.plan["actors"],
            "groups": [
                {"code": k, "leader": leader} for k, leader in zip(codes, "ABX")
            ],
            "spans": {
                "A": [(1, 4, a)],
                "B": [(1, 4, b)],
                "X": [(1, 4, c)],
                "C": [(1, 1, a), (2, 4, c)],
            },
        }
        self.db.executescript("""
          CREATE TABLE air_losses(frame,tag,side,aircraft,total);
          CREATE TABLE air_gaps(frame,tag);
          INSERT INTO air_gaps VALUES (2,'X'), (3,'');
          INSERT INTO air_losses VALUES (3,'C','own','fighter',11);
        """)
        sides = breakdown(self.db, plan, 1, 4)["sides"]
        self.assertEqual(tuple(sides), codes)
        self.assertEqual(sides[a]["output"], {"C": {1939: 4, 1940: 4}})
        self.assertEqual(sides[b]["output"], {})
        self.assertEqual(
            sides[c]["output"], {"X": {1939: 450, 1940: 450}, "C": {1940: 12}}
        )
        self.assertEqual(sides[c]["aircraft"], {"fighter": {1940: 11}})
        self.assertEqual(sides[c]["airGaps"], [1940])
        self.assertEqual(sides[a]["airGaps"], [1940])
        self.assertEqual(sides[b]["airGaps"], [1940])

    def test_production_by_initial_side_and_fractional_year(self):
        summary = breakdown(self.db, self.plan, 1, 4)
        a, b = (summary["sides"][k] for k in CAMPS)
        self.assertEqual(summary["partial"], [1939, 1940])
        self.assertEqual(a["output"], {"C": {1939: 4, 1940: 4}})
        self.assertEqual(a["equipment"], {"air": {"fighter": 8}})
        self.assertEqual(b["output"], {"C": {1940: 12}})
        self.assertEqual(
            b["equipment"], {"tanks": {"medium": 10}, "general": {"other": 2}}
        )
        self.assertEqual([d["flags"]["C"][0] for d in (a, b)], ["first", "last"])

    def test_equipment_producers_keep_the_camp_at_time_of_production(self):
        self.db.executescript("""
            INSERT INTO output_rates VALUES
                (1,'A','M','aircraft','small_plane_airframe',4),
                (2,'C','M','aircraft','small_plane_airframe',6),
                (3,'B','M','aircraft','small_plane_airframe',1);
        """)
        sides = breakdown(self.db, self.plan, 1, 4)["sides"]
        self.assertEqual(sides[A]["producers"]["air"]["fighter"], {"C": 8, "A": 4})
        self.assertEqual(sides[B]["producers"]["air"]["fighter"], {"C": 6, "B": 1})
        for side in sides.values():
            for group, types in side["equipment"].items():
                for name, amount in types.items():
                    producers = side["producers"][group][name]
                    self.assertAlmostEqual(sum(producers.values()), amount)

    def test_directed_war_peaks_survive_corrections_and_midwar_cut(self):
        self.db.execute(
            "INSERT INTO wars VALUES(4,'C','A',?,9,4)", (self.midnight + 40,)
        )
        summary = breakdown(self.db, self.plan, 1, 4)["sides"]
        self.assertEqual(summary[A]["lost"], {"A": {"B": 1, "C": 4}})
        self.assertEqual(summary[A]["inflicted"], {"A": {"B": 22, "C": 9}})
        self.assertEqual(summary[B]["lost"], {"B": {"A": 22}, "C": {"A": 9}})
        self.assertEqual(summary[B]["inflicted"], {"B": {"A": 1}, "C": {"A": 4}})
        cut = breakdown(self.db, self.plan, 3, 4)["sides"]
        self.assertEqual(cut[A]["inflicted"], {"A": {"B": 12, "C": 9}})
        self.assertEqual(cut[A]["lost"], {"A": {"C": 4}})

    def test_annual_bands_and_midnight_observations(self):
        self.db.execute("UPDATE frames SET hours=hours-12")
        self.db.executescript("""
          CREATE TABLE air_losses(frame,tag,side,aircraft,total);
          CREATE TABLE air_gaps(frame,tag,region);
          INSERT INTO air_losses VALUES
            (1,'B','own','cas',150),(2,'A','enemy','fighter',9),
            (2,'C','own','cv_fighter',9),(2,'B','own','heavy_fighter',3),
            (3,'A','own','cas',5),(4,'A','own','tac_bomber',6),
            (4,'B','own','custom',7),(4,'X','own','fighter',91);
          INSERT INTO air_gaps VALUES (1,'B',10),(3,'A',1),(3,'A',2),(4,'A',1);
        """)
        summary = breakdown(self.db, self.plan, 1, 4)
        a, b = (summary["sides"][side] for side in CAMPS)
        self.assertEqual(summary["ends"], [2, 4])
        self.assertEqual(a["production"], {"air": {1939: 8}})
        self.assertEqual(b["production"], {"tanks": {1940: 10}, "general": {1940: 2}})
        self.assertEqual(a["casualties"], {"A": {1939: 1}})
        self.assertEqual(b["casualties"], {"B": {1939: 10, 1940: 12}})
        self.assertEqual(a["aircraft"], {"cas": {1940: 5}, "bomber": {1940: 6}})
        self.assertEqual(b["aircraft"], {"fighter": {1939: 12}, "misc_air": {1940: 7}})
        self.assertEqual(a["airGaps"], [1940])
        self.assertEqual(b["airGaps"], [])
        cut = breakdown(self.db, self.plan, 2, 4)
        self.assertEqual(cut["years"], [1940])
        self.assertEqual(cut["sides"][B]["aircraft"], {"misc_air": {1940: 7}})

    def test_untagged_gap_applies_to_both_sides(self):
        self.db.executescript("""
          CREATE TABLE air_losses(frame,tag,side,aircraft,total);
          CREATE TABLE air_gaps(frame, tag);
          INSERT INTO air_gaps VALUES (2, 'X'), (3, '');
        """)
        summary = breakdown(self.db, self.plan, 1, 4)
        for side in CAMPS:
            self.assertEqual(summary["sides"][side]["airGaps"], [1940])

    def test_missing_observation_is_not_zero_or_a_lost_production_interval(self):
        summary = breakdown(self.db, self.plan, 1, 4)
        self.assertEqual(summary["ends"], [None, 4])
        self.assertIsNone(summary["sides"][A]["aircraft"])
        self.assertEqual(summary["sides"][A]["production"], {"air": {1939: 4, 1940: 4}})

    def test_no_cut_across_runs(self):
        self.db.execute("UPDATE frames SET run=2 WHERE frame=4")
        with self.assertRaisesRegex(ValueError, "branch"):
            breakdown(self.db, self.plan, 1, 4)

    def test_design_roles_and_special_chassis(self):
        self.assertEqual(
            family("tank_artillery", "light_tank_artillery_chassis"),
            ("tanks", "artillery"),
        )
        self.assertEqual(
            family("artillery", "artillery_equipment"), ("general", "artillery")
        )
        self.assertEqual(family("aircraft", "medium_plane_airframe"), ("air", "medium"))
        self.assertEqual(
            family("aircraft", "my_airframe", "tac_bomber"), ("air", "tac_bomber")
        )
