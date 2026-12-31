import gzip
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from replay.raids import read_raids


class RaidTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.database = self.directory / "campaign.sqlite"
        self.supplement = self.directory / "raids-v1.gz"
        self.events = [
            {
                "frame": 2,
                "id": 14,
                "hours": 100,
                "a": "AAA",
                "b": "BBB",
                "province": 0,
                "state": 9,
                "raidType": "mod_oil_raid",
                "result": "limited_success",
                "sourceProvince": 30,
                "sourceTag": "CCC",
                "sourceType": "air_base",
            },
            {
                "frame": 2,
                "id": 13,
                "hours": 102,
                "a": "AAA",
                "b": "",
                "province": 40,
                "state": 0,
                "raidType": "nuclear_strike",
                "result": "failure",
                "sourceProvince": 0,
                "sourceTag": "",
                "sourceType": "",
            },
        ]
        # A new run can reuse both clock and ID.
        self.events.append(dict(self.events[0], frame=5, result="success"))

    def test_index_takes_precedence_even_when_empty(self):
        self.supplement.write_bytes(gzip.compress(json.dumps(self.events).encode()))
        schema = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"
        with closing(sqlite3.connect(self.database)) as db:
            db.executescript(schema.read_text())
            self.assertEqual(read_raids(self.directory), [])
            db.executemany(
                """INSERT INTO raids VALUES
                (:frame,:id,:hours,:a,:b,:province,:state,:raidType,:result,
                 :sourceProvince,:sourceTag,:sourceType)""",
                reversed(self.events),
            )
            db.commit()
        self.assertEqual(read_raids(self.directory), self.events)

    def test_legacy_read_only(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("PRAGMA user_version = 9")
            db.execute("CREATE TABLE frames(frame INTEGER)")
        original = self.database.read_bytes()
        self.assertEqual(read_raids(self.directory), [])
        self.supplement.write_bytes(
            gzip.compress(json.dumps(self.events[::-1]).encode())
        )
        self.assertEqual(read_raids(self.directory), self.events)
        self.assertEqual(self.database.read_bytes(), original)

    def test_missing_replay(self):
        self.assertEqual(read_raids(self.directory), [])
        self.assertFalse(self.database.exists())
