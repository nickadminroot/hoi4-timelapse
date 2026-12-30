"""One confirmed battle snapshot per selected division design.

The database counts battalions but cannot recover holes in the designer or
regimental support. Only the original save can supply those positions.
"""

import gzip
import json
import subprocess
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory

from . import library, profiles, saves
from .division_stats import DivisionStats, _loadout, _template
from .localize import _Names
from .prices import Prices
from .rules import rules

_GROUPS = {
    "line": ("regiments", "MAX_DIVISION_BRIGADE"),
    "support": ("support", "MAX_DIVISION_SUPPORT"),
    "regimental": ("regimental_support", "MAX_REGIMENTAL_SUPPORT"),
}
_ATTACK = ("softAttack", "hardAttack", "defense", "breakthrough", "airAttack")


def _selected(designs, film):
    ids = set()
    for chapter in film.get("finale", ()):
        if chapter.get("compare") == "designs":
            ids.update(chapter.get("series", designs.get("picks", ())))
    for series in designs["series"]:
        if series["kind"] == "division" and series["id"] in ids:
            for stage in series["stages"]:
                yield series["tag"], stage


def _originals(db, root, source, frames):
    # Never build an index or write into the campaign during movie export. An
    # unindexed tape takes a single sequential pass for ALL selected chapters.
    def checked(i):
        size, digest = db.execute(
            "SELECT bytes,sha256 FROM frames WHERE frame=?", (i,)
        ).fetchone()
        saves._check_size(size)
        return saves._Frame(i, size, digest)

    pack = root / "saves.pack"
    if pack.is_file():
        path = db.execute("PRAGMA database_list").fetchone()[2]
        database = Path(path) if path else root / "campaign.sqlite"
        reader = saves.Saves(source, database, root)
        for i in sorted(frames):
            yield i, checked(i).verify(reader.read(i, published=True))
        return
    last = max(frames)
    with closing(saves._originals(saves._sources(source))) as files:
        for i, file in enumerate(files, 1):
            if i in frames:
                frame = checked(i)
                yield i, frame.verify(file.read(frame.size + 1))
            if i == last:
                return
    raise ValueError(f"Recording ends before division snapshot {last}")


def _profile(stack, root, meta):
    # A current mod installation is not necessarily the one in this film.
    if meta.get("profileArchives"):
        folder = Path(stack.enter_context(TemporaryDirectory()))
        game, mods, tokens = profiles.unpack(root, meta, folder)
        with gzip.open(root / "rules.gz") as stream:
            profile = json.load(stream)
    elif meta.get("game"):
        game, mods = library.profile_paths(meta)
        profile = rules(game, mods)
        tokens = None
    else:
        return None
    if not meta.get("fingerprint") or profile.get("fingerprint") != meta["fingerprint"]:
        return None
    if tokens is None:
        tokens = stack.enter_context(library._dictionary(game))
    return profile, tokens, [game, *mods]


def _cells(data, tokens, templates):
    result = subprocess.run(
        [library.PARSER, "--division-grid", str(len(data)), "--tokens", tokens],
        input=data,
        stdout=subprocess.PIPE,
        check=True,
    )
    cells = defaultdict(lambda: defaultdict(list))
    for row in result.stdout.decode().splitlines():
        model, group, typ, x, y = row.split("\t")
        if int(model) in templates:
            cells[int(model)][group].append((typ, int(x), int(y)))
    return cells


