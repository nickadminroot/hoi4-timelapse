"""Synthetic campaign using the real schema. No game files required."""

import json
import sqlite3
import unittest
from pathlib import Path

from replay.forces import forces, is_artillery

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"

# Division, wing and carrier intentionally have the same ID. The ship belongs
# to task force (61, 9) at sea and has a stale copy of the port position.
_FIXTURE = """
INSERT INTO countries(frame,tag,side) VALUES
 (1,'GER','F:1'), (1,'ITA','F:1'), (1,'SPR','SPR'), (2,'GER','GER');
INSERT INTO units(frame,kind,unit,tag,logical,combat_tag,side,front,province,
                  name,people,required,template,role,base,capacity,fuel,organisation,strength) VALUES
 (1,'D',1,'GER','SPR','SPR','SPR',2,10,'Volunteer',90,100,22,'',NULL,0,7.5,20.1,205),
 (1,'D',2,'SPR','SPR','SPR','SPR',2,20,'Other',60,65,22,'',NULL,0,0,8,123),
 (1,'W',1,'ITA','ITA','ITA','F:1',2,10,'A',20,0,NULL,'cv_fighter',4,10,0,0,0),
 (2,'D',1,'GER','GER','GER','GER',NULL,NULL,'Reserve',50,60,22,'',NULL,0,0,2,5);
INSERT INTO personnel VALUES (1,1,'GER',80,90), (1,1,'AUS',10,10);
INSERT INTO templates VALUES (200,22,'Panzer','GER','ARM'), (201,22,'Renamed','GER','ARM');
INSERT INTO division_templates VALUES (1,22,200),(2,22,201);
INSERT INTO battalions VALUES (200,'line','armor'),(200,'line','armor'),(200,'support','artillery');
INSERT INTO designs VALUES
 (100,11,18,'light_tank_chassis_1','Foreign tank','FRA','tank'),
 (101,12,NULL,'artillery_equipment_1','Gun','GER','artillery'),
 (102,13,NULL,'motorized_rocket_equipment_1','Rocket','GER','motorized_rocket_equipment_1'),
 (103,14,NULL,'anti_air_equipment_1','AA','GER','anti_air_equipment_1'),
 (104,15,NULL,'anti_tank_equipment_1','AT','GER','anti_tank'),
 (105,16,NULL,'cv_small_airframe_1','Fighter','ITA','aircraft'),
 (106,17,NULL,'ship_hull_carrier_1','Sea class','ITA','ship_hull_carrier_1'),
 (107,18,NULL,'light_tank_chassis_1','Unused','FRA','tank'),
 (108,11,18,'light_tank_chassis_1','Revised','FRA','tank');
INSERT INTO models SELECT 1, model, revision FROM designs WHERE revision < 108;
INSERT INTO models VALUES (2,11,108);
INSERT INTO modules VALUES (100,'gun','cannon'),(100,'engine','diesel'),(106,'deck','hangar');
INSERT INTO stock VALUES
 (1,'D',1,1,11,1125001), (1,'D',1,2,12,12345), (1,'D',1,3,13,87655),
 (1,'D',1,4,14,100000), (1,'D',1,5,15,200000), (1,'D',2,1,11,74999),
 (1,'W',1,1,16,700000), (1,'W',1,2,18,0), (2,'D',1,1,11,500000);
INSERT INTO bases VALUES (1,4,NULL,1,10,60);
INSERT INTO provinces(province,x,y) VALUES (10,12.5,34.5), (20,9,11);
INSERT INTO task_forces(frame,force_type,task_force,tag,province,home_base,name,fuel) VALUES
 (1,51,9,'ITA',20,20,'Reserve',100), (1,61,9,'ITA',10,20,'Active',4.5);
INSERT INTO ships(frame,ship,tag,model,definition,force_type,task_force,province,name,manpower,max_manpower) VALUES
 (1,1,'ITA',17,'carrier',61,9,20,'Named ship',120,150);

-- A frame larger than the historical SQLite limit of 999 parameters.
INSERT INTO countries(frame,tag,side) VALUES (3,'GER','GER');
INSERT INTO models VALUES (3,11,108);
INSERT INTO units(frame,kind,unit,tag,side,people,required)
 WITH RECURSIVE n(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM n WHERE id<1100)
 SELECT 3,'D',id,'GER','GER',1,2 FROM n;
INSERT INTO stock SELECT 3,'D',unit,1,11,10000 FROM units WHERE frame=3;
PRAGMA query_only=ON;
"""


class ForcesTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(_SCHEMA.read_text(encoding="utf-8") + _FIXTURE)
        self.db.row_factory = sqlite3.Row

    def test_world(self):
        result = forces(self.db, 1)
        self.assertIs(self.db.row_factory, sqlite3.Row)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)
        self.assertEqual(
            result["totals"],
            {
                "divisions": 2,
                "people": 150,
                "required": 165,
                "wings": 1,
                "ships": 1,
                "tanks": 12,
                "artillery": 1,
                "planes": 7,
                "air_crew": 20,
                "sailors": 120,
            },
        )
        self.assertEqual(set(result["models"]), {str(i) for i in range(11, 18)})
        self.assertEqual([d["id"] for d in result["divisions"]], [1, 2])

    def test_volunteers_and_intersection(self):
        alliance = forces(self.db, 1, side="F:1")
        self.assertEqual(alliance["totals"]["people"], 90)
        self.assertEqual(alliance["totals"]["sailors"], 120)
        self.assertEqual(alliance["divisions"][0]["side"], "F:1")
        self.assertEqual(alliance["divisions"][0]["combat_side"], "SPR")
        self.assertEqual(forces(self.db, 1, side="SPR")["totals"]["people"], 60)
        for filters in ({"province": 10}, {"front": 2}, {"province": 10, "front": 2}):
            with self.subTest(**filters):
                (d,) = forces(self.db, 1, tag="GER", side="SPR", **filters)["divisions"]
                self.assertEqual((d["tag"], d["combat_tag"]), ("GER", "SPR"))
                self.assertEqual((d["origin_side"], d["side"]), ("F:1", "SPR"))
                self.assertFalse(forces(self.db, 1, side="F:1", **filters)["divisions"])
        front = forces(self.db, 1, front=2)
        self.assertEqual(front["totals"]["people"], 150)
        self.assertEqual(front["totals"]["planes"], 7)
        self.assertFalse(front["ships"])
        self.assertNotIn("17", front["models"])

    def test_templates_and_foreign_stock(self):
        result = forces(self.db, 1, tag="GER")
        (d,) = result["divisions"]
        self.assertEqual((d["type"], d["template"], d["fuel"]), ("Panzer", 22, 7.5))
        self.assertEqual((d["organisation"], d["strength"]), (20.1, 205))
        self.assertEqual(d["personnel"], [["AUS", 10, 10], ["GER", 80, 90]])
        self.assertEqual(
            result["templates"]["22"]["battalions"],
            [
                ["line", "armor"],
                ["line", "armor"],
                ["support", "artillery"],
            ],
        )
        self.assertEqual(
            d["stock"], [[11, 11.25001], [12, 0.12345], [13, 0.87655], [14, 1], [15, 2]]
        )
        self.assertEqual((d["artillery"], d["tanks"]), (1, 11.25001))
        self.assertEqual(
            result["models"]["11"],
            {
                "revision": 100,
                "parent": 18,
                "name": "Foreign tank",
                "creator": "FRA",
                "type": "light_tank_chassis_1",
                "category": "tank",
                "modules": [["gun", "cannon"], ["engine", "diesel"]],
            },
        )
        self.assertNotIn("18", result["models"])

    def test_carrier_and_wing(self):
        result = forces(self.db, 1, province=10, tag="ITA")
        (ship,) = result["ships"]
        self.assertEqual((ship["province"], ship["x"], ship["y"]), (10, 12.5, 34.5))
        self.assertEqual(
            (ship["task_force_name"], ship["task_force_fuel"]), ("Active", 4.5)
        )
        self.assertEqual(
            (ship["name"], ship["model_name"]), ("Named ship", "Sea class")
        )
        self.assertEqual(ship["stock"], [[17, 1]])
        (wing,) = result["wings"]
        self.assertEqual(
            (wing["base"], wing["carrier"], wing["base_capacity"]), (4, ship["id"], 60)
        )
        self.assertEqual(
            (wing["type"], wing["capacity"], wing["planes"]), ("cv_fighter", 10, 7)
        )
        self.assertEqual(wing["stock"], [[16, 7]])
        self.assertFalse(forces(self.db, 1, province=20)["ships"])

    def test_frame_specific_revisions(self):
        result = forces(self.db, 2)
        (d,) = result["divisions"]
        self.assertIsNone(d["province"])
        self.assertEqual((d["type"], d["tanks"]), ("Renamed", 5))
        self.assertEqual(result["models"]["11"]["name"], "Revised")
        self.assertFalse(result["models"]["11"]["modules"])
        self.assertFalse(result["templates"]["22"]["battalions"])

    def test_large_frame(self):
        self.db.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)
        result = forces(self.db, 3)
        self.assertEqual(result["totals"]["divisions"], 1100)
        self.assertEqual(result["totals"]["tanks"], 110)
        self.assertEqual(result["divisions"][-1]["stock"], [[11, 0.1]])
        self.assertEqual(list(result["models"]), ["11"])

    def test_empty(self):
        for kw in (
            {"province": 0},
            {"front": 0},
            {"tag": "GER' OR 1=1 --"},
            {"side": "UNKNOWN"},
        ):
            result = forces(self.db, 1, **kw)
            self.assertFalse(any(result["totals"].values()))
            for field in ("wings", "divisions", "ships", "models", "templates"):
                self.assertFalse(result[field])

    def test_artillery(self):
        for category, key in [
            ("artillery", "rocket_artillery_equipment_1"),
            ("tank_artillery", "light_tank_artillery_chassis_1"),
            ("motorized_rocket_equipment_1", "motorized_rocket_equipment_1"),
        ]:
            self.assertTrue(is_artillery(category, key))
        for category, key in [
            ("tank_destroyer", "medium_tank_destroyer_chassis_1"),
            ("tank_aa", "light_tank_aa_chassis_1"),
            ("tank", "light_tank_chassis_1"),
            ("artillery", "anti_air_artillery"),
            ("artillery", "anti_tank_artillery"),
            ("rocket", "guided_missile_equipment_1"),
        ]:
            self.assertFalse(is_artillery(category, key))
