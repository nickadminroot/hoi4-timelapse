"""Designer art fixtures use only generated solid-colour shapes."""

import base64
import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from replay.design_art import Designer, enrich

try:
    from PIL import Image
except ImportError:
    Image = None


class TestDesigner(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.game = Path(tmp.name) / "game"
        self.mod = Path(tmp.name) / "mod"
        for root in (self.game, self.mod):
            (root / "interface").mkdir(parents=True)
            (root / "gfx").mkdir()
        (self.game / "interface/test.gfx").write_text("""spriteTypes = {
          SpriteType = { name = "GFX_unit_test_icon_medium" texturefile = "gfx/strip .png" noOfFrames = 2 }
          spriteType = { name = GFX_EMI_test texturefile = "gfx/part.png" }
          spriteType = { name = GFX_TC_base texturefile = "gfx/model.png" }
          spriteType = { name = GFX_EMI_out texturefile = "gfx/../private.png" }
          spriteType = { name = GFX_EMI_path texturefile = "gfx/link.png" }
        }""")

    def test_sprite_source_is_bound_to_profile_and_date(self):
        source = self.game / "interface/test.gfx"
        os.utime(source, (123, 123))
        self.assertFalse(Designer([self.game], 122).sprites)
        self.assertEqual(
            Designer([self.game], 123).sprites["gfx_emi_test"]["texturefile"],
            "gfx/part.png",
        )
        (self.mod / "descriptor.mod").write_text('replace_path = "interface"\n')
        self.assertFalse(Designer([self.game, self.mod], None).sprites)

    @unittest.skipUnless(Image, "optional Pillow renderer")
    def test_first_frame_overrides_and_safe_paths(self):
        Image.new("RGBA", (6, 2), "red").save(self.game / "gfx/strip .png")
        Image.new("RGBA", (6, 2), "green").save(self.mod / "gfx/strip .png")
        Image.new("RGBA", (1, 1), "white").save(self.game / "private.png")
        (self.game / "gfx/link.png").symlink_to(self.game / "private.png")
        gui = Designer([self.game, self.mod], None)
        icon = gui.image("GFX_unit_test_icon_medium")
        self.assertEqual(icon.size, (3, 2))
        self.assertEqual(icon.getpixel((0, 0)), (0, 128, 0, 255))
        self.assertIsNone(gui.image("gfx_emi_out"))
        self.assertIsNone(gui.image("gfx_emi_path"))
        self.assertIsNone(gui.image("missing"))

    @unittest.skipUnless(Image, "optional Pillow renderer")
    def test_only_equipped_layers_and_selected_positions(self):
        Image.new("RGBA", (5, 3), "red").save(self.game / "gfx/model.png")
        Image.new("RGBA", (2, 1), "blue").save(self.game / "gfx/part.png")
        folder = self.game / "interface/equipmentdesigner/tanks"
        folder.mkdir(parents=True)
        (folder / "test.gui").write_text("""guiTypes = { containerWindowType = {
          name = "equipment_designer_frame_ABC"
          iconType = { name = "equipment_image" spriteType = "GFX_TC_base" }
          containerWindowType = { name = "module_slots"
            containerWindowType = { name = "slot"
              containerWindowType = { name = "turret" iconType = {
                 spriteType = "GFX_EMI_test" position = { x = 2 y = 1 }
              } }
              containerWindowType = { name = "turret@highlight" iconType = {
                 spriteType = "GFX_EMI_test" position = { x = 0 y = 0 }
              } }
            }
          }
        } }""")
        profile = SimpleNamespace(
            roots=[self.game],
            modules={"fitted": {"category": "turret", "gfx": "test"}},
            chassis=lambda _: ({}, None),
        )
        series = {"tag": "ABC", "kind": "tank", "stages": []}
        stage = {"revision": 2, "modules": [{"slot": "slot", "type": "fitted"}]}
        designs = {"series": [series]}
        enrich(designs, [(series, stage, "frame")], profile, None)
        self.assertEqual(set(designs["art"]), {"module:abc:fitted", "model:2"})
        image = Image.open(
            io.BytesIO(base64.b64decode(designs["art"]["model:2"].split(",")[1]))
        )
        self.assertEqual(image.getpixel((2, 1)), (0, 0, 255, 255))
        self.assertEqual(image.getpixel((0, 0)), (255, 0, 0, 255))
