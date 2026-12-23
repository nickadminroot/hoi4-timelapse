"""Synthetic flags, mod layers, templates and ships. No game files needed."""

import base64
import gzip
import json
import sqlite3
import struct
import tempfile
import unittest
import zlib
from pathlib import Path

from replay.core import store
from replay.flags import display_flags
from replay.identity import _png, identity

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"
_RED = b"\x00\x00\xff"
_BLUE = b"\xff\x00\x00"
_GREEN = b"\x00\xff\x00"
_RED_RGBA = b"\xff\x00\x00\xff"
_BLUE_RGBA = b"\x00\x00\xff\xff"
_GREEN_RGBA = b"\x00\xff\x00\xff"


def _tga(pixels=_RED, *, w=1, h=1, depth=24, mode=0, kind=2):
    return struct.pack("<BBB9xHHBB", 2, 0, kind, w, h, depth, mode) + b"id" + pixels


def _read_png(url):
    prefix, encoded = url.split(",")
    assert prefix == "data:image/png;base64"
    data = base64.b64decode(encoded, validate=True)
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    chunks = {}
    at = 8
    while at < len(data):
        size, kind = struct.unpack_from(">I4s", data, at)
        end = at + 8 + size
        chunks[kind] = data[at + 8 : end]
        assert zlib.crc32(kind + chunks[kind]) == struct.unpack_from(">I", data, end)[0]
        at = end + 4
    assert list(chunks) == [b"IHDR", b"IDAT", b"IEND"]
    w, h, depth, colour, compression, method, interlace = struct.unpack(
        ">IIBBBBB", chunks[b"IHDR"]
    )
    assert (depth, colour, compression, method, interlace) == (8, 6, 0, 0, 0)
    pixels = zlib.decompress(chunks[b"IDAT"])
    assert len(pixels) == (w * 4 + 1) * h
    return w, h, pixels


class IdentityTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.game = Path(temp.name) / "vanilla"
        self.mod = Path(temp.name) / "mod"
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(_SCHEMA.read_text(encoding="utf-8"))
        self.db.row_factory = sqlite3.Row

    def write(self, path, content, *, root=None):
        file = (root or self.game) / path
        file.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            file.write_bytes(content)
        else:
            file.write_text(content, encoding="utf-8-sig")

    def catalog(self, *mods):
        self.db.execute("PRAGMA query_only=ON")
        try:
            result = identity(self.db, self.game, list(mods))
        finally:
            self.db.execute("PRAGMA query_only=OFF")
        self.assertEqual(result, json.loads(json.dumps(result, allow_nan=False)))
        return result

    def test_historical_tags_and_ideologies(self):
        self.db.executescript("""
            INSERT INTO countries(frame,tag,original,cosmetic,fighting) VALUES
             (1,'D01','AAA','OLD',0),(2,'D01','AAA','NEW',0),
             (1,'BBB','','',0),(1,'CCC','','',0),(1,'DDD','','',1),
             (1,'EEE','','',0),(1,'FFF','','',0),(1,'ZZZ','','',0);
            INSERT INTO nations(frame,tag,ruling_party) VALUES
             (1,'D01','gold'),(2,'D01','red'),(1,'BBB','blue'),(1,'CCC','blue'),
             (1,'DDD','blue'),(1,'EEE','blue'),(1,'FFF','blue'),(1,'ZZZ','blue');
            INSERT INTO states VALUES(1,1,'D01','BBB');
            INSERT INTO overrides VALUES(1,77,'CCC');
            INSERT INTO wars(frame,a,b) VALUES(1,'EEE','FFF');
        """)
        expected = {
            "D01",
            "D01_red",
            "AAA_gold",
            "AAA_red",
            "OLD_gold",
            "NEW_red",
            "BBB_blue",
            "CCC",
            "DDD",
            "EEE",
            "FFF",
        }
        for stem in expected | {"D01_blue", "OLD_red", "NEW_gold", "ZZZ", "ZZZ_blue"}:
            self.write(f"gfx/flags/{stem}.tga", _tga())
        result = self.catalog()
        self.assertEqual(set(result["flags"]), expected)
        self.assertEqual(result["warnings"], [])

    def test_ideology_gaps_are_local_to_the_affected_tag(self):
        self.db.executescript("""
            INSERT INTO countries(frame,tag) VALUES(1,'AAA'),(2,'AAA'),(1,'BBB');
            INSERT INTO states VALUES(1,1,'AAA','BBB');
            INSERT INTO nations(frame,tag,ruling_party) VALUES(1,'AAA','red'),(1,'BBB','red');
        """)
        for stem in ["AAA_red", "AAA_blue", "BBB_red", "BBB_blue"]:
            self.write(f"gfx/flags/{stem}.tga", _tga())
        self.assertEqual(
            set(self.catalog()["flags"]), {"AAA_red", "AAA_blue", "BBB_red"}
        )

    def test_legacy_archive_and_mod_ideologies(self):
        self.db.executescript("""
            DROP TABLE nations;
            INSERT INTO states VALUES(1,1,'AAA','AAA');
            INSERT INTO countries(frame,tag,cosmetic) VALUES(1,'AAA','OTHER_TAG');
        """)
        self.write(
            "common/ideologies/base.txt", "ideologies={ blue={ types={ wrong={} } } }"
        )
        self.write("descriptor.mod", 'name="Мод #1"', root=self.mod)
        self.write(
            "common/ideologies/plus.txt", "ideologies={ deep_red={} }", root=self.mod
        )
        expected = {"AAA", "AAA_blue", "AAA_deep_red", "OTHER_TAG_deep_red"}
        for stem in expected | {"AAA_wrong", "AAA_OTHER", "ZZZ_blue"}:
            self.write(f"gfx/flags/{stem}.tga", _tga())
        self.write("gfx/flags/AAA.TGA", _tga(_BLUE), root=self.mod)
        result = self.catalog(self.mod)
        self.assertEqual(set(result["flags"]), expected)
        self.assertEqual(_read_png(result["flags"]["AAA"]), (1, 1, b"\0" + _BLUE_RGBA))
        self.assertIn("партии", " ".join(result["warnings"]))

    def test_replace_path_and_broken_large_flag(self):
        self.db.execute("INSERT INTO states VALUES(1,1,'AAA','BBB')")
        self.write("gfx/flags/AAA.tga", _tga())
        self.write("gfx/flags/AAA_old.tga", _tga())
        self.write("gfx/flags/medium/AAA.tga", _tga(_BLUE))
        self.write("gfx/flags/medium/BBB.tga", _tga(_GREEN))
        self.write("descriptor.mod", 'replace_path="gfx/flags"', root=self.mod)
        self.write("gfx/flags/AAA.tga", _tga(b"\x81" + _RED, kind=10), root=self.mod)
        self.write("gfx/flags/BBB.tga", _tga(_BLUE), root=self.mod)
        self.write("gfx/flags/BBB_blue.tga", b"bad", root=self.mod)
        self.write("gfx/flags/BBB_red.tga", _tga(b"", w=65535, h=65535), root=self.mod)
        result = self.catalog(self.mod)
        self.assertEqual(set(result["flags"]), {"AAA", "BBB"})
        for url in result["flags"].values():
            self.assertEqual(_read_png(url), (1, 1, b"\0" + _BLUE_RGBA))
        self.assertEqual(sum("пропущен" in s for s in result["warnings"]), 3)

    def test_display_flags_use_vanilla_even_after_replace_path_and_preserve_archive(
        self,
    ):
        self.db.executescript("""
            INSERT INTO states VALUES(1,1,'GER','AAA');
            INSERT INTO countries(frame,tag) VALUES(1,'GER'),(1,'AAA'),(2,'GER');
            INSERT INTO nations(frame,tag,ruling_party) VALUES
                (1,'GER','fascism'),(1,'AAA','fascism'),(2,'GER','democratic');
        """)
        name = "gfx/flags/GER_fascism.tga"
        self.write(name, _tga(_GREEN))
        self.write("descriptor.mod", 'replace_path="gfx/flags"', root=self.mod)
        self.write(name, _tga(), root=self.mod)
        self.write("gfx/flags/GER_democratic.tga", _tga(_BLUE), root=self.mod)
        self.write("gfx/flags/AAA_fascism.tga", _tga(_BLUE), root=self.mod)
        catalog = self.catalog(self.mod)
        self.assertEqual(catalog["flags"]["GER_fascism"], _png(_tga()))
        folder = self.game.parent
        original = folder / "flags.gz"
        store(original, catalog)
        before = original.read_bytes()
        shown = display_flags(folder, self.game)
        catalog["flags"]["GER_fascism"] = _png(_tga(_GREEN))
        self.assertEqual(json.loads(gzip.decompress(shown)), catalog)
        self.assertEqual(original.read_bytes(), before)
        self.write(name, _tga(_BLUE))
        self.assertEqual(display_flags(folder, self.game), shown)

    def test_display_flags_work_offline_and_retry_medium_when_restored(self):
        folder = self.game.parent
        self.assertEqual(json.loads(gzip.decompress(display_flags(folder, None))), {})
        flags = {"GER_fascism": _png(_tga()), "CUSTOM": _png(_tga())}
        store(folder / "flags.gz", {"flags": flags, "ships": {"key": "Ship"}})
        offline = json.loads(gzip.decompress(display_flags(folder, None)))
        self.assertEqual(offline["ships"], {"key": "Ship"})
        self.assertTrue(
            offline["flags"]["GER_fascism"].startswith("data:image/svg+xml;")
        )
        self.write("gfx/flags/GER_fascism.tga", b"broken")
        self.write("gfx/flags/medium/GER_fascism.tga", _tga(_GREEN))
        restored = json.loads(gzip.decompress(display_flags(folder, self.game)))
        self.assertEqual(restored["flags"], dict.fromkeys(flags, _png(_tga(_GREEN))))

    def test_disc_under_a_custom_tag_and_similar_unrelated_colours(self):
        def thumbnail(scale, bent):
            # Synthetic red field, off-centre white disc and four dark strokes.
            def pixel(x, y):
                x = (x + 0.5 - 18 * scale) / (10 * scale)
                y = (y + 0.5 - 13 * scale) / (10 * scale)
                if x * x + y * y > 1:
                    return _RED
                for _ in range(4):
                    if abs(x - y) < 0.19 and 0 <= x < 0.5:
                        return bytes(3)
                    if bent and abs(x - y - 0.69) < 0.17 and 0.24 < x < 0.78:
                        return bytes(3)
                    x, y = -y, x
                return b"\xff" * 3

            w, h = 41 * scale, 26 * scale
            data = b"".join(pixel(x, y) for y in range(h) for x in range(w))
            return _png(_tga(data, w=w, h=h, mode=32))

        folder = self.game.parent
        self.write("gfx/flags/GER_fascism.tga", _tga(_GREEN))
        flags = {
            "OLD": thumbnail(1, True),
            "NEW": thumbnail(2, True),
            "OTHER": thumbnail(2, False),
        }
        store(folder / "flags.gz", {"flags": flags})
        shown = json.loads(gzip.decompress(display_flags(folder, self.game)))["flags"]
        for tag in ("OLD", "NEW"):
            self.assertEqual(shown[tag], _png(_tga(_GREEN)))
        self.assertEqual(shown["OTHER"], flags["OTHER"])

    def test_tga_origin_alpha_rle_and_16_bit(self):
        self.db.execute("INSERT INTO states VALUES(1,1,'AAA','AAA')")
        self.write(
            "gfx/flags/AAA.tga", _tga(_RED + _BLUE + _GREEN + _RED, w=2, h=2, mode=16)
        )
        self.write(
            "gfx/flags/AAA_a.tga",
            _tga(
                b"\x82" + _RED + b"\x60\x00" + _BLUE + b"\x77",
                w=2,
                h=2,
                mode=40,
                depth=32,
                kind=10,
            ),
        )
        self.write("gfx/flags/AAA_b.tga", _tga(b"\x00\xfc", depth=16, mode=1))
        self.write("gfx/flags/AAA_c.tga", _tga(_BLUE + b"\0", depth=32))
        flags = self.catalog()["flags"]
        self.assertEqual(
            _read_png(flags["AAA"]),
            (2, 2, b"\0" + _RED_RGBA + _GREEN_RGBA + b"\0" + _BLUE_RGBA + _RED_RGBA),
        )
        red = b"\xff\0\0\x60"
        self.assertEqual(
            _read_png(flags["AAA_a"]),
            (2, 2, b"\0" + 2 * red + b"\0" + red + b"\0\0\xff\x77"),
        )
        self.assertEqual(_read_png(flags["AAA_b"]), (1, 1, b"\0" + _RED_RGBA))
        self.assertEqual(_read_png(flags["AAA_c"]), (1, 1, b"\0" + _BLUE_RGBA))

    def test_divisions_only_known_ordered_templates_across_revisions(self):
        self.db.executescript("""
            INSERT INTO templates(revision,template,name_group) VALUES(1,88,'OLD'),(2,88,'NEW');
            INSERT INTO division_templates VALUES(1,88,1),(2,88,2);
            INSERT INTO units(frame,kind,unit,template,name,name_type,name_order) VALUES
             (1,'D',1,88,'',0,14),(1,'D',2,88,'Custom',0,2),(1,'D',3,88,'',0,8),
             (1,'D',4,88,'',1,4),(1,'D',5,88,'',0,19),(1,'W',6,88,'',0,5),
             (2,'D',1,88,NULL,0,14),(2,'D',2,88,'',0,1),(2,'D',3,88,'',0,3);
        """)
        self.write(
            "common/units/names_divisions/base.txt",
            """
        OLD = { fallback_name="UNUSED %d" ordered={
          2={"Skip"} 4={"wrong type"} 5={"air"} 14={"%s корпус #1" "tooltip"} 19={"%Q"}
        } }
        """,
        )
        self.write(
            "common/units/names_divisions/new.txt",
            'NEW={ordered={1={"old"} 3={"old"}}}',
        )
        self.write("descriptor.mod", "name=mod", root=self.mod)
        self.write(
            "common/units/names_divisions/new.txt",
            """
BROKEN={ ordered={ 4={"name"} }
NEW={ordered={ 1={"Guard"} 14={"%d. Brigade"} }}
        """,
            root=self.mod,
        )
        result = self.catalog(self.mod)
        self.assertEqual(
            result["divisions"],
            {
                "OLD:0:14": "XIV корпус #1",
                "NEW:0:14": "14. Brigade",
                "NEW:0:1": "Guard",
            },
        )
        self.assertIn("группа", " ".join(result["warnings"]))

    def test_ship_group_must_match_creator_hull_and_name_without_conflicts(self):
        self.db.executescript("""
            INSERT INTO designs(revision,model,type,name,creator) VALUES
             (1,91,'hull','A','AAA'),(2,92,'hull','B','AAA'),(3,93,'hull','C','AAA'),
             (4,94,'other','A','AAA'),(5,95,'hull','A','BBB');
            INSERT INTO models VALUES(1,91,1),(1,92,2),(1,93,3),(1,94,4),(1,95,5),(2,92,2);
            INSERT INTO ships(frame,tag,ship,model,name,name_type,name_order) VALUES
             (1,'BBB',1,91,'',1,1),(1,'BBB',2,92,NULL,1,1),(1,'BBB',3,93,'',1,1),
             (1,'BBB',4,94,'',1,1),(1,'BBB',5,95,'',1,1),(1,'BBB',6,91,'',1,-1),
             (1,'BBB',7,91,'Override',1,1),(1,'BBB',8,91,'',0,1),(1,'BBB',9,91,'',1,0),
             (1,'BBB',10,91,'',1,1),(2,'BBB',10,92,'',1,1),(1,'BBB',11,91,'',1,5);
        """)
        self.write(
            "common/units/names_ships/abc.txt",
            """
            LIST={prefix="ABC " unique={"Zero" "One"}}
            HIST={ordered={1={"Destroyer %d"}}}
        """,
        )
        self.write(
            "history/countries/AAA - Demo.txt",
            """
          if={ limit={has_dlc="test"}
            create_equipment_variant={name="A" type=hull name_group=LIST}
            create_equipment_variant={name="B" type=hull name_group=HIST}
            create_equipment_variant={name="C" type=hull name_group=LIST}
          }
          else={create_equipment_variant={name="C" type=hull name_group=HIST}}
        """,
        )
        self.assertEqual(
            self.catalog()["ships"],
            {
                "1:1:1": "ABC One",
                "2:1:1": "Destroyer 1",
                "9:1:0": "ABC Zero",
            },
        )
        self.write(
            "common/units/names_ships/duplicate.txt", 'LIST={unique={"Other" "List"}}'
        )
        conflicted = self.catalog()
        self.assertEqual(conflicted["ships"], {"2:1:1": "Destroyer 1"})
        self.assertIn("LIST", " ".join(conflicted["warnings"]))
        self.write("descriptor.mod", 'replace_path="history/countries"', root=self.mod)
        self.assertEqual(self.catalog(self.mod)["ships"], {})


if __name__ == "__main__":
    unittest.main()
