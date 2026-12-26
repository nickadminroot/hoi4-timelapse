"""Price the two sides of the air exchange without changing the efficiency index."""

from collections import Counter, defaultdict

from .movie_air import _combat, regional_losses
from .prices import air_class


def _exchange(own, kills, pairs=None):
    """Resolve one class, region and save interval. Never invent a pairing."""
    if own.total() != kills.total():
        return None
    losses, claims = own.copy(), kills.copy()
    result = Counter(pairs)
    for (tag, victim), n in result.items():
        if tag == victim or n <= 0 or n > losses[victim] or n > claims[tag]:
            return None
        claims[tag] -= n
        losses[victim] -= n
    total = losses.total()
    if not total:
        return result
    # Each plane touches two countries. If one country's remaining victories
    # plus losses exhaust the ledger, every exchange involves it. This also
    # covers volunteers who are not formal participants in a war.
    leader, amount = (losses + claims).most_common(1)[0]
    if amount != total:
        return None
    for tag, n in claims.items():
        if tag != leader and n:
            result[tag, leader] += n
    for victim, n in losses.items():
        if victim != leader and n:
            result[leader, victim] += n
    return result


def _directed(db, root, tables, targets, dates, own, enemy):
    """Disambiguate joint battles with the winner's records of victim wings."""
    if "air_victories" in tables:
        source = db.execute(
            """SELECT frame,tag,region,hours,unit,victim,amount FROM air_victories
            WHERE frame BETWEEN ? AND ?""",
            (min(targets), max(targets)),
        )
    else:
        source = _combat(db, root, targets, victories=True)
    seen = Counter()
    for i, tag, zone, hour, unit, victim, n in source:
        if (tag, zone) in targets.get(i, ()) and n > 0 and tag != victim:
            seen[i, tag, zone, hour, unit, victim] += n
    # Inspect both ends. Sorties at the previous save's exact hour may
    # already have been recorded there. Only their increase belongs here.
    pairs = defaultdict(Counter)
    for (i, tag, zone, hour, unit, victim), n in seen.items():
        if (
            i - 1 not in targets
            or (tag, zone) not in targets[i - 1]
            or not dates[i - 1] <= hour <= dates[i]
        ):
            continue
        if hour == dates[i - 1]:
            n -= seen[i - 1, tag, zone, hour, unit, victim]
        if n <= 0:
            continue
        roles = {
            air_class(role)
            for (role,) in db.execute(
                """SELECT role FROM units WHERE frame IN (?,?) AND kind='W' AND unit=? AND tag=?""",
                (i - 1, i, unit, victim),
            )
            if role
        }
        if len(roles) != 1:
            continue
        key = i, zone, roles.pop()
        if victim in own.get(key, ()) and tag in enemy.get(key, ()):
            pairs[key][tag, victim] += n
    return pairs


def add_costs(db, root, dates, air):
    data = regional_losses(db, root, min(dates), max(dates))
    if data is None:
        return
    losses, quotes, tables = data
    own, enemy = defaultdict(Counter), defaultdict(Counter)
    for i, records in losses.items():
        for tag, zone, model, n, combat, *_ in records:
            if combat:
                own[i, zone, air_class(model)][tag] += combat
            # Own losses cover all causes, including accidents and AA.
            row = air.get((i, tag))
            if row is None:
                continue
            price = quotes.get((i, tag, zone, air_class(model)))
            if price:
                row["icLost"] += price * n
            else:
                row["icLostGap"] = 1
    for i, tag, zone, model, n in db.execute(
        """SELECT frame,tag,region,aircraft,air_combat FROM air_losses
        WHERE frame>? AND frame<=? AND side='enemy' AND air_combat>0""",
        (min(dates), max(dates)),
    ):
        enemy[i, zone, air_class(model)][tag] += n
    # Only a small fraction of regions require per-wing evidence. Old
    # imports can read those records directly from the original saves.
    directed, targets = {}, defaultdict(set)
    for key, kills in enemy.items():
        directed[key] = _exchange(own[key], kills)
        if directed[key] is None and own[key].total() == kills.total():
            i, zone, _ = key
            for tag in kills:
                targets[i].add((tag, zone))
                targets[i - 1].add((tag, zone))
    if targets and "units" in tables:
        for key, pairs in _directed(
            db, root, tables, targets, dates, own, enemy
        ).items():
            if directed.get(key) is None:
                directed[key] = _exchange(own[key], enemy[key], pairs)
    for key, kills in enemy.items():
        i, zone, group = key
        pairs = directed[key]
        if pairs is None:
            for tag in kills:
                if (i, tag) in air:
                    air[i, tag]["icGap"] = 1
            continue
        for (tag, victim), n in pairs.items():
            row = air.get((i, tag))
            if row is None:
                continue
            if price := quotes.get((i, victim, zone, group)):
                row["ic"] += price * n
            else:
                row["icGap"] = 1
    for row in air.values():
        for field, value in (("kills", "ic"), ("lost", "icLost")):
            if row.get(field) == 0:
                row[value] = 0
