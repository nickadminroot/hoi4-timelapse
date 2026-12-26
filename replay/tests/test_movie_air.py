"""Per-wing air receipts refine, but never add to, a regional observation."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import movie_air, movie_losses
from replay.movie_stats import YEAR, breakdown

MIDNIGHT = (1940 + 5000) * YEAR
PLAN = {"actors": [], "spans": {"AAA": [(1, 2, "F:A"), (3, 4, "F:B")]}}


class AirLossTypes(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        for i, h in enumerate((-24, 0, 24, 24), 1):
            db.execute(
                "INSERT INTO frames(frame,hours,run) VALUES(?,?,1)", (i, MIDNIGHT + h)
            )

    def wing(self, wing, role, region, price, *, accidents=0, frames=(1, 2)):
        db = self.db
        db.execute(
            "INSERT INTO designs(revision,type,category,creator) VALUES(?,?,'aircraft','AAA')",
            (wing, role),
        )
        for i in frames:
            db.execute("INSERT INTO models VALUES(?,?,?)", (i, wing, wing))
            db.execute(
                "INSERT INTO units(frame,kind,unit,tag,role) VALUES(?,'W',?,'AAA',?)",
                (i, wing, role),
            )
            db.execute("INSERT INTO stock VALUES(?,'W',?,1,?,100000)", (i, wing, wing))
            db.execute(
                "INSERT INTO air_missions(frame,tag,unit,region,accident_delta) VALUES(?,'AAA',?,?,?)",
                (i, wing, region, accidents if i == 2 else None),
            )
            db.execute(
                "INSERT INTO production(frame,tag,kind,line,model,cost,conversion,repair) VALUES(?,'AAA','M',?,?,?,0,0)",
                (i, wing, wing, price),
            )

    def lose(
        self, region, group, combat=0, aa=0, train=0, accidents=0, *, i=2, side="own"
    ):
        self.db.execute(
            "INSERT INTO air_losses VALUES(?,'AAA',?,?,?,?,?,?,?,0,?,0)",
            (
                i,
                region,
                side,
                group,
                combat + aa + train + accidents,
                combat,
                aa,
                accidents,
                train,
            ),
        )

    def receipt(self, unit, region, reason, n, *, offset=-2, i=2):
        self.db.execute(
            "INSERT INTO air_receipts VALUES(?,'AAA',?,?,?,?,?)",
            (i, region, MIDNIGHT + offset, unit, reason, n),
        )

    def report(self):
        args = (self.db, breakdown(self.db, PLAN, 1, 4), 1, 4, self.root, PLAN)
        movie_losses.add_units(*args)
        writes = self.db.total_changes
        movie_air.add_units(*args)
        self.assertEqual(self.db.total_changes, writes)
        return args[1]["sides"]

    def test_regional_prices_disappeared_wing_and_camp_change(self):
        self.wing(5, "cv_nav_bomber", 1, 40, frames=(1,))
        self.wing(6, "tac_bomber", 2, 80, frames=(1, 2, 3))
        self.lose(1, "bomber", combat=2)
        self.lose(1, "bomber", combat=20, side="enemy")
        self.lose(2, "bomber", aa=1, train=1)
        self.lose(2, "bomber", combat=3, i=3)
        self.receipt(5, 1, 4, 2)
        self.receipt(6, 2, 5, 1)
        self.receipt(6, 2, 10, 1)
        self.receipt(6, 2, 4, 3, i=3, offset=24)
        self.receipt(6, 2, 4, 3, i=4, offset=24)  # duplicate save
        self.receipt(6, 2, 4, 99, i=3, offset=0)  # previous observation
        self.receipt(6, 2, 4, 99, i=3, offset=25)  # future
        with patch.object(
            movie_air, "_combat", side_effect=AssertionError("native path")
        ):
            sides = self.report()
        a = sides["F:A"]["airLossTypes"]
        self.assertEqual(
            a["nav_bomber"][1939],
            {"units": 2, "value": 80, "unitsLower": False, "lower": False},
        )
        self.assertEqual(a["tac_bomber"][1939]["value"], 160)
        self.assertEqual(sides["F:B"]["airLossTypes"]["tac_bomber"][1940]["units"], 3)
        self.assertEqual(
            sum(s[1939]["value"] for s in a.values()),
            sides["F:A"]["aircraftIC"]["bomber"][1939],
        )
        self.db.execute("DROP TABLE air_receipts")
        with patch.object(
            movie_air,
            "_combat",
            return_value=[
                (2, "AAA", 1, MIDNIGHT - 2, 5, 4, 2),
                (2, "AAA", 2, MIDNIGHT - 2, 6, 5, 1),
                (2, "AAA", 2, MIDNIGHT - 2, 6, 10, 1),
                (3, "AAA", 2, MIDNIGHT + 24, 6, 4, 3),
            ],
        ):
            self.assertEqual(self.report(), sides)

    def test_mixed_region_and_partial_log_keep_unknown_debits(self):
        self.wing(1, "fighter", 1, 10, accidents=1)
        self.wing(2, "heavy_fighter", 1, 30)
        self.lose(1, "fighter", combat=5, aa=1, accidents=1)
        self.receipt(2, 1, 4, 3)
        self.receipt(1, 1, 5, 2)  # exceeds the regional AA counter
        self.receipt(2, 1, 3, 10)  # disruptions
        self.receipt(2, 2, 4, 1)  # wrong zone
        self.receipt(99, 1, 4, 1)  # disappeared before either snapshot
        a = self.report()["F:A"]["airLossTypes"]
        self.assertEqual(
            {k: s[1939]["units"] for k, s in a.items()},
            {"fighter": 1, "heavy_fighter": 3, "fighter_unspecified": 3},
        )
        self.assertEqual(sum(s[1939]["value"] for s in a.values()), 140)

    def test_without_originals_no_inference_from_stationed_wings(self):
        self.db.execute("DROP TABLE air_receipts")
        self.wing(2, "heavy_fighter", 1, 30, accidents=2)
        self.lose(1, "fighter", combat=3, accidents=1)
        self.lose(2, "bomber", combat=6)
        self.lose(2, "transport", aa=1)
        a = self.report()["F:A"]["airLossTypes"]
        self.assertEqual(a["fighter_unspecified"][1939]["units"], 4)
        self.assertEqual(
            a["bomber"][1939],
            {"units": 6, "value": None, "unitsLower": False, "lower": True},
        )
        self.assertEqual(a["transport_plane"][1939]["units"], 1)
        self.assertNotIn("heavy_fighter", a)

    def test_recycled_country_slot_and_real_gaps(self):
        self.db.executescript("""
          INSERT INTO countries(frame,tag,original,fighting) VALUES(1,'AAA','OLD',0),(2,'AAA','NEW',0);
          INSERT INTO nations(frame,tag) VALUES(2,'AAA');
          INSERT INTO air_gaps VALUES(2,'AAA',9,'history_removed');
        """)
        self.lose(1, "cas", combat=2)
        a = self.report()["F:A"]
        self.assertEqual(a["airGaps"], [])
        self.assertEqual(a["aircraftICGaps"], [1939])  # no price
        self.assertFalse(a["airLossTypes"]["cas"][1939]["unitsLower"])
        self.wing(1, "cas", 1, 3, frames=(2,))
        self.assertEqual(self.report()["F:A"]["aircraftICGaps"], [])
        self.db.execute("INSERT INTO air_gaps VALUES(2,'AAA',5,'unsupported_queue')")
        self.assertTrue(self.report()["F:A"]["airLossTypes"]["cas"][1939]["unitsLower"])
        self.db.execute("DELETE FROM air_gaps WHERE region=5")
        self.db.execute("UPDATE countries SET original='OLD'")
        self.assertEqual(self.report()["F:A"]["airGaps"], [1939])

    def test_short_cut_reuses_full_recording_cache_without_originals(self):
        from replay.core import store

        self.db.execute("DROP TABLE air_receipts")
        self.lose(1, "fighter", combat=3)
        self.lose(2, "bomber", combat=6, i=3)
        (self.root / "campaign.sqlite").touch()
        frames = dict(self.db.execute("SELECT frame,sha256 FROM frames ORDER BY frame"))
        with (
            patch.object(movie_air, "cache_dir", return_value=self.root),
            patch.object(
                movie_air, "_selected_saves", side_effect=AssertionError("warm cache")
            ),
        ):
            path = movie_air._receipt_cache(frames, movie_air._targets(self.db, 1, 4))
            expected = [3, "AAA", 2, MIDNIGHT + 1, 1, 4, 6]
            store(path, [[2, "AAA", 1, MIDNIGHT, 5, 4, 3], expected])
            rows = movie_air._combat(
                self.db, self.root, movie_air._targets(self.db, 2, 4)
            )
            self.assertEqual(rows, [expected])

    def test_mismatched_prices_cannot_be_used_as_split_weights(self):
        self.wing(1, "tac_bomber", 1, 40)
        self.wing(2, "nav_bomber", 2, 70)
        self.lose(1, "bomber", combat=1)
        self.lose(2, "bomber", aa=1)
        self.receipt(1, 1, 4, 1)
        self.receipt(2, 2, 5, 1)
        with patch.object(
            movie_air, "_prices", return_value={(2, "AAA", 1, "bomber"): 30}
        ):
            a = self.report()["F:A"]["airLossTypes"]
        self.assertEqual(set(a), {"bomber"})
        self.assertEqual(a["bomber"][1939]["value"], 110)
        self.assertEqual(a["bomber"][1939]["units"], 2)

    def test_inspector_uses_only_own_integral_receiver_events(self):
        entry = """friend = {
  id = 2
  time = 35
  tag = "AAA"
  sender = {
    type = 4
    value = 8.00000
  }
  receiver = {
    type = 3
    value = 9.00000
  }
  receiver = {
    type = 4
    value = 2.00000
  }
  receiver = {
    type = 5
    value = 1.50000
  }
  receiver = {
    type = 10
    value = 1.00000
  }
}
"""
        self.assertEqual(
            list(movie_air._receipts(entry + entry.replace("AAA", "BBB"), "AAA")),
            [(35, 2, 4, 2), (35, 2, 10, 1)],
        )
