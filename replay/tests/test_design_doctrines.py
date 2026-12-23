"""Synthetic doctrine rules and save records. No game files or campaign DB."""

import struct
import subprocess
import unittest
from pathlib import Path
from string import Template
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import design_doctrines as doctrines

_GRAND = """
plan = {
    folder = armed tracks = { first second }
    xp_cost = 99 army_speed_factor = 0.04
    modifiers = { army_org_factor = 0.07 }
    modifier = { fuel_factor = -0.03 }
    modifier = { limit = { enabled = yes } ignore = 50 }
    ai_will_do = { base = 100 }
    effect = { if = { limit = { dummy = yes } army_speed_factor = 1 } }
    milestones = { { training_time_factor = 0.2 } { column = { max_strength_factor = 0.12 } } }
}
"""
_SUB = """
choice = {
    track = { first second }
    mastery = { multiplier = 10 }
    category_foot = { max_organisation = 3 hills = { attack = 0.8 } }
    escort = {
        battalion_mult = { category = category_foot add = yes max_strength = 1 }
        battalion_mult = { category = column soft_attack = 0.04 }
    }
    equipment_bonus = { hull = { instant = yes reliability = 0.33 } }
    rewards = {
        bonus = { mastery = 15 column = { combat_width = -0.2 } }
        { supply_consumption_factor = -0.05 }
    }
}
"""


def _write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def _status(second, completed="", links=""):
    return Template("""countries = {
        { country = "BBB" folder = { { folder = armed grand_doctrine = plan } } }
        { folder = { {
            folder = armed grand_doctrine = plan
            tracks = { { mastery_bank = 500 } { sub_doctrine = choice $second } }
            $completed
        } } country = "AAA" $links }
    }""").substitute(second=second, completed=completed, links=links)


