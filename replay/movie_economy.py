"""Industrial capacity, gross construction output and inputs for the film.

Use the replay's frozen capacity estimates and actual allocations to production
lines. Neither the current game installation nor a surplus in an allied country
can tell us what was available to a factory in this save.
"""

import gzip
import json
from collections import defaultdict
from itertools import pairwise
from math import ceil
from typing import NamedTuple

from . import industry
from .camps import CAMPS, side_at

_CAPACITY = ("civ", "mil", "dock")
_FUEL = ("fuel", "maxFuel", "gain", "use")
_SHORT = ("shortMil", "shortDock")
_SNAPSHOT = (*_CAPACITY, "buildRate", "repairRate", *_FUEL, *_SHORT)
_RESOURCE = ("demand", "supplied", "missing", "mil", "dock")
_LEADERS = {
    "industry": _CAPACITY,
    "construction": ("built",),
    "fuel": ("use",),
    "shortages": _SHORT,
}
# Use these only for archives without the corresponding language pack.
_NAMES = {
    "aluminium": ("Алюминий", "Aluminum"),
    "aluminum": ("Алюминий", "Aluminum"),
    "chromium": ("Хром", "Chromium"),
    "coal": ("Уголь", "Coal"),
    "oil": ("Нефть", "Oil"),
    "rubber": ("Резина", "Rubber"),
    "steel": ("Сталь", "Steel"),
    "tungsten": ("Вольфрам", "Tungsten"),
}


def _read(path):
    if not path.is_file():
        return {}
    with gzip.open(path) as stream:
        return json.load(stream)


def _labels(root, keys, energy):
    labels = {key: {"energy": key in energy} for key in keys}
    for i, (lang, filename) in enumerate((("ru", "labels.gz"), ("en", "labels-en.gz"))):
        doc = _read(root / filename)
        for key, names in labels.items():
            plain = key.replace("_", " ").capitalize()
            names[lang] = (
                doc.get("terms", {}).get(key)
                or doc.get("equipment", {}).get(key)
                or _NAMES.get(key, (plain, plain))[i]
            )
    return labels


def _capacity(db, root, first, last, actors):
    # This also works after adding access estimates to a pre-v9 replay. Owned
    # buildings, healthy levels and active lines are different quantities.
    series = _read(root / "series.gz")
    names = series.get("fields", ())
    if any(k in names for k in industry.FIELDS):
        slots = [names.index(k) if k in names else None for k in industry.FIELDS]
        return {
            (tag, i): tuple(
                row[k] if k is not None and k < len(row) else None for k in slots
            )
            for tag in actors
            for i, row in enumerate(
                series["values"].get(tag, ())[first - 1 : last], first
            )
            if row is not None
        }
    profile = _read(root / "rules.gz")
    if profile.get("industry") and db.execute("PRAGMA user_version").fetchone()[0] >= 9:
        return {
            (tag, i): counts
            for i in range(first, last + 1)
            for tag, counts in industry.capacity(db, i, profile).items()
            if tag in actors
        }
    return {}


def _columns(db, table):
    return {row[1] for row in db.execute(f"PRAGMA table_info({table})")}


def _sum(values):
    """An unavailable member makes the corresponding camp statistic unknown."""
    total = 0
    for v in values:
        if v is None:
            return None
        total += v
    return total


def _number(x):
    # HOI4 stores quantities to five decimal places. Avoid binary tails in JSON.
    if x is None or isinstance(x, int):
        return x
    x = round(x, 5)
    return int(x) if x.is_integer() else x


def _construction(db, bounds, actors):
    # Both fields are rates in IC/day, repair is already included in civ_ic.
    # These are gross rates credited to the saved queues. Speed can exceed the
    # remaining cost and does not measure completed buildings or damage healed.
    columns = _columns(db, "metrics")
    if not columns:
        return {}
    costs = ",".join(k if k in columns else "NULL" for k in ("civ_ic", "repair_ic"))
    return {
        (tag, frame): (
            total - repair if None not in (total, repair) and total >= repair else None,
            repair,
        )
        for tag, frame, total, repair in db.execute(
            f"""SELECT code,frame,{costs} FROM metrics
               WHERE scope='country' AND frame BETWEEN ? AND ?""",
            bounds,
        )
        if tag in actors
    }


def _fuel(db, bounds, actors):
    columns = _columns(db, "nations")
    if not columns:
        return {}
    # Older archives may have stock levels but no full 24-hour counters.
    fields = ("fuel", "max_fuel", "fuel_gain_24h", "fuel_consumed_24h")
    selection = ",".join(k if k in columns else "NULL" for k in fields)
    result = {}
    for tag, frame, stock, capacity, gain, use in db.execute(
        f"SELECT tag,frame,{selection} FROM nations WHERE frame BETWEEN ? AND ?", bounds
    ):
        if tag not in actors:
            continue
        # The parser initializes both stock fields to zero when the entire
        # fuel block is missing. A zero stock with a known capacity is real.
        if stock == capacity == 0 and gain is None and use is None:
            stock = capacity = None
        if stock and capacity == 0:
            capacity = None
        result[tag, frame] = stock, capacity, gain, use
    return result


