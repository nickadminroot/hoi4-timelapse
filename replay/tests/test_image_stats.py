"""Isolated PNG selection, ledger cache and historical designer annotations."""

import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay import evolution, image_stats
from replay.core import store


class ImageStats(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, XDG_CACHE_HOME=folder))
        self.root = Path(folder) / "replay"
        self.root.mkdir()
        self.path = self.root / "campaign.sqlite"
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA user_version=9")
        self.film = {
            "camps": "A",
            "finale": [{"compare": "designs"}, {"compare": "production"}],
        }

    def test_text_only_fallback_cannot_silently_replace_designers(self):
        stage = {"revision": 17, "formation": {}}
        series = {"id": "d1", "kind": "division", "tag": "GER", "stages": [stage]}
        data = {"picks": ["d1"], "series": [series]}
        with self.assertRaisesRegex(ValueError, "GER №17"):
            image_stats.check_designs(data, self.film)
        stage["formation"]["grid"] = {"line": {"cells": [{"type": "infantry"}]}}
        with self.assertRaisesRegex(ValueError, "GER №17"):
            image_stats.check_designs(data, self.film)
        data["art"] = {"unit:infantry": "sprite"}
        image_stats.check_designs(data, self.film)

    def export(self, parts):
        return image_stats.export(self.path, self.root, 3, 7, self.film, parts)

    @patch("replay.image_stats.camps", return_value={})
    @patch("replay.movie_stats.report")
    @patch("replay.movie_stats.annotate")
    def test_partial_then_full_then_single(self, annotate, report, _):
        report.side_effect = [
            {"years": [1938]},
            {"years": [1938], "designs": {"series": []}},
        ]
        self.assertNotIn("designs", self.export([1]))
        self.assertEqual(
            report.call_args.args[6]["finale"], [{"compare": "production"}]
        )
        self.assertNotIn("designs", self.export([1]))
        self.assertEqual(report.call_count, 1)
        self.assertIn("designs", self.export([0, 1]))
        self.assertNotIn("designs", self.export([1]))
        self.assertIn("designs", self.export([0]))
        self.assertEqual(report.call_count, 2)
        self.assertEqual(annotate.call_count, 2)
        self.assertEqual(len(self.film["finale"]), 2)

    def test_quick_multi_subset_keeps_leader_below_honours_threshold(self):
        plan = {
            "actors": ["A", "B", "C"],
            "groups": [
                {"code": f"F:M{i}", "leader": tag} for i, tag in enumerate("ABC", 1)
            ],
            "spans": {tag: [(3, 7, f"F:M{i}")] for i, tag in enumerate("ABC", 1)},
        }
        self.film.update(quick=True, camps="multi")
        data = {
            "sides": {
                g["code"]: {
                    "output": {g["leader"]: {1940: 10}},
                    "lost": {},
                    "inflicted": {},
                    "visible": [],
                }
                for g in plan["groups"]
            },
            "honours": {"flags": {}},
        }
        with (
            patch("replay.image_report.camps", return_value=plan),
            patch("replay.image_stats.camps", return_value=plan),
            patch("replay.image_players.players", return_value={}),
            patch("replay.movie_stats.report", return_value=data) as report,
        ):
            result = self.export([3])
        self.assertEqual(
            report.call_args.args[6]["finale"], [{"side": "F:M3", "title": "C"}]
        )
        self.assertEqual(result["sides"]["F:M3"]["visible"], ["C"])
        self.assertEqual(result["honours"]["flags"], {})

    def test_economy_clip_uses_full_movie_order_even_on_a_cold_cache(self):
        codes = ["F:M1", "F:M2", "F:M3"]
        a, b, local = codes
        plan = {
            "groups": [{"code": c, "leader": c} for c in codes],
            "spans": {"A": [(1, 4, a), (5, 7, b)], "B": [(1, 7, local)]},
            "navy": {a: {4: [1, 0, 0]}, local: {}},
        }
        chapters = [{"compare": "camps"}, {"side": b}, {"side": a}, {"compare": "fuel"}]
        self.film.update(quick=True, camps="multi", finale=chapters)

        def render():
            data = image_stats.export(
                self.path, self.root, 3, 7, self.film, [3], video=True
            )
            return list(data["sides"])

        def stats(db, path, selected, first, last, root, film, **options):
            self.assertEqual(film["finale"], [chapters[3]])
            return {"sides": {g["code"]: {} for g in selected["groups"]}}

        with (
            patch("replay.image_stats.camps", return_value=plan),
            patch("replay.image_players.players", return_value={}),
            patch("replay.movie_stats.report", side_effect=stats) as report,
        ):
            self.assertEqual(render(), [b, a])
            projected = report.call_args.args[2]
            self.assertEqual(projected["spans"]["A"], plan["spans"]["A"])
            self.assertEqual(projected["spans"]["B"], [])
            self.assertEqual(projected["navy"], {a: plan["navy"][a]})
            self.assertEqual(render(), [b, a])
            self.assertEqual(report.call_count, 1)
            chapters[2] = {"side": local}
            self.assertEqual(render(), [b, local])
            self.assertEqual(report.call_count, 2)
            self.assertEqual(len(plan["groups"]), 3)
            plan["comparison"] = [a, b]
            chapters[1:3] = [{"compare": "industry"}, {"compare": "construction"}]
            self.assertEqual(render(), [a, b])

    def test_video_keeps_a_designs_only_plan_and_its_own_chapter_numbers(self):
        chapters = [{"compare": "designs", "series": [key]} for key in ("A", "B")]
        self.film.update(quick=True, camps="multi", finale=chapters)
        with (
            patch("replay.image_report.multi_finale") as expand,
            patch("replay.image_stats.camps", return_value={"groups": []}),
            patch("replay.image_players.players", return_value={}),
            patch("replay.movie_stats.report", return_value={}) as report,
        ):
            image_stats.export(self.path, self.root, 3, 7, self.film, [1], video=True)
        expand.assert_not_called()
        self.assertEqual(report.call_args.args[6]["finale"], [chapters[1]])

    def test_cache_changes_with_source_and_report(self):
        def key(film, last=7):
            return image_stats.cache_path(self.path, self.root, 3, last, film)

        first = key(self.film)
        multi = self.film | {"camps": "multi"}
        unchanged = key(multi)
        (self.root / "camp-entries.json").write_text('{"Z":{"from":4,"with":"A"}}')
        self.assertNotEqual(unchanged, key(multi))
        self.assertEqual(first, key(self.film))
        self.assertNotEqual(first, key(self.film, 6))
        self.assertNotEqual(first, key(self.film | {"language": "en"}))
        self.assertNotEqual(first, key(self.film | {"camps": "B"}))
        (self.root / "recording").mkdir()
        (self.root / "recording/saves.tar.zst").touch()
        second = key(self.film)
        self.assertNotEqual(first, second)
        (self.root / "rules.gz").touch()
        self.assertNotEqual(second, key(self.film))

    def test_restore_needs_matching_camp_language_branch_and_every_date(self):
        (self.root / "camps.json").write_text('"A"')
        cache = evolution._cache(
            self.db, self.root, 3, 7, {"language": "ru", "camps": "A"}
        ).with_suffix(".details.gz")
        cache.parent.mkdir(parents=True)
        store(
            cache,
            {
                "versions": {
                    "AA:tank:4": {"effects": {"frame": 3}, "stats": [1]},
                    "AA:tank:5": {"effects": {"frame": 6}, "slots": [2]},
                },
                "art": {"model:4": 1, "model:5": 2, "model:6": 3, "module:x": 4},
            },
        )
        stages = [{"revision": 4, "first": 3}, {"revision": 5, "first": 5}]
        data = {"series": [{"id": "AA:tank:4", "stages": stages}]}

        def restore(options, last=7):
            return evolution.restore_designs(self.db, self.root, 3, last, options, data)

        self.assertFalse(restore(self.film))
        # A failed lookup must not leave a mixture of versions behind.
        self.assertNotIn("stats", stages[0])
        stages[1]["first"] = 6
        self.assertFalse(restore({"camps": "B"}))
        self.assertFalse(restore({"language": "en"}))
        self.assertFalse(restore(self.film, 8))
        self.assertTrue(restore({}))
        self.assertEqual(stages[0]["stats"], [1])
        self.assertEqual(stages[1]["slots"], [2])
        self.assertEqual(data["art"], {"model:4": 1, "model:5": 2, "module:x": 4})
