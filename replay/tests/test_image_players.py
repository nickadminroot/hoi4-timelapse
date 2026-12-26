"""Automatic static sheets should only include confirmed player encounters."""

import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.core import store
from replay.image_players import fronts, players


class ImagePlayers(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(
            patch.dict(os.environ, XDG_CACHE_HOME=str(self.root / "cache"))
        )
        self.db = db = sqlite3.connect(self.root / "campaign.sqlite")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE frames(frame, run, hours, game_id, sha256, bytes);
            CREATE TABLE player_seats(frame, tag, seats);
            CREATE TABLE player_assignments(frame, tag, alias);
            CREATE TABLE ideas(frame, tag, idea);
            INSERT INTO ideas VALUES (5, 'AAA', 'smart_bots'), (6, 'AAA', 'smart_bots'),
                                     (1, 'BBB', 'smart_bots'), (2, 'BBB', 'smart_bots'),
                                     (4, 'CCC', 'supply_bot_fix_not_in_war');
        """)
        for n in range(1, 9):
            db.execute(
                "INSERT INTO frames VALUES (?,1,?,1,?,128)", (n, n * 24, f"{n:064x}")
            )
            db.executemany(
                "INSERT INTO player_seats VALUES (?,?,?)",
                [(n, "AAA", 2 if n <= 2 else 1), (n, "---", 1), (n, "BOT", 0)],
            )
        db.executescript("""
            INSERT INTO player_seats VALUES (1,'BBB',1), (2,'BBB',1),
                                            (3,'CCC',1), (4,'CCC',1), (6,'CCC',1);
        """)
        self.counts = [
            (0, 0),
            (0, 0),
            (5, 9),
            (6, 10),
            (7, 11),
            (7, 10),
            (1, 2),
            (3, 5),
        ]
        self.lines = [
            f"{n:064x}\t1\tP,AAA,1,1\tA,AAA,{g},{o},0,0\tA,CCC,4,1,1,0\n"
            for n, (g, o) in enumerate(self.counts, 1)
        ]

    def imported_orders(self):
        self.db.execute("CREATE TABLE army_orders(frame, tag, groups, orders)")
        self.db.executemany(
            "INSERT INTO army_orders VALUES (?, 'AAA', ?, ?)",
            [(n, g, o) for n, (g, o) in enumerate(self.counts, 1)],
        )

    def recording(self):
        (self.root / "campaign.json").write_text("{}")
        (self.root / "recording").mkdir()
        return self.enterContext(patch("replay.image_players.subprocess.Popen"))

    def test_coop_gaps_bot_only_and_return_without_originals(self):
        self.assertEqual(
            players(self.db, self.root, 1, 8, {}),
            {
                "AAA": [[1, 4], [7, 8]],
                "CCC": [[3, 4], [6, 6]],
            },
        )
        self.db.execute("DROP TABLE ideas")
        self.assertEqual(players(self.db, self.root, 2, 7, None)["AAA"], [[2, 7]])
        self.db.execute("DELETE FROM player_seats")
        self.assertEqual(players(self.db, self.root, 1, 8, {}), {})

    def test_reviewed_intervals_and_country_list_override_every_signal(self):
        self.db.execute("DROP TABLE player_assignments")
        launch = self.recording()
        film = {
            "playerCountries": ["AAA", "DDD"],
            "playerPeriods": {"BBB": [[1, 3], [5, 9]]},
        }
        with patch("replay.image_players._orders") as orders:
            self.assertEqual(
                players(self.db, self.root, 2, 6, film), {"BBB": [[2, 3], [5, 6]]}
            )
            film["playerPeriods"] = {}
            self.assertEqual(players(self.db, self.root, 2, 6, film), {})
            del film["playerPeriods"]
            self.assertEqual(
                players(self.db, self.root, 2, 6, film),
                {"AAA": [[2, 6]], "DDD": [[2, 6]]},
            )
            orders.assert_not_called()
        launch.assert_not_called()

    def test_imported_orders_need_no_recording_or_cache(self):
        self.imported_orders()
        with patch("replay.image_players._legacy_orders") as fallback:
            self.assertEqual(
                players(self.db, self.root, 1, 8, {}),
                {
                    "AAA": [[1, 2], [7, 8]],
                    "CCC": [[3, 4], [6, 6]],
                },
            )
            # A jump in only one counter is insufficient.
            self.db.execute("UPDATE army_orders SET groups=1")
            self.assertEqual(
                players(self.db, self.root, 1, 8, {})["AAA"], [[1, 4], [7, 8]]
            )
            fallback.assert_not_called()

    def test_old_import_without_lobby_tables_uses_one_verified_scan(self):
        self.db.executescript("DROP TABLE player_assignments; DROP TABLE player_seats;")
        launch = self.recording()
        proc = launch.return_value.__enter__.return_value
        proc.stdout = iter(self.lines)
        proc.wait.return_value = 0
        expected = {"AAA": [[1, 2], [7, 8]]}
        self.assertEqual(players(self.db, self.root, 1, 8, {}), expected)
        (self.root / "recording").rmdir()
        self.assertEqual(players(self.db, self.root, 1, 8, {}), expected)
        launch.assert_called_once()

    def test_legacy_scan_is_cached_across_ranges_and_missing_archive(self):
        launch = self.recording()
        proc = launch.return_value.__enter__.return_value
        proc.stdout = iter(self.lines)
        proc.wait.return_value = 0
        self.assertEqual(players(self.db, self.root, 1, 5, {})["AAA"], [[1, 2]])
        self.assertEqual(players(self.db, self.root, 1, 8, {})["AAA"], [[1, 2], [7, 8]])
        launch.assert_called_once()
        (self.root / "recording").rmdir()
        self.assertEqual(players(self.db, self.root, 1, 8, {})["AAA"], [[1, 2], [7, 8]])
        # Branches come from this import, and a different recording must miss the cache.
        self.db.execute("UPDATE frames SET run=2 WHERE frame=5")
        self.assertEqual(players(self.db, self.root, 1, 8, {})["AAA"], [[1, 4], [7, 8]])
        self.db.execute("UPDATE frames SET run=1, sha256=? WHERE frame=5", ("a" * 64,))
        self.db.commit()
        self.assertEqual(players(self.db, self.root, 1, 8, {})["AAA"], [[1, 4], [7, 8]])
        launch.assert_called_once()

    def test_failed_short_extra_or_mismatched_recording_cannot_poison_cache(self):
        launch = self.recording()
        proc = launch.return_value.__enter__.return_value
        invalid = [
            (self.lines, 1),
            (self.lines[:-1], 0),
            (self.lines * 2, 0),
            (reversed(self.lines), 0),
        ]
        for lines, code in invalid:
            proc.stdout = iter(lines)
            proc.wait.return_value = code
            self.assertEqual(
                players(self.db, self.root, 1, 8, {})["AAA"], [[1, 4], [7, 8]]
            )
        proc.stdout = iter(self.lines)
        self.assertEqual(players(self.db, self.root, 1, 8, {})["AAA"], [[1, 2], [7, 8]])
        self.assertEqual(launch.call_count, len(invalid) + 1)

    def test_do_not_move_a_marker_across_a_branch_gap_or_stale_observation(self):
        self.imported_orders()
        for update in ("run = 2", "hours = hours - 24 * 40"):
            self.db.execute(f"UPDATE frames SET {update} WHERE frame <= 3")
            self.assertEqual(
                players(self.db, self.root, 1, 8, {})["AAA"], [[1, 4], [7, 8]]
            )
            self.db.execute("UPDATE frames SET run = 1, hours = frame * 24")
        self.db.execute("DELETE FROM player_seats WHERE tag='AAA' AND frame=3")
        self.assertEqual(
            players(self.db, self.root, 1, 8, {})["AAA"], [[1, 2], [4, 4], [7, 8]]
        )

    def test_only_actual_division_owners_in_the_same_battle_and_control_period(self):
        self.db.executescript("""
            CREATE TABLE land_combat(frame,battle,province,attacker,tags);
            CREATE TABLE land_participants(frame,battle,attacker,id_type,raw_id);
            CREATE TABLE division_ids(id_type,raw_id,unit);
            CREATE TABLE units(frame,kind,unit,tag,people);
            INSERT INTO division_ids VALUES (2,1,101), (2,2,102), (2,3,103);
        """)
        (self.root / "frames").mkdir()
        for n in range(1, 5):
            store(
                self.root / "frames" / f"{n}.gz",
                {
                    "nations": {
                        "AAA": ["V"],
                        "HOST": ["X"],
                        "BBB": ["Y"],
                        "BOT": ["Y"],
                    },
                    "fronts": [
                        {
                            "id": 1,
                            "track": 42,
                            "a": "X",
                            "b": "Y",
                            "edges": [[0, 5, 6]],
                        }
                    ],
                    "stacks": [
                        [5, tag, side, 1, 1, 100, *([0] * 7), 0]
                        for tag, side in [("AAA", "X"), ("BBB", "Y")]
                    ],
                },
            )
            for side, (tag, owner) in enumerate(
                [("HOST", 1), ("BBB", 3 if n == 3 else 2)]
            ):
                self.db.execute(
                    "INSERT INTO land_combat VALUES (?,1,5,?,?)", (n, side, tag)
                )
                self.db.execute(
                    "INSERT INTO land_participants VALUES (?,1,?,2,?)", (n, side, owner)
                )
            for unit, tag in enumerate(("AAA", "BBB", "BOT"), 101):
                self.db.execute(
                    "INSERT INTO units VALUES (?,'D',?,?,100)", (n, unit, tag)
                )
        self.db.execute("UPDATE frames SET hours=frame*168")
        periods = {"AAA": [[2, 3]], "BBB": [[1, 4]]}
        # Save 3 is only a bot fight. The last report does not add a week.
        self.assertEqual(fronts(self.db, self.root, 1, 4, periods), {})
        periods["AAA"] = [[1, 3]]
        self.assertEqual(
            fronts(self.db, self.root, 1, 4, periods),
            {42: [{"from": 1, "to": 3, "players": ["AAA", "BBB"]}]},
        )
        self.assertEqual(fronts(self.db, self.root, 2, 2, periods), {})
        self.assertEqual(fronts(self.db, self.root, 3, 3, periods), {})
        self.assertEqual(fronts(self.db, self.root, 1, 4, {}), {})
        self.db.execute("DROP TABLE land_participants")
        self.assertEqual(fronts(self.db, self.root, 1, 4, periods), {})