def _fuel_interval(fuel, tag, frame, slot, days, departing):
    # The final save covers the *preceding* 24 hours. For overlapping windows
    # take the elapsed fraction. Bridge any unobserved days with the mean rate.
    # On disappearance only the opening reading is available to extrapolate.
    start = fuel.get((tag, frame))
    end = fuel.get((tag, frame + 1))
    if end is None:
        if not departing:
            return None
        return start[slot] * days if start and start[slot] is not None else None
    if end[slot] is None:
        return None
    if days <= 1:
        return end[slot] * days
    if not start or start[slot] is None:
        return None
    return end[slot] + (days - 1) * (start[slot] + end[slot]) / 2


class _Inputs(NamedTuple):
    allocations: dict
    short: dict
    direct: set
    energy: set
    has_lines: bool


def _inputs(db, bounds, owners):
    """Combine direct raw materials with fuel-independent energy inputs once."""
    direct, energy = set(), set()
    # Supplied, missing, affected factories, affected dockyards.
    inputs = defaultdict(lambda: defaultdict(lambda: [0, 0, 0, 0]))
    short = defaultdict(lambda: [0, 0])
    lines = {"amount", "need"} <= _columns(db, "line_resources")
    if lines:
        affected = set()
        for tag, frame, key, kind, line, supplied, missing, active in db.execute(
            """SELECT r.tag,r.frame,r.resource,r.kind,r.line,r.amount,r.need,p.active
               FROM line_resources r LEFT JOIN production p USING(frame,tag,kind,line)
               WHERE r.frame BETWEEN ? AND ? AND r.kind IN ('M','N')
               AND (r.amount>0 OR r.need>0 OR r.amount IS NULL OR r.need IS NULL)""",
            bounds,
        ):
            if tag not in owners or not owners[tag][frame - bounds[0]]:
                continue
            point = tag, frame
            direct.add(key)
            item = inputs[point][key]
            item[0] = _sum((item[0], supplied))
            item[1] = _sum((item[1], missing))
            if missing == 0:
                continue
            slot = 0 if kind == "M" else 1
            uid = point, kind, line
            if missing is None:
                active = None
            # A slot can be short of multiple inputs. Count it once for the
            # country and once for each affected material, never by requested slots.
            if (uid, key) not in affected:
                item[slot + 2] = _sum((item[slot + 2], active))
                affected.add((uid, key))
            if uid not in affected:
                short[point][slot] = _sum((short[point][slot], active))
                affected.add(uid)
    if {"energy_amount", "energy_need", "production"} <= _columns(
        db, "national_resources"
    ):
        for tag, frame, key, demand, supplied, missing in db.execute(
            """SELECT tag,frame,resource,production,energy_amount,energy_need
               FROM national_resources WHERE frame BETWEEN ? AND ?
               AND (production>0 OR energy_amount>0 OR energy_need>0)""",
            bounds,
        ):
            if tag not in owners or not owners[tag][frame - bounds[0]]:
                continue
            point = tag, frame
            item = inputs[point][key]
            # Production includes rounded energy. Only use the national
            # demand as a cross-check. Projects also affect the balance.
            line_demand = _sum(item[:2])
            energy_demand = _sum((supplied, missing))
            rounded = ceil(round(energy_demand, 5)) if energy_demand else 0
            if energy_demand:
                energy.add(key)
                item[0] = _sum((item[0], supplied))
                item[1] = _sum((item[1], missing))
            if demand and (
                line_demand is None or round(line_demand, 5) + rounded < demand
            ):
                # A recorded demand without complete line allocations is a gap.
                direct.add(key)
                inputs[point][key] = [None] * 4
                short[point] = [None] * 2
    return _Inputs(inputs, short, direct, energy, lines)


def _integral(curve, active, days, cumulative=False):
    total = 0
    cumulative_values = [0]
    for i, dt in enumerate(days):
        if dt and i in active:
            total = total + dt * curve[i] if None not in (total, curve[i]) else None
        if cumulative:
            cumulative_values.append(_number(total))
    return cumulative_values if cumulative else _number(total)


class _Sources(NamedTuple):
    capacity: dict
    construction: dict
    fuel: dict
    inputs: _Inputs


