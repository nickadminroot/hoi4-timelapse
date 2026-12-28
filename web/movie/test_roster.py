import csv
import io
import sqlite3
import unittest

from roster import jump, read, report, seats, spans, trace


class Roster(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE frames(frame,run,hours,date,sha256);
            INSERT INTO frames VALUES (1,1,0,'a','a'),(2,1,24,'b','b'),(3,1,48,'c','c'),(4,2,0,'a','d');
            CREATE TABLE ideas(frame,tag,idea);
            INSERT INTO ideas VALUES (3,'AAA','bot'),(4,'AAA','bot');
        """)
        self.lines = [
            f"{sha}\t1\tP,AAA,1,1\tP,AAA,2,0\tA,AAA,{group},{order},0,0"
            for sha, group, order in [("a", 2, 3), ("b", 6, 11), ("c", 6, 12)]
        ] + ["d\t0\tA,AAA,7,34,0,1"]

    def test_unchanged_lobby_late_mod_signal_and_rollback(self):
        history, tags = read(self.db, self.lines, "bot")
        self.assertEqual(seats(history[2], "AAA"), "P1* P2")
        self.assertEqual(seats(history[3], "AAA"), "?")
        self.assertEqual(
            [
                (v, a.n, b.n)
                for v, a, b in spans(history[:3], lambda f: "AAA" in f.marked)
            ],
            [(False, 1, 2), (True, 3, 3)],
        )
        self.assertIn("#1 → #2", jump(history[:3], "AAA", history[2], 3))
        self.assertEqual(jump(history[3:], "AAA", history[3], 3), "—")
        f = io.StringIO()
        trace(f, history, tags, "bot")
        rows = list(csv.DictReader(io.StringIO(f.getvalue())))
        self.assertEqual([r["idea"] for r in rows], ["", "", "bot", "bot"])
        self.assertEqual(rows[-1]["ai_targets"], "1")
        self.assertFalse(read(self.db, self.lines)[0][2].marked)

    def test_report_language_preserves_lobby_evidence(self):
        history, tags = read(self.db, self.lines, "bot")
        english = report(history, tags, "bot", 35, "en")
        self.assertIn("## Branch 2", english)
        self.assertIn("| AAA | `P1* P2` | #1 a | #3 c |", english)
        self.assertIn("#1 → #2 b · army groups 2 → 6, orders 3 → 11", english)
        self.assertNotRegex(english, "[А-Яа-яЁё]")
        self.assertIn("группы 2 → 6, приказы 3 → 11", report(history, tags, "bot", 35))
        self.assertIn("Use `--tag`", report(history, [], "bot", 35, "en"))

    def test_return_unassigned_seat_and_absent_lobby_remain_distinct(self):
        history, tags = read(
            self.db,
            ["a\t1\tP,---,1,1", "b\t1", "c\t0", "d\t1\tP,AAA,1,0"],
            "bot",
            ["BBB"],
        )
        self.assertEqual(tags, ["---", "AAA", "BBB"])
        self.assertEqual([seats(f, "AAA") for f in history], ["—", "—", "?", "P1"])
        text = report(history, tags, "bot", 35)
        self.assertIn("| --- | `P1*` | #1 a | #1 a |", text)
        self.assertIn("| AAA | #3 c | #3 c | — |", text)
        self.assertIn("| AAA | #4 a | #4 a | — |", text)

    def test_missing_or_changed_save_rejected(self):
        for lines in (self.lines[:-1], self.lines * 2, list(reversed(self.lines))):
            with self.assertRaises(ValueError):
                read(self.db, lines)
