"""Shared history, branch boundaries and the presentation budget on synthetic data."""

import json
import os
import sqlite3
import subprocess
import sys
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import (
    design_chart,
    design_equipment,
    design_players,
    evolution,
    movie_designs,
)
from replay.core import ROOT
from replay.library import PARSER, Library
from replay.server import LocalServer


class Evolution(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "example"
        self.root.mkdir()
        self.enterContext(patch.dict(os.environ, XDG_CACHE_HOME=temp.name))
        self.path = self.root / "campaign.sqlite"
        (self.root / "campaign.json").write_text(
            json.dumps({"id": "example", "source": "", "count": 14})
        )
        self.db = db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        db.executescript((ROOT / "parser/schema.sql").read_text())
        db.executemany(
            "INSERT INTO frames(frame,run,hours,date) VALUES (?,?,?,?)",
            [
                (
                    i,
                    1 if i <= 12 else 2,
                    24 * ((i - 1) % 12),
                    f"1940-01-{(i - 1) % 12 + 1:02} 00:00",
                )
                for i in range(1, 15)
            ],
        )
        db.executescript("""
          INSERT INTO player_seats VALUES (1,'A',2),(2,'A',2),(3,'A',1),(3,'B',1),(4,'B',1),(5,'B',1),(10,'C',1);
          INSERT INTO player_assignments VALUES (1,'A',1),(1,'A',2),(2,'A',1),(2,'A',2),(3,'A',1),(3,'B',2),(4,'B',2),(5,'B',2),(10,'C',3);
          INSERT INTO metadata VALUES ('equipment_conversions','1');
        """)

    def collect(self, **options):
        self.db.commit()
        return evolution.catalogue(self.db, self.root, 1, 12, options)

    def template(self, rev, frames, units, *, model=10, battle=True):
        db = self.db
        db.execute(
            "INSERT INTO templates VALUES(?,?, 'private name','A',NULL)", (rev, model)
        )
        db.executemany(
            "INSERT INTO battalions VALUES(?,'line','foot')", [(rev,)] * (rev + 1)
        )
        for i in frames:
            db.execute("INSERT INTO division_templates VALUES (?,?,?)", (i, model, rev))
            for u in units:
                db.execute("INSERT OR IGNORE INTO division_ids VALUES (?,3,?)", (u, u))
                db.execute(
                    "INSERT INTO units(frame,kind,unit,tag,template,people) VALUES(?,'D',?,'A',?,2000)",
                    (i, u, model),
                )
                if battle:
                    db.execute(
                        "INSERT INTO land_participants VALUES (?,5,1,3,?)", (i, u)
                    )

    def model(self, rev, parent, start, stop, *, tag="A", part=None, speed=10):
        db = self.db
        db.execute(
            "INSERT INTO designs VALUES(?,?,?,'light_tank_chassis_1','private name','A','tank')",
            (rev, rev, parent),
        )
        db.execute("INSERT INTO modules VALUES(?,'slot',?)", (rev, part or str(rev)))
        db.executemany(
            "INSERT INTO models VALUES (?,?,?)", [(i, rev, rev) for i in range(1, 13)]
        )
        db.executemany(
            """INSERT INTO production(frame,tag,kind,line,model,active,speed,cost,repair,conversion)
            VALUES(?,?,'M',?,?,1,?,10,0,0)""",
            [(i, tag, rev, rev, speed) for i in range(start, stop + 1)],
        )

    def test_full_path_retains_edits_short_stints_and_peacetime(self):
        self.template(1, [1, 2], [1, 2, 3, 4])
        for n in range(2, 6):
            self.template(n, [2 * n - 1, 2 * n], [1, 2])
        self.template(6, [3, 4], [3, 4], model=14)
        self.template(7, [11], [2], battle=False)
        self.template(8, [12], [1])
        self.template(9, [13, 14], [1])
        data = self.collect(playerCountries=["A"])
        self.assertEqual(len(data["versions"]), 8)
        self.assertNotIn("private name", json.dumps(data))
        v = data["versions"]
        self.assertEqual(v["division:A:1:6"]["link"], "transfer")
        self.assertEqual(v["division:A:1:7"]["fieldPrevious"], "division:A:1:5")
        self.assertTrue(
            any(
                path[-2:] == ["division:A:1:5", "division:A:1:7"]
                for path in data["fieldPaths"]
            )
        )
        self.assertEqual(v["division:A:1:7"]["fielded"], 1)
        self.assertIsNone(v["division:A:1:7"]["combat"])
        self.assertEqual(v["division:A:1:8"]["previous"], "division:A:1:5")
        self.assertFalse(v["division:A:1:8"]["substantial"])
        self.assertTrue(any(len(path) == 6 for path in data["paths"]))
        self.assertEqual(set(v), set().union(*data["paths"]))
        picks = data["movie"]["picks"]
        self.assertEqual(len(picks), 1)
        self.assertLessEqual(len(picks[0]["stages"]), 3)
        self.assertNotIn(
            "division:A:1:8", {v for group in picks[0]["stages"] for v in group}
        )
        self.assertEqual(evolution.bounds(self.db, 13), (13, 14))
        with self.assertRaisesRegex(ValueError, "continuous"):
            evolution.catalogue(self.db, self.root, 12, 13, {})
        tail = evolution.catalogue(self.db, self.root, 13, 14, {})
        self.assertEqual(tail["paths"], [["division:A:13:9"]])

    def test_production_is_counted_once_per_node_in_a_fork(self):
        self.model(1, None, 1, 2)
        self.model(2, 1, 3, 4)
        self.model(3, 2, 5, 6, part="2")
        self.model(4, 1, 4, 6)
        self.model(5, 3, 7, 7)
        self.model(6, 3, 10, 9)  # A paper design
        self.db.execute("UPDATE production SET conversion=1 WHERE frame=3")
        data = self.collect(playerCountries=["A"])
        self.assertEqual(len(data["versions"]), 5)
        self.assertEqual(
            data["paths"],
            [
                ["tank:A:1:1", "tank:A:1:4"],
                ["tank:A:1:1", "tank:A:1:2", "tank:A:1:3", "tank:A:1:5"],
            ],
        )
        self.assertTrue(data["versions"]["tank:A:1:3"]["sameLayout"])
        self.assertEqual(sum(d["ic"] for d in data["versions"].values()), 100)
        self.assertEqual(sum(d["produced"] for d in data["versions"].values()), 9)
        self.assertEqual(
            data["versions"]["tank:A:1:2"]["samples"][0],
            [3, None, None, 1, 10, 0, 1, True],
        )
        self.assertTrue(all(d["creator"] == "A" for d in data["versions"].values()))
        self.assertEqual(
            data["movie"]["picks"][0]["stages"][1], ["tank:A:1:2", "tank:A:1:3"]
        )

    def test_coop_transfer_review_and_empty_country(self):
        self.model(1, None, 1, 2)
        self.model(2, None, 3, 4, tag="B")
        self.model(3, None, 6, 9, tag="B")
        data = self.collect()
        p = data["players"]
        self.assertEqual(p["seats"]["A"], [[1, 2, 2], [3, 3, 1]])
        self.assertEqual(
            p["assignments"][1], {"number": 2, "spans": [[1, 2, "A"], [3, 5, "B"]]}
        )
        self.assertIn("C", p["periods"])
        self.assertEqual(len(data["movie"]["picks"]), 2)
        self.assertFalse(data["versions"]["tank:B:1:3"]["player"])
        other = self.collect(playerPeriods={"B": [[6, 20]]})
        self.assertEqual(other["players"]["source"], "reviewed")
        self.assertEqual(other["players"]["periods"], {"B": [[6, 12]]})
        self.assertEqual(other["players"]["seats"], p["seats"])
        self.assertEqual(other["movie"]["picks"][0]["id"], "tank:B:1:3")
        self.assertEqual(set(data["versions"]), set(other["versions"]))

    def test_budget_does_not_filter_reports_or_require_three_countries(self):
        for i in range(1, 6):
            self.model(i, None, 1, 4, tag=str(i), speed=1 if i == 5 else 50)
        players = list("12345")
        for seconds, count in ((0, 0), (9, 1), (18, 2), (90, 4)):
            options = {
                "finale": [{"compare": "designs", "seconds": seconds}],
                "playerCountries": players,
            }
            result = self.collect(**options)
            self.assertEqual(len(result["versions"]), 5)
            self.assertEqual(len(result["movie"]["picks"]), count)
            self.assertLessEqual(result["movie"]["seconds"], seconds)
            movie = {}
            movie_designs.prepare(self.db, movie, 1, 12, self.root, options)
            self.assertEqual(
                movie["designs"]["picks"], [p["id"] for p in result["movie"]["picks"]]
            )

    def test_legacy_seats_reject_missing_or_wrong_source(self):
        lines = ["sha\t1\tP,A,1,0\tP,A,2,1\tP,---,3,1\tP,B,0,1\n"]
        self.assertEqual(
            design_players._read([(1, "sha")], lines), [(1, "A", 1), (1, "A", 2)]
        )
        for rows in ([], [(1, "sha"), (2, "sha")], [(1, "other")]):
            with self.assertRaises(ValueError):
                design_players._read(rows, lines)

    def test_api_and_cli_return_the_same_branch_without_touching_replay(self):
        self.template(1, [1, 2], [1, 2])
        self.db.commit()
        before = self.path.read_bytes()
        with LocalServer(0, Library(self.root.parent)) as server:
            worker = threading.Thread(target=server.handle_request)
            worker.start()
            with closing(HTTPConnection(*server.server_address, timeout=4)) as c:
                c.request("GET", "/api/example/evolution/5?details=ready")
                reply = c.getresponse()
                body = reply.read()
                self.assertEqual(reply.status, 200, body[:256])
            worker.join()
        cli = subprocess.check_output(
            [sys.executable, "-m", "replay.evolution", self.root], cwd=ROOT
        )
        branches = json.loads(cli)["branches"]
        self.assertEqual([b["run"] for b in branches], [1, 2])
        self.assertEqual(json.loads(body), branches[0])
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(branches[1]["versions"], {})

    def test_charts_distinguish_participants_and_escape_translations(self):
        from xml.etree import ElementTree

        self.model(1, None, 1, 2, part="gun")
        self.model(2, 1, 3, 4, part="radio")
        self.model(3, 1, 5, 6, part="engine")
        self.model(4, None, 1, 3, tag="D")
        report = self.collect()
        report["versions"]["tank:A:1:2"]["modules"][0]["label"] = "X < Y & Z"
        folder = self.root / "charts"
        design_chart.write_charts(folder, self.root, report, "en")
        self.assertTrue((folder / "other/1-12-D-tank.svg").exists())
        chart = ElementTree.parse(folder / "players/1-12-A-tank.svg").getroot()
        self.assertIn("+X < Y & Z", "".join(chart.itertext()))
        self.assertEqual(
            [element.text for element in chart if element.get("x") == "54.00"],
            ["#1", "#2", "#3"],
        )
        with self.assertRaises(ValueError):
            design_chart.chart(report, "../A", "tank", "A", "ru")

    @unittest.skipUnless(
        PARSER.with_name("hoi4-inspect" + PARSER.suffix).is_file(),
        "Build inspector to run",
    )
    def test_inspector_batch_matches_individual_queries(self):
        import struct

        def field(k, n):
            key = struct.pack("<HH", 15, len(k)) + k.encode() + struct.pack("<H", 1)
            if isinstance(n, int):
                return key + struct.pack("<Hi", 12, n)
            return key + struct.pack("<H", 3) + n + struct.pack("<H", 4)

        file = self.root / "s.hoi4"
        tokens = self.root / "tokens.tsv"
        tokens.write_text("1\tzero\n")
        file.write_bytes(
            b"HOI4bin"
            + field(
                "a",
                field("b", field("c", 4) + field("c", 7)) + field("d", field("c", 5)),
            )
        )
        tool = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
        queries = {
            "a": (1, 100),
            "a/*/c": (1, 100),
            "a/b/c": (2, 1),
            "a/b": (1, 2),
            "missing": (1, 1),
        }
        parts = design_equipment._inspect(tool, file, tokens, queries)
        self.assertEqual(parts["missing"], "")
        self.assertIn("7", parts["a/*/c"])
        for key, (depth, limit) in queries.items():
            exp = subprocess.run(
                [
                    tool,
                    file,
                    key,
                    "--tokens",
                    tokens,
                    "--depth",
                    str(depth),
                    "--limit",
                    str(limit),
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            self.assertEqual(parts[key], exp.stdout)
