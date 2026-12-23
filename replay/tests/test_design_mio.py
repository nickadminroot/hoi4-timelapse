"""Synthetic inspector records and one optional end-to-end binary fixture."""

import sqlite3
import struct
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.design_mio import PARSER, Effects

_TEAM = "design_team = { id = 21 type = 8 }"
_GUN = """gun = {
    id = { id = 7 type = 9 } creator = "BBB" parent_id = { id = 3 type = 9 }
    modules = { main = "barrel" }
    design_team = { id = 21 type = 8 }
    design_team_bonus = { soft_attack = 0.03500 build_cost_ic = -0.05000 }
    number_of_design_team_traits = 2
}"""
_RIFLE = """rifle = {
    id = { id = 4 type = 9 } creator = "AAA"
    design_team = { id = 21 type = 8 }
    design_team_bonus = { soft_attack = 0.12500 defense = -0.10000 }
}"""


class DesignTeam(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE models(frame,model,revision);
            CREATE TABLE designs(revision,model,parent,type,creator);
            CREATE TABLE modules(revision,slot,module);
            INSERT INTO designs VALUES
                (10,7,3,'gun','BBB'),(11,4,NULL,'rifle','AAA'),(12,7,3,'gun','BBB');
            INSERT INTO models VALUES (1,7,10),(1,4,11),(2,7,12),(2,4,11);
            INSERT INTO modules VALUES (10,'main','barrel'),(12,'main','shell');
            PRAGMA query_only = ON;
        """)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tokens = Path(tmp.name) / "names.tsv"
        self.tokens.write_text("9999\tunused\n")
        self.mio = Effects(db, [], self.tokens)

    def inspect(self, text, frame=1, revisions=None):
        with patch("replay.design_mio.subprocess.run") as call:
            call.return_value.stdout = text
            result = self.mio.at(frame, "AAA", b"snapshot", revisions or {10, 11, 12})
            if call.called:
                args = call.call_args.args[0]
                self.assertEqual(args[args.index("--tokens") + 1], self.tokens)
                self.assertFalse(Path(args[1]).exists())
        return result

    def test_foreign_stock_and_local_model_share_team_but_not_upgrades(self):
        self.assertEqual(
            self.inspect(_GUN + _RIFLE),
            {
                10: [
                    {
                        "source": "mio:8:21",
                        "stats": {"soft_attack": 0.035, "build_cost_ic": -0.05},
                    }
                ],
                11: [
                    {
                        "source": "mio:8:21",
                        "stats": {"soft_attack": 0.125, "defense": -0.1},
                    }
                ],
            },
        )
        self.assertEqual(set(self.inspect(_GUN + _RIFLE, revisions={10})), {10})

    def test_sibling_on_same_chassis_and_production_bonuses_are_not_inherited(self):
        sibling = _GUN.replace("id = 7", "id = 8").replace("0.03500", "0.2")
        model = _GUN.replace(
            "number_of_design_team_traits = 2",
            "production_bonus = { production_cost_factor = -0.3 }",
        )
        self.assertEqual(
            self.inspect(sibling + model, revisions={10}), self.inspect(_GUN)
        )
        self.assertEqual(
            self.inspect(model + sibling, revisions={10}), self.inspect(_GUN)
        )

    def test_rollback_and_changed_team_bonus_with_unchanged_revision(self):
        newer = _GUN.replace("barrel", "shell") + _RIFLE.replace("0.125", "0.35")
        current = self.inspect(newer, frame=2)
        self.assertEqual(set(current), {11, 12})
        self.assertEqual(current[11][0]["stats"]["soft_attack"], 0.35)
        earlier = self.inspect(_GUN + _RIFLE, frame=1)
        self.assertEqual(earlier[11][0]["stats"]["soft_attack"], 0.125)
        self.assertFalse(self.inspect(newer, frame=2, revisions={10}))
        self.assertFalse(self.inspect(_GUN, frame=2))

    def test_unconfirmed_team_production_and_malformed_values(self):
        for text in (
            "",
            _GUN + _GUN,
            _GUN.replace('"BBB"', '"AAA"'),
            _GUN.replace("id = 3", "id = 6"),
            _GUN.replace(_TEAM, ""),
            _GUN.replace("id = 21", "id = 0"),
            _GUN.replace("design_team =", "industrial_manufacturer ="),
            _GUN.replace("design_team_bonus", "production_bonus"),
            _GUN.replace("soft_attack", "build_cost_ic"),
            _GUN.replace("soft_attack", "production_cost_factor").replace(
                "-0.05000", "unknown"
            ),
        ):
            with self.subTest(text=text):
                self.assertEqual(self.inspect(text), {})

    def test_unavailable_original_or_reader(self):
        with patch(
            "replay.design_mio.subprocess.run", side_effect=FileNotFoundError
        ) as call:
            self.assertEqual(self.mio.at(1, "AAA", b"", {10}), {})
            self.assertEqual(self.mio.at(1, "AAA", b"snapshot", set()), {})
            call.assert_not_called()
            self.assertEqual(self.mio.at(1, "AAA", b"snapshot", {10}), {})
            call.side_effect = subprocess.CalledProcessError(1, "inspect")
            self.assertEqual(self.mio.at(1, "AAA", b"invalid", {10}), {})

    @unittest.skipUnless(
        PARSER.with_name("hoi4-inspect" + PARSER.suffix).is_file(),
        "build inspector first",
    )
    def test_real_inspector_on_synthetic_binary(self):
        def text(value):
            return struct.pack("<HH", 15, len(value)) + value.encode()

        def field(name, value):
            key = text(name) + struct.pack("<H", 1)
            if isinstance(value, int):
                return key + struct.pack("<Hi", 12, value)
            if isinstance(value, float):
                return key + struct.pack("<Hq", 13, round(value * 100000))
            if isinstance(value, str):
                return key + text(value)
            return key + struct.pack("<H", 3) + value + struct.pack("<H", 4)

        model = (
            field("id", field("id", 4) + field("type", 9))
            + field("creator", "AAA")
            + field("design_team", field("id", 21) + field("type", 8))
        )
        production = field("production_bonus", field("production_cost_factor", -0.5))
        bonus = field("design_team_bonus", field("defense", -0.03755))
        save = b"HOI4bin" + field(
            "equipments", field("rifle", model + production + bonus)
        )
        self.assertEqual(
            self.mio.at(1, "AAA", save, {11}),
            {11: [{"source": "mio:8:21", "stats": {"defense": -0.03755}}]},
        )
