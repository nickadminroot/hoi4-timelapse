import sqlite3
import tempfile
import unittest
from pathlib import Path

from replay.industry import capacity, capacity_and_damage, frame_damage, reported_totals
from replay.rules import rules


class IndustryTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        schema = Path(__file__).parents[2] / "parser/schema.sql"
        self.db.executescript(schema.read_text())
        self.db.executescript("""
            INSERT INTO nations(frame, tag, autonomy, idea_revision, modifier_revision)
                VALUES(1,'AAA',NULL,0,0), (1,'BBB','subject',1,2);
            INSERT INTO metrics(frame,scope,code,offsite_civ,offsite_mil,offsite_dock,
                trade_in,license_in,trade_out,license_out,active_civ,active_mil,active_dock)
                VALUES(1,'country','AAA',2,1,1,5,2,7,2,1,0,0),
                      (1,'country','BBB',0,0,0,0,0,0,0,0,0,0);
            INSERT INTO industry_accounts(frame,tag,overlord) VALUES(1,'BBB','AAA');
            INSERT INTO states VALUES(1,1,'BBB','BBB'),(1,2,'CCC','AAA'),(1,3,'CCC','AAA');
            INSERT INTO industry_access VALUES(1,1,1,1,NULL,0,NULL),
                (1,2,0,1,'CCC',50,'direct'), (1,3,0,1,'CCC',50,'direct');
            INSERT INTO industry_effects VALUES(1,2,1,'shared'),(1,3,1,'shared');
            INSERT INTO industry_buildings VALUES(1,1,'industrial_complex',10,9,0),
               (1,1,'arms_factory',10,2,0),(1,1,'dockyard',6,6,0),
               (1,2,'industrial_complex',1,1,0),(1,3,'industrial_complex',1,1,0),
               (1,2,'arms_factory',8,6,0),(1,3,'dockyard',4,2,0);
        """)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base, mod = Path(temp.name) / "base", Path(temp.name) / "mod"

        def write(root, path, text):
            file = root / path
            file.parent.mkdir(exist_ok=True, parents=True)
            file.write_text(text)

        write(base, "launcher-settings.json", '{"rawVersion":"1.0"}')
        write(mod, "descriptor.mod", 'name="test"')
        write(
            base,
            "common/modifiers/base.txt",
            "non_core_controller={local_factories=-.6} compliance_effect={local_factories=.2}",
        )
        write(
            base,
            "common/occupation_laws/policy.txt",
            "direct={state_modifier={local_factories=-1}}",
        )
        write(
            mod,
            "common/occupation_laws/policy.txt",
            "direct={state_modifier={local_factories=.15} ai={local_factories=-1}}",
        )
        write(
            mod,
            "common/resistance_compliance_modifiers/boost.txt",
            "shared={state_modifier={local_factories=.1}}",
        )
        write(
            mod,
            "common/autonomous_states/law.txt",
            "autonomy_state={id=subject modifier={cic_to_overlord_factor=.25 mic_to_overlord_factor=.65}}",
        )
        write(
            mod,
            "common/ideas/list.txt",
            "ideas={country={boost={modifier={cic_to_overlord_factor=.2}}}}",
        )
        write(
            mod,
            "common/dynamic_modifiers/local.txt",
            "own={local_factories=development} common={mic_to_overlord_factor=AAA.IndustryShare}",
        )
        write(
            mod,
            "common/decisions/aid.txt",
            "@ships=2 support={ aid={modifier={industrial_factory_donations=1 military_factory_donations=3 dockyard_donations=@ships} ai_will_do={modifier={dockyard_donations=100}}} }",
        )
        self.profile = rules(base, [mod])

    def test_capacity_includes_idle_and_damaged_without_deducting_spending(self):
        # 40% base + 10% compliance + 15% law + 10% group effect.
        # Two states with 0.75 each contribute one civilian factory in total.
        # The subject transfers 3 + 7. The 6 dockyards remain with the subject.
        self.assertEqual(
            capacity(self.db, 1, self.profile), {"AAA": [13, 14, 4], "BBB": [7, 3, 6]}
        )
        self.db.execute(
            "UPDATE metrics SET active_mil=50, trade_out=100, license_out=20"
        )
        self.assertEqual(capacity(self.db, 1, self.profile)["AAA"], [13, 14, 4])
        self.assertEqual(
            self.profile["industry"]["local_factories"]["direct"]["layer"], 1
        )

    def test_damage_counts_inactive_levels_after_access_and_transfers(self):
        self.db.executescript("""
            UPDATE industry_buildings SET partial=99.99999 WHERE healthy<level;
            UPDATE industry_buildings SET healthy=0
                WHERE state=2 AND building='industrial_complex';
            UPDATE metrics SET active_mil=99, active_dock=99, active_civ=99;
        """)
        result = capacity_and_damage(self.db, 1, self.profile)
        a, b = result["AAA"], result["BBB"]
        self.assertEqual(a[:3], [13, 14, 4])
        self.assertEqual(b[:3], [7, 3, 6])
        # Two occupied civs yield one available, half of it damaged. The
        # overlord also gets 3/10 of the subject's single inactive civ.
        self.assertAlmostEqual(a[3], 0.5 + 0.3)
        self.assertAlmostEqual(b[3], 0.7)
        # Two of eight mils in the occupied state, with 75% access, plus
        # 7/10 of the subject's eight. Its dockyards stay with the subject.
        self.assertAlmostEqual(a[4], 1.5 + 5.6)
        self.assertAlmostEqual(b[4], 2.4)
        self.assertEqual((a[5], b[5]), (1.5, 0))
        self.db.execute("UPDATE industry_buildings SET partial=0")
        self.assertEqual(capacity_and_damage(self.db, 1, self.profile), result)
        self.db.execute("UPDATE industry_buildings SET healthy=level")
        self.assertEqual(
            capacity_and_damage(self.db, 1, self.profile),
            {"AAA": [13, 14, 4, 0, 0, 0], "BBB": [7, 3, 6, 0, 0, 0]},
        )

    def test_transfer_includes_undamaged_extra_capacity_in_the_base(self):
        self.db.execute("UPDATE metrics SET offsite_mil=10 WHERE code='BBB'")
        self.db.execute("UPDATE industry_buildings SET healthy=0 WHERE state=1")
        counts = capacity_and_damage(self.db, 1, self.profile)
        self.assertEqual(counts["BBB"], [7, 7, 6, 7, 3.5, 6])
        self.assertEqual(counts["AAA"], [13, 20, 4, 3, 8, 1.5])

    def test_legacy_map_reads_only_saved_access_and_distinguishes_missing(self):
        self.db.execute("PRAGMA query_only=ON")
        self.assertEqual(
            frame_damage(self.db, 1, self.profile),
            capacity_and_damage(self.db, 1, self.profile),
        )
        self.assertIsNone(frame_damage(self.db, 1, {}))
        self.db.execute("PRAGMA query_only=OFF")
        self.db.execute("UPDATE industry_buildings SET healthy=level")
        self.assertEqual(frame_damage(self.db, 1, self.profile), {})
        self.db.execute("PRAGMA user_version=8")
        self.assertIsNone(frame_damage(self.db, 1, self.profile))

    def test_active_ideas_and_saved_script_variables(self):
        self.db.executescript("""
            INSERT INTO idea_sets VALUES(1,1,'boost','country');
            INSERT INTO modifier_sets VALUES(2,1,'common',NULL,1),(2,2,'common',NULL,0);
            INSERT INTO industry_variables VALUES(1,'AAA',0,'industryshare',-.2),
              (1,'BBB',1,'development',.2);
            INSERT INTO industry_effects VALUES(1,1,1,'own');
        """)
        # 12 * .45 for both types. All transfers use the same input and are
        # added once to the master and removed once from the subject.
        self.assertEqual(
            capacity(self.db, 1, self.profile), {"AAA": [15, 12, 4], "BBB": [7, 7, 7]}
        )

    def test_donations_from_multiple_active_targets(self):
        self.db.executescript(
            "INSERT INTO industry_decisions VALUES(1,'AAA',1,'aid'),(1,'AAA',2,'aid')"
        )
        self.assertEqual(capacity(self.db, 1, self.profile)["AAA"], [15, 20, 8])

    def test_host_receives_playset_defined_exile_bonus(self):
        self.db.execute("UPDATE nations SET exile_host='AAA' WHERE tag='BBB'")
        self.db.execute("UPDATE industry_accounts SET legitimacy=25 WHERE tag='BBB'")
        self.profile["defines"] = {
            f"NDefines.NCountry.GIE_{key}": {"value": v}
            for key, v in [
                ("MAX_LEGITIMACY", 50),
                ("HOST_CIC_FROM_LEGITIMACY_MAX", 4),
                ("HOST_MIC_FROM_LEGITIMACY_MAX", 8),
                ("HOST_DOCKYARDS_FROM_LEGITIMACY_MAX", 2),
            ]
        }
        self.assertEqual(capacity(self.db, 1, self.profile)["AAA"], [15, 18, 5])

    def test_only_compare_consecutive_days_in_one_live_report(self):
        self.db.executescript("""
            INSERT INTO frames(frame,run,hours) VALUES (1,1,48),(2,1,72),(3,1,120),(4,2,144),(5,2,168);
            INSERT INTO industry_accounts(frame,tag,report_date,slot,days,factory_days) VALUES
             (1,'AAA',0,1,1,47),(2,'AAA',0,1,2,95),(3,'AAA',0,1,3,130),
             (4,'AAA',0,1,4,160),(5,'AAA',144,2,1,170);
        """)
        self.assertEqual(reported_totals(self.db, 1), {"AAA": 48})
        for n in range(2, 6):
            self.assertEqual(reported_totals(self.db, n), {})