def _grid(profile, stage, cells, label):
    def size(key):
        k = "NDefines.NMilitary." + key
        n = profile.get("defines", {}).get(k, {}).get("value")
        return n if type(n) is int and n >= 0 else None

    hq = "hq:regiments" in cells
    if not hq and not cells.get("regiments"):
        return None
    grid = {}
    for kind, (group, prefix) in _GROUPS.items():
        if hq:
            group = "hq:" + group
            prefix = (
                "MAX_HQ_"
                + {
                    "line": "BATTALION",
                    "support": "SUPPORT",
                    "regimental": "REGIMENTAL_SUPPORT",
                }[kind]
            )
        rows = cells.get(group, [])
        w, h = size(prefix + "_WIDTH"), size(prefix + "_HEIGHT")
        if kind == "regimental" and not rows and not (w and h):
            grid[kind] = None
            continue
        labels = {}
        if kind != "regimental":
            expected = {u["type"]: u["count"] for u in stage[kind]}
            if Counter(t for t, x, y in rows) != expected:
                return None
            labels = {u["type"]: u["label"] for u in stage[kind]}
        group_cells, seen = [], set()
        for typ, x, y in rows:
            if (
                not typ
                or typ.startswith("#")
                or (x, y) in seen
                or x < 0
                or y < 0
                or (w is not None and x >= w)
                or (h is not None and y >= h)
            ):
                return None
            seen.add((x, y))
            text = labels.get(typ) or label(typ)
            group_cells.append({"x": x, "y": y, "type": typ, "label": text})
        grid[kind] = {"width": w, "height": h, "cells": group_cells}
    return grid


# Match design_observations._LAND. A division may appear in two simultaneous
# battles, or share a raw id with another id_type. Neither changes its weight.
_FIGHTING = """
    SELECT DISTINCT u.unit,u.people,u.required,u.strength,u.organisation
    FROM land_participants p CROSS JOIN division_ids d USING(id_type,raw_id)
    CROSS JOIN units u ON u.frame=p.frame AND u.kind='D' AND u.unit=d.unit
    JOIN division_templates t ON t.frame=u.frame AND t.template=u.template
    WHERE p.frame=? AND u.tag=? AND u.template=? AND t.revision=? AND u.people>0
"""


def _snapshot(db, tag, stage):
    i = stage["first"]
    if stage.get("fielded") and not stage["combat"]:
        query = """SELECT u.unit,u.people,u.required,u.strength,u.organisation
            FROM units u JOIN division_templates t USING(frame,template)
            WHERE u.kind='D' AND u.frame=? AND u.tag=? AND u.template=? AND t.revision=? AND u.people>0"""
    else:
        query = _FIGHTING
    rows = db.execute(query, (i, tag, stage["model"], stage["revision"])).fetchall()
    if not rows:
        return None
    date = db.execute("SELECT date FROM frames WHERE frame=?", (i,)).fetchone()[0]
    if date != stage["from"]:
        return None

    # The legacy parser also writes zero for absent scalar fields.
    def average(values):
        if all(n is not None and n > 0 for n in values):
            return round(mean(values), 5)
        return None

    units, people, required, hp, org = zip(*rows)
    stats = dict.fromkeys(("width", "hp", "supply", "ic", *_ATTACK))
    stats.update(
        manpower=average(required) if len(set(required)) == 1 else None,
        people=average(people),
        strength=average(hp),
        organisation=average(org),
    )
    stage["formation"] = {
        "frame": i,
        "date": date,
        "divisions": len(rows),
        "stats": stats,
        "grid": None,
    }
    return units


def _stock(db, frame, units):
    for unit in units:
        yield tuple(
            db.execute(
                """SELECT m.revision,s.amount_raw FROM stock s
               LEFT JOIN models m USING(frame,model)
               WHERE s.frame=? AND s.kind='D' AND s.unit=? AND s.amount_raw>0""",
                (frame, unit),
            )
        )


