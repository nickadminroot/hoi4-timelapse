import sqlite3
import unittest
from contextlib import closing

from replay.front_supply import _demand, _rows, _units

RULES = {
    "defines": {
        "NDefines.NMilitary.SUPPLY_GRACE": {"value": 48},
        "NDefines.NMilitary.MIN_SUPPLY_CONSUMPTION": {"value": 0.01},
    },
    "sub_units": {
        "light": {"supply_consumption": 1},
        "heavy": {"supply_consumption": 5},
        "gun": {"supply_consumption": 1},
        "trains": {"supply_consumption_factor": -0.5},
        "empty": {},
    },
}


class SupplyTests(unittest.TestCase):
    def test_template_weights_use_saved_rules_and_missing_inputs(self):
        self.assertEqual(_demand(RULES, ("heavy", "gun", "trains")), 300_000)
        self.assertEqual(_demand(RULES, ("empty",)), 1000)
        self.assertIsNone(_demand(RULES, ("unknown",)))
        self.assertIsNone(_demand(RULES, ()))
        _, status = _units(b"D\t1\t2\t0\t1000\nD\t3\t2\t-1\t1000\nD\t1\t3\t40\t0\n")
        self.assertEqual(status, {(1, 2): 0, (3, 2): None, (1, 3): None})

    def test_status_and_radius_follow_division_and_posting_not_local_front(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
                CREATE TABLE division_ids(unit,id_type,raw_id);
                INSERT INTO division_ids VALUES(11,1,7),(12,2,7),(13,3,7);
                CREATE TABLE battalions(revision,kind,type);
                INSERT INTO battalions VALUES(1,'line','light'),(2,'line','heavy'),(2,'support','trains');
                CREATE TABLE division_templates(frame,template,revision);
                CREATE TABLE units(frame,kind,unit,tag,side,province,front,distance_px,template);
            """)
            for i in [1, 2, 3, 4]:
                db.execute(
                    "INSERT INTO division_templates VALUES(?,21,1),(?,22,2)", (i, i)
                )
                for uid, px, template in [
                    (11, 500, 21),
                    (12, 500, 22),
                    (13, 500.01, 21),
                ]:
                    db.execute(
                        "INSERT INTO units VALUES(?,'D',?,'AAA','X',3,?,?,?)",
                        (i, uid, 100 + i, px, template),
                    )
            postings = [
                [0, 4, "AAA", "X", 8, 77, km, n] for km, n in [(1000, 2), (1001, 1)]
            ]
            # Typed IDs, regimental support, known zero, overflow capped at 100%.
            # A division with 24/96 hours has 50% status on this mod's 48-hour base.
            raw = b"T\t21\nT\t22\tgun\nD\t1\t7\t2400000\t9600000\nD\t2\t7\t0\t9600000\nD\t3\t7\t9900000\t9600000\n"
            frames = [
                raw,
                raw,
                raw.replace(b"2400000", b"4800000"),
                raw.replace(b"2400000", b"-1"),
            ]
            result = _rows(
                db, RULES, frames, postings, 2, {3: 8}, lambda n: {100 + n: 77}
            )
            self.assertEqual(
                result[0], [400000, 5000000000] * 2 + [400000, 10000000000, -1, 0]
            )
            self.assertEqual(result[1], [100000, 10000000000])
