"""Synthetic saves, a rollback at the same date, and a modded designer."""

import gzip
import json
import sqlite3
import struct
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import patch

from replay import design_grid, library, profiles, saves


def _field(name, value):
    # Use literal text keys and ordinary binary value types, no game dictionary.
    key = struct.pack("<HH", 15, len(name)) + name.encode() + struct.pack("<H", 1)
    if isinstance(value, int):
        return key + struct.pack("<Hi", 12, value)
    return key + struct.pack("<H", 3) + value + struct.pack("<H", 4)


def _save(first):
    def cell(typ, x, y):
        return _field(typ, _field("y", y) + _field("x", x))

    battalions = _field("regiments", cell("foot", 2, 1) + cell("foot", 0, 0))
    groups = battalions + _field("support", cell("bridge", 1, 0))
    if first:
        groups += _field("regimental_support", cell("guns", 2, 0))
    army = _field("division_template", groups + _field("id", 5))
    hq = _field(
        "division_template",
        _field("id", 6)
        + _field("regiments", cell("foot", 0, 3))
        + _field("is_army_hq", 1),
    )
    return b"HOI4bin" + _field("division_templates", army + hq)


def _rules():
    def unit(count, hp, width, supply):
        return {
            "need": {"rifles": count},
            "max_strength": hp,
            "combat_width": width,
            "supply_consumption": supply,
        }

    return {
        "fingerprint": "synthetic",
        "defines": {
            "NDefines.NMilitary.MAX_" + name + "_" + dim: {"value": size}
            for name, w, h in [
                ("DIVISION_BRIGADE", 3, 2),
                ("DIVISION_SUPPORT", 2, 2),
                ("HQ_BATTALION", 1, 4),
                ("HQ_SUPPORT", 1, 4),
                ("HQ_REGIMENTAL_SUPPORT", 0, 0),
                ("REGIMENTAL_SUPPORT", 3, 1),
            ]
            for dim, size in [("WIDTH", w), ("HEIGHT", h)]
        },
        "sub_units": {
            "foot": unit(10, 4, 2, 0.2),
            "bridge": unit(2, 1, 0, 0.1),
            "guns": unit(2, 1, 0, 0.2)
            | {"supply_consumption_factor": -0.2, "soft_attack": -0.5},
        },
        "equipment": {
            "old": {
                "archetype": "rifles",
                "cost_kind": "base",
                "cost": 2,
                "stats": {
                    "soft_attack": 10,
                    "hard_attack": 2,
                    "defense": 3,
                    "breakthrough": 4,
                },
            },
            "new": {
                "archetype": "rifles",
                "cost_kind": "frame",
                "cost": 12,
                "stats": {"soft_attack": 100},
            },
        },
        "equipment_modules": {"barrel": {"add_stats": {"soft_attack": 3}}},
    }


def _stage(frame):
    return {
        "first": frame,
        "from": "day",
        "revision": 8,
        "model": 5,
        "line": [{"type": "foot", "label": "Foot", "count": 2}],
        "support": [{"type": "bridge", "label": "Bridge", "count": 1}],
    }


