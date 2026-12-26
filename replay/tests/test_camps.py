"""Synthetic diplomatic histories. No dependency on a particular campaign or mod."""

import json
import sqlite3
import unittest
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.atlas import _leaders
from replay.camps import CAMPS, _history, _naval_history, at, solve
from replay.details import detail
from replay.library import Library

A, B = CAMPS


def snapshot(frame, countries, wars=(), groups=None, original=None, subjects=None):
    nations = {
        tag: (
            (groups or {}).get(tag, tag),
            (original or {}).get(tag, tag),
            (subjects or {}).get(tag),
        )
        for tag in countries
    }
    enemies = defaultdict(set)
    for a, b in wars:
        enemies[a].add(b)
        enemies[b].add(a)
    return 1, frame, nations, enemies


class CampHistory(unittest.TestCase):
    def test_leader_changes_and_older_databases(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        self.assertEqual(_leaders(db), {})
        db.executescript("""
            CREATE TABLE faction_leaders(frame INTEGER, faction INTEGER, tag TEXT);
            INSERT INTO faction_leaders VALUES
                (1,1,'BBB'), (2,1,'BBB'), (1,2,'CCC'), (3,1,'AAA'), (5,1,'BBB');
        """)
        self.assertEqual(
            _leaders(db),
            {"F:1": [[1, "BBB"], [3, "AAA"], [5, "BBB"]], "F:2": [[1, "CCC"]]},
        )

    def test_indirect_prewar_chain_and_unrelated_wars(self):
        tags = "abcdefxy"
        history = _history(
            [
                snapshot(1, tags),
                snapshot(2, tags, ["bc", "xy"]),
                snapshot(3, tags, ["bd"]),
                snapshot(4, tags, ["ae", "eb"], {"e": "F:2", "d": "F:2"}),
            ]
        )
        plan = solve([history], "a")
        self.assertEqual(at(plan, 1), {"a": A, "b": A, "c": B, "d": B, "e": B})
        self.assertEqual(at(plan, 4)["F:2"], B)
        self.assertFalse(plan["conflicts"])
        self.assertEqual(at(solve([history], "x"), 1), {"x": A, "y": B})
        with self.assertRaises(ValueError):
            solve([history], "f")

    def test_peace_join_departure_and_second_switch(self):
        history = _history(
            [
                snapshot(1, "abc"),
                snapshot(2, "abc", ["ab"]),
                snapshot(3, "abc", ["ab"]),  # Still at war after a capitulation.
                snapshot(4, "abc", groups={"a": "F:1", "b": "F:1"}),
                snapshot(
                    5, "abc", ["bc", "ac"]
                ),  # Left the faction, still fighting together.
                snapshot(6, "abc", ["ab", "ac"]),
            ]
        )
        plan = solve([history], "a")
        self.assertEqual(plan["spans"]["b"], [[1, 3, B], [4, 5, A], [6, 6, B]])
        self.assertEqual(plan["spans"]["c"], [[1, 6, B]])
        self.assertFalse(plan["conflicts"])

    def test_new_subject_then_later_confirmation_and_reused_tag(self):
        history = _history(
            [
                snapshot(1, "abcx", ["ab", "ax"]),
                snapshot(2, "abc", subjects={"b": "puppet"}),
                snapshot(
                    3,
                    "abcx",
                    ["ac", "bc", "cx"],
                    original={"x": "other"},
                    subjects={"b": "puppet"},
                ),
            ]
        )
        plan = solve([history], "a")
        self.assertEqual(plan["spans"]["b"], [[1, 1, B], [2, 3, A]])
        self.assertEqual(plan["spans"]["x"], [[1, 1, B], [3, 3, A]])

    def test_rollback_never_links_histories(self):
        history = [
            _history([snapshot(1, "abc", ["ab"])]),
            _history([snapshot(2, "abc", ["ac"])]),
        ]
        plan = solve(history, "a")
        self.assertEqual(at(plan, 1), {"a": A, "b": B})
        self.assertEqual(at(plan, 2), {"a": A, "c": B})
        self.assertFalse(solve([_history([snapshot(1, "abc")])])["actors"])

    def test_three_way_war_keeps_direct_enemies_and_reports_conflict(self):
        history = _history([snapshot(1, "abc", ["ab", "bc", "ac"])])
        plan = solve([history], "c")
        self.assertEqual(at(plan, 1), {"a": B, "b": B, "c": A})
        self.assertEqual(plan["conflicts"], [[1, "a", "b"]])

    def test_preference_survives_reopening_without_changing_other_campaigns(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ["first", "other"]:
                d = root / name
                d.mkdir()
                (d / "campaign.json").write_text(
                    json.dumps({"id": name, "source": "", "created": 0})
                )
            recording = root / "first" / "campaign.json"
            original = recording.read_bytes()
            colors = {"AAA": {"F:B": "CCC"}}
            (recording.parent / "camp-colors.json").write_text(json.dumps(colors))
            names = {"AAA": {"F:A": "North", "F:B": "South"}}
            (recording.parent / "camp-names.json").write_text(json.dumps(names))
            first = Library(root)
            first.set_camps(first.get("first"), "AAA")
            second = Library(root)
            self.assertEqual(second.get("first").item["camps"], "AAA")
            self.assertEqual(second.get("first").item["campColors"], colors)
            self.assertNotIn("campColors", second.get("other").item)
            self.assertEqual(second.get("first").item["campNames"], names)
            self.assertNotIn("campNames", second.get("other").item)
            self.assertNotIn("camps", second.get("other").item)
            second.set_camps(second.get("first"), "")
            self.assertFalse(Library(root).get("first").item["camps"])
            self.assertEqual(recording.read_bytes(), original)

    def test_historical_drilldowns_use_event_date(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        year = 1936
        jan = (year + 5000) * 365 * 24
        feb = jan + 31 * 24
        db.executemany(
            "INSERT INTO frames(frame,run,hours) VALUES(?,1,?)", [(1, jan), (2, feb)]
        )
        db.executemany(
            "INSERT INTO battles(frame,battle,hours) VALUES(2,?,?)",
            [(1, feb - 1), (2, feb)],
        )
        db.executemany(
            "INSERT INTO battle_countries(frame,battle,attacker,tag) VALUES(2,?,1,?)",
            [(1, "b"), (2, "b")],
        )
        db.executemany(
            "INSERT INTO sunk_ships(frame,tag,killer_tag,hours) VALUES(2,?,?,?)",
            [("b", "x", feb - 1), ("b", "x", feb)],
        )
        db.executemany(
            "INSERT INTO sunk_convoys(frame,owner,killer,month,convoys) VALUES(2,?,?,?,?)",
            [("b", "x", year * 12, 3), ("b", "x", year * 12 + 1, 7)],
        )
        plan = {
            "spans": {"a": [[1, 2, A]], "b": [[1, 1, B], [2, 2, A]], "c": [[1, 2, B]]}
        }
        navy = _naval_history(db, plan)
        for camp, number, count, time in [(B, 1, 3, feb - 1), (A, 2, 7, feb)]:
            self.assertEqual(navy[camp][2], [1, 0, count])
            result = detail(db, "battles", 2, code=camp, plan=plan)
            self.assertEqual([b["battle"] for b in result], [number])
            self.assertEqual(result[0]["attack"]["members"], ["b"])
            losses = detail(db, "losses", 2, code=camp, plan=plan)
            self.assertEqual([s["hours"] for s in losses["ships"]], [time])
            self.assertEqual([s["convoys"] for s in losses["convoys"]], [count])
