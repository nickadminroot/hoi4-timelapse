"""Synthetic designer data only. No installation, saves or parser required."""

import gzip
import json
import sqlite3
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.design_equipment import (
    _comparison,
    _levels,
    _price,
    _Quote,
    _selected_saves,
    _selection,
    _stats,
    enrich,
)
from replay.design_equipment_profile import Profile, layout, profile
from replay.rules import _Token, rules
from replay.saves import Saves


def write(root, name, text):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


_GUI = """guiTypes = {
    @right = 99
    window = {
        @bottom = 208
        positionType = { name = pos_custom_module_slot_window_0 position = { x = @right y = 10 } }
        positionType = { name = pos_custom_module_slot_window_1 position = { x = 11 y = 10 } }
        positionType = { name = pos_fixed_module_slot_window_0 position = { x = 11 y = @bottom } }
    }
}"""
_LINE = """military_lines = {
    id = { id = 43 } cost = 9.25 equipment_variant_index = { id = 17 }
}"""
_DESIGN = """variant_1 = {
    id = { id = 17 } parent_id = { id = 11 } creator = "CCC"
    modules = { fixed_main = "kit" aux_2 = "kit" }
    upgrades = { upgrades = { { "power" 0 } { "shield" 4 } } }
}"""


class Designer(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.game = self.root / "game"
        self.mod = self.root / "mod"
        (self.game / "map").mkdir(parents=True)
        write(self.game, "launcher-settings.json", '{"version":"1"}')
        write(self.mod, "descriptor.mod", 'name="test" version="1"')
        write(
            self.game,
            "common/units/equipment/base.txt",
            """
          equipments = {
            frame = { is_archetype = yes armor_value = 10 build_cost_ic = 5
                module_slots = { fixed_main = { required = yes } unused = { required = no } } }
            frame_1 = { archetype = frame maximum_speed = 6 module_slots = {
                fixed_main = inherit aux_1 = { required = no } aux_2 = aux_1 } }
            frame_2 = { archetype = frame module_slots = inherit }
          }""",
        )
        write(
            self.mod,
            "common/units/equipment/x.txt",
            """
          duplicate_archetypes = { variant = { archetype = frame type = armor
            for_each = { armor_value = { set = 15 } } } }""",
        )
        modules = "common/units/equipment/modules/kit.txt"
        write(
            self.game,
            modules,
            "equipment_modules = { kit = { add_stats = { soft_attack = 888 } } }",
        )
        write(
            self.mod,
            modules,
            """
          @bonus = 3
          equipment_modules = { kit = {
            add_stats = { soft_attack = @bonus build_cost_ic = 1 }
            multiply_stats = { soft_attack = .1 }
            mission_type_stats = { add_stats = { soft_attack = 999 } }
          } }""",
        )
        write(
            self.mod,
            "common/units/equipment/upgrades/u.txt",
            """
          upgrades = { shield = { add_stats = { armor_value = 2 build_cost_ic = .25 } } }""",
        )
        write(self.game, "interface/tank_designer_view.gui", "guiTypes = {}")
        write(self.mod, "interface/tank_designer_view.gui", _GUI)
        write(
            self.mod,
            "localisation/english/slots_l_english.yml",
            """l_english:
            EQ_MOD_SLOT_aux_1_TITLE: "Fittings"
            shield: "Armour"
            power: "Power"
        """,
        )
        balance = rules(self.game, [self.mod])
        self.meta = {
            "game": str(self.game),
            "mods": [str(self.mod)],
            "fingerprint": balance["fingerprint"],
        }
        write(self.root, "campaign.json", json.dumps(self.meta))
        with gzip.open(self.root / "rules.gz", "wt") as output:
            json.dump(balance, output)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE frames(frame, run);
            INSERT INTO frames VALUES (1,1),(2,1),(3,1),(4,2);
            CREATE TABLE designs(model,revision,type,parent);
            INSERT INTO designs VALUES (17,5,'variant_1',11);
            CREATE TABLE models(frame,model,revision);
            INSERT INTO models VALUES (1,17,5),(2,17,5),(3,17,6),(4,17,5);
            CREATE TABLE production(frame,tag,kind,model,line,active,speed,cost,conversion,repair);
            INSERT INTO production VALUES (1,'AAA','M',17,42,1,1,11,0,0),
               (2,'AAA','M',17,40,1,1,4,1,0),(2,'AAA','M',17,41,1,1,5,0,1),
               (2,'CCC','M',17,42,1,1,25,0,0),(2,'AAA','M',17,43,1,1,9.25,0,0),
               (3,'AAA','M',17,44,1,1,12,0,0),(4,'AAA','M',17,45,1,1,13,0,0);
        """)
        self.stage = {
            "model": 17,
            "creator": "CCC",
            "revision": 5,
            "first": 2,
            "last": 3,
            "modules": [
                {"slot": slot, "type": "kit", "label": "Kit", "slotLabel": "Installed"}
                for slot in ("aux_2", "fixed_main")
            ],
        }
        self.designs = {
            "series": [
                {"kind": "tank", "id": "shown", "tag": "AAA", "stages": [self.stage]},
                {"kind": "tank", "id": "other", "tag": "CCC", "stages": [{}]},
                {"kind": "division", "id": "division", "tag": "AAA", "stages": [{}]},
            ],
            "picks": ["shown", "division"],
        }
        self.film = {"language": "en", "finale": [{"compare": "designs"}]}

    def test_mod_gui_duplicate_slots_upgrades_and_confirmed_price(self):
        path = "countries/AAA/production/military_lines"
        records = {(2, path): _LINE, (2, "equipments/variant_1"): _DESIGN}
        with patch("replay.design_equipment._recover", return_value=records) as helper:
            enrich(self.db, self.designs, self.root, self.film)
            self.assertEqual(
                helper.call_args.args[3], {2: {path, "equipments/variant_1"}}
            )
        self.assertEqual(
            [(c["slot"], c["row"], c["col"], c["type"]) for c in self.stage["slots"]],
            [
                ("aux_2", 0, 0, "kit"),
                ("aux_1", 0, 1, None),
                ("fixed_main", 1, 0, "kit"),
            ],
        )
        self.assertEqual(self.stage["slots"][1]["slotLabel"], "Fittings")
        self.assertEqual(
            [(u["label"], u["level"]) for u in self.stage["upgrades"]],
            [("Power", 0), ("Armour", 4)],
        )
        stats = {s["key"]: (s["value"], s["source"]) for s in self.stage["stats"]}
        self.assertEqual(
            stats,
            {
                "build_cost_ic": (9.25, "line"),
                "maximum_speed": (6, "base"),
                "armor_value": (23, "base"),
                "soft_attack": (7.2, "base"),
            },
        )

    def test_conversion_is_not_unit_cost(self):
        path = "countries/AAA/production/military_lines"
        for flag in ("is_converting", "converting", "is_refitting", "is_repairing"):
            line = _LINE.replace("cost =", f"{flag} = 1 cost =")
            self.assertIsNone(_price({(2, path): line}, _Quote(2, path, 43, 9.25), 17))
        with patch(
            "replay.design_equipment._recover",
            return_value={(2, "equipments/variant_1"): _DESIGN},
        ):
            enrich(self.db, self.designs, self.root, self.film)
        self.assertEqual(
            (self.stage["stats"][0]["source"], self.stage["stats"][0]["value"]),
            ("base", 8),
        )

    def test_rejects_wrong_equipment_and_incomplete_levels(self):
        for bad in (
            'creator = "CCC"',
            "id = 11",
            "id = 17",
            'fixed_main = "kit"',
            '"shield" 4',
        ):
            self.assertFalse(
                _levels(_DESIGN.replace(bad, "invalid"), "variant_1", self.stage, 11)
            )

    def test_filter_and_identity(self):
        self.film["finale"] = [
            {"compare": "designs", "series": []},
            {"compare": "economy"},
        ]
        self.assertFalse(list(_selection(self.db, self.designs, self.film)))
        self.film["finale"] += [{"compare": "designs", "series": ["shown"]}] * 2
        self.assertEqual(len(list(_selection(self.db, self.designs, self.film))), 1)
        self.stage["last"] = 4
        self.assertFalse(list(_selection(self.db, self.designs, self.film)))
        self.stage["first"] = self.stage["last"] = 3
        self.assertFalse(list(_selection(self.db, self.designs, self.film)))

    def test_missing_slot_data_is_not_an_empty_grid(self):
        data = profile(self.root, self.meta, {"tank"}, self.root)
        _, slots = data.chassis("frame_2")
        self.assertEqual(slots, {"fixed_main": True, "unused": False})
        self.assertFalse(layout(slots, data.positions["tank"], [], None))
        self.assertFalse(
            layout(slots, data.positions["tank"], self.stage["modules"], None)
        )
        self.assertFalse(layout(slots, {}, self.stage["modules"][1:], None))

    def test_changed_profile_does_not_substitute_new_stats(self):
        write(self.mod, "common/units/equipment/x.txt", "equipments = {}")
        enrich(self.db, self.designs, self.root, self.film)
        for key in ("stats", "slots", "upgrades"):
            self.assertNotIn(key, self.stage)

    def test_agility_and_unsupported_values(self):
        attrs = {
            key: _Token(str(n), 1)
            for key, n in {"weight": 7, "air_agility": 20, "air_defence": 4}.items()
        }
        data = Profile(
            modules={
                "motor": {
                    "add_stats": {"thrust": 11, "air_defence": -4, "air_attack": None}
                }
            }
        )
        modules = [{"type": "motor"}]
        values = _stats("air", attrs, modules, {}, data, 0.25, None, False)
        self.assertEqual(
            {s["key"]: s["value"] for s in values},
            {"weight": 7, "air_agility": 21, "thrust": 11, "air_defence": 0},
        )
        self.assertFalse(
            _stats("air", attrs, [{"type": "invalid"}], {}, data, 0.25, None, False)
        )
        self.assertNotIn(
            "air_agility",
            [
                s["key"]
                for s in _stats("air", attrs, modules, {}, data, None, None, False)
            ],
        )

    def test_ship_zero_and_missing_weapon_are_distinct(self):
        attrs = {
            key: _Token(str(n), 1)
            for key, n in {
                "naval_speed": 15,
                "torpedo_attack": 0,
                "hg_attack": 0,
            }.items()
        }
        data = Profile(
            modules={
                "launcher": {
                    "add_stats": {"torpedo_attack": 8},
                    "multiply_stats": {"naval_speed": -0.2},
                }
            }
        )
        modules = [{"type": "launcher"}] * 2
        stages = [
            {"stats": _stats("ship", attrs, m, {}, data, None, None, True)}
            for m in (modules, [])
        ]
        _comparison({"kind": "ship", "stages": stages})
        self.assertEqual(
            [{s["key"]: s["value"] for s in st["stats"]} for st in stages],
            [
                {"naval_speed": 9, "torpedo_attack": 16},
                {"naval_speed": 15, "torpedo_attack": 0},
            ],
        )

    def test_newer_live_gui_is_not_historical_evidence(self):
        meta = self.meta | {"created": "2000-01-01T00:00:00+00:00"}
        data = profile(self.root, meta, {"tank"}, self.root)
        self.assertFalse(data.positions["tank"])
        self.assertTrue(data.chassis("variant_1")[1])

    def test_pinned_profile_does_not_mix_with_newer_mod(self):
        from replay.profiles import capture

        tokens = self.root / "synthetic-table"
        tokens.write_bytes(b"synthetic")
        archived = capture(
            self.root, self.game, [self.mod], tokens, self.meta["fingerprint"]
        )
        write(self.mod, "common/units/equipment/x.txt", "equipments = {}")
        data = profile(self.root, self.meta | archived, {"tank"}, self.root / "restore")
        self.assertIn("variant_1", data.models)
        self.assertEqual(data.tokens.read_bytes(), b"synthetic")
        self.assertFalse(data.positions["tank"])
        self.assertEqual(data.upgrades["shield"]["add_stats"]["armor_value"], 2)

    def test_originals_and_published_pack_validate_save_hash(self):
        source = self.root / "saves"
        database = self.root / "campaign.sqlite"
        raw = [b"one", b"two"]
        db = sqlite3.connect(database)
        self.addCleanup(db.close)
        db.execute("CREATE TABLE frames(frame,bytes,sha256)")
        for i, data in enumerate(raw, 1):
            write(source, f"{i}.hoi4", data.decode())
            db.execute(
                "INSERT INTO frames VALUES(?,?,?)",
                (i, len(data), sha256(data).hexdigest()),
            )
        db.commit()
        self.assertEqual(list(_selected_saves(self.root, source, {2})), [(2, b"two")])
        write(source, "2.hoi4", "bad")
        with self.assertRaises(ValueError):
            list(_selected_saves(self.root, source, {2}))
        write(source, "2.hoi4", "two")
        Saves(source, database, self.root).prepare()
        self.assertEqual(
            list(_selected_saves(self.root, source / "gone", {2})), [(2, b"two")]
        )
