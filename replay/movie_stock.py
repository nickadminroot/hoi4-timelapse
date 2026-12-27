"""Cost of equipment in divisions and wings on each film and report front."""

import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .clashes import _branches
from .core import store
from .forces import is_artillery
from .loss_cost import SCALE
from .movie_stats import family
from .postings import DEFAULT_RADIUS
from .prices import Prices

# Each pair holds replacement IC followed by the quantity without a price.
_GROUND, _ARTILLERY, _ARMOUR, _PLANES = 0, 2, 4, 6


def _groups(db):
    # Use the annual production families. Self-propelled artillery belongs
    # to armour only. Count the same models for labels and IC bars.
    groups = {}
    for revision, category, name in db.execute(
        "SELECT revision,category,type FROM designs"
    ):
        if family(category, name)[0] == "tanks":
            groups[revision] = _ARMOUR
        elif is_artillery(category, name):
            groups[revision] = _ARTILLERY

    return groups


def _add(values, prices, groups, tag, kind, model, raw):
    revision = prices.models.get(model)
    price = prices.price(revision, tag)
    slot = 0 if price else 1
    amount = raw * price if price else raw
    if kind == "W":
        values[_PLANES + slot] += amount
    else:
        values[_GROUND + slot] += amount
        if revision in groups:
            group = groups[revision]
            values[group + slot] += amount
            values[8 if group == _ARTILLERY else 9] += raw


def inventory(db, rules, scale, fronts_at):
    groups = _groups(db)
    # Only divisions have a distance cutoff. Wings follow their assigned
    # front even when based abroad or on a carrier far from the line.
    query = """
        SELECT u.front,u.side,u.tag,u.kind,s.model,sum(s.amount_raw)
        FROM units u JOIN stock s USING(frame,kind,unit)
        WHERE u.frame=? AND u.front>0 AND s.amount_raw>0
          AND (u.kind='W' OR (u.kind='D' AND coalesce(u.distance_px,0)*?<=?))
        GROUP BY u.front,u.side,u.tag,u.kind,s.model"""
    result = {}
    for frames, _ in _branches(db):
        prices = Prices(db, rules)
        for frame in frames:
            # A price observed before this front opened may still be valid.
            prices.update(frame, wings=False)  # Direct model prices, no regional means.
            active = {}
            for f in fronts_at(frame):
                # Preserve actual zeroes, including the side with no divisions.
                sides = {side: [0.0, 0] * 4 + [0, 0] for side in (f["a"], f["b"])}
                active[f["id"]] = sides
                result.setdefault(f["track"], {})[frame] = sides
            if not active:
                continue
            for local, side, tag, kind, model, raw in db.execute(
                query, (frame, scale, DEFAULT_RADIUS)
            ):
                # Price at the unit owner's rate, credit its combat side.
                values = active[local][side]
                _add(values, prices, groups, tag, kind, model, raw)
            for sides in active.values():
                for values in sides.values():
                    values[:] = [round(n / SCALE, 5) for n in values]
    return result


def read(path):
    with gzip.open(path) as stream:
        return json.load(stream)


def front_stock(db, folder: Path):
    # The cache is independent of the selected camps and movie interval.
    cache = folder / f"front-stock-{DEFAULT_RADIUS}-v3.gz"
    if cache.is_file():
        return read(cache)
    rules = folder / "rules.gz"
    data = inventory(
        db,
        read(rules) if rules.is_file() else {},
        read(folder / "meta.gz")["scale"],
        lambda i: read(folder / "frames" / f"{i}.gz")["fronts"],
    )
    try:
        with TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / cache.name
            store(path, data)
            path.replace(cache)
    except OSError:
        pass  # Read-only replay library.
    return data
