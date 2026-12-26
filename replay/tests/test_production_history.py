"""Synthetic production queues. No installed profile or recording required."""

import gzip
import json
import unittest
from unittest.mock import patch

from replay import production_history
from replay.camps import CAMPS
from replay.movie_stats import YEAR
from replay.tests import test_movie_output as fixtures


class ProductionHistory(unittest.TestCase):
    def setUp(self):
        self.f = f = fixtures.MovieOutput()
        self.addCleanup(f.doCleanups)
        f.setUp()
        f.model(5, "heavy_tank_chassis_1", "tank")
        f.rules["heavy_tank_chassis_1"] = {"role": "armor"}
        f.rules["mod_medium"] = {"is_archetype": True, "role": "armor"}
        f.rules["mod_heavy"] = {"is_archetype": True, "role": "armor"}
        f.rules["medium_tank_chassis_1"]["archetype"] = "mod_medium"
        f.rules["heavy_tank_chassis_1"]["archetype"] = "mod_heavy"

    def result(self, last=2, *, rows=()):
        f = self.f
        (f.root / "rules.gz").write_bytes(
            gzip.compress(json.dumps({"equipment": f.rules}).encode())
        )
        f.db.execute("""UPDATE reports SET days=1,report_hours=(
            SELECT hours-24 FROM frames WHERE frames.frame=reports.frame
        ) WHERE report_hours IS NULL""")
        with patch("replay.production_history._archive", return_value=rows):
            return f.summary(1, last, history=True)[CAMPS[0]]

    @staticmethod
    def window(*days, frame=2):
        # Newest closed day comes first. An explicit empty air slot is valid.
        return [(frame, [("C", 11, 1, days), ("C", 13, 1, [{} for _ in days])])]

    def test_country_counters_subtract_shared_support_from_two_parent_classes(self):
        f = self.f
        f.line(1, 1, 7, cost=None)
        for number, kind, roles in (
            (6, "support", ["infantry", "motorized", "support"]),
            (7, "motorized", ["motorized"]),
            (8, "artillery", ["artillery", "infantry"]),
        ):
            name = kind + "_equipment_1"
            f.model(number, name, "land")
            f.rules[name] = {"role": roles[0], "roles": roles}
            f.line(1, number, 100, cost=None, line=number)
        f.reports("infantry", 40, 61)
        f.reports("motorized", 7, 13)
        f.reports("artillery", 4, 9)
        f.reports("support", 10, 14)
        units = self.result()
        self.assertEqual(
            units["equipment"]["general"],
            {
                "infantry": 12,
                "support": 4,
                "motorized": 2,
                "artillery": 5,
            },
        )
        self.assertFalse(units["estimated"] or units["lower"])
        self.assertEqual(units["output"]["C"][1940], 23)

    def test_disappearing_order_and_new_subtype_split_by_verified_daily_queue(self):
        f = self.f
        f.line(1, 2, 100, cost=None)
        f.line(2, 5, 200, cost=None)
        f.line(3, 5, 300, cost=None)
        f.reports("armor", 2, 10, 12)
        units = self.result(3, rows=self.window({"1": 2}, {"0": 3, "1": 5}, frame=3))
        self.assertEqual(units["equipment"], {"tanks": {"medium": 3, "heavy": 7}})
        self.assertCountEqual(
            units["history"],
            [
                (1, "C", "tanks", "medium", 3, False),
                (1, "C", "tanks", "heavy", 5, False),
                (2, "C", "tanks", "heavy", 2, False),
            ],
        )
        self.assertEqual(units["productionTypes"]["tanks"]["heavy"], {1940: 7})

    def test_reappearing_order_gets_only_its_reported_increase(self):
        f = self.f
        f.line(1, 2, 1, cost=None)
        f.line(3, 2, 57, cost=None)
        f.reports("armor", 20, 22, 25, 29)
        self.assertEqual(self.result(4)["equipment"]["tanks"]["medium"], 9)
        f.db.execute("DELETE FROM reports WHERE frame=2")
        units = self.result(4)
        self.assertEqual(units["equipment"]["tanks"]["medium"], 4)
        self.assertTrue(units["lower"])

    def test_conversion_cannot_consume_the_other_archetypes_completions(self):
        f = self.f
        f.line(1, 2, 33, cost=None)
        f.line(1, 5, 75, cost=None, line=2, conversion=1)
        f.reports("armor", 10, 19)
        units = self.result(rows=self.window({0: 2, 1: 7}))
        self.assertEqual(units["equipment"]["tanks"], {"heavy": 0, "medium": 2})
        self.assertFalse(units["estimated"])
        for bad in (self.window({0: 4, 1: 7}), [(2, [("C", 11, 1, [{0: 2, 1: 7}])])]):
            units = self.result(rows=bad)
            self.assertIsNone(units["equipment"]["tanks"]["medium"])
            self.assertTrue(units["estimated"] and units["lower"])

    def test_confirmed_daily_ticks_close_december_before_opening_january(self):
        f = self.f
        f.db.execute("UPDATE frames SET hours=?+(frame-1)*72", (6940 * YEAR - 48,))
        f.line(1, 2, 1, cost=None)
        f.reports("armor", 5, 18)
        units = self.result(rows=self.window({0: 10}, {0: 2}, {0: 1}))
        self.assertEqual(units["production"]["tanks"], {1939: 3, 1940: 10})
        self.assertFalse(units["estimated"])
        self.assertTrue(self.result()["estimated"])

    def test_exact_single_tick_split_needs_progress_at_both_ends_and_a_report(self):
        f = self.f
        for i, a, b in ((1, 0.1, 0.2), (2, 0.2, 0.1)):
            f.line(i, 2, 0.7, cost=0.3, progress=a)
            f.line(i, 5, 0.8, cost=0.3, progress=b, line=2)
        f.reports("armor", 3, 8)
        units = self.result()
        self.assertEqual(units["equipment"]["tanks"], {"medium": 2, "heavy": 3})
        self.assertFalse(units["estimated"])
        f.db.execute("UPDATE production SET progress=0.20001 WHERE frame=2 AND line=1")
        self.assertTrue(self.result()["estimated"])
        f.db.execute("UPDATE production SET progress=NULL WHERE frame=2 AND line=1")
        self.assertTrue(self.result()["estimated"])

    def test_one_tick_with_two_saves_at_midnight_is_charged_once(self):
        f = self.f
        midnight = 6940 * YEAR
        f.db.execute(
            "UPDATE frames SET hours=?+24*CASE frame WHEN 1 THEN -1 WHEN 4 THEN 1 ELSE 0 END",
            (midnight,),
        )
        for i in range(1, 5):
            f.line(i, 2, 4, cost=None)
            f.line(i, 5, 6, cost=None, line=2)
        f.reports("armor", 10, 10, 16, 16)
        f.db.execute(
            "UPDATE reports SET report_hours=?, days=(frame>=3)", (midnight - 24,)
        )
        units = self.result(4, rows=self.window({0: 2, 1: 4}, frame=3))
        self.assertEqual(units["production"]["tanks"], {1939: 6, 1940: 0})
        self.assertFalse(units["estimated"])

    def test_suppressed_zero_needs_the_raw_field_and_a_complete_report(self):
        clocks = {(i, "C"): (1 if i < 4 else 2, i) for i in range(1, 5)}
        reports = {
            (1, "C"): {"infantry": 3},
            (3, "C"): {"train": 2},
            (4, "C"): {"infantry": 6},
        }
        production_history._explicit_zeros(
            [(1, [("C", 0, 0, ["train"])])], clocks, reports
        )
        self.assertEqual(reports[1, "C"], {"infantry": 3, "train": 0})
        self.assertNotIn((2, "C"), reports)
        self.assertEqual(reports[3, "C"], {"train": 2})
        self.assertEqual(reports[4, "C"], {"infantry": 6})

    def test_weekly_order_between_snapshots_is_not_infantry_or_a_known_model(self):
        f = self.f
        f.db.execute("UPDATE frames SET hours=hours+(frame-1)*144")
        f.model(6, "support_equipment_1", "land")
        f.rules["support_equipment_1"] = {
            "role": "infantry",
            "roles": ["infantry", "support"],
        }
        f.line(1, 6, 8, line=2)
        for i in (1, 2, 3):
            f.line(i, 1, 100)
        f.reports("support", 5, 7, 10)
        f.reports("infantry", 101, 114, 132)
        units = self.result(3)
        self.assertEqual(units["equipment"]["general"], {"infantry": 26, "support": 5})
        self.assertIn((2, "C", "general", "support", 3, True), units["history"])
        self.assertIn((2, "C", "general", "infantry", 15, False), units["history"])

    def test_sample_each_branch_before_the_first_completion(self):
        self.f.db.execute("UPDATE frames SET run=2 WHERE frame>=3")
        self.assertEqual(production_history._samples(self.f.db), {1, 2, 3, 5})

    def test_queue_wrap_open_slot_and_conflicting_observations(self):
        numbers = ["0.00000"] * 60
        numbers[-1], numbers[0] = "13.00000", "999.00000"
        template = "0 = { max_elements = 30 offset = 0 is_full = 1 data = { %s } }"
        offset, days = production_history._daily(template % " ".join(numbers), 2)
        self.assertEqual((offset, days[0]), (0, {1: 13}))
        self.assertIsNone(
            production_history._daily(template % " ".join(numbers[:-1]), 2)
        )
        numbers[-1] = "1.50000"
        self.assertIsNone(production_history._daily(template % " ".join(numbers), 2))
        samples = [(1, [("C", 11, offset, days)]), (2, [("C", 11, 1, [{}, {1: 8}])])]
        seen = production_history._windows(
            samples, ["small", "medium"], {(1, "C"): (1, 50), (2, "C"): (1, 51)}
        )
        self.assertIsNone(seen[1, "C", 11, 50])
        self.assertNotIn((1, "C", 11, 21), seen)
