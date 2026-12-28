"""Use a small fictional game so the tests can run without an HOI4 installation."""

import gzip
import json
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.core import store
from replay.library import Campaign
from replay.localize import localize, translated_labels
from replay.rules import rules

_SCHEMA = Path(__file__).resolve().parents[2] / "parser" / "schema.sql"


def _write(root, name, text):
    path = root / name
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(text, encoding="utf-8-sig")


class LocalizationTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.game = Path(temp.name) / "game"
        self.mod = Path(temp.name) / "mod"
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(_SCHEMA.read_text(encoding="utf-8"))
        self.db.executescript("""
            INSERT INTO frames(frame) VALUES (1), (2);
            INSERT INTO countries(frame, tag, original, cosmetic, capital) VALUES
                (1, 'AAA', '', 'old', 1), (2, 'AAA', '', 'new', 1),
                (1, 'D01', 'AAA', 'old', 0), (2, 'D01', 'AAA', 'new', 2),
                (1, 'D02', 'AAA', 'unknown', 1), (2, 'D02', 'AAA', '', 2),
                (1, 'D03', 'AAA', '', 1), (2, 'D03', 'BBB', '', 2),
                (1, 'D04', 'BBB', '', 1), (1, 'CCC', '', '', 0);
            INSERT INTO nations(frame,tag,ruling_party) VALUES
                (1,'D01','neutrality'),(2,'D01','democratic'),(2,'D02','neutrality'),
                (1,'D03','democratic'),(2,'D03','neutrality'),(1,'D04','neutrality');
            INSERT INTO provinces(province, state) VALUES (10,1),(11,1),(12,1),(13,2),(14,0);
            INSERT INTO factions(frame,faction,name) VALUES
                (1,1,'custom_template'), (1,2,'direct'), (1,3,'Мой союз'), (2,4,'no_key');
            INSERT INTO designs(revision, type, category) VALUES (1,'prototype','armor');
            INSERT INTO modules VALUES (1,'front','gun'),(1,'invalid','loop');
            INSERT INTO ships(frame,ship,definition) VALUES (1,1,'boat');
            INSERT INTO sunk_ships(definition,killer_definition) VALUES ('barge','none');
            INSERT INTO units(frame,kind,unit,role) VALUES (2,'W',2,'pilot'),(2,'D',3,'unused');
            INSERT INTO battalions VALUES (1,'line','guards');
            INSERT INTO industry_buildings(frame,state,building) VALUES (1,1,'mill');
            INSERT INTO production(frame,tag,kind,line,building) VALUES (1,'AAA','B',1,'station');
            INSERT INTO reports(frame,tag,kind,category) VALUES (1,'AAA','R','civilian_factory');
            INSERT INTO line_resources(resource) VALUES ('metal');
            PRAGMA query_only = ON;
            """)
        _write(
            self.game,
            "localisation/russian/test_l_russian.yml",
            r"""l_russian:
 AAA:0 "§YСевер§!" # "Примечание"
 old: "Старый край"
 new_democratic:1 "Новый край"
 BBB_neutrality: "$other_name$"
 other_name:0 "Юг"
 CCC: "[This.GetName]"
 STATE_1: "Первый край"
 special_state: "Северные острова"
 STATE_2: "Второй край"
 STATE_3: "Третий край"
 VICTORY_POINTS_10: "Верхний #1"
 VICTORY_POINTS_12: "Городок"
 VICTORY_POINTS_13: "Мыс"
 VICTORY_POINTS_14: "Океан"
 VICTORY_POINTS_100: "За картой"
 alliance: "Северный союз"
 direct: "Южный союз"
 prototype:0 "Модель \"Т\""
 gun: "$cannon|Y$"
 cannon: "$tube$"
 tube: "Орудие"
 EQ_MOD_SLOT_front_TITLE: "Передняя башня"
 loop: "$loop2$"
 loop2: "$loop$"
 invalid: "§L$missing$§!"
 EQUIPMENT_ARMOR: "Техника"
 boat: "Катер"
 barge: "Баржа"
 none: "Пусто"
 pilot: "Лётчик"
 guards: "Гвардия"
 mill: "Мельница"
 station: "Станция"
 industrial_complex: "Завод"
 PRODUCTION_MATERIALS_METAL: "Металл"
 unused: "Не используется"
 """,
        )
        _write(
            self.game,
            "history/states/north.txt",
            """
            state = { id=1 name="special_state" history={
                # victory_points={ 12 900 }
                victory_points = { 10 5 } victory_points = {11 2.5}
                1939.1.1 = { victory_points = { 10 90 } }
                victory_points = {13 40}  # Другая область
            } }
        """,
        )
        _write(
            self.game,
            "common/factions/templates/template.txt",
            """
            custom_template = { name = "alliance" nested = { name = direct } }
        """,
        )

    def test_language_and_mod_order_are_independent_of_saved_data(self):
        _write(
            self.game,
            "localisation/en_l_english.yml",
            'l_english:\n AAA: "North"\nalliance: "League"',
        )
        _write(
            self.mod,
            "localisation/mod_l_english.yml",
            'l_english:\n AAA: "Northern Union"',
        )
        original = localize(self.db, self.game, [self.mod])
        translated = translated_labels(self.db, self.game, [self.mod], "en", original)
        self.assertEqual(translated["countries"]["AAA"], "Northern Union")
        self.assertEqual(original["countries"]["AAA"], "Север")
        self.assertEqual(translated["countries"]["D04"], "Юг")
        self.assertEqual(translated["factions"]["custom_template"], "League")
        self.assertEqual(translated["vp"], original["vp"])
        self.assertEqual(translated["zone"], original["zone"])

    def test_older_campaign_freezes_matching_names_only(self):
        (self.game / "map").mkdir()
        file = "localisation/en_l_english.yml"
        _write(self.game, file, 'l_english:\n AAA: "North"')
        folder = self.game.parent / "archive"
        folder.mkdir()
        with sqlite3.connect(folder / "campaign.sqlite") as db:
            self.db.backup(db)
        db.close()
        store(folder / "labels.gz", localize(self.db, self.game, []))
        campaign = Campaign(
            folder,
            {
                "game": str(self.game),
                "source": str(folder),
                "fingerprint": rules(self.game, [])["fingerprint"],
            },
        )
        original = campaign.labels("ru")
        _write(self.game, file, 'l_english:\n AAA: "Changed"')
        self.assertEqual(campaign.labels("en"), original)
        self.assertEqual(campaign.labels("../outside"), original)
        _write(self.game, file, 'l_english:\n AAA: "North"')
        self.assertNotEqual(campaign.labels("en"), original)
        _write(self.game, file, 'l_english:\n AAA: "Changed again"')
        with gzip.open(campaign.labels("en")) as stream:
            self.assertEqual(json.load(stream)["countries"]["AAA"], "North")

    def test_last_government_and_cosmetic_before_generic_mod_key(self):
        self.db.executescript("""
            PRAGMA query_only=OFF;
            INSERT INTO nations(frame,tag,ruling_party) VALUES (1,'AAA','neutrality'),(2,'AAA','red');
            INSERT INTO countries(frame,tag,original,cosmetic,capital) VALUES (2,'D04','BBB','old',0);
            PRAGMA query_only=ON;
        """)
        _write(
            self.mod,
            "localisation/replace/x_l_russian.yml",
            """l_russian:
 AAA: "Север по умолчанию"
 AAA_red: "Союз"
 AAA_neutrality: "Независимый север"
 new_red: "Новый союз"
 D02_neutrality: "Свободный север"
 CCC_neutrality: "Неизвестное правительство"
""",
        )
        countries = localize(self.db, self.game, [self.mod])["countries"]
        self.assertEqual(countries["AAA"], "Новый союз")
        self.assertEqual(countries["D04"], "Юг")
        self.assertEqual(countries["D02"], "Свободный север")
        self.assertNotIn("CCC", countries)
        self.db.executescript(
            "PRAGMA query_only=OFF; UPDATE countries SET cosmetic='' WHERE tag='AAA' AND frame=2;"
        )
        self.assertEqual(
            localize(self.db, self.game, [self.mod])["countries"]["AAA"], "Союз"
        )

    def test_autonomy_and_overlord_adjective_at_subject_last_frame(self):
        self.db.executescript("""
            PRAGMA query_only=OFF;
            UPDATE nations SET autonomy='client' WHERE tag IN ('D03','D04');
            INSERT INTO industry_accounts(frame,tag,overlord) VALUES (1,'D04','AAA'),(2,'D03','AAA');
        """)
        _write(
            self.mod,
            "localisation/x_l_russian.yml",
            """l_russian:
 old_ADJ: "Северн"
 new_ADJ: "Западн"
 D04_subject: "$OVERLORDADJ$ый край"
 D03_AAA_client: "Доминион"
 D03_neutrality: "Республика"
""",
        )
        names = localize(self.db, self.game, [self.mod])["countries"]
        self.assertEqual(names["D04"], "Северный край")
        self.assertEqual(names["D03"], "Доминион")

    def test_old_import_can_upgrade_only_country_names_without_touching_price_cache(
        self,
    ):
        (self.game / "map").mkdir()
        folder = self.game.parent / "old"
        folder.mkdir()
        db = sqlite3.connect(folder / "campaign.sqlite")
        self.db.backup(db)
        db.close()
        original = folder / "labels.gz"
        store(
            original,
            {
                "countries": {"AAA": "Старое имя"},
                "equipment": {"prototype": "Архивная модель"},
            },
        )
        contents = original.read_bytes()
        item = {
            "game": str(self.game),
            "source": str(folder),
            "fingerprint": rules(self.game, [])["fingerprint"],
        }
        self.assertEqual(
            Campaign(folder, dict(item, fingerprint="other")).labels("ru"), original
        )
        path = Campaign(folder, item).labels("ru")
        self.assertNotEqual(path, original)
        with gzip.open(path) as src:
            current = json.load(src)
        self.assertEqual(current["countries"]["AAA"], "Север")
        self.assertEqual(current["equipment"], {"prototype": "Архивная модель"})
        self.assertEqual(original.read_bytes(), contents)

    def test_names(self):
        self.db.row_factory = sqlite3.Row
        result = localize(self.db, self.game, [])
        self.assertEqual(
            result["countries"],
            {
                "AAA": "Север",
                "D01": "Новый край",
                "D02": "Север",
                "D03": "Юг",
                "D04": "Юг",
            },
        )
        self.assertEqual(
            result["factions"],
            {
                "custom_template": "Северный союз",
                "direct": "Южный союз",
                "Мой союз": "Мой союз",
            },
        )
        self.assertEqual(result, json.loads(json.dumps(result)))

    def test_map(self):
        result = localize(self.db, self.game, [])
        self.assertEqual(
            result["states"], {"1": "Северные острова", "2": "Второй край"}
        )
        self.assertEqual(
            result["cities"], {"10": "Верхний #1", "12": "Городок", "13": "Мыс"}
        )
        self.assertEqual(result["vp"], {"10": 5, "11": 2.5})

    def test_equipment_only_relevant_resolvable_keys(self):
        result = localize(self.db, self.game, [])
        self.assertEqual(
            result["equipment"],
            {
                "prototype": 'Модель "Т"',
                "armor": "Техника",
                "front": "Передняя башня",
                "gun": "Орудие",
                "boat": "Катер",
                "barge": "Баржа",
                "pilot": "Лётчик",
                "guards": "Гвардия",
                "mill": "Мельница",
                "station": "Станция",
                "civilian_factory": "Завод",
                "metal": "Металл",
            },
        )

    def test_mod_order_override_and_replaced_state(self):
        _write(
            self.mod,
            "localisation/replace/a_l_russian.yml",
            'l_russian:\n AAA: "Запад"\n armor: "Щиты"',
        )
        _write(self.mod, "localisation/z_l_russian.yml", 'l_russian:\n AAA: "Восток"')
        _write(
            self.mod,
            "history/states/north.txt",
            "state={id=1 history={victory_points={12 20}}}",
        )
        _write(self.mod, "localisation/zzz_l_english.yml", 'l_english:\n AAA: "East"')
        second = self.mod.parent / "extra"
        _write(
            second, "localisation/override_l_russian.yml", 'l_russian:\n AAA: "Острова"'
        )
        result = localize(self.db, self.game, [self.mod])
        self.assertEqual(result["countries"]["AAA"], "Запад")
        self.assertEqual(result["equipment"]["armor"], "Щиты")
        self.assertEqual(result["vp"], {"12": 20})
        self.assertEqual(result["states"]["1"], "Первый край")
        self.assertEqual(
            localize(self.db, self.game, [self.mod, second])["countries"]["AAA"],
            "Острова",
        )
        self.assertEqual(localize(self.db, self.game, [])["countries"]["AAA"], "Север")

    def test_replace_path(self):
        _write(
            self.mod,
            "descriptor.mod",
            'replace_path="history/states"\nreplace_path="localisation/russian"',
        )
        _write(
            self.mod, "localisation/replace/x_l_russian.yml", 'l_russian:\n AAA: "Горы"'
        )
        result = localize(self.db, self.game, [self.mod])
        self.assertEqual(result["countries"]["AAA"], "Горы")
        for key in ("states", "cities", "vp", "equipment"):
            self.assertEqual(result[key], {})
