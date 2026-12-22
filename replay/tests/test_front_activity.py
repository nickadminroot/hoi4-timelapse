"""Synthetic battles and templates. No game data required."""

import sqlite3
import unittest
from pathlib import Path

from replay.division_stats import DivisionStats
from replay.front_activity import FrontActivity


class FrontTest(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.executemany(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,1,'game')",
            [(i, i * 24) for i in range(1, 12)],
        )
        self.sides = {"A": "west", "B": "east"}

    def report(self, frame, battle, hour, gear=2, people=55):
        self.db.execute(
            "INSERT INTO battles(frame,battle,hours,province) VALUES(?,?,?,5)",
            (frame, battle, hour),
        )
        for attack, tag in enumerate(("A", "B")):
            row = frame, battle, attack
            self.db.execute("INSERT INTO battle_countries VALUES(?,?,?,?)", (*row, tag))
            self.db.execute(
                "INSERT INTO battle_sides VALUES(?,?,?,3,?,0)",
                (*row, people if attack else 15),
            )
        self.db.execute(
            "INSERT INTO battle_equipment VALUES(?,?,0,0,8,?)", (frame, battle, gear)
        )

    def active(self, frame):
        for attack, tag in enumerate(("A", "B")):
            self.db.execute(
                "INSERT INTO land_combat VALUES(?,1,5,?,?,?,?,?,?,?,?)",
                (frame, frame * 24, attack, tag, 10, 20 * frame, 5 * frame, 3, attack),
            )

    def at(self, i, *, flip=False, ambiguous=False, run=1):
        if i == 1:
            self.activity = FrontActivity(self.db, {"zone": {"5": 9, "6": 9}})
        a, b = self.sides.values()
        f = {"track": 7, "a": a, "b": b, "edges": [(4, 5, 6)], "totals": {a: {}, b: {}}}
        if flip:
            f.update(a=b, b=a)
        fronts = [f]
        if ambiguous:
            fronts.append(dict(f, track=8, totals={a: {}, b: {}}))
        meta = {"run": run, "game_id": "game", "frame": i, "hours": i * 24}
        self.activity.add(meta, fronts, self.sides.copy())
        return f["totals"][a], f["totals"][b]

    def test_journal_survives_renumbering_theatre_removal_and_faction_change(self):
        self.report(1, 10, 20)  # Before the branch.
        self.report(2, 11, 37)
        self.report(2, 12, 37)  # Same battle, another group.
        self.report(2, 13, 37, gear=3)  # Distinct simultaneous losses.
        self.report(3, 21, 37)
        self.report(3, 22, 37, gear=3)
        self.assertIsNone(self.at(1)[0]["loss_per_battle"])
        for i in range(2, 5):
            if i == 4:
                self.sides["A"] = "new"
            a, b = self.at(i, flip=i == 4)
            self.assertEqual((a["reported_losses"], b["front_losses"]), (30, 110))
            self.assertEqual(b["loss_per_battle"], 55)
            self.assertEqual(b["front_battles"], 2)
        self.assertEqual(self.at(5, run=2)[1]["front_losses"], 0)

    def test_active_at_exact_end_hour_is_settled_by_later_report_once(self):
        self.active(1)
        self.active(2)
        self.report(4, 99, 48)
        self.at(1)
        self.assertEqual(self.at(2)[0]["front_losses"], 0)
        for i in range(3, 6):
            a, b = self.at(i)
            self.assertEqual(a["front_losses"], 15)
            self.assertEqual(b["front_losses"], 55)
            self.assertEqual(a["estimated_losses"], 0)
            self.assertEqual(b["front_battles"], 1)

    def test_unreported_battle_hp_estimate_damage_direction_and_expiration(self):
        self.active(1)
        self.active(2)
        self.db.executescript("""
            INSERT INTO division_ids VALUES(100,7,10);
            INSERT INTO land_participants VALUES(2,1,1,7,10);
            INSERT INTO units(frame,kind,unit,people,strength) VALUES(2,'D',100,500,50);
        """)
        self.at(1)
        a, b = self.at(2)
        self.assertEqual((a["org_damage"], a["str_damage"]), (40, 10))
        self.assertEqual((a["air_str_damage"], b["air_str_damage"]), (1, 0))
        self.assertEqual(b["estimated_losses"], 0)
        a, b = self.at(3)
        self.assertEqual((a["estimated_losses"], b["estimated_losses"]), (10, 110))
        self.assertEqual(self.at(8)[0]["org_damage"], 20)
        a, b = self.at(9)
        self.assertEqual(a["org_damage"], 0)
        self.assertEqual(b["front_losses"], 110)

    def test_latest_ten_and_ambiguous_sections(self):
        for j in range(1, 13):
            self.report(2, j, 24 + j, people=j)
        self.at(1, ambiguous=True)
        self.assertEqual(self.at(2, ambiguous=True)[1]["front_battles"], 0)
        self.at(1)
        b = self.at(2)[1]
        self.assertEqual(b["front_losses"], 78)
        self.assertEqual(b["loss_per_battle"], 7.5)

    def test_regional_power_only_active_and_losses_once_with_gaps(self):
        self.db.executescript("""
            INSERT INTO air_missions(frame,tag,unit,region,active,executing,superiority)
                VALUES (2,'A',1,9,1,'cas',12), (2,'A',2,9,1,'fighter',21),
                       (2,'A',3,9,0,'fighter',30),(2,'A',4,8,1,'fighter',10);
            INSERT INTO air_losses(frame,tag,region,side,aircraft,total)
                VALUES (2,'A',9,'own','x',3),(2,'A',9,'enemy','y',4);
            INSERT INTO air_gaps VALUES(2,'B',9,'unknown');
        """)
        self.at(1)
        a, b = self.at(2)
        self.assertEqual((a["air_power"], a["planes_lost"]), (33, 3))
        self.assertIsNone(b["planes_lost"])
        self.sides["A"] = "new"
        self.assertEqual(self.at(8)[0]["planes_lost"], 3)
        a, b = self.at(9)
        self.assertEqual((a["planes_lost"], b["planes_lost"]), (0, 0))

    def test_equipment_mix_shortage_modules_and_nominal_fuel(self):
        self.db.executescript("""
            INSERT INTO designs(revision,type) VALUES(1,'light'),(2,'heavy');
            INSERT INTO modules VALUES(1,'gun','upgrade');
            INSERT INTO battalions VALUES(7,'line','armor'),(7,'support','logistics');
            INSERT INTO division_templates VALUES(1,42,7);
        """)
        profile = {
            "defines": {"NDefines.NMilitary.ARMY_COMBAT_FUEL_MULT": {"value": 2}},
            "sub_units": {
                "armor": {"need": {"tank": 10}, "soft_attack": 0.5, "combat_width": 2},
                "logistics": {"fuel_consumption_factor": -0.5},
            },
            "equipment": {
                "light": {
                    "archetype": "tank",
                    "stats": {"soft_attack": 2, "hardness": 0.5},
                },
                "heavy": {
                    "archetype": "tank",
                    "stats": {"hard_attack": 16, "fuel_consumption": 1},
                },
            },
            "equipment_modules": {
                "upgrade": {
                    "add_stats": {"soft_attack": 2},
                    "multiply_stats": {"soft_attack": 1},
                }
            },
        }
        stats = DivisionStats(self.db, profile)
        stats.begin(self.db, 1)
        stats.add(3, 1, 250000)
        stats.add(3, 2, 500000)

        def row():
            return {
                k: v / 100000
                for k, v in zip(
                    stats.keys, stats.values(3, 42, 15, 60, 19), strict=True
                )
            }

        a = row()
        self.assertEqual(
            (a["organisation"], a["strength"], a["unit_fuel"]), (15, 60, 19)
        )
        self.assertEqual(
            (a["soft_attack"], a["hard_attack"], a["fuel_demand"]), (3, 8, 12)
        )
        self.assertEqual(
            (a["mobile_battalions"], a["line_battalions"], a["hardness_sum"]),
            (1, 1, 0.125),
        )
        stats.add(3, 1, 1250000)
        self.assertEqual(row()["soft_attack"], 9)
        self.assertEqual(
            DivisionStats(self.db, None).values(3, 42, 0, 31, 12), [0, 3100000, 1200000]
        )
