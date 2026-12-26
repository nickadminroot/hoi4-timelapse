"""Combat series for the automatic PNG report, independent of movie duration."""

from collections import defaultdict

from .design_battles import battle_ids
from .design_history import KINDS, _stage, _title, history, lineage
from .design_observations import configurations
from .design_players import attendance


def _families(db, group, gear, hours):
    """One tree per original design, including forks and unshown ancestors."""
    rows = sorted(group.values(), key=lambda r: (r.first, r.design.revision))
    division = rows[0].design.kind == "division"
    transfers = lineage(db, group, gear, hours) if division else {}
    origins = {}
    families = defaultdict(list)
    for row in rows:
        d = row.design
        origin = d.model
        if division:
            previous = transfers.get(d.revision)
            # Moving units between two existing templates (e.g. infantry and
            # mountaineers) is not the creation of a successor template.
            if (
                previous
                and not db.execute(
                    "SELECT 1 FROM division_templates WHERE frame=? AND template=?",
                    (previous.first, d.model),
                ).fetchone()
            ):
                origin = previous.design.model
        else:
            # Follow the actual parent at this save, even if it was never
            # built. A bare stock chassis is shared by independent designs.
            parent = d.parent
            seen = {origin}
            while parent and parent not in seen:
                seen.add(parent)
                source = db.execute(
                    "SELECT revision FROM models WHERE frame=? AND model=?",
                    (row.first, parent),
                ).fetchone()
                base = gear.get(source[0]) if source else None
                if not base or base.creator != d.creator or base.kind != d.kind:
                    break
                if not base.parts and not base.parent and base.revision not in group:
                    break
                origin, parent = base.model, base.parent
        key = origins.setdefault(d.model, origins.get(origin, origin))
        families[key].append(row)
    return families.values()


def _eligible(row, battles):
    d = row.design
    if d.kind == "division":
        return bool(battles.get(d.revision))
    if d.kind == "ship":
        return bool(row.hulls_known and row.hulls and row.fighters)
    # A conversion order, initial stock or an incomplete production line is
    # not evidence of a newly manufactured tank or aircraft.
    out = row.output
    return bool(
        row.equipment and row.ic and out.classified and not out.missing and out.produced
    )


def _series(tag, kind, rows, periods, dates, name, battles):
    if kind != "division":
        rows = configurations(rows)
    seen = set()
    stages = []
    previous = None
    for row in rows:
        rev = row.design.revision
        _, since = periods[rev]
        stage = _stage(row, previous, dates, name)
        stage["revisions"] = row.revisions
        stage["catalogueId"] = f"{kind}:{tag}:{since}:{rev}"
        if kind == "division":
            stage["battles"] = len(battles[rev])
            seen.update(battles[rev])
        stages.append(stage)
        previous = row
    side, _ = periods[rows[0].design.revision]
    result = {
        "id": stages[0]["catalogueId"],
        "tag": tag,
        "kind": kind,
        "side": side,
        "title": _title(rows[-1], name),
        "stages": stages,
    }
    if kind == "division":
        result["battles"] = len(seen)
    else:
        result["produced"] = sum(stage["produced"] for stage in stages)
    return result


def _seats(periods, assignments):
    """One allowance per persistent seat, including switches between countries.

    A co-op has one inventory and the saves do not identify individual design
    authors. A visiting co-op partner never splits or duplicates that army.
    """
    covered = defaultdict(lambda: defaultdict(int))
    for seat in assignments:
        for start, end, tag in seat["spans"]:
            for a, b in periods.get(tag, ()):
                covered[tag][seat["number"]] += max(0, min(end, b) - max(start, a) + 1)
    result = {}
    for tag, spans in periods.items():
        size = sum(b - a + 1 for a, b in spans)
        permanent = frozenset(n for n, days in covered[tag].items() if days == size)
        if permanent:
            result[tag] = permanent
    return result


def select(db, groups, gear, dates, hours, name, fights, seats=None):
    # A change of camp cannot give a country three more slots. The same
    # revision can be produced before the switch and used after it.
    armies = defaultdict(dict)
    periods = defaultdict(dict)
    for (tag, period, kind), group in groups.items():
        army = armies[tag, kind]
        for rev, row in group.items():
            if kind == "division" and row.design.creator not in (None, tag):
                continue  # A foreign expeditionary template is not this player's design.
            if rev not in army or row.first < army[rev].first:
                periods[tag, kind][rev] = period
            if rev in army:
                army[rev].absorb(row)
            else:
                army[rev] = row

    pools = defaultdict(list)
    for tag, kind in armies:
        group = armies[tag, kind]
        if not group:
            continue
        battles = (
            {rev: fights.get((tag, rev)) for rev in group} if kind == "division" else {}
        )
        # Repeated copies with an identical original layout take one place.
        # Filter EACH revision before accumulating battles or production.
        distinct = defaultdict(list)
        for family in _families(db, group, gear, hours):
            used = [r for r in family if _eligible(r, battles)]
            if used:
                distinct[used[0].design.layout].extend(used)
        candidates = pools[kind, (seats or {}).get(tag, tag)]
        for rows in distinct.values():
            rows.sort(key=lambda r: (r.first, r.design.revision))
            candidates.append(
                _series(tag, kind, rows, periods[tag, kind], dates, name, battles)
            )

    def rank(s):
        metric = "battles" if s["kind"] == "division" else "produced"
        return (-s[metric], s["stages"][0]["first"], s["id"])

    series = []
    for (kind, _), candidates in pools.items():
        candidates.sort(key=rank)
        series.extend(candidates if kind == "ship" else candidates[:3])
    series.sort(key=lambda s: (KINDS.index(s["kind"]), s["tag"], rank(s)))
    return {"quick": True, "series": series, "picks": [s["id"] for s in series]}


def prepare(db, data, first, last, root, film):
    periods = film["playerPeriods"]
    if not periods:
        data["designs"] = {"quick": True, "series": [], "picks": []}
        return
    dates, hours, groups, gear, name = history(
        db, first, last, root, film, periods=periods
    )
    fights = battle_ids(db, first, last, periods)
    seats = _seats(periods, attendance(db, root, first, last, film)["assignments"])
    data["designs"] = select(db, groups, gear, dates, hours, name, fights, seats)
