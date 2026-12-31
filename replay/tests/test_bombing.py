import gzip
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from replay.bombing import bombing
from replay.raid_events import raid_events


class IndustrialDamage(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.db = db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(db.close)
        db.executescript(Path("parser/schema.sql").read_text())
        db.execute("INSERT INTO provinces(province,state,x,y,land) VALUES(7,1,3,4,1)")
        for n, h, p in ((1, 3, 0), (2, 2, 30), (3, 2, 30), (4, 2, 60), (5, 1, 60)):
            db.execute("INSERT INTO frames(frame,hours,run) VALUES(?,?,1)", (n, n * 24))
            db.execute(
                "INSERT INTO states(frame,state,controller) VALUES(?,1,'BBB')", (n,)
            )
            db.execute(
                "INSERT INTO industry_buildings VALUES(?,1,'arms_factory',3,?,?)",
                (n, h, p),
            )
            for side, tag in (("own", "BBB"), ("enemy", "AAA")):
                db.execute(
                    "INSERT INTO air_damage(frame,region,side,tag,buildings) VALUES(?,101,?,?,1000)",
                    (n, side, tag),
                )
        db.execute(
            "INSERT INTO production(frame,tag,kind,line,building,cost,conversion) VALUES(1,'BBB','C',1,'arms_factory',1200,0)"
        )
        db.execute(
            "INSERT INTO raids VALUES(2,7,45,'AAA','BBB',0,1,'nuclear_strike','success',22,'CCC','air_base')"
        )
        self.db.commit()
        (self.root / "labels.gz").write_bytes(
            gzip.compress(json.dumps({"zone": {"7": 101}}).encode())
        )

    def test_partial_repairs_and_confirmed_raid_do_not_double_count(self):
        data = bombing(self.db, self.root, 1, 5)
        self.assertEqual(data["types"], [0, 2040, 0])
        self.assertEqual(data["regions"], [[101, 2040]])
        self.assertEqual(data["flows"], [["AAA", "BBB", 2040]])
        (e,) = raid_events(self.db, data["raids"])
        self.assertEqual((e["a"], e["province"], e["raid"]["province"]), ("AAA", 7, 0))
        self.assertEqual(e["raid"]["hours"], 45)

    def test_missing_attack_evidence_and_occupation(self):
        self.db.execute("DELETE FROM air_damage")
        self.assertEqual(
            bombing(self.db, self.root, 1, 5)["flows"], [["AAA", "BBB", 840]]
        )
        self.db.execute("UPDATE states SET controller='CCC' WHERE frame=2")
        self.assertEqual(bombing(self.db, self.root, 1, 5)["flows"], [])

    def test_no_arbitrary_split_or_unobserved_price(self):
        self.db.execute(
            "INSERT INTO air_damage(frame,region,side,tag,buildings) VALUES(5,101,'enemy','CCC',5)"
        )
        self.assertEqual(
            bombing(self.db, self.root, 1, 5)["flows"],
            [["", "BBB", 1200], ["AAA", "BBB", 840]],
        )
        self.db.execute("UPDATE production SET conversion=1")
        self.assertEqual(bombing(self.db, self.root, 1, 5)["flows"], [])

    def test_no_step_into_next_branch_or_from_before_cut(self):
        self.db.execute("UPDATE frames SET run=2 WHERE frame=5")
        self.assertEqual(bombing(self.db, self.root, 1, 5)["types"], [0, 840, 0])
        self.assertEqual(bombing(self.db, self.root, 3, 5)["raids"], [])

    def test_history_uses_physical_levels_after_first_hit_including_repairs(self):
        # A longer interval with a damaged factory, followed by expansion and repair.
        db = self.db
        db.execute("UPDATE frames SET hours=hours+48 WHERE frame>=3")
        db.execute(
            "UPDATE industry_buildings SET level=5, healthy=5, partial=0 WHERE frame>=3"
        )
        db.execute("INSERT INTO industry_buildings VALUES(2,1,'dockyard',2,0,20)")
        db.execute("INSERT INTO industry_buildings VALUES(2,1,'air_base',10,0,0)")
        db.execute("UPDATE states SET controller='CCC' WHERE frame=5")
        db.execute("DELETE FROM production")
        report = bombing(db, self.root, 1, 5)
        self.assertEqual(report["flows"], [])
        (row,) = report["history"]
        self.assertEqual((row["tag"], row["start"]), ("BBB", 2))
        # Losing control doesn't indicate a repair. No IC prices are required.
        self.assertEqual(
            row["points"],
            [[0, 3, 2, 0, 1, 2], [0, 5, 0, 0, 0, 0], [0, 5, 0, 0, 0, 0], None],
        )
        self.assertEqual(row["offlineHours"], 3 * 72)

    def test_history_requires_impact_and_preserves_missing_health(self):
        self.db.execute("UPDATE industry_buildings SET healthy=-1 WHERE frame=4")
        self.db.execute("DELETE FROM air_damage")
        (row,) = bombing(self.db, self.root, 1, 5)["history"]
        self.assertIsNone(row["points"][2][4])
        self.assertEqual(bombing(self.db, self.root, 2, 5)["history"], [])
