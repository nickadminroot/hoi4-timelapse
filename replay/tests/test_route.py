"""Routes on a read-only synthetic campaign. No game installation needed."""

import json
import sqlite3
import unittest
from pathlib import Path

from replay.forces import forces
from replay.route import route

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"

# The same ID exists in all namespaces. Frames 2 and 3 are far apart in
# game time but adjacent in the archive. Frame 9 rewinds the game.
_FIXTURE = """
INSERT INTO frames(frame,run,hours) VALUES
 (1,1,24),(2,1,48),(3,1,900),(4,1,900),(5,1,924),(6,1,948),(7,1,972),(8,1,996),(9,2,24);
INSERT INTO countries(frame,tag,side) SELECT frame,'ITA','F:1' FROM frames;
INSERT INTO countries(frame,tag,side) SELECT frame,'ENG','F:2' FROM frames;
INSERT INTO units(frame,kind,unit,tag,combat_tag,province,front,x,y,name,name_type,name_order,
                  people,required,strength,organisation,experience,fuel,template) VALUES
 (1,'D',7,'ENG','ENG',10,1,1,2,'',0,3,100,200,1,2,3,4,10),
 (2,'D',7,'ITA','ITA',10,1,1,2,'',0,3,100,200,1,2,3,4,10),
 (3,'D',7,'ITA','SPR',20,9,3,4,'',0,3,90,200,5,6,7,8,10),
 (4,'D',7,'ITA','SPR',NULL,NULL,NULL,NULL,'',0,4,80,200,2,3,4,5,11),
 (6,'D',7,'ITA','ITA',10,1,1,2,'',0,4,90,200,1,2,3,4,11),
 (7,'D',7,'ITA','ITA',10,1,1,2,'',0,8,90,200,1,2,3,4,11),
 (8,'D',7,'ITA','ITA',10,1,1,2,'',0,8,90,200,1,2,3,4,11),
 (9,'D',7,'ITA','ITA',10,1,1,2,'',0,8,90,200,1,2,3,4,11);
INSERT INTO templates VALUES (1,10,'Light','ITA','G1'),(2,10,'Heavy','ITA','G1'),(3,11,'New','ITA','G2');
INSERT INTO division_templates VALUES (2,10,1),(3,10,2),(4,11,3);
INSERT INTO units(frame,kind,unit,tag,name,province,x,y,role,pool,base,people,required,capacity) VALUES
 (2,'W',7,'ITA','A',10,1,2,'fighter',90,3,40,0,10),
 (3,'W',7,'ITA','A',20,3,4,'fighter',91,4,48,0,12),
 (4,'W',7,'ITA','A',20,3,4,'bomber',92,4,48,0,12),
 (5,'W',7,'ITA','B',20,3,4,'bomber',92,4,48,0,12);
INSERT INTO bases VALUES (2,3,NULL,7,10,20),(3,4,15,NULL,NULL,50);
INSERT INTO air_missions(frame,tag,unit,region,active,effective_planes,accidents) VALUES
 (2,'ITA',7,17,1,6,1),(2,'ENG',7,99,0,0,0);
INSERT INTO designs VALUES
 (1,1,NULL,'light_tank_chassis_1','A','ITA','tank'),
 (2,1,NULL,'artillery_equipment_1','B','ITA','artillery'),
 (3,2,NULL,'motorized_rocket_equipment_1','C','ITA','rocket'),
 (4,3,NULL,'anti_air_equipment_1','D','ITA','anti_air'),
 (5,4,NULL,'ship_hull_carrier_1','Hull','ITA','carrier'),
 (6,5,NULL,'ship_hull_carrier_2','Refit','ITA','carrier');
INSERT INTO models VALUES (2,1,1),(2,2,3),(2,3,4),(3,1,2),(2,4,5),(3,5,6);
INSERT INTO stock VALUES
 (2,'D',7,1,1,100001),(2,'D',7,2,1,99999),(2,'D',7,3,2,12345),(2,'D',7,4,3,100000),
 (3,'D',7,1,1,501001),(3,'D',7,2,2,100000),(2,'D',8,1,1,1000000),
 (2,'W',7,1,100,700000),(2,'W',7,2,101,120000);
INSERT INTO provinces(province,x,y) VALUES (10,1,2),(20,3,4);
INSERT INTO task_forces(frame,force_type,task_force,province,home_base,name) VALUES
 (2,51,8,20,20,'Reserve'),(2,61,8,10,20,'Active'),(3,51,9,0,10,'Port');
INSERT INTO ships(frame,ship,tag,name,model,definition,force_type,task_force,province,manpower,max_manpower) VALUES
 (2,7,'ITA','Roma',4,'carrier',61,8,20,100,150),
 (3,7,'ITA','Roma',5,'carrier',51,9,20,110,150),
 (4,7,'ITA','Roma',0,'carrier',51,10,0,110,150),
 (5,7,'ITA','Roma',0,'destroyer',51,10,0,110,150);
"""


class RouteTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(_SCHEMA.read_text(encoding="utf-8") + _FIXTURE)
        self.db.row_factory = sqlite3.Row

    def track(self, frame, kind):
        self.db.execute("PRAGMA query_only=ON")
        result = route(self.db, frame, kind, 7)
        self.assertIs(self.db.row_factory, sqlite3.Row)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)
        self.assertEqual((result["kind"], result["unit"]), (kind, 7))
        self.assertLessEqual(result["first"], frame)
        self.assertGreaterEqual(result["last"], frame)
        self.assertEqual(
            [p["frame"] for p in result["points"]],
            list(range(result["first"], result["last"] + 1)),
        )
        return result

    def test_ownership_gap_generated_number_and_rewind(self):
        for anchor, first, last in [
            (1, 1, 1),
            (2, 2, 4),
            (3, 2, 4),
            (4, 2, 4),
            (6, 6, 6),
            (7, 7, 8),
            (8, 7, 8),
            (9, 9, 9),
        ]:
            with self.subTest(anchor=anchor):
                result = self.track(anchor, "D")
                self.assertEqual((result["first"], result["last"]), (first, last))
                if anchor == 9:
                    self.assertIsNone(result["warning"])
                else:
                    self.assertTrue(result["warning"])
        self.assertIn("страны", self.track(2, "D")["warning"])
        self.assertIn("перерыва", self.track(4, "D")["warning"])

    def test_division_revision_and_raw_counts(self):
        a, b, c = self.track(3, "D")["points"]
        self.assertEqual((a["type"], b["type"], c["type"]), ("Light", "Heavy", "New"))
        self.assertEqual(
            (b["template"], b["template_revision"], b["name_group"]), (10, 2, "G1")
        )
        self.assertEqual((b["combat_tag"], b["front"], b["tag"]), ("SPR", 9, "ITA"))
        self.assertEqual((a["tanks"], a["artillery"]), (2, 0.12345))
        self.assertEqual((b["tanks"], b["artillery"]), (0, 5.01001))
        self.assertEqual((c["tanks"], c["artillery"], c["province"]), (0, 0, None))

    def test_air_bases_roles_and_names(self):
        a, b = self.track(3, "W")["points"]
        self.assertEqual((a["carrier"], a["planes"], a["capacity"]), (7, 8.2, 10))
        self.assertEqual(
            (a["region"], a["effective_planes"], a["accidents"]), (17, 6, 1)
        )
        self.assertEqual((b["base_state"], b["planes"], b["active"]), (15, 0, None))
        self.assertEqual(len(self.track(4, "W")["points"]), 1)
        self.assertIn("названия", self.track(5, "W")["warning"])

    def test_v2_wing_without_mission_table(self):
        self.db.executescript("PRAGMA user_version=2; DROP TABLE air_missions;")
        a, b = self.track(2, "W")["points"]
        self.assertNotIn("active", a)
        self.assertEqual((a["planes"], b["planes"]), (8.2, 0))

    def test_ship_refit_position_and_class(self):
        a, b, c = self.track(2, "S")["points"]
        self.assertEqual(
            (a["model_name"], b["model_name"], c["model"]), ("Hull", "Refit", None)
        )
        self.assertEqual(
            (a["task_force_name"], a["province"], a["x"]), ("Active", 10, 1)
        )
        self.assertEqual((b["task_force_name"], b["province"], b["y"]), ("Port", 20, 4))
        self.assertEqual((c["province"], c["x"], c["y"]), (None, None, None))
        self.assertEqual(self.track(5, "S")["first"], 5)

    def test_matches_forces_at_each_save(self):
        for kind, group in zip("DWS", ("divisions", "wings", "ships")):
            for point in self.track(2, kind)["points"]:
                with self.subTest(kind=kind, frame=point["frame"]):
                    (participant,) = forces(self.db, point["frame"])[group]
                    self.assertEqual(participant["id"], 7)
                    for field in point.keys() & participant.keys():
                        self.assertEqual(point[field], participant[field], field)

    def test_invalid_or_missing_selection(self):
        for args in [
            (5, "D", 7),
            (1, "W", 7),
            (99, "S", 7),
            (2, "S", 8),
            (2, "<script>", 7),
            (2, None, 7),
            (True, "D", 7),
            (2.0, "D", 7),
            (2, "W", "7"),
            (2, "S", 0),
            (2, "D", 2**63),
            (2**80, "W", 7),
        ]:
            with (
                self.subTest(args=args),
                self.assertRaisesRegex(ValueError, r"^[А-Яа-яЁё DWS,]+$"),
            ):
                route(self.db, *args)
