"""Ground damage intervals for new timelines and read-only legacy replays."""

import gzip
import json
import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import image_damage, image_stats
from replay.core import store
from replay.front_activity import DAMAGE_CACHE
from replay.timeline import build_timeline


class ImageDamage(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, XDG_CACHE_HOME=tmp))
        self.root = Path(tmp) / "replay"
        self.root.mkdir()
        self.path = self.root / "campaign.sqlite"
        db = self.db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        db.executescript((Path(__file__).parents[2] / "parser/schema.sql").read_text())
        db.executescript("""
            INSERT INTO metadata VALUES ('land','both'),('width','100');
            INSERT INTO provinces(province,state,land,x,y) VALUES (5,11,1,1,1),(6,12,1,2,1);
            INSERT INTO borders VALUES(10,5,6,1);
        """)

    def frame(self, i, hour, *, run=1, game="g"):
        db = self.db
        db.execute(
            "INSERT INTO frames(frame,hours,run,game_id) VALUES(?,?,?,?)",
            (i, hour, run, game),
        )
        db.executemany(
            "INSERT INTO countries(frame,tag,side,fighting) VALUES(?,?,?,1)",
            [(i, "A", "west"), (i, "B", "east")],
        )
        db.executemany(
            "INSERT INTO states VALUES(?,?,?,?)", [(i, 11, "A", "A"), (i, 12, "B", "B")]
        )
        db.execute("INSERT INTO fronts VALUES(?,1,'west','east',1)", (i,))
        db.execute("INSERT INTO front_edges VALUES(?,1,10,5,6)", (i,))

    def battle(self, i, duration, received_a, received_b, *, bid=1):
        for attack, (tag, pair) in enumerate((("A", received_a), ("B", received_b))):
            self.db.execute(
                "INSERT INTO land_combat VALUES(?,?,5,?,?,?,0,?,?,101,202)",
                (i, bid, duration, attack, tag, *pair),
            )

    def build(self):
        self.db.commit()
        build_timeline(self.db, self.root, labels={}, scale=1, pixels={5: 1, 6: 1})
        with gzip.open(self.root / DAMAGE_CACHE) as src:
            return json.load(src)

    def test_timeline_and_legacy_agree_without_journals_or_participant_queries(self):
        for i, h in enumerate([24, 48, 48, 240, 264], 1):
            self.frame(i, h)
        self.battle(1, 30, (400, 100), (90, 20))
        self.battle(2, 54, (403.12345, 102), (99, 21))
        self.battle(2, 4, (10, 2), (11, 3), bid=2)
        self.battle(3, 55, (403.12345, 102), (99, 22))
        self.battle(4, 247, (410, 120), (104, 23))
        data = self.build()
        self.assertEqual(
            data,
            {
                "1": {
                    "2": {"west": [20, 4], "east": [13.12345, 4]},
                    "3": {"west": [0, 1], "east": [0, 0]},
                    "4": {"west": [5, 1], "east": [6.87655, 18]},
                    "5": {"west": [0, 0], "east": [0, 0]},
                }
            },
        )
        with gzip.open(self.root / "series.gz") as src:
            points = json.load(src)["fronts"]["1"]["points"]
        self.assertEqual(
            [v[2]["west"]["org_damage"] for v in points], [90, 110, 110, 5, 5]
        )
        with patch.object(image_damage, "_rebuild", side_effect=AssertionError):
            self.assertEqual(image_damage.front_damage(self.db, self.root), data)
        (self.root / DAMAGE_CACHE).unlink()
        self.db.executescript("DROP TABLE battles; DROP TABLE land_participants;")
        self.db.execute("PRAGMA query_only=ON")
        restored = image_damage.front_damage(self.db, self.root)
        self.assertEqual(restored, data)
        self.assertFalse((self.root / DAMAGE_CACHE).exists())
        with patch.object(image_damage, "_rebuild", side_effect=AssertionError):
            self.assertEqual(image_damage.front_damage(self.db, self.root), data)

    def test_faction_flip_reused_battle_and_branch_baselines(self):
        frames = self.root / "frames"
        frames.mkdir()
        for i, (hour, run, game) in enumerate(
            [
                (24, 1, "a"),
                (48, 1, "a"),
                (72, 1, "a"),
                (1, 1, "a"),
                (2, 1, "a"),
                (3, 2, "a"),
                (4, 2, "b"),
                (5, 2, "b"),
            ],
            1,
        ):
            self.frame(i, hour, run=run, game=game)
            side = "west" if i == 1 else "F:7"
            # The contact moved. Keep the old battle's line and stable slot.
            edges = [] if i == 2 else [[10, 5, 6]]
            codes = (side, "east") if i == 1 else ("east", side)
            front = {"track": 7, "a": codes[0], "b": codes[1], "edges": edges}
            store(
                frames / f"{i}.gz",
                {"nations": {"A": [side], "B": ["east"]}, "fronts": [front]},
            )
            self.battle(i, i + 34 if i <= 2 else i, (i, 0), (3 * i, i))
        track = image_damage.front_damage(self.db, self.root)["7"]
        self.assertEqual(set(track), {"2", "3", "5", "8"})
        self.assertEqual(track["2"], {"F:7": [3, 1], "east": [1, 0]})
        self.assertEqual(track["3"], {"F:7": [9, 3], "east": [3, 0]})
        self.assertEqual(track["8"], track["2"])

    def test_no_land_counter_support_is_not_a_measured_zero(self):
        self.db.execute("PRAGMA user_version=5")
        self.assertEqual(image_damage.front_damage(self.db, self.root), {})

    @patch("replay.image_stats.camps", return_value={})
    @patch("replay.movie_stats.report", side_effect=lambda *args, **kwargs: {})
    def test_static_history_in_both_modes_and_report_cache(self, _report, _camps):
        data = {"7": {"2": {"west": [3, 5], "east": [9, 4]}}}
        store(self.root / DAMAGE_CACHE, data)
        for quick in (False, True):
            film = {
                "camps": "A",
                "quick": quick,
                "playerPeriods": {},
                "finale": [{"compare": "frontHistory"}, {"compare": "industry"}],
            }

            def export(part, film=film):
                return image_stats.export(self.path, self.root, 1, 2, film, [part])

            self.assertNotIn("frontDamage", export(1))
            history = export(0)
            self.assertEqual(history["frontDamage"], data)
            self.assertEqual("playerFronts" in history, quick)
            with patch.object(image_damage, "front_damage", side_effect=AssertionError):
                self.assertEqual(export(0)["frontDamage"], data)
