"""Cross-check the wire format used by the player against small SQLite fixtures."""

import sqlite3
import unittest
from collections import Counter, defaultdict

from replay.postings import Postings, districts, pixel_scale, range_km
from replay.timeline import GROUND_DETAIL, _activity, _model_info, _ratios, _units


class Placements(unittest.TestCase):
    def test_inclusive_cutoff_and_rule_fallback(self):
        self.assertEqual(
            [range_km(n, 5) for n in [None, 0, 199.9, 200, 200.001]],
            [0, 0, 1000, 1000, 1001],
        )
        profile = {
            "defines": {"NDefines.NGame.MAP_SCALE_PIXEL_TO_KM": {"value": 5}},
            "warnings": [],
        }
        self.assertEqual(pixel_scale(profile), 5)
        self.assertFalse(profile["warnings"])
        profile["defines"].clear()
        self.assertAlmostEqual(pixel_scale(profile), 7.114)
        self.assertEqual(len(profile["warnings"]), 1)

    def test_regional_fallback_and_sea(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""CREATE TABLE provinces(province,state,land);
        INSERT INTO provinces VALUES (2,50,1),(3,51,1),(4,52,1),(5,53,0);""")
        self.assertEqual(
            districts(db, {"zone": {"2": 4, 3: 6, 5: 1}}),
            {0: 0, 2: 4, 3: 6, 4: -52, 5: 0},
        )

    def test_lossless_runs_track_province_movement_and_holes(self):
        post = Postings({7: 53, 8: 53})

        def row(p, side="F:1", km=500, types=(2, 0)):
            return [
                p,
                "ROM",
                side,
                17,
                1,
                450,
                600,
                2,
                1.5,
                0,
                0,
                0,
                0,
                km,
                list(types),
            ]

        tracks = {"17": 45}
        first = row(7)
        post.add(0, [first, row(8)], tracks)
        post.add(1, [first, first], tracks)
        self.assertEqual(first[-1], [2, 0])
        self.assertEqual(
            post.runs, [[0, 2, "ROM", "F:1", 53, 45, 500, 2, 900, 1200, 4, 3, [4, 0]]]
        )
        post.add(2, [first, row(7, types=(1, 1))], tracks)
        post.add(3, [], tracks)
        post.add(4, [first, row(7, types=(1, 1))], tracks)
        post.add(5, [first, row(8, km=510), row(7, side="F:2")], tracks)
        self.assertEqual(
            [r[:2] for r in post.runs], [[0, 2], [2, 3], [4, 5], [5, 6], [5, 6], [5, 6]]
        )
        self.assertEqual(post.runs[2][-1], [3, 1])


class Series(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def test_battalion_roles_and_wings_have_independent_distances(self):
        self.db.executescript("""
        CREATE TABLE designs(revision, category, type);
        INSERT INTO designs VALUES (1, 'tank', 'light_tank_chassis'), (2, 'tank_destroyer', 'medium_tank_chassis'),
            (3, 'tank_artillery', 'medium_tank_chassis'), (4, 'artillery', 'motorized_rocket_equipment_1'),
            (5, 'artillery', 'artillery_equipment_2'), (6, 'anti_tank', 'anti_tank_equipment_1');
        CREATE TABLE models AS SELECT 1 AS frame, revision+100 AS model, revision FROM designs;
        CREATE TABLE units(frame,kind,unit,tag,province,side,front,people,required,role,distance_px);
        INSERT INTO units VALUES (1,'D',1,'ROM',12,'F:1',3,4200,5400,'',201),
            (1,'W',1,'ROM',12,'F:1',3,0,0,'cv_nav_bomber',201), (1,'W',2,'ITA',13,'F:1',3,0,0,'heavy_fighter',20);
        CREATE TABLE stock(frame,kind,unit,model,amount_raw);
        INSERT INTO stock VALUES (1,'D',1,101,1234567), (1,'D',1,102,300000), (1,'D',1,103,400000),
           (1,'D',1,104,600000), (1,'D',1,105,1200000), (1,'D',1,106,700000), (1,'W',1,110,7200000), (1,'W',2,111,8800000);
        CREATE TABLE ships(frame,force_type,task_force,tag,manpower,province);
        CREATE TABLE task_forces(frame,force_type,task_force,province);
        INSERT INTO ships VALUES (1,4,1,'ROM',30,27), (1,4,1,'ROM',120,27);
        INSERT INTO task_forces VALUES (1,4,1,15);
        """)
        extra = defaultdict(Counter)
        stacks, shells, air, _ = _units(
            self.db, 1, {"ROM": "F:1"}, _model_info(self.db), extra, 5.0
        )
        self.assertEqual(len(stacks), 4)
        army = next(row for row in stacks if row[4])
        self.assertEqual(
            army[:14],
            (12, "ROM", "F:1", 3, 1, 4200, 5400, 12.34567, 22, 0, 0, 0, 0, 1005),
        )
        self.assertEqual(
            dict(zip(GROUND_DETAIL, army[14])),
            {k: extra["ROM"][k] for k in GROUND_DETAIL},
        )
        self.assertEqual(extra["ROM"]["field_anti_tank"], 7)
        self.assertEqual(extra["ROM"]["field_tank_destroyer"], 3)
        self.assertEqual(shells[3, "F:1"], 22 * 100000)
        self.assertEqual(
            air[3, "F:1"],
            {"bombers": 7200000, "nav_bombers": 7200000, "fighters": 8800000},
        )
        self.assertEqual([row[13] for row in stacks if row[9]], [0, 0])
        fleet = next(row for row in stacks if row[11])
        self.assertEqual((fleet[0], fleet[11:13]), (15, (2, 150)))

    def test_production_resets_and_event_day_membership(self):
        self.db.executescript("""CREATE TABLE reports(frame, tag, kind, category, total);
          INSERT INTO reports VALUES (1,'ITA','army','tank',150),(2,'ITA','army','tank',174),(3,'ITA','army','tank',3);
          CREATE TABLE loss_changes(frame,tag,model,amount_raw);
          INSERT INTO loss_changes VALUES (2,'ITA',25,300000),(3,'ITA',25,-50000);""")
        last, accum = {}, defaultdict(Counter)
        for i in (1, 2, 3):
            _activity(
                self.db,
                i,
                {"ITA": "F:1" if i <= 2 else "F:2"},
                {25: ("tank", 1)},
                last,
                accum,
                i == 1,
                False,
            )
        self.assertEqual(accum["F:1"], {"made_army_tank": 24, "loss_tank": 3})
        self.assertEqual(accum["F:2"], {"made_army_tank": 3, "loss_tank": -0.5})
        self.assertEqual(accum["ITA"], {"made_army_tank": 27, "loss_tank": 2.5})

    def test_ratios_use_aggregate_capacity_and_preserve_missing(self):
        m = Counter(
            mil_ic=120,
            active_mil=40,
            naval_ic=18,
            active_dock=9,
            civilian=53,
            military=41,
            dockyards=9,
            trade_in=2,
            trade_out=7,
            est_mil_ic=450,
            est_naval_ic=100,
        )
        self.assertEqual(_ratios(m), [None, 3, 2, None, -5, 138, 550, 103])
