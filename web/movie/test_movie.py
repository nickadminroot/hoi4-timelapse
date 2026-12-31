import gzip
import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from assemble import chapter_text, narration, timing, verify, video_size
from scout import frame_summary, scan
from voice import prepare, stamp


class Production(unittest.TestCase):
    def test_control_is_distinct_from_troop_nationality(self):
        snapshot = {
            "areas": [[9, "AAA", "BBB"]],
            "changes": [[2, "CCC"]],
            "stacks": [
                [2, "DDD", "F:1", 0, 2, 34],
                [0, "DDD", "F:1", 0, 1, 56],
                [1, "DDD", "F:1", 0, 1, 10],
                [2, "DDD", "F:1", 0, 1, 3],
            ],
        }
        cities = {1: [1, 0, 0, 9], 2: [2, 0, 0, 9]}
        self.assertEqual(
            frame_summary(snapshot, cities, {2}), ({1: "BBB", 2: "CCC"}, {"DDD": 37})
        )

    def test_first_observation_after_a_fork_always_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "frames").mkdir()

            def save(name, data):
                (path / f"{name}.gz").write_bytes(
                    gzip.compress(json.dumps(data).encode())
                )

            save(
                "meta",
                {
                    "frames": [{"run": run, "date": "test"} for run in (1, 1, 2)],
                    "events": [],
                },
            )
            save("atlas", {"provinces": [[2, 5, 5, 1, 1, 1]]})
            save("labels", {"cities": {"2": "Город"}})
            for i in range(1, 4):
                save(
                    f"frames/{i}",
                    {"areas": [[1, "AAA", "AAA"]], "changes": [], "stacks": []},
                )
            result = list(scan(path, 1, None, ["ГОРОД"], None, []))
            self.assertEqual([row["frame"] for row in result[1:]], [1, 3])
            fallback = list(scan(path, 1, None, ["2"], None, [], "en"))
            self.assertEqual(fallback, result)
            save("labels-en", {"cities": {"2": "Town"}})
            english = list(scan(path, 1, None, ["town"], None, [], "en"))
            self.assertEqual(english[0]["name"], "Town")
            self.assertEqual(english[1:], result[1:])
            self.assertEqual(list(scan(path, 1, None, ["2"], None, [])), result)

    def test_recordings_and_captions_follow_cut_positions(self):
        plan = {
            "fps": 29,
            "shots": [
                {
                    "title": "Один #1",
                    "beats": [
                        {"text": "З+ал."},
                        {"text": "Дальше!", "frame": 12, "note": ["tag", "text"]},
                    ],
                },
                {
                    "title": "Два",
                    "beats": [{"text": "Готово.", "recording": "two.wav"}],
                },
            ],
        }
        srt = prepare(plan, lambda _, recording: (recording or "one.wav", 0.2))
        a, b = plan["shots"]
        at = round(a["seconds"] * 29)
        self.assertEqual(b["startFrame"], at)
        self.assertEqual(b["beats"][0]["file"], "two.wav")
        self.assertEqual(a["pace"][0][1], 12)
        self.assertAlmostEqual(a["pace"][0][0] * a["seconds"], 1.55)
        self.assertIn(stamp(at / 29 + 0.7) + " --> ", srt)
        self.assertIn("Зал.", srt)
        chapters, _ = chapter_text(plan)
        self.assertIn("Один \\#1", chapters)
        self.assertIn(f"START={at}", chapters)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for i, name in enumerate(("one.wav", "two.wav"), 1):
                with wave.open(str(root / name), "wb") as f:
                    f.setparams((1, 2, 48000, 0, "NONE", ""))
                    f.writeframes(bytes([i, 0]) * 9600)
            narration(root, plan, root / "test.wav")
            with wave.open(str(root / "test.wav")) as f:
                self.assertEqual(
                    f.getnframes(), round((at / 29 + b["seconds"]) * 48000)
                )
                f.setpos(round((at / 29 + 0.7) * 48000) - 1)
                self.assertEqual(f.readframes(2), b"\0\0\2\0")

    def test_europe_is_one_scene_even_with_overlays(self):
        scene = {"seconds": 5.125, "insets": [{"track": 5}, {"from": 15, "to": 18}]}
        plan = {"scene": scene}
        self.assertAlmostEqual(timing(plan), 308 / 60)
        self.assertEqual(plan["fps"], 60)
        self.assertEqual(scene["startFrame"], 0)
        meta, index = chapter_text(plan)
        self.assertIn("END=308", meta)
        self.assertEqual(index, "00:00:00  Европа\n")
        with self.assertRaisesRegex(ValueError, "one European scene"):
            timing({"scene": scene, "shots": [scene]})

    def test_map_chapters_preserve_the_single_clip_and_finale_boundaries(self):
        plan = {
            "fps": 30,
            "scene": {
                "title": "Intro",
                "seconds": 12,
                "chapters": [[2.5, "A"], [7, "B"]],
            },
            "finale": [{"title": "Totals", "seconds": 5}],
        }
        self.assertEqual(timing(plan), 17)
        meta, index = chapter_text(plan)
        self.assertIn("START=0\nEND=75\ntitle=Intro", meta)
        self.assertIn("START=75\nEND=210\ntitle=A", meta)
        self.assertIn("START=210\nEND=360\ntitle=B", meta)
        self.assertIn("00:00:12  Totals", index)
        for invalid in (0, 2.5, 2.501, 12, 13):
            plan["scene"]["chapters"][1][0] = invalid
            with self.assertRaisesRegex(ValueError, "Invalid map chapter"):
                chapter_text(plan)

    def test_bombing_timeline_marker_in_combined_chapter(self):
        chapter = {"compare": "bombing", "seconds": 38, "title": "Bombing"}
        plan = {
            "scene": {"seconds": 3},
            "fps": 30,
            "language": "en",
            "finale": [chapter],
        }
        self.assertEqual(timing(plan), 41)
        meta, index = chapter_text(plan)
        self.assertIn("00:00:21  Industrial downtime", index)
        self.assertIn("START=630\nEND=1230", meta)
        chapter["seconds"] = 18
        self.assertNotIn("downtime", chapter_text(plan)[1])

    def test_english_default_chapter_and_explicit_title(self):
        plan = {"language": "en", "scene": {"seconds": 3}}
        timing(plan)
        self.assertIn("title=Europe", chapter_text(plan)[0])
        plan["scene"]["title"] = "Авторская глава"
        self.assertIn("title=Авторская глава", chapter_text(plan)[0])
        with self.assertRaisesRegex(ValueError, "Unsupported language"):
            timing({"language": "unknown", "scene": {"seconds": 3}})

    def test_optional_voice_preserves_scene_and_comments(self):
        scene = {"comments": [[15, "Баку"]], "beats": [{"text": "Ночь", "frame": 4}]}
        plan = {"scene": scene}
        srt = prepare(plan, lambda *_: ("take.wav", 0.5))
        self.assertIn("00:00:00,700 --> 00:00:01,200", srt)
        self.assertNotIn("shots", plan)
        self.assertEqual(scene["comments"], [[15, "Баку"]])
        self.assertEqual(scene["pace"][0][1], 4)
        self.assertEqual(timing(plan), 2.5)

    def test_finale_rounds_each_new_chapter_once_after_the_map(self):
        plan = {
            "scene": {"seconds": 1.125},
            "finale": [
                {"side": "F:A", "seconds": 1.375, "title": "A"},
                {"side": "F:B", "seconds": 2, "title": "B"},
                {"title": "Compare", "seconds": 1},
            ],
        }
        self.assertEqual(timing(plan), 331 / 60)
        self.assertEqual([s["startFrame"] for s in plan["finale"]], [68, 151, 271])
        meta, index = chapter_text(plan)
        self.assertIn("START=271\nEND=331\ntitle=Compare", meta)
        self.assertEqual(len(index.splitlines()), 4)

    def test_named_fronts_have_separate_markers_within_the_same_clip(self):
        shot = {
            "title": "Fronts",
            "compare": "frontHistory",
            "seconds": 4.125,
            "fronts": [[8, "A"], [[10, 11], "B"], [3, "C"]],
        }
        plan = {"scene": {"seconds": 2}, "fps": 24, "finale": [shot]}
        self.assertEqual(timing(plan), 6.125)
        meta, index = chapter_text(plan)
        self.assertIn("START=48\nEND=81\ntitle=A", meta)
        self.assertIn("START=81\nEND=114\ntitle=B", meta)
        self.assertIn("START=114\nEND=147\ntitle=C", meta)
        self.assertEqual(index.splitlines()[-1], "00:00:04  C")
        self.assertEqual(shot["startFrame"], 48)
        for kind in ["fronts", "frontHistory"]:
            shot["compare"] = kind
            if kind == "frontHistory":
                del shot["fronts"]
            self.assertIn("START=48\nEND=147\ntitle=Fronts", chapter_text(plan)[0])

    def test_silent_statistics_after_narration(self):
        plan = {
            "scene": {"beats": [{"text": "Intro"}]},
            "finale": [{"title": "Report", "seconds": 2}],
        }
        srt = prepare(plan, lambda *_: ("voice.wav", 0.5))
        self.assertEqual(srt.count("-->"), 1)
        self.assertEqual(plan["finale"][0]["startFrame"], 150)
        self.assertEqual(timing(plan), 4.5)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            with wave.open(str(path / "voice.wav"), "wb") as f:
                f.setparams((1, 2, 48000, 0, "NONE", ""))
                f.writeframes(b"\x01\0" * 24000)
            narration(path, plan, path / "mix.wav")
            with wave.open(str(path / "mix.wav")) as f:
                self.assertEqual(f.getnframes(), 216000)
                f.setpos(120000)
                self.assertEqual(f.readframes(96000), bytes(192000))

    def test_mixed_resolutions_are_rejected_before_concatenation(self):
        self.assertEqual(video_size({}), (1920, 1080))
        self.assertEqual(video_size({"resolution": "1080p"}), (1920, 1080))
        with self.assertRaisesRegex(ValueError, "2160p"):
            video_size({"resolution": "invalid"})
        plan = {"resolution": "2160p", "scene": {"seconds": 2}}
        self.assertEqual(timing(plan), 2)
        self.assertEqual(video_size(plan), (3840, 2160))
        stream = {"nb_frames": "120", "r_frame_rate": "60/1"}
        clip = Path("002.mp4")
        with patch("assemble.subprocess.check_output") as probe:

            def metadata(width, height):
                return json.dumps(
                    {"streams": [dict(stream, width=width, height=height)]}
                )

            probe.return_value = metadata(1920, 1080)
            with self.assertRaisesRegex(ValueError, "002.mp4.*3840x2160.*1920x1080"):
                verify(clip, 120, 60, video_size(plan))
            probe.return_value = metadata(3840, 2160)
            verify(clip, 120, 60, video_size(plan))
            with self.assertRaisesRegex(ValueError, "120 frames at 30 fps"):
                verify(clip, 120, 30, video_size(plan))

    def test_invalid_timing(self):
        with self.assertRaises(ValueError):
            prepare(
                {
                    "shots": [{"title": "Test", "beats": [{"text": "x", "pause": -1}]}],
                    "fps": 24,
                },
                None,
            )

    def test_text_only_plan_has_exact_chapters_without_a_voice_pass(self):
        plan = {
            "shots": [
                {"title": "Пролог", "seconds": 0.1875},
                {"title": "Бой", "seconds": 2},
            ]
        }
        self.assertAlmostEqual(timing(plan), 53 / 24)
        self.assertEqual(plan["shots"][1]["startFrame"], 5)
        chapters, _ = chapter_text(plan)
        self.assertIn("END=53", chapters)
        plan["shots"][1]["startFrame"] = 1
        with self.assertRaises(ValueError):
            timing(plan)

    def test_battle_keys_include_location_and_source_frame(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            for k, v in {
                "meta": {
                    "frames": [{"run": 1, "date": "test"}],
                    "events": [
                        {
                            "kind": "naval_battle",
                            "episode": {"type": "naval", "number": 99},
                            "frame": 1,
                            "province": i,
                        }
                        for i in (8, 9)
                    ],
                },
                "atlas": {"provinces": [[8, 23, 45, 0, 0, 0], [9, 25, 17, 0, 0, 0]]},
                "labels": {"cities": {}},
            }.items():
                (path / f"{k}.gz").write_bytes(gzip.compress(json.dumps(v).encode()))
            a, b = scan(path, 1, None, [], None, ["naval_battle"])
            self.assertEqual(a["episodeKey"], "sea-99-8-1")
            self.assertEqual(b["episodeKey"], "sea-99-9-1")
            self.assertEqual((a["x"], a["y"]), (23, 45))
