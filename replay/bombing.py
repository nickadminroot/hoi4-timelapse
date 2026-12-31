"""Observed net industrial damage coincident with the air and raid journals."""

import gzip
import json
from collections import Counter, defaultdict

from .raids import read_raids

KINDS = ("industrial_complex", "arms_factory", "dockyard")


def _history(db, starts, last):
    """Count physical sites by controller, before trade, access and transfers."""
    if not starts:
        return []
    first = min(starts.values())
    clock = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ?", (first, last)
        )
    )
    countries = {tag: [None] * (last - start + 1) for tag, start in starts.items()}
    for frame, tag, kind, total, offline in db.execute(
        """SELECT frame,controller,building,sum(level),
            CASE WHEN min(healthy)>=0 AND min(level-healthy)>=0 AND count(healthy)=count(*)
              THEN sum(level-healthy) END
            FROM industry_buildings JOIN states USING(frame,state)
            WHERE frame BETWEEN ? AND ? AND building IN (?,?,?) AND level>0
            GROUP BY frame,controller,building""",
        (first, last, *KINDS),
    ):
        if tag not in starts or frame < starts[tag]:
            continue
        index = frame - starts[tag]
        if countries[tag][index] is None:
            countries[tag][index] = [0] * 6
        point = countries[tag][index]
        k = KINDS.index(kind)
        point[k], point[k + 3] = total, offline
    rows = []
    for tag, points in countries.items():
        # Each observed state lasts until the next observation. This weight
        # selects panels only. Displayed shares always use that save's levels.
        start = starts[tag]
        hours_lost = sum(
            sum(v or 0 for v in p[3:]) * (clock[i + 1] - clock[i])
            for i, p in enumerate(points[:-1], start)
            if p
        )
        if any(p and any(p[3:]) for p in points):
            rows.append(
                {
                    "tag": tag,
                    "start": start,
                    "offlineHours": hours_lost,
                    "points": points,
                }
            )
    return sorted(rows, key=lambda row: (-row["offlineHours"], row["tag"]))[:6]


def bombing(db, root, first, last):
    operations = [r for r in read_raids(root) if first <= r["frame"] <= last]
    report = {"raids": operations, "flows": [], "regions": [], "types": [0.0] * 3}
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
    required = {"industry_buildings", "air_damage", "states", "provinces", "production"}
    if not required <= tables or not (root / "labels.gz").exists():
        return report
    with gzip.open(root / "labels.gz") as f:
        zones = json.load(f).get("zone", {})
    provinces = dict(db.execute("SELECT province,state FROM provinces WHERE land=1"))
    regions = defaultdict(set)
    for p, s in provinces.items():
        if z := zones.get(str(p)):
            regions[s].add(z)
    # Do not infer a price from vanilla, factory output or a conversion line.
    # A varying base price needs a matching local repair order.
    cost = dict(
        db.execute(
            """SELECT building,min(cost) FROM production
        WHERE kind='C' AND conversion=0 AND cost>0 AND frame BETWEEN ? AND ?
        AND building IN (?,?,?) GROUP BY building HAVING min(cost)=max(cost)""",
            (first, last, *KINDS),
        )
    )
    local = {}
    if len(cost) < len(KINDS):
        for i, s, k, v in db.execute(
            """SELECT frame,location,building,min(cost) FROM production
           WHERE repair AND cost>0 AND frame BETWEEN ? AND ? AND building IN (?,?,?)
           GROUP BY frame,location,building HAVING min(cost)=max(cost)""",
            (first, last, *KINDS),
        ):
            local[i, s, k] = v
    strikes = defaultdict(set)
    victims = set()
    for i, z, t, side in db.execute(
        """SELECT frame,region,tag,side FROM air_damage
           WHERE buildings>0 AND frame>? AND frame<=?""",
        (first, last),
    ):
        if side == "own":
            victims.add((i, z, t))
        elif side == "enemy":
            strikes[i, z].add(t)
    nuclear = defaultdict(set)
    for op in operations:
        if op["raidType"].startswith("nuclear_") and op["result"] in (
            "success",
            "critical_success",
        ):
            state = op["state"] or provinces.get(op["province"])
            nuclear[op["frame"], state, op["b"]].add(op["a"])
    links, places = Counter(), Counter()
    starts = {}
    # partial_health is the remaining health of the next level, out of 100.
    # Fixed inventory and controller across one interval exclude captures and
    # conversions. Never re-charge a standing deficit on each subsequent day.
    pairs = db.execute(
        """SELECT n.frame,n.state,s.controller,n.building,
          (b.healthy-n.healthy)*100+b.partial-n.partial AS hp
        FROM industry_buildings n
        JOIN industry_buildings b ON b.frame=n.frame-1 AND b.state=n.state AND b.building=n.building
        JOIN states s ON s.frame=n.frame AND s.state=n.state
        JOIN states old ON old.frame=b.frame AND old.state=b.state AND old.controller=s.controller
        JOIN frames f ON f.frame=n.frame JOIN frames g ON g.frame=b.frame AND g.run=f.run AND g.hours<f.hours
        WHERE n.frame>? AND n.frame<=? AND n.healthy<n.level AND n.level=b.level
          AND b.healthy BETWEEN 0 AND b.level AND n.healthy>=0
          AND n.partial BETWEEN 0 AND 100 AND b.partial BETWEEN 0 AND 100
          AND n.building IN (?,?,?) AND hp>0""",
        (first, last, *KINDS),
    )
    for i, s, tag, kind, hp in pairs:
        price = cost.get(kind) or local.get((i, s, kind))
        z = next(iter(regions[s])) if len(regions[s]) == 1 else None
        attackers = nuclear.get((i, s, tag), set())
        if (i, z, tag) in victims:
            attackers = attackers | strikes[i, z]
        elif not attackers:
            continue
        starts[tag] = min(starts.get(tag, i), i)
        if not price:
            continue
        # Do not allocate damage among countries in proportion to unrelated
        # buildings hit in the same air region. Keep uncertain sources together.
        source = (
            next(iter(attackers))
            if len(attackers) == 1 and tag not in attackers
            else ""
        )
        value = hp * price / 100
        links[source, tag] += value
        places[z] += value
        report["types"][KINDS.index(kind)] += value
    report["history"] = _history(db, starts, last)
    report["flows"] = [[a, b, v] for (a, b), v in links.most_common()]
    report["regions"] = [[z, v] for z, v in places.most_common() if z]
    return report
