"""Synthetic production reports for the four IC breakdowns used in the film."""

import gzip
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from replay.camps import CAMPS
from replay.core import packed
from replay.movie_output import add_units
from replay.movie_stats import YEAR, breakdown

A, B = CAMPS


class MovieOutput(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(
            (Path(__file__).resolve().parents[2] / "parser/schema.sql").read_text()
        )
        db.execute("INSERT INTO metadata VALUES ('equipment_conversions','1')")
        db.executemany(
            "INSERT INTO frames(frame,run,hours) VALUES (?,1,?)",
            [(i, (5000 + 1940) * YEAR + (i - 1) * 24) for i in range(1, 6)],
        )
        self.plan = {
            "actors": ["C", "D"],
            "spans": {"C": [(1, 5, A)], "D": [(1, 5, B)]},
        }
        self.model(1, "infantry_equipment_1", "infantry")
        self.model(2, "medium_tank_chassis_1", "tank")
        self.model(3, "mod_airframe", "aircraft")
        self.model(4, "light_tank_flame_chassis_1", "tank_flame")
        self.rules = {
            "infantry_equipment_1": {"role": "infantry"},
            "medium_tank_chassis_1": {"role": "armor"},
            "mod_airframe": {"role": "mod_bomber"},
            "light_tank_flame_chassis_1": {
                "role": "flame",
                "roles": ["armor", "flame"],
            },
        }
        (self.root / "rules.gz").write_bytes(
            gzip.compress(json.dumps({"equipment": self.rules}).encode())
        )

    def model(self, number, name, category):
        self.db.execute(
            "INSERT INTO designs(revision,model,type,category) VALUES (?,?,?,?)",
            (number, number, name, category),
        )
        self.db.executemany(
            "INSERT INTO models VALUES(?,?,?)",
            [(i, number, number) for i in range(1, 6)],
        )

    def line(
        self,
        frame,
        model,
        speed,
        *,
        tag="C",
        line=1,
        cost=10,
        progress=0,
        conversion=0,
        repair=0,
        kind="M",
        remaining=-1,
    ):
        self.db.execute(
            """INSERT INTO production(frame,tag,kind,line,model,active,speed,cost,progress,remaining,conversion,repair)
            VALUES(?,?,?,?,?,1,?,?,?,?,?,?)""",
            (
                frame,
                tag,
                kind,
                line,
                model,
                speed,
                cost,
                progress,
                remaining,
                conversion,
                repair,
            ),
        )

    def reports(self, role, *totals):
        self.db.executemany(
            "INSERT INTO reports(frame,tag,kind,category,total) VALUES(?,'C','equipment',?,?)",
            [(i, role, n) for i, n in enumerate(totals, 1) if n is not None],
        )

    def summary(self, first=1, last=2, *, history=False):
        data = breakdown(self.db, self.plan, first, last)
        before = packed(data)
        add_units(self.db, data, first, last, self.root, self.plan, history=history)
        units = {key: side.pop("units") for key, side in data["sides"].items()}
        self.assertEqual(packed(data), before)

        def shape(source, counts, detail):
            if isinstance(source, dict):
                self.assertEqual(list(source), list(counts))
                self.assertEqual(list(source), list(detail))
                for key in source:
                    shape(source[key], counts[key], detail[key])
            else:
                self.assertTrue(counts is None or isinstance(counts, int))
                self.assertEqual(set(detail), {"lower", "estimated"})

        for key, u in units.items():
            for metric in ("output", "producers", "production", "equipment"):
                shape(data["sides"][key][metric], u[metric], u["detail"][metric])
        return units

    def test_report_increase_uses_mod_role_and_wing_in_the_selected_cut(self):
        self.line(1, 3, 10)
        self.line(2, 3, 20, cost=None)
        self.line(3, 3, 300)
        self.reports("mod_bomber", 20, 27, 30, 200)
        self.db.executescript("""
            INSERT INTO units(frame,kind,unit,role) VALUES(1,'W',3,'fighter'),(2,'W',3,'cv_tac_bomber');
            INSERT INTO stock VALUES(1,'W',3,1,3,100000),(2,'W',3,1,3,100000);
        """)
        u = self.summary(2, 3)[A]
        self.assertEqual(u["output"], {"C": {1940: 3}})
        self.assertEqual(u["equipment"], {"air": {"tac_bomber": 3}})
        self.assertFalse(u["estimated"] or u["lower"])
        self.assertEqual(self.summary(1, 3)[A]["equipment"], {"air": {"other": 10}})

    def test_order_progress_stays_on_same_line_and_revision(self):
        self.line(1, 1, 5, progress=8)
        self.line(2, 1, 6, progress=3)
        self.line(2, 1, 6, line=2)
        self.line(3, 2, 31, progress=9, remaining=1)
        self.line(4, 2, 100)
        u = self.summary(1, 4)[A]
        self.assertEqual(
            u["equipment"], {"general": {"infantry": 1}, "tanks": {"medium": 1}}
        )
        self.assertEqual(u["output"], {"C": {1940: 2}})
        self.assertTrue(u["estimated"])
        self.assertFalse(u["lower"])
        self.db.execute("UPDATE models SET revision=2 WHERE frame=2 AND model=1")
        self.db.execute("UPDATE production SET progress=9 WHERE frame=2 AND line=1")
        self.db.execute("UPDATE production SET speed=3 WHERE frame=1")
        self.assertEqual(self.summary()[A]["production"], {"general": {1940: 1}})

    def test_unfinished_items_are_not_pooled_and_missing_is_not_zero(self):
        self.line(1, 1, 6)
        self.line(1, 1, 6, line=2)
        self.line(1, 2, 100, cost=None, line=3)
        self.line(1, 3, 20, line=4)
        self.line(1, 3, 4, cost=0, line=5)
        u = self.summary()[A]
        self.assertEqual(
            u["production"],
            {"general": {1940: 0}, "tanks": {1940: None}, "air": {1940: 2}},
        )
        self.assertEqual(u["output"], {"C": {1940: 2}})
        self.assertTrue(u["estimated"] and u["lower"])
        self.assertTrue(u["detail"]["producers"]["air"]["other"]["C"]["lower"])
        self.assertFalse(u["detail"]["production"]["general"][1940]["lower"])

    def test_new_year_crossing_carries_progress_and_camp_changes_after_interval(self):
        self.db.execute("UPDATE frames SET hours=hours-12")
        self.plan["spans"]["C"] = [(1, 1, A), (2, 5, B)]
        self.line(1, 2, 10, progress=8)
        self.line(2, 2, 24, progress=8)
        self.line(3, 2, 100)
        self.reports("armor", 50, 51, 54, 80)
        a, b = (self.summary(1, 3)[side] for side in CAMPS)
        self.assertEqual(a["production"], {"tanks": {1939: 1, 1940: 0}})
        self.assertEqual(a["producers"], {"tanks": {"medium": {"C": 1}}})
        self.assertTrue(a["detail"]["output"]["C"][1939]["estimated"])
        self.assertFalse(a["detail"]["equipment"]["tanks"]["medium"]["estimated"])
        self.assertEqual(b["output"], {"C": {1940: 3}})
        self.assertFalse(b["estimated"])

    def test_midnight_and_repeated_save_credit_confirmed_tick_only_once(self):
        self.db.execute(
            "UPDATE frames SET hours=hours-24*CASE WHEN frame>2 THEN 2 ELSE 1 END"
        )
        for frame in (1, 2, 3):
            self.line(frame, 2, 30)
        self.reports("armor", 70, 70, 73, 75)
        self.assertEqual(
            self.summary(1, 4)[A]["production"], {"tanks": {1939: 3, 1940: 2}}
        )

    def test_conversions_and_repairs_are_not_new_output_and_navy_is_ignored(self):
        self.line(1, 1, 20, conversion=1)
        self.line(1, 2, 90, line=2)
        self.line(1, 3, 900, line=3, repair=1)
        self.line(1, 3, 30, line=4)
        self.line(1, 1, 400, line=5, kind="N")
        self.line(1, 1, 400, tag="X")
        self.reports("mod_bomber", 45, 48)
        with patch("replay.design_output.conversions", return_value={(1, "C", 2, 2)}):
            u = self.summary()[A]
        self.assertEqual(
            u["production"],
            {"general": {1940: 0}, "tanks": {1940: 0}, "air": {1940: 3}},
        )
        self.assertFalse(u["estimated"] or u["lower"])

    def test_parallel_lines_with_identical_class_have_known_total_without_costs(self):
        self.line(1, 2, 100, cost=None)
        self.line(1, 2, 100, line=2, cost=None)
        self.reports("armor", 100, 107)
        u = self.summary()[A]
        self.assertEqual(u["equipment"], {"tanks": {"medium": 7}})
        self.assertFalse(u["estimated"] or u["lower"])
        self.db.execute("DELETE FROM metadata")
        self.assertTrue(self.summary()[A]["estimated"])

    def test_overlapping_roles_and_conversion_in_same_class_count_once(self):
        self.line(1, 2, 30)
        self.line(1, 4, 20, line=2)
        self.line(1, 2, 10, line=3, conversion=1)
        self.reports("armor", 120, 126)
        self.reports("flame", 20, 22)
        u = self.summary()[A]
        self.assertEqual(u["equipment"], {"tanks": {"medium": 3, "flame": 2}})
        self.assertEqual(u["output"], {"C": {1940: 5}})
        self.assertTrue(u["estimated"])

    def test_optional_history_uses_the_same_intervals_and_camps_as_totals(self):
        self.plan["spans"]["C"] = [(1, 1, A), (2, 5, B)]
        self.line(1, 1, 20)
        self.line(1, 1, 10, line=2)
        self.line(1, 1, 10, line=3, cost=None)
        self.line(1, 3, 10, line=4, conversion=1)
        self.line(2, 2, 20)
        self.line(3, 2, 50)
        self.reports("armor", 30, 30, 36)
        plain = self.summary(1, 3)
        animated = self.summary(1, 3, history=True)
        self.assertCountEqual(
            animated[A]["history"],
            [
                (1, "C", "general", "infantry", 2, True),
                (1, "C", "general", "infantry", 1, True),
                (1, "C", "general", "infantry", None, True),
            ],
        )
        self.assertEqual(
            animated[B]["history"], [(2, "C", "tanks", "medium", 6, False)]
        )
        for key, units in animated.items():
            self.assertNotIn("history", plain[key])
            history = units.pop("history")
            self.assertEqual(units, plain[key])
            for main, types in units["producers"].items():
                for sub, producers in types.items():
                    for tag, value in producers.items():
                        self.assertEqual(
                            sum(
                                n or 0
                                for _, t, m, s, n, _ in history
                                if (t, m, s) == (tag, main, sub)
                            ),
                            value,
                        )

    def test_missing_baseline_does_not_earn_the_accumulated_balance(self):
        self.line(1, 2, 20, cost=0)
        self.reports("armor", None, 3000)
        self.assertIsNone(self.summary()[A]["output"]["C"][1940])
