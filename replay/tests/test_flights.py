"""Exercise the air API on the parser schema without campaign or game files."""

import json
import sqlite3
import unittest
from pathlib import Path

from replay.flights import flights

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"
_FIXTURE = """
INSERT INTO frames(frame,run) VALUES (1,1),(2,1),(3,1),(4,1),(5,2),(6,2);
-- BBB joined only at the current frame. The caller selects AAA and BBB.
INSERT INTO countries(frame,tag,side) VALUES
 (3,'AAA','F:1'),(3,'BBB','BBB'),(4,'AAA','F:1'),(4,'BBB','F:1');
INSERT INTO air_losses VALUES
 (2,'AAA',7,'own','fighter',50,50,0,0,0,0,0),
 (3,'AAA',7,'own','fighter',6,2,1,3,0,0,0),
 (3,'BBB',7,'own','fighter',2,1,0,0,1,0,0),
 (3,'AAA',7,'enemy','bomber',10,6,4,0,0,0,0),
 (4,'AAA',8,'own','cas',3,0,0,0,0,1,2),
 (4,'BBB',8,'enemy','bomber',2,2,0,0,0,0,0),
 (4,'CCC',8,'own','bomber',40,40,0,0,0,0,0),
 (6,'AAA',7,'own','scout',5,0,0,5,0,0,0);
INSERT INTO air_damage VALUES
 (2,'AAA',7,'enemy',40,40,40,40,40,40),
 (3,'BBB',7,'enemy',1,0.1,3,4,5,6),
 (4,'AAA',7,'enemy',0,0.2,0,0,0.00001,0),
 (4,'AAA',9,'enemy',0,0.00001,0,0,0,0),
 (4,'BBB',7,'own',7,8,9,10,11,12),
 (4,'CCC',9,'enemy',100,0,0,0,0,0);
INSERT INTO air_gaps VALUES
 (2,'AAA',7,'no_baseline'),(3,'AAA',6,'unsupported_queue'),
 (3,'CCC',5,'history_expired'),(4,'',0,'no_history'),(6,'BBB',1,'history_removed');
INSERT INTO air_missions VALUES
 (3,'AAA',1,6,1,1,'air_superiority',100,1,100,10,1),
 (4,'AAA',1,7,3,1,'air_superiority',8,0.8,7.12345,40,30),
 (4,'BBB',2,7,1,1,'air_superiority',5,1,5,5,3),
 (4,'BBB',3,7,2,1,'interception',6,0.5,NULL,0,NULL),
 (4,'AAA',4,NULL,0,1,'air_superiority',3,1,3,5,1),
 (4,'AAA',5,7,3,0,'cas',99,1,99,0,0),
 (4,'AAA',6,7,3,1,'',99,1,99,0,0),
 (4,'CCC',7,7,3,1,'cas',99,1,99,0,0);
INSERT INTO units(frame,kind,unit,tag,name,role,base,capacity)
 SELECT frame,'W',unit,tag,'Wing '||unit,'fighter',unit,20 FROM air_missions;
INSERT INTO units(frame,kind,unit,tag,name) VALUES (4,'D',1,'AAA','Division');
INSERT INTO bases(frame,base,state,carrier) VALUES (4,1,12,NULL),(4,4,NULL,123);
INSERT INTO stock VALUES
 (4,'W',1,1,10,400000),(4,'W',1,2,11,600000),(4,'W',2,1,10,500000),
 (4,'W',3,1,10,1200000),(4,'W',4,1,10,300000),(4,'D',1,1,10,100000000);
"""


class FlightsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(_SCHEMA.read_text() + _FIXTURE)
        self.db.execute("PRAGMA query_only=ON")

    def test_current_membership_and_open_start(self):
        data = flights(self.db, 4, ["AAA", "BBB", "AAA"], 2)
        self.assertEqual(json.loads(json.dumps(data, allow_nan=False)), data)
        self.assertTrue(data["available"])
        self.assertEqual((data["start"], data["frame"]), (2, 4))
        self.assertEqual(
            data["own"],
            {
                "total": 11,
                "air_combat": 3,
                "aa": 1,
                "accident": 3,
                "bombed": 1,
                "armored_train": 1,
                "kamikaze": 2,
            },
        )
        self.assertEqual(data["enemy"]["total"], 12)
        self.assertEqual(data["enemy"]["air_combat"], 8)
        self.assertEqual(data["enemy"]["aa"], 4)
        classes = {c["aircraft"]: c for c in data["classes"]}
        self.assertEqual(classes["fighter"]["own"]["total"], 8)
        self.assertEqual(classes["cas"]["own"]["armored_train"], 1)
        self.assertEqual(classes["bomber"]["own"]["total"], 0)
        self.assertEqual(classes["bomber"]["enemy"], data["enemy"])
        regions = {r["region"]: r for r in data["regions"]}
        self.assertEqual(regions[7]["own"], classes["fighter"]["own"])
        self.assertEqual(regions[8]["enemy"]["air_combat"], 2)
        self.assertEqual(
            data["dealt"],
            {
                "buildings": 1,
                "divisions": 0.30001,
                "ships": 3,
                "trains": 4,
                "trucks": 5.00001,
                "railway_guns": 6,
            },
        )
        self.assertEqual(
            data["taken"],
            {
                "buildings": 7,
                "divisions": 8,
                "ships": 9,
                "trains": 10,
                "trucks": 11,
                "railway_guns": 12,
            },
        )
        self.assertEqual(regions[7]["dealt"]["divisions"], 0.3)
        self.assertEqual(regions[9]["dealt"]["divisions"], 0.00001)
        self.assertEqual(regions[9]["own"]["total"], 0)

    def test_new_strike_history_and_previous_regional_schema(self):
        self.db.execute("PRAGMA query_only=OFF")
        self.db.execute("INSERT INTO air_strikes VALUES(4,'AAA',7,30000)")
        self.db.execute("PRAGMA query_only=ON")
        data = flights(self.db, 4, ["AAA"], 3)
        self.assertEqual(data["dealt"]["divisions"], 0.30001)
        self.db.executescript(
            "PRAGMA query_only=OFF; DROP VIEW air_impact; DROP TABLE air_strikes; PRAGMA query_only=ON;"
        )
        original = flights(self.db, 4, ["AAA"], 3)
        self.assertEqual(original["dealt"]["divisions"], 0.20001)
        self.assertEqual(original["own"], data["own"])

    def test_country_world_and_gaps(self):
        self.db.row_factory = sqlite3.Row
        data = flights(self.db, 4, ["AAA"], 2)
        self.assertEqual(data["own"]["total"], 9)
        self.assertEqual(data["enemy"]["total"], 10)
        self.assertEqual(data["active"]["wings"], 2)
        self.assertEqual(
            data["gaps"],
            [
                {"frame": 3, "tag": "AAA", "region": 6, "reason": "unsupported_queue"},
                {"frame": 4, "tag": "", "region": 0, "reason": "no_history"},
            ],
        )
        world = flights(self.db, 4, [], 2)
        self.assertEqual(world["own"]["total"], 51)
        self.assertEqual(world["dealt"]["buildings"], 101)
        self.assertEqual(world["active"]["wings"], 5)
        self.assertEqual(len(world["gaps"]), 3)

    def test_zero_interval_keeps_executing_wings_only(self):
        data = flights(self.db, 4, ["AAA", "BBB"], 4)
        for key in ("classes", "regions", "gaps"):
            self.assertEqual(data[key], [])
        for key in ("own", "enemy", "dealt", "taken"):
            self.assertFalse(any(data[key].values()))
        self.assertEqual(
            data["active"],
            {
                "wings": 4,
                "planes": 30,
                "effective_planes": 22,
                "superiority": 15.12345,
                "superiority_wings": 3,
            },
        )
        groups = {(m["region"], m["executing"]): m for m in data["missions"]}
        self.assertEqual(len(groups), 3)
        self.assertEqual(groups[None, "air_superiority"]["wings"], 1)
        self.assertIsNone(groups[7, "interception"]["superiority"])
        pair = groups[7, "air_superiority"]
        self.assertEqual(
            (pair["wings"], pair["planes"], pair["effective_planes"]), (2, 15, 13)
        )
        wings = {w["unit"]: w for w in data["wings"]}
        self.assertEqual(set(wings), {1, 2, 3, 4})
        self.assertEqual(wings[1]["base_state"], 12)
        self.assertEqual(wings[1]["effectiveness"], 0.8)
        self.assertEqual(wings[1]["mission"], 3)
        self.assertEqual(wings[1]["name"], "Wing 1")
        self.assertEqual(wings[4]["carrier"], 123)

    def test_rollback_and_invalid_range(self):
        data = flights(self.db, 6, ["AAA"], 1)
        self.assertEqual(data["start"], 5)
        self.assertEqual(data["own"]["total"], 5)
        self.assertEqual(data["gaps"], [])
        self.assertEqual(data["wings"], [])
        self.assertEqual(data["active"]["wings"], 0)
        with self.assertRaises(ValueError):
            flights(self.db, 3, ["AAA"], 4)
        with self.assertRaises(ValueError):
            flights(self.db, 8, ["AAA"], 4)

    def test_missing_tables_are_unavailable(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("PRAGMA user_version=3")
        self.assertEqual(flights(db, 1, ["AAA"], 1), {"available": False})
