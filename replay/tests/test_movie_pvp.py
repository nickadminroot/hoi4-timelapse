import io
import sqlite3
import unittest

from replay.movie_pvp import contacts, player_fronts, restrict, roster


class PlayerFronts(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE frames(frame,run,hours,date,game_id);
            CREATE TABLE land_combat(frame,battle,province,attacker,tags);
            CREATE TABLE land_participants(frame,battle,attacker,id_type,raw_id);
            CREATE TABLE division_ids(id_type,raw_id,unit);
            CREATE TABLE units(frame,kind,unit,tag,people);
        """)
        self.csv = "frame,run,date,tag,lobby,idea\n"
        for n in range(1, 10):
            run = 1 if n < 9 else 2
            db.execute(
                "INSERT INTO frames VALUES (?,?,?,?,1)", (n, run, n * 24, str(n))
            )
            for i, (tag, seat) in enumerate(
                [
                    ("VOL", "P1* P2"),
                    ("FOE", "P3*"),
                    ("BOT", "—"),
                    ("UNK", "?"),
                    ("---", "P4"),
                ]
            ):
                idea = "cpu" if tag == "FOE" and n == 5 else ""
                self.csv += f"{n},{run},{n},{tag},{seat},{idea}\n"
                if n == 1:
                    db.execute("INSERT INTO division_ids VALUES (2,?,?)", (i, 100 + i))
                db.execute(
                    "INSERT INTO units VALUES (?,'D',?,?,500)", (n, 100 + i, tag)
                )
        self.players = roster(db, io.StringIO(self.csv))
        # The volunteer's actual owner is VOL while combat records name HOST.
        self.frame = {
            "fronts": [{"id": 3, "track": 7, "a": "A", "b": "B", "edges": [[0, 5, 6]]}],
            "nations": {"HOST": ["A"], "FOE": ["B"], "BOT": ["B"], "VOL": ["V"]},
            "stacks": [
                [5, t, s, 3, 1, 500, *([0] * 7), 1000]
                for t, s in (("VOL", "A"), ("FOE", "B"))
            ],
        }

    def fight(self, n, left=0, right=1, bid=4):
        for side, owner in enumerate((left, right)):
            self.db.execute(
                "INSERT INTO land_combat VALUES (?,?,5,?,?)",
                (n, bid, side, "FOE" if side else "HOST"),
            )
            self.db.execute(
                "INSERT INTO land_participants VALUES (?,?,?,2,?)",
                (n, bid, side, owner),
            )

    def test_seats_are_deduplicated_and_uncertain_transfers_excluded(self):
        players = roster(self.db, io.StringIO(self.csv), [("FOE", "3", "4")])
        for n in range(1, 10):
            self.assertEqual(players[n], {"VOL"} if n in (3, 4, 5) else {"VOL", "FOE"})
        for data in (
            self.csv.replace("1,1,1,VOL", "1,1,2,VOL"),
            self.csv.split("9,2,9,VOL")[0],
        ):
            with self.assertRaises(ValueError):
                roster(self.db, io.StringIO(data))
        with self.assertRaisesRegex(ValueError, "branch"):
            player_fronts(self.db, players, 1, 9, lambda _: self.frame)

    def test_require_the_same_battle_and_assigned_line(self):
        self.fight(1, right=2)
        self.fight(1, left=3, bid=5)
        self.assertFalse(
            player_fronts(self.db, self.players, 1, 8, lambda _: self.frame)
        )
        self.fight(2)
        self.assertEqual(
            list(contacts(self.db, 2, self.frame, self.players[2])),
            [(7, True, {"VOL", "FOE"})],
        )
        self.frame["stacks"][0][-1] += 1
        self.assertFalse(list(contacts(self.db, 2, self.frame, self.players[2])))

    def test_remove_bot_opening_gap_and_tail_and_keep_quiet_days(self):
        for n in (1, 2, 4, 5, 6, 7, 8):
            self.fight(n, right=2 if n in (1, 7, 8) else 1)
        self.assertEqual(
            player_fronts(self.db, self.players, 1, 8, lambda _: self.frame),
            {
                7: [
                    {"from": 2, "to": 4, "players": ["FOE", "VOL"]},
                    {"from": 6, "to": 7, "players": ["FOE", "VOL"]},
                ],
            },
        )

    def test_week_is_elapsed_time_in_one_uninterrupted_player_span(self):
        for n in (1, 4, 6, 8):
            self.fight(n)

        def fronts():
            return player_fronts(
                self.db, self.players, 1, 8, lambda _: self.frame, min_hours=168
            )

        self.assertEqual(fronts(), {})  # gap at 5 separates two short contacts
        self.players[5].add("FOE")
        self.assertEqual(fronts()[7][0]["to"], 8)  # exactly 168 hours
        self.db.execute("UPDATE frames SET hours=hours-1 WHERE frame=8")
        self.assertEqual(fronts(), {})
        self.db.execute("UPDATE frames SET hours=24 WHERE frame<=8")
        self.assertEqual(fronts(), {})
        self.players[5].remove("FOE")
        self.db.execute("UPDATE frames SET hours=CASE WHEN frame<4 THEN 0 ELSE 168 END")
        self.assertEqual(
            fronts(), {7: [{"from": 1, "to": 4, "players": ["FOE", "VOL"]}]}
        )

    def test_filter_both_chapters_and_preserve_page_duration(self):
        labels = [[7, "North"], [8, "South"]]
        parts = [
            {"compare": "fronts", "seconds": 9, "fronts": labels},
            {"compare": "frontHistory", "seconds": 24, "fronts": labels},
        ]
        periods = {7: [{"from": 1, "to": 3, "players": ["VOL", "FOE"]}]}
        result = restrict({"finale": parts}, periods)
        self.assertEqual(result["playerFronts"], periods)
        self.assertEqual(
            [p["fronts"] for p in result["finale"]], [labels[:1], labels[:1]]
        )
        self.assertEqual([p["seconds"] for p in result["finale"]], [9, 12])
        with self.assertRaisesRegex(ValueError, "No player encounters"):
            restrict({"finale": parts}, {})

    def test_grouped_fronts_preserve_one_page_per_surviving_group(self):
        part = {
            "compare": "frontHistory",
            "title": "Theatres",
            "seconds": 36,
            "fronts": [[[1, 2, 3], "First"], [[4, 5], "Second"], [6, "Third"]],
        }
        result = restrict({"finale": [part]}, {1: [], 3: [], 6: []})
        self.assertEqual(result["finale"][0]["seconds"], 24)
        self.assertEqual(
            result["finale"][0]["fronts"], [[[1, 3], "First"], [6, "Third"]]
        )
        self.assertEqual(part["fronts"][0][0], [1, 2, 3])
