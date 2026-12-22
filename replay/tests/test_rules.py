"""Synthetic fixtures always run. Set GAME for read-only integration checks."""

import json
import os
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path

from replay.rules import rules

DEFINES = "common/defines/"
EQUIP = "common/units/equipment/"
SPEED = "NDefines.NProduction.BASE_FACTORY_SPEED_MIL"


def write(root, source, text):
    path = root / source
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


class RulesTest(unittest.TestCase):
    def test_battalions_and_modules_use_effective_layer_and_constants(self):
        unit = "common/units/armor.txt"
        write(self.game, unit, "sub_units = { old = { combat_width = 1 } }")
        write(
            self.a,
            unit,
            "@n = 8 sub_units = { cars = { need = { truck = @n } soft_attack = -0.2 } }",
        )
        write(
            self.a,
            EQUIP + "modules/guns.txt",
            "equipment_modules = { gun = { add_stats = { hard_attack = 9 } } }",
        )
        data = rules(self.game, [self.a])
        self.assertEqual(
            data["sub_units"], {"cars": {"need": {"truck": 8}, "soft_attack": -0.2}}
        )
        self.assertEqual(
            data["equipment_modules"]["gun"]["add_stats"]["hard_attack"], 9
        )

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.game, self.a, self.b = (
            Path(temp.name) / n for n in ("game", "first", "last")
        )
        write(self.game, "launcher-settings.json", '{"rawVersion":"1.3.5"}')
        write(
            self.a,
            "descriptor.mod",
            '\ufeffname="Мод #1"\nversion="v3"\nsupported_version="1.3.*"',
        )
        write(
            self.b,
            "descriptor.mod",
            'name="Второй" # replace_path="common/defines"\nversion="v4"',
        )
        write(
            self.game,
            DEFINES + "00_defines.lua",
            """\ufeffNDefines = {
            NProduction = {
                BASE_FACTORY_SPEED_MIL = 3.5, -- { a misleading bracket
                SERIES = { 0, -1, .2, 3e-5, },
                DATE = "1936.1.1 -- (", FLAG = false,
            },
            NArmy = { TEST = 42 },
        }""",
        )
        write(
            self.game,
            EQUIP + "base.txt",
            """equipments = {
            gun = { is_archetype = yes type = { artillery infantry }
               build_cost_ic = 3.5 defense = 9 resources = { steel = 2 } }
            gun_1 = { archetype = gun build_cost_ic = 10 }
            gun_2 = { archetype = gun parent = gun_1 year = 1939
                default = { build_cost_ic = 999 } }
        }""",
        )

    def test_assignments_and_array_indices(self):
        source = DEFINES + "balance.lua"
        write(
            self.a,
            source,
            """--[=[ } NDefines.NArmy.TEST = 10 ]=]
            NDefines.NProduction.BASE_FACTORY_SPEED_MIL = (NDefines.NProduction.BASE_FACTORY_SPEED_MIL + .5) * 2
            NDefines["NProduction"].SERIES[2] = -2^2 + 3
            NDefines.NProduction.SERIES[3] = 3/4
            NDefines.NArmy.NEW = { 0x10, NDefines.NProduction.SERIES[3],
                                   -1.5E+2, 4 * 1.5 - 1, (10 % 3) }
            NDefines.NArmy.GROWTH = NDefines.NProduction.BASE_FACTORY_SPEED_MIL
                / 2 + 1
        """,
        )
        result = rules(self.game, [self.a])
        self.assertEqual(
            result["layers"][1],
            {
                "name": "Мод #1",
                "version": "v3",
                "layer": 1,
                "supported_version": "1.3.*",
                "replace_path": [],
            },
        )
        d = result["defines"]
        self.assertEqual(
            d[SPEED], {"value": 8, "base": 3.5, "source": source, "layer": 1, "line": 2}
        )
        self.assertEqual(d["NDefines.NArmy.NEW"]["value"], [16, 0.75, -150, 5, 1])
        self.assertNotIn("base", d["NDefines.NArmy.NEW"])
        self.assertEqual(d["NDefines.NArmy.GROWTH"]["value"], 5)
        self.assertEqual(d["NDefines.NArmy.TEST"]["value"], 42)
        series = d["NDefines.NProduction.SERIES"]
        self.assertEqual(series["base"], [0, -1, 0.2, 3e-5])
        self.assertEqual(series["value"], [0, -1, 0.75, 3e-5])
        self.assertNotIn("NDefines.NProduction.FLAG", d)
        self.assertNotIn("NDefines.NProduction.DATE", d)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)

    def test_static_locals_table_evaluation_and_sparse_arrays(self):
        write(
            self.a,
            DEFINES + "a.lua",
            """local factor = 1/2
             NDefines.NArmy = {
                ["TEST"] = NDefines.NArmy.TEST * factor,
                NEW = { [2] = 8, [1] = -1 },
                SPARSE = { [3] = 5 },
             }
             NDefines.NArmy.NEW[3] = 12""",
        )
        write(self.a, DEFINES + "b.lua", "NDefines.NArmy.OTHER = factor")
        result = rules(self.game, [self.a])
        d = result["defines"]
        self.assertEqual(d["NDefines.NArmy.TEST"]["value"], 21)
        self.assertEqual(d["NDefines.NArmy.NEW"]["value"], [-1, 8, 12])
        self.assertNotIn("NDefines.NArmy.SPARSE", d)
        self.assertNotIn("NDefines.NArmy.OTHER", d)
        self.assertNotIn("factor", d)

    def test_file_shadowing_and_load_order(self):
        write(self.a, DEFINES + "a.lua", f"{SPEED}=5\nNDefines.NArmy.ONLY_A=10")
        write(self.b, DEFINES + "a.lua", f"{SPEED}=6")
        ab = rules(self.game, [self.a, self.b])
        ba = rules(self.game, [self.b, self.a])
        self.assertNotEqual(ab["fingerprint"], ba["fingerprint"])
        self.assertEqual(ab["defines"][SPEED]["value"], 6)
        self.assertNotIn("NDefines.NArmy.ONLY_A", ab["defines"])
        self.assertEqual(ba["defines"][SPEED]["value"], 5)
        write(self.a, DEFINES + "z.lua", f"{SPEED} = {SPEED} + 1")
        self.assertEqual(
            rules(self.game, [self.a, self.b])["defines"][SPEED]["value"], 7
        )

    def test_replace_path_and_vanilla_comparison(self):
        write(self.a, DEFINES + "extra.lua", "NDefines.NArmy.EXTRA = 1")
        write(
            self.b,
            "descriptor.mod",
            '''name = "Patch #2"
            replace_path = "common/defines/" # discard both earlier layers
            replace_path = "common/units/equipment"
            supported_version="1.2.*"''',
        )
        write(self.b, DEFINES + "new.lua", f"{SPEED} = 4")
        write(
            self.b,
            EQUIP + "new.txt",
            """@price = 0.75
            equipments = { gun_2 = { build_cost_ic = @price } }""",
        )
        result = rules(self.game, [self.a, self.b])
        self.assertEqual(list(result["defines"]), [SPEED])
        self.assertEqual(result["defines"][SPEED]["base"], 3.5)
        self.assertEqual(list(result["equipment"]), ["gun_2"])
        gun = result["equipment"]["gun_2"]
        self.assertEqual((gun["cost"], gun["base_cost"], gun["layer"]), (0.75, 3.5, 2))
        self.assertIn("1.2.*", " ".join(result["warnings"]))
        write(self.b, "descriptor.mod", 'replace_path = "common"')
        self.assertIn(
            "NDefines.NArmy.EXTRA", rules(self.game, [self.a, self.b])["defines"]
        )

    def test_inherited_stat_sources_and_duplicate_archetypes(self):
        write(
            self.a,
            EQUIP + "tanks.txt",
            """equipments = {
            tank = { is_archetype = yes type = armor interface_category = interface_category_armor
                module_slots = { main = {} } build_cost_ic = 2 }
            tank_1 = { archetype = tank module_slots = inherit hardness = 0.7 }
            tank_2 = { archetype = tank parent = tank_1 module_slots = inherit build_cost_ic = 3 }
            ready = { archetype = tank module_slots = none build_cost_ic = 15 }
            legacy = { archetype = tank upgrades = { armor_upgrade } build_cost_ic = 18 }
            legacy_2 = { archetype = tank parent = legacy build_cost_ic = 19 }
        }""",
        )
        write(
            self.b,
            EQUIP + "x.txt",
            """duplicate_archetypes = {
            destroyer = { archetype = tank type = { armor anti_tank }
                for_each = { hardness = { set = 0.85 } } }
            only = { archetype = tank type = artillery only_duplicate_archetype = yes }
        }""",
        )
        equipment = rules(self.game, [self.a, self.b])["equipment"]
        gun = equipment["gun_2"]
        self.assertEqual(gun["cost"], 3.5)
        self.assertEqual(gun["stats"]["defense"], 9)
        self.assertEqual(gun["resources"], {"steel": 2})
        self.assertEqual(
            gun["cost_source"], {"source": EQUIP + "base.txt", "line": 3, "layer": 0}
        )
        self.assertEqual(gun["year"], 1939)
        self.assertEqual(gun["cost_kind"], "base")
        for name in ("ready", "legacy", "legacy_2"):
            self.assertFalse(equipment[name]["modular"], name)
        self.assertNotIn("only_1", equipment)
        derived = equipment["destroyer_1"]
        self.assertEqual(derived["role"], "anti_tank")
        self.assertEqual(derived["roles"], ["armor", "anti_tank"])
        self.assertEqual(derived["cost_kind"], "frame")
        self.assertEqual(derived["cost"], 2)
        self.assertEqual(derived["duplicate_of"], "tank_1")
        self.assertEqual(derived["layer"], 2)
        self.assertEqual(derived["cost_source"]["layer"], 1)
        self.assertEqual(derived["stats"]["hardness"], 0.85)
        self.assertEqual(equipment["destroyer_2"]["parent"], "destroyer_1")
        self.assertEqual(equipment["destroyer_2"]["cost"], 3)

    def test_no_code_execution_no_fallback_for_unknown_overrides(self):
        marker = self.game / "unsafe"
        write(
            self.a,
            DEFINES + "x.lua",
            f"""{SPEED}=os.execute("touch {marker}")
            NDefines.NArmy.ZERO = 7 / 0
            NDefines.NArmy.HUGE = 1e999
            NDefines.NArmy.OK = 0
            if true then NDefines.NArmy.TEST = 1 end""",
        )
        write(
            self.a,
            EQUIP + "uncertain.txt",
            """equipments = {
            unknown = { archetype = gun build_cost_ic = @not_defined }
        }""",
        )
        result = rules(self.game, [self.a])
        self.assertFalse(marker.exists())
        for key in (
            SPEED,
            "NDefines.NArmy.TEST",
            "NDefines.NArmy.HUGE",
            "NDefines.NArmy.ZERO",
        ):
            self.assertNotIn(key, result["defines"])
        self.assertEqual(result["defines"]["NDefines.NArmy.OK"]["value"], 0)
        self.assertIsNone(result["equipment"]["unknown"]["cost"])
        self.assertIn(SPEED, " ".join(result["warnings"]))
        json.dumps(result, allow_nan=False)

    def test_fingerprint_uses_contents_and_relative_paths(self):
        def digest():
            return rules(self.game, [self.a])["fingerprint"]

        previous = digest()
        self.assertRegex(previous, r"^[0-9a-f]{64}$")
        for source in (
            "map/provinces.bmp",
            "map/definition.csv",
            "history/states/7.txt",
            "common/units/infantry.txt",
            "localisation/russian/test.yml",
            DEFINES + "test.lua",
        ):
            path = write(self.a, source, "abc")
            before = digest()
            self.assertNotEqual(previous, before)
            mtime = path.stat().st_mtime_ns
            path.write_text("def")
            os.utime(path, ns=(mtime, mtime))
            previous = digest()
            self.assertNotEqual(previous, before)
        write(self.game, "history/states/7.txt", "shadowed")
        write(self.game, "gfx/test.dds", "ignored")
        write(self.game, "map/terrain/texture.dds", "ignored")
        self.assertEqual(previous, digest())
        self.a = self.a.rename(self.a.with_name("new_directory"))
        self.assertEqual(previous, digest())

    def test_table_replacement_and_canonical_names(self):
        write(
            self.game,
            DEFINES + "01_graphics.lua",
            """NDefines_Graphics = { NGraphics = { VALUE = 1 } }
          for k,v in pairs(NDefines_Graphics) do NDefines[k] = v end""",
        )
        write(
            self.a,
            DEFINES + "a.lua",
            """NDefines.NArmy = {}
            NDefines.NProduction = { NEW = 1 }
            NDefines.NGraphics.VALUE = 2""",
        )
        d = rules(self.game, [self.a])["defines"]
        self.assertEqual(
            set(d), {"NDefines.NGraphics.VALUE", "NDefines.NProduction.NEW"}
        )
        self.assertEqual(d["NDefines.NGraphics.VALUE"]["base"], 1)

    def test_missing_root(self):
        with self.assertRaises(NotADirectoryError):
            rules(self.game, [self.game / "nonexistent"])


