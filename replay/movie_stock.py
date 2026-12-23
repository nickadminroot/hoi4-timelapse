"""Cost of equipment actually issued to the divisions on each film front."""

import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .clashes import _branches
from .core import store
from .loss_cost import SCALE
from .postings import DEFAULT_RADIUS
from .prices import Prices


def inventory(db, rules, scale, fronts_at):
    # Use the same inclusive km cutoff as Postings. The tag that owns a model
    # determines its price, the combat side determines which column receives it.
    query = """
        SELECT u.front,u.side,u.tag,s.model,sum(s.amount_raw)
        FROM units u JOIN stock s USING(frame,kind,unit)
        WHERE u.frame=? AND u.kind='D' AND u.front>0 AND s.amount_raw>0
          AND coalesce(u.distance_px,0)*?<=?
        GROUP BY u.front,u.side,u.tag,s.model"""
    result = {}
    for frames, _ in _branches(db):
        prices = Prices(db, rules)
        for frame in frames:
            # A price observed before this front opened may still be valid.
            prices.update(frame)
            active = {}
            for f in fronts_at(frame):
                # Preserve actual zeroes, including the side with no divisions.
                sides = {f["a"]: [0.0, 0], f["b"]: [0.0, 0]}
                active[f["id"]] = sides
                result.setdefault(f["track"], {})[frame] = sides
            if not active:
                continue
            for local, side, tag, model, raw in db.execute(
                query, (frame, scale, DEFAULT_RADIUS)
            ):
                values = active[local][side]
                price = prices.price(prices.models.get(model), tag)
                if price:
                    values[0] += raw * price
                else:
                    values[1] += raw
            for sides in active.values():
                for pair in sides.values():
                    pair[:] = [round(n / SCALE, 5) for n in pair]
    return result


def front_stock(db, folder: Path):
    # The cache is independent of the selected camps and movie interval.
    def read(path):
        with gzip.open(path) as stream:
            return json.load(stream)

    cache = folder / f"front-stock-{DEFAULT_RADIUS}-v1.gz"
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
