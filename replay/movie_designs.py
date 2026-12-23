"""Find successive fielded templates and designs for the movie's closing chapter."""

import gzip
import json
from collections import Counter
from functools import cache
from itertools import combinations, groupby, pairwise
from math import log1p
from pathlib import Path

from .camps import camps
from .design_observations import Evidence, observations
from .honours import roster
from .movie_stats import family

KINDS = ("division", "tank", "air", "ship")


def _periods(plan, start):
    # Keep a second stint with the same camp separate. Unaligned production
    # belongs to its own period too, including time before entering the camps.
    @cache
    def period(tag, frame):
        since = start
        for a, b, side in plan["spans"].get(tag, ()):
            if a <= frame <= b:
                return side, max(a, start)
            if a > frame:
                break
            since = max(since, b + 1)
        return None, since

    return period


def _shared(before, after):
    return sum(
        unit in before.fighters and before.fighters[unit] < date
        for unit, date in after.fighters.items()
    )


def _previous_template(rows, current):
    # A template can be copied and the old formations transferred en masse.
    # Require actual movement by fighters even for edits to the very same ID.
    candidates = []
    for previous in rows:
        same = previous.design.model == current.design.model
        moved = _shared(previous, current)
        if not moved:
            continue
        if not same and (moved < 2 or moved * 2 < len(current.fighters)):
            continue
        candidates.append(
            (same, previous.first, moved, previous.design.revision, previous)
        )
    return max(candidates)[-1] if candidates else None


def _paths(db, group, gear, hours):
    # Resolve the lineage against *this* save. A model ID from another run or
    # a common base chassis does not make two sibling designs successive.
    paths = {}
    leaves = set()
    by_model = {}
    for row in sorted(group.values(), key=lambda v: (v.first, v.design.revision)):
        d = row.design
        if d.kind == "division":
            previous = _previous_template(
                (v for v in by_model.values() if hours[v.first] < hours[row.first]), row
            )
        else:
            previous = by_model.get(d.model)
            parent = d.parent
            visited = {d.model}
            while previous is None and parent and parent not in visited:
                visited.add(parent)
                previous = by_model.get(parent)
                if previous is not None:
                    break
                # Follow a draft for its ancestry only. Never display it.
                source = db.execute(
                    "SELECT revision FROM models WHERE frame=? AND model=?",
                    (row.first, parent),
                ).fetchone()
                base = gear.get(source[0]) if source else None
                if not base or base.creator != d.creator or base.kind != d.kind:
                    break
                parent = base.parent
            if previous and (
                previous.design.creator != d.creator
                or hours[previous.first] >= hours[row.first]
            ):
                previous = None
        path = []
        if previous:
            key = previous.design.revision
            if (
                d.layout == previous.design.layout
                and d.creator == previous.design.creator
            ):
                previous.absorb(row)
                by_model[d.model] = previous
                continue
            leaves.discard(key)
            path = paths[key]
        paths[d.revision] = [*path, row]
        leaves.add(d.revision)
        by_model[d.model] = row
    for key in sorted(leaves):
        yield paths[key]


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


_NAMES = {
    "division": ("Дивизия", "Division"),
    "tank": ("Танк", "Tank"),
    "air": ("Самолёт", "Aircraft"),
    "ship": ("Корабль", "Ship"),
    "line": ("Батальон", "Battalion"),
    "support": ("Рота поддержки", "Support company"),
    "slot": ("Слот", "Slot"),
    "module": ("Модуль", "Module"),
    "heavy": ("Тяжёлый танк", "Heavy tank"),
    "medium": ("Средний танк", "Medium tank"),
    "light": ("Лёгкий танк", "Light tank"),
    "flame": ("Огнемётный танк", "Flame tank"),
    "modern": ("Современный танк", "Modern tank"),
    "destroyer_tank": ("ПТ-САУ", "Tank destroyer"),
    "artillery": ("САУ", "Self-propelled artillery"),
    "aa": ("ЗСУ", "Self-propelled anti-air"),
    "super_heavy": ("Сверхтяжёлый танк", "Super-heavy tank"),
    "amphibious": ("Плавающий танк", "Amphibious tank"),
    "fighter": ("Истребитель", "Fighter"),
    "heavy_fighter": ("Тяжёлый истребитель", "Heavy fighter"),
    "cas": ("Штурмовик", "Close air support"),
    "nav_bomber": ("Морской бомбардировщик", "Naval bomber"),
    "tac_bomber": ("Тактический бомбардировщик", "Tactical bomber"),
    "strat_bomber": ("Стратегический бомбардировщик", "Strategic bomber"),
    "transport_plane": ("Транспортный самолёт", "Transport plane"),
    "small": ("Малый самолёт", "Small aircraft"),
    "medium_air": ("Средний самолёт", "Medium aircraft"),
    "large": ("Большой самолёт", "Large aircraft"),
    "submarine": ("Подводная лодка", "Submarine"),
    "destroyer": ("Эсминец", "Destroyer"),
    "carrier": ("Авианосец", "Carrier"),
    "cruiser": ("Крейсер", "Cruiser"),
    "heavy_ship": ("Тяжёлый корабль", "Heavy ship"),
}


