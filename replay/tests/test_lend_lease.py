"""Synthetic inter-camp aid with mirrored histories, contracts and a script ledger."""

import sqlite3
import unittest

from replay import lend_lease as aid
from replay.loss_cost import SCALE
from replay.movie_stats import YEAR


def row(frame, field, sender, other, n, model=0, contract=0):
    return frame, field, sender, other, contract, 0, model, n * SCALE


class LendLease(unittest.TestCase):
    def test_mirrors_baseline_corrections_and_closed_agreements(self):
        rows = [
            row(1, "given", "A", "B", 30),
            row(1, "delivered", "A", "B", 7, 12, 1),
            row(2, "given", "A", "B", 40),
            row(2, "received", "B", "A", 40),
            row(2, "delivered", "A", "B", 9, 12, 1),
            row(2, "given", "B", "A", 5),
            row(3, "given", "A", "B", 16),
            row(4, "received", "B", "A", 55),
            row(5, "given", "A", "B", 55),
        ]
        moves = list(aid.increases(rows, 1))
        self.assertEqual(
            moves,
            [
                (2, "A", "B", "diplomacy", 10, {12: 2 * SCALE}),
                (2, "B", "A", "diplomacy", 5, {}),
                (4, "A", "B", "diplomacy", 15, {}),
            ],
        )
        self.assertEqual(list(aid.increases(rows, 2)), moves[-1:])
        self.assertEqual(
            list(aid.diplomatic(None, {}, "B", 15, {})),
            [("unknown", "other", None, 15, set())],
        )

    def test_contract_fallback_and_mod_signature(self):
        rows = [
            row(1, "delivered", "X", "Y", 8, 7, 5),
            row(2, "delivered", "X", "Y", 9, 7, 5),
            row(2, "delivered", "X", "Y", 4, 7, 6),
            row(2, "fighters_sent", "ENG", "", 12),
            row(2, "infantry_sent", "ENG", "", 3),
        ]
        self.assertEqual(
            list(aid.increases(rows, 1)),
            [(2, "X", "Y", "diplomacy", 0, {7: 5 * SCALE})],
        )

    def setUp(self):
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
        CREATE TABLE frames(frame,hours,run);
        CREATE TABLE designs(revision,type,creator,category);
        CREATE TABLE models(frame,model,revision);
        CREATE TABLE production(frame,tag,kind,model,cost,conversion,repair);
        CREATE TABLE stockpiles(frame,tag,model,amount_raw);
        CREATE TABLE loss_changes(frame,tag,model,amount_raw);
        CREATE TABLE lend_lease(frame,field,tag,partner,agreement,since,model,value_raw);
        INSERT INTO designs VALUES (11,'medium_tank_chassis_1','X','tank'),(13,'infantry_equipment_2','X','infantry');
        INSERT INTO models VALUES (2,1,11),(2,2,13),(3,9,11),(3,4,13);
        INSERT INTO production VALUES (2,'X','M',1,15,0,0),(2,'X','M',2,2,0,0);
        INSERT INTO stockpiles VALUES (2,'SOV',2,300000);
        INSERT INTO loss_changes VALUES (3,'SOV',9,800000),(3,'SOV',4,200000),(3,'X',4,700000);
        """)
        db.executemany(
            "INSERT INTO frames VALUES (?,?,1)",
            [(i, 6941 * YEAR + 24 * (i - 2)) for i in (1, 2, 3)],
        )
        db.executemany(
            "INSERT INTO lend_lease VALUES (?,?,?,?,?,?,?,?)",
            [
                row(2, "given", "X", "SOV", 30),
                row(2, "received", "SOV", "X", 30),
                row(2, "delivered", "X", "SOV", 2, 1, 42),
                row(2, "given", "X", "ENG", 90),
                row(2, "lend_lease_side_progress", "ENG", "", 0),
                row(2, "infantry_sent", "ENG", "", 3),
                row(2, "fighters_sent", "ENG", "", 0),
                row(3, "given", "X", "ENG", 110),
                row(3, "given", "NEUTRAL", "ENG", 900),
            ],
        )
        self.plan = {
            "spans": {
                "X": [(1, 3, "a")],
                "ENG": [(1, 2, "a"), (3, 3, "c")],
                "SOV": [(1, 3, "b")],
            }
        }

    def report(self, first=1):
        data = {
            "sides": {
                s: {"production": {"general": {1940: 3400, 1941: 5000}}} for s in "abc"
            }
        }
        aid.prepare(self.db, data, first, 3, None, self.plan)
        return data["lendLease"]

    def test_simultaneous_sources_crossing_new_year_and_member_switch(self):
        ledger = self.report()
        self.assertTrue(ledger["significant"])
        self.assertEqual(
            [
                (r["year"], r["to"], r["source"], r["group"], r["units"], r["ic"])
                for r in ledger["flows"]
            ],
            [
                (1940, "b", "diplomacy", "tanks", 2, 30),
                (1940, "b", "origion", "general", 3, 6),
                (1941, "c", "diplomacy", "unknown", None, 20),
            ],
        )
        # Unrelated losses, donor's losses and excess above delivered inventory do not enter this subset.
        self.assertEqual(
            [
                (r["year"], r["to"], r["group"], r["units"], r["ic"])
                for r in ledger["losses"]
            ],
            [(1941, "b", "tanks", 2, 30), (1941, "b", "general", 2, 4)],
        )
        cut = self.report(first=2)
        self.assertFalse(cut["significant"])
        self.assertEqual(cut["losses"], ledger["losses"])
        self.assertEqual(cut["flows"], ledger["flows"][2:])

    def test_air_deficit_capped_by_owned_recorded_losses(self):
        self.db.executescript("""
        DELETE FROM lend_lease;
        UPDATE designs SET type='fighter_equipment_1',category='aircraft' WHERE revision=11;
        CREATE TABLE units(frame,tag,kind,unit);
        CREATE TABLE stock(frame,kind,unit,model,amount_raw);
        CREATE TABLE air_losses(frame,tag,side,aircraft,total);
        INSERT INTO units VALUES(2,'SOV','W',1);
        INSERT INTO stock VALUES(2,'W',1,1,400000);
        INSERT INTO air_losses VALUES(2,'SOV','own','fighter',20),(3,'SOV','own','fighter',2),
          (3,'SOV','enemy','fighter',4),(3,'X','own','fighter',7);
        """)
        self.db.execute(
            "INSERT INTO lend_lease VALUES (?,?,?,?,?,?,?,?)",
            row(2, "delivered", "X", "SOV", 4, 1, 2),
        )
        self.assertEqual(
            [
                (r["year"], r["type"], r["units"], r["ic"])
                for r in self.report()["losses"]
            ],
            [(1941, "fighter", 2, 30)],
        )
