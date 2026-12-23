"""Small chronological fixtures. Every row represents an observed save."""

import sqlite3
import unittest
from pathlib import Path

from replay.episodes import encirclements
from replay.naval_events import naval_battles
from replay.timeline import add_episodes


class Episodes(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(
            (Path(__file__).parents[2] / "parser/schema.sql").read_text()
        )
        # Two friendly areas connected by a one-province corridor (4).
        # The enemy at 6 can take that corridor, then the cut-off 5.
        self.db.executemany(
            "INSERT INTO provinces(province,state,land,impassable) VALUES (?,?,1,0)",
            [(p, p) for p in range(1, 7)],
        )
        self.edges = [(1, 2), (2, 3), (3, 4), (4, 5), (4, 6), (5, 6)]
        self.db.executemany(
            "INSERT INTO borders(border,a,b) VALUES(?,?,?)",
            [(i, a, b) for i, (a, b) in enumerate(self.edges, 1)],
        )
        self.frames = []
        self.pixels = {p: 3 for p in range(1, 7)}
        self.scale = 2.3

    def frame(self, run=1, elapsed=24):
        f = len(self.frames) + 1
        h = self.frames[-1]["hours"] if self.frames else 1000
        self.frames.append(
            {"frame": f, "run": run, "hours": h + elapsed, "game_id": "campaign"}
        )
        return f

    def land(
        self,
        controllers,
        troops=(11, 12),
        outside=(),
        ring=False,
        surrender=False,
        **kwargs,
    ):
        f = self.frame(**kwargs)
        for side in "AB":
            self.db.execute(
                "INSERT INTO countries(frame,tag,side,fighting) VALUES(?,?,?,1)",
                (f, side, side),
            )
        self.db.execute(
            "INSERT INTO nations(frame,tag,capitulated) VALUES(?,'A',?)", (f, surrender)
        )
        for p, t in enumerate(controllers, 1):
            self.db.execute(
                "INSERT INTO states(frame,state,controller) VALUES(?,?,?)", (f, p, t)
            )
        for i, (a, b) in enumerate(self.edges, 1):
            if controllers[a - 1] != controllers[b - 1] and "N" not in (
                controllers[a - 1],
                controllers[b - 1],
            ):
                self.db.execute(
                    "INSERT INTO front_edges VALUES(?,1,?,?,?)", (f, i, a, b)
                )
        if ring:
            self.db.execute(
                "INSERT INTO pockets(frame,pocket,front,kind,side,area_km2) VALUES(?,1,1,'ring','A',?)",
                (f, self.pixels[5] * self.scale**2),
            )
            self.db.execute("INSERT INTO pocket_edges VALUES(?,1,6)", (f,))
        for area, units in [(5, troops), (1, (1, *outside))]:
            for number in units:
                self.db.execute(
                    "INSERT INTO units(frame,kind,unit,tag,province,side,people) VALUES(?,'D',?,'A',?,'A',7000)",
                    (f, number, area),
                )

    def episodes(self):
        return [
            e["episode"]
            for e in encirclements(
                self.db, self.frames, pixels=self.pixels, scale=self.scale
            )
        ]

    def test_pixel_loop_cannot_encircle_connected_mainland(self):
        self.land("AAAAAB")
        self.land("AAAAAB", ring=True)
        self.land("AAAAAB")
        self.assertEqual(self.episodes(), [])

    def test_small_loop_does_not_hide_a_real_cut_or_prevent_relief(self):
        self.land("AAAAAB")
        self.land("AAABAB", ring=True)
        self.db.execute("UPDATE pockets SET area_km2=?", (2 * self.scale**2,))
        self.land("AAABAB", ring=True)
        self.land("AAAAAB", ring=True)
        (e,) = self.episodes()
        self.assertEqual([s["ring"] for s in e["samples"]], [False, True])
        self.assertEqual((e["end"], e["reason"], e["out"]), (4, "relieved", 2))

    def test_cut_reinforce_destroy_escape(self):
        self.land("AAAAAB")
        self.land("AAABAB")
        self.land("AAABAB", (11, 12, 13), ring=True)
        self.land("AAABAB", (11,), outside=(13,))
        self.land("AAABBB", (), outside=(13,))
        (e,) = self.episodes()
        self.assertEqual([s["count"] for s in e["samples"]], [2, 3, 1])
        self.assertEqual([s["lost"] for s in e["samples"]], [0, 0, 1])
        self.assertEqual(e["samples"][0]["people"], 14000)
        self.assertEqual((e["end"], e["lost"], e["out"], e["unknown"]), (5, 2, 1, 0))

    def test_relief_and_new_cut(self):
        self.land("AAAAAB")
        self.land("AAABAB")
        self.land("AAABAB")
        self.land("AAAAAB")
        self.land("AAABAB")
        a, b = self.episodes()
        self.assertEqual((a["reason"], a["out"], a["end"]), ("relieved", 2, 4))
        self.assertEqual((b["reason"], b["end"]), ("ongoing", None))

    def test_ring_on_first_save_and_rollback(self):
        self.land("AAABAB", ring=True)
        self.land("AAABAB", ring=True, run=2)
        self.land("AAABBB", (), run=2)
        a, b = self.episodes()
        self.assertIsNone(a["end"])
        self.assertEqual((b["reason"], b["lost"]), ("destroyed", 2))

    def test_static_coast_and_neutral_border_are_not_cuts(self):
        self.land("AAANAB")
        self.land("AAANAB")
        self.land("AAABAB")
        self.assertEqual(self.episodes(), [])

    def test_missing_units_are_not_automatically_kills(self):
        self.land("AAABAB", ring=True)
        self.land("AAABBB", (), surrender=True)
        self.land("AAABAB", ring=True, run=2)
        self.land("AAABBB", (), elapsed=96, run=2)
        self.land("AAABAB", ring=True, run=3)
        self.land("AAABBB", (), run=3)
        self.land("AAABBB", (), outside=(11,), run=3)
        a, b, c = self.episodes()
        self.assertEqual([e["unknown"] for e in (a, b, c)], [2, 2, 1])
        self.assertEqual(c["lost"], 1)

    def fleet(self, f, counts):
        self.db.execute("INSERT INTO naval_combats VALUES(?,42,14,?)", (f, f * 24))
        for i, count in enumerate(counts):
            for n in range(count):
                u = 100 * i + n + 1
                self.db.execute(
                    "INSERT INTO naval_members(frame,battle,attacker,member,ship,tag,definition) VALUES(?,42,?,?,?,?,'destroyer')",
                    (f, 1 - i, u, u, "AB"[i]),
                )

    def wrecks(self, f, n=1):
        self.db.executemany(
            "INSERT INTO sunk_ships(frame,battle,province,tag,killer_tag,hours,name) VALUES(?,42,14,'A','B',1040,?)",
            [(f, str(i)) for i in range(n)],
        )

    def battles(self):
        return [e["episode"] for e in naval_battles(self.db, self.frames)]

    def test_reinforcements_withdrawals_and_cumulative_losses(self):
        self.fleet(self.frame(), (4, 6))
        self.fleet(self.frame(), (16, 5))
        self.wrecks(2)
        self.wrecks(self.frame(), 2)
        self.fleet(self.frame(run=2), (10, 10))
        a, b = self.battles()
        self.assertEqual([s["count"] for s in a["samples"]], [[4, 6], [16, 6]])
        self.assertEqual(a["samples"][1]["lost"], [1, 0, 0])
        self.assertEqual(a["lost"], [2, 0, 0])
        self.assertEqual(a["end"], 3)
        self.assertIsNone(b["end"])
        self.assertEqual(b["lost"], [0, 0, 0])

    def test_reinforcements_en_route_are_not_in_the_battle_yet(self):
        self.fleet(self.frame(), (10, 10))
        self.fleet(self.frame(), (10, 10))
        self.db.execute(
            "UPDATE naval_members SET state=4,hours_to_arrive=11 WHERE ship=1"
        )
        self.assertEqual(self.battles(), [])
        self.db.execute("UPDATE naval_members SET state=2 WHERE frame=2 AND ship=1")
        (battle,) = self.battles()
        self.assertEqual([s["count"] for s in battle["samples"]], [[9, 10], [10, 10]])

    def test_only_major_ship_battles(self):
        self.fleet(self.frame(), (4, 15))
        self.fleet(self.frame(run=2), (2, 23))
        self.fleet(self.frame(run=3), (3, 17))
        (only,) = self.battles()
        self.assertEqual(only["samples"][0]["frame"], 3)

    def test_battle_between_saves(self):
        self.frame()
        self.wrecks(self.frame(), 5)
        self.wrecks(self.frame(), 5)
        (e,) = self.battles()
        self.assertEqual(e["samples"], [])
        self.assertEqual(e["lost"], [5, 0, 0])
        self.assertEqual(e["end"], 2)

    def test_preexisting_log_is_not_new(self):
        self.wrecks(self.frame(), 5)
        self.wrecks(self.frame(), 5)
        self.assertEqual(self.battles(), [])

    def test_previous_schema_works_without_combat_tables(self):
        self.db.executescript(
            "PRAGMA user_version=4; DROP TABLE naval_members; DROP TABLE naval_combats;"
        )
        events = []
        add_episodes(self.db, self.frames, events, pixels=self.pixels, scale=self.scale)
        self.assertEqual(events, [])