def _translations(db, root, language):
    # Offline English exports may start before the player has materialised
    # labels-en.gz. Resolve against the same layered files only on a match.
    from .library import profile_paths
    from .localize import _equipment, _Names
    from .rules import rules

    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        game, mods = profile_paths(meta)
        if (
            meta.get("fingerprint")
            and rules(game, mods)["fingerprint"] == meta["fingerprint"]
        ):
            return _equipment(db, _Names([game, *mods], language))
    except (OSError, ValueError):
        pass  # A moved archive can still use its imported dictionary.
    return {}


def _labels(db, root, language):
    path = root / ("labels-en.gz" if language == "en" else "labels.gz")
    translated = {} if path.is_file() else _translations(db, root, language)
    if not path.is_file():
        path = root / "labels.gz"
    labels = {}
    if path.is_file():
        with gzip.open(path) as f:
            labels = json.load(f).get("equipment", {})

    labels.update(translated)

    def name(code, fallback):
        value = labels.get(code)
        if (
            value
            and value != code
            and not any(k in value for k in ("_", "$", "§", "[", "]"))
        ):
            return value
        return _NAMES[fallback][language == "en"]

    return name


def _title(row, name):
    d = row.design
    if d.kind == "division":
        line = Counter(t for kind, t in d.parts if kind == "line")
        return name(max(line, key=line.get), "division")
    if d.kind == "tank":
        _, role = family(d.category or "tank", d.chassis)
        fallback = "destroyer_tank" if role == "destroyer" else role
        return name("tank_" + role, fallback if fallback in _NAMES else "tank")
    role = next(iter(row.roles)) if len(row.roles) == 1 else None
    if d.kind == "air":
        _, key = family(
            "aircraft", d.chassis, role.removeprefix("cv_") if role else None
        )
        fallback = "medium_air" if key == "medium" else key
        return name(role or key, fallback if fallback in _NAMES else "air")
    for token, key in (
        ("submarine", "submarine"),
        ("carrier", "carrier"),
        ("cruiser", "cruiser"),
        ("light", "destroyer"),
        ("heavy", "heavy_ship"),
    ):
        if token in d.chassis:
            return name(role or key, key)
    return name(role or d.chassis, "ship")


def _stage(row, prior, dates, name):
    d = row.design

    def units(kind):
        items = Counter(t for k, t in d.parts if k == kind)
        return [
            {"type": t, "label": name(t, kind), "count": n}
            for t, n in items.most_common()
        ]

    modules = []
    if d.kind != "division":
        for slot, t in d.parts:
            modules.append(
                {
                    "slot": slot,
                    "type": t,
                    "slotLabel": name(slot, "slot"),
                    "label": name(t, "module"),
                }
            )
    output = row.output
    measured = d.kind in ("tank", "air") and row.ic > 0 and not output.missing
    hulls = (
        len(row.hulls)
        if d.kind == "ship" and row.hulls_known and (row.ic or row.hulls)
        else None
    )
    built = output.produced if output.classified else output.produced + output.converted
    return {
        "revision": d.revision,
        "model": d.model,
        "creator": d.creator,
        "name": _title(row, name) if d.kind == "division" else name(d.chassis, d.kind),
        "first": row.first,
        "last": row.last,
        "from": dates[row.first],
        "to": dates[row.last],
        "line": units("line"),
        "support": units("support"),
        "modules": modules,
        "combat": row.combat,
        "shared": _shared(prior, row) if prior and d.kind == "division" else None,
        "ic": round(row.ic, 5) if row.ic else None,
        "factories": max(row.factories.values(), default=None),
        "hulls": hulls,
        "produced": built if measured else hulls,
        "converted": output.converted if measured and output.classified else None,
        "estimatedProduction": measured and output.estimated,
    }


