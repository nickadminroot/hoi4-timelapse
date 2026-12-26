"""Synthetic film. Monetary weights and the unit labels deliberately disagree."""

import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import honours, movie_losses
from replay.core import store
from replay.loss_cost import CACHE, ledger
from replay.movie_stats import YEAR, breakdown

MIDNIGHT = (5000 + 1940) * YEAR
PLAN = {
    "actors": [],
    "spans": {"A": [(1, 2, "F:A"), (3, 4, "F:B")], "B": [(1, 4, "F:B")]},
}


class MovieLosses(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, XDG_CACHE_HOME=str(self.root / "cache"))
        env.start()
        self.addCleanup(env.stop)
        self.source = self.root / "campaign.sqlite"
        db = self.db = sqlite3.connect(self.source)
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        for i, offset in enumerate((-48, 0, 24, 24), 1):
            db.execute(
                "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,1,'film')",
                (i, MIDNIGHT + offset),
            )
        for rev, kind, group in [
            (1, "rifle", "other"),
            (2, "tank", "tank"),
            (3, "plane", "aircraft"),
        ]:
            db.execute(
                "INSERT INTO designs(revision,type,creator,category) VALUES(?,?,'A',?)",
                (rev, kind, group),
            )
            db.executemany(
                "INSERT INTO models VALUES(?,?,?)",
                [(i, 10 * i + rev, rev) for i in range(1, 5)],
            )

    def run_report(self, plan=PLAN, first=1, *, hall=False):
        data = breakdown(self.db, plan, first, 4)
        if hall:
            film = {"finale": [{"compare": "honours"}], "playerCountries": ["A", "B"]}
            honours.prepare(self.db, data, first, 4, self.root, self.source, film)
        movie_losses.add_units(self.db, data, first, 4, self.root, plan)
        return data

    def test_physical_debits_follow_the_loss_ledger_and_camp_on_observation(self):
        db = self.db
        db.executemany(
            "INSERT INTO loss_changes VALUES(?,'A',1,?,0,?,?)",
            [
                (1, 0, 11, 9000000),
                (2, 0, 21, 700000),
                (2, 0, 21, -50000),
                (2, 1, 22, 300000),
                (2, 2, 22, 200000),
                (2, 3, 21, 100000),
                (2, 0, 23, 8000000),
                (3, 0, 31, 100000),
                (4, 0, 41, 100000),
            ],
        )
        db.executemany(
            "INSERT INTO equipment_log VALUES(?,'A',1,'equipment',0,0,?,100000)",
            [(i, 10 * i + 1) for i in (2, 3, 4)],
        )
        db.executemany(
            "INSERT INTO supply_log VALUES(2,'A',?,0,?,?,0)",
            [
                ("trucks_killed", 0, 50000),
                ("trucks_attrition", 29, 100000),
                ("trains", 28, 100000),
                ("railways", 0, 300000),
            ],
        )
        db.commit()
        sides = self.run_report()["sides"]
        self.assertEqual(sides["F:A"]["equipmentUnits"], {1939: 14, 1940: None})
        self.assertEqual(sides["F:B"]["equipmentUnits"], {1939: None, 1940: 2})
        self.assertEqual(sides["F:A"]["equipmentGaps"], [])
        # Reuse the country facts with a new anchor, not the old camp totals.
        other = {"spans": {"A": [(1, 4, "F:B")]}, "actors": []}
        with patch.object(
            movie_losses, "_ground", side_effect=AssertionError("cache miss")
        ):
            warm = self.run_report(other)["sides"]
        self.assertEqual(warm["F:B"]["equipmentUnits"], {1939: 14, 1940: 2})
        self.assertEqual(
            self.run_report(first=2)["sides"]["F:B"]["equipmentUnits"], {1940: 2}
        )
        self.assertFalse(list(self.root.glob("*.gz")))

    def test_ground_families_partition_the_original_ledger_across_years_and_camps(self):
        db = self.db
        for rev, kind, category in [
            (4, "medium_tank_flame_chassis_1", "tank_flame"),
            (5, "armored_car_equipment_1", "armored_car"),
            (6, "light_tank_chassis_0", "other"),
        ]:
            db.execute(
                "INSERT INTO designs(revision,type,creator,category) VALUES(?,?,'A',?)",
                (rev, kind, category),
            )
            db.execute("INSERT INTO models VALUES(2,?,?)", (20 + rev, rev))
        rules = {
            "equipment": {
                "rifle": {"cost_kind": "base", "cost": 2},
                "medium_tank_flame_chassis_1": {"cost_kind": "base", "cost": 25},
                "armored_car_equipment_1": {"cost_kind": "base", "cost": 4},
                "light_tank_chassis_0": {"cost_kind": "base", "cost": 11},
                "motorized_equipment_1": {
                    "cost_kind": "base",
                    "cost": 5,
                    "archetype": "motorized_equipment",
                },
                "train_equipment_1": {
                    "cost_kind": "base",
                    "cost": 15,
                    "archetype": "train_equipment",
                },
            }
        }
        store(self.root / "rules.gz", rules)
        db.executemany(
            "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(?,'A','M',1,?,?,0,0)",
            [(1, 12, 30), (4, 42, 40)],
        )
        db.executemany(
            "INSERT INTO equipment_log VALUES(?,'A',1,'equipment',0,0,?,100000)",
            [(2, 22), (3, 32), (4, 42)],
        )
        db.executemany(
            "INSERT INTO loss_changes VALUES(?,'A',1,?,0,?,?)",
            [
                (2, 0, 22, 200000),
                (2, 1, 24, 300000),
                (2, 2, 26, 400000),
                (2, 3, 25, 150000),
                (2, 0, 21, 800000),
                (2, 0, 23, 9000000),
                (3, 0, 32, 200000),
                (4, 3, 42, 100000),
            ],
        )
        db.executemany(
            "INSERT INTO supply_log VALUES(2,'A',?,0,?,?,0)",
            [
                ("trucks_killed", 0, 125000),
                ("trains", 29, 100000),
                ("trains", 28, 900000),
            ],
        )
        db.commit()
        sides = self.run_report()["sides"]
        a, b = (sides[s]["groundLosses"] for s in ("F:A", "F:B"))
        parts = sides["F:A"]["groundLossTypes"]
        self.assertEqual(parts["general"]["train"][1939]["units"], 1)
        self.assertEqual(parts["general"]["motorized"][1939]["units"], 1.25)
        for side, year in (("F:A", 1939), ("F:B", 1940)):
            for group, rows in sides[side]["groundLossTypes"].items():
                for metric in ("units", "value"):
                    self.assertEqual(
                        sum(row.get(year, {}).get(metric, 0) for row in rows.values()),
                        sides[side]["groundLosses"][group][year][metric],
                    )
        self.assertEqual(
            a["tanks"][1939],
            {"value": 179, "units": 9, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            a["general"][1939],
            {"value": 43.25, "units": 11.75, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            b["tanks"][1940],
            {"value": 100, "units": 3, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            b["general"][1940],
            {"value": 0, "units": 0, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            a["tanks"][1940],
            {"value": None, "units": None, "lower": True, "unitsLower": True},
        )
        # Renumbered models still use quotes established before the cut.
        self.assertEqual(
            self.run_report(first=2)["sides"]["F:B"]["groundLosses"]["tanks"][1940],
            b["tanks"][1940],
        )
        archive = ledger(
            db, rules, {}, lambda i: {"nations": {}, "fronts": [], "stacks": []}
        )
        for side, year, frames in [("F:A", 1939, [2]), ("F:B", 1940, [3, 4])]:
            cells = [bucket[year] for bucket in sides[side]["groundLosses"].values()]
            self.assertEqual(
                sum(c["units"] for c in cells), sides[side]["equipmentUnits"][year]
            )
            self.assertEqual(
                sum(c["value"] for c in cells),
                sum(
                    row["ground"]
                    for i, _, _, row in archive["countries"]
                    if i in frames
                ),
            )

    def test_missing_cost_and_supply_only_flag_the_affected_family_and_measure(self):
        db = self.db
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'A',1,'equipment',0,0,21,100000)"
        )
        db.executemany(
            "INSERT INTO loss_changes VALUES(2,'A',1,0,0,?,?)",
            [(21, 300000), (22, 400000)],
        )
        db.commit()
        rules = {"equipment": {"rifle": {"cost_kind": "base", "cost": 2}}}
        store(self.root / "rules.gz", rules)
        ground = self.run_report()["sides"]["F:A"]["groundLosses"]
        self.assertEqual(
            ground["tanks"][1939],
            {"value": None, "units": 4, "lower": True, "unitsLower": False},
        )
        self.assertEqual(
            ground["general"][1939],
            {"value": 6, "units": 3, "lower": False, "unitsLower": False},
        )
        # An archived rule change must invalidate the derived quote cache.
        rules["equipment"]["tank"] = {"cost_kind": "base", "cost": 15}
        store(self.root / "rules.gz", rules)
        self.assertEqual(
            self.run_report()["sides"]["F:A"]["groundLosses"]["tanks"][1939]["value"],
            60,
        )
        db.execute("DROP TABLE supply_log")
        ground = self.run_report()["sides"]["F:A"]["groundLosses"]
        self.assertEqual(
            ground["tanks"][1939],
            {"value": 60, "units": 4, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            ground["general"][1939],
            {"value": 6, "units": 3, "lower": True, "unitsLower": True},
        )

    def test_only_general_can_lose_coverage_when_the_supply_ring_wraps(self):
        self.db.execute(
            "UPDATE frames SET hours=? WHERE frame=1", (MIDNIGHT - 31 * 24,)
        )
        self.db.execute(
            "INSERT INTO equipment_log VALUES(2,'A',1,'equipment',0,0,21,100000)"
        )
        side = self.run_report()["sides"]["F:A"]
        self.assertEqual(
            side["groundLosses"]["tanks"][1939],
            {"value": 0, "units": 0, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            side["groundLosses"]["general"][1939],
            {"value": None, "units": None, "lower": True, "unitsLower": True},
        )
        self.assertIsNone(side["equipmentUnits"][1939])

    def test_unpriced_items_retain_quantity_and_the_priced_subtotal(self):
        db = self.db
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'A',1,'equipment',0,0,21,100000)"
        )
        db.execute("INSERT INTO loss_changes VALUES(2,'A',1,0,0,21,300000)")
        db.execute("INSERT INTO supply_log VALUES(2,'A','trains',0,0,200000,0)")
        store(
            self.root / "rules.gz",
            {"equipment": {"rifle": {"cost_kind": "base", "cost": 2}}},
        )
        side = self.run_report()["sides"]["F:A"]
        self.assertEqual(
            side["groundLosses"]["general"][1939],
            {"value": 6, "units": 5, "lower": True, "unitsLower": False},
        )
        self.assertEqual(side["equipmentGaps"], [])

    def test_report_fallback_deduplication_and_average_over_the_original_active_days(
        self,
    ):
        db = self.db
        for i, raw in [(1, 1000000), (2, 4000000), (3, 90000000)]:
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag) VALUES(?,'D',1,'A')", (i,)
            )
            db.execute("INSERT INTO stock VALUES(?,'D',1,0,?,?)", (i, 10 * i + 1, raw))
            db.execute(
                "INSERT INTO stock VALUES(?,'W',1,0,?,90000000)", (i, 10 * i + 3)
            )
            db.execute(
                "INSERT INTO stockpiles VALUES(?,'A',?,90000000,0)", (i, 10 * i + 1)
            )
        for i in (2, 3):
            db.execute(
                "INSERT INTO battles(frame,battle,hours,province) VALUES(?,1,?,5)",
                (i, MIDNIGHT - 2),
            )
            for j, t in enumerate(("A", "B")):
                db.execute("INSERT INTO battle_countries VALUES(?,1,?,?)", (i, j, t))
                db.execute("INSERT INTO battle_sides VALUES(?,1,?,1,10,0)", (i, j))
            db.executemany(
                "INSERT INTO battle_equipment VALUES(?,1,?,?,?,?)",
                [
                    (i, 0, 0, 10 * i + 1, 700000),
                    (i, 0, 1, 10 * i + 1, 200000),
                    (i, 1, 0, 10 * i + 2, 100000),
                    (i, 1, 0, 10 * i + 3, 400000),
                ],
            )
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'A',1,'equipment',0,0,21,300000)"
        )
        db.execute("INSERT INTO loss_changes VALUES(2,'A',1,0,0,21,300000)")
        db.execute("INSERT INTO loss_changes VALUES(2,'A',1,3,0,21,1100000)")
        # Real installations may already have the original IC-only cache.
        cache = self.root / "combat-observations-v1-1-4.gz"
        store(
            cache,
            {
                "land": [
                    [2, "A", {"days": 2, "groundIc": 50, "ic": 50, "icDays": 900}],
                    [2, "B", {"days": 2, "groundIc": 3, "ic": 3}],
                ],
                "air": [],
                "gaps": [],
                "available": False,
            },
        )
        original = cache.read_bytes()
        store(
            self.root / "rules.gz",
            {
                "equipment": {
                    "tank": {"cost_kind": "base", "cost": 17},
                    "rifle": {"cost_kind": "base", "cost": 2},
                }
            },
        )
        data = self.run_report(hall=True)
        rows = {r["tag"]: r for r in data["honours"]["land"]["rows"]}
        a, b = rows["A"]["values"], rows["B"]["values"]
        self.assertEqual(a["unitDays"] / a["days"], 25)
        self.assertEqual((a["units"], a["unitsLost"]), (1, 3))
        self.assertEqual((b["units"], b["unitsLost"], b["unitsLostGap"]), (3, 1, 1))
        self.assertAlmostEqual(rows["A"]["impact"], 50 / 53)
        self.assertEqual((a["ic"], a["icDays"]), (50, 900))
        self.assertNotIn("unitDays", b)
        self.assertTrue(b["unitDaysGap"])
        self.assertEqual(data["sides"]["F:A"]["equipmentUnits"][1939], 14)
        self.assertEqual(data["sides"]["F:B"]["equipmentUnits"][1939], 1)
        self.assertEqual(data["sides"]["F:B"]["equipmentGaps"], [1939])
        self.assertEqual(
            data["sides"]["F:B"]["groundLosses"]["tanks"][1939],
            {"value": 17, "units": 1, "lower": True, "unitsLower": True},
        )
        self.assertEqual(
            data["sides"]["F:A"]["groundLosses"]["general"][1939]["units"], 14
        )
        # B's only source was the battle report. It confirms a lost tank,
        # but says nothing about its other equipment outside that battle.
        self.assertEqual(
            data["sides"]["F:B"]["groundLosses"]["general"][1939],
            {"value": None, "units": None, "lower": True, "unitsLower": True},
        )
        # With both countries in one camp the missing tank log must not
        # downgrade the measured rifle losses or duplicate the recovery.
        together = {"actors": [], "spans": {t: [(1, 4, "F:A")] for t in ("A", "B")}}
        combined = self.run_report(together)["sides"]["F:A"]["groundLosses"]
        self.assertEqual(
            combined["general"][1939],
            {"value": 28, "units": 14, "lower": False, "unitsLower": False},
        )
        self.assertEqual(
            combined["tanks"][1939], data["sides"]["F:B"]["groundLosses"]["tanks"][1939]
        )
        self.assertEqual(original, cache.read_bytes())

    def test_unknown_models_and_absent_sources_are_not_zeros(self):
        self.db.executemany(
            "INSERT INTO loss_changes VALUES(?,'A',1,1,0,?,100000)",
            [(2, 21), (2, 99), (3, 99)],
        )
        sides = self.run_report()["sides"]
        self.assertEqual(sides["F:A"]["equipmentUnits"][1939], 1)
        self.assertEqual(sides["F:A"]["equipmentGaps"], [1939])
        self.assertIsNone(sides["F:B"]["equipmentUnits"][1940])
        self.assertEqual(
            sides["F:A"]["groundLosses"]["general"][1939],
            {"value": None, "units": 1, "lower": True, "unitsLower": True},
        )
        missing = {"value": None, "units": None, "lower": True, "unitsLower": True}
        self.assertEqual(sides["F:A"]["groundLosses"]["tanks"][1939], missing)
        self.assertEqual(sides["F:B"]["groundLosses"]["general"][1940], missing)
        self.db.executescript("DROP TABLE air_losses; DROP TABLE loss_changes;")
        sides = self.run_report()["sides"]
        self.assertIsNone(sides["F:A"]["aircraftIC"])
        self.assertEqual(sides["F:A"]["equipmentUnits"], {1939: None, 1940: None})
        for group in ("tanks", "general"):
            self.assertEqual(
                sides["F:A"]["groundLosses"][group], {1939: missing, 1940: missing}
            )

    def test_air_prices_by_role_wing_and_year_with_missing_cost(self):
        db = self.db
        db.execute(
            "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(1,'A','M',1,13,17,0,0)"
        )
        db.execute(
            "INSERT INTO units(frame,kind,unit,tag,role) VALUES(1,'W',1,'A','heavy_fighter')"
        )
        db.execute("INSERT INTO stock VALUES(1,'W',1,0,13,200000)")
        db.execute("INSERT INTO air_missions(frame,tag,unit,region) VALUES(1,'A',1,6)")
        db.executemany(
            "INSERT INTO air_losses VALUES(?,'A',6,?,?,?,0,0,0,0,0,0)",
            [
                (1, "own", "fighter", 999),
                (2, "own", "cv_fighter", 2),
                (2, "enemy", "fighter", 999),
                (3, "own", "fighter", 3),
                (3, "own", "cas", 4),
            ],
        )
        db.execute("INSERT INTO air_gaps VALUES(2,'A',6,'missing')")
        sides = self.run_report()["sides"]
        self.assertEqual(sides["F:A"]["aircraftIC"], {"fighter": {1939: 34}})
        self.assertEqual(sides["F:A"]["aircraftICGaps"], [1939])
        self.assertEqual(sides["F:B"]["aircraftIC"], {"fighter": {1940: 51}})
        self.assertEqual(sides["F:B"]["aircraftICGaps"], [1940])
        self.assertEqual(sides["F:B"]["aircraft"]["cas"][1940], 4)
        # The original replacement cache has the identical observations, including
        # unpriced aircraft, and must not be charged again on a warm run.
        store(
            self.root / CACHE,
            {
                "air": True,
                "countries": [
                    [2, "A", "old", {"aircraft": 2, "fighter": 34}],
                    [3, "A", "old", {"aircraft": 7, "fighter": 51, "unpriced_air": 4}],
                ],
            },
        )
        self.assertEqual(sides, self.run_report()["sides"])
        self.assertEqual(
            self.run_report(first=2)["sides"]["F:B"]["aircraftIC"],
            {"fighter": {1940: 51}},
        )

    def test_sparse_impact_increments_use_the_campaign_weights_and_keep_idle_saves(
        self,
    ):
        from collections import Counter

        dates = {
            21: MIDNIGHT - 48,
            22: MIDNIGHT,
            23: MIDNIGHT,
            24: MIDNIGHT + 48,
            25: MIDNIGHT + 96,
        }
        # The two services have different measures. Neither can normalize each
        # day's share independently or several small early battles dominate.
        for air, field, other in [
            (False, "groundIc", "groundMen"),
            (True, "kills", "divisions"),
        ]:
            observations = {
                (25, "A"): Counter({field: 90, other: 4}),
                (22, "B"): Counter({field: 10}),
                (23, "A"): Counter({other: 6}),
            }
            table = honours.table(
                observations, dates, [1939, 1940], air=air, timeline=True
            )
            rows = {r["tag"]: r for r in table["rows"]}
            w = table["weights"][field]
            self.assertAlmostEqual(rows["B"]["increments"][0][1], w * 0.1)
            self.assertEqual([i for i, _ in rows["A"]["increments"]], [2, 4])
            self.assertAlmostEqual(
                rows["A"]["history"][0], table["weights"][other] * 0.6
            )
            for row in rows.values():
                self.assertAlmostEqual(
                    sum(n for _, n in row["increments"]), row["impact"]
                )
                self.assertAlmostEqual(sum(row["history"]), row["impact"])
            self.assertAlmostEqual(sum(r["impact"] for r in rows.values()), 1)

    def test_late_report_identifies_the_opponent_on_the_original_debit(self):
        db = self.db
        # A's log was already charged on frame 2. The report appears in 3,
        # with a different model id, for the battle just before midnight.
        db.execute("INSERT INTO loss_changes VALUES(2,'A',1,0,0,21,400000)")
        db.executemany(
            "INSERT INTO equipment_log VALUES(?,'A',1,'equipment',0,0,?,400000)",
            [(2, 21), (3, 31)],
        )
        db.execute(
            "INSERT INTO battles(frame,battle,hours,province) VALUES(3,1,?,5)",
            (MIDNIGHT - 12,),
        )
        for side, tag in enumerate(("A", "B")):
            db.execute("INSERT INTO battle_countries VALUES(3,1,?,?)", (side, tag))
            db.execute("INSERT INTO battle_sides VALUES(3,1,?,1,1,0)", (side,))
        db.execute("INSERT INTO battle_equipment VALUES(3,1,0,0,31,400000)")
        store(
            self.root / "combat-observations-v1-1-4.gz",
            {
                "land": [
                    [2, "A", {"icLost": 16}],
                    [2, "B", {"groundIc": 16, "ic": 16}],
                ],
                "air": [],
                "gaps": [],
                "available": False,
            },
        )
        result = self.run_report(hall=True)
        rows = {r["tag"]: r["values"] for r in result["honours"]["land"]["rows"]}
        self.assertEqual(rows["A"]["unitsLost"], 4)
        self.assertEqual(rows["B"]["units"], 4)
        self.assertEqual(result["sides"]["F:A"]["equipmentUnits"][1939], 4)
        self.assertEqual(result["sides"]["F:B"]["equipmentUnits"][1940], 0)

    def test_aircraft_with_only_missing_prices_retain_their_physical_losses(self):
        self.db.execute(
            "INSERT INTO air_losses VALUES(2,'A',6,'own','transport_plane',13,0,0,0,0,0,0)"
        )
        side = self.run_report()["sides"]["F:A"]
        self.assertEqual(side["aircraft"]["misc_air"][1939], 13)
        self.assertIsNone(side["aircraftIC"])
        self.assertEqual(side["aircraftICGaps"], [1939])
