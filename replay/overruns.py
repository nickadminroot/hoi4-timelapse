"""Overruns in the land journal. No closed perimeter is required.

Each overrun report describes one retreating division. The journal has no
unit ID. Keep the report even if the last save cannot identify that unit.
Other local losses are context only, never additional overrun reports.
"""

from collections import Counter, defaultdict
from functools import cache

from .clashes import _branches
from .division_armor import tank_revisions
from .front_activity import battle_reports

# Only use daily observations for reconstructing identities and nearby losses.
DAY = 24
WINDOW = 3 * DAY


def _disappeared(db, frames, wanted, armor):
    """A missing ID that returns later in the same branch is not a loss."""
    missing = defaultdict(dict)
    for branch, _ in _branches(db):
        dates = wanted.intersection(branch[1:])
        if not dates:
            continue
        seen = dict(
            db.execute(
                """SELECT unit,max(frame) FROM units WHERE kind='D' AND frame BETWEEN ? AND ?
               GROUP BY unit""",
                (min(dates) - 1, branch[-1]),
            )
        )
        for n in dates:
            if frames[n - 1]["hours"] - frames[n - 2]["hours"] > DAY:
                continue
            for unit, tag, host, p, people, rev in db.execute(
                """SELECT unit,tag,combat_tag,province,people,template_revision FROM divisions
                   WHERE frame=? AND people>0""",
                (n - 1,),
            ):
                if seen[unit] == n - 1:
                    missing[n][unit] = {
                        "id": unit,
                        "tag": tag,
                        "host": host,
                        "province": p,
                        "people": people,
                        "first": n - 1,
                        "until": n,
                        "status": "lost",
                        "tank": rev in armor if rev else None,
                    }
    return missing


