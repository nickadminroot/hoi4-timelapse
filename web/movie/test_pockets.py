"""Small synthetic save series for the MP pocket inventory and plan audit."""

import gzip
import json
import sqlite3
import struct
import tempfile
import unittest
from pathlib import Path

from replay.movie_pockets import audit_losses, branch
from web.movie.pockets import (
    check_visibility,
    continuations,
    coverage,
    manifest,
    periods_for,
    summarize,
)

SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"


class Pockets(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA.read_text(encoding="utf-8"))
        self.frames = []
        # 1 (defenders) can reach rear 4 via bridge 2. Province 3 is hostile.
        self.db.executemany(
            "INSERT INTO provinces(province,state,land,impassable) VALUES(?,?,1,0)",
            [(i, i) for i in range(1, 5)],
        )
        self.db.executemany(
            "INSERT INTO borders(border,a,b) VALUES(?,?,?)",
            [(1, 1, 3), (2, 1, 2), (3, 2, 4)],
        )

    def test_visibility_counts_only_the_longest_uninterrupted_result(self):
        plan = {"scene": {"seconds": 5}, "fps": 10}
        manifest = {"required": ["ring-1", "ring-2", "ring-3"]}
        events = [
            {"key": "ring-1", "resultSpans": [[2, 18], [21, 38]], "frames": 50},
            {"key": "ring-2", "resultSpans": [[25, 45]]},
        ]
        report = {"frames": 50, "fps": 10, "events": events}
        result = {"ok": True, "conflicts": []}
        check_visibility(plan, manifest, result, report, 2)
        self.assertFalse(result["ok"])
        self.assertEqual(result["longestResultFrames"], {"ring-1": 17, "ring-2": 20})
        self.assertEqual(len(result["conflicts"]), 2)
        with self.assertRaisesRegex(ValueError, "frame rate"):
            check_visibility(plan, manifest, result, dict(report, fps=12), 1)

    def frame(
        self,
        inside=(),
        bridge="BBB",
        owner="AAA",
        loss=0,
        hours=None,
        ring=False,
        run=1,
    ):
        n = len(self.frames) + 1
        self.frames.append(
            {
                "frame": n,
                "run": run,
                "game_id": "g",
                "hours": n * 24 if hours is None else hours,
                "date": str(n),
            }
        )
        self.db.execute(
            "INSERT INTO frames(frame,run,game_id,hours) VALUES(:frame,:run,:game_id,:hours)",
            self.frames[-1],
        )
        for tag in ["AAA", "BBB", "CCC"]:
            self.db.execute(
                "INSERT INTO countries(frame,tag,side,fighting) VALUES (?,?,?,1)",
                (n, tag, "B" if tag == "BBB" else "A"),
            )
        self.db.execute(
            "INSERT INTO wars(frame,a,b,start_hours,casualties_a,casualties_b) VALUES(?,?,?,1,?,0)",
            (n, "AAA", "BBB", loss),
        )
        self.db.executemany(
            "INSERT INTO states(frame,state,controller) VALUES (?,?,?)",
            [(n, 1, owner), (n, 2, bridge), (n, 3, "BBB"), (n, 4, "AAA")],
        )
        if bridge == "BBB":
            self.db.execute("INSERT INTO front_edges VALUES(?,1,3,2,4)", (n,))
        if owner == "AAA":
            self.db.execute("INSERT INTO front_edges VALUES(?,1,1,1,3)", (n,))
            if ring:
                self.db.execute(
                    "INSERT INTO pockets(frame,pocket,kind,side,area_km2) VALUES(?,1,'ring','A',1)",
                    (n,),
                )
                self.db.execute("INSERT INTO pocket_edges VALUES(?,1,1)", (n,))
        self.db.executemany(
            "INSERT INTO units(frame,kind,unit,tag,combat_tag,side,province,people,template) VALUES(?,'D',?,'AAA','AAA','A',?,100,1)",
            [(n, u, 1) for u in inside] + [(n, 100, 4)],
        )
        return n

    def inventory(self, periods=None):
        events, proofs, review = audit_losses(
            self.db,
            self.frames,
            {i: 1 for i in range(1, 5)},
            1,
            periods or {"AAA": [[1, len(self.frames)]]},
        )
        rows, _, required = summarize(
            events,
            {},
            proofs,
            self.frames,
            {i: (i, 0) for i in range(1, 5)},
            {1},
            1,
            len(self.frames),
        )
        return rows, required, review

    def combat(self, n, loss):
        self.db.execute(
            """INSERT INTO land_combat(frame,battle,province,duration,attacker,tags,people)
                           VALUES(?,1,1,?,0,'AAA',?)""",
            (n, 24, loss),
        )

    def test_continuing_battle_only_uses_the_change_and_requires_local_evidence(self):
        self.frame([1, 2], ring=True)
        self.frame([2], ring=True, loss=500)
        self.assertEqual(self.inventory()[1], [])
        self.combat(1, 200)
        self.combat(2, 200)
        self.assertEqual(self.inventory()[1], [])
        self.db.execute("UPDATE land_combat SET people=300 WHERE frame=2")
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-1-1"])
        self.assertEqual(rows[0]["losses"][0]["ongoingLoss"], 100)

    def test_island_occupied_before_arrival_replenished_as_division_lost(self):
        self.db.execute("DELETE FROM borders WHERE a=1 OR b=1")
        self.frame([10])
        self.frame([10, 1])
        self.frame([10, 2], loss=100)
        self.frame([], loss=100)
        self.db.execute("UPDATE units SET province=4 WHERE frame=4 AND unit=100")
        self.combat(3, 100)
        self.db.execute("""INSERT INTO land_combat(frame,battle,province,duration,attacker,tags,people)
                           VALUES(3,1,1,24,1,'BBB',0)""")
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-2-1"])
        self.assertEqual(rows[0]["playerLost"], 1)
        self.assertEqual(rows[0]["losses"][0]["id"], 1)

    def test_partial_escape_when_last_exit_falls(self):
        self.frame([1, 2], bridge="AAA")
        self.frame([2], owner="BBB", loss=100)
        self.db.execute("UPDATE units SET province=4 WHERE frame=2 AND unit=2")
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-2-1"])
        self.assertEqual(
            (rows[0]["lost"], rows[0]["out"], rows[0]["reason"]), (1, 1, "escaped")
        )

    def test_no_cross_side_attribution(self):
        self.frame([1], ring=True)
        self.frame(owner="BBB", loss=100)
        self.db.execute("UPDATE countries SET side='B' WHERE frame=2 AND tag='AAA'")
        self.assertEqual(self.inventory()[1], [])

    def test_mixed_isolated_position(self):
        self.frame([1, 2])
        self.frame(owner="BBB", loss=100)
        self.db.execute(
            "UPDATE units SET tag='CCC',combat_tag='CCC' WHERE frame=1 AND unit=2"
        )
        self.db.execute(
            "INSERT INTO units(frame,kind,unit,tag,side,province,people) VALUES(2,'D',101,'CCC','A',4,100)"
        )
        self.db.executescript("""
        INSERT INTO wars(frame,a,b,start_hours,casualties_a,casualties_b)
          VALUES(1,'CCC','BBB',1,0,0),(2,'CCC','BBB',1,100,0);
        """)
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-1-1"])
        self.assertEqual((rows[0]["playerLost"], rows[0]["lost"]), (1, 2))

    def test_equal_hours_continue_a_cut_but_rollback_is_a_branch(self):
        # The main part must remain larger after the bridge is captured.
        self.db.execute(
            "INSERT INTO provinces(province,state,land,impassable) VALUES(5,4,1,0)"
        )
        self.db.execute("INSERT INTO borders(border,a,b) VALUES(4,4,5)")
        self.frame([1, 2], bridge="AAA")
        self.frame([1, 2], hours=48)
        self.frame([1, 2], hours=48)
        self.frame([2], loss=100)
        self.combat(4, 100)
        rows, keys, _ = self.inventory({"AAA": [[1, 3]]})
        self.assertEqual(keys, ["ring-2-1"])
        self.assertEqual(
            (rows[0]["lost"], rows[0]["inside"], rows[0]["category"]), (1, 1, "coast")
        )
        self.assertFalse(rows[0]["complete"])
        self.assertEqual(self.inventory({"AAA": [[1, 2], [4, 4]]})[1], [])
        self.frame([1], hours=1)
        self.assertEqual(len(branch(self.frames, 2, 3)), 4)
        with self.assertRaises(ValueError):
            branch(self.frames, 1, 5)
        self.frame(run=2)
        with self.assertRaises(ValueError):
            branch(self.frames, 5, 6)

    def test_players_and_ownership_at_last_presence_only(self):
        self.frame([1], ring=True)
        self.frame([1], ring=True)
        self.frame(owner="BBB", loss=100)
        self.db.execute(
            "UPDATE units SET tag='CCC',combat_tag='AAA' WHERE unit=1 AND frame=2"
        )
        self.db.execute(
            "INSERT INTO units(frame,kind,unit,tag,side,province,people) VALUES(3,'D',101,'CCC','A',4,100)"
        )
        self.assertEqual(self.inventory()[1], [])  # volunteer's host alone
        self.db.execute(
            "INSERT INTO templates(revision,template,country) VALUES(1,1,'AAA')"
        )
        self.db.execute("INSERT INTO division_templates VALUES(2,1,1)")
        self.db.execute("INSERT INTO personnel VALUES(2,1,'AAA',100,100)")
        rows, keys, _ = self.inventory({"AAA": [[1, 2]], "CCC": [[2, 3]]})
        self.assertEqual(keys, ["ring-1-1"])
        self.assertEqual(rows[0]["playerLost"], 1)
        self.assertEqual(rows[0]["losses"][0]["players"], ["AAA", "CCC"])
        self.assertEqual(rows[0]["playerByTag"], {"CCC": 1})
        self.assertTrue(rows[0]["ring"])
        self.assertEqual(self.inventory()[1], keys)

    def test_disappearance_on_entry_and_movement_out(self):
        self.frame([1, 2, 3], bridge="AAA")
        self.frame([2, 3], loss=100, ring=True)
        self.frame([3], loss=100, ring=True)
        self.combat(2, 100)
        self.db.execute(
            'UPDATE units SET province=4,tag="CCC" WHERE frame=3 AND unit=3'
        )
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-2-1"])
        self.assertEqual(
            (rows[0]["lost"], rows[0]["out"], rows[0]["unknown"]), (1, 1, 1)
        )
        self.assertEqual(rows[0]["reason"], "uncertain")

    def test_no_fictitious_losses(self):
        self.frame([1, 2, 3, 4], ring=True)
        self.frame([2, 4, 5], ring=True, loss=200)
        self.frame([1, 2, 4, 5], ring=True, loss=200)
        self.db.execute("UPDATE units SET name='Replacement' WHERE unit IN(3,5)")
        rows, keys, review = self.inventory()
        self.assertEqual(keys, [])
        self.assertEqual(
            {x["reason"] for x in review}, {"reappeared", "possibleReplacement"}
        )
        self.assertEqual(rows[0]["inside"], 4)
        self.assertEqual(rows[0]["lost"], 0)
        self.assertIsNone(rows[0]["end"])

    def test_insufficient_war_total_for_mass_disappearance(self):
        self.frame([1, 2], ring=True)
        self.frame(owner="BBB", loss=100)
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, [])
        self.assertEqual(rows[0]["unknown"], 2)
        self.db.execute("INSERT INTO nations(frame,tag,capitulated) VALUES(2,'AAA',1)")
        self.db.execute("UPDATE wars SET casualties_a=500 WHERE frame=2")
        self.assertEqual(self.inventory()[1], [])

    def test_last_exit_but_no_ring_seen(self):
        self.frame([1], bridge="AAA")
        self.frame(owner="BBB", loss=100)
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-2-1"])
        self.assertEqual(rows[0]["category"], "betweenSaves")
        self.assertEqual(rows[0]["end"], 2)
        self.assertFalse(rows[0]["ring"])
        self.db.execute('UPDATE states SET controller="AAA" WHERE state=2 AND frame=2')
        self.assertEqual(self.inventory()[1], [])

    def test_long_gap_requires_local_confirmation(self):
        self.frame([1], ring=True)
        self.frame(owner="BBB", hours=500, loss=500)
        self.assertEqual(self.inventory()[1], [])
        self.db.executescript("""
        INSERT INTO battles(frame,battle,hours,province) VALUES(2,1,480,1),(2,2,480,1);
        INSERT INTO battle_sides(frame,battle,attacker,people_lost) VALUES(2,1,0,100),(2,1,1,4),(2,2,0,100),(2,2,1,4);
        INSERT INTO battle_countries VALUES(2,1,0,'AAA'),(2,1,1,'BBB'),(2,2,0,'AAA'),(2,2,1,'BBB');
        """)
        rows, keys, _ = self.inventory()
        self.assertEqual(keys, ["ring-1-1"])
        self.assertEqual(rows[0]["confidence"], "corroborated")
        self.assertEqual(rows[0]["losses"][0]["defenceLoss"], 100)

    def test_lobby_candidates_collapse_coop_and_allow_return(self):
        for _ in range(4):
            self.frame()
        self.db.executescript(
            "INSERT INTO player_seats VALUES(1,'AAA',2),(2,'AAA',1),(3,'AAA',0),(4,'AAA',1)"
        )
        self.assertEqual(
            periods_for(self.db, {}, self.frames, None),
            ({"AAA": [[1, 2], [4, 4]]}, "lobby"),
        )
        for spans in ([[2, 1]], [[0, 1]], [[1, 3], [3, 4]], [[1, True]], [[1, 5]]):
            with self.assertRaises(ValueError):
                periods_for(self.db, {}, self.frames, {"AAA": spans})
        self.db.execute("DROP TABLE player_seats")
        with self.assertRaises(ValueError):
            periods_for(self.db, {"playerCountries": ["AAA"]}, self.frames, None)

    def test_link_a_shifted_duplicate_only_while_the_same_id_is_inside(self):
        def event(frame, province, until):
            return {
                "frame": frame,
                "province": province,
                "episode": {"roster": [{"first": frame, "until": until, "id": 30}]},
            }

        prior = {"ring-5-3": event(5, 3, 7)}
        self.assertEqual(
            continuations(prior, [event(3, 1, 7)]), {"ring-5-3": ["ring-3-1"]}
        )
        self.assertEqual(continuations(prior, [event(3, 1, 5)]), {"ring-5-3": []})

    def test_nearby_surrender_does_not_prove_the_last_exit_was_cut(self):
        self.frame([1], bridge="AAA")
        self.frame(bridge="AAA", owner="BBB", loss=100)
        self.db.executescript("""
            INSERT INTO battles(frame,battle,hours,province) VALUES(2,1,30,2);
            INSERT INTO battle_sides(frame,battle,attacker,people_lost) VALUES(2,1,0,100),(2,1,1,0);
            INSERT INTO battle_countries VALUES(2,1,0,'AAA'),(2,1,1,'BBB');
        """)
        _, keys, review = self.inventory()
        self.assertEqual(keys, [])
        self.assertEqual(review[0]["nearbyMatches"], [2])
        self.assertEqual(review[0]["reason"], "noSeverance")

    def test_full_manifest_old_database_and_insets(self):
        self.frame([1], bridge="AAA")
        self.frame([1])
        self.frame(owner="BBB", loss=100)
        self.db.execute("DROP TABLE player_seats")
        self.db.executescript(
            "DROP TABLE land_participants; DROP TABLE division_ids; DROP TABLE land_combat;"
        )
        self.db.execute("PRAGMA user_version=5")
        self.db.commit()
        plan = {"playerPeriods": {"AAA": [[1, 3]]}, "scene": {}}
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            target = sqlite3.connect(root / "campaign.sqlite")
            self.db.backup(target)
            target.close()
            (root / "campaign.json").write_text(json.dumps({"id": "game", "count": 3}))

            def write(name, data):
                (root / name).write_bytes(gzip.compress(json.dumps(data).encode()))

            write("meta.gz", {"frames": self.frames, "events": [], "scale": 1})
            write(
                "atlas.gz",
                {
                    "provinces": [
                        [i, i, 0, i, 0, i != 0, 0, 0, "ocean" if not i else ""]
                        for i in range(5)
                    ]
                },
            )
            (root / "raster.gz").write_bytes(
                gzip.compress(struct.pack("<4I5H", 5, 1, 2, 0, 0, 1, 2, 3, 4))
            )
            result = manifest(root, plan)
        k = "ring-2-1"
        self.assertEqual(result["coverage"]["missing"], [k])
        inset = {"event": k, "events": [{"key": k}]}
        plan["scene"]["insets"] = [inset]
        self.assertFalse(coverage(plan, result)["ok"])
        plan["pocketEvents"] = result["pocketEvents"]
        self.assertTrue(coverage(plan, result)["ok"])
        inset.pop("events")
        self.assertTrue(coverage(plan, result)["ok"])
        plan["scene"]["events"] = [{"key": k}]
        self.assertFalse(coverage(plan, result)["ok"])
        plan["scene"]["insets"] = []
        self.assertTrue(coverage(plan, result)["ok"])
        plan["scene"]["events"] = [{"key": k, "hold": 0}]
        self.assertFalse(coverage(plan, result)["ok"])
        plan["scene"]["events"] = []
        plan["scene"]["insets"] = [{"from": 3, "to": 3, "events": [{"key": k}]}]
        self.assertFalse(coverage(plan, result)["ok"])
        plan["scene"]["insets"][0]["from"] = 2
        self.assertTrue(coverage(plan, result)["ok"])
        cut = plan["scene"]["insets"][0]
        cut.update({"clip": True, "from": 3})
        self.assertTrue(coverage(plan, result)["ok"])
        cut.update({"from": 1, "to": 2})
        self.assertIn(f"{k} outcome outside its inset", coverage(plan, result)["conflicts"])
        result["events"][0]["end"] = None
        self.assertFalse(coverage(plan, result)["ok"])
        cut["to"] = 3
        self.assertTrue(coverage(plan, result)["ok"])
        plan["playerPeriods"] = {"AAA": [[1, 1]]}
        self.assertFalse(coverage(plan, result)["ok"])


if __name__ == "__main__":
    unittest.main()
