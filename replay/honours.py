"""Film summaries. Compute the reference population before selecting visible countries."""

import gzip
import json
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from .combat import observations
from .core import store
from .loss_cost import replacement
from .movie_stats import YEAR

# Shares are dimensionless. In particular a truck is not a point of aircraft
# damage, and a point of division strength is not a man killed.
LAND = {"groundMen": 0.5, "groundIc": 0.5}
AIR = {
    "kills": 0.5,
    "divisions": 0.38,
    "buildings": 0.05,
    "ships": 0.02,
    "trucks": 0.025,
    "trains": 0.02,
    "railway_guns": 0.005,
}
DEFAULTS = {"playerMinShare": 0.005, "botMinShare": 0.03}


def limits(plan):
    result = {k: plan.get(k, v) for k, v in DEFAULTS.items()}
    for k, v in result.items():
        if type(v) not in (float, int) or not 0 <= v <= 1:
            raise ValueError("Invalid " + k)
    return result


def qualify(table, players, thresholds):
    # Filter only after computing the service's full, campaign-wide shares.
    for row in table["rows"]:
        row["player"] = row["tag"] in players
        limit = thresholds["playerMinShare" if row["player"] else "botMinShare"]
        row["visible"] = row["impact"] >= limit


def roster(db, plan, first, last):
    if "playerCountries" in plan:
        tags = plan["playerCountries"]
        if not isinstance(tags, list) or not all(
            isinstance(t, str) and t for t in tags
        ):
            raise ValueError("Expected playerCountries to be a list of country tags")
        return set(tags)
    if db.execute("PRAGMA table_info(player_seats)").fetchone():
        tags = {
            t
            for (t,) in db.execute(
                "SELECT DISTINCT tag FROM player_seats WHERE frame BETWEEN ? AND ? AND seats>0",
                (first, last),
            )
        }
        if tags:
            return tags
    # Old databases predate the anonymous lobby. Include the observer's
    # country and any additional players explicitly identified by the editor.
    tags = {
        t
        for (t,) in db.execute(
            "SELECT DISTINCT player FROM frames WHERE frame BETWEEN ? AND ?",
            (first, last),
        )
        if t and t != "---"
    }
    for periods in plan.get("playerFronts", {}).values():
        for period in periods:
            tags.update(period["players"])
    return tags


def efficiency(output, cost, force):
    """100 is parity. Both terms are scale-free and finite even with zero losses."""
    if not force or not (output or cost):
        return None
    exchange = 2 * output / (output + cost)
    tempo = 2 * output / (output + force)
    return 100 * (0.65 * exchange + 0.35 * tempo)


def land_score(row, total, *, adjusted):
    scores = []
    for field, power in (("men", "soldierDays"), ("ic", "icDays")):
        if field == "ic" and (row["unpricedDays"] or row["unpricedLoss"]):
            return None
        key = "adjusted" + field.title() if adjusted else field
        if total[key] and total[power]:
            value = efficiency(
                row[key] / total[key],
                row[key + "Lost"] / total[key],
                row[power] / total[power],
            )
            if value is not None:
                scores.append(value)
    return round(sum(scores) / len(scores), 1) if scores else None


