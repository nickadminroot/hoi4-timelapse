"""Synthetic HOI4bin journals, common reports and open supply days."""

import os
import sqlite3
import struct
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import ground_journals, movie_losses
from replay.core import store
from replay.ground_observations import Supply
from replay.movie_stats import YEAR


def key(code, kind=3):
    return struct.pack("<HHH", code, 1, kind)


def integer(code, value):
    return key(code, 12) + struct.pack("<i", value)


def binary(journals, reports):
    close = b"\x04\0"
    data = b"HOI4bin" + key(19687) + close
    for tag, refs in journals.items():
        data += key(14037) + key(10754, 15) + b"\x03\0" + tag.encode() + key(10676)
        for battle, attacker in refs:
            data += (
                key(14168)
                + integer(11, battle)
                + key(10485, 14)
                + bytes([attacker])
                + close
            )
        data += close * 2
    for battle, n in reports.items():
        data += (
            key(14169)
            + integer(11, battle)
            + integer(14170, n)
            + key(14167)
            + close * 2
        )
    return data


class ObservationTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cache = self.root / "cache"
        env = patch.dict(os.environ, XDG_CACHE_HOME=str(self.cache))
        env.start()
        self.addCleanup(env.stop)
        db = self.db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        self.hours = {i: (5000 + 1940) * YEAR + i * 24 for i in (1, 2, 3)}
        db.executemany(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,1,'s')",
            self.hours.items(),
        )
        for rev, kind, creator, category in [
            (1, "infantry_equipment_1", "AAA", "other"),
            (2, "light_tank_chassis_1", "BBB", "tank"),
        ]:
            db.execute(
                "INSERT INTO designs(revision,type,creator,category) VALUES(?,?,?,?)",
                (rev, kind, creator, category),
            )
            db.executemany(
                "INSERT INTO models VALUES(?,?,?)",
                [(i, i * 10 + rev, rev) for i in self.hours],
            )
        store(
            self.root / "rules.gz",
            {
                "equipment": {
                    "infantry_equipment_1": {"cost_kind": "base", "cost": 2},
                    "light_tank_chassis_1": {"cost_kind": "base", "cost": 20},
                }
            },
        )

    def report(self, i, tags, items, age=2):
        db = self.db
        db.execute(
            "INSERT INTO battles(frame,battle,hours,province) VALUES(?,0,?,5)",
            (i, self.hours[i] - age),
        )
        for side, group in enumerate((tags, ["CCC"])):
            db.execute("INSERT INTO battle_sides VALUES(?,0,?,1,10,0)", (i, side))
            db.executemany(
                "INSERT INTO battle_countries VALUES(?,0,?,?)",
                [(i, side, t) for t in group],
            )
        db.executemany(
            "INSERT INTO battle_equipment VALUES(?,0,0,0,?,?)",
            [(i, model, raw) for model, raw in items],
        )

    def archive(self, data):
        folder = self.root / "recording"
        folder.mkdir()
        (self.root / "campaign.json").write_text("{}")
        for i, raw in enumerate(data, 1):
            (folder / f"{i}.hoi4").write_bytes(raw)
            self.db.execute(
                "UPDATE frames SET bytes=?,sha256=? WHERE frame=?",
                (len(raw), sha256(raw).hexdigest(), i),
            )
        self.db.commit()

    def annual(self):
        data = {"years": [1940], "sides": {"F:A": {}, "F:B": {}}}
        plan = {"spans": {"AAA": [(1, 3, "F:A")], "BBB": [(1, 3, "F:B")]}}
        movie_losses.add_units(self.db, data, 1, 3, self.root, plan)
        return data["sides"]["F:A"], data["sides"]["F:B"]

    def test_scanner_distinguishes_absent_empty_repeated_and_old_references(self):
        data = binary(
            {"AAA": [(0, False), (0, False)], "BBB": [(1, True)], "CCC": []},
            {0: 2, 1: 1},
        )
        self.assertEqual(
            ground_journals._journals(data, {0}, 2), (["AAA", "BBB", "CCC"], ["AAA"])
        )
        self.assertEqual(
            ground_journals._journals(data, {1}, 2), (["AAA", "BBB", "CCC"], ["BBB"])
        )
        self.assertIsNone(ground_journals._journals(data, {2}, 2))
        self.assertIsNone(ground_journals._journals(data, {0}, 1))
        self.assertIsNone(
            ground_journals._journals(binary({"AAA": [(0, True)]}, {0: 2}), {0}, 1)
        )
        self.assertIsNone(ground_journals._journals(b"not a save", {0}, 1))

    def test_old_buckets_stop_masking_unlinked_reports_and_ids_are_save_local(self):
        self.report(2, ["AAA"], [(21, 700000)])
        self.report(3, ["AAA"], [(31, 500000)])
        for i in self.hours:
            self.db.execute(
                "INSERT INTO equipment_log VALUES(?,'AAA',1,'equipment',0,0,?,100000)",
                (i, i * 10 + 1),
            )
        self.archive(
            [
                binary({}, {}),
                binary({"AAA": [(0, False)], "CCC": [(0, True)]}, {0: 2}),
                binary({"AAA": [], "CCC": [(0, True)]}, {0: 1}),
            ]
        )
        a, _ = self.annual()
        self.assertEqual(
            a["groundLossTypes"]["general"]["infantry"][1940],
            {"value": 10, "units": 5, "lower": True, "unitsLower": True},
        )
        self.assertEqual(a["equipmentUnits"][1940], 5)
        path = ground_journals.cache_path(self.db)
        self.assertTrue(path.is_relative_to(self.cache))
        self.assertFalse(list((self.root / "recording").glob("*.gz")))
        with patch.object(
            ground_journals.Saves,
            "published_frames",
            side_effect=AssertionError("cache miss"),
        ):
            self.assertEqual(
                ground_journals.journals(self.db, self.root)[3],
                [["AAA", "CCC"], ["CCC"]],
            )

    def test_corrupt_archive_cannot_prove_that_a_report_was_unlinked(self):
        self.report(2, ["AAA"], [(21, 700000)])
        self.archive(
            [
                binary({}, {}),
                binary({"AAA": [], "CCC": [(0, True)]}, {0: 1}),
                binary({}, {}),
            ]
        )
        (self.root / "recording/3.hoi4").write_bytes(b"changed")
        self.assertEqual(ground_journals.journals(self.db, self.root), {})
        self.assertFalse(ground_journals.cache_path(self.db).exists())

    def test_joint_report_follows_actual_holders_across_renumbering_not_creator(self):
        self.report(2, ["AAA", "BBB"], [(21, 350000), (22, 200000)])
        db = self.db
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'AAA',1,'equipment',0,0,22,200000)"
        )
        db.execute("INSERT INTO loss_changes VALUES(2,'AAA',1,0,0,22,200000)")
        for unit, tag, model in [(1, "AAA", 12), (2, "BBB", 11)]:
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag) VALUES(1,'D',?,?)", (unit, tag)
            )
            db.execute("INSERT INTO stock VALUES(1,'D',?,0,?,900000)", (unit, model))
        a, b = self.annual()
        self.assertEqual(a["equipmentUnits"][1940], 2)
        self.assertEqual(b["equipmentUnits"][1940], 3.5)
        self.assertEqual(b["groundLossTypes"]["general"]["infantry"][1940]["value"], 7)
        self.assertTrue(b["groundLosses"]["general"][1940]["unitsLower"])
        self.assertIsNone(b["groundLosses"]["tanks"][1940]["units"])
        self.assertEqual(b["groundLossTypes"]["tanks"], {})

    def test_ambiguous_joint_debit_never_adds_a_second_copy(self):
        self.report(2, ["AAA", "BBB"], [(21, 900000)])
        db = self.db
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'AAA',1,'equipment',0,0,21,900000)"
        )
        db.execute("INSERT INTO loss_changes VALUES(2,'AAA',1,0,0,21,900000)")
        db.execute("INSERT INTO units(frame,kind,unit,tag) VALUES(1,'D',1,'BBB')")
        db.execute("INSERT INTO stock VALUES(1,'D',1,0,11,900000)")
        a, b = self.annual()
        self.assertEqual(a["equipmentUnits"][1940], 9)
        self.assertIsNone(b["equipmentUnits"][1940])
        self.assertEqual(b["equipmentGaps"], [1940])

    def test_supply_open_slot_is_incremental_even_on_an_intraday_save(self):
        ring = Supply(self.db)
        self.db.executemany(
            "INSERT INTO supply_log VALUES(?,'AAA',?,?,?,?,0)",
            [
                (1, "trucks_killed", 29, 29, 50000),
                (1, "trucks_killed", 29, 0, 7200000),
                (2, "trucks_killed", 0, 29, 125000),
                (2, "trucks_killed", 0, 0, 50000),
                (2, "trains", 0, 29, 100000),
                (2, "trucks_killed", 0, 28, 5000000),
                (3, "trucks_killed", 0, 29, 125000),
                (3, "trucks_killed", 0, 0, 100000),
                (3, "trains", 0, 29, 100000),
                (4, "trucks_killed", 0, 0, 100000),
            ],
        )
        self.assertEqual(ring.changes(1, 24), [])
        self.assertCountEqual(
            ring.changes(2, 42),
            [
                ("AAA", "trucks_killed", 75000),
                ("AAA", "trucks_killed", 50000),
                ("AAA", "trains", 100000),
            ],
        )
        self.assertEqual(ring.changes(3, 48), [("AAA", "trucks_killed", 50000)])
        self.assertEqual(ring.changes(4, 48), [])

    def test_unfinished_battle_debit_is_not_repeated_if_the_journal_expires(self):
        self.report(3, ["AAA"], [(31, 500000), (32, 100000)])
        db = self.db
        db.execute(
            "INSERT INTO equipment_log VALUES(2,'AAA',1,'equipment',0,0,21,500000)"
        )
        db.execute("INSERT INTO loss_changes VALUES(2,'AAA',1,0,0,21,500000)")
        db.execute(
            "INSERT INTO land_combat(frame,battle,province,duration,attacker,tags) VALUES(2,12,5,12,0,'AAA')"
        )
        a, _ = self.annual()
        self.assertEqual(a["equipmentUnits"][1940], 6)
        self.assertEqual(a["groundLosses"]["general"][1940]["units"], 5)
        self.assertEqual(a["groundLosses"]["tanks"][1940]["units"], 1)
        self.assertTrue(a["groundLosses"]["general"][1940]["unitsLower"])
        # A cut starts with the same active battle and its already charged rifle loss.
        data = {"years": [1940], "sides": {"F:A": {}}}
        movie_losses.add_units(
            db, data, 2, 3, self.root, {"spans": {"AAA": [(1, 3, "F:A")]}}
        )
        self.assertEqual(data["sides"]["F:A"]["equipmentUnits"][1940], 1)
        self.assertIsNone(
            data["sides"]["F:A"]["groundLosses"]["general"][1940]["units"]
        )

    def test_late_report_after_disappearance_is_not_an_extra_debit(self):
        self.report(3, ["AAA"], [(31, 500000)], age=26)
        self.db.execute(
            "INSERT INTO equipment_log VALUES(2,'AAA',1,'equipment',0,0,21,500000)"
        )
        self.db.execute("INSERT INTO loss_changes VALUES(2,'AAA',1,0,0,21,500000)")
        a, _ = self.annual()
        self.assertEqual(a["equipmentUnits"][1940], 5)
        self.assertTrue(a["groundLosses"]["general"][1940]["unitsLower"])

    def test_supply_by_itself_does_not_establish_complete_ground_coverage(self):
        self.db.execute("INSERT INTO supply_log VALUES(2,'AAA','trains',1,1,300000,0)")
        a, _ = self.annual()
        self.assertEqual(a["equipmentUnits"][1940], 3)
        self.assertTrue(a["groundLosses"]["general"][1940]["unitsLower"])
        self.assertIsNone(a["groundLosses"]["tanks"][1940]["units"])
        self.assertEqual(a["equipmentGaps"], [1940])