class Designer(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.recording = self.root / "recording"
        self.recording.mkdir()
        self.db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript(
            (Path(__file__).resolve().parents[2] / "parser/schema.sql").read_text()
        )
        for i in (1, 2):
            data = _save(i == 1)
            (self.recording / f"{i}.hoi4").write_bytes(data)
            self.db.execute(
                "INSERT INTO frames(frame,run,date,bytes,sha256) VALUES (?,?,'day',?,?)",
                (i, i, len(data), sha256(data).hexdigest()),
            )
        self.db.executescript("""
            INSERT INTO division_templates VALUES (1,5,8),(2,5,8);
            INSERT INTO division_ids VALUES (1,3,1),(2,3,2),(3,4,2),(4,3,4);
            INSERT INTO land_participants VALUES
                (1,9,1,3,1),(1,10,1,3,1),(1,9,1,3,2),(1,9,0,3,4),(2,9,0,3,1);
            INSERT INTO units(frame,unit,kind,tag,template,people,required,strength,organisation)
                VALUES (1,1,'D','A',5,90,100,16,30),(1,2,'D','A',5,50,100,10,50),
                       (1,3,'D','A',5,300,400,16,50),(1,4,'D','B',5,200,300,16,50),
                       (2,1,'D','A',5,80,85,12,0);
            INSERT INTO designs(revision,model,type,creator) VALUES (1,7,'old','A'),(2,7,'new','A');
            INSERT INTO modules VALUES (2,'main','barrel');
            INSERT INTO models VALUES (1,7,1),(2,7,2);
            INSERT INTO stock VALUES (1,'D',1,1,7,2400000),(1,'D',2,1,7,600000),(2,'D',1,1,7,2200000);
            INSERT INTO production(frame,model,tag,kind,cost,conversion,repair,line)
                VALUES (1,7,'A','M',3,0,0,1),(2,7,'A','M',1,1,0,1);
        """)
        self.first, self.second = _stage(1), _stage(2)
        self.designs = {
            "picks": ["before"],
            "series": [
                {
                    "id": "before",
                    "tag": "A",
                    "kind": "division",
                    "side": "F:A",
                    "stages": [self.first],
                },
                {
                    "id": "after",
                    "tag": "A",
                    "kind": "division",
                    "side": "F:B",
                    "stages": [self.second],
                },
                {"id": "other", "tag": "A", "kind": "division", "stages": [{}]},
                {"id": "tank", "tag": "A", "kind": "tank", "stages": [{}]},
            ],
        }
        self.film = {
            "language": "en",
            "finale": [
                {"compare": "designs", "series": ["tank", "after"]},
                {"compare": "designs"},
                {"compare": "other", "series": ["other"]},
            ],
        }

    def archived_profile(self, rules):
        game = self.root / "game"
        loc = game / "localisation"
        loc.mkdir(parents=True)
        for language, label in [("english", "Guns"), ("russian", "Орудия")]:
            (loc / f"test_l_{language}.yml").write_text(
                f'l_{language}:\n guns: "{label}"\n'
            )
        tokens = self.root / "fake.tsv"
        tokens.write_text("0\tunused\n")
        archive = self.root / "profile/temp.tar.zst"
        archive.parent.mkdir()
        profiles._write(archive, game, tokens, set())
        digest = profiles._hash(archive)
        archive.rename(archive.with_name(digest + ".tar.zst"))
        (self.root / "campaign.json").write_text(
            json.dumps(
                {"mods": [], "profileArchives": [digest], "fingerprint": "synthetic"}
            )
        )
        (self.root / "rules.gz").write_bytes(gzip.compress(json.dumps(rules).encode()))

    def enrich(self):
        design_grid.enrich(self.db, self.designs, self.root, self.film)

    def test_no_original_keeps_only_confirmed_battle_values(self):
        self.film["finale"] = [{"compare": "designs", "series": []}]
        self.enrich()
        self.assertNotIn("formation", self.first)
        self.film["finale"] = [{"compare": "designs"}]
        self.enrich()
        self.assertNotIn("formation", self.second)
        observation = self.first["formation"]
        self.assertIsNone(observation["grid"])
        self.assertEqual(observation["divisions"], 2)
        stats = observation["stats"]
        self.assertEqual(
            (
                stats["people"],
                stats["manpower"],
                stats["strength"],
                stats["organisation"],
            ),
            (70, 100, 13, 40),
        )
        self.assertIsNone(stats["softAttack"])
        self.assertIsNone(stats["width"])
        self.first["revision"] += 1
        self.enrich()
        self.assertNotIn("formation", self.first)

    @unittest.skipUnless(
        library.PARSER.is_file(), "build hoi4-parse for binary integration"
    )
    def test_actual_parser_preserves_holes_and_support_and_prices_at_this_date(self):
        self.archived_profile(_rules())
        cells = design_grid._cells(_save(True), self.root / "fake.tsv", {6})
        staff = {
            "line": [{"type": "foot", "label": "Guard", "count": 1}],
            "support": [],
        }
        hq = design_grid._grid(_rules(), staff, cells[6], str)
        self.assertEqual((hq["line"]["width"], hq["line"]["height"]), (1, 4))
        self.assertEqual(hq["line"]["cells"][0]["y"], 3)
        self.assertIsNone(hq["regimental"])
        self.db.execute("PRAGMA query_only = ON")
        self.enrich()
        grid = self.first["formation"]["grid"]
        self.assertEqual(
            [(c["x"], c["y"]) for c in grid["line"]["cells"]], [(2, 1), (0, 0)]
        )
        self.assertEqual(grid["support"]["width"], 2)
        self.assertEqual(grid["support"]["cells"][0]["x"], 1)
        self.assertEqual(
            grid["regimental"]["cells"],
            [{"type": "guns", "label": "Guns", "x": 2, "y": 0}],
        )
        self.assertEqual(self.second["formation"]["grid"]["regimental"]["cells"], [])
        # Two fighters with 24/24 and 6/24 guns. Supply and soft attack
        # include the regimental modifiers. One design costs 3 IC, not 2.
        self.assertEqual(
            self.first["formation"]["stats"],
            {
                "width": 4,
                "hp": 10,
                "supply": 0.56,
                "ic": 45,
                "softAttack": 21.875,
                "hardAttack": 5,
                "defense": 7.5,
                "breakthrough": 10,
                "airAttack": 0,
                "people": 70,
                "manpower": 100,
                "strength": 13,
                "organisation": 40,
            },
        )
        other = self.second["formation"]["stats"]
        self.assertEqual((other["hp"], other["softAttack"]), (9, 309))
        self.assertIsNone(other["ic"])  # Only a conversion and a bare chassis price.
        self.assertIsNone(other["organisation"])
        self.assertFalse((self.root / "saves.pack").exists())

    @unittest.skipUnless(
        library.PARSER.is_file(), "build hoi4-parse for binary integration"
    )
    def test_pack_without_originals_missing_module_and_russian(self):
        rules = _rules()
        rules["equipment_modules"].clear()
        self.archived_profile(rules)
        saves.Saves(self.recording, self.root / "campaign.sqlite", self.root).prepare()
        self.recording.rename(self.root / "moved")
        self.film["language"] = "ru"
        self.enrich()
        self.assertEqual(
            self.first["formation"]["grid"]["regimental"]["cells"][0]["label"], "Орудия"
        )
        self.assertIsNone(self.second["formation"]["stats"]["softAttack"])
        self.assertEqual(self.second["formation"]["stats"]["width"], 4)

    @unittest.skipUnless(
        library.PARSER.is_file(), "build hoi4-parse for binary integration"
    )
    def test_missing_stat_and_nonmatching_stock_do_not_become_zero(self):
        profile = _rules()
        del profile["sub_units"]["bridge"]["combat_width"]
        profile["equipment"]["old"]["archetype"] = "obsolete"
        self.archived_profile(profile)
        self.enrich()
        stats = self.first["formation"]["stats"]
        self.assertIsNone(stats["width"])
        self.assertIsNone(stats["softAttack"])
        self.assertIsNone(stats["airAttack"])
        self.assertEqual(stats["ic"], 45)
        self.assertEqual(stats["hp"], 10)

    def test_bad_hash_fails_before_parser(self):
        (self.recording / "1.hoi4").write_bytes(b"bad data")
        with self.assertRaisesRegex(ValueError, "mismatch for frame 1"):
            list(design_grid._originals(self.db, self.root, self.recording, {1, 2}))

    def test_bad_positions_or_wrong_counts_are_never_guessed(self):
        cells = {
            "regiments": [("foot", 0, 0), ("foot", 1, 1)],
            "support": [("bridge", 1, 1)],
        }
        for typ, x, y in [
            ("foot", 0, 0),
            ("foot", 3, 1),
            ("foot", 1, -1),
            ("wrong", 1, 0),
        ]:
            broken = cells | {"regiments": [("foot", 0, 0), (typ, x, y)]}
            self.assertIsNone(design_grid._grid(_rules(), self.first, broken, str))
        grid = design_grid._grid({}, self.first, cells, str)
        self.assertIsNone(grid["line"]["width"])
        self.assertIsNone(grid["regimental"])

    def test_different_live_mod_never_supplies_labels_or_rules(self):
        (self.root / "campaign.json").write_text(
            json.dumps({"game": "other", "fingerprint": "older"})
        )
        with (
            patch.object(library, "profile_paths", return_value=(self.root, [])),
            patch.object(design_grid, "rules", return_value=_rules()),
            patch.object(design_grid, "_cells") as parse,
        ):
            self.enrich()
            parse.assert_not_called()
        self.assertIsNone(self.first["formation"]["grid"])
