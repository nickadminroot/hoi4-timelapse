"""Country effects from a synthetic playset and dated, literal-key HOI4bin saves."""

import sqlite3
import struct
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.design_country import _INSPECTOR, Effects, _decisions


def _token(value):
    if isinstance(value, bytes):
        return b"\x03\0" + value + b"\x04\0"
    if isinstance(value, str):
        return struct.pack("<HH", 15, len(value)) + value.encode("ascii")
    if isinstance(value, float):
        return struct.pack("<Hq", 13, round(value * 100000))
    return struct.pack("<Hi", 12, value)


def _fields(**fields):
    return b"".join(_token(key) + b"\x01\0" + _token(v) for key, v in fields.items())


def _save(country, characters=b""):
    return b"HOI4bin" + _fields(
        countries=_fields(BBB=country, AAA=country),
        character_manager=_fields(dynamic=characters),
    )


class CountryTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        game, mod = base / "game", base / "mod"
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        schema = Path(__file__).parents[2] / "parser/schema.sql"
        self.db.executescript(schema.read_text())
        self.db.executescript("""
            INSERT INTO nations(frame,tag,ruling_party,idea_revision,advisor_revision,
                                current_focus,continuous_focus,focus_paused,economy_law)
              VALUES (1,'AAA','left',1,1,'works',1,0,'law'),
                     (2,'AAA','right',2,2,'works',1,1,NULL),
                     (1,'BBB','left',2,2,'works',0,0,NULL);
            INSERT INTO idea_sets VALUES
              (1,1,'law','economy'), (1,2,'spirit','army_spirit'), (1,3,'law','economy'),
              (1,4,'expired','country'), (1,5,'conditional','country'), (1,6,'lost','country'),
              (1,7,'extra','country'), (2,1,'later','country');
            INSERT INTO timed_ideas VALUES (1,'AAA','expired',0), (1,'AAA','spirit',3);
            INSERT INTO advisor_sets VALUES (1,1,'staff',7,'person','');
            INSERT INTO party_profiles(profile,ideology,leader) VALUES (1,'green',7),(2,'blue',8);
            INSERT INTO party_popularity VALUES (1,'AAA','left',1,1),(1,'AAA','right',0,2);
            PRAGMA query_only = ON;
        """)

        def write(path, text):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

        tokens = base / "synthetic.tsv"
        write(tokens, "9999\tunused\n")
        write(game / "launcher-settings.json", '{"rawVersion":"1"}')
        write(mod / "descriptor.mod", 'replace_path="common/ideas"')
        write(
            game / "common/ideas/base.txt",
            "ideas={country={lost={modifier={attack=100}}}}",
        )
        # Only the outer container is unclosed, as in some shipped scripts.
        write(
            mod / "common/ideas/laws.txt",
            """
            @discount=-.03
            ideas={
                country={
                    later={modifier={army_strength_factor=.1}}
                    expired={modifier={attack=100}}
                    conditional={do_effect={has_war=yes} modifier={attack=50}}
                    extra={traits={manager manager}}
                }
                economy={law={modifier={supply_consumption_factor=-.08}}}
                army_spirit={spirit={
                    equipment_bonus={ gun={instant=yes defense=.1} plane={air_range=4} }
                    equipment_bonus={ hull={build_cost_ic=@discount instant=yes} }
                    targeted_modifier={tag=BBB attack_bonus_against=2}
                    ai_will_do={modifier={factor=100}}
                    on_add={modifier={attack=2}}
                }}
        """,
        )
        write(
            game / "common/country_leader/test.txt",
            "leader_traits={chief={army_attack_factor=99}}",
        )
        write(
            mod / "common/country_leader/test.txt",
            """
            leader_traits={
                manager={equipment_bonus={armor={instant=yes maximum_speed=.1}}}
                chief={army_attack_factor=.06 hidden_modifier={army_org_factor=.03}}
                president={army_morale_factor=.08}
                other={army_org_factor=1}
            }
        """,
        )
        write(
            game / "common/dynamic_modifiers/dynamic.txt",
            """
            reserve={icon=banner army_org_factor=Managed_Org custom_modifier_tooltip=tooltip
                     enable={always=yes} supply_consumption_factor=Consumption}
            unknown={army_attack_factor=Missing}
            disabled={army_defence_factor=1}
            mixed={army_org_factor=AAA.Managed_Org constant=-.07 unproven=BBB.Managed_Org}
        """,
        )
        write(
            game / "common/continuous_focus/loop.txt",
            "continuous_focus_palette={focus={id=works modifier={air_range_factor=.2}}}",
        )
        write(
            game / "common/decisions/choice.txt",
            """
            group={
                order={modifier={army_attack_factor=.02} complete_effect={army_attack_factor=5}}
                waiting={modifier={army_attack_factor=1}}
            }
        """,
        )
        self.reader = Effects(self.db, [game, mod], tokens)

    def rows(self, save=b"", frame=1, tag="AAA"):
        values = self.reader.at(frame, tag, save)
        result = {v["source"].removeprefix(f"country:{tag}:"): v for v in values}
        self.assertEqual(len(values), len(result))
        return result

    def test_removal_timers_require_an_active_choice_and_do_not_stack(self):
        timers = """    decisions_taken = {
      "rally"
      "expired"
      "cooldown"
      "former"
    }
    decision_to_remove = {
      decision = "rally"
      days = 24
    }
    decision_to_remove = {
      decision = "expired"
      days = 0
    }
    decision_to_remove = {
      decision = "not_taken"
      days = 7
    }
    decision_to_re_enable = {
      decision = "cooldown"
      days = 24
    }
"""
        self.assertEqual(_decisions(timers), [("rally", "0")])
        duplicate = """    active_timed_decision = {
      decision = "rally"
      days = 24
      state = completed
    }
"""
        self.assertEqual(_decisions(timers + duplicate), [("rally", "0")])

    def test_laws_spirits_idea_traits_and_scope(self):
        a = self.rows()
        self.assertEqual(
            a.keys(), {"idea:law", "idea:spirit", "idea:extra", "focus:works"}
        )
        self.assertEqual(a["idea:law"]["country"], {"supply_consumption_factor": -0.08})
        self.assertEqual(
            a["idea:spirit"]["equipment"],
            {"gun": {"defense": 0.1}, "hull": {"build_cost_ic": -0.03}},
        )
        self.assertNotIn("country", a["idea:spirit"])
        self.assertEqual(
            a["idea:extra"]["equipment"], {"armor": {"maximum_speed": 0.1}}
        )
        self.assertEqual(a["focus:works"]["country"], {"air_range_factor": 0.2})
        self.assertEqual(self.rows(frame=2).keys(), {"idea:later"})
        self.assertEqual(self.rows(tag="BBB").keys(), {"idea:later"})
        self.assertEqual(self.rows(frame=3), {})
        self.assertEqual(self.rows(), a)

    @unittest.skipUnless(_INSPECTOR.is_file(), "Build the binary inspector")
    def test_daily_cache_then_named_variables_and_rollback(self):
        def save(*values):
            active = _fields(
                modifier="reserve", enabled=1, value=b"".join(map(_token, values))
            )
            mods = _fields(modifier=active) * 2
            for key, enabled in [("unknown", 1), ("mixed", 1), ("disabled", 0)]:
                mods += _fields(modifier=_fields(modifier=key, enabled=enabled))
            return _save(
                _fields(
                    dynamic_modifier=mods,
                    variables=_fields(managed_org=0.05, consumption=0.12),
                )
            )

        day = self.rows(save(-0.02, 0.03))
        self.assertEqual(
            day["dynamic:reserve"]["country"],
            {"army_org_factor": -0.02, "supply_consumption_factor": 0.03},
        )
        self.assertEqual(
            day["dynamic:mixed"]["country"],
            {"army_org_factor": 0.05, "constant": -0.07},
        )
        self.assertNotIn("dynamic:unknown", day)
        self.assertNotIn("dynamic:disabled", day)
        fallback = self.rows(save(0.8), frame=2)
        self.assertEqual(
            fallback["dynamic:reserve"]["country"],
            {"army_org_factor": 0.05, "supply_consumption_factor": 0.12},
        )
        self.assertEqual(self.rows(save(-0.02, 0.03)), day)

    @unittest.skipUnless(_INSPECTOR.is_file(), "Build the binary inspector")
    def test_only_current_ruling_role_and_appointed_slot(self):
        advisors = _fields(advisor=_fields(slot="navy", traits=_token("other")))
        advisors += _fields(
            advisor=_fields(
                slot="staff",
                traits=_token("chief"),
                dynamic_template=_fields(traits=_token("other")),
            )
        )
        roles = _fields(
            country_leader=_fields(ideology="orange", traits=_token("other"))
        )
        roles += _fields(
            country_leader=_fields(ideology="green", traits=_token("president"))
        )
        people = _fields(
            character=_fields(
                id=_fields(id=7),
                advisors=advisors,
                country_leaders=roles,
                field_marshal=_fields(traits=_token("other")),
            )
        )
        people += _fields(character=_fields(id=_fields(id=8), country_leaders=roles))
        data = _save(b"", people)
        rows = self.rows(data)
        self.assertEqual(
            rows["advisor:7:staff"]["country"],
            {"army_attack_factor": 0.06, "army_org_factor": 0.03},
        )
        self.assertEqual(
            rows["country_leader:7:green"]["country"], {"army_morale_factor": 0.08}
        )
        self.assertEqual(len(rows), 6)
        self.assertEqual(self.rows(data, frame=2).keys(), {"idea:later"})

    @unittest.skipUnless(_INSPECTOR.is_file(), "Build the binary inspector")
    def test_completed_decision_and_non_doctrine_instant_award(self):
        decisions = b"".join(
            _fields(
                active_timed_decision=_fields(decision=name, state=state, days=days)
            )
            for name, state, days in [
                ("order", "completed", 1),
                ("waiting", "active", 6),
                ("waiting", "completed", 0),
                ("waiting", "re_enable_cooldown", 5),
            ]
        )

        def award(i, instant, **metadata):
            return _token(
                _fields(
                    id=i,
                    name="grant",
                    hull=_fields(instant=instant, reliability=0.04),
                    **metadata,
                )
            )

        grants = (
            award(0, 1) + award(1, 1, prefix="MODIFIER_DOCTRINE_PREFIX") + award(2, 0)
        )
        save = _save(
            _fields(
                decision_status=decisions,
                production=_fields(named_equipment_bonuses=grants),
            )
        )
        rows = self.rows(save, frame=2)
        self.assertEqual(
            rows.keys(), {"idea:later", "decision:order:0", "named:0:grant"}
        )
        self.assertEqual(
            rows["named:0:grant"]["equipment"], {"hull": {"reliability": 0.04}}
        )
        self.assertEqual(
            rows["decision:order:0"]["country"], {"army_attack_factor": 0.02}
        )