def _country(tag, first, active, owners, days, sources, keys):
    capacity, construction, fuel, inputs = sources
    n = len(days) + 1
    out = {name: [None] * n for name in _SNAPSHOT}
    out["resources"] = {key: {k: [None] * n for k in _RESOURCE} for key in keys}
    for i in active:
        point = tag, first + i
        costs = construction.get(point)
        values = (
            *capacity.get(point, (None,) * 3),
            *(costs or (None, None)),
            *fuel.get(point, (None,) * 4),
            *(
                inputs.short.get(point, (0, 0))
                if inputs.has_lines and costs
                else (None, None)
            ),
        )
        for name, value in zip(_SNAPSHOT, values, strict=True):
            out[name][i] = _number(value)
        for key, resource in out["resources"].items():
            # Sparse rows are zero only within a present national snapshot.
            values = inputs.allocations.get(point, {}).get(key)
            if values is None:
                if (
                    not costs
                    or key in inputs.energy
                    and point not in fuel
                    or key in inputs.direct
                    and not inputs.has_lines
                ):
                    continue
                values = (0, 0, 0, 0)
            supplied, missing, mil, dock = values
            if key not in inputs.direct or not inputs.has_lines:
                mil = dock = None
            values = (_sum((supplied, missing)), supplied, missing, mil, dock)
            for name, value in zip(_RESOURCE, values, strict=True):
                resource[name][i] = _number(value)
    totals = {k: _integral(out[k], active, days) for k in (*_CAPACITY, *_SHORT)}
    for k, rate in (("built", "buildRate"), ("repaired", "repairRate")):
        out[k] = _integral(out[rate], active, days, cumulative=True)
        totals[k] = out[k][-1]
    for slot, k in enumerate(_FUEL[2:], 2):
        totals[k] = _number(
            _sum(
                _fuel_interval(
                    fuel,
                    tag,
                    first + i,
                    slot,
                    dt,
                    owners[i + 1] is None,
                )
                for i, dt in enumerate(days)
                if dt and i in active
            )
        )
    out["totals"] = totals
    for resource in out["resources"].values():
        resource["totals"] = {
            k: _integral(resource[k], active, days) for k in _RESOURCE
        }
    return out


def _aggregate(countries, members, fields, integrals):
    # Sum current stocks only over today's members. Integrals have already
    # credited each interval to the country and camp at its opening snapshot.
    return {
        **{
            k: [
                _number(_sum(countries[tag][k][i] for tag in tags)) if tags else None
                for i, tags in enumerate(members)
            ]
            for k in fields
        },
        "totals": {
            k: _number(_sum(c["totals"][k] for c in countries.values()))
            if countries
            else None
            for k in integrals
        },
    }


def _camp(countries, members, keys, players):
    out = _aggregate(
        countries,
        members,
        _SNAPSHOT,
        (*_CAPACITY, *_SHORT, "gain", "use", "built", "repaired"),
    )
    for k in ("built", "repaired"):
        out[k] = [
            _number(_sum(row[k][i] for row in countries.values()))
            if countries
            else None
            for i in range(len(members))
        ]
    out["resources"] = {
        key: _aggregate(
            {tag: c["resources"][key] for tag, c in countries.items()},
            members,
            _RESOURCE,
            _RESOURCE,
        )
        for key in keys
    }
    chosen = set(players)
    out["leaders"] = {}
    for category, names in _LEADERS.items():
        scores = {
            tag: _sum(
                c[k][-1] if category == "industry" else c["totals"][k] for k in names
            )
            for tag, c in countries.items()
        }
        ranked = sorted(
            (tag for tag in scores if scores[tag]), key=lambda t: (-scores[t], t)
        )[: 7 if category == "shortages" else 5]
        out["leaders"][category] = ranked
        chosen.update(ranked)
    out["countries"] = {tag: row for tag, row in countries.items() if tag in chosen}
    return out


def prepare(db, data, first, last, root, plan, film):
    """Attach economy curves for a single branch and a closed range of saves."""
    bounds = first, last
    stamps = list(
        db.execute(
            "SELECT hours,run FROM frames WHERE frame BETWEEN ? AND ? ORDER BY frame",
            bounds,
        )
    )
    hours = [hour for hour, _ in stamps]
    days = [(b - a) / 24 for a, b in pairwise(hours)]
    if (
        first >= last
        or len(hours) != last - first + 1
        or len({run for _, run in stamps}) != 1
        or any(dt < 0 for dt in days)
        or not any(days)
    ):
        raise ValueError("Expected a single continuous replay branch with elapsed time")
    owners = {
        tag: [side_at(plan, tag, frame) for frame in range(first, last + 1)]
        for tag in sorted(plan["actors"])
    }
    actors = {tag for tag, camps in owners.items() if any(camps)}
    sources = _Sources(
        _capacity(db, root, first, last, actors),
        _construction(db, bounds, actors),
        _fuel(db, bounds, actors),
        _inputs(db, bounds, owners),
    )
    keys = sorted(sources.inputs.direct | sources.inputs.energy)
    sides = {}
    for camp in CAMPS:
        members = [[] for _ in hours]
        countries = {}
        for tag in sorted(actors):
            active = {i for i, side in enumerate(owners[tag]) if side == camp}
            if not active:
                continue
            for i in active:
                members[i].append(tag)
            countries[tag] = _country(
                tag,
                first,
                active,
                owners[tag],
                days,
                sources,
                keys,
            )
        sides[camp] = _camp(countries, members, keys, film.get("playerCountries", ()))
    data["economy"] = {
        "first": first,
        "hours": hours,
        "resources": _labels(root, keys, sources.inputs.energy),
        "sides": sides,
    }
