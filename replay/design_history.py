"""Reconstruct observed designs, independently of the presentation budget."""

import gzip
import json
from collections import Counter
from functools import cache
from itertools import groupby
from pathlib import Path

from .camps import camps
from .design_observations import observations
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


def _shared(before, after, *, deployed=False):
    a, b = (
        (before.deployed, after.deployed)
        if deployed
        else (before.fighters, after.fighters)
    )
    return sum(unit in a and a[unit] < date for unit, date in b.items())


def _previous_template(rows, current, *, deployed=False):
    # A template can be copied and the old formations transferred en masse.
    # Require actual movement by fighters even for edits to the very same ID.
    candidates = []
    for previous in rows:
        same = previous.design.model == current.design.model
        moved = _shared(previous, current, deployed=deployed)
        if not moved:
            continue
        if not same and (
            moved < 2
            or moved * 2 < len(current.deployed if deployed else current.fighters)
        ):
            continue
        first = min(previous.fielded) if deployed else previous.first
        candidates.append((same, first, moved, previous.design.revision, previous))
    return max(candidates)[-1] if candidates else None


def lineage(db, group, gear, hours):
    # Resolve the lineage against *this* save. A model ID from another run or
    # a common base chassis does not make two sibling designs successive.
    if group and next(iter(group.values())).design.kind == "division":
        return _division_links(group, hours, deployed=False)
    links = {}
    by_model = {}
    for row in sorted(group.values(), key=lambda v: (v.first, v.design.revision)):
        d = row.design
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
        if previous:
            links[d.revision] = previous
        by_model[d.model] = row
    return links


def _division_links(group, hours, *, deployed):
    # Two successors may first fight at the same instant. Do not let the
    # first one overwrite their ancestor just because it kept the original ID.
    links = {}

    def first(row):
        return hours[min(row.fielded)] if deployed else hours[row.first]

    seen = []
    for _, batch in groupby(sorted(group.values(), key=first), key=first):
        simultaneous = list(batch)
        for row in simultaneous:
            previous = _previous_template(seen, row, deployed=deployed)
            if previous:
                links[row.design.revision] = previous
        seen.extend(simultaneous)
    return links


def field_links(group, hours):
    # A training template can never displace the last confirmed combat stage.
    return _division_links(group, hours, deployed=True)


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


def history(db, first, last, root, film, *, timeline=False, periods=None):
    dates, hours, runs = {}, {}, set()
    for i, run, date, hour in db.execute(
        "SELECT frame,run,date,hours FROM frames WHERE frame BETWEEN ? AND ?",
        (first, last),
    ):
        runs.add(run)
        dates[i], hours[i] = date, hour
    if first > last or len(runs) != 1 or len(dates) != last - first + 1:
        raise ValueError("Expected a single continuous replay branch")
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=?", (runs.pop(),)
    ).fetchone()[0]
    plan = _camp_plan(db, root, film)
    groups, gear = observations(
        db,
        first,
        last,
        hours,
        _periods(plan, start),
        root,
        timeline=timeline,
        periods=periods,
    )
    name = _labels(db, root, film.get("language", "ru"))
    return dates, hours, groups, gear, name
