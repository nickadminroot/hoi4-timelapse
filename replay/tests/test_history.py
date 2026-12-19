"""Small campaigns using exactly the parser's schema, without game files."""

import json
import sqlite3
import unittest
from pathlib import Path

from replay.history import history


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        schema = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"
        self.db.executescript(schema.read_text())
        self.db.execute("INSERT INTO metadata VALUES('width','512')")
        # Linear map with alternating controllers. Edge i joins i to i+1.
        self.db.executemany(
            "INSERT INTO provinces(province,state,land,landmass,x,y) VALUES(?,?,1,1,?,10)",
            ((p, p, p * 10) for p in range(1, 41)),
        )
        self.db.executemany(
            "INSERT INTO borders VALUES(?,?,?,10)",
            ((i, i, i + 1) for i in range(1, 40)),
        )

    def frame(
        self,
        n,
        lines=(),
        *,
        sides=None,
        capitals=None,
        wars=(),
        control=None,
        overrides=None,
        people=60_000,
        hours=None,
        run=1,
        game="game",
    ):
        db = self.db
        db.execute(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,?)",
            (n, 24 * n if hours is None else hours, run, game),
        )
        tags = {tag: tag for tag in ("AAA", "BBB", "CCC", "DDD")}
        tags.update(sides or {})
        db.executemany(
            "INSERT INTO countries(frame,tag,side,capital) VALUES(?,?,?,?)",
            ((n, t, side, (capitals or {}).get(t, 0)) for t, side in tags.items()),
        )
        states = {p: "AAA" if p % 2 else "BBB" for p in range(1, 41)}
        states.update(control or {})
        db.executemany(
            "INSERT INTO states VALUES(?,?,?,?)",
            ((n, s, tag, tag) for s, tag in states.items()),
        )
        db.executemany(
            "INSERT INTO overrides VALUES(?,?,?)",
            ((n, p, t) for p, t in (overrides or {}).items()),
        )
        db.executemany(
            "INSERT INTO wars(frame,a,b,start_hours) VALUES(?,?,?,?)",
            ((n, *war) for war in wars),
        )
        for local, edges in enumerate(lines, 1):
            a, b = sorted(tags[states[p]] for p in (edges[0], edges[0] + 1))
            db.execute(
                "INSERT INTO fronts VALUES(?,?,?,?,?)",
                (n, local, a, b, 10 * len(edges)),
            )
            db.executemany(
                "INSERT INTO front_edges VALUES(?,?,?,?,?)",
                ((n, local, e, e, e + 1) for e in edges),
            )
            db.executemany(
                "INSERT INTO front_totals(frame,front,side,people) VALUES(?,?,?,?)",
                ((n, local, side, people) for side in (a, b)),
            )

    def result(self):
        self.db.execute("PRAGMA query_only=ON")
        result = history(self.db)
        self.assertEqual(json.loads(json.dumps(result)), result)
        for frame in result["tracks"].values():
            self.assertEqual(len(frame), len(set(frame.values())))
        for event in result["events"]:
            self.assertIn(event["importance"], (1, 2, 3))
            if event["front"] is not None:
                self.assertIn(
                    str(event["front"]), result["tracks"][str(event["frame"])]
                )
        return result

    def test_empty(self):
        self.assertEqual(self.result(), {"tracks": {}, "links": [], "events": []})

    def test_renumber_drift_and_faction_change(self):
        self.frame(1, [(1,), (31,)])
        self.frame(2, [(31,), (3,)])  # No common provinces on the moving line.
        self.frame(3, [(4,), (31,)], sides={"AAA": "F:7"})
        self.frame(4, [(4,), (16,)], sides={"AAA": "F:7"}, control={4: "CCC"})
        t = self.result()["tracks"]
        self.assertEqual(t["1"]["1"], t["2"]["2"])
        self.assertEqual(t["2"]["2"], t["3"]["1"])
        self.assertEqual(t["1"]["2"], t["3"]["2"])
        self.assertNotIn(
            t["4"]["1"], t["3"].values()
        )  # Different enemy, identical border.
        self.assertNotIn(
            t["4"]["2"], t["3"].values()
        )  # Identical sides, distant new line.

    def test_seam_but_not_another_landmass(self):
        self.db.executemany(
            "UPDATE provinces SET x=?,landmass=? WHERE province=?",
            [(504, 1, 1), (510, 1, 2), (2, 1, 3), (8, 1, 4), (3, 2, 5), (9, 2, 6)],
        )
        self.frame(1, [(1,)])
        self.frame(2, [(3,)])
        self.frame(3, [(5,)])
        t = self.result()["tracks"]
        self.assertEqual(t["1"], t["2"])
        self.assertNotEqual(t["2"], t["3"])

    def test_distant_segments_of_same_province(self):
        self.db.executemany(
            "INSERT INTO segments VALUES(?,0,?,5,0,10)", [(1, 10), (2, 180)]
        )
        self.frame(1, [(1,)])
        self.frame(2, [(2,)])
        t = self.result()["tracks"]
        self.assertNotEqual(t["1"], t["2"])

    def test_split_and_merge_keep_longer_branch(self):
        self.frame(1, [(2, 3, 4, 5, 6, 7), (1,)])
        self.frame(2, [(2, 3), (5, 6, 7)])
        self.frame(3, [(2, 3), (5, 6, 7)])
        self.frame(4, [(2, 3, 4, 5, 6, 7)])
        h = self.result()
        t = h["tracks"]
        main, child = t["1"]["1"], t["2"]["1"]
        self.assertEqual(t["2"]["2"], main)
        self.assertEqual(t["4"]["1"], main)
        self.assertNotIn(child, t["1"].values())
        self.assertEqual(
            h["links"],
            [
                {"frame": 2, "kind": "split", "from": main, "to": child},
                {"frame": 4, "kind": "merge", "from": child, "to": main},
            ],
        )
        self.assertFalse(h["events"])

    def test_resets_do_not_create_transitions_or_reuse_tracks(self):
        self.frame(1, [(1,)], hours=100)
        self.frame(2, [(1,)], hours=10, sides={"BBB": "F:1"})
        self.frame(3, [(1,)], run=2, wars=[("AAA", "BBB", 10)])
        self.frame(4, [(1,)], run=2, game="other")
        h = self.result()
        self.assertEqual(len({r["1"] for r in h["tracks"].values()}), 4)
        self.assertFalse(h["links"] or h["events"])

    def test_group_direct_relations_before_and_after_faction_switch(self):
        pairs = [(a, b, 25) for a in ("AAA", "BBB") for b in ("CCC", "DDD")]
        self.frame(1)
        self.frame(2, sides={"AAA": "F:1", "BBB": "F:1"}, wars=pairs)
        self.frame(
            3, sides={"AAA": "F:2", "BBB": "F:2"}, wars=[(b, a, t) for a, b, t in pairs]
        )
        self.frame(4, sides={"AAA": "F:2", "BBB": "F:2"})
        events = self.result()["events"]
        wars = [e for e in events if e["kind"].startswith("war_")]
        self.assertEqual(
            [(e["kind"], e["frame"], e["value"]) for e in wars],
            [("war_start", 2, 4), ("war_end", 4, 4)],
        )
        for i, e in enumerate(wars, 1):
            self.assertIn(f"F:{i}", (e["a"], e["b"]))
            self.assertEqual(
                {frozenset(p) for p in e["pairs"]},
                {frozenset((a, b)) for a, b, _ in pairs},
            )
        self.assertEqual(
            {(e["kind"], e["b"]) for e in events if e["frame"] == 3},
            {("faction_leave", "F:1"), ("faction_join", "F:2")},
        )
        self.assertTrue(
            all(e["members"] == ["AAA", "BBB"] for e in events if "members" in e)
        )

    def test_hostility_restarts_between_saves(self):
        self.frame(1, [(1,)], wars=[("AAA", "BBB", 1)])
        self.frame(2, [(1,)], wars=[("AAA", "BBB", 25)])
        events = self.result()["events"]
        self.assertEqual(
            {e["kind"]: e["front"] for e in events}, {"war_end": None, "war_start": 1}
        )

    def test_capital_state_and_actual_land_changes(self):
        # A nominal inactive capital must not generate a mark. State transfers
        # covered by overrides must not count twice. Province 25 is a lake.
        self.db.execute("UPDATE provinces SET land=0 WHERE province=25")
        capitals = {"AAA": 1, "DDD": 1}
        taken = dict.fromkeys(range(1, 26, 2), "BBB")
        self.frame(1, capitals=capitals)
        self.frame(
            2, capitals={"AAA": 27, "DDD": 1}, overrides=taken, control={1: "BBB"}
        )
        self.frame(3, capitals={"AAA": 27, "DDD": 1}, control=taken)
        self.frame(4, capitals=capitals)
        self.frame(5, capitals={"AAA": 3})
        events = self.result()["events"]
        self.assertEqual(
            [(e["frame"], e["kind"]) for e in events],
            [
                (2, "capital_lost"),
                (2, "territory_gain"),
                (4, "capital_return"),
                (4, "territory_return"),
                (5, "capital_move"),
            ],
        )
        self.assertEqual(
            (events[0]["a"], events[0]["b"], events[0]["state"]), ("AAA", "BBB", 1)
        )
        self.assertEqual((events[1]["value"], events[1]["returned"]), (12, 0))
        self.assertEqual((events[3]["value"], events[3]["returned"]), (12, 12))
        self.assertEqual((events[4]["previous"], events[4]["state"]), (1, 3))

    def test_third_controller_of_occupied_capital_and_reset(self):
        capitals = {"AAA": 1}
        self.frame(1, capitals=capitals)
        self.frame(2, capitals=capitals, control={1: "BBB"})
        self.frame(3, capitals=capitals, control={1: "CCC"})
        self.frame(4, capitals=capitals, control={1: "BBB"}, run=2)
        self.frame(5, capitals=capitals, run=2)
        events = self.result()["events"]
        self.assertEqual(
            [e["kind"] for e in events], ["capital_lost", "capital_control"]
        )
        change = events[1]
        self.assertEqual(
            (change["a"], change["b"], change["capital_of"]), ("CCC", "BBB", "AAA")
        )

    def test_no_peak_for_small_pocket_with_large_assigned_force(self):
        for n in range(1, 9):
            self.frame(n, [(1,)], people=1_100_000 if n == 4 else 800_000)
        self.assertFalse(self.result()["events"])

    def test_open_peak_close_and_suppress_transient_fragments(self):
        self.frame(1)
        for n in range(2, 9):
            main = tuple(range(1, 7))
            self.frame(
                n,
                [main, (35,)] if n == 4 else [main],
                people=600_000 if n == 5 else 200_000,
            )
        self.frame(9)
        events = self.result()["events"]
        self.assertEqual(
            [(e["frame"], e["kind"], e["front"], e["value"]) for e in events],
            [
                (2, "front_open", 1, 400_000),
                (5, "front_peak", 1, 1_200_000),
                (9, "front_close", None, 400_000),
            ],
        )
        self.assertEqual(len({e["track"] for e in events}), 1)


if __name__ == "__main__":
    unittest.main()
