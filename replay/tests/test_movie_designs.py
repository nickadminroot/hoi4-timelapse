"""Small replay snapshots, including changes of allegiance and a rollback."""

import gzip
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from replay.movie_designs import prepare


class Designs(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(
            (Path(__file__).resolve().parents[2] / "parser" / "schema.sql").read_text()
        )
        self.db.executemany(
            "INSERT INTO frames(frame,run,hours,date) VALUES (?,?,?,?)",
            [
                (
                    i,
                    1 if i < 11 else 2,
                    24 * i if i < 11 else 24 * (i - 10),
                    f"1940-01-{i:02} 00:00",
                )
                for i in range(1, 13)
            ],
        )
        self.plan = {
            "spans": {"A": [(1, 10, "F:A"), (11, 12, "F:B")], "B": [(1, 10, "F:B")]}
        }
        self.film = {"playerCountries": ["A", "B"], "finale": [{"compare": "designs"}]}
        self.labels(
            "labels.gz",
            {
                "foot": "Стрелки",
                "bridge": "Сапёры",
                "sensor": "Радар",
                "slot_1": "Слот орудия",
            },
        )

    def labels(self, path, entries):
        (self.root / path).write_bytes(
            gzip.compress(json.dumps({"equipment": entries}).encode())
        )

    def collect(self, first=1, last=10, *, images=False, **kwargs):
        data = {}
        with patch("replay.design_history._camp_plan", return_value=self.plan):
            prepare(
                self.db, data, first, last, self.root, self.film | kwargs, images=images
            )
        return data["designs"]

    def template(
        self, rev, model, days, units, *, count=5, support=(), tag="A", fighting=True
    ):
        db = self.db
        db.execute(
            "INSERT INTO templates(revision,template,country,name) VALUES(?,?,?,?)",
            (rev, model, "B", "private name"),
        )
        db.executemany(
            "INSERT INTO battalions VALUES (?,'line','foot')", [(rev,)] * count
        )
        db.executemany(
            "INSERT INTO battalions VALUES (?,'support',?)", [(rev, t) for t in support]
        )
        for i in days:
            db.execute("INSERT INTO division_templates VALUES (?,?,?)", (i, model, rev))
            for u in units:
                db.execute(
                    "INSERT OR IGNORE INTO division_ids VALUES (?,?,?)", (u, 3, u + 10)
                )
                db.execute(
                    "INSERT INTO units(frame,kind,tag,unit,template,people,front) VALUES (?,'D',?,?,?,5000,7)",
                    (i, tag, u, model),
                )
                if fighting:
                    db.execute(
                        "INSERT INTO land_participants VALUES (?,5,1,3,?)", (i, u + 10)
                    )

    def model(
        self,
        rev,
        days=range(1, 11),
        *,
        model=None,
        parent=None,
        category="tank",
        chassis="medium_tank_chassis_1",
        parts=("gun",),
        creator="A",
    ):
        model = model or rev
        self.db.execute(
            "INSERT INTO designs VALUES(?,?,?,?,?,?,?)",
            (rev, model, parent, chassis, "private name", creator, category),
        )
        self.db.executemany(
            "INSERT INTO modules VALUES(?,?,?)",
            [(rev, "slot_" + str(j), t) for j, t in enumerate(parts, 1)],
        )
        self.db.executemany(
            "INSERT INTO models VALUES(?,?,?)", [(i, model, rev) for i in days]
        )

    def line(
        self, model, days, *, tag="A", kind="M", active=3, speed=10, repair=0, line=1
    ):
        self.db.executemany(
            """INSERT INTO production(frame,tag,kind,line,model,active,speed,repair)
                              VALUES(?,?,?,?,?,?,?,?)""",
            [(i, tag, kind, line, model, active, speed, repair) for i in days],
        )

    def test_no_chapter_and_no_branch_splice(self):
        data = {}
        prepare(None, data, 1, 12, self.root, {"finale": [{"compare": "fronts"}]})
        self.assertEqual(data, {})
        with self.assertRaisesRegex(ValueError, "continuous"):
            self.collect(1, 12)
        self.template(1, 11, [1, 2], [11, 12])
        self.template(2, 11, [11, 12], [11, 12], count=7)
        series = self.collect(11, 12)["series"]
        self.assertEqual(
            [(s["side"], s["stages"][0]["revision"]) for s in series], [("F:B", 2)]
        )

    def test_same_combatants_skip_staging_and_bypass_unfought_layout(self):
        self.template(1, 5, [1, 2], [1, 2, 3])
        self.template(2, 5, [3], [1, 2], support=["draft"])
        self.template(3, 5, [4, 5], [1, 2], support=["bridge"])
        self.template(4, 5, [6, 7], [1, 2], support=["bridge"])
        self.template(5, 6, [8, 9], [1, 2, 9], count=8, support=["bridge"])
        self.template(6, 7, [1, 2], [7], count=1)
        self.template(7, 8, [1, 2], [8], fighting=False)
        # A participant with a matching raw number but a different type.
        self.db.executemany(
            "INSERT INTO land_participants VALUES(?,2,0,8,18)", [(1,), (2,)]
        )
        result = self.collect()
        self.assertEqual(len(result["series"]), 1)
        series = result["series"][0]
        self.assertEqual(result["picks"], [series["id"]])
        self.assertEqual((series["tag"], series["title"]), ("A", "Стрелки"))
        self.assertNotIn("private name", json.dumps(result))
        self.assertNotIn("draft", json.dumps(result))
        self.assertEqual(
            [
                (s["model"], s["first"], s["last"], s["combat"], s["shared"])
                for s in series["stages"]
            ],
            [(5, 1, 2, 3, None), (5, 4, 7, 2, 2), (6, 8, 9, 3, 2)],
        )
        final = series["stages"][-1]
        self.assertEqual(final["creator"], "B")
        self.assertEqual(
            final["line"], [{"type": "foot", "label": "Стрелки", "count": 8}]
        )
        self.assertEqual(
            final["support"], [{"type": "bridge", "label": "Сапёры", "count": 1}]
        )
        self.assertIsNone(final["ic"])
        self.labels("labels-en.gz", {"foot": "Riflemen", "bridge": "Engineers"})
        other = self.collect(language="en")["series"][0]
        self.assertEqual((series["id"], other["title"]), (other["id"], "Riflemen"))

    def test_no_false_link_by_template_name_id_or_common_chassis(self):
        self.template(1, 7, [1, 2], [1, 2])
        self.template(2, 7, [3, 4], [3, 4], count=7)
        self.model(1, parts=())
        self.model(2, parent=1)
        self.model(3, parent=1, parts=("sensor",))
        self.line(2, [1, 2])
        self.line(3, [3, 4])
        result = self.collect()
        self.assertEqual(len(result["series"]), 4)
        self.assertTrue(all(len(s["stages"]) == 1 for s in result["series"]))

    def test_derived_designs_drafts_aliases_and_parallel_lines(self):
        self.model(10, creator="B")
        self.model(11, parent=10, parts=("spare",), creator="B")
        self.model(12, parent=11, parts=("sensor", "sensor"), creator="B")
        self.model(13, parent=12, parts=("sensor", "sensor"), creator="B")
        self.line(10, [1, 2])
        self.line(10, [1, 2], active=1, speed=4, line=2)
        self.line(11, [3])
        self.line(12, [4, 5, 6])
        self.line(13, [5, 6, 7], line=2)
        self.line(11, [8, 9], active=0)
        self.line(11, [10], line=3)
        series = self.collect()["series"]
        self.assertEqual(len(series), 1)
        before, after = series[0]["stages"]
        self.assertEqual((before["factories"], before["ic"]), (4, 28))
        self.assertEqual(
            (after["factories"], after["ic"], after["creator"]), (6, 60, "B")
        )
        self.assertEqual([m["label"] for m in after["modules"]], ["Радар", "Радар"])
        self.assertEqual(
            [m["slotLabel"] for m in after["modules"]], ["Слот орудия", "Слот"]
        )
        self.assertIsNone(after["combat"])

    def test_estimates_lock_to_interval_start_even_after_return(self):
        self.plan["spans"]["A"] = [(1, 3, "F:A"), (4, 6, "F:B"), (7, 10, "F:A")]
        self.model(1)
        self.line(1, range(1, 11))
        self.db.execute("UPDATE frames SET hours=72 WHERE frame=2")
        series = self.collect()["series"]
        self.assertEqual(
            sorted(
                (s["stages"][0]["first"], s["side"], s["stages"][0]["ic"])
                for s in series
            ),
            [(1, "F:A", 30), (4, "F:B", 30), (7, "F:A", 30)],
        )
        self.assertEqual(len({s["id"] for s in series}), 3)
        cut = self.collect(4, 6)["series"][0]
        self.assertEqual((cut["side"], cut["stages"][0]["ic"]), ("F:B", 20))
        self.assertIn(cut["id"], [s["id"] for s in series])

    def test_printed_revert_keeps_script_id_and_movie_keeps_timing(self):
        for i, part in enumerate(["gun", "sensor", "gun"], start=1):
            self.model(i, parts=(part,), parent=i - 1 or None)
            self.line(i, [2 * i - 1, 2 * i], speed=10 * i)
        (video,) = self.collect()["series"]
        (page,) = self.collect(images=True)["series"]
        self.assertEqual(page["id"], video["id"])
        self.assertEqual([v["ic"] for v in video["stages"]], [20, 40, 60])
        self.assertEqual([v["ic"] for v in page["stages"]], [80, 40])
        self.assertEqual(page["stages"][0]["revisions"], [1, 3])

    def test_mixed_wing_and_tanks_present_during_combat(self):
        self.template(15, 2, [1, 2], [1])
        self.template(16, 3, [1, 2], [2], fighting=False)
        self.model(1)
        for model in (2, 3, 4):
            self.model(
                model,
                category="aircraft",
                chassis="small_plane_airframe_1",
                creator="B",
            )
        for i in (1, 2):
            self.db.execute("INSERT INTO land_participants VALUES (?,2,0,3,11)", (i,))
            self.db.executemany(
                "INSERT INTO stock VALUES(?,?,?,?,?,?)",
                [
                    (i, "D", 1, 1, 1, i * 100000),
                    (i, "D", 2, 1, 1, 9000000),
                    (i, "W", 1, 1, 2, 400000),
                    (i, "W", 1, 2, 3, 300000),
                    (i, "W", 2, 1, 4, 3200000),
                ],
            )
            for u in (1, 2):
                self.db.execute(
                    "INSERT INTO units(frame,kind,unit,tag,role) VALUES (?,'W',?,'A','fighter')",
                    (i, u),
                )
                self.db.execute(
                    "INSERT INTO air_missions(frame,tag,unit,active,executing,effective_planes) VALUES (?,'A',?,1,?,5)",
                    (i, u, "air_superiority" if u == 1 else ""),
                )
        by_model = {
            s["stages"][0]["model"]: s["stages"][0]["combat"]
            for s in self.collect()["series"]
            if s["kind"] != "division"
        }
        self.assertEqual(by_model, {1: 2, 2: 4, 3: 3})

    def test_fleet_ignores_repairs_refits_transit_and_initial_hulls(self):
        for model in (1, 2, 3, 4):
            self.model(
                model, category="ship_hull_cruiser_1", chassis="ship_hull_cruiser_1"
            )
        self.line(1, [1, 2], kind="N", repair=1)
        self.line(2, [2, 3], kind="N", line=2)
        self.db.executescript("""
          INSERT INTO ship_changes VALUES (1,'A',90,NULL,1),(2,'A',90,1,4),(3,'A',91,NULL,2),(5,'A',92,NULL,3);
          INSERT INTO ships(frame,ship,tag,model) VALUES (2,90,'A',4),(3,90,'A',4),(2,91,'A',2),(3,91,'A',2);
          INSERT INTO naval_members(frame,ship,tag,state) VALUES (2,90,'A',4),(3,90,'A',4),(2,91,'A',0),(3,91,'A',1);
        """)
        by_model = {
            s["stages"][0]["model"]: s["stages"][0] for s in self.collect()["series"]
        }
        self.assertEqual(set(by_model), {2, 3})
        self.assertEqual(
            (by_model[2]["hulls"], by_model[2]["combat"], by_model[2]["ic"]), (1, 1, 20)
        )
        self.assertIsNone(by_model[3]["ic"])
        self.assertIsNone(by_model[3]["combat"])

    def test_older_import_retains_production_only_without_manufacturing_zeroes(self):
        self.model(
            1, category="aircraft", chassis="secret_custom_3", parts=("unique_code",)
        )
        self.line(1, [1, 2])
        self.db.executescript(
            "DROP TABLE land_participants; DROP TABLE naval_members; DROP TABLE air_missions;"
        )
        self.labels(
            "labels-en.gz",
            {"secret_custom_3": "$UNRESOLVED$", "unique_code": "unique_code"},
        )
        s = self.collect(language="en")["series"][0]["stages"][0]
        self.assertEqual((s["name"], s["modules"][0]["label"]), ("Aircraft", "Module"))
        self.assertEqual((s["ic"], s["combat"], s["hulls"]), (20, None, None))

    def test_new_import_can_read_matching_mod_translations_without_writing_cache(self):
        self.template(3, 5, [1, 2], [2, 3])
        game = self.root / "game"
        mod = self.root / "mod"
        for d in [
            game / "map",
            game / "common",
            game / "localisation",
            mod / "localisation",
        ]:
            d.mkdir(parents=True)
        (self.root / "campaign.json").write_text(
            json.dumps({"game": str(game), "mods": [str(mod)], "fingerprint": "import"})
        )
        for layer, title in [(game, "Riflemen"), (mod, "Forest guards")]:
            (layer / "localisation" / "units_l_english.yml").write_text(
                f'l_english:\n foot:0 "{title}"\n'
            )
        with patch("replay.rules.rules", return_value={"fingerprint": "import"}):
            self.assertEqual(
                self.collect(language="en")["series"][0]["title"], "Forest guards"
            )
        with patch("replay.rules.rules", return_value={"fingerprint": "other"}):
            self.assertEqual(
                self.collect(language="en")["series"][0]["title"], "Стрелки"
            )
        self.assertFalse((self.root / "labels-en.gz").exists())

    def test_no_surviving_prototypes_and_no_evidence_at_duplicate_instant(self):
        self.model(7)
        self.model(8, parent=7)
        self.line(7, [1, 2])
        self.line(8, [3, 4])
        self.db.execute("UPDATE frames SET hours=48 WHERE frame=1")
        self.db.execute("UPDATE production SET speed=0 WHERE model=8")
        self.assertEqual(self.collect(), {"series": [], "picks": []})

    def test_reviewed_player_periods_prioritise_only_attended_stages(self):
        self.model(1)
        self.model(2, parent=1, parts=("sensor",))
        self.line(1, [1, 2])
        self.line(2, [6, 7])
        self.line(1, [1, 2], tag="B")
        baseline = self.collect()
        filtered = self.collect(playerPeriods={"A": [[1, 4], [9, 10]], "B": [[1, 7]]})
        self.assertEqual(len(baseline["picks"]), 2)
        self.assertEqual(len(filtered["picks"]), 1)
        self.assertTrue(filtered["picks"][0].startswith("tank:B:"))
        self.assertEqual(
            {s["id"] for s in baseline["series"]}, {s["id"] for s in filtered["series"]}
        )

    def test_an_abandoned_change_is_not_a_new_stage_of_the_old_configuration(self):
        self.model(1)
        self.model(2, parent=1, parts=("draft",))
        self.model(3, parent=2)
        self.model(4, parent=1, parts=("sensor",))
        self.line(1, [1, 2])
        self.line(2, [3])
        self.line(3, [4, 5])
        self.line(4, [6, 7])
        series = self.collect()["series"]
        self.assertEqual(
            sorted([v["ic"] for v in s["stages"]] for s in series), [[20, 20], [40]]
        )

    def test_prepare_on_connection_without_reopening_the_db(self):
        self.model(11)
        self.line(11, [1, 2])
        data = {}
        prepare(self.db, data, 1, 10, self.root, self.film)
        self.assertIsNone(data["designs"]["series"][0]["side"])

    def test_final_snapshot_confirms_the_line_without_charging_an_extra_day(self):
        self.model(1)
        self.line(1, [9])
        self.line(1, [10], speed=60, active=12)
        stage = self.collect(9, 10)["series"][0]["stages"][0]
        self.assertEqual(
            (stage["first"], stage["last"], stage["ic"], stage["factories"]),
            (9, 10, 10, 12),
        )

    def test_production_uses_class_increase_per_version_and_counts_conversions_apart(
        self,
    ):
        self.model(1, category="aircraft", chassis="modded_airframe_1")
        self.model(
            2,
            category="aircraft",
            chassis="modded_airframe_1",
            parent=1,
            parts=("sensor",),
        )
        self.line(1, [1, 2])
        self.line(2, [3, 4, 5])
        self.line(2, [1, 2, 3, 4, 5], line=2, speed=500, repair=1)
        self.db.executescript("""
          INSERT INTO metadata VALUES ('equipment_conversions','1');
          UPDATE production SET cost=3, conversion=(frame=3);
          INSERT INTO reports(frame,tag,kind,category,total) VALUES
            (1,'A','equipment','bomber',46),(2,'A','equipment','bomber',50),
            (3,'A','equipment','bomber',51),(4,'A','equipment','bomber',57),
            (5,'A','equipment','bomber',58),(6,'A','equipment','bomber',72);
        """)
        (self.root / "rules.gz").write_bytes(
            gzip.compress(
                json.dumps(
                    {"equipment": {"modded_airframe_1": {"role": "bomber"}}}
                ).encode()
            )
        )
        before, after = self.collect(1, 5)["series"][0]["stages"]
        self.assertEqual(
            (before["ic"], before["produced"], before["converted"]), (20, 5, 0)
        )
        self.assertEqual(
            (after["ic"], after["produced"], after["converted"]), (20, 1, 6)
        )
        self.assertFalse(after["estimatedProduction"])

    def test_multirole_and_non_designer_items_share_the_report_without_duplicate_credit(
        self,
    ):
        self.model(1, chassis="tank")
        self.model(2, chassis="flame")
        self.model(3, category="other", chassis="auxiliary")
        for model in (1, 2, 3):
            self.line(model, [1, 2], speed=model * 10, line=model)
        self.db.executescript("""
          UPDATE production SET cost=10, progress=0;
          INSERT INTO reports(frame,tag,kind,category,total) VALUES
            (1,'A','equipment','armor',120),(2,'A','equipment','armor',126),
            (1,'A','equipment','flame',12),(2,'A','equipment','flame',14);
        """)
        (self.root / "rules.gz").write_bytes(
            gzip.compress(
                json.dumps(
                    {
                        "equipment": {
                            "tank": {"role": "armor"},
                            "auxiliary": {"role": "armor"},
                            "flame": {"role": "flame", "roles": ["armor", "flame"]},
                        }
                    }
                ).encode()
            )
        )
        result = {
            s["stages"][0]["model"]: s["stages"][0]
            for s in self.collect(1, 2)["series"]
        }
        self.assertEqual({m: d["produced"] for m, d in result.items()}, {1: 1, 2: 2})
        self.assertTrue(result[1]["estimatedProduction"])
        self.assertFalse(result[2]["estimatedProduction"])

    def test_unfinished_items_do_not_pool_and_missing_cost_is_unknown(self):
        self.model(1)
        self.line(1, [1, 2], speed=6)
        self.line(1, [1, 2], speed=6, line=2)
        self.db.execute("UPDATE production SET cost=10,progress=6*(frame-1)")
        stage = self.collect(1, 2)["series"][0]["stages"][0]
        self.assertEqual((stage["produced"], stage["ic"]), (0, 12))
        self.assertTrue(stage["estimatedProduction"])
        self.db.execute("UPDATE production SET cost=0 WHERE line=2")
        self.assertIsNone(self.collect(1, 2)["series"][0]["stages"][0]["produced"])

    def test_same_layout_sums_finished_units_after_applying_individual_costs(self):
        self.model(1)
        self.model(2, parent=1)
        self.line(1, [1, 2], speed=7)
        self.line(2, [2, 3], line=2, speed=12)
        self.db.executescript("""
          UPDATE production SET cost=10,progress=CASE frame WHEN 1 THEN 8 ELSE 5 END WHERE line=1;
          UPDATE production SET cost=3,progress=0 WHERE line=2;
        """)
        with patch("replay.design_output.conversions", return_value={(2, "A", 2, 2)}):
            s = self.collect(1, 3)["series"][0]["stages"][0]
        self.assertEqual((s["ic"], s["produced"], s["converted"]), (26, 2, 4))

    def test_ship_construction_without_a_launch_is_distinct_from_an_absent_log(self):
        self.model(1, category="ship", chassis="ship_hull_light_1")
        self.line(1, [1, 2], kind="N")
        self.db.executescript("""
          INSERT INTO ship_changes VALUES (1,'A',66,NULL,1),(2,'A',67,4,1);
        """)
        self.assertEqual(self.collect(1, 2)["series"][0]["stages"][0]["produced"], 0)
        self.db.execute("DROP TABLE ship_changes")
        self.assertIsNone(self.collect(1, 2)["series"][0]["stages"][0]["produced"])

    def test_report_can_confirm_one_tick_between_monthly_and_daily_autosaves(self):
        self.model(1, chassis="tank")
        self.model(2, chassis="tank")
        self.line(1, [1, 2, 3], line=1, speed=60)
        self.line(2, [1, 2, 3], line=2, speed=10)
        self.db.executescript("""
          UPDATE frames SET hours=24 WHERE frame=2;
          UPDATE production SET cost=10, progress=0;
          INSERT INTO reports(frame,tag,kind,category,total) VALUES
            (1,'A','equipment','armor',10),(2,'A','equipment','armor',17),
            (3,'A','equipment','armor',17);
        """)
        (self.root / "rules.gz").write_bytes(
            gzip.compress(b'{"equipment":{"tank":{"role":"armor"}}}')
        )
        result = [s["stages"][0] for s in self.collect(1, 3)["series"]]
        self.assertEqual(
            sorted((d["produced"], d["ic"]) for d in result), [(1, 20), (6, 120)]
        )

    def test_credits_unfinished_work_and_caps_a_finite_queue_at_the_last_order(self):
        self.model(1)
        self.line(1, [1, 2], speed=15)
        self.db.execute("UPDATE production SET cost=10, progress=8, remaining=1")
        self.db.execute("UPDATE frames SET hours=120 WHERE frame=2")
        result = self.collect(1, 2)["series"][0]["stages"][0]
        self.assertEqual((result["ic"], result["produced"]), (60, 1))