class TestDoctrines(unittest.TestCase):
    def setUp(self):
        self.game = Path(self.enterContext(TemporaryDirectory()))
        self.mod = Path(self.enterContext(TemporaryDirectory()))
        self.folder = self.game / "common/doctrines"
        self.grand = self.folder / "grand_doctrines/plan.txt"
        self.sub = self.folder / "subdoctrines/fleet/choice.txt"
        _write(self.grand, _GRAND)
        _write(self.sub, _SUB)
        self.effects = doctrines.Effects(None, [self.game], self.game / "fake.tsv")

    def read(self, status, production=None, *, tag="AAA", effects=None):
        def inspect(command, **kwargs):
            self.assertEqual(command[1].read_bytes(), b"snapshot")
            paths = {"doctrine/countries": status}
            if production:
                paths["countries/AAA/production/named_equipment_bonuses"] = production
            data = paths[command[2]]
            return subprocess.CompletedProcess(command, 0, data.encode(), b"")

        with patch.object(subprocess, "run", side_effect=inspect):
            return (effects or self.effects).at(7, tag, b"snapshot")

    def test_active_prefix_order_and_scope(self):
        # The saved counter wins even when mastery would predict another level.
        state = _status(
            "rewards = 1 mastery = 999 mastery_bank = 500 daily_mastery = 20"
        )
        grand, sub, reward = self.read(state)
        self.assertEqual(
            grand,
            {
                "source": "doctrine:grand:plan",
                "country": {
                    "army_speed_factor": 0.04,
                    "army_org_factor": 0.07,
                    "fuel_factor": -0.03,
                },
            },
        )
        self.assertEqual(sub["units"], {"category_foot": {"max_organisation": 3}})
        self.assertNotIn("equipment", sub)
        self.assertNotIn("country", sub)
        self.assertEqual(
            sub["battalion_mult"],
            [
                {
                    "from": "escort",
                    "category": "category_foot",
                    "add": True,
                    "stats": {"max_strength": 1},
                },
                {
                    "from": "escort",
                    "category": "column",
                    "add": False,
                    "stats": {"soft_attack": 0.04},
                },
            ],
        )
        self.assertEqual(reward["units"], {"column": {"combat_width": -0.2}})
        self.assertEqual(self.read(state, tag="BBB"), [grand])
        self.assertEqual(self.read(state, tag="CCC"), [])

    def test_milestone_uses_track_slot_and_current_choice(self):
        full = self.read(_status("rewards = 2", "completed_subdoctrines = { choice }"))
        self.assertEqual(full[-2]["country"], {"supply_consumption_factor": -0.05})
        self.assertEqual(
            full[-1],
            {
                "source": "doctrine:milestone:plan:second",
                "units": {"column": {"max_strength_factor": 0.12}},
            },
        )
        self.assertEqual(len({r["source"] for r in full}), 5)
        # A new branch/replacement can reuse the frame number.
        self.assertEqual(
            self.read(_status("rewards = 2", "completed_subdoctrines = { old }")),
            full[:-1],
        )
        for other in ("rewards = 0", "mastery = 500", "rewards = 3", "rewards = -1"):
            self.assertEqual(
                self.read(_status(other, "completed_subdoctrines = { choice }")),
                full[:2],
            )

    def test_linked_instant_save_bonuses_once_even_in_old_archive(self):
        links = """equipment_bonus = {
            { id = choice index = 0 equipment_bonus = 7 }
            { id = choice index = 0 equipment_bonus = 7 }
            { id = old equipment_bonus = 8 }
            { id = plan equipment_bonus = 9 }
        }"""
        bonuses = """named_equipment_bonuses = {
            { id = 8 prefix = MODIFIER_DOCTRINE_PREFIX hull = { instant = 1 armor = 1 } }
            { id = 7 prefix = MODIFIER_DOCTRINE_PREFIX hull = { instant = 1 reliability = 0.15 }
              tank = { instant = 0 armor = 2 } }
            { id = 9 prefix = OTHER hull = { instant = 1 armor = 3 } }
            { id = 1 prefix = MODIFIER_DOCTRINE_PREFIX tank = { instant = 1 armor = 4 } }
        }"""
        state = _status("rewards = 0", links=links)
        expected = {
            "source": "doctrine:equipment:choice:7",
            "equipment": {"hull": {"reliability": 0.15}},
        }
        rows = self.read(state, bonuses)
        self.assertEqual([r for r in rows if "equipment" in r], [expected])
        archived = doctrines.Effects(None, [self.mod], self.game / "fake.tsv")
        self.assertEqual(self.read(state, bonuses, effects=archived), [expected])

    def test_ordered_mod_overlay_and_partial_script(self):
        _write(
            self.mod / "descriptor.mod",
            'replace_path="common/doctrines/subdoctrines/fleet"',
        )
        _write(
            self.mod / self.grand.relative_to(self.game), _GRAND.replace("0.04", "0.16")
        )
        layered = doctrines.Effects(None, [self.game, self.mod], self.game / "fake.tsv")
        status = _status("rewards = 1")
        (grand,) = self.read(status, effects=layered)
        self.assertEqual(grand["country"]["army_speed_factor"], 0.16)
        # Some 1.20 files lack only the final outer brace after the reward list.
        _write(self.mod / self.sub.relative_to(self.game), _SUB.rstrip()[:-1])
        layered = doctrines.Effects(None, [self.game, self.mod], self.game / "fake.tsv")
        self.assertEqual(self.read(status, effects=layered)[1:], self.read(status)[1:])

    @unittest.skipUnless(
        doctrines.library.PARSER.with_name(
            "hoi4-inspect" + doctrines.library.PARSER.suffix
        ).is_file(),
        "inspector is not built",
    )
    def test_real_reader_with_synthetic_binary(self):
        def code(n):
            return struct.pack("<H", n)

        def text(value):
            return code(15) + code(len(value)) + value.encode()

        def block(*values):
            return code(3) + b"".join(values) + code(4)

        def field(name, value):
            return (
                text(name)
                + code(1)
                + (text(value) if isinstance(value, str) else value)
            )

        slot = block(
            field("sub_doctrine", "choice"),
            field("rewards", code(12) + struct.pack("<i", 1)),
        )
        folder = block(
            field("grand_doctrine", "plan"),
            field("tracks", block(block(), slot)),
            field("folder", "armed"),
        )
        row = block(field("folder", block(folder)), field("country", "AAA"))
        raw = b"HOI4bin" + field(
            "doctrine", block(field("countries", block(block(), row)))
        )
        _write(self.effects.tokens, "60000\tunused\n")
        self.assertEqual(
            self.effects.at(4, "AAA", raw), self.read(_status("rewards = 1"))
        )
        self.assertEqual(
            self.effects.at(4, "AAA", b"HOI4bin" + field("other", "AAA")), []
        )
