"""Physical labels for ground equipment on the film and report IC curves."""

from collections import defaultdict, deque
from pathlib import Path
from tempfile import TemporaryDirectory

from .clashes import _branches
from .core import store
from .front_activity import WEEK, Lines, _reports
from .loss_cost import SCALE, Day, Deployment, _read
from .postings import DEFAULT_RADIUS
from .prices import Prices


class _Units(Prices):
    # Keep Day's model groups (including its aircraft exclusion) and allocation.
    # A known design counts even when its replacement cost is unavailable.
    def price(self, rev, tag):
        return 1 if rev in self.designs else None

    def logistics(self, tag, resource):
        return 1


def _issued(db, frame, scale):
    # Same divisions as movie_stock.inventory, including unpriced stock.
    return {
        (front, side): raw / SCALE
        for front, side, raw in db.execute(
            """SELECT u.front,u.side,sum(s.amount_raw)
               FROM units u JOIN stock s USING(frame,kind,unit)
               WHERE u.frame=? AND u.kind='D' AND u.front>0 AND s.amount_raw>0
                 AND coalesce(u.distance_px,0)*?<=?
               GROUP BY u.front,u.side""",
            (frame, scale, DEFAULT_RADIUS),
        )
    }


class _Losses:
    """Cumulative observations for one stable slot of a front on one branch."""

    def __init__(self):
        self.total = self.before = 0
        self.unknown = self.prior_unknown = 0
        self.recent = deque()

    def add(self, hour, changes):
        # Only the gross ground debit. Recovered equipment is a separate key.
        self.total += changes["ground"]
        self.unknown += changes["unpriced_ground"]
        self.recent.append((hour, self.total, self.unknown))
        # As in addFrontLosses, exclude every save at the left endpoint.
        while self.recent[0][0] <= hour - WEEK:
            _, self.before, self.prior_unknown = self.recent.popleft()
        # Splitting a single raw unit between fronts can yield less than 1/SCALE.
        # Keep those fractions until the label is formatted.
        week = self.total - self.before
        return (
            self.total if self.total or not self.unknown else None,
            week if week or self.unknown == self.prior_unknown else None,
        )


def _counts(db, folder):
    tables = {
        t for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    scale = (
        _read(folder / "meta.gz").get("scale") if {"units", "stock"} <= tables else None
    )
    available = {
        "loss_changes",
        "equipment_log",
        "supply_log",
        "designs",
        "models",
        "battles",
        "battle_sides",
        "battle_countries",
        "battle_equipment",
    } <= tables
    gear, supply = defaultdict(list), defaultdict(list)
    if available:
        _reports(db, gear)
        logged = set(
            db.execute(
                "SELECT DISTINCT frame,tag FROM equipment_log WHERE kind='equipment'"
            )
        )
        for i, *row in db.execute(
            """SELECT frame,tag,resource,last_index,slot,amount_raw FROM supply_log
               WHERE resource IN ('trains','trucks_killed','trucks_attrition') AND amount_raw>0"""
        ):
            supply[i].append(row)
        units = _Units(db, {})

    result = {}
    for frames, hours in _branches(db):
        lines = Lines([], {})
        previous = {}
        losses = defaultdict(_Losses)
        for j, i in enumerate(frames):
            data = _read(folder / "frames" / f"{i}.gz")
            if not data["fronts"]:
                lines = Lines([], {})
                continue
            issued = _issued(db, i, scale) if scale is not None else None
            if available:
                at = Deployment(data, {}, lines)
                lines = at.lines
                day = Day(i, units, at)
                if j:
                    # Model IDs belong to the save that first contains the report.
                    units.models = dict(
                        db.execute(
                            "SELECT model,revision FROM models WHERE frame=?", (i,)
                        )
                    )
                    day.ground(gear.pop(i, ()), logged)
                    day.logistics(
                        supply.pop(i, ()), hours[j] // 24 - hours[j - 1] // 24
                    )
            for front in data["fronts"]:
                track = front["track"]
                # Use series.points' original order, before camp renaming. A
                # surviving opponent anchors the slot across a faction change.
                codes = list(front.get("totals") or (front["a"], front["b"]))
                old = previous.get(track)
                if old and (old[0] == codes[1] or old[1] == codes[0]):
                    codes.reverse()
                previous[track] = codes
                sides = {}
                result.setdefault(track, {})[i] = sides
                for slot, code in enumerate(codes):
                    count = (
                        issued.get((front["id"], code), 0)
                        if issued is not None
                        else None
                    )
                    total, week = (None, None)
                    if available:
                        total, week = losses[track, slot].add(
                            hours[j], day.fronts[track, code]
                        )
                    sides[code] = [count, total, week]
    return result


def front_counts(db, folder: Path):
    """Track → frame → original side → [issued, lost since opening, lost in 168 h]."""
    cache = folder / f"front-counts-{DEFAULT_RADIUS}-v1.gz"
    if cache.is_file():
        return _read(cache)
    data = _counts(db, folder)
    try:
        with TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / cache.name
            store(path, data)
            path.replace(cache)
    except OSError:
        pass  # Read-only replay library.
    return data
