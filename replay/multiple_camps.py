"""Infer coalitions per replay branch without assuming a binary conflict."""

from collections import Counter, defaultdict
from dataclasses import replace
from itertools import combinations, pairwise


class _Coalitions:
    """Merge sets of periods only when no member opposes the other set."""

    def __init__(self, size):
        self.group = list(range(size))
        self.members = [{i} for i in range(size)]
        self.excluded = [set() for _ in range(size)]

    def separate(self, a, b):
        self.excluded[a].add(b)
        self.excluded[b].add(a)

    def join(self, a, b):
        x, y = self.group[a], self.group[b]
        if x == y or not self.members[x].isdisjoint(self.excluded[y]):
            return
        # Keep original period indices in the exclusions. Checking whole
        # components also forbids a later bridge through a third country.
        if len(self.members[x]) < len(self.members[y]):
            x, y = y, x
        for i in self.members[y]:
            self.group[i] = x
        self.members[x].update(self.members[y])
        self.excluded[x].update(self.excluded[y])
        self.members[y].clear()
        self.excluded[y].clear()


def _partition(history):
    periods, allies, wars, continuity = history
    camps = _Coalitions(len(periods))
    for a, b in wars:
        camps.separate(a, b)
    # Two established fighting factions can share an enemy and still wage
    # independent wars. A later transfer creates a new period on that date.
    # After peace, renewed fighting always starts a fresh period in _history.
    factions = [i for i, p in enumerate(periods) if p.fought and p.side != p.tag]
    fighting = []
    for i in sorted(factions, key=lambda i: periods[i].first_war):
        p = periods[i]
        fighting = [j for j in fighting if periods[j].last_war >= p.first_war]
        for j in fighting:
            if periods[j].side != p.side:
                camps.separate(i, j)
        fighting.append(i)

    # A recycled civil-war tag and a peaceful slot with the same spelling
    # need separate histories. A neutral's transfer must not merge two wars.
    lifetime = list(range(len(periods)))
    for _, a, b in continuity:
        lifetime[b] = lifetime[a]
    fighters = {i for pair in wars for i in pair}
    active = {lifetime[i] for i in fighters}
    links = [link for link in continuity if lifetime[link[1]] in active]

    # Explicit alliances take priority over guesses from shared opponents.
    for a, b in sorted(allies):
        camps.join(a, b)
    for _, a, b in links:
        if periods[a].side == periods[b].side != periods[b].tag:
            camps.join(a, b)

    # Count each common opponent period once, even across repeated saves.
    support = Counter()
    for p in periods:
        support.update(
            {
                pair
                for peers in p.opponent_sets
                for pair in combinations(sorted(peers), 2)
            }
        )
    for a, b in sorted(support, key=lambda pair: (-support[pair], pair)):
        camps.join(a, b)
    # Carry the first known affiliation back to the start of the country's
    # life. A change in dependency or faction is a weaker link than a new war.
    for _, a, b in sorted(links, key=lambda link: (-link[0], link[1], link[2])):
        camps.join(a, b)

    engaged = {camps.group[i] for i in fighters}
    groups = defaultdict(list)
    for i, p in enumerate(periods):
        if lifetime[i] in active and camps.group[i] in engaged:
            groups[camps.group[i]].append(p)
    return groups.values()


