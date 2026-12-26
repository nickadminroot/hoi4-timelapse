"""Synthetic combat snapshots, with no game files or imported campaign."""

import sqlite3
import unittest

from replay.core import ROOT
from replay.design_battles import battle_ids


class DesignBattles(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript((ROOT / "parser/schema.sql").read_text())
        self.db.executescript("""
            INSERT INTO division_ids VALUES (1,51,71),(2,51,72),(3,51,73);
            INSERT INTO templates(revision,template,country) VALUES
                (10,100,'OTHER'),(11,100,'OTHER'),(20,200,'B');
        """)

    def frame(self, i, hour, *, revision=10, run=1, game="G"):
        self.db.execute(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,?)",
            (i, hour, run, game),
        )
        self.db.executemany(
            "INSERT INTO division_templates VALUES(?,?,?)",
            [(i, 100, revision), (i, 200, 20)],
        )
        self.db.executemany(
            """INSERT INTO units(frame,unit,kind,tag,template,people)
               VALUES(?,?,'D',?,?,5000)""",
            [(i, 1, "A", 100), (i, 2, "A", 100), (i, 3, "B", 200)],
        )

    def combat(self, i, duration, *, battle=7, province=5, units=(1,)):
        self.db.executemany(
            """INSERT INTO land_combat(frame,battle,province,duration,attacker,tags)
               VALUES(?,?,?,?,?,?)""",
            [
                (i, battle, province, duration, 0, "B"),
                (i, battle, province, duration, 1, "HOST"),
            ],
        )
        self.db.executemany(
            "INSERT INTO land_participants VALUES(?,?,?,51,?)",
            [(i, battle, int(unit != 3), 70 + unit) for unit in units],
        )

    def test_simultaneous_combats_repeated_dates_and_template_edit(self):
        # A single division defends against two attacks of identical age
        # in the same province. Both combats are still open at the cut.
        for i, hour, elapsed in [(1, 100, 8), (2, 124, 32), (3, 124, 33), (4, 148, 56)]:
            self.frame(i, hour, revision=10 if i < 3 else 11)
            self.combat(i, elapsed, units=(1, 2, 3))
            self.combat(i, elapsed, battle=8, units=(2, 3))
        result = battle_ids(self.db, 1, 4, {"A": [[1, 4]], "B": [[2, 2]]})
        self.assertEqual(set(result), {("A", 10), ("A", 11), ("B", 20)})
        self.assertEqual(len(result["A", 10] | result["A", 11]), 2)
        self.assertEqual(result["A", 10], result["B", 20])
        self.assertEqual(result["A", 11], result["B", 20])
        self.assertEqual(
            battle_ids(self.db, 4, 4, {"A": [[1, 4]]})["A", 11], result["A", 10]
        )

    def test_recycled_number_in_adjacent_saves_and_after_a_gap(self):
        for i, hour in enumerate([100, 124, 292, 316, 340, 364, 388], 1):
            self.frame(i, hour)
        self.combat(1, 8)
        self.combat(2, 32, province=6)  # same inferred start, different place
        self.combat(3, 60, province=6)  # older than 32h, but started after frame 2
        self.combat(4, 2, province=6)
        self.combat(5, 26, province=6)
        self.combat(7, 74, province=6)  # absent from the previous save
        ids = battle_ids(self.db, 1, 7, {"A": [[1, 7]]})["A", 10]
        self.assertEqual(len(ids), 5)

    def test_rollback_run_and_game_boundaries(self):
        for i, hour, run, game in [
            (1, 100, 1, "G"),
            (2, 124, 2, "G"),
            (3, 148, 2, "H"),
            (4, 147, 2, "H"),
        ]:
            self.frame(i, hour, run=run, game=game)
            self.combat(i, 56 if i == 4 else hour - 92)
        ids = battle_ids(self.db, 1, 4, {"A": [[1, 4]]})["A", 10]
        self.assertEqual(len(ids), 4)

    def test_single_hour_tolerance_does_not_accumulate(self):
        for i, duration in enumerate([1, 24, 47], 1):
            self.frame(i, 24 * i)
            self.combat(i, duration)
        # Each pair of starts differs by just one tick. All three starts
        # cannot belong to one combat, even though its number was reused.
        ids = battle_ids(self.db, 1, 3, {"A": [[1, 3]]})["A", 10]
        self.assertEqual(len(ids), 2)

    def test_attendance_is_checked_at_participation_not_start_or_end(self):
        for i in range(1, 7):
            self.frame(i, 24 * i)
            self.combat(i, 24 * i - 20, units=(1,) if i != 3 else (3,))
            self.combat(i, 3, battle=i + 10, units=(2,))
        periods = {"A": [[1, 2], [4, 6]]}
        # One continuing battle across the absence plus one new battle
        # on each of the three eligible saves, regardless of the opponent.
        result = battle_ids(self.db, 2, 5, periods)
        self.assertEqual(set(result), {("A", 10)})
        self.assertEqual(len(result["A", 10]), 4)
        self.assertEqual(battle_ids(self.db, 3, 3, periods), {})
        self.assertEqual(battle_ids(self.db, 1, 6, {}), {})

    def test_only_resolved_front_divisions_count_and_reports_are_separate(self):
        for i in range(1, 5):
            self.frame(i, i * 24)
            self.combat(i, 2, units=(1,))
        self.db.executescript("""
            UPDATE units SET people=0 WHERE frame=1 AND unit=1;
            UPDATE units SET kind='W' WHERE frame=2 AND unit=1;
            UPDATE land_participants SET id_type=52 WHERE frame=3;
            INSERT INTO battles(frame,battle,hours,province) VALUES
                (3,7,70,5),(4,7,70,5),(4,8,96,5);
            INSERT INTO battle_countries VALUES (4,8,1,'A');
        """)
        periods = {"A": [[1, 4]]}
        self.assertEqual(battle_ids(self.db, 1, 3, periods), {})
        self.assertEqual(len(battle_ids(self.db, 1, 4, periods)["A", 10]), 1)
        self.db.execute("UPDATE land_combat SET duration=NULL WHERE frame=4")
        self.assertEqual(battle_ids(self.db, 1, 4, periods), {})
        self.db.execute("UPDATE land_combat SET duration=2 WHERE frame=4")
        self.db.execute("DELETE FROM division_templates WHERE frame=4")
        self.assertEqual(battle_ids(self.db, 1, 4, periods), {})
        self.db.execute("DROP TABLE land_participants")
        self.assertEqual(battle_ids(self.db, 1, 4, periods), {})
