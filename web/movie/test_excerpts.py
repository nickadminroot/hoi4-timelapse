import unittest

from excerpts import intervals


class SelectedClips(unittest.TestCase):
    def setUp(self):
        self.plan = {
            "fps": 30,
            "scene": {"seconds": 1.15, "title": "Map"},
            "finale": [{"seconds": 8, "title": "Fleet"}],
        }

    def test_keep_order_round_half_up_and_seek_in_whole_score(self):
        cuts = [
            {"chapter": 2, "from": 3.05, "to": 5, "title": "Cruisers"},
            {"chapter": 1, "from": 0.25},
            {"chapter": 2},
        ]
        self.assertEqual(
            list(intervals(self.plan, cuts)),
            [(127, 58, "Cruisers"), (8, 27, "Map"), (35, 240, "Fleet")],
        )

    def test_reject_stills_empty_or_reversed_ranges(self):
        for cut in (
            {"chapter": 0},
            {"chapter": 3},
            {"chapter": 2, "from": 2, "to": 1},
            {"chapter": 1, "to": 6},
            {"chapter": 1, "at": 0.4},
        ):
            with self.assertRaises(ValueError):
                list(intervals(self.plan, [cut]))
