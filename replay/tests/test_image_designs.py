"""Stand-alone leaderboards for player armies, independent of a film plan."""

import sqlite3
import unittest
from collections import defaultdict

from replay.design_observations import Design, Evidence
from replay.image_designs import _seats, select


class Designs(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE models(frame, model, revision);
            CREATE TABLE division_templates(frame, template);
        """)
        self.dates = {i: f"1940-04-{i:02d}" for i in range(1, 31)}
        self.hours = {i: 24 * i for i in self.dates}
        self.groups = defaultdict(dict)
        self.gear = {}
        self.fights = {}

    def add(
        self,
        rev,
        model,
        first,
        kind="division",
        tag="A",
        parent=None,
        layout=None,
        period=("F:A", 1),
        units=0,
        fights=(),
        active=True,
    ):
        d = Design(rev, model, tag, kind, kind, (("line", layout or str(rev)),), parent)
        r = Evidence(d)
        r.frames.add(first)
        if kind == "division":
            if fights:
                self.fights[tag, rev] = set(fights)
                r.fighters = {rev: self.hours[first]}
        else:
            self.gear[rev] = d
            self.db.executemany(
                "INSERT INTO models VALUES(?,?,?)",
                [(n, model, rev) for n in self.hours if n >= first],
            )
            if active:
                r.equipment[first] = 500000
            r.output.produced = units
            r.ic = units * 10
        self.groups[tag, period, kind][rev] = r
        return r

    def collect(self, seats=None):
        result = select(
            self.db,
            self.groups,
            self.gear,
            self.dates,
            self.hours,
            lambda k, _: k,
            self.fights,
            seats,
        )
        self.assertTrue(result["quick"])
        self.assertEqual(result["picks"], [s["id"] for s in result["series"]])
        return result["series"]

    def test_exact_union_across_four_revisions_and_change_of_side(self):
        for rev in range(1, 5):
            self.add(
                rev,
                11,
                rev,
                period=("F:B", 4) if rev == 4 else ("F:A", 1),
                fights=(rev, rev + 1),
            )
        self.add(5, 11, 5)
        self.add(6, 12, 6, fights=range(4))
        self.add(7, 13, 7, fights=range(3))
        self.add(8, 14, 8, fights=range(6))
        result = self.collect()
        self.assertEqual([s["battles"] for s in result], [6, 5, 4])
        stages = result[1]["stages"]
        self.assertEqual(
            [(s["revision"], s["battles"]) for s in stages],
            [(i, 2) for i in range(1, 5)],
        )
        self.assertEqual(stages[-1]["catalogueId"], "division:A:4:4")

    def test_transfer_to_existing_template_is_distinct_and_copy_is_not(self):
        for i in range(1, 4):
            r = self.add(i, i, i, fights=[i])
            r.fighters = {unit: self.hours[i] for unit in (100, 101, 102)}
        self.db.execute("INSERT INTO division_templates VALUES(1,2)")
        self.assertEqual(
            [[s["revision"] for s in row["stages"]] for row in self.collect()],
            [[2, 3], [1]],
        )

    def test_only_new_production_and_activity_per_revision(self):
        for kind, offset in [("tank", 0), ("air", 100)]:

            def add(rev, units, *, parent=None, active=True, kind=kind, offset=offset):
                model = rev + offset
                return self.add(
                    model,
                    model,
                    rev,
                    kind,
                    units=units,
                    active=active,
                    parent=offset + parent if parent else None,
                )

            add(1, 0)  # starting inventory only
            add(2, 10000, active=False)  # made, never used
            add(3, 0).output.converted = 9999
            add(4, 20)
            add(5, 999, active=False, parent=4)  # intermediate draft
            add(6, 11, parent=5)
            add(7, 15, parent=4)  # sibling
            add(8, 30)
            add(9, 31)
            add(10, 32)
            add(11, 1000).output.classified = False
            add(12, 2000).output.missing = True
        rows = self.collect()
        self.assertEqual([s["kind"] for s in rows], ["tank"] * 3 + ["air"] * 3)
        self.assertEqual([s["produced"] for s in rows], [46, 32, 31] * 2)
        self.assertEqual([s["revision"] for s in rows[0]["stages"]], [4, 6, 7])

    def test_slot_follows_solo_player_coop_does_not_duplicate(self):
        seats = _seats(
            {"A": [[1, 5]], "B": [[6, 9]], "C": [[1, 9]]},
            [
                {"number": 3, "spans": [[1, 5, "A"], [6, 9, "B"]]},
                {"number": 4, "spans": [[1, 9, "C"]]},
                {"number": 5, "spans": [[2, 4, "A"], [5, 8, "C"]]},
            ],
        )
        for i in range(1, 4):
            self.add(i, i, i, tag="A", fights=range(2 * i))
            self.add(i + 3, i + 3, i + 5, tag="B", fights=range(2 * i + 1))
            self.add(i + 6, i + 6, i, tag="C", fights=range(i))
        rows = self.collect(seats)
        self.assertEqual(
            [(s["tag"], s["battles"]) for s in rows],
            [("A", 6), ("B", 7), ("B", 5), ("C", 3), ("C", 2), ("C", 1)],
        )
        self.assertTrue(all("seat" not in s for s in rows))
