"""Synthetic front-side labels for the IC curves in reports and films."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.front_counts import front_counts
from replay.postings import DEFAULT_RADIUS


class FrontCountsTest(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.executemany(
            "INSERT INTO designs(revision,type,category,creator) VALUES(?,?,?,'A')",
            [
                (1, "infantry_equipment_1", "other"),
                (2, "tank", "tank"),
                (3, "airframe", "aircraft"),
            ],
        )
        self.root = Path(self.enterContext(TemporaryDirectory()))
        (self.root / "frames").mkdir()
        store(self.root / "meta.gz", {"scale": 2})

    def save(self, i, hour, a="west", b="east", *, reverse=False, run=1, split=False):
        self.db.execute(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,1)",
            (i, hour, run),
        )
        self.db.executemany(
            "INSERT INTO models VALUES(?,?,?)", [(i, i * 10 + m, m) for m in (1, 2, 3)]
        )
        sides = (b, a) if reverse else (a, b)
        fronts = [
            {
                "id": f,
                "track": 40 + f,
                "a": sides[0],
                "b": sides[1],
                "edges": [[f, p, p + 1]],
            }
            for f, p in enumerate((5, 7) if split else (5,), 1)
        ]
        stacks = [[5, "A", a, 1, 1, 100, 100, 2, 0, 0, 0, 0, 0, 12]]
        if split:
            stacks.extend(
                [
                    [7, "A", a, 2, 1, 100, 100, 6, 0, 0, 0, 0, 0, 12],
                    [9, "A", a, 2, 1, 200, 200, 0, 0, 0, 0, 0, 0, 1500],
                ]
            )
        store(
            self.root / "frames" / f"{i}.gz",
            {"nations": {"A": [a], "B": [b]}, "fronts": fronts, "stacks": stacks},
        )

    def test_issued_includes_unpriced_models_at_the_boundary_and_preserves_caches(self):
        self.save(1, 0)
        self.db.executemany(
            "INSERT INTO units(frame,kind,unit,tag,side,front,distance_px) VALUES(1,?,?,'A','east',?,?)",
            [("D", 1, 1, 500), ("D", 2, 1, 500.01), ("D", 3, None, 0), ("W", 1, 1, 0)],
        )
        self.db.executemany(
            "INSERT INTO stock VALUES(1,?,?,?,?,?)",
            [
                ("D", 1, 0, 11, 112500),
                ("D", 1, 1, 12, 50000),
                ("D", 1, 2, 99, 25000),
                ("D", 1, 3, 11, -100000),
                ("D", 2, 0, 11, 100000),
                ("D", 3, 0, 11, 100000),
                ("W", 1, 0, 13, 100000),
            ],
        )
        old = self.root / f"front-stock-{DEFAULT_RADIUS}-v2.gz"
        store(old, {"original": True})
        before = old.read_bytes()
        expected = {"west": [0, 0, 0], "east": [1.875, 0, 0]}
        self.assertEqual(front_counts(self.db, self.root)[41][1], expected)
        self.assertEqual(front_counts(None, self.root)["41"]["1"], expected)
        self.assertEqual(old.read_bytes(), before)

    def test_debits_follow_battle_reports_model_groups_and_transport_slots(self):
        self.save(1, 0, split=True)
        self.save(2, 24, split=True)
        db = self.db
        # Two copies of one battle. A's debit is capped at its journal entry,
        # B has only the report. Neither recovery nor aircraft is a ground loss.
        for b in (0, 1):
            db.execute(
                "INSERT INTO battles(frame,battle,hours,province) VALUES(2,?,22,5)",
                (b,),
            )
            for side, tag in enumerate(("A", "B")):
                db.execute("INSERT INTO battle_sides VALUES(2,?,?,1,10,0)", (b, side))
                db.execute(
                    "INSERT INTO battle_countries VALUES(2,?,?,?)", (b, side, tag)
                )
                db.execute(
                    "INSERT INTO battle_equipment VALUES(2,?,?,0,21,300000)", (b, side)
                )
            db.execute("INSERT INTO battle_equipment VALUES(2,?,0,1,21,100000)", (b,))
            db.execute("INSERT INTO battle_equipment VALUES(2,?,1,0,23,100000)", (b,))
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'A',1,'equipment',0,0,21,200000)"
        )
        db.executemany(
            "INSERT INTO loss_changes VALUES(2,'A',1,?,0,?,?)",
            [
                (0, 21, 200000),
                (1, 21, 400000),
                (2, 22, 400000),
                (3, 22, 100000),
                (0, 23, 100000),
            ],
        )
        db.executemany(
            "INSERT INTO supply_log VALUES(2,'A',?,0,?,?,0)",
            [
                ("trucks_attrition", 0, 25000),
                ("trains", 0, 75000),
                ("trucks_killed", 29, 100000),
                ("railways", 0, 100000),
            ],
        )
        values = front_counts(db, self.root)
        # Of four tanks, one and three go to the two fronts. Infantry and
        # transport use manpower, with half the troops outside both fronts.
        self.assertEqual(values[41][2], {"west": [0, 4.25, 4.25], "east": [0, 3, 3]})
        self.assertEqual(values[42][2], {"west": [0, 4.25, 4.25], "east": [0, 0, 0]})

    def test_one_raw_transport_debit_keeps_its_fraction_on_each_front(self):
        self.save(1, 0, split=True)
        self.save(2, 24, split=True)
        self.db.execute("INSERT INTO supply_log VALUES(2,'A','trucks_killed',0,0,1,0)")
        values = front_counts(self.db, self.root)
        for track in (41, 42):
            self.assertEqual(values[track][2]["west"], [0, 0.0000025, 0.0000025])

    def test_week_excludes_all_saves_at_cutoff_and_follows_renamed_sides(self):
        for i, h in enumerate((0, 24, 24, 25, 191, 192, 193, 0, 24), 1):
            self.save(
                i,
                h,
                "west" if i < 4 else "new",
                reverse=i in (2, 4, 5),
                run=1 if i < 8 else 2,
            )
        self.db.executemany(
            "INSERT INTO loss_changes VALUES(?,'A',1,1,0,?,?)",
            [(i, 10 * i + 1, i * 100000) for i in (1, 2, 3, 4, 8, 9)],
        )
        values = front_counts(self.db, self.root)[41]
        self.assertEqual(values[1]["west"], [0, 0, 0])
        self.assertEqual(values[3]["west"], [0, 5, 5])
        self.assertEqual(values[5]["new"], [0, 9, 9])
        self.assertEqual(values[6]["new"], [0, 9, 4])
        self.assertEqual(values[7]["new"], [0, 9, 0])
        self.assertEqual(values[7]["east"], [0, 0, 0])
        self.assertEqual(values[8]["new"], [0, 0, 0])
        self.assertEqual(values[9]["new"], [0, 9, 9])

    def test_missing_sources_are_not_observed_zeroes(self):
        self.save(1, 0)
        self.db.execute("DROP TABLE loss_changes")
        self.assertEqual(
            front_counts(self.db, self.root)[41][1]["west"], [0, None, None]
        )

    def test_unknown_design_cannot_identify_ground_loss_and_expires_from_week(self):
        self.save(1, 0)
        self.save(2, 24)
        self.save(3, 192)
        self.db.execute("DROP TABLE stock")
        self.db.execute("INSERT INTO loss_changes VALUES(2,'A',1,1,0,99,100000)")
        values = front_counts(self.db, self.root)[41]
        self.assertEqual(values[2]["west"], [None, None, None])
        self.assertEqual(values[3]["west"], [None, None, 0])
        self.assertEqual(values[2]["east"], [None, 0, 0])
