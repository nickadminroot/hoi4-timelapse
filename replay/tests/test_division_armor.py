"""Tank template classification shared by movie and static pocket reports."""

import unittest

from replay.division_armor import tank_battalion


class DivisionArmor(unittest.TestCase):
    def test_line_equipment_and_fallback_names(self):
        profiles = {
            "hq_armor": {"need": {"light_tank_chassis": 1}},
            "anti_tank": {"need": {"anti_tank_equipment": 8}},
            "foot_armor": {"need": {"heavy_tank_equipment": 0, "rifles": 10}},
            "custom": {"need": {"infantry_equipment": 3, "medium_tank_equipment": 1}},
        }
        self.assertTrue(tank_battalion("custom", profiles))
        self.assertTrue(tank_battalion("light_armor", profiles))
        for name in ("hq_armor", "anti_tank", "foot_armor", "infantry"):
            self.assertFalse(tank_battalion(name, profiles))

    def test_requirements_take_precedence_over_battalion_names(self):
        for equipment in (
            "amphibious_tank_chassis",
            "light_tank_amphibious_chassis",
            "medium_tank_amphibious_chassis",
            "heavy_tank_amphibious_chassis",
            "modern_tank_destroyer_chassis",
            "super_heavy_tank_destroyer_equipment",
            "custom_tank_amphibious_equipment",
        ):
            with self.subTest(equipment=equipment):
                profiles = {"custom": {"need": {equipment: 40}}}
                self.assertTrue(tank_battalion("custom", profiles))
        for equipment in (
            "anti_tank_equipment",
            "medium_tank_aa_chassis",
            "medium_tank_artillery_chassis",
            "amphibious_mechanized_equipment",
        ):
            with self.subTest(equipment=equipment):
                profiles = {"amphibious_medium_armor": {"need": {equipment: 40}}}
                self.assertFalse(tank_battalion("amphibious_medium_armor", profiles))

    def test_missing_profiles(self):
        self.assertTrue(tank_battalion("amphibious_medium_armor", {}))
        self.assertTrue(tank_battalion("medium_tank_destroyer_brigade", {}))
        self.assertFalse(tank_battalion("mot_anti_tank_brigade", {}))