def overruns(db, frames, events, profile):
    # Some saves retroactively mark blocks of older, two-sided battles.
    # A real overrun is a one-sided write-off, after the fighting has ended.
    reports = defaultdict(list)
    hits = []
    for report, flag in battle_reports(db, flags=True):
        n, _, h, p, _, (defender, attacker), _, _ = report
        if not p or p < 0:
            continue
        if flag and (defender or 0) > 0 and attacker == 0:
            hits.append(report)
        elif not flag and (defender or attacker):
            reports[n].append(report)
    if not hits:
        return []

    adjacent = defaultdict(set)
    for a, b in db.execute("SELECT a,b FROM borders"):
        adjacent[a].add(b)
        adjacent[b].add(a)

    @cache
    def sides(n):
        return dict(db.execute("SELECT tag,side FROM countries WHERE frame=?", (n,)))

    def side(n, tags):
        tag = tags[0]
        return sides(n - 1).get(tag) or sides(n).get(tag) or tag

    @cache
    def gear(n, unit):
        return Counter(
            dict(
                db.execute(
                    """SELECT revision,sum(amount_raw) FROM stock JOIN models USING(frame,model)
               WHERE frame=? AND kind='D' AND unit=? AND amount_raw>0 GROUP BY revision""",
                    (n, unit),
                )
            )
        )

    @cache
    def models(n):
        return dict(db.execute("SELECT model,revision FROM models WHERE frame=?", (n,)))

    def equipment(report, position):
        result = Counter()
        for party, recovered, model, amount in report[7]:
            rev = models(report[1]).get(model)
            if party == position and not recovered and amount > 0 and rev is not None:
                result[rev] += amount
        return result

    first = {n: branch[0] for branch, _ in _branches(db) for n in branch}

    def window(n, h):
        start = first[n]
        while n > start and frames[n - 1]["hours"] >= h - WINDOW:
            yield n
            n -= 1

    dates = {f for n, _, h, *_ in hits for f in window(n, h)}
    groups = defaultdict(list)
    for report in hits:
        n, _, h, p, tags, *_ = report
        groups[n, h, p, side(n, tags[0]), side(n, tags[1])].append(report)
        # At a tick boundary the journal can be written before the unit
        # is removed. It must still disappear on this branch.
        if n < len(frames) and frames[n - 1]["hours"] == h and first[n + 1] == first[n]:
            dates.add(n + 1)
    missing = _disappeared(db, frames, dates, tank_revisions(db, profile or {}))

    claimed = set()

    def match(report):
        n, _, h, p, tags, (people, _), _, _ = report
        lost = equipment(report, 0)
        choices = []
        boundary = frames[n - 1]["hours"] == h and first.get(n + 1) == first[n]
        for until in (n, n + 1) if boundary else (n,):
            for unit, u in missing[until].items():
                if (until, unit) in claimed or (
                    u["tag"] not in tags[0] and u["host"] not in tags[0]
                ):
                    continue
                here = u["province"]
                local = here == p or here in adjacent[p]
                exact = u["people"] == people
                # A division may retreat through an intermediate province.
                # Only accept that distance with an almost exact inventory.
                if not local and not (exact and adjacent[p] & adjacent[here]):
                    continue
                stock = gear(until - 1, unit)
                overlap = (stock & lost).total() / max(stock.total(), lost.total(), 1)
                if (until > n or not local) and not (exact and overlap >= 0.99):
                    continue
                if exact or (
                    overlap >= 0.8 and abs(u["people"] - people) <= 0.1 * u["people"]
                ):
                    choices.append(((exact, overlap), until, unit))
        choices.sort(reverse=True)
        if choices and (len(choices) == 1 or choices[0][0] != choices[1][0]):
            _, until, unit = choices[0]
            claimed.add((until, unit))
            return missing[until][unit]

    # Match direct evidence before looking for any contextual losses. Never
    # spend a division twice or resolve an ambiguous tie by database order.
    result = []
    for (n, h, p, a, b), batch in sorted(groups.items()):
        roster = [unit for report in batch if (unit := match(report))]
        members = sorted(
            {tag for r in batch for tag in r[4][0]} | {u["tag"] for u in roster}
        )
        count = len(batch)
        sample = {
            "frame": n,
            "province": p,
            "count": 0,
            "people": sum(r[5][0] for r in batch),
            "ring": False,
            "lost": count,
        }
        episode = {
            "type": "overrun",
            "hours": h,
            "end": n,
            "reason": "overrun",
            "samples": [sample],
            "lost": count,
            "roster": roster,
            "nearby": [],
            "out": 0,
            "unknown": 0,
        }
        result.append(
            {
                "kind": "overrun",
                "frame": n,
                "province": p,
                "front": None,
                "a": a,
                "b": b,
                "value": count,
                "members": members,
                "importance": 3 if count >= 5 else 2,
                "episode": episode,
            }
        )

    # Local context must not duplicate losses already attributed to a siege.
    siege_losses = {
        (u["until"], u["id"])
        for event in events
        if (event.get("episode") or {}).get("type") == "pocket"
        for u in event["episode"]["roster"]
        if u["status"] == "lost"
    }
    claimed.update(siege_losses)
    for event in result:
        ep = event["episode"]
        ep["inPocket"] = sum(
            (u["until"], u["id"]) in siege_losses for u in ep["roster"]
        )
        h, p = ep["hours"], event["province"]
        area = adjacent[p] | {p}
        for n in window(event["frame"], h):
            for report in reports[n]:
                _, _, time, place, tags, deaths, _, _ = report
                if not h - WINDOW <= time <= h or place not in area:
                    continue
                for pos in (0, 1):
                    if (
                        not deaths[pos]
                        or side(n, tags[pos]) != event["a"]
                        or side(n, tags[1 - pos]) != event["b"]
                    ):
                        continue
                    group = [
                        u
                        for unit, u in missing[n].items()
                        if (n, unit) not in claimed
                        and u["province"] in area
                        and u["tag"] in event["members"]
                        and u["tag"] in tags[pos]
                    ]
                    if not group:
                        continue
                    # Require the same report to cover the whole group's
                    # manpower and model-by-model stock, not each in isolation.
                    people = sum(u["people"] for u in group)
                    stock = Counter()
                    for u in group:
                        stock.update(gear(n - 1, u["id"]))
                    if (
                        0.9 * people <= deaths[pos] <= 1.1 * people
                        and stock
                        and (stock & equipment(report, pos)).total()
                        >= 0.85 * stock.total()
                    ):
                        for u in group:
                            claimed.add((n, u["id"]))
                            ep["nearby"].append(dict(u, hours=time))
        ep["nearby"].sort(key=lambda u: (u["hours"], u["tag"], u["id"]))
        if ep["lost"] + len(ep["nearby"]) >= 5:
            event["importance"] = 3
    return result
