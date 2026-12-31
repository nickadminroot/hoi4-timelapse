import gzip
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from replay import trade
from replay.movie_economy import observations, prepare
from replay.movie_stats import YEAR


class EconomyTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        schema = Path(__file__).parents[2] / "parser/schema.sql"
        self.db.executescript(schema.read_text())
        self.db.executescript("""
            INSERT INTO frames(frame,hours,run) VALUES
                (1,90,1),(2,100,1),(3,112,1),(4,112,1),(5,136,1),(6,208,1),
                (7,120,2),(8,144,2);
            INSERT INTO metrics(frame,scope,code,civ_ic,repair_ic,active_mil,
                    offsite_civ,offsite_mil,offsite_dock,trade_in,license_in,trade_out)
              SELECT frame,'country',tag,0,0,99,2,3,1,4,2,5 FROM frames CROSS JOIN
                (SELECT 'AAA' tag UNION ALL SELECT 'BBB' UNION ALL SELECT 'CCC');
            INSERT INTO nations(frame,tag,fuel,max_fuel,fuel_gain_24h,fuel_consumed_24h)
              SELECT frame,code,0,150,0,0 FROM metrics;
        """)
        self.plan = {
            "actors": ["AAA", "BBB", "CCC"],
            "spans": {
                "AAA": [[1, 3, "F:A"], [4, 5, "F:B"], [6, 8, "F:A"]],
                "BBB": [[1, 8, "F:A"]],
                "CCC": [[1, 8, "F:B"]],
            },
        }
        self.film = {"playerCountries": ["AAA"]}

    def write(self, name, obj):
        (self.root / name).write_bytes(gzip.compress(json.dumps(obj).encode()))

    def economy(self, first=2, last=6):
        data = {"sides": {"other": "keep"}}
        self.db.execute("PRAGMA query_only=ON")
        try:
            prepare(self.db, data, first, last, self.root, self.plan, self.film)
        finally:
            self.db.execute("PRAGMA query_only=OFF")
        self.assertEqual(data["sides"], {"other": "keep"})
        return json.loads(json.dumps(data["economy"], allow_nan=False))

    def test_external_trade_follows_current_members_and_actual_payments(self):
        self.db.executescript("""
            INSERT INTO trade(frame,seller,buyer,receiver,resource,delivered,required_cic,lent_cic,efficiency) VALUES
                (2,'AAA','BBB','BBB','steel',40,5,5,1),
                (2,'AAA','CCC','CCC','rubber',4.25,2,1,0.5),
                (2,'CCC','BBB','BBB','rubber',6,2,2,0.5),
                (2,'BBB','XYZ','XYZ','rubber',1.25,1,1,1),
                (2,'XYZ','BBB','BBB','oil',0,8,3,0),
                (3,'AAA','BBB','BBB','steel',40,5,5,1),
                (4,'AAA','BBB','BBB','steel',40,5,5,1),
                (5,'AAA','CCC','CCC','steel',80,10,10,1),
                (7,'AAA','CCC','CCC','steel',8,1,1,1);
        """)
        readings = observations(self.db, 2, 6, self.root, self.plan)
        data = trade.series(self.db, self.root, 2, readings, ["F:A", "F:B"])
        a, b = data["sides"].values()
        self.assertEqual(a["trade"]["rubber"]["sold"], [5.5, 0, 0, 0, 0])
        self.assertEqual(a["trade"]["rubber"]["bought"], [6, 0, 0, 0, 0])
        self.assertEqual(b["trade"]["rubber"]["bought"][0], 4.25)
        self.assertEqual(a["trade"]["steel"]["bought"], [0, 0, 40, 0, 0])
        self.assertEqual(b["trade"]["steel"]["sold"], [0, 0, 40, 0, 0])
        self.assertEqual(a["trade"]["oil"]["bought"][0], 0)
        self.assertEqual(
            a["factories"], {"sold": [2, 0, 0, 0, 0], "bought": [5, 0, 5, 0, 0]}
        )
        self.assertEqual(b["factories"]["sold"], [2, 0, 5, 0, 0])
        panel = trade.history(self.db, self.root, 5, "F:A", self.plan)
        self.assertEqual(panel["hours"], [90, 100, 112, 112, 136, 208])
        self.assertEqual(
            panel["sides"]["F:A"]["factories"]["bought"][1:], a["factories"]["bought"]
        )
        branch = trade.history(self.db, self.root, 7, "F:A", self.plan)
        self.assertEqual(branch["first"], 7)
        self.assertEqual(branch["sides"]["F:A"]["factories"]["sold"], [1, 0])

    def test_trade_history_observes_national_and_faction_membership(self):
        self.db.executescript("""
            INSERT INTO countries(frame,tag,side) VALUES
                (2,'AAA','F:allies'),(2,'BBB','F:allies'),(3,'AAA','F:allies'),
                (3,'BBB','F:other'),(4,'AAA','F:allies');
            INSERT INTO trade(frame,seller,buyer,resource,delivered,lent_cic) VALUES
                (2,'AAA','BBB','ore',12,3),(3,'AAA','BBB','ore',12,3);
            DELETE FROM metrics WHERE code='AAA' AND frame=4;
        """)
        for code, sent in [("AAA", 12), ("F:allies", 0)]:
            out = trade.history(self.db, self.root, 2, code, None)
            self.assertEqual(
                out["sides"][code]["trade"]["ore"]["sold"],
                [None, sent, 12, None, None, None],
            )
            self.assertEqual(out["labels"]["ore"]["en"], "Ore")

    def test_input_history_separates_energy_and_missing_materials(self):
        self.db.executescript("""
            INSERT INTO line_resources VALUES
                (2,'AAA','M',1,'ore',3.5,1),(2,'BBB','N',1,'ore',4,0),
                (2,'AAA','C',1,'ore',999,0),(4,'AAA','M',1,'ore',0,12);
            INSERT INTO extra_line_resources VALUES
                (2,'AAA','N',1,4,'ore',2,0),(2,'AAA','M',1,2,'ore',3,2);
            INSERT INTO national_resources(frame,tag,resource,energy_amount,energy_need,production) VALUES
                (2,'AAA','ore',100,2,113.5),(2,'BBB','coal',70,5,75),
                (5,'AAA','ore',0,0,19);
        """)
        readings = observations(self.db, 2, 6, self.root, self.plan)
        result = trade.series(self.db, self.root, 2, readings, ["F:A", "F:B"])
        a, b = result["sides"].values()
        self.assertEqual(set(a["lines"]), {"ore"})
        self.assertEqual(
            a["lines"]["ore"], {"used": [12.5, 0, 0, 0, 0], "missing": [3, 0, 0, 0, 0]}
        )
        self.assertEqual(a["trade"]["ore"]["sold"], [0] * 5)
        self.assertEqual(b["lines"]["ore"]["missing"], [0, 0, 12, None, 0])
        # The older shortage statistics retain energy, including for dual-use inputs.
        self.assertEqual(
            self.economy()["sides"]["F:A"]["resources"]["ore"]["supplied"][0], 112.5
        )
        self.db.execute("DROP TABLE trade")
        old = trade.series(self.db, self.root, 2, readings, ["F:A", "F:B"])["sides"][
            "F:A"
        ]
        self.assertNotIn("factories", old)
        self.assertEqual(old["trade"], {})
        self.assertEqual(old["lines"], a["lines"])

    def test_snapshots_follow_switches_but_gross_output_stays_with_first_side(self):
        self.db.executemany(
            """UPDATE metrics SET civ_ic=?,repair_ic=?
            WHERE frame=? AND code='AAA' """,
            [(15, 3, 2), (999, 0, 3), (5, 1, 4), (25, 5, 5), (700, 0, 6)],
        )
        # The saved access estimates are independent of the game version and
        # available even in archives before the industry accounts were added.
        self.db.execute("PRAGMA user_version=6")
        self.write(
            "series.gz",
            {
                "fields": [
                    "capacity_mil",
                    "active_mil",
                    "capacity_dock",
                    "capacity_civ",
                ],
                "values": {
                    "AAA": [
                        [999, 1, 0, 0],
                        [20, 0, 4, 16],
                        [21, 0, 0, 18],
                        [22, 0, 0, 17],
                        [23, 0, 1, 30],
                        [5, 0, 1, 2],
                    ],
                    "BBB": [[8, 0, 7, 6]] * 6,
                    "CCC": [[1, 0, 0, 1]] * 6,
                },
            },
        )
        x = self.economy()
        self.assertEqual((x["first"], x["hours"]), (2, [100, 112, 112, 136, 208]))
        a, b = x["sides"].values()
        self.assertEqual(a["mil"], [28, 29, 8, 8, 13])
        self.assertEqual(a["civ"], [22, 24, 6, 6, 8])
        self.assertEqual(b["dock"], [0, 0, 0, 1, 0])
        self.assertEqual(a["totals"]["mil"], 46)
        self.assertEqual(a["countries"]["AAA"]["mil"], [20, 21, None, None, 5])
        self.assertEqual(a["built"], [0, 6, 6, 6, 6])
        self.assertEqual(a["repaired"], [0, 1.5, 1.5, 1.5, 1.5])
        self.assertEqual(b["buildRate"], [0, 0, 4, 20, 0])
        self.assertEqual(b["built"], [0, 0, 0, 4, 64])
        self.assertEqual(b["totals"]["built"], 64)
        self.assertEqual(b["totals"]["repaired"], 16)
        self.assertEqual(b["countries"]["AAA"]["built"][-1], 64)
        self.assertEqual(b["leaders"]["construction"], ["AAA"])
        self.assertEqual(b["leaders"]["industry"], ["CCC"])
        self.assertEqual(a["leaders"]["industry"], ["BBB", "AAA"])

    def test_industry_years_split_hours_across_years_and_camps(self):
        # Relative to New Year the saves are at -8, +4, +4, +28 and +100 h.
        midnight = (5000 + 1940) * YEAR
        self.db.execute("UPDATE frames SET hours=hours+?", (midnight - 108,))
        self.plan["spans"]["BBB"] = [[5, 6, "F:A"]]
        self.plan["spans"]["CCC"] = [[3, 3, "F:B"], [6, 6, "F:B"]]
        self.write(
            "series.gz",
            {
                "fields": ["capacity_civ", "capacity_mil", "capacity_dock"],
                "values": {
                    "AAA": [None, [25, 50, 0], None, [10, 20, 5], [20, 10, 0], None],
                    "BBB": [None] * 4 + [[25, 0, 10], None],
                    "CCC": [[999, 999, 999]] * 6,
                },
            },
        )
        a, b = self.economy()["sides"].values()
        self.assertEqual(
            a["industryYears"],
            [
                {
                    "year": 1939,
                    "hours": 8,
                    "civ": {"AAA": 25},
                    "mil": {"AAA": 50},
                    "dock": {"AAA": 0},
                },
                {
                    "year": 1940,
                    "hours": 100,
                    "civ": {"AAA": 1, "BBB": 18},
                    "mil": {"AAA": 2, "BBB": 0},
                    "dock": {"AAA": 0, "BBB": 7.2},
                },
            ],
        )
        # B is empty for the first four hours of 1940. AAA contributes for
        # 24 then 72 hours, while CCC appears only on zero-duration saves.
        self.assertEqual(
            b["industryYears"],
            [
                {"year": 1939, "hours": 8, "civ": None, "mil": None, "dock": None},
                {
                    "year": 1940,
                    "hours": 100,
                    "civ": {"AAA": 16.8},
                    "mil": {"AAA": 12},
                    "dock": {"AAA": 1.2},
                },
            ],
        )

    def test_damage_uses_the_same_calendar_hours_and_camp_as_capacity(self):
        self.db.execute(
            "UPDATE frames SET hours=hours+?", ((5000 + 1940) * YEAR - 108,)
        )
        self.write(
            "series.gz",
            {
                "fields": [
                    "capacity_civ",
                    "damaged_dock",
                    "capacity_mil",
                    "damaged_mil",
                    "damaged_civ",
                    "capacity_dock",
                ],
                "values": {
                    "AAA": [
                        None,
                        [10, 2, 8, 4, 1.5, 5],
                        None,
                        [5, 0, 7, 3, 2, 1],
                        [2, 1, 9, 0, 0, 1],
                        None,
                    ],
                    "BBB": [[4, 0, 3, 0, 0, 0]] * 6,
                    "CCC": [[2, 0, 1, None, 0, 0]] * 6,
                },
            },
        )
        a, b = self.economy()["sides"].values()
        self.assertEqual(a["industryYears"][0]["damaged_civ"], {"AAA": 1.5, "BBB": 0})
        self.assertEqual(a["industryYears"][1]["damaged_mil"], {"AAA": 0.16, "BBB": 0})
        self.assertEqual(a["damaged_dock"], [2, None, 0, 0, None])
        latter = b["industryYears"][1]
        self.assertEqual(latter["damaged_dock"], {"AAA": 0.72, "CCC": 0})
        self.assertEqual(latter["damaged_civ"], {"AAA": 0.48, "CCC": 0})
        self.assertEqual(latter["mil"], {"AAA": 8.16, "CCC": 1})
        self.assertNotIn("damaged_mil", latter)

    def test_legacy_damage_uses_frozen_rules_only_for_matching_capacities(self):
        self.write("rules.gz", {"industry": {"local_factories": {}}})
        self.db.executescript("""
            INSERT INTO states SELECT frame,1,'AAA','AAA' FROM frames;
            INSERT INTO industry_access SELECT frame,1,1,1,NULL,0,NULL FROM frames;
            INSERT INTO industry_buildings SELECT frame,1,'arms_factory',6,4,98 FROM frames;
        """)
        raw = self.economy()["sides"]["F:A"]["industryYears"][0]
        self.assertEqual(raw["damaged_mil"], {"AAA": 0.22222, "BBB": 0})
        self.write(
            "series.gz",
            {
                "fields": ["capacity_civ", "capacity_mil", "capacity_dock"],
                "values": {"AAA": [[9, 9, 1]] * 6, "BBB": [[8, 3, 1]] * 6},
            },
        )
        saved = self.economy()["sides"]["F:A"]["industryYears"][0]
        self.assertEqual(saved["damaged_mil"], raw["damaged_mil"])
        self.assertEqual(saved["civ"], {"AAA": 1, "BBB": 8})
        self.assertNotIn("damaged_civ", saved)
        self.assertEqual(saved["damaged_dock"], {"AAA": 0, "BBB": 0})

    def test_industry_gap_affects_only_one_year_camp_and_category(self):
        midnight = (5000 + 1940) * YEAR
        self.db.execute("UPDATE frames SET hours=hours+?", (midnight - 112,))
        self.write(
            "series.gz",
            {
                "fields": ["capacity_civ", "capacity_mil", "capacity_dock"],
                "values": {
                    "AAA": [[8, 4, 0]] * 3 + [[8, None, 0]] + [[8, 4, 0]] * 2,
                    "BBB": [[3, 2, 1]] * 6,
                    "CCC": [[5, 6, 0]] * 6,
                },
            },
        )
        a, b = self.economy()["sides"].values()
        self.assertEqual(a["industryYears"][0]["mil"], {"AAA": 4, "BBB": 2})
        self.assertEqual(a["industryYears"][1]["mil"], {"BBB": 2})
        self.assertEqual(b["industryYears"][0]["mil"], {"CCC": 6})
        year = b["industryYears"][1]
        self.assertIsNone(year["mil"])
        self.assertEqual(year["civ"], {"AAA": 8, "CCC": 5})
        self.assertEqual(year["dock"], {"AAA": 0, "CCC": 0})

    def test_fuel_is_a_rolling_observation_at_interval_end(self):
        self.db.executemany(
            """UPDATE nations SET fuel_gain_24h=?,fuel_consumed_24h=?,fuel=?
            WHERE frame=? AND tag='AAA' """,
            [
                (100, 60, 100, 2),
                (20, 8, 0, 3),
                (50, 10, 0, 4),
                (30, 12, 5, 5),
                (90, 40, 20, 6),
            ],
        )
        a, b = self.economy()["sides"].values()
        self.assertEqual(a["totals"]["gain"], 10)  # half a day, then a duplicate
        self.assertEqual(a["totals"]["use"], 4)
        self.assertEqual(b["fuel"], [0, 0, 0, 5, 0])
        self.assertEqual(b["gain"], [0, 0, 50, 30, 0])
        # The last three-day interval has two unobserved days, followed by
        # the 24 hours measured on save 6. Credit all three days to B.
        self.assertEqual(b["totals"]["gain"], 30 + 2 * 60 + 90)
        self.assertEqual(b["totals"]["use"], 12 + 2 * 26 + 40)
        self.assertEqual(b["leaders"]["fuel"], ["AAA"])

    def test_departure_leaves_a_metrics_row_but_no_final_fuel_snapshot(self):
        self.db.executescript("""
            UPDATE nations SET fuel_gain_24h=35 WHERE frame=5 AND tag='AAA';
            DELETE FROM nations WHERE frame=6 AND tag='AAA';
        """)
        # A gap after a camp switch is not a disappearance.
        self.assertIsNone(self.economy()["sides"]["F:B"]["totals"]["gain"])
        self.plan["spans"]["AAA"].pop()
        b = self.economy()["sides"]["F:B"]
        self.assertEqual(b["totals"]["gain"], 35 + 3 * 35)
        self.assertIsNone(b["countries"]["AAA"]["gain"][-1])

    def test_real_allocations_energy_rounding_and_duplicate_shortages(self):
        self.write("labels.gz", {"terms": {"ore": "Руда"}})
        self.write("labels-en.gz", {"terms": {"ore": "Ore"}})
        self.db.executescript("""
            INSERT INTO production(frame,tag,kind,line,active,requested,speed) VALUES
               (2,'AAA','M',1,9,20,3),(2,'AAA','N',1,3,10,0),(2,'BBB','M',2,5,10,3),
               (5,'AAA','M',1,10,20,0),(5,'CCC','M',3,2,2,2);
            INSERT INTO line_resources VALUES
               (2,'AAA','M',1,'ore',4,6),(2,'AAA','M',1,'steel',4,2),
               (2,'AAA','N',1,'steel',0,3),(2,'BBB','M',2,'steel',18,0),
               (5,'AAA','M',1,'steel',2,9),(5,'CCC','M',3,'ore',3,0);
            INSERT INTO national_resources(frame,tag,resource,production,energy_amount,
                  energy_need,available,balance,projects) VALUES
               (2,'AAA','steel',9,0,0,4,-5,0),(2,'BBB','steel',18,0,0,300,282,0),
               (2,'AAA','coal',4,2.5,0.75,2.5,-1.5,0),
               (2,'BBB','coal',7,6.25,0,13,6,0),
               (2,'AAA','oil',0,0,0,5,-5,10),
               (5,'CCC','ore',8,3.75,0.5,8,-3,3);
        """)
        x = self.economy()
        self.assertEqual(
            x["resources"]["ore"], {"ru": "Руда", "en": "Ore", "energy": True}
        )
        self.assertEqual(x["resources"]["steel"]["ru"], "Сталь")
        self.assertNotIn("oil", x["resources"])
        a, b = x["sides"].values()
        self.assertEqual(
            a["resources"]["steel"]["totals"],
            {"demand": 13.5, "supplied": 11, "missing": 2.5, "mil": 4.5, "dock": 1.5},
        )
        self.assertEqual(a["resources"]["ore"]["mil"][0], 9)
        self.assertEqual(a["shortMil"][0], 9)  # same factories, two shortages
        self.assertEqual(a["shortDock"][0], 3)  # same line ID in a different kind
        self.assertEqual(a["totals"]["shortMil"], 4.5)
        self.assertEqual(a["resources"]["coal"]["demand"][0], 9.5)
        self.assertEqual(a["resources"]["coal"]["missing"][0], 0.75)
        self.assertIsNone(a["resources"]["coal"]["totals"]["mil"])
        self.assertEqual(b["resources"]["ore"]["demand"][3], 7.25)
        self.assertEqual(b["resources"]["steel"]["totals"]["missing"], 27)
        self.assertEqual(b["totals"]["shortMil"], 30)
        self.assertEqual(b["leaders"]["shortages"], ["AAA"])

    def test_additional_orders_are_distinct_from_standard_lines_and_energy(self):
        self.db.executescript("""
            INSERT INTO production(frame,tag,kind,line,active) VALUES (2,'AAA','M',1,4);
            INSERT INTO line_resources VALUES (2,'AAA','M',1,'steel',2,6);
            INSERT INTO extra_line_resources VALUES
                (2,'AAA','M',1,5,'steel',4,5), (2,'AAA','M',1,5,'ore',0,4),
                (2,'AAA','N',1,9,'steel',12,3), (2,'BBB','M',1,7,'steel',25,1);
            INSERT INTO national_resources(frame,tag,resource,production,energy_amount,energy_need)
                VALUES (2,'AAA','steel',35,2.4,0.1);
        """)
        x = self.economy()["sides"]["F:A"]
        steel = x["resources"]["steel"]
        self.assertEqual(steel["peak"], {"index": 0, "tag": "AAA", "amount": 14.1})
        self.assertEqual(steel["missing"][0], 15.1)
        self.assertEqual(steel["demand"][0], 60.5)
        self.assertEqual(x["shortMil"][0], 16)
        self.assertEqual(x["shortDock"][0], 9)
        self.db.execute("DROP TABLE extra_line_resources")
        from unittest.mock import patch

        with patch(
            "replay.extra_resources.recover",
            return_value=[(2, "AAA", "N", 1, 9, "steel", 24, 0)],
        ) as old:
            restored = self.economy()["sides"]["F:A"]
            old.assert_called_once_with(self.db, self.root, {(2, "AAA")})
        self.assertEqual(restored["resources"]["steel"]["missing"][0], 6.1)
        self.assertEqual(restored["shortMil"][0], 4)

    def test_total_resources_follow_ownership_and_actual_traded_amounts(self):
        self.db.executescript("""
            INSERT INTO national_resources(frame,tag,resource,produced,imported,exported,
              to_export,subject_transfer,available,balance) VALUES
              (2,'AAA','rubber',80,0,10,40,-4,36,-19),
              (2,'BBB','rubber',20,10,0,5,4,29,26),
              (2,'CCC','rubber',0,0,8,8,0,-8,-14),
              (3,'AAA','rubber',6,0,0,3,0,3,3),
              (4,'AAA','rubber',35,2.5,0,4,0,33.5,15.5),
              (4,'ZZZ','rubber',1000,0,0,0,0,1000,1000),
              (5,'AAA','ore',0,1,0,0,0,1,1),
              (6,'CCC','rubber',11,0,0,1,0,10,2),
              (6,'BBB','oil',130,0,0,60,0,70,70);
            INSERT INTO production(frame,tag,kind,line,active) VALUES(2,'AAA','M',7,3);
            INSERT INTO line_resources VALUES(2,'AAA','M',7,'rubber',2,19);
            DELETE FROM nations WHERE tag='BBB' AND frame=5;
        """)
        data = self.economy()
        self.assertEqual(set(data["flows"]), {"rubber", "oil", "ore"})
        a, b = (s["flows"] for s in data["sides"].values())
        self.assertEqual(a["rubber"]["produced"], [100, 6, 0, None, 0])
        self.assertEqual(a["rubber"]["available"], [65, 3, 0, None, 0])
        self.assertEqual(b["rubber"]["produced"], [0, 0, 35, 0, 11])
        self.assertEqual(b["rubber"]["available"], [-8, 0, 33.5, 0, 10])
        self.assertEqual(b["ore"]["available"], [0, 0, 0, 1, 0])
        self.assertEqual(a["oil"]["available"][-1], 70)
        self.assertEqual(data["sides"]["F:A"]["resources"]["rubber"]["missing"][0], 19)

    def test_national_balance_separate_from_line_demand_and_other_countries_surplus(
        self,
    ):
        self.db.executescript("""
            INSERT INTO national_resources(frame,tag,resource,produced,balance) VALUES
            (2,'AAA','oil',0,-7),(2,'BBB','oil',140,100),(4,'BBB','oil',2,-4);
            DELETE FROM nations WHERE tag='BBB' AND frame=5;
        """)
        data = self.economy()
        self.assertNotIn("oil", data["resources"])
        a = data["sides"]["F:A"]["balances"]["oil"]
        self.assertEqual(a["missing"], [7, 0, 4, None, 0])
        self.assertEqual(a["peak"], {"index": 0, "tag": "AAA", "amount": 7})
        self.assertIsNone(data["sides"]["F:B"]["balances"]["oil"]["peak"])

    def test_partial_sources_do_not_turn_unknown_into_zero(self):
        self.write(
            "series.gz",
            {
                "fields": ["capacity_civ", "capacity_mil", "capacity_dock"],
                "values": {"AAA": [[1, 2, 3]] * 6, "BBB": [[1, None, 2]] * 6},
            },
        )
        self.db.executescript("""
            UPDATE nations SET fuel_gain_24h=NULL WHERE tag='BBB' AND frame=3;
            DELETE FROM nations WHERE tag='CCC' AND frame=5;
            UPDATE metrics SET repair_ic=NULL WHERE code='AAA' AND frame=4;
            INSERT INTO national_resources(frame,tag,resource,production,energy_amount,energy_need)
               VALUES(2,'AAA','tungsten',7,0,0);
        """)
        a, b = self.economy()["sides"].values()
        self.assertEqual(a["civ"][0], 2)
        self.assertIsNone(a["mil"][0])
        self.assertIsNone(a["totals"]["mil"])
        self.assertIsNone(a["totals"]["gain"])
        self.assertEqual(a["totals"]["use"], 0)
        self.assertIsNone(b["totals"]["gain"])
        self.assertIsNone(b["fuel"][3])
        self.assertIsNone(a["totals"]["shortMil"])
        self.assertIsNone(a["resources"]["tungsten"]["totals"]["supplied"])
        self.assertEqual(b["built"], [0, 0, 0, None, None])
        self.assertIsNone(b["totals"]["repaired"])
        self.assertEqual(b["buildRate"][-1], 0)

    def test_missing_fuel_block_and_unknown_inputs_on_another_war(self):
        self.plan["spans"]["BBB"] = [[2, 3, "F:A"]]
        self.db.executescript("""
            UPDATE nations SET fuel=0,max_fuel=0,fuel_gain_24h=NULL,fuel_consumed_24h=NULL
                WHERE tag='BBB' AND frame=3;
            INSERT INTO line_resources VALUES (4,'BBB','M',1,'other_war',19,13);
            INSERT INTO national_resources(frame,tag,resource,production,energy_amount,energy_need)
                VALUES (5,'BBB','power',7,6,1);
        """)
        x = self.economy()
        self.assertEqual(x["resources"], {})
        a = x["sides"]["F:A"]
        self.assertEqual(a["fuel"][0], 0)
        self.assertIsNone(a["fuel"][1])
        self.assertIsNone(a["maxFuel"][1])
        self.assertEqual(a["built"][-1], 0)

    def test_unavailable_legacy_fields(self):
        self.db.executescript("""
            PRAGMA user_version=6;
            DROP TABLE line_resources;
            DROP TABLE national_resources;
            ALTER TABLE nations DROP COLUMN fuel_gain_24h;
            ALTER TABLE nations DROP COLUMN fuel_consumed_24h;
            ALTER TABLE metrics RENAME COLUMN repair_ic TO unused_repair;
        """)
        a = self.economy()["sides"]["F:A"]
        self.assertIsNone(a["civ"][0])
        self.assertIsNone(a["totals"]["shortDock"])
        self.assertIsNone(a["gain"][0])
        self.assertEqual(a["maxFuel"][0], 300)
        self.assertEqual(a["resources"], {})
        self.assertIsNone(a["totals"]["built"])
        self.assertIsNone(a["totals"]["repaired"])

    def test_import_without_series_uses_saved_capacity_rules(self):
        self.write(
            "rules.gz",
            {
                "industry": {
                    "local_factories": {},
                    "cic_to_overlord_factor": {},
                    "mic_to_overlord_factor": {},
                    "dockyard_to_overlord_factor": {},
                }
            },
        )
        a = self.economy()["sides"]["F:A"]
        # Offsite + incoming trade + licences for two countries, before spending.
        self.assertEqual([a[k][0] for k in ("civ", "mil", "dock")], [16, 6, 2])
        # AAA spends just the first 12 of the 108 recorded hours in A.
        self.assertEqual(a["industryYears"][0]["civ"], {"AAA": 0.88889, "BBB": 8})

    def test_reject_rewinds_and_hours_without_duration(self):
        for bounds in [(6, 7), (2, 8), (3, 4), (0, 2), (4, 4)]:
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                self.economy(*bounds)
        self.assertEqual(self.economy(7, 8)["hours"], [120, 144])
        self.db.execute("UPDATE frames SET hours=100 WHERE frame=5")
        with self.assertRaises(ValueError):
            self.economy()
