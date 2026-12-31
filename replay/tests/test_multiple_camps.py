"""Independent wars, changing alliances and historical ownership in multi mode."""

import sqlite3
import unittest
from itertools import combinations, product
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.camps import CAMPS, _history, at, camp_codes, camps, solve
from replay.tests.test_camps import snapshot


def multi(*frames):
    return solve([_history(frames)], "multi")


class MultipleCamps(unittest.TestCase):
    def test_four_default_series_keep_prewar_members_and_local_wars(self):
        for ally in ("ENG", "USA"):
            leaders = ["GER", ally, "SOV", "JAP"]
            tags = leaders + ["AAA", "BBB", "BRA"]
            factions = {tag: "F:" + tag for tag in leaders}
            prewar = snapshot(1, tags, [("AAA", "BBB")], factions)
            wars = [("GER", ally), ("GER", "SOV"), (ally, "JAP"), ("BRA", "GER")]
            joined = snapshot(2, tags, wars, factions | {"BRA": factions[ally]})
            plan = multi(prewar, joined)
            initial, final = at(plan, 1), at(plan, 2)
            self.assertEqual(plan["comparison"], [final[tag] for tag in leaders])
            self.assertEqual(initial["BRA"], final[ally])
            self.assertEqual(len(camp_codes(plan)), 6)
            self.assertNotIn(initial["AAA"], plan["comparison"])
            self.assertNotIn("comparison", multi(prewar))
            branched = solve([_history([prewar]), _history([joined])], "multi")
            self.assertNotIn("comparison", branched)

    def test_triangle_and_indirect_bridge_never_join_opponents(self):
        # D shares an enemy with A and C, but A and C are themselves enemies.
        wars = ["ab", "bc", "ca", "bd"]
        plan = multi(snapshot(1, "abcd", wars))
        sides = at(plan, 1)
        self.assertEqual(len(set(sides.values())), 3)
        for a, b in wars:
            self.assertNotEqual(sides[a], sides[b])
        self.assertEqual(plan["conflicts"], [])
        self.assertEqual(plan["anchor"], "multi")
        self.assertEqual(camp_codes(plan), ("F:M1", "F:M2", "F:M3"))

    def test_independent_wars_and_factions_with_a_common_enemy(self):
        factions = {"a": "F:1", "b": "F:1", "c": "F:2", "d": "F:2"}
        wars = ["ax", "bx", "cx", "dx", "yx", "ef"]
        plan = multi(snapshot(1, "abcdxyefz", wars, factions))
        sides = at(plan, 1)
        self.assertEqual(sides["a"], sides["b"])
        self.assertEqual(sides["a"], sides["F:1"])
        self.assertEqual(sides["c"], sides["d"])
        self.assertEqual(sides["c"], sides["F:2"])
        self.assertEqual(len({sides[tag] for tag in "acxef"}), 5)
        self.assertNotIn("z", sides)
        self.assertNotIn("z", plan["actors"])

    def test_many_against_many_and_no_limit_on_the_number_of_groups(self):
        wars = list(product("abc", "xyz"))
        plan = multi(snapshot(1, "abcxyz", wars))
        sides = at(plan, 1)
        self.assertEqual(len({sides[tag] for tag in "abc"}), 1)
        self.assertEqual(len({sides[tag] for tag in "xyz"}), 1)
        self.assertNotEqual(sides["a"], sides["x"])
        tags = [f"T{i}" for i in range(12)]
        plan = multi(snapshot(1, tags, combinations(tags, 2)))
        self.assertEqual(camp_codes(plan), tuple(f"F:M{i}" for i in range(1, 13)))
        self.assertEqual(len(set(at(plan, 1).values())), len(tags))

    def test_successive_opponents_do_not_imply_an_alliance(self):
        # X and B keep fighting. A and C fight both of them at different times.
        plan = multi(
            snapshot(1, "abcx", ["xb", "xa", "ba"]),
            snapshot(2, "abcx", ["xb", "xc", "bc"]),
        )
        self.assertEqual(len(camp_codes(plan)), 4)
        self.assertEqual(at(plan, 1), at(plan, 2))

    def test_prewar_membership_and_switches_between_three_warring_factions(self):
        base = {"a": "F:1", "b": "F:2", "c": "F:3"}
        first, second = dict(base, x="F:1"), dict(base, x="F:2")
        wars = ["ab", "bc", "ca", "cx"]
        plan = multi(
            snapshot(1, "abcx"),
            snapshot(2, "abcx", groups=first),
            snapshot(3, "abcx", wars + ["bx"], first),
            snapshot(4, "abcx", wars + ["ax"], second),
            snapshot(5, "abcx", wars + ["bx"], first),
        )
        initial = at(plan, 1)
        self.assertEqual(len(set(initial.values())), 3)
        a, b = initial["a"], initial["b"]
        self.assertEqual(plan["spans"]["x"], [[1, 3, a], [4, 4, b], [5, 5, a]])
        self.assertEqual(plan["spans"]["F:1"], [[2, 5, a]])
        self.assertEqual(plan["spans"]["F:2"], [[2, 5, b]])

    def test_subject_change_and_recycled_tag_start_new_periods(self):
        plan = multi(
            snapshot(1, "abcx", ["ab", "ax"]),
            snapshot(2, "abcx", original={"x": "new"}, subjects={"b": "puppet"}),
            snapshot(
                3,
                "abcx",
                ["ac", "bc", "xc"],
                original={"x": "new"},
                subjects={"b": "puppet"},
            ),
        )
        a, b = at(plan, 1)["a"], at(plan, 1)["b"]
        self.assertNotEqual(a, b)
        self.assertEqual(plan["spans"]["b"], [[1, 1, b], [2, 3, a]])
        self.assertEqual(plan["spans"]["x"], [[1, 1, b], [2, 3, a]])

    def test_no_leak_from_another_branch_or_an_inactive_slot(self):
        plan = solve(
            [
                _history([snapshot(1, "abc", ["ab"], {"a": "F:1", "c": "F:1"})]),
                _history(
                    [
                        snapshot(2, "abc", ["ac"], {"a": "F:1", "b": "F:1"}),
                        snapshot(3, "ac", ["ac"]),
                        snapshot(4, "abc", ["ac", "ab"]),
                    ]
                ),
            ],
            "multi",
        )
        self.assertNotIn("c", at(plan, 1))
        self.assertNotIn("b", at(plan, 2))
        self.assertIn("b", at(plan, 4))
        self.assertTrue(set(at(plan, 1).values()).isdisjoint(at(plan, 2).values()))
        self.assertEqual(len(camp_codes(plan)), 4)

    def test_a_neutrals_faction_change_cannot_connect_two_wars(self):
        plan = multi(
            snapshot(1, "abx", ["ab"], {"a": "F:1", "x": "F:1"}),
            snapshot(2, "cdx", ["cd"], {"c": "F:2", "x": "F:2"}),
        )
        self.assertNotIn("x", plan["spans"])
        self.assertEqual(len(camp_codes(plan)), 4)

    def test_factions_are_distinct_only_if_both_fight_before_unification(self):
        plan = multi(
            snapshot(1, "abx", ["ax"], {"a": "F:1", "b": "F:2"}),
            snapshot(2, "abx", ["ax", "bx"], {"a": "F:2", "b": "F:2"}),
        )
        self.assertEqual(len(camp_codes(plan)), 2)
        self.assertEqual(at(plan, 1)["a"], at(plan, 1)["b"])

    def test_recycled_tag_keeps_the_identity_boundary_in_the_same_alliance(self):
        alliance = {"a": "F:1", "x": "F:1"}
        plan = multi(
            snapshot(1, "abx", ["ab", "xb"], alliance),
            snapshot(2, "abx", ["ab", "xb"], alliance, original={"x": "new"}),
        )
        side = at(plan, 1)["a"]
        self.assertEqual(plan["spans"]["x"], [[1, 1, side], [2, 2, side]])
        self.assertEqual(plan["spans"]["F:1"], [[1, 2, side]])

    def test_contradictory_faction_cannot_hide_a_war(self):
        groups = {"a": "F:7", "b": "F:7"}
        plan = multi(snapshot(1, "ab", ["ab"], groups))
        sides = at(plan, 1)
        self.assertNotEqual(sides["a"], sides["b"])
        self.assertNotIn("F:7", sides)

    def test_empty_history_and_legacy_plan_shape(self):
        empty = multi(snapshot(1, "abc"))
        self.assertEqual(camp_codes(empty), ())
        self.assertEqual(empty["spans"], {})
        history = _history([snapshot(1, "abc", ["ab", "bc", "ca"])])
        legacy = solve([history], "c")
        self.assertEqual(camp_codes(legacy), CAMPS)
        self.assertEqual(camp_codes(None), CAMPS)
        self.assertEqual(
            legacy,
            {
                "anchor": "c",
                "actors": ["a", "b", "c"],
                "conflicts": [[1, "a", "b"]],
                "spans": {
                    "a": [[1, 1, "F:B"]],
                    "b": [[1, 1, "F:B"]],
                    "c": [[1, 1, "F:A"]],
                },
            },
        )
        self.assertEqual(len(solve(iter([history]), "multi")["groups"]), 3)
        self.assertEqual(solve([history], "c"), legacy)


