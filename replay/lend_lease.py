"""Observed inter-camp equipment flows for annual balances and the aid chapter."""

import gzip
import json
from collections import Counter, defaultdict
from itertools import groupby
from operator import itemgetter

from . import origion_lend_lease as origion
from .camps import side_at
from .lease_losses import Ownership
from .loss_cost import SCALE
from .movie_stats import YEAR, family
from .prices import Prices
from .save_supplement import supplement


def readings(db, root, start, last, tables):
    if "lend_lease" in tables:
        return db.execute(
            """SELECT frame,field,tag,partner,agreement,since,model,value_raw
            FROM lend_lease WHERE frame BETWEEN ? AND ? ORDER BY frame""",
            (start, last),
        )
    rows = supplement(
        db,
        root,
        "lend-lease-v1",
        "--lend-lease",
        lambda field, tag, partner, *rest: (field, tag, partner, *map(int, rest)),
    )
    if rows is None:
        return None
    return (r for r in rows if start <= r[0] <= last)


def increases(rows, first):
    """One increment per direction per save, even on cuts and after gaps."""
    peaks = Counter()
    for i, group in groupby(rows, itemgetter(0)):
        history = Counter()
        amounts = Counter()
        variables = {}
        for _, field, tag, other, agreement, since, model, raw in group:
            if field in ("given", "received"):
                # The two countries report the same IC. A short-lived or closed
                # agreement may leave only this durable record, without types.
                pair = (tag, other) if field == "given" else (other, tag)
                history[pair] = max(history[pair], raw)
            elif field == "delivered":
                amounts[tag, other, agreement, since, model] += raw
            elif tag == origion.LEDGER:
                variables[field] = raw

        def growth(key, value, frame=i):
            old = peaks[key]
            peaks[key] = max(old, value)
            return max(0, value - old) if frame > first else 0

        delivered = defaultdict(Counter)
        for key, raw in amounts.items():
            if delta := growth(key, raw):
                delivered[key[:2]][key[-1]] += delta
        for pair in sorted(history.keys() | delivered.keys()):
            # Never add total_delivered to an IC history. In games without a
            # history the delivered model ledger itself is the fallback.
            ic = growth(pair, history[pair]) if pair in history else 0
            if ic or (pair not in peaks and delivered[pair]):
                yield i, *pair, "diplomacy", ic / SCALE, delivered[pair]
        for key, raw in origion.counters(variables).items():
            if delta := growth(key, raw):
                yield (
                    i,
                    origion.LEDGER,
                    origion.RECIPIENT,
                    "origion",
                    None,
                    {key: delta},
                )


def diplomatic(prices, types, receiver, history, models):
    items = []
    for model, raw in models.items():
        rev = prices.models.get(model)
        group, kind = types.get(rev, ("unknown", "other"))
        cost = prices.price(rev, receiver)
        items.append(
            (
                group,
                kind,
                raw / SCALE,
                cost * raw / SCALE if cost else None,
                {rev} if rev else set(),
            )
        )
    if not history:
        yield from items
        return
    if len(items) == 1:
        yield *items[0][:3], history, items[0][4]
        return
    # Keep the recorded total exact. Apportion it by observed replacement
    # costs. A closed agreement may have no usable model breakdown at all.
    total = sum(row[3] or 0 for row in items)
    if total and all(row[3] for row in items):
        for group, kind, n, value, revs in items:
            yield group, kind, n, history * value / total, revs
    else:
        yield "unknown", "other", None, history, set()


def significant(flows, sides):
    # Compare with the receiving camp's own military output in the same year.
    # Keep small transfers for the arithmetic, suppress standalone pages.
    incoming = Counter()
    for row in flows:
        incoming[row["to"], row["year"]] += row["ic"] or 0
    return any(
        ic > 0
        and ic
        >= sum(group.get(y, 0) for group in sides[side]["production"].values()) * 0.01
        for (side, y), ic in incoming.items()
    )


def prepare(db, data, first, last, root, plan):
    tables = {
        row[0]
        for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    readings_by_frame = readings(db, root, start, last, tables)
    if readings_by_frame is None:
        return
    flows = []
    debits = []
    events = defaultdict(list)
    for i, sender, receiver, source, ic, items in increases(readings_by_frame, start):
        a, b = side_at(plan, sender, i), side_at(plan, receiver, i)
        if a and b and a != b:
            events[i].append((a, b, receiver, source, ic, items))
    if events:
        dates = dict(
            db.execute(
                "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ?",
                (start, last),
            )
        )
        rules = {}
        if root is not None and (root / "rules.gz").is_file():
            with gzip.open(root / "rules.gz") as f:
                rules = json.load(f)
        prices = Prices(db, rules)
        types = {
            rev: family(category, kind)
            for rev, category, kind in db.execute(
                "SELECT revision,category,type FROM designs"
            )
        }
        ownership = Ownership(db, tables)
        for i in range(start, last + 1):
            prices.update(i, wings=False)
            year = max(dates[first], dates[i] - 1) // YEAR - 5000
            evidence = None
            for a, b, receiver, source, ic, items in events.get(i, ()):
                if source == "origion":
                    if evidence is None:
                        evidence = origion.mixture(db, tables, prices, plan, i, a)
                    parts = [
                        (
                            *origion.category(k),
                            n / SCALE,
                            *origion.valuation(prices, evidence, k, n),
                        )
                        for k, n in items.items()
                    ]
                else:
                    parts = diplomatic(prices, types, receiver, ic, items)
                for group, kind, units, value, revs in parts:
                    ownership.receive(receiver, a, group, kind, revs, units, value)
                    if i <= first:
                        continue
                    flows.append(
                        {
                            "frame": i,
                            "year": year,
                            "from": a,
                            "to": b,
                            "source": source,
                            "group": group,
                            "type": kind,
                            "units": units,
                            "ic": value,
                        }
                    )
            for loss in ownership.losses(plan, prices, i, year):
                if i > first:
                    debits.append(loss)
    data["lendLease"] = {
        "losses": debits,
        "flows": flows,
        "significant": significant(flows, data["sides"]),
    }