def _production(db, groups):
    """Attribute the integral of military output to the interval's opening camp."""
    values = [Counter() for _ in groups]
    if db is None or not groups:
        return values
    columns = {row[1] for row in db.execute("PRAGMA table_info(metrics)")}
    has_rates = db.execute(
        "SELECT 1 FROM sqlite_master WHERE name='output_rates'"
    ).fetchone()
    ends = {end for (end,) in db.execute("SELECT max(frame) FROM frames GROUP BY run")}
    for totals, periods in zip(values, groups):
        for p in periods:
            # Timeline::Acc stores output up to the current save. Read only
            # period boundaries, and never take a delta across a rollback.
            stop = p.end if p.end in ends else p.end + 1
            if "est_mil_ic" in columns:
                counters = dict(
                    db.execute(
                        """SELECT frame,est_mil_ic FROM metrics WHERE scope='country'
                        AND code=? AND frame IN (?,?,?) AND est_mil_ic IS NOT NULL""",
                        (p.tag, p.start, p.end, stop),
                    )
                )
                if counters:
                    last = counters.get(stop, counters.get(p.end, 0))
                    totals[p.tag] += max(0, last - counters.get(p.start, 0))
                    continue
            if has_rates:
                # Without the accumulator, integrate the saved lines as in
                # movie_stats. Ignore the final save and zero-length intervals.
                totals[p.tag] += db.execute(
                    """SELECT total(o.speed * (b.hours - a.hours) / 24.0)
                    FROM output_rates o JOIN frames a ON a.frame=o.frame
                    JOIN frames b ON b.run=a.run AND b.frame=a.frame+1
                    WHERE o.tag=? AND o.frame BETWEEN ? AND ? AND o.kind='M'
                    AND o.speed>0 AND b.hours>a.hours""",
                    (p.tag, p.start, p.end),
                ).fetchone()[0]
    return values


def _aliases(rows):
    """A faction code can stand for a camp only when all its members agree."""
    changes = defaultdict(Counter)
    for start, end, code in rows:
        changes[start][code] += 1
        changes[end + 1][code] -= 1
    active = Counter()
    for (start, delta), (stop, _) in pairwise(sorted(changes.items())):
        active += delta
        if len(active) == 1:
            yield start, stop - 1, next(iter(active)), None


def _join(groups, tag, frame, ally):
    """Delay one country's first affiliation, leaving subsequent switches intact."""

    def active(member):
        for group in groups:
            for p in group:
                if p.tag == member and p.start <= frame <= p.end:
                    return group, p
        raise ValueError(f"У {member} нет лагеря на сейве {frame}")

    source, entry = active(tag)
    target, _ = active(ally)
    # Only touch the same continuous identity in this branch. Another country
    # may reuse its tag, and the historical periods are shared with pair mode.
    lifetime = sorted(
        (p for g in groups for p in g if p.tag == tag and p.original == entry.original),
        key=lambda p: p.start,
    )
    i = lifetime.index(entry)
    first = i
    while first and lifetime[first - 1].end + 1 == lifetime[first].start:
        first -= 1
    end = i + 1
    while (
        end < len(lifetime)
        and lifetime[end - 1].end + 1 == lifetime[end].start
        and lifetime[end] in source
    ):
        end += 1
    removed = lifetime[first:end]
    for group in groups:
        group[:] = [p for p in group if p not in removed]
    target.append(replace(entry, start=frame))
    target.extend(lifetime[i + 1 : end])


def multiple_camps(histories, actors, db, entries=()):
    groups = []
    remaining = set(entries)
    for history in histories:
        branch = list(_partition(history))
        for rule in entries:
            tag, frame, ally = rule
            if any(p.start <= frame <= p.end for p in history[0]):
                _join(branch, tag, frame, ally)
                remaining.remove(rule)
        groups.extend(g for g in branch if g)
    if remaining:
        raise ValueError("Сейв вступления в лагерь не найден")
    production = _production(db, groups)
    # Without economic data, prefer the most widely engaged combatant, then
    # its tag. The same ordering makes a deterministic tie-break for equal IC.
    order = {tag: i for i, tag in enumerate(actors)}
    leaders = [
        min((p.tag for p in group), key=lambda tag: (-values[tag], order[tag]))
        for group, values in zip(groups, production)
    ]
    ranking = sorted(
        range(len(groups)),
        key=lambda i: (-production[i].total(), order[leaders[i]]),
    )
    result = []
    spans, factions = defaultdict(list), defaultdict(list)
    for number, i in enumerate(ranking, 1):
        code = f"F:M{number}"
        result.append({"code": code, "leader": leaders[i]})
        for p in groups[i]:
            spans[p.tag].append((p.start, p.end, code, p.original))
            if p.side != p.tag:
                factions[p.side].append((p.start, p.end, code))
    for rows in spans.values():
        rows.sort()
    for side, rows in factions.items():
        spans[side] = list(_aliases(rows))
    return result, spans
