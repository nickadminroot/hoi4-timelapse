"""Completed military equipment for the IC breakdown in movies and stills."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby

from . import design_output, movie_stats
from .camps import side_at


@dataclass
class _Cell:
    value: int | None = None
    estimated: bool = False
    missing: bool = False

    def add(self, count, estimated):
        if count is None:
            self.missing = True
        else:
            self.value = (self.value or 0) + count
            self.estimated |= estimated


def _publish(side, cells):
    # Use exactly the IC keys and their order, even for a portable import that
    # lacks line observations. An incomplete zero is not evidence of no output.
    units = {"estimated": False, "lower": False, "detail": {}}

    def mirror(source, path):
        values, detail = {}, {}
        for key, value in source.items():
            if isinstance(value, dict):
                values[key], detail[key] = mirror(value, (*path, key))
                continue
            cell = cells[*path, key]
            lower = cell.missing or cell.value is None
            values[key] = (cell.value or None) if lower else cell.value
            detail[key] = {"estimated": cell.estimated or lower, "lower": lower}
            units["estimated"] |= detail[key]["estimated"]
            units["lower"] |= lower
        return values, detail

    for metric in ("output", "equipment", "producers", "production", "productionTypes"):
        if metric not in side:
            continue
        units[metric], units["detail"][metric] = mirror(side[metric], (metric,))
    side["units"] = units


def _annual(parts, days, count, line):
    """Split finished items only when a gap actually spans two calendar years."""
    elapsed = assigned = 0
    for year, span in parts[:-1]:
        elapsed += span
        if count is None:
            yield year, None
            continue
        # Keep the unfinished item and finite queue on their own line. When
        # only the class total is known, apportion it by elapsed game time.
        ready = line._replace(end=None).estimate(elapsed) if line else None
        if ready is None:
            ready = round(count * elapsed / days)
        ready = min(ready, count)
        yield year, ready - assigned
        assigned = ready
    yield parts[-1][0], None if count is None else count - assigned


@dataclass(frozen=True)
class _Orders:
    classes: dict
    families: dict
    totals: dict
    conversions: set | None
    archetypes: dict
    catalog: dict


def _intermediate(items, orders, i, tag):
    """A short order can start and stop between two weekly saves.

    Only consider a positive report category which no observed order covers.
    In particular, do not assign kits to the rifle line just because it is
    the only visible member of the overlapping infantry class. The report
    confirms a quantity, but the subtype for an unseen order is an estimate.
    """
    classes, totals = orders.classes, orders.totals
    after = totals.get((i + 1, tag))
    before = totals.get((i, tag))
    if not before or not after:
        return
    covered = set()
    unique = set()
    for line, _ in items:
        role, memberships = classes.get(line.revision, (None, ()))
        covered.update((role, *memberships))
        if not set(memberships) - {role}:
            unique.add(role)
    candidates = {}
    for key, n in after.items():
        if key in unique or n <= before.get(key, 0):
            continue
        for revision in orders.catalog.get((tag, key), ()):
            role, memberships = classes[revision]
            if key in covered and set(memberships) - {key}:
                continue
            if all(
                design_output._increase(totals, i, tag, r) for r in (role, *memberships)
            ):
                candidates[
                    orders.families[revision], frozenset((role, *memberships))
                ] = revision
    for (family, _), revision in candidates.items():
        line = design_output.Line(
            i, tag, "M", None, None, revision, 0, None, None, None, None, None, None
        )
        items.append((line, (family, False)))


def _completed(rows, orders, i, tag, days, ticks, journal):
    classes, totals = orders.classes, orders.totals
    archetypes, extra = orders.archetypes, orders.conversions
    items = []
    for row in rows:
        line = design_output.Line(*row[:-1])
        family = orders.families.get(line.revision, ("general", "other"))
        repair = row[-1]
        if repair or line.active == 0:
            # Repairs do not participate in country production reports.
            yield family, 0, False, line
            continue
        # An order first seen at the right endpoint contributes no invented
        # speed or progress. It can only receive confirmed completions.
        arrived = line.speed is None
        if arrived:
            if journal:
                if not any(
                    day.get(archetypes.get(line.revision)) for _, day in journal
                ):
                    continue
            else:
                role, memberships = classes.get(line.revision, (None, ()))
                if not any(
                    design_output._increase(totals, line.frame, line.tag, k)
                    for k in (role, *memberships)
                    if k
                ):
                    continue
        conversion = line.conversion or (
            extra and (line.frame + arrived, line.tag, line.line, line.model) in extra
        )
        if (
            arrived
            and ticks == 1
            and any(
                existing.line == line.line
                and existing.speed is not None
                and archetypes.get(existing.revision) == archetypes.get(line.revision)
                and existing.revision in archetypes
                for existing, _ in items
            )
        ):
            # The production tick precedes the model change on this order.
            continue
        items.append((line, (family, bool(conversion))))
    if not journal:
        _intermediate(items, orders, i, tag)
    for lines, targets, delta in design_output.batches(
        items, classes, totals, days, journal, archetypes
    ):
        # Several parallel lines may have one unambiguous class total, even
        # when the saves omit prices or progress for one of the lines.
        if delta is not None and len(set(targets)) == 1:
            family, conversion = targets[0]
            yield (
                family,
                0 if conversion else delta,
                bool(delta) and any(line.line is None for line in lines),
                lines[0] if len(lines) == 1 or journal else None,
            )
            continue
        measured = design_output._measured(lines, ticks, delta)
        counts = measured or design_output._counts(
            lines, days if ticks is None else ticks, delta
        )
        for line, target, count in zip(lines, targets, counts):
            if target is None or (line.speed is None and delta is None):
                continue
            family, conversion = target
            yield (
                family,
                0 if conversion else count,
                not conversion and delta != 0 and measured is None,
                line,
            )


def _collect(db, result, first, last, root, plan, tables, histories):
    hours = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ?", (first, last)
        )
    )
    # Match breakdown's wing classification over this cut, independently of
    # the production report memberships defined by the imported playset.
    wings = {
        kind: role.removeprefix("cv_")
        for kind, role in db.execute(
            """SELECT type,min(role) FROM frames CROSS JOIN equipment USING(frame)
               WHERE frame BETWEEN ? AND ? AND kind='W' AND role!=''
               GROUP BY type HAVING min(role)=max(role)""",
            (first, last),
        )
    }
    roles = design_output._roles(root) if root else {}
    totals = (
        design_output._reports(db, first, last, roles) if "reports" in tables else {}
    )
    ticks, history, archetypes = design_output.observations(
        db, root, totals, first, last
    )
    classes, families = {}, {}
    for rev, kind, category in db.execute("SELECT revision,type,category FROM designs"):
        classes[rev] = roles.get(kind, (None, ()))
        families[rev] = movie_stats.family(category, kind, wings.get(kind))
    catalog = defaultdict(set)
    if totals:
        for tag, revision in db.execute(
            """SELECT DISTINCT tag,revision FROM production JOIN models USING(frame,model)
               WHERE frame BETWEEN ? AND ? AND kind='M' AND repair=0 AND active>0 AND speed>0""",
            (first, last),
        ):
            role, memberships = classes.get(revision, (None, ()))
            for key in (role, *memberships):
                if key:
                    catalog[tag, key].add(revision)
    extra = None
    if "metadata" in tables:
        if root:
            extra = design_output.conversions(db, root)
        elif db.execute(
            "SELECT 1 FROM metadata WHERE key='equipment_conversions' AND value='1'"
        ).fetchone():
            extra = set()

    orders = _Orders(classes, families, totals, extra, archetypes, catalog)
    # Keep unresolved designs under the same 'other' heading as output_rates.
    # A reused line ID or even a reused model ID need not be the same order.
    rows = db.execute(
        """SELECT p.frame,p.tag,p.kind,p.line,p.model,m.revision,p.active,p.speed,
                  p.cost,p.progress,CASE WHEN m.revision=t.revision THEN n.progress END,
                  p.remaining,p.conversion,p.repair
           FROM production p LEFT JOIN models m USING(frame,model)
           LEFT JOIN production n ON n.frame=p.frame+1 AND n.tag=p.tag AND n.kind=p.kind
             AND n.line=p.line AND n.model=p.model AND n.repair=0
           LEFT JOIN models t ON t.frame=n.frame AND t.model=n.model
           WHERE p.frame>=? AND p.frame<? AND p.kind='M' AND p.speed>0
           UNION ALL
           SELECT p.frame-1,p.tag,p.kind,p.line,p.model,m.revision,p.active,NULL,
                  NULL,NULL,NULL,NULL,p.conversion,p.repair
           FROM production p JOIN models m USING(frame,model)
           LEFT JOIN production n ON n.frame=p.frame-1 AND n.tag=p.tag AND n.kind=p.kind
             AND n.line=p.line AND n.model=p.model AND n.repair=0 AND n.speed>0 AND n.active>0
           LEFT JOIN models t ON t.frame=n.frame AND t.model=n.model
           WHERE p.frame>? AND p.frame<=? AND p.kind='M' AND p.speed>0
             AND p.active>0 AND p.repair=0 AND t.revision IS NOT m.revision
           ORDER BY 1,2""",
        (first, last, first, last),
    )
    for (i, tag), rows_at_save in groupby(rows, key=lambda row: row[:2]):
        side = side_at(plan, tag, i)
        if not side:
            continue
        cells = result[side]
        days = (hours[i + 1] - hours[i]) / 24
        parts = list(movie_stats.split_years(hours[i], hours[i + 1]))
        if not parts:
            # A monthly save and a daily save can bracket a production tick
            # at the same hour. As in breakdown, midnight closes December.
            parts = [(max(hours[first], hours[i] - 1) // movie_stats.YEAR - 5000, 0)]
        journal = history.get((i, tag))
        for (main, sub), count, estimated, line in _completed(
            rows_at_save, orders, i, tag, days, ticks.get((i, tag)), journal
        ):
            # Old portable imports can lack is_converting. As in the designer,
            # unclassified completions are only an estimate of new output.
            estimated |= extra is None and bool(count)
            if histories is not None and (count != 0 or estimated):
                histories[side].append((i, tag, main, sub, count, estimated))
            cells["equipment", main, sub].add(count, estimated)
            cells["producers", main, sub, tag].add(count, estimated)
            annual = _annual(parts, days, count, line)
            approximate = estimated or (len(parts) > 1 and bool(count))
            if journal and len(parts) > 1 and count and not estimated and line:
                # A production tick at 1 January 00:00 closes December.
                recorded = {year: 0 for year, _ in parts}
                for hour, row in journal:
                    year = (hour - 1) // movie_stats.YEAR - 5000
                    if year in recorded:
                        recorded[year] += row.get(archetypes.get(line.revision), 0)
                if sum(recorded.values()) == count:
                    annual, approximate = recorded.items(), False
            for year, n in annual:
                cells["output", tag, year].add(n, approximate)
                cells["production", main, year].add(n, approximate)
                cells["productionTypes", main, sub, year].add(n, approximate)


def add_units(db, data, first, last, root, plan, history=False):
    """Attach counts and matching per-cell estimated/lower flags to each side.

    Optional history rows (i, tag, main, sub, count, estimated) cover (i, i+1].
    The same tag and type can have multiple orders. Only exact zeros are omitted.
    """
    tables = {name for (name,) in db.execute("SELECT name FROM sqlite_master")}
    result = {side: defaultdict(_Cell) for side in data["sides"]}
    histories = {side: [] for side in result} if history else None
    if {"production", "models", "designs"} <= tables:
        _collect(db, result, first, last, root, plan, tables, histories)
    for key, side in data["sides"].items():
        _publish(side, result[key])
        if histories is not None:
            side["units"]["history"] = histories[key]
