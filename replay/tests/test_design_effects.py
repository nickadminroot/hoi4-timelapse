"""Synthetic dates, mixed variants and separate national and unit scopes."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.design_effects import Snapshot, _named
from replay.design_equipment import _stats, _values
from replay.design_equipment_profile import Profile
from replay.design_tech import Rules
from replay.division_stats import EQUIPMENT, _loadout, _template
from replay.rules import _Token


class Effects(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)

        def write(name, text):
            file = root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(text)

        write(
            "vanilla/common/units/test.txt",
            """sub_units = {
           foot = { type = { infantry } categories = { soldiers } max_organisation = 50 }
           clinic = { categories = { support } max_organisation = 10
                      battalion_mult = {category = soldiers max_strength = 0.10} }
           planes = { type = plane categories = { fighters } need = { craft = 1 } }
           destroyer = { type = screen need = { boat = 1 } }
           cruiser = { type = capital need = { boat = 1 } }
        }""",
        )
        write(
            "vanilla/common/technologies/t.txt",
            "technologies = { improved = { foot = {soft_attack = 1} } }",
        )
        write(
            "mod/common/technologies/t.txt",
            """technologies = {
            @gain = 0.10
            improved = {
               soldiers = { soft_attack = @gain combat_width = -0.2 }
               equipment_bonus = { basic = { instant = yes soft_attack = .05 } }
               ai_will_do = { soldiers = { soft_attack = 9 } }
            }
            unearned = { soldiers = { soft_attack = 99 } }
            shell = { destroyer = { torpedo_attack = .2 } cruiser = { torpedo_attack = .5 } }
        }""",
        )
        write(
            "mod/common/equipment_groups/g.txt",
            "crafts = { equipment_type = { craft } }",
        )
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE tech_sets(revision, technology, level);
            CREATE TABLE nations(frame, tag, tech_revision);
            INSERT INTO nations VALUES (2,'A',8),(2,'B',1),(3,'A',1),(4,'A',9);
            INSERT INTO tech_sets VALUES(8,'improved',1),(8,'unearned',0),(9,'shell',1);
        """)
        self.rules = Rules(self.db, [root / "vanilla", root / "mod"])
        self.gear = {
            "rifle": {"archetype": "basic"},
            "wing": {"roles": ["plane"], "archetype": "craft"},
            "ship": {"roles": ["screen"], "archetype": "boat"},
        }
        self.base = {
            "foot": {
                "max_strength": 25,
                "combat_width": 2,
                "need": {"basic": 10},
                "supply_consumption": 0.2,
            },
            "clinic": {
                "max_strength": 2,
                "combat_width": 0,
                "need": {"tools": 1},
                "supply_consumption": 0.1,
            },
        }

    def test_exact_research_revision_and_rollback(self):
        self.assertFalse(self.rules.at(2, "B"))
        self.assertFalse(self.rules.at(3, "A"))
        self.assertFalse(self.rules.at(1, "A"))
        effects = self.rules.at(2, "A")
        self.assertEqual([s["source"] for s in effects], ["tech:improved"])
        snap = Snapshot(self.rules, self.gear, effects, {})
        units, active = snap.battalions(self.base, [("line", "foot")])
        self.assertEqual(active, {"tech:improved"})
        self.assertAlmostEqual(units["foot"]["soft_attack"], 0.1)
        self.assertEqual(units["foot"]["combat_width"], 1.8)
        self.assertEqual(units["foot"]["max_strength"], 25)
        self.assertEqual(self.base["foot"]["combat_width"], 2)

    def test_gear_then_battalion_with_partial_stock(self):
        sources = [
            *self.rules.at(2, "A"),
            {
                "source": "doctrine:earned",
                "units": {"foot": {"soft_attack": 0.2, "max_organisation": 10}},
                "battalion_mult": [
                    {
                        "from": "support",
                        "category": "soldiers",
                        "stats": {"soft_attack": 0.2},
                    }
                ],
            },
            {
                "source": "country:active",
                "country": {
                    "army_attack_factor": 0.3,
                    "army_org_factor": 0.1,
                    "army_strength_factor": 0.1,
                    "supply_consumption_factor": -0.2,
                },
                "equipment": {"basic": {"soft_attack": 0.1}},
            },
        ]
        snap = Snapshot(
            self.rules,
            self.gear,
            sources,
            {
                1: [{"source": "mio:old", "stats": {"soft_attack": 0.15}}],
                2: [{"source": "mio:other", "stats": {"soft_attack": -0.05}}],
            },
        )
        data = Profile(
            modules={
                "barrel": {
                    "add_stats": {"soft_attack": 2},
                    "multiply_stats": {"soft_attack": -0.1},
                }
            },
            upgrades={"gun": {"add_stats": {"soft_attack": 2}}},
        )
        designs = {}
        for rev in (1, 2):
            bonus = snap.gear(rev, "rifle")
            values, _, _ = _values(
                {"soft_attack": _Token("6", 1)},
                [{"type": "barrel"}],
                {"gun": 1},
                data,
                bonus,
                set(EQUIPMENT),
            )
            designs[rev] = ("basic", tuple(values.get(k, 0) for k in EQUIPMENT))
        self.assertAlmostEqual(designs[1][1][0], 12)
        self.assertAlmostEqual(designs[2][1][0], 10)
        parts = [("line", "foot"), ("support", "clinic")]
        units, active = snap.battalions(self.base, parts)
        self.assertIn("support:clinic", active)
        factors, direct = _template(units, parts, 1)
        scores = _loadout(factors, direct, designs, [(1, 300000), (2, 200000)])
        self.assertAlmostEqual(scores[0] / 100000, (12 * 0.3 + 10 * 0.2) * 1.3 * 1.2)
        self.assertEqual(snap.battle(parts), {"army_attack_factor": 0.3})
        stats = {
            "hp": sum(b["max_strength"] for b in units.values()),
            "supply": direct[3],
            "organisation": 7,
            "strength": 13,
        }
        snap.template(stats, list(units.values()))
        self.assertEqual(
            stats,
            {
                "hp": 32.45,
                "supply": 0.24,
                "maxOrganisation": 38.5,
                "organisation": 7,
                "strength": 13,
            },
        )

    def test_equipment_crew_and_country_layer_price_already_paid(self):
        sources = [
            {
                "source": "country:test",
                "equipment": {"crafts": {"build_cost_ic": 0.5, "air_range": 0.2}},
                "country": {"air_range_factor": 0.1},
            },
            {"source": "doctrine:air", "units": {"fighters": {"air_attack": 0.05}}},
        ]
        snap = Snapshot(
            self.rules,
            self.gear,
            sources,
            {1: [{"source": "mio:1", "stats": {"air_range": 0.15}}]},
        )
        data = Profile(modules={"plate": {"multiply_stats": {"air_range": -0.2}}})
        stats = _stats(
            "air",
            {
                "air_range": _Token("100", 1),
                "air_attack": _Token("20", 1),
                "build_cost_ic": _Token("30", 1),
            },
            [{"type": "plate"}],
            {},
            data,
            None,
            31,
            False,
            snap.gear(1, "wing", "air"),
        )
        self.assertEqual(
            {row["key"]: row["value"] for row in stats},
            {"air_attack": 21, "air_range": 126.5, "build_cost_ic": 31},
        )
        self.assertEqual(stats[0]["source"], "line")
        self.assertEqual(stats[1]["source"], "adjusted")
        self.assertEqual(snap.gear(1, "wing", "tank").unit["air_attack"], 0)
        ships = Snapshot(self.rules, self.gear, self.rules.at(4, "A"), {})
        self.assertEqual(ships.gear(2, "ship", "ship").apply("torpedo_attack", 10), 12)

    def test_only_assigned_noninstant_project_rewards(self):
        text = """named_equipment_bonuses = {
           { name = engine id = 0 armor = { instant = 0 maximum_speed = 0.03 } }
           { name = late id = 1 armor = { instant = 0 maximum_speed = 0.15 } }
           { name = global id = 2 armor = { instant = 1 maximum_speed = 0.07 } }
        }"""
        self.assertEqual(
            list(_named(text, {"0", "2"})),
            [
                {
                    "source": "project:engine:0",
                    "equipment": {"armor": {"maximum_speed": 0.03}},
                }
            ],
        )
