"""Camp selection from synthetic bilateral war records, with no raw saves."""

import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from replay.image_war import choose_anchor


class ImageWar(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.db = db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE frames(frame INTEGER PRIMARY KEY, hours, run);
            CREATE TABLE wars(frame,a,b,start_hours,casualties_a,casualties_b);
            CREATE TABLE output_rates(frame,tag,kind,speed);
            INSERT INTO frames VALUES (1,0,1),(2,48,1),(3,48,1),(4,60,1),(5,84,1),
                                      (6,0,2),(7,24,2);
        """)

    def anchor(self, first=1, last=5):
        return choose_anchor(self.db, self.root, first, last)

    def test_peace_and_separate_branches(self):
        self.db.executescript("""
            INSERT INTO wars VALUES (6,'A','B',0,10000,0);
            INSERT INTO output_rates VALUES (1,'A','M',9000),(6,'B','M',1);
        """)
        self.assertIsNone(self.anchor())
        self.assertEqual(self.anchor(6, 7), "B")
        with self.assertRaisesRegex(ValueError, "branch"):
            self.anchor(1, 7)
        with self.assertRaisesRegex(ValueError, "branch"):
            self.anchor(6, 8)

    def test_multiple_participants_outweigh_a_larger_single_pair(self):
        # A and D never fight each other. B-C carries the same war across
        # the snapshots. X-Y has the same start hour but no shared combatant.
        self.db.executescript("""
            INSERT INTO wars VALUES (2,'A','B',24,10,20),(2,'C','B',31,0,5),
                (4,'C','B',31,0,10),(4,'C','D',55,20,15),(4,'X','Y',24,40,25);
            INSERT INTO output_rates VALUES (1,'D','M',30),(1,'A','M',20),
                (1,'X','M',200),(1,'Z','M',500);
        """)
        self.assertEqual(self.anchor(), "D")

    def test_repeated_saves_reversals_and_corrections(self):
        # Count A's peak 50 and B's peak 30 exactly once. Summing snapshots
        # would beat 81. Using only the final or largest row would miss 79.
        self.db.executescript("""
            INSERT INTO wars VALUES (1,'A','B',-6,50,5),(2,'B','A',-6,30,40),
                (3,'B','A',-6,30,40),(4,'A','B',-6,45,25),(5,'X','Y',80,81,0);
            INSERT INTO output_rates VALUES (1,'B','M',90),(1,'Y','M',10);
        """)
        self.assertEqual(self.anchor(), "Y")
        self.db.execute("UPDATE wars SET casualties_a=79 WHERE a='X'")
        self.assertEqual(self.anchor(), "B")

    def test_successive_wars_of_one_country_do_not_merge(self):
        self.db.executescript("""
            INSERT INTO wars VALUES (1,'A','B',0,60,0),(3,'A','C',40,55,0),
                (4,'A','B',54,35,0),(5,'X','Y',63,85,0);
            INSERT INTO output_rates VALUES (1,'A','M',500),(1,'X','M',1);
        """)
        self.assertEqual(self.anchor(), "X")

    def test_new_declaration_in_an_ongoing_coalition_resets_its_counter(self):
        # A-B accounts for 50 + 43, while B-C continues across both episodes.
        self.db.executescript("""
            INSERT INTO wars VALUES (2,'A','B',0,49,1),(2,'C','B',1,1,1),
                (4,'A','B',50,37,6),(4,'C','B',1,2,2),(5,'X','Y',60,90,0);
            INSERT INTO output_rates VALUES (1,'A','M',1),(1,'X','M',500);
        """)
        self.assertEqual(self.anchor(), "A")

    def test_gap_in_recorded_contacts_is_not_evidence_of_a_coalition(self):
        self.db.executescript("""
            INSERT INTO wars VALUES (1,'A','B',0,5,0),(3,'A','C',40,20,0),
                (4,'A','B',0,10,0),(5,'X','Y',63,25,0);
            INSERT INTO output_rates VALUES (1,'A','M',500),(1,'X','M',1);
        """)
        self.assertEqual(self.anchor(), "X")

    def test_tie_break_by_participants_then_stable_tag(self):
        self.db.executescript("""
            INSERT INTO wars VALUES (4,'B','A',50,25,5),(4,'E','D',50,10,10),
                (4,'F','D',53,5,5);
            INSERT INTO output_rates VALUES (1,'A','M',900),
                (1,'F','M',5),(1,'E','M',5);
        """)
        self.assertEqual(self.anchor(), "E")
        self.assertEqual(self.anchor(4, 4), "D")

    def test_integrate_only_positive_military_rates_across_entire_branch(self):
        # B made (7+3)*2=20 IC before entering the war. A made 30*0.5=15.
        # The duplicated hour and last frame have no production interval.
        self.db.executescript("""
            INSERT INTO wars VALUES (4,'A','B',58,0,0);
            INSERT INTO output_rates VALUES (1,'B','M',7),(1,'B','M',3),
                (1,'B','M',-10),(1,'A','D',500),(1,'A','C',300),
                (2,'A','M',500),(3,'A','M',30),(5,'A','M',500);
        """)
        prefs = self.root / "camps.json"
        prefs.write_text('"A"')
        self.db.execute("PRAGMA query_only=ON")
        self.assertEqual(self.anchor(), "B")
        self.assertEqual(self.anchor(2, 5), "A")
        self.assertEqual(prefs.read_text(), '"A"')
        self.assertEqual(list(self.root.iterdir()), [prefs])
