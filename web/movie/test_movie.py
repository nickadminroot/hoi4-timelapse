import gzip
import json
import tempfile
import unittest
import wave
from pathlib import Path

from assemble import chapter_text, narration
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
        self.assertEqual(frame_summary(snapshot, cities, {2}), ({1: "BBB", 2: "CCC"}, {"DDD": 37}))

    def test_first_observation_after_a_fork_always_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "frames").mkdir()

            def save(name, data):
                (path / f"{name}.gz").write_bytes(gzip.compress(json.dumps(data).encode()))

            save("meta", {"frames": [{"run": run, "date": "test"} for run in (1, 1, 2)], "events": []})
            save("atlas", {"provinces": [[2, 5, 5, 1, 1, 1]]})
            save("labels", {"cities": {"2": "Город"}})
            for i in range(1, 4):
                save(f"frames/{i}", {"areas": [[1, "AAA", "AAA"]], "changes": [], "stacks": []})
            result = list(scan(path, 1, None, ["ГОРОД"], None, []))
            self.assertEqual([row["frame"] for row in result[1:]], [1, 3])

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
                {"title": "Два", "beats": [{"text": "Готово.", "recording": "two.wav"}]},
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
                self.assertEqual(f.getnframes(), round((at / 29 + b["seconds"]) * 48000))
                f.setpos(round((at / 29 + 0.7) * 48000) - 1)
                self.assertEqual(f.readframes(2), b"\0\0\2\0")

    def test_invalid_timing(self):
        with self.assertRaises(ValueError):
            prepare(
                {"shots": [{"title": "Test", "beats": [{"text": "x", "pause": -1}]}], "fps": 24}, None
            )
