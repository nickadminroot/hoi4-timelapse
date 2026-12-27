"""Dated tank composition and estimated losses inside encirclements."""

import gzip
import json
from collections import defaultdict

from .prices import Prices


def _tank_line(kind, profiles):
    # A support company, an armoured HQ or towed AT guns do not make a
    # division armoured. Use line battalions even when their tanks ran out.
    if kind.startswith("hq_"):
        return False
    need = profiles.get(kind, {}).get("need", {})
    if need:
        return any(
            n > 0
            and not equipment.startswith("anti_tank_")
            and equipment.endswith(("_tank_chassis", "_tank_equipment"))
            for equipment, n in need.items()
        )
    return kind.endswith("_armor") or kind == "armor"


def _gear(db, prices, n, unit):
    return [
        (prices.models.get(model), raw)
        for model, raw in db.execute(
            """SELECT model,amount_raw FROM stock
               WHERE frame=? AND kind='D' AND unit=? AND amount_raw>0""",
            (n, unit),
        )
    ]


def _value(prices, tag, gear):
    cost = 0.0
    partial = False
    for revision, raw in gear:
        price = prices.price(revision, tag)
        if price is None:
            partial = True
        else:
            cost += raw * price / 100_000
    return cost, partial


def _decline(prices, before, after):
    tag, people, rev, gear = before
    if tag != after[0] or rev is None or rev != after[2]:
        return None
    # Use one set of prices for both stocks. Replacements cancel within a
    # division. Repricing, reorganisation and changes of owner aren't losses.
    start, missing = _value(prices, tag, gear)
    end, missing_end = _value(prices, tag, after[3])
    return {
        "people": None
        if people is None or after[1] is None
        else max(0, people - after[1]),
        "ic": None if missing or missing_end else max(0, start - end),
    }


def pocket_units(db, root, first, last, additions=()):
    """Index by save and unit so a clipped front never inherits future losses."""
    events = list(additions)
    if (root / "meta.gz").is_file():
        with gzip.open(root / "meta.gz") as src:
            events.extend(json.load(src)["events"])
    wanted = defaultdict(set)
    destroyed = defaultdict(set)
    for event in events:
        ep = event.get("episode")
        if not ep or ep["type"] != "pocket" or event["frame"] > last:
            continue
        for row in ep["roster"]:
            unit = row["id"]
            until = row["until"]
            for sample in ep["samples"]:
                n = sample["frame"]
                if (
                    first <= n <= last
                    and row["first"] <= n
                    and (not until or n < until)
                ):
                    wanted[n].add(unit)
            if until and first < until <= last and row["status"] == "out":
                wanted[until].add(unit)
            # A pocket inferred between saves has no live sample on its date.
            if until and first <= until <= last:
                wanted[until - 1].add(unit)
                if row["status"] == "lost":
                    destroyed[until - 1].add(unit)
    if not wanted:
        return {}
    rules = {}
    if (root / "rules.gz").is_file():
        with gzip.open(root / "rules.gz") as src:
            rules = json.load(src)
    armor = {
        rev
        for rev, kind in db.execute(
            "SELECT revision,type FROM battalions WHERE kind='line'"
        )
        if _tank_line(kind, rules.get("sub_units", {}))
    }
    result = defaultdict(dict)
    for run_start, run_end in db.execute(
        "SELECT min(frame),max(frame) FROM frames GROUP BY run"
    ):
        frames = sorted(n for n in wanted if run_start <= n <= run_end)
        if not frames:
            continue
        prices = Prices(db, rules)
        previous = {}
        next_price = run_start
        for n in frames:
            for f in range(next_price, n + 1):
                prices.update(f, wings=False)
            if next_price != n:
                previous = {}
            next_price = n + 1
            current = {}
            for unit in sorted(wanted[n]):
                info = db.execute(
                    """SELECT tag,people,template_revision FROM divisions
                       WHERE frame=? AND unit=?""",
                    (n, unit),
                ).fetchone()
                if info is None:
                    continue
                tag, people, rev = info
                gear = _gear(db, prices, n, unit)
                current[unit] = tag, people, rev, gear
                fact = {"tank": rev in armor if rev is not None else None}
                if unit in destroyed.get(n, ()):
                    cost, partial = _value(prices, tag, gear)
                    fact["lost"] = {
                        "people": people,
                        "ic": None if partial and not cost else cost,
                        "partial": partial,
                    }
                if unit in previous:
                    drop = _decline(prices, previous[unit], current[unit])
                    if drop is not None:
                        result[n - 1][unit]["drop"] = drop
                result[n][unit] = fact
            previous = current
    return result
