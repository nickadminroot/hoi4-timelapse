"""Select a short presentation without trimming the player's history."""

from itertools import combinations, pairwise
from math import log1p

from .design_history import KINDS, _shared, _stage, _title, history, lineage
from .design_observations import Evidence, configurations
from .design_players import attendance


def _paths(group, links):
    # Merge cosmetic revisions only in the presentation. A sibling must not
    # inherit evidence for another layout, or mutate a full-history row.
    paths, leaves = {}, {}
    for row in sorted(group.values(), key=lambda v: (v.first, v.design.revision)):
        d = row.design
        previous = links.get(d.revision)
        path = paths[previous.design.revision] if previous else []
        if path:
            parent = path[-1]
            if d.layout == parent.design.layout and d.creator == parent.design.creator:
                parent.absorb(row)
                paths[d.revision] = path
                continue
            leaves.pop(parent.design.revision, None)
        merged = Evidence(d)
        merged.absorb(row)
        paths[d.revision] = leaves[d.revision] = [*path, merged]
    for key in sorted(leaves):
        yield leaves[key]


def _weight(row):
    if row.design.kind == "division":
        return len(row.fighters)
    # Select within a category, never add units to industrial cost. Favour
    # documented large production runs and confirmed front-line use.
    return log1p(row.ic) + log1p(row.combat or 0) + log1p(len(row.hulls))


def _changes(rows):
    # Once drafts have been removed, a design may once again be identical
    # to its predecessor. Merge their evidence on this path only, as another
    # child of the same parent must not receive its sibling's production.
    changes = []
    for row in rows:
        if changes and changes[-1].design.layout == row.design.layout:
            previous = changes.pop()
            merged = Evidence(previous.design)
            merged.absorb(previous)
            merged.absorb(row)
            changes.append(merged)
        else:
            changes.append(row)
    return changes


def _stages(path, hours):
    rows = [row for row in path if row.substantial(hours)]
    if not rows:
        return []
    if rows[0].design.kind != "division":
        # A minimal change between long production runs must have independent
        # evidence of use or a material share of the leading variant's output.
        floor = max(row.ic for row in rows) * 0.05
        rows = _changes(
            row for row in rows if row.hulls or row.combat or row.ic >= floor
        )
        if len(rows) > 3:
            return [rows[0], max(rows[1:-1], key=_weight), rows[-1]]
        return rows

    # Even when skipping intermediate states, consecutive cards must still
    # share actual combatants. Avoid revisiting the same layout after a revert.
    def rank(seq):
        shared = sum(_shared(a, b) for a, b in pairwise(seq))
        return (seq[-1] is rows[-1], shared, sum(map(_weight, seq)), -seq[0].first)

    for n in (3, 2):
        options = (
            seq
            for seq in combinations(rows, n)
            if len({row.design.layout for row in seq}) == n
            and all(_shared(a, b) for a, b in pairwise(seq))
        )
        best = max(options, key=rank, default=None)
        if best:
            return list(best)
    return [max(rows, key=_weight)]


DEFAULT_SECONDS = 108


def duration(series):
    return 6 + 3 * len(series["stages"])


def _scale(s):
    # Normalise each channel independently within its kind. Never sum IC,
    # hulls and aircraft. A large imported fleet can matter without local IC.
    return (
        max(d["combat"] or 0 for d in s["stages"]),
        sum(d["ic"] or 0 for d in s["stages"]),
        sum(d["hulls"] or 0 for d in s["stages"]),
    )


def _select(series, seconds):
    pools = {}
    for kind in KINDS:
        rows = [s for s in series if s["eligible"] and s["kind"] == kind]
        if not rows:
            continue
        peaks = list(map(max, zip(*map(_scale, rows))))
        for s in rows:
            s["prominence"] = max(n / (p or 1) for n, p in zip(_scale(s), peaks))
        pools[kind] = [s for s in rows if s["prominence"] >= 0.05]

    selected = []
    while True:
        # Take turns between categories. Prefer substantial evolutions while
        # retaining a large single design over an insignificant long chain.
        options = []
        for kind, rows in pools.items():
            shown = [s for s in selected if s["kind"] == kind]
            for row in rows:
                if duration(row) > seconds or any(
                    s["tag"] == row["tag"] for s in shown
                ):
                    continue
                score = row["prominence"]
                if len(row["stages"]) > 1:
                    score *= 2
                if row["side"] and not any(s["side"] == row["side"] for s in shown):
                    score *= 1.5
                if any(s["tag"] == row["tag"] for s in selected):
                    score *= 0.8
                options.append(((-len(shown), score), row))
        if not options:
            break
        best = max(options, key=lambda entry: entry[0])[1]
        selected.append(best)
        seconds -= duration(best)
    return [s["id"] for s in sorted(selected, key=lambda s: KINDS.index(s["kind"]))]


def shortlist(
    groups, links, dates, hours, name, periods, seconds=DEFAULT_SECONDS, *, images=False
):
    candidates = {}
    for key, group in groups.items():
        tag, (side, since), kind = key
        for path in _paths(group, links[key]):
            selected = _stages(path, hours)
            if not selected:
                continue
            # Keep the scripted ID and the full video sequence when a path
            # returns to a previous configuration after a different one.
            shown = (
                configurations(selected) if images and kind != "division" else selected
            )
            stages = [
                _stage(row, shown[j - 1] if j else None, dates, name)
                | {"revisions": row.revisions}
                for j, row in enumerate(shown)
            ]
            ident = f"{kind}:{tag}:{since}:" + "-".join(
                str(row.design.revision) for row in selected
            )
            eligible = periods is None or all(
                any(a <= i <= b for a, b in periods.get(tag, ()) for i in row.frames)
                for row in selected
            )
            candidates[ident] = {
                "id": ident,
                "kind": kind,
                "tag": tag,
                "side": side,
                "title": _title(selected[-1], name),
                "stages": stages,
                "eligible": eligible,
            }
    series = [candidates[k] for k in sorted(candidates)]
    picks = _select(series, seconds)
    series.sort(key=lambda s: (s["eligible"], s.get("prominence", 0)), reverse=True)
    return {"series": series, "picks": picks}


def budget(film):
    return next(
        (
            p["seconds"]
            for p in film.get("finale", ())
            if p.get("compare") == "designs" and "series" not in p and "seconds" in p
        ),
        DEFAULT_SECONDS,
    )


def prepare(db, data, first, last, root, film, *, images=False):
    if not any(part.get("compare") == "designs" for part in film.get("finale", ())):
        return
    dates, hours, groups, gear, name = history(db, first, last, root, film)
    periods = film.get("playerPeriods")
    if periods is None:
        if "playerCountries" in film:
            periods = {tag: [[first, last]] for tag in film["playerCountries"]}
        else:
            periods = attendance(db, root, first, last, film)["periods"] or None
    links = {k: lineage(db, g, gear, hours) for k, g in groups.items()}
    data["designs"] = shortlist(
        groups, links, dates, hours, name, periods, budget(film), images=images
    )
