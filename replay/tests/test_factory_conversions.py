import sqlite3
import unittest
from pathlib import Path

from replay.factory_conversions import periods


class FactoryConversionsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        schema = Path(__file__).parents[2] / "parser/schema.sql"
        self.db.executescript(schema.read_text())
        self.db.executemany(
            "INSERT INTO frames(frame,hours,game_id,run) VALUES(?,?,'game',1)",
            enumerate([0, 24, 24, 48, 72, 96, 120, 144], 1),
        )

    def levels(self, frame, civ, mil, state=1, tag="AAA"):
        self.db.execute("INSERT INTO states VALUES(?,?,?,?)", (frame, state, tag, tag))
        for kind, level in [("industrial_complex", civ), ("arms_factory", mil)]:
            if level:
                self.db.execute(
                    "INSERT INTO industry_buildings VALUES(?,?,?,?,?,0)",
                    (frame, state, kind, level, level),
                )

    def order(self, frame, remaining, line=1, state=1, tag="AAA", active=5, progress=0):
        self.db.execute(
            """INSERT INTO production(frame,tag,kind,line,location,active,remaining,
            progress,building,conversion,repair,allied)
            VALUES(?,?,'C',?,?,?,?,?,'arms_factory',1,0,0)""",
            (frame, tag, line, state, active, remaining, progress),
        )

    def test_work_continues_through_duplicate_hour_and_gaps_between_completions(self):
        for frame, left in enumerate([4, 3, 3, 2, 2, 2, 1, 1], 1):
            self.levels(frame, left, 4 - left)
            if frame < 8:
                self.order(
                    frame,
                    left,
                    active=0 if frame in (2, 5) else 5,
                    progress=1 if frame == 3 else 0,
                )
        # Progress at the same hour keeps the first period open. Idle orders
        # at frame 5 break the series. Cancelling the last order adds nothing.
        self.assertEqual(
            periods(self.db),
            [
                {"tag": "AAA", "points": [[2, 1], [4, 2]], "end": 5},
                {"tag": "AAA", "points": [[7, 1]], "end": 8},
            ],
        )

    def test_parallel_orders_share_the_state_delta_and_accumulate_by_country(self):
        for state, tag, count in [(1, "AAA", 1), (2, "AAA", 2), (3, "BBB", 1)]:
            self.levels(1, count, 0, state, tag)
            self.levels(2, 0, count, state, tag)
            self.order(1, count, line=state, state=state, tag=tag)
        self.order(1, 1, line=4)
        self.assertEqual(
            periods(self.db),
            [
                {"tag": "AAA", "points": [[2, 3]], "end": 2},
                {"tag": "BBB", "points": [[2, 1]], "end": 2},
            ],
        )

    def test_both_level_changes_and_consumed_orders_must_match_the_same_state(self):
        for state in (1, 2):
            self.levels(1, 3, 1, state)
            self.order(1, 1, line=state, state=state)
        self.levels(2, 1, 1, 1)
        self.levels(2, 3, 3, 2)
        self.assertEqual(periods(self.db), [])
        self.db.execute(
            "UPDATE industry_buildings SET level=3 WHERE frame=2 AND state=1 AND building='arms_factory'"
        )
        self.assertEqual(
            periods(self.db), [{"tag": "AAA", "points": [[2, 1]], "end": 2}]
        )

    def test_changes_of_control_repairs_and_unrelated_builds_are_excluded(self):
        for state in range(1, 6):
            self.levels(1, 1, 0, state)
            self.levels(2, 0, 1, state)
            self.order(1, 1, line=state, state=state)
        self.db.executescript("""
            UPDATE states SET controller='BBB' WHERE frame=2 AND state=1;
            UPDATE states SET owner='BBB' WHERE frame=2 AND state=2;
            UPDATE production SET repair=1 WHERE line=3;
            UPDATE production SET conversion=0 WHERE line=4;
            UPDATE production SET allied=1 WHERE line=5;
        """)
        self.assertEqual(periods(self.db), [])

    def test_never_compare_across_branch_game_or_clock_reset(self):
        self.levels(1, 1, 0)
        self.levels(2, 0, 1)
        self.order(1, 1)
        for change in ("run=2", "game_id='other'", "hours=-1"):
            with self.subTest(change=change):
                self.db.execute("SAVEPOINT branch")
                self.db.execute(f"UPDATE frames SET {change} WHERE frame=2")
                self.assertEqual(periods(self.db), [])
                self.db.execute("ROLLBACK TO branch")
                self.db.execute("RELEASE branch")