def _stats(
    db,
    profile,
    designs,
    prices,
    unknown,
    tag,
    stage,
    units,
    snap=None,
    costs_at_date=None,
):
    form = stage["formation"]
    stats = form["stats"]
    parts = [
        (group, c["type"]) for group, g in form["grid"].items() if g for c in g["cells"]
    ]
    ruleset = profile["sub_units"]
    if any(t not in ruleset for _, t in parts):
        return
    if snap:
        ruleset, applied = snap.battalions(ruleset, parts)
        stage["effects"] = {
            "frame": form["frame"],
            "units": sorted(applied),
            "battle": snap.battle(parts),
        }
        # Recompute estimates from scratch. Saved current HP, organisation and
        # personnel are observations and must never receive a modifier twice.
        stats.update(dict.fromkeys(("width", "hp", "supply", "ic", *_ATTACK)))
    battalions = [ruleset[t] for _, t in parts]
    factors, direct = _template(ruleset, parts, fuel=1)
    if all("combat_width" in b for b in battalions):
        stats["width"] = round(direct[2], 5)
    if all("max_strength" in b for b in battalions):
        stats["hp"] = round(sum(b["max_strength"] for b in battalions), 5)
    if all("supply_consumption" in b for b in battalions):
        stats["supply"] = round(direct[3], 5)

    if snap:
        snap.template(stats, battalions)
    stocks = list(_stock(db, form["frame"], units))
    if not all(stocks):
        return
    revisions = {r for items in stocks for r, _ in items}
    if not revisions <= prices.designs.keys():
        return

    def price(rev):
        # Only an exact design line at this date or a non-modular base price.
        name, creator, _ = prices.designs[rev]
        for owner in (tag, creator):
            if owner and (cost := prices.lines.get((rev, owner))):
                return cost
        if costs_at_date is not None:
            return costs_at_date.get(rev)
        rule = prices.rules.get(name, {})
        if rule.get("cost_kind") == "base":
            return rule.get("cost")
        return None

    costs = {r: price(r) for r in revisions}
    if all(c and c > 0 for c in costs.values()):
        stats["ic"] = round(
            sum(costs[r] * n for items in stocks for r, n in items)
            / len(units)
            / 100000,
            5,
        )
    if (
        not factors
        or not all(b.get("need") for b in battalions)
        or revisions & unknown
        or any(not designs.get(r) for r in revisions)
    ):
        return
    # Stock can still contain leftovers from a different template. A loadout
    # with no matching model gives no basis for a zero-combat estimate.
    if any(not any(designs[r][0] in factors for r, _ in items) for items in stocks):
        return
    scores = [_loadout(factors, direct, designs, items) for items in stocks]
    for k, values in zip(_ATTACK, zip(*scores)):
        stats[k] = round(mean(values) / 100000, 5)


def enrich(db, designs, root, film):
    """Attach only selected stages, scoped to their own tag, frame and revision."""
    stages = defaultdict(list)
    for tag, stage in _selected(designs, film):
        stage.pop("formation", None)
        stage.pop("effects", None)
        if units := _snapshot(db, tag, stage):
            stages[stage["first"]].append((tag, stage, units))
    if not stages:
        return
    root = Path(root).resolve()
    with ExitStack() as stack:
        try:
            meta = json.loads((root / "campaign.json").read_bytes())
            source = root / meta.get("source", "recording")
            if not library.PARSER.is_file() or not (
                source.exists() or (root / "saves.pack").is_file()
            ):
                return
            bundle = _profile(stack, root, meta)
        except (OSError, ValueError):
            # The profile may have been moved or the local game updated. Keep
            # measured values. Never invent coordinates by unpacking counts.
            return
        if not bundle:
            return
        profile, tokens, roots = bundle
        language = film.get("language", "ru")
        names = None

        def label(typ):
            nonlocal names
            if names is None:
                names = _Names(roots, language)
            return names(typ) or (
                "Regimental support" if language == "en" else "Полковая поддержка"
            )

        engine = DivisionStats(db, profile)
        unknown = {
            r
            for r, m in db.execute("SELECT revision,module FROM modules")
            if m not in profile.get("equipment_modules", {})
        }

        def grids_at(item):
            frame, data = item
            return frame, _cells(
                data, tokens, {stage["model"] for _, stage, _ in stages[frame]}
            )

        readers = stack.enter_context(ThreadPoolExecutor(3))
        originals = _originals(db, root, source, stages)
        for frame, grids in readers.map(grids_at, originals, buffersize=3):
            selected = stages[frame]
            prices = Prices(db, profile)
            prices.update(frame, wings=False)
            for tag, stage, units in selected:
                grid = _grid(profile, stage, grids[stage["model"]], label)
                if grid:
                    stage["formation"]["grid"] = grid
                    if profile.get("sub_units"):
                        _stats(
                            db,
                            profile,
                            engine.designs,
                            prices,
                            unknown,
                            tag,
                            stage,
                            units,
                        )
    return stages
