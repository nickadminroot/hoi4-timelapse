"""Land journal fixtures with no encirclement geometry."""

import sqlite3
import unittest
from pathlib import Path

from replay.overruns import overruns
from replay.timeline import add_episodes


class Overruns(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.executescript("""
           INSERT INTO borders(border,a,b) VALUES(1,10,20);
           INSERT INTO templates(revision) VALUES (1),(2);
           INSERT INTO battalions VALUES (1,'line','heavy_armor');
        """)
        self.frames = []
        for n in range(1, 6):
            db.execute(
                "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,1,'g')",
                (n, n * 24),
            )
            self.frames.append({"frame": n, "hours": n * 24, "run": 1, "game_id": "g"})
            db.executemany(
                "INSERT INTO countries(frame,tag,side) VALUES(?,?,?)",
                [(n, "GER", "F:1"), (n, "ITA", "F:1"), (n, "ENG", "F:2")],
            )
            db.executemany(
                "INSERT INTO division_templates VALUES(?,?,?)", [(n, 1, 1), (n, 2, 2)]
            )
            db.execute("INSERT INTO models VALUES(?,?,100)", (n, n))
        self.battle = 0

    def unit(self, n, unit, men=100, tag="GER", p=10):
        self.db.execute(
            """INSERT INTO units(frame,unit,kind,people,tag,province,template)
                        VALUES(?,?,'D',?,?,?,?)""",
            (n, unit, men, tag, p, 1 if tag == "GER" else 2),
        )
        self.db.execute("INSERT INTO stock VALUES(?,'D',?,1,?,100000)", (n, unit, n))

    def report(self, n, h, men=100, tag="GER", stock=1, flag=True, other=0, won=False):
        self.battle += 1
        b = self.battle
        self.db.execute(
            "INSERT INTO battles(frame,battle,hours,province,overrun,defensive_victory) VALUES(?,?,?,20,?,?)",
            (n, b, h, flag, won),
        )
        self.db.executemany(
            "INSERT INTO battle_sides VALUES(?,?,?,?,?,0)",
            [(n, b, 0, 1, men), (n, b, 1, 2, other)],
        )
        self.db.executemany(
            "INSERT INTO battle_countries VALUES(?,?,?,?)",
            [(n, b, 0, tag), (n, b, 1, "ENG")],
        )
        self.db.execute(
            "INSERT INTO battle_equipment VALUES(?,?,0,0,?,?)",
            (n, b, n, 100000 * stock),
        )

    def test_mixed_allies_grouped_once_with_distinct_nearby_losses(self):
        # Four armored losses without the flag precede the three duplicated
        # overrun reports. Model IDs are local to a snapshot.
        self.unit(1, 8)
        self.report(2, 36, flag=False)
        for unit in (3, 7, 30):
            self.unit(2, unit)
        self.report(3, 60, 300, stock=3, flag=False)
        for unit, men, tag in [(2, 95, "GER"), (6, 97, "GER"), (11, 100, "ITA")]:
            self.unit(3, unit, men, tag)
            for n in (4, 4, 5):
                self.report(n, 91, men, tag)
        events = []
        add_episodes(self.db, self.frames, events, pixels={}, scale=7)
        (event,) = events
        self.assertEqual(
            (event["frame"], event["kind"], event["members"]),
            (4, "overrun", ["GER", "ITA"]),
        )
        ep = event["episode"]
        self.assertEqual(
            (ep["lost"], ep["hours"], ep["samples"][0]["people"]), (3, 91, 292)
        )
        self.assertEqual([u["id"] for u in ep["nearby"]], [8, 3, 7, 30])
        self.assertEqual(sum(u["tank"] for u in ep["roster"] + ep["nearby"]), 6)

    def test_no_false_flag_after_reload_or_two_sided_battle(self):
        self.report(1, 24)
        self.report(2, 24)
        self.report(2, 27, flag=False)
        self.report(3, 27)
        self.report(3, 65, other=12)
        self.report(3, 66, won=True)
        self.assertEqual(overruns(self.db, self.frames, [], {}), [])

    def test_distinct_equipment_and_hours_are_not_duplicates(self):
        self.report(3, 35)
        self.report(3, 35, stock=2)
        self.report(3, 36)
        a, b = overruns(self.db, self.frames, [], {})
        self.assertEqual((a["frame"], b["frame"]), (2, 2))
        self.assertEqual((a["value"], b["value"]), (2, 1))
        self.assertEqual(a["episode"]["roster"], [])

    def test_journal_precedes_removal_on_the_same_tick(self):
        self.unit(2, 9)
        self.unit(2, 10, men=102)
        self.report(2, 48)
        self.report(2, 48, men=102, stock=2)
        (event,) = overruns(self.db, self.frames, [], {})
        self.assertEqual(event["frame"], 2)
        self.assertEqual([u["id"] for u in event["episode"]["roster"]], [9])

    def test_siege_overlap_and_limits_on_inference(self):
        self.unit(1, 1)
        self.report(2, 36, flag=False, stock=0)
        self.unit(2, 2)
        self.unit(2, 3, p=99)
        self.unit(5, 2)  # the ID returns
        self.report(3, 54, flag=False)
        self.unit(3, 4)
        self.report(4, 90)
        siege = {
            "episode": {
                "type": "pocket",
                "roster": [{"id": 4, "status": "lost", "until": 4}],
            }
        }
        (event,) = overruns(self.db, self.frames, [siege], {})
        self.assertEqual(event["episode"]["inPocket"], 1)
        self.assertEqual(event["episode"]["nearby"], [])

    def test_replayed_battle_is_owned_once_per_branch(self):
        for n in (3, 4, 5):
            self.db.execute(
                "UPDATE frames SET run=2,hours=hours-48 WHERE frame=?", (n,)
            )
            self.frames[n - 1].update(run=2, hours=n * 24 - 48)
        for n in (2, 4, 5):
            self.report(n, 36)
        self.unit(1, 10)
        self.unit(3, 10)
        events = overruns(self.db, self.frames, [], {})
        self.assertEqual(
            [(e["frame"], e["episode"]["roster"][0]["id"]) for e in events],
            [(2, 10), (4, 10)],
        )

    def sparse(self, step=168):
        self.db.execute("UPDATE frames SET hours=frame*?", (step,))
        for f in self.frames:
            f["hours"] = f["frame"] * step

    def test_weekly_standalone_and_late_journal(self):
        self.sparse()
        for u in [8, 9, 10]:
            self.unit(1, u)
        for n in (3, 3, 4):
            self.report(n, 240, 300, stock=3, flag=False, other=25)
        events = []
        add_episodes(self.db, self.frames, events, pixels={}, scale=7)
        (event,) = events
        self.assertEqual(
            (event["kind"], event["frame"], event["value"]), ("loss", 2, 3)
        )
        (b,) = event["episode"]["battles"]
        self.assertEqual(
            (b["hours"], b["frame"], b["opposing"], b["stockMatch"]), (240, 3, 25, 100)
        )
        self.assertEqual(b["ids"], [8, 9, 10])

    def test_attackers_and_defenders_can_both_lose_units(self):
        self.unit(1, 8)
        self.unit(1, 15, tag="ENG")
        self.report(2, 39, flag=False, other=100)
        self.db.execute("INSERT INTO battle_equipment VALUES(2,1,1,0,2,100000)")
        found = overruns(self.db, self.frames, [], {})
        self.assertEqual(
            [(e["members"], e["episode"]["battles"][0]["attacker"]) for e in found],
            [(["GER"], False), (["ENG"], True)],
        )

    def test_weekly_overrun_and_nearby_in_same_interval(self):
        self.sparse()
        self.unit(1, 1)
        self.unit(1, 2, men=120)
        self.unit(1, 3, men=120)
        self.report(2, 235, 240, stock=2, flag=False)
        self.report(2, 285)
        (event,) = overruns(self.db, self.frames, [], {})
        ep = event["episode"]
        self.assertEqual([u["id"] for u in ep["roster"]], [1])
        self.assertEqual([u["id"] for u in ep["nearby"]], [2, 3])
        self.assertEqual(ep["battles"][0]["hours"], 235)

    def test_reload_batch_suppresses_singletons_but_preserves_report_pairs(self):
        self.report(3, 52, other=23)
        self.report(3, 53)
        self.report(3, 54)
        self.report(3, 54)
        (event,) = overruns(self.db, self.frames, [], {})
        self.assertEqual(
            (event["kind"], event["episode"]["hours"], event["value"]),
            ("overrun", 54, 1),
        )

    def test_ambiguous_reports_and_units_do_not_get_arbitrary_ids(self):
        self.unit(1, 1)
        self.unit(1, 2)
        self.report(2, 36, flag=False)
        self.unit(2, 3)
        self.report(3, 55, flag=False)
        self.report(3, 58, flag=False)
        self.assertEqual(overruns(self.db, self.frames, [], {}), [])

    def test_replacements_capitulations_and_wrong_models(self):
        self.unit(1, 1)
        self.unit(2, 2)
        self.db.execute("UPDATE units SET name='Named unit'")
        self.report(2, 36, flag=False)
        self.report(3, 51, flag=False)
        self.db.execute("INSERT INTO nations(frame,tag,capitulated) VALUES(3,'GER',1)")
        self.unit(3, 3)
        self.report(4, 79, flag=False)
        self.db.execute("UPDATE models SET revision=999 WHERE frame=4")
        self.assertEqual(overruns(self.db, self.frames, [], {}), [])

    def test_sparse_weak_match_excluded_and_pocket_not_recounted(self):
        self.sparse(24 * 21)
        self.unit(1, 1)
        self.report(2, 600, men=107, flag=False)
        self.unit(2, 2)
        self.report(3, 1150, flag=False)
        siege = {
            "episode": {
                "type": "pocket",
                "roster": [{"id": 2, "status": "lost", "until": 3}],
            }
        }
        self.assertEqual(overruns(self.db, self.frames, [siege], {}), [])

    def test_long_gap_requires_the_entire_group(self):
        self.sparse(24 * 21)
        self.unit(1, 1, men=150)
        self.unit(1, 2)
        self.unit(1, 3)
        self.report(2, 600, men=250, stock=2, flag=False)
        self.assertEqual(overruns(self.db, self.frames, [], {}), [])

    def test_legacy_schema_keeps_the_old_path(self):
        self.db.executescript(
            "PRAGMA user_version=9; ALTER TABLE battles DROP COLUMN overrun;"
        )
        events = []
        add_episodes(self.db, self.frames, events, pixels={}, scale=7)
        self.assertEqual(events, [])
