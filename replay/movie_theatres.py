"""Assign each fighting division and wing to one theatre on each save.

An ordinary front has just its line. A long-lived theatre has a persistent
area and zero or more live lines. The area competes against the nearest
eligible line already found by the parser, including off-screen fronts.
"""

import array
import gzip
import json
import math
import re
import struct
import sys
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from . import front_supply
from .camps import side_at
from .clashes import _branches
from .library import PARSER
from .loss_cost import SCALE
from .movie_stock import _add, _groups, read
from .postings import DEFAULT_RADIUS, districts
from .prices import Prices
from .saves import Saves


def footprint(width, pixels, provinces):
    """Distance to the union of land pixels, not to a region's centroid.

    Use closed horizontal strips. This works for islands, concavities and
    provinces crossing the map seam. Cache repeated bases and divisions.
    """
    mask = bytes(p in provinces for p in pixels)
    strips = []
    for start in range(0, len(mask), width):
        for run in re.finditer(b"\x01+", mask[start : start + width]):
            strips.append((start // width, *run.span()))
    if not strips:
        raise ValueError("Empty theatre footprint")

    @lru_cache(maxsize=32768)
    def distance(x, y):
        best = math.inf
        for row, left, right in strips:
            dy = max(row - y, y - row - 1, 0)
            if dy * dy >= best:
                continue
            dx = max(left - x, x - right, 0)
            dx = min(dx, width + left - x, width + x - right)
            best = min(best, dx * dx + dy * dy)
            if not best:
                break
        return math.sqrt(best)

    return distance


@dataclass
class Theatre:
    tracks: tuple[int, ...]
    codes: frozenset[str]
    first: int
    last: int
    radius: float
    distance: Callable[[float, float], float]

    @property
    def key(self):
        return self.tracks[0]


def _theatres(db, root, plan, specs, first, last, periods):
    with gzip.open(root / "raster.gz") as source:
        width, height, size, _ = struct.unpack("<4I", source.read(16))
        pixels = array.array({2: "H", 4: "I"}[size])
        pixels.frombytes(source.read(width * height * size))
        if sys.byteorder != "little":
            pixels.byteswap()
        if len(pixels) != width * height:
            raise ValueError("Incomplete theatre map")
    fronts = read(root / "series.gz")["fronts"]
    zones = districts(db, read(root / "labels.gz"))
    states = dict(db.execute("SELECT province,state FROM provinces WHERE land"))
    used = set()
    for spec in specs:
        tracks = tuple(spec["tracks"])
        regions, selected = set(spec.get("regions", ())), set(spec.get("states", ()))
        if (
            not tracks
            or not (regions or selected)
            or not all(type(i) is int and i > 0 for i in (*tracks, *regions, *selected))
            or regions.difference(zones.values())
            or selected.difference(states.values())
        ):
            raise ValueError("Invalid theatre tracks or land area")
        if used.intersection(tracks) or len(set(tracks)) != len(tracks):
            raise ValueError("Repeated theatre front")
        used.update(tracks)
        provinces = {
            p for p, state in states.items() if state in selected or zones[p] in regions
        }
        dates, sides = [], set()
        for track in tracks:
            for n, _, pair in fronts[str(track)]["points"]:
                if not first <= n <= last:
                    continue
                if periods is not None and not any(
                    p["from"] <= n <= p["to"]
                    for p in periods.get(str(track), periods.get(track, ()))
                ):
                    continue
                dates.append(n)
                sides.update(side_at(plan, side, n) or side for side in pair)
        if not dates or len(sides) != 2:
            raise ValueError("A theatre needs contacts between the same two sides")
        start, end = spec.get("from", min(dates)), spec.get("to", max(dates))
        if not (
            type(start) is int
            and type(end) is int
            and first <= start <= min(dates) <= max(dates) <= end <= last
        ):
            raise ValueError(
                "Theatre interval must include its contacts and lie inside the scene"
            )
        radius = spec.get("radius", DEFAULT_RADIUS)
        if type(radius) not in (int, float) or not math.isfinite(radius) or radius < 0:
            raise ValueError("Invalid theatre radius in km")
        yield Theatre(
            tracks,
            frozenset(sides),
            start,
            end,
            radius,
            footprint(width, pixels, provinces),
        )


def destination(areas, code, kind, x, y, scale, track, distance):
    """Return a line or an area reserve. A tie favours a live line.

    Keep the nearest real line as a subdivision when its own theatre wins.
    A nearer foreign area can take the unit, never a second copy of it.
    """
    wing = kind == "W"
    parent = next((a for a in areas if track in a.tracks), None)
    limit = parent.radius if parent else DEFAULT_RADIUS
    if not track or (not wing and distance * scale > limit):
        track, distance = None, math.inf
    best = None
    for area in areas:
        if code not in area.codes:
            continue
        d = area.distance(x, y)
        if d < distance and (wing or d * scale <= area.radius):
            distance, best = d, area
    if best is not None and (best is not parent or track is None):
        return "areas", best.key
    return ("lines", track) if track else None


def _empty():
    return {
        "soldiers": 0,
        "divisions": 0,
        "supply_need": 0,
        "supply_met": 0,
        "supply_gap": 0,
        "tags": Counter(),
        "stock": [0] * 12,
    }


def _frame(db, n, areas, fronts, plan, scale, prices, groups, supply):
    local = {f["id"]: f["track"] for f in fronts}

    def camp(side):
        return side_at(plan, side, n) or side

    result = {
        "areas": {a.key: {s: _empty() for s in sorted(a.codes)} for a in areas},
        "lines": {
            f["track"]: {camp(f[k]): _empty() for k in ("a", "b")} for f in fronts
        },
    }
    assigned = {}
    for kind, uid, tag, raw, x, y, front, px, men, template in db.execute(
        """
        SELECT kind,unit,tag,side,x,y,front,distance_px,people,template FROM units
        WHERE frame=? AND kind IN ('D','W') AND reason IN ('assigned','no_eligible_front')""",
        (n,),
    ):
        side = camp(raw)
        dest = destination(areas, side, kind, x, y, scale, local.get(front), px)
        if dest is None:
            continue
        layer, key = dest
        target = result[layer][key][side]
        assigned[kind, uid] = target["stock"], tag
        if kind == "D":
            target["divisions"] += 1
            target["soldiers"] += men
            target["tags"][tag] += men
            pair = supply(uid, template) if supply else None
            if pair is None:
                target["supply_gap"] = 1
            else:
                target["supply_need"] += pair[0]
                target["supply_met"] += pair[1] / front_supply.SCALE
    for kind, uid, model, raw in db.execute(
        "SELECT kind,unit,model,amount_raw FROM stock WHERE frame=? AND amount_raw>0",
        (n,),
    ):
        if item := assigned.get((kind, uid)):
            stock, tag = item
            _add(stock, prices, groups, tag, kind, model, raw)
            stock[11 if kind == "W" else 10] += raw
    for layer in result.values():
        for pair in layer.values():
            for row in pair.values():
                row["stock"] = [round(x / SCALE, 5) for x in row["stock"]]
    return result


def assignments(db, path, root, plan, specs, first, last, periods=None):
    theatres = list(_theatres(db, root, plan, specs, first, last, periods))
    rules = read(root / "rules.gz") if (root / "rules.gz").is_file() else {}
    scale = read(root / "meta.gz")["scale"]
    groups = _groups(db)
    reader = None
    if (
        PARSER.is_file()
        and "NDefines.NMilitary.SUPPLY_GRACE" in rules.get("defines", {})
        and db.execute("PRAGMA table_info(division_ids)").fetchone()
    ):
        src = json.loads((root / "campaign.json").read_bytes()).get("source")
        saves = Saves(Path(src or root / "recording"), path, root)
        reader = front_supply.division_supply(db, rules)
    result = {}
    for frames, _ in _branches(db):
        if frames[-1] < first or frames[0] > last:
            continue
        prices = Prices(db, rules)
        for n in frames:
            if n > last:
                break
            prices.update(n, wings=False)
            active = [a for a in theatres if a.first <= n <= a.last]
            if not active:
                continue
            supply = None
            if reader:
                try:
                    supply = reader(
                        n, front_supply._decode(PARSER, saves.read(n, published=True))
                    )
                except FileNotFoundError:
                    # A missing recording affects this save alone.
                    pass
            fronts = read(root / "frames" / f"{n}.gz")["fronts"]
            result[n] = _frame(
                db, n, active, fronts, plan, scale, prices, groups, supply
            )
    return result
