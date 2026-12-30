"""Camp, annual, country and ship-class breakdowns for the movie."""

from collections import Counter, defaultdict

from .camps import camp_codes, side_at
from .clashes import _branches
from .movie_fleet import Fleet
from .movie_ship_units import Deliveries, count_units
from .movie_stats import YEAR, split_years
from .naval_cost import Navy


def _metric(covered, count=False):
    result = {
        "value": 0 if covered else None,
        "estimated": True,
        "lower": not covered,
        "classes": Counter(),
        "countries": Counter(),
    }
    if count and covered:
        result.update(units=0, unpriced=0, countryUnits={}, classUnits={})
    return result


def _add(metric, tag, kind, amount, qty=None, year=None):
    if year is not None:
        _add(metric["annual"][year], tag, kind, amount, qty)
    if qty is not None:
        count_units(metric, tag, kind, qty)
        if amount is None:
            metric["unpriced"] = metric.get("unpriced", 0) + qty
    if amount is None:
        metric["lower"] = True
        if not metric["value"]:
            metric["value"] = None
        return
    metric["value"] = (metric["value"] or 0) + amount
    metric["classes"][kind] += amount
    metric["countries"][tag] += amount
    if "byCountry" in metric:
        metric["byCountry"][tag][kind] += amount


def prepare(db, data, first, last, root, plan, *, include_fleet=True):
    """Value the final inventory and flows over (first,last] on one branch."""
    for frames, hours in _branches(db):
        if first in frames and last in frames and first < last:
            break
    else:
        raise ValueError("Expected a single continuous replay branch")
    start, stop = frames.index(first), frames.index(last)
    frames, hours = frames[: stop + 1], hours[: stop + 1]
    years = dict(split_years(hours[start], hours[-1]))
    navy = Navy(db, root)
    # The imported naval lines need not include the dedicated repair and
    # refit queues. Only explicitly tagged lines can establish a lower bound.
    sources = {
        "output": "production" in navy.tables,
        "repairs": False,
        "refits": False,
        "owned": "ships" in navy.tables,
        "lost": "sunk_ships" in navy.tables,
        "convoyLost": "sunk_convoys" in navy.tables,
        "convoyOwned": navy.pool,
    }
    result = {}
    for side in camp_codes(plan):
        active = set()
        for spans in plan["spans"].values():
            for a, b, camp in spans:
                if side == camp:
                    active.update(range(max(first, a), min(last, b) + 1))
        covered = {
            year
            for i in range(start, stop)
            if frames[i] in active or frames[i + 1] in active
            for year, _ in split_years(hours[i], hours[i + 1])
        }
        metrics = result[side] = {}
        for key, available in sources.items():
            stock = key in ("owned", "convoyOwned")
            count = stock or key in ("lost", "convoyLost")
            current = last in active if stock else bool(covered)
            m = metrics[key] = _metric(available and current, count)
            m["byCountry"] = defaultdict(Counter)
            m["annual"] = (
                {}
                if stock
                else {y: _metric(available and y in covered, count) for y in years}
            )

    # Earlier snapshots still establish quotes and the journal baseline.
    deliveries = Deliveries(navy, first)
    fleet = (
        Fleet(navy, plan, first, last) if sources["owned"] and include_fleet else None
    )
    previous_rates = {}
    rows = navy.branch(frames, hours, final_only=True)
    for i, (frame, rates, assets, lost) in enumerate(rows):
        if frame < first:
            continue
        issued = {}
        if frame > first:
            issued = deliveries.record(
                result,
                plan,
                frames[i - 1],
                frame,
                hours[i - 1],
                hours[i],
                previous_rates,
            )
        if fleet:
            fleet.observe(
                frame, issued, lost, same_hour=i > 0 and hours[i - 1] == hours[i]
            )
        previous_rates = rates
        if frame < last:
            for year, days in split_years(hours[i], hours[i + 1]):
                for (tag, task, kind), rate in rates.items():
                    if side := side_at(plan, tag, frame):
                        amount = None if rate is None else rate * days
                        _add(result[side][task], tag, kind, amount, year=year)
        for tag, kind, qty, amount, _ in assets:
            if side := side_at(plan, tag, frame):
                key = "convoyOwned" if kind == "convoy" else "owned"
                _add(result[side][key], tag, kind, amount, qty)
        if frame > first:
            for tag, kind, qty, amount, hour in lost:
                side = side_at(plan, tag, frame) or side_at(plan, tag, frames[i - 1])
                if side and hour > hours[start]:
                    key = "convoyLost" if kind == "convoy" else "lost"
                    # Midnight on 1 January closes December, as in breakdown().
                    year = (hour - 1) // YEAR - 5000
                    _add(result[side][key], tag, kind, amount, qty, year)
    if include_fleet:
        # Convoys have no individual hull IDs. Read the opening pool directly
        # instead of reconstructing it from builds, losses and transfers.
        opening = defaultdict(list)
        if navy.pool:
            for tag, qty in db.execute(
                "SELECT code,convoys FROM metrics WHERE frame=? AND scope='country'",
                (first,),
            ):
                if side := side_at(plan, tag, first):
                    opening[side].append(qty)
        for side, metrics in result.items():
            counts = opening[side]
            metrics["convoyStart"] = (
                sum(counts) if counts and None not in counts else None
            )
    if navy.pool:
        # A pool observed earlier in the replay need not be available at the
        # end. Keep a genuine zero and flag partial or absent observations.
        covered = set()
        for tag, qty in db.execute(
            "SELECT code,convoys FROM metrics WHERE frame=? AND scope='country'",
            (last,),
        ):
            if side := side_at(plan, tag, last):
                covered.add(side)
                if qty is None:
                    count_units(result[side]["convoyOwned"], tag, "convoy", None)
        for side in set(camp_codes(plan)) - covered:
            result[side]["convoyOwned"].pop("units", None)
    if fleet:
        fleet.finish(result)
    data["naval"] = result
    return result
