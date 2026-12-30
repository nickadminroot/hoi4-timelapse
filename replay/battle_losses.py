"""Match combat write-offs to the last observed inventories on one branch."""

from collections import Counter, defaultdict
from functools import cache
from itertools import combinations
from typing import NamedTuple

from .clashes import _branches
from .division_armor import tank_revisions
from .episodes import changed_id

DAY = 24
# Beyond this many local disappearances do not search arbitrary subsets.
# Still test singles and the entire force, including large stack wipes.
MAX_POOL = 12
MARGIN = 0.015


class Match(NamedTuple):
    score: float
    units: tuple
    overlap: float
    people: int


def _disappeared(db, dates, armor):
    """Match only permanent disappearances, including across sparse saves."""
    missing = defaultdict(list)
    for branch, _ in _branches(db):
        wanted = dates.intersection(branch[1:])
        if not wanted:
            continue
        # Read only the templates and stock of divisions we may need.
        last = db.execute(
            """SELECT unit,max(frame) FROM units WHERE kind='D' AND frame BETWEEN ? AND ?
               GROUP BY unit""",
            (min(wanted) - 1, branch[-1]),
        )
        for unit, n in last:
            if n + 1 not in wanted:
                continue
            row = db.execute(
                """SELECT tag,combat_tag,province,people,template_revision FROM divisions
                   WHERE frame=? AND unit=? AND people>0 AND province>0""",
                (n, unit),
            ).fetchone()
            if row:
                tag, host, p, people, rev = row
                missing[n + 1].append(
                    {
                        "id": unit,
                        "tag": tag,
                        "host": host,
                        "province": p,
                        "people": people,
                        "first": n,
                        "until": n + 1,
                        "status": "lost",
                        "tank": rev in armor if rev else None,
                    }
                )
    return missing


def _groups(pool, deaths):
    # Prune by headcount before loading or adding any equipment. Large
    # stacks must not trigger an exponential search or a partial search
    # whose first solution depends on the order of unit IDs.
    count = len(pool)
    if not count:
        return
    if count > MAX_POOL:
        sizes = (1, count)
    else:
        smallest = min(u["people"] for u in pool)
        sizes = range(1, min(count, int(deaths / (0.9 * smallest))) + 1)
    for size in sizes:
        for group in combinations(pool, size):
            people = sum(u["people"] for u in group)
            if 0.9 * people <= deaths <= 1.1 * people:
                yield group, people


def matcher(db, frames, profile, reports, adjacent):
    first = {n: branch[0] for branch, _ in _branches(db) for n in branch}

    def endpoints(n, h):
        yield n
        # Journal and removal can fall on opposite sides of a save tick.
        if frames[n - 1]["hours"] == h and first.get(n + 1) == first[n]:
            yield n + 1

    dates = {end for n, _, h, *_ in reports for end in endpoints(n, h)}
    missing = _disappeared(db, dates, tank_revisions(db, profile or {}))

    @cache
    def inventory(n, unit):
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

    @cache
    def surrendered(n):
        return {
            tag
            for (tag,) in db.execute(
                "SELECT tag FROM nations WHERE frame=? AND capitulated", (n,)
            )
        }

    @cache
    def replaced(n, unit):
        return changed_id(db, n, unit)

    def match(report, pos, direct, reserved):
        n, i, h, p, tags, deaths, _, equipment = report
        men = deaths[pos]
        if not men:
            return []
        lost = Counter()
        for party, recovered, model, amount in equipment:
            if party == pos and not recovered and amount > 0:
                revision = models(i).get(model)
                if revision is not None:
                    lost[revision] += amount
        if not lost and not direct:
            return []
        choices = []
        for end in endpoints(n, h):
            pool = []
            age = h - frames[end - 2]["hours"]
            gap = frames[end - 1]["hours"] - frames[end - 2]["hours"]
            for u in missing[end]:
                if (end, u["id"]) in reserved or 0.9 * u["people"] > men:
                    continue
                if u["tag"] not in tags[pos] and u["host"] not in tags[pos]:
                    continue
                here = u["province"]
                if (
                    here != p
                    and here not in adjacent[p]
                    and not (adjacent[here] & adjacent[p])
                ):
                    continue
                if not direct and u["tag"] in surrendered(end):
                    continue
                if not replaced(end, u["id"]):
                    pool.append(u)
            groups = (
                (((u,), u["people"]) for u in pool) if direct else _groups(pool, men)
            )
            for group, people in groups:
                diff = abs(people - men) / people
                if diff > (0.05 if gap > 3 * DAY else 0.1):
                    continue
                stock = Counter()
                for u in group:
                    stock.update(inventory(end - 1, u["id"]))
                # Symmetric coverage: one small unit is not evidence for a
                # much larger write-off, even if every rifle matches.
                overlap = (stock & lost).total() / max(stock.total(), lost.total(), 1)
                distant = any(
                    u["province"] != p and u["province"] not in adjacent[p]
                    for u in group
                )
                if end > n or distant:
                    if diff or overlap < 0.99:
                        continue
                elif direct and age <= DAY and not diff and (not stock or not lost):
                    pass
                else:
                    # Age is measured to the battle, not to the next save.
                    # A late report can describe an almost fresh inventory.
                    minimum = 0.8 if direct else 0.85
                    if age > 14 * DAY:
                        minimum = 0.97
                    elif age > DAY:
                        minimum = 0.90
                    if overlap < minimum:
                        continue
                # Separately discount a long unobserved period *after* the
                # battle: a similar unit may have survived and died later.
                # Keep the journal entry even when we cannot trust an ID.
                score = overlap - diff
                if gap > 3 * DAY:
                    floor = 0.95 if age > 7 * DAY else 0.88
                    if gap > 14 * DAY and len(group) == 1:
                        floor = max(floor, 0.95)
                    if score < floor:
                        continue
                choices.append(Match(score, group, overlap, people))
        return choices

    return match