class CampaignCamps(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "campaign.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        schema = Path(__file__).parents[2] / "parser/schema.sql"
        self.db.executescript(schema.read_text())

    def add_frame(self, frame, run, hour, wars, totals, sides=None):
        self.db.execute(
            "INSERT INTO frames(frame,run,hours) VALUES(?,?,?)", (frame, run, hour)
        )
        self.db.executemany(
            "INSERT INTO wars(frame,a,b) VALUES(?,?,?)",
            [(frame, a, b) for a, b in wars],
        )
        for tag, total in totals.items():
            self.db.execute(
                """INSERT INTO countries(frame,tag,side,original,cosmetic,fighting)
                VALUES(?,?,?,?,'flag',1)""",
                (frame, tag, (sides or {}).get(tag, tag), tag),
            )
            self.db.execute(
                """INSERT INTO metrics(frame,scope,code,est_mil_ic)
                VALUES(?,'country',?,?)""",
                (frame, tag, total),
            )

    def test_one_delayed_entry_does_not_delay_future_allies_or_move_past_stock(self):
        for n in range(1, 6):
            self.add_frame(
                n,
                1,
                n * 24,
                ["ab", "xb", "yb"] if n > 2 else ["ab"],
                {"a": n * 12, "b": n, "x": 500 if n >= 4 else n * 120, "y": n * 2},
                {"a": "F:1", "x": "F:7", "y": "F:1" if n > 2 else "y"},
            )
        self.db.commit()
        old = camps(self.path, "multi")
        pair = camps(self.path, "a")
        self.assertEqual(len(old["groups"]), 3)
        rule = self.path.with_name("camp-entries.json")
        rule.write_text('{"x":{"from":4,"with":"a"}}')
        plan = camps(self.path, "multi")
        self.assertEqual(
            plan["groups"],
            [{"leader": "a", "code": "F:M1"}, {"leader": "b", "code": "F:M2"}],
        )
        self.assertEqual(plan["spans"]["y"], [[1, 5, "F:M1"]])
        self.assertEqual(plan["entries"], {"x": 4})
        self.assertEqual(plan["spans"]["x"], [[4, 5, "F:M1"]])
        self.assertEqual(plan["spans"]["F:7"], [[4, 5, "F:M1"]])
        self.assertNotIn("x", at(plan, 3))
        self.assertIn("x:4", plan["identity"])
        self.assertEqual(camps(self.path, "a"), pair)
        rule.write_text('{"x":{"from":4,"with":"b"}}')
        with self.assertRaisesRegex(ValueError, "воюют"):
            camps(self.path, "multi")
        rule.unlink()
        self.assertEqual(camps(self.path, "multi"), old)

    def test_leaders_order_and_event_dates_use_the_owners_actual_period(self):
        jan = (1936 + 5000) * 365 * 24
        feb = jan + 31 * 24
        series = [(1, jan, 0), (2, feb - 1, 40), (3, feb, 90), (4, feb + 24, 110)]
        for frame, hour, total in series:
            step = frame - 1
            self.add_frame(
                frame,
                1,
                hour,
                ["ab", "ac", "bc", "cx", "bx" if frame < 3 else "ax"],
                {"a": step * 10, "b": 40 * step / 3, "c": 100 * step / 3, "x": total},
                {"a": "F:1", "b": "F:2", "x": "F:1" if frame < 3 else "F:2"},
            )
        self.db.executemany(
            "INSERT INTO sunk_ships(frame,tag,killer_tag,hours) VALUES(4,'x','c',?)",
            [(feb - 1,), (feb,)],
        )
        self.db.executemany(
            """INSERT INTO sunk_convoys(frame,owner,killer,month,convoys)
            VALUES(4,'x','c',?,?)""",
            [(1936 * 12, 3), (1936 * 12 + 1, 7)],
        )
        self.db.commit()
        plan = camps(self.path, "multi")
        # 30 + 90 for the first camp, 100 for the second, 40 + 20 for the third.
        self.assertEqual(
            plan["groups"],
            [
                {"code": "F:M1", "leader": "x"},
                {"code": "F:M2", "leader": "c"},
                {"code": "F:M3", "leader": "b"},
            ],
        )
        self.assertEqual(plan["spans"]["x"], [[1, 2, "F:M1"], [3, 4, "F:M3"]])
        self.assertEqual(plan["identity"]["x:3"], ["flag", "x", None])
        self.assertEqual(plan["navy"]["F:M1"][4], [1, 0, 3])
        self.assertEqual(plan["navy"]["F:M2"][4], [0, 2, 0])
        self.assertEqual(plan["navy"]["F:M3"][4], [1, 0, 7])
        self.assertNotIn("groups", camps(self.path, "a"))

    def test_without_counters_integrates_only_observed_military_intervals(self):
        for frame, hour in [(1, 24), (2, 48), (3, 120)]:
            self.add_frame(frame, 1, hour, ["ab"], {"a": None, "b": None})
        self.db.executemany(
            "INSERT INTO production(frame,tag,kind,line,speed) VALUES(?,?,?,1,?)",
            [
                (1, "a", "M", 20),
                (2, "a", "N", 200),
                (2, "b", "M", 10),
                (3, "a", "M", 300),
            ],
        )
        self.db.commit()
        # A made 20 IC in a day. B made 30 IC over the following three days.
        plan = camps(self.path, "multi")
        self.assertEqual(at(plan, 1), {"a": "F:M2", "b": "F:M1"})

    def test_branch_end_does_not_charge_the_following_run(self):
        self.add_frame(1, 1, 100, ["ab"], {"a": 0, "b": 0})
        self.add_frame(2, 1, 150, ["ab"], {"a": 80, "b": 30})
        self.add_frame(3, 2, 100, ["ac"], {"a": 0, "c": 0})
        self.add_frame(4, 2, 150, ["ac"], {"a": 10, "c": 60})
        self.db.commit()
        plan = camps(self.path, "multi")
        self.assertEqual(at(plan, 2), {"a": "F:M1", "b": "F:M3"})
        self.assertEqual(at(plan, 3), {"a": "F:M4", "c": "F:M2"})