def _select(series, eligible, players):
    # Rows are already ranked by strength. Among comparable stories vary
    # camps and roles, independently of the output language and save names.
    def role(s):
        if s["kind"] == "division":
            return s["stages"][-1]["line"][0]["type"]
        return s["kind"]

    picks = []
    for kind in KINDS:
        rows = [s for s in series if s["kind"] == kind]
        if players:
            rows = [s for s in rows if s["id"] in eligible] or rows[:1]
        sides, roles = set(), set()

        for _ in range(3):
            if not rows:
                break
            best = max(
                rows,
                key=lambda s: (
                    len(s["stages"]) > 1,
                    s["side"] is not None and s["side"] not in sides,
                    len(sides) >= 2 and role(s) not in roles,
                ),
            )
            picks.append(best["id"])
            sides.add(best["side"])
            roles.add(role(best))
            rows = [s for s in rows if s["tag"] != best["tag"]]
    return picks


def _camp_plan(db, root, film):
    anchor = film.get("camps")
    if anchor is None and (root / "camps.json").is_file():
        anchor = json.loads((root / "camps.json").read_bytes())
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if database:
        return camps(Path(database), anchor or "")

    # The public helper accepts a connection, including an in-memory replay.
    from .camps import _frames, _history, solve

    return solve(
        [_history(rows) for _, rows in groupby(_frames(db), key=lambda r: r[0])], anchor
    )


def prepare(db, data, first, last, root, film):
    if not any(part.get("compare") == "designs" for part in film.get("finale", ())):
        return
    dates, hours, runs = {}, {}, set()
    for i, run, date, hour in db.execute(
        "SELECT frame,run,date,hours FROM frames WHERE frame BETWEEN ? AND ?",
        (first, last),
    ):
        runs.add(run)
        dates[i], hours[i] = date, hour
    if first >= last or len(runs) != 1 or len(dates) != last - first + 1:
        raise ValueError("Expected a single continuous replay branch")
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=?", (runs.pop(),)
    ).fetchone()[0]
    plan = _camp_plan(db, root, film)
    periods = film.get("playerPeriods")
    players = set(periods) if periods is not None else roster(db, film, first, last)
    eligible = set()
    groups, gear = observations(db, first, last, hours, _periods(plan, start), root)
    name = _labels(db, root, film.get("language", "ru"))
    candidates = {}
    for (tag, (side, since), kind), group in groups.items():
        for path in _paths(db, group, gear, hours):
            selected = _stages(path, hours)
            if not selected:
                continue
            stages = [
                _stage(row, selected[j - 1] if j else None, dates, name)
                for j, row in enumerate(selected)
            ]
            key = f"{kind}:{tag}:{since}:" + "-".join(
                str(row.design.revision) for row in selected
            )
            # Keep the country's history available for an explicit edit. Prefer
            # stories where each stage has evidence during human attendance.
            if tag in players and (
                periods is None
                or all(
                    any(a <= i <= b for a, b in periods[tag] for i in row.frames)
                    for row in selected
                )
            ):
                eligible.add(key)
            score = (
                key in eligible,
                len(selected) > 1,
                sum(_weight(row) for row in selected),
            )
            series = {
                "id": key,
                "kind": kind,
                "tag": tag,
                "side": side,
                "title": _title(selected[-1], name),
                "stages": stages,
            }
            candidates[key] = score, series
    ranked = sorted(
        (candidates[k] for k in sorted(candidates)),
        key=lambda item: item[0],
        reverse=True,
    )
    series = [s for _, s in ranked]
    data["designs"] = {"series": series, "picks": _select(series, eligible, players)}