def table(data, dates, years, *, air=False, gaps=(), include=(), timeline=False):
    weights = AIR if air else LAND
    rows = defaultdict(Counter)
    total = Counter()
    for (_, tag), values in data.items():
        rows[tag].update(values)
        total.update(values)
    scale = sum(w for k, w in weights.items() if total[k] > 0)
    factors = {k: w / (total[k] * scale) for k, w in weights.items() if total[k] > 0}

    def impact(row):
        return sum(row[k] * w for k, w in factors.items())

    annual = Counter()
    increments = defaultdict(list)
    # The air chart needs both measures for the same victory: aircraft on
    # the sector, replacement cost on the vertical axis. Keep legacy counts.
    events = defaultdict(list)
    ic_events = defaultdict(list)
    field = "kills" if air else "men"
    indexes = {i: j for j, i in enumerate(sorted(dates))}
    start = dates[min(dates)]
    for (i, tag), values in data.items():
        hour = max(start, dates[i] - 1)
        amount = impact(values)
        annual[tag, hour // YEAR - 5000] += amount
        if timeline and values[field]:
            events[tag].append((indexes[i], values[field]))
        if timeline and air and values["ic"]:
            ic_events[tag].append((indexes[i], values["ic"]))
        if timeline and amount:
            increments[tag].append((indexes[i], amount))

    entries = []
    for tag in sorted(rows.keys() | set(include)):
        r = rows[tag]
        share = impact(r)
        if air:
            score = efficiency(
                share,
                r["lost"] / (total["lost"] or 1),
                r["planeDays"] / (total["planeDays"] or 1),
            )
            if tag in gaps or "" in gaps:
                score = None
            if score is not None:
                score = round(score, 1)
            delta = None
        else:
            score = land_score(r, total, adjusted=True)
            raw = land_score(r, total, adjusted=False)
            delta = (
                round(score - raw, 1)
                if raw is not None
                and score is not None
                and (r["matched"] or r["matchedIc"])
                else None
            )
        entries.append(
            {
                "tag": tag,
                "impact": share,
                "score": score,
                "airDelta": delta,
                "history": [annual[tag, y] for y in years],
                **(
                    {
                        "increments": sorted(increments[tag]),
                        "events": sorted(events[tag]),
                        **({"icEvents": sorted(ic_events[tag])} if air else {}),
                    }
                    if timeline
                    else {}
                ),
                "values": dict(r),
                "gap": tag in gaps or "" in gaps,
            }
        )
    return {
        "rows": sorted(entries, key=lambda r: -r["impact"]),
        "total": dict(total),
        "weights": {k: v * total[k] for k, v in factors.items()},
    }


def cached(db, folder, database, dates):
    # Cache expensive source observations only. Rates, reference population,
    # scores, filters and roster can be tuned without scanning the saves again.
    first, last = min(dates), max(dates)
    cache = folder / f"combat-observations-v1-{first}-{last}.gz"
    if cache.is_file():
        with gzip.open(cache) as stream:
            data = json.load(stream)

        def unpack(rows):
            return {(i, t): Counter(r) for i, t, r in rows}

        return (
            unpack(data["land"]),
            unpack(data["air"]),
            set(data["gaps"]),
            data["available"],
        )
    with gzip.open(folder / "labels.gz") as stream:
        zones = json.load(stream).get("zone", {})
    rules = {}
    if (folder / "rules.gz").is_file():
        with gzip.open(folder / "rules.gz") as stream:
            rules = json.load(stream)
    ledger = json.loads(gzip.decompress(replacement(folder, database)))
    land, air, gaps, available = observations(db, dates, rules, zones, ledger)
    try:
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / cache.name
            store(
                path,
                {
                    "land": [(i, t, r) for (i, t), r in land.items()],
                    "air": [(i, t, r) for (i, t), r in air.items()],
                    "gaps": sorted(gaps),
                    "available": available,
                },
            )
            path.replace(cache)
    except OSError:
        pass  # Read-only replay library.
    return land, air, gaps, available


def prepare(db, stats, first, last, folder, database, plan):
    players = roster(db, plan, first, last)
    thresholds = limits(plan)
    if not any(
        p.get("compare") not in ("fronts", "frontHistory")
        for p in plan.get("finale", [])
    ):
        return
    dates = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ? ORDER BY frame",
            (first, last),
        )
    )
    land, air, gaps, available = cached(db, folder, database, dates)
    timeline = any(p.get("compare") == "honours" for p in plan.get("finale", []))
    if timeline:
        from .movie_losses import add_force_days

        add_force_days(db, folder, dates, land)
        if available and air:
            from .honour_air import add_costs

            add_costs(db, folder, dates, air)
    include = players if thresholds["playerMinShare"] == 0 else ()
    result = {
        "land": table(land, dates, stats["years"], include=include, timeline=timeline),
        "air": table(
            air,
            dates,
            stats["years"],
            air=True,
            gaps=gaps,
            include=include,
            timeline=timeline,
        )
        if available
        else None,
    }
    flags = {}
    for kind in ("land", "air"):
        if not result[kind]:
            continue
        qualify(result[kind], players, thresholds)
        for row in result[kind]["rows"]:
            tag = row["tag"]
            if not row["visible"] or tag in flags:
                continue
            flags[tag] = db.execute(
                """SELECT cosmetic,original,ruling_party FROM countries
                LEFT JOIN nations USING(frame,tag) WHERE tag=? AND frame BETWEEN ? AND ?
                ORDER BY (ruling_party IS NOT NULL) DESC,frame DESC LIMIT 1""",
                (tag, first, last),
            ).fetchone() or ("", "", "")
    # The side register admits anyone qualifying in either service. It uses
    # the original side-specific ledger, including changes of allegiance.
    for side in stats["sides"].values():
        members = set(side["output"]) | set(side["inflicted"]) | set(side["lost"])
        side["visible"] = sorted(members.intersection(flags))
    stats["honours"] = {
        **result,
        "flags": flags,
        "players": sorted(players),
        "thresholds": thresholds,
        **({"hours": list(dates.values())} if timeline else {}),
    }
