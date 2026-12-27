import sqlite3
import unittest

from replay.loss_cost import SCALE
from replay.movie_pvp import restrict
from replay.movie_theatres import Theatre, _frame, destination, footprint


class TheatreTest(unittest.TestCase):
    def test_distance_between_islands_and_across_map_seam(self):
        distance = footprint(6, [0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0], {1, 2})
        self.assertEqual(distance(1.5, 0.5), 0)
        self.assertEqual(distance(5.5, 0.5), 1.5)
        self.assertAlmostEqual(distance(2.5, 1.5), 0.5)
        with self.assertRaises(ValueError):
            footprint(2, [0, 0], {1})

    def test_competition_between_real_lines_and_two_areas(self):
        # The first area is centred on x=0, the other one on x=100.
        a = Theatre((1, 2), frozenset("AB"), 1, 3, 100, lambda x, y: abs(x))
        b = Theatre((3,), frozenset("AC"), 2, 5, 40, lambda x, y: abs(x - 100))

        def choose(x, track=None, d=None, side="A", kind="D"):
            return destination([a, b], side, kind, x, 0, 2, track, d)

        self.assertEqual(choose(50), ("areas", 1))
        self.assertIsNone(choose(51))
        self.assertEqual(choose(80), ("areas", 3))
        self.assertIsNone(choose(80, side="B"))
        self.assertEqual(choose(20, 9, 20), ("lines", 9))
        self.assertEqual(choose(20, 9, 21), ("areas", 1))
        self.assertEqual(choose(20, 2, 21), ("lines", 2))
        self.assertEqual(choose(20, 2, 51), ("areas", 1))
        self.assertEqual(choose(97, 2, 4), ("areas", 3))
        self.assertEqual(choose(2000, 9, 2001, kind="W"), ("areas", 3))
        self.assertEqual(choose(2000, 9, 1800, kind="W"), ("lines", 9))
        self.assertIsNone(choose(2000, 9, 1800))

    def test_one_owner_for_manpower_supply_and_stock(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE units(frame,kind,unit,tag,side,x,y,front,distance_px,people,template,reason);
            CREATE TABLE stock(frame,kind,unit,model,amount_raw);
            INSERT INTO units VALUES (1,'D',1,'AAA','A',10,0,7,30,120,1,'assigned'),
                (1,'D',2,'AAA','A',35,0,7,3,230,1,'assigned'),
                (1,'D',3,'BBB','B',12,0,NULL,NULL,50,1,'no_eligible_front'),
                (1,'D',4,'BBB','B',11,0,NULL,NULL,100,1,'at_sea'),
                (1,'W',1,'BBB','B',500,0,7,540,0,NULL,'assigned');
        """)
        db.executemany(
            "INSERT INTO stock VALUES(1,?,1,5,?)", [("D", 8 * SCALE), ("W", 3 * SCALE)]
        )

        class Prices:
            def __init__(self):
                self.models = {5: 4}

            def price(self, revision, tag):
                return 2

        area = Theatre((2,), frozenset("AB"), 1, 1, 100, lambda x, y: x)
        f = _frame(
            db,
            1,
            [area],
            [{"id": 7, "track": 9, "a": "A", "b": "B"}],
            {"spans": {}},
            1,
            Prices(),
            {4: 4},
            lambda uid, t: (10, 0),
        )
        a, b = f["areas"][2]["A"], f["areas"][2]["B"]
        self.assertEqual(a["soldiers"], 120)
        self.assertEqual(a["supply_need"], 10)
        self.assertEqual(a["stock"][9:], [8, 8, 0])
        self.assertEqual(b["soldiers"], 50)
        self.assertEqual(b["stock"][11], 3)
        self.assertEqual(f["lines"][9]["A"]["soldiers"], 230)
        self.assertEqual(f["lines"][9]["B"]["stock"][11], 0)

    def test_player_intervals_do_not_shorten_theatre_lifetime(self):
        area = {"tracks": [2, 3], "from": 1, "to": 10, "states": [10], "radius": 500}
        chapter = {
            "compare": "frontHistory",
            "fronts": [[area, "Coast"]],
            "seconds": 12,
        }
        result = restrict(
            {"finale": [chapter]}, {3: [{"from": 4, "to": 7, "players": ["X", "Y"]}]}
        )
        self.assertEqual(
            result["finale"][0]["fronts"], [[{**area, "tracks": [3]}, "Coast"]]
        )
        self.assertEqual(area["tracks"], [2, 3])
