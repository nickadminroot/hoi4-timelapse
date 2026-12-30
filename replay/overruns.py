"""Direct overruns and reconstructed division losses from the land journal."""

from collections import defaultdict
from functools import cache

from .battle_losses import DAY, MARGIN, matcher
from .clashes import _branches
from .front_activity import battle_reports

WINDOW = 3 * DAY


def _key(u):
    return u["until"], u["id"]


def _resolve(candidates, reserved):
    """A report can explain one group, and a unit can belong to one report.

    With nearly interchangeable formations keep only IDs shared by all good
    solutions. Competing reports must agree on a clear winner for each ID.
    """
    options = {}
    for index, choices in candidates.items():
        if choices:
            top = max(c.score for c in choices)
            options[index] = [c for c in choices if c.score >= top - MARGIN]
    # In a sparse save one unit can be a certain loss in the first fight
    # and an optional substitute in the next. Propagate that constraint
    # before deciding which members of the second group are identifiable.
    while True:
        claims = defaultdict(list)
        for index, choices in options.items():
            shared = set.intersection(*(set(map(_key, c.units)) for c in choices))
            score = max(c.score for c in choices)
            for key in shared:
                claims[key].append((score, index))
        owners = {}
        for key, scores in claims.items():
            scores.sort(reverse=True)
            if len(scores) == 1 or scores[0][0] - scores[1][0] > MARGIN:
                owners[key] = scores[0][1]
        changed = False
        for index, choices in list(options.items()):
            valid = [
                c
                for c in choices
                if all(owners.get(_key(u), index) == index for u in c.units)
            ]
            # If the interchangeable slots cannot be resolved, retain
            # only the uncontested intersection, never a forced substitute.
            if valid and len(valid) < len(choices):
                changed = True
                options[index] = valid
        if not changed:
            break
    result = {}
    for index, choices in options.items():
        for c in choices:
            reserved.update(map(_key, c.units))
        best = max(choices, key=lambda c: c.score)
        units = [u for u in best.units if owners.get(_key(u)) == index]
        if units:
            result[index] = units, best
    return result


def _event(key, kind, members, count, people, roster):
    n, h, p, a, b = key
    sample = {
        "frame": n,
        "province": p,
        "count": 0,
        "people": people,
        "ring": False,
        "lost": count,
    }
    episode = {
        "type": kind,
        "hours": h,
        "end": n,
        "reason": kind,
        "samples": [sample],
        "lost": count,
        "roster": roster,
        "nearby": [],
        "inPocket": 0,
        "out": 0,
        "unknown": 0,
    }
    return {
        "kind": kind,
        "frame": n,
        "province": p,
        "front": None,
        "a": a,
        "b": b,
        "value": count,
        "members": sorted(members),
        "importance": 3 if count >= 5 else 2,
        "episode": episode,
    }


def overruns(db, frames, events, profile):
    records = [
        (r, copies)
        for r, copies in battle_reports(db, flags=True)
        if r[3] and r[3] > 0 and any(r[5])
    ]
    if not records:
        return []
    adjacent = defaultdict(set)
    for a, b in db.execute("SELECT a,b FROM borders"):
        adjacent[a].add(b)
        adjacent[b].add(a)

    @cache
    def sides(n):
        return dict(db.execute("SELECT tag,side FROM countries WHERE frame=?", (n,)))

    def key(report, pos):
        n, _, h, p, tags, *_ = report

        def side(tag):
            return sides(n - 1).get(tag) or sides(n).get(tag) or tag

        return n, h, p, side(tags[pos][0]), side(tags[1 - pos][0])

    # A reload may mark a whole block of old battles, including two-sided
    # fighting. In such a batch do not trust a singleton flag even if the
    # attacker's losses happen to be zero. Still test its inventory below.
    suspect = {r[1] for r, copies in records if copies and r[5][1]}
    direct = defaultdict(list)
    ordinary = []
    reports = [r for r, _ in records]
    for j, (r, copies) in enumerate(records):
        defender, attacker = r[5]
        if (
            copies
            and defender
            and attacker == 0
            and (copies >= 2 or r[1] not in suspect)
        ):
            direct[key(r, 0)].append(j)
        else:
            ordinary.extend((j, pos) for pos in (0, 1) if r[5][pos])

    match = matcher(db, frames, profile, reports, adjacent)
    reserved = set()
    matches = _resolve(
        {
            j: match(reports[j], 0, True, reserved)
            for batch in direct.values()
            for j in batch
        },
        reserved,
    )
    siege_losses = {
        _key(u)
        for event in events
        if (event.get("episode") or {}).get("type") == "pocket"
        for u in event["episode"]["roster"]
        if u["status"] == "lost"
    }
    result = []
    first = {n: branch[0] for branch, _ in _branches(db) for n in branch}
    by_side = defaultdict(list)
    for k, batch in sorted(direct.items()):
        n, h, p, a, b = k
        roster = [u for j in batch if j in matches for u in matches[j][0]]
        members = {tag for j in batch for tag in reports[j][4][0]} | {
            u["tag"] for u in roster
        }
        e = _event(
            k,
            "overrun",
            members,
            len(batch),
            sum(reports[j][5][0] for j in batch),
            roster,
        )
        e["episode"]["inPocket"] = sum(_key(u) in siege_losses for u in roster)
        result.append(e)
        by_side[first[n], a, b].append(e)

    # Search both sides of every remaining battle, even on branches with
    # no reported overrun. Never spend a direct write-off a second time.
    found = _resolve(
        {(j, pos): match(reports[j], pos, False, reserved) for j, pos in ordinary},
        reserved,
    )
    for (j, pos), (units, fit) in sorted(found.items()):
        r = reports[j]
        n, h, p, a, b = k = key(r, pos)
        # A partial fit to an old inventory can single out the wrong
        # survivor even when the aggregate count is almost perfect.
        if len(units) != len(fit.units) and any(
            frames[u["until"] - 1]["hours"] - frames[u["first"] - 1]["hours"] > 14 * DAY
            for u in units
        ):
            continue
        units = [u for u in units if _key(u) not in siege_losses]
        if not units:
            continue
        # Keep the existing area summary, with separate evidence per fight.
        # Associate with the closest subsequent overrun by *combat hour*.
        near = [
            e
            for e in by_side[first[n], a, b]
            if 0 <= e["episode"]["hours"] - h <= WINDOW
            and (p == e["province"] or p in adjacent[e["province"]])
        ]
        if near:
            e = min(near, key=lambda e: (e["episode"]["hours"], e["province"] != p))
            e["episode"]["nearby"].extend(dict(u, hours=h) for u in units)
            if e["value"] + len(e["episode"]["nearby"]) >= 5:
                e["importance"] = 3
        else:
            e = _event(
                k, "loss", {u["tag"] for u in units}, len(units), r[5][pos], units
            )
            result.append(e)
        e["episode"].setdefault("battles", []).append(
            {
                "hours": h,
                "province": p,
                "people": r[5][pos],
                "opposing": r[5][1 - pos],
                "tags": r[4][pos],
                "enemy": r[4][1 - pos],
                "attacker": bool(pos),
                "stockMatch": round(100 * fit.overlap, 1),
                "before": fit.people,
                "group": len(fit.units),
                "frame": r[1],
                "ids": [u["id"] for u in units],
            }
        )
    for event in result:
        ep = event["episode"]
        ep["nearby"].sort(key=lambda u: (u["hours"], u["tag"], u["id"]))
        if "battles" in ep:
            ep["battles"].sort(key=lambda b: (b["hours"], b["province"]))
    return result
