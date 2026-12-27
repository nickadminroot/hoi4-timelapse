"""Follow starting and locally built hulls separately from outside reinforcements."""

from collections import Counter, defaultdict
from typing import NamedTuple

from .camps import side_at
from .naval_cost import SHIPS


class Hull(NamedTuple):
    side: str
    owner: str
    kind: str
    local: bool
    revision: int | None


class Fleet:
    def __init__(self, navy, plan, first, last):
        self.navy, self.plan = navy, plan
        self.first, self.last = first, last
        self.previous = {}
        self.pending = Counter()
        self.unknown = set()
        self.arrivals = defaultdict(Counter)
        self.rows = defaultdict(dict)

    def row(self, side, kind):
        return self.rows[side].setdefault(
            kind, {"start": 0, "extra": 0, "sunk": 0, "lostIC": 0, "liveIC": 0}
        )

    def observe(self, frame, issued, losses, *, same_hour=False):
        if frame != self.first and "ship_changes" not in self.navy.tables:
            return
        # The journal identifies owners and classes but has no stable hull ID.
        # Only split losses when disappearances reconcile with that journal.
        owners = {tag: side_at(self.plan, tag, frame) for tag in self.plan["spans"]}
        current = {}
        for ship, tag, definition, rev in self.navy.db.execute(
            f"""SELECT ship,tag,definition,revision FROM ships
                LEFT JOIN {self.navy.models} USING(frame,model) WHERE frame=?""",
            (frame,),
        ):
            side = owners.get(tag)
            old = self.previous.pop(ship, None)
            if old and old.side != side:
                self.unknown.add(old.side)
            if not side:
                continue
            kind = (
                definition
                if definition in SHIPS
                else self.navy.classes.get(rev, "other")
            )
            if kind == "convoy":
                continue
            row = self.row(side, kind)
            if frame == self.first:
                row["start"] += 1
                local = True
            elif old and old.side == side:
                local = old.local
                if kind != old.kind:
                    self.unknown.add(side)
            else:
                local = issued.get(ship) == side
                if not local:
                    self.arrivals[side][tag] += 1
                    row["extra"] += 1
            current[ship] = Hull(side, tag, kind, local, rev)
            if local and frame == self.last:
                self.price(row, "liveIC", tag, rev, kind)

        # The ship can remain in the snapshot on the exact hour it sinks.
        # Carry entries to the next game tick, including duplicate saves at the same hour.
        confirmed = Counter()
        for tag, kind, qty, _, _ in losses:
            if kind != "convoy":
                confirmed[tag, kind] += qty
        for side, tag, kind, local, rev in self.previous.values():
            key = tag, kind
            if self.pending[key]:
                self.pending[key] -= 1
            elif confirmed[key]:
                confirmed[key] -= 1
            else:
                self.unknown.add(side)
            if local:
                row = self.row(side, kind)
                row["sunk"] += 1
                self.price(row, "lostIC", tag, rev, kind)
        for (tag, kind), qty in self.pending.items():
            if same_hour:
                confirmed[tag, kind] += qty
            elif qty:
                self.unknown.add(owners.get(tag))
        self.pending = confirmed
        self.previous = current

    def price(self, row, key, tag, rev, kind):
        cost = self.navy.value(tag, rev, kind, 1, None)[3]
        row[key] = None if cost is None or row[key] is None else row[key] + cost

    def finish(self, result):
        for side, metrics in result.items():
            rows = self.rows[side]
            built = metrics["output"].get("classUnits", {})
            lost = metrics["lost"].get("classUnits", {})
            owned = metrics["owned"].get("classUnits", {})
            # A country leaving, a class-changing conversion or an incomplete
            # journal invalidates the split. Keep the observed totals intact.
            matched = (
                side not in self.unknown
                and {"ship_changes", "sunk_ships"} <= self.navy.tables
            )
            for kind in (rows.keys() | built.keys() | lost.keys() | owned.keys()) - {
                "convoy"
            }:
                row = self.row(side, kind)
                made = built.get(kind, {})
                count = row["start"] + made.get("units", 0)
                after = owned.get(kind, {}).get("units", 0)
                sunk = lost.get(kind, {}).get("units", 0)
                if (
                    made.get("unitsLower")
                    or count + row["extra"] != after + sunk
                    or not 0 <= sunk - row["sunk"] <= row["extra"]
                ):
                    matched = False
            if not matched:
                for row in rows.values():
                    for key in ("sunk", "liveIC", "lostIC"):
                        row.pop(key)
            metrics["fleet"] = {
                "classes": rows,
                "matched": matched,
                "arrivals": self.arrivals[side],
            }