@unittest.skipUnless(os.getenv("GAME"), "Set GAME to a local HOI4 installation")
class InstalledGameTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.game = Path(os.environ["GAME"])
        cls.data = rules(cls.game, [])

    def assert_number(self, root, location, key, expected):
        path = root / location["source"]
        line = path.read_text(encoding="utf-8-sig").splitlines()[location["line"] - 1]
        match = re.search(rf"{re.escape(key)}\s*=\s*([\d.]+)", line)
        self.assertIsNotNone(match, line)
        self.assertEqual(float(match[1]), expected)

    def test_vanilla(self):
        d = self.data["defines"]
        self.assertGreater(len(d), 2000)
        self.assert_number(
            self.game, d[SPEED], "BASE_FACTORY_SPEED_MIL", d[SPEED]["value"]
        )
        eq = self.data["equipment"]
        gun = eq["artillery_equipment_1"]
        self.assert_number(self.game, gun["cost_source"], "build_cost_ic", gun["cost"])
        self.assertEqual(gun["role"], "artillery")
        self.assertEqual(eq["medium_tank_artillery_chassis_1"]["cost_kind"], "frame")
        self.assertEqual(eq["small_plane_cas_airframe_1"]["role"], "cas")
        self.assertEqual(eq["fighter_equipment_1"]["cost_kind"], "base")
        self.assertEqual(eq["medium_tank_equipment_1"]["cost_kind"], "base")

    def test_workshop_mods(self):
        workshop = self.game.parents[1] / "workshop/content/394360"
        found = False
        for mod_id in ("3516496049", "2898278820"):
            root = workshop / mod_id
            if not root.is_dir():
                continue
            found = True
            with self.subTest(mod=mod_id):
                data = rules(self.game, [root])
                speed = data["defines"][SPEED]
                self.assertEqual(speed["layer"], 1)
                self.assert_number(root, speed, SPEED, speed["value"])
                self.assertEqual(speed["base"], self.data["defines"][SPEED]["value"])
                if mod_id == "3516496049":
                    gun = data["equipment"]["artillery_equipment_1"]
                    self.assertEqual(gun["cost_source"]["layer"], 1)
                    self.assert_number(
                        root, gun["cost_source"], "build_cost_ic", gun["cost"]
                    )
                    self.assertEqual(
                        gun["base_cost"],
                        self.data["equipment"]["artillery_equipment_1"]["cost"],
                    )
        if not found:
            self.skipTest("No local Horstorical or Commanders workshop mod")

    @unittest.skipUnless(os.getenv("OLD"), "Set OLD to a vanilla archive")
    def test_archive_equipment_ids(self):
        path = Path(os.environ["OLD"]) / "campaign.sqlite"
        db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        self.addCleanup(db.close)
        types = {row[0] for row in db.execute("SELECT DISTINCT type FROM designs")}
        self.assertTrue(types)
        self.assertFalse(types - self.data["equipment"].keys())
