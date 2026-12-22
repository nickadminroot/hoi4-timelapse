"""Exercise the shared land battle journal without a game or a live player."""

import json
import sqlite3
import subprocess
import sys
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.clashes import clashes
from replay.core import ROOT
from replay.library import Library
from replay.server import LocalServer


class ClashesTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.database = self.root / "index with spaces.sqlite"

    def populate(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.executescript((ROOT / "parser/schema.sql").read_text())
            db.executescript("""
                INSERT INTO frames(frame,hours,run,game_id) VALUES
                  (1,100,1,'A'),(2,124,1,'A'),(3,124,1,'A'),(4,360,1,'A'),
                  (5,100,2,'A'),(6,124,2,'A'),(7,200,2,'B'),(8,250,2,'B');
                INSERT INTO battles(frame,battle,hours,province) VALUES
                  (1,0,99,7),(2,0,101,7),(2,1,101,7),(2,2,125,33),
                  (3,0,101,7),(3,4,100,8),(4,1,124,8),(4,2,125,7),
                  (4,3,360,7),(4,4,110,9),(4,5,140,0),(4,6,NULL,7),
                  (5,0,99,11),(6,0,101,7),(6,1,123,11),
                  (7,0,141,10),(8,0,205,10);
                """)

    def test_dates_repeated_saves_and_independent_branches(self):
        self.populate()
        # Frame 4 first reports a battle stamped exactly at frame 2. Another
        # has the same place and hour on two branches. IDs can be recycled.
        self.assertEqual(
            clashes(self.database),
            [
                [2, 7, 1],
                [2, 9, 10],
                [2, 8, 24],
                [4, 7, 1],
                [4, 7, 236],
                [6, 7, 1],
                [6, 11, 23],
                [8, 10, 5],
            ],
        )

    def test_player_and_movie_read_the_same_external_database(self):
        self.populate()
        before = self.database.read_bytes()
        campaign = self.root / "example"
        campaign.mkdir()
        (campaign / "campaign.json").write_text(
            json.dumps(
                {"id": "example", "source": "", "external_database": str(self.database)}
            )
        )
        with LocalServer(0, Library(self.root)) as server:
            thread = threading.Thread(target=server.handle_request)
            thread.start()
            with closing(HTTPConnection(*server.server_address, timeout=3)) as conn:
                conn.request("GET", "/api/example/clashes")
                reply = conn.getresponse()
                self.assertEqual(reply.status, 200)
                body = reply.read()
            thread.join()
        movie = subprocess.check_output(
            [sys.executable, "-B", "-m", "replay.clashes", self.database], cwd=ROOT
        )
        self.assertEqual(body, movie)
        self.assertEqual(json.loads(body), clashes(self.database))
        self.assertEqual(self.database.read_bytes(), before)

    def test_missing_optional_data(self):
        self.assertEqual(clashes(self.database), [])
        self.assertFalse(self.database.exists())
        with closing(sqlite3.connect(self.database)) as db:
            db.executescript("PRAGMA user_version=2; CREATE TABLE frames(frame);")
        self.assertEqual(clashes(self.database), [])
