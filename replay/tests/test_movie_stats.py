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
