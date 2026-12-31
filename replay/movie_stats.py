"""Break camp totals down without changing an imported replay."""

import json
import sys
from collections import Counter, defaultdict
from functools import cache
from pathlib import Path

from .camps import camp_codes, camps, side_at
from .core import packed, snapshot
from .forces import is_artillery
from .prices import air_class

YEAR = 365 * 24  # HOI4 dates use a fixed calendar starting in year -5000.


def split_years(start, end):
    while start < end:
        year = start // YEAR
        stop = min(end, (year + 1) * YEAR)
        yield year - 5000, (stop - start) / 24
        start = stop


@cache
def family(category, kind, role=None):
    """Use the saved design, including chassis variants. Retain uncategorised IC."""
    kind = kind or ""
    if category == "aircraft":
        # Player-designed base airframes need not have a specific mission.
        # Use the wing role only if it is unambiguous across the recording.
        if role in (
            "fighter",
            "heavy_fighter",
            "tac_bomber",
            "strat_bomber",
            "nav_bomber",
            "cas",
            "transport_plane",
        ):
            return "air", role
        for key, label in (
            ("cas", "cas"),
            ("naval_bomber", "nav_bomber"),
            ("heavy_fighter", "heavy_fighter"),
            ("fighter", "fighter"),
            ("strat_bomber", "strat_bomber"),
            ("tac_bomber", "tac_bomber"),
            ("transport", "transport_plane"),
            ("small_plane", "small"),
            ("medium_plane", "medium"),
            ("large_plane", "large"),
        ):
            if key in kind:
                return "air", label
        return "air", "other"
    if (
        category == "tank"
        or (category or "").startswith("tank_")
        or ("tank_" in kind and "chassis" in kind)
    ):
        for key in (
            "flame",
            "destroyer",
            "artillery",
            "aa",
            "super_heavy",
            "heavy",
            "medium",
            "light",
            "modern",
            "amphibious",
        ):
            if key in kind or category == "tank_" + key:
                return "tanks", key
        return "tanks", "other"
    if is_artillery(category, kind):
        return "general", "artillery"
    for key in (
        "infantry",
        "support",
        "anti_air",
        "anti_tank",
        "motorized",
        "mechanized",
        "train",
        "helicopter",
        "armored",
    ):
        if kind.startswith(key + "_"):
            return "general", key
    return "general", "other"


def war_losses(db, first, last, dates):
    # Match Timeline::step's directed war counter. Never attribute the
    # initial balance, a missed pre-existing war, or a correction twice.
    peaks = {}
    # At a mid-campaign cut respect maxima established before the cut.
    run_start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    for i, a, b, start, x, y in db.execute(
        """
        SELECT frame,a,b,start_hours,casualties_a,casualties_b FROM wars
        WHERE frame BETWEEN ? AND ? ORDER BY frame""",
        (run_start, last),
    ):
        for victim, opponent, total in ((a, b, x), (b, a, y)):
            key = victim, opponent, start
            old = peaks.get(key, 0)
            if total > old and i > first and (key in peaks or start >= dates[i - 1]):
                yield i, victim, opponent, total - old
            peaks[key] = max(old, total)


def breakdown(db, plan, first, last, *, trends=False):
    dates = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ? ORDER BY frame",
            (first, last),
        )
    )
    if (
        first >= last
        or len(dates) != last - first + 1
        or db.execute(
            "SELECT count(DISTINCT run) FROM frames WHERE frame BETWEEN ? AND ?",
            (first, last),
        ).fetchone()[0]
        != 1
    ):
        raise ValueError("Expected a single continuous replay branch")
    years = dict(split_years(dates[first], dates[last]))
    if not years:
        raise ValueError("No elapsed game time")
    # Observations close the interval since the previous save. A snapshot
    # at midnight on 1 January closes December, including repeated saves.
    observed = {
        i: max(dates[first], hour - 1) // YEAR - 5000
        for i, hour in dates.items()
        if i > first
    }
    ends = {year: i for i, year in observed.items()}
    air = all(
        db.execute(f"PRAGMA table_info({table})").fetchone()
        for table in ("air_losses", "air_gaps")
    )
    result = {
        key: {
            "output": defaultdict(Counter),
            "equipment": defaultdict(Counter),
            "producers": defaultdict(lambda: defaultdict(Counter)),
            "inflicted": defaultdict(Counter),
            "lost": defaultdict(Counter),
            "production": defaultdict(Counter),
            "productionTypes": defaultdict(lambda: defaultdict(Counter)),
            "casualties": defaultdict(Counter),
            "aircraft": defaultdict(Counter) if air else None,
            "airGaps": [],
            "flags": {},
        }
        for key in camp_codes(plan)
    }
    roles = {
        k: role.removeprefix("cv_")
        for k, role in db.execute(
            """
        SELECT type, min(role) FROM equipment
        WHERE frame BETWEEN ? AND ? AND kind='W' AND role!=''
        GROUP BY type HAVING min(role)=max(role)""",
            (first, last),
        )
    }
    for tag in plan["actors"]:
        for a, b, key in plan["spans"].get(tag, ()):
            if a <= last and b >= first:
                row = db.execute(
                    """SELECT cosmetic,original,ruling_party FROM countries
                LEFT JOIN nations USING(frame,tag) WHERE frame=? AND tag=?""",
                    (min(last, b), tag),
                ).fetchone()
                if row:
                    result[key]["flags"][tag] = row

    # Same integral as Timeline::Acc. Lock in the producer's camp at the
    # beginning of the interval, even if it changes sides on New Year's Day.
    # Buckets end at the observed save. Aggregate simultaneous lines of a
    # single type, but retain every producer and every belligerent separately.
    if trends:
        for camp in result.values():
            camp["rates"] = defaultdict(float)
            camp["battles"] = []
    for i, tag, group, kind, rate in db.execute(
        """
        SELECT frame,tag,category,type,speed FROM output_rates
        WHERE frame>=? AND frame<? AND kind='M' AND speed>0""",
        (first, last),
    ):
        side = side_at(plan, tag, i)
        if side and dates[i] < dates[i + 1]:
            main, sub = family(group, kind, roles.get(kind))
            for year, days in split_years(dates[i], dates[i + 1]):
                value = days * rate
                if trends:
                    result[side]["rates"][i, tag, main, sub] += value
                result[side]["output"][tag][year] += value
                result[side]["equipment"][main][sub] += value
                result[side]["producers"][main][sub][tag] += value
                result[side]["production"][main][year] += value
                result[side]["productionTypes"][main][sub][year] += value

    for i, victim, opponent, amount in war_losses(db, first, last, dates):
        for tag, other, metric in (
            (victim, opponent, "lost"),
            (opponent, victim, "inflicted"),
        ):
            side = side_at(plan, tag, i) or side_at(plan, tag, i - 1)
            if side:
                if trends:
                    result[side]["battles"].append(
                        (i - first, metric, tag, other, amount)
                    )
                result[side][metric][tag][other] += amount
                if metric == "lost":
                    result[side]["casualties"][tag][observed[i]] += amount

    # The physical count includes airframes with no known price. Use the
    # separate cost ledger for the geometry. Only the owner records a debit.
    if air:
        for i, tag, role, lost in db.execute(
            """SELECT frame,tag,aircraft,total FROM air_losses
            WHERE frame>? AND frame<=? AND side='own' AND total>0""",
            (first, last),
        ):
            if side := side_at(plan, tag, i):
                result[side]["aircraft"][air_class(role)][observed[i]] += lost
        for i, tag in db.execute(
            "SELECT DISTINCT frame,tag FROM air_gaps WHERE frame>? AND frame<=?",
            (first, last),
        ):
            # As in flights(), an empty tag means the entire log is incomplete.
            for side in result:
                if tag and side_at(plan, tag, i) != side:
                    continue
                gaps = result[side]["airGaps"]
                if observed[i] not in gaps:
                    gaps.append(observed[i])
    return {
        "years": list(years),
        "ends": [ends.get(y) for y in years],
        "partial": [y for y, days in years.items() if days < 365],
        "sides": result,
    }


def join_trends(camp, first):
    """Join the two ledgers at the same save without duplicating line costs."""
    costs = camp.pop("rates")
    units = camp["units"]
    counts = Counter()
    flags = Counter()
    for i, tag, main, sub, count, estimate in units.pop("history"):
        key = i, tag, main, sub
        if count is not None:
            counts[key] += count
        flags[key] |= (1 if estimate else 0) | (2 if count is None else 0)
        costs.setdefault(key, 0)
    # Unavailable archives have no deliveries ledger. A zero, by contrast,
    # is normal for work in progress on an observed production line.
    paths = []
    for key, cost in costs.items():
        i, tag, main, sub = key
        mask = flags[key]
        if units["equipment"].get(main, {}).get(sub) is None:
            mask |= 2
        paths.append((i - first + 1, tag, main, sub, cost, counts[key], mask))
    camp["deliveries"] = paths


def report(db, path, plan, first, last, root, film, *, images=False, quick=False):
    """The same camp totals and denominators for both renderers."""
    camps_shown = bool(film and any(p.get("side") for p in film.get("finale", ())))
    data = breakdown(db, plan, first, last, trends=camps_shown)
    history = root is not None and film is None
    parts = film.get("finale", []) if film else []
    if film is not None:
        from .honours import prepare

        prepare(db, data, first, last, root, path, film)
        compare = {p.get("compare") for p in parts if not p.get("side")}
        history = "frontHistory" in compare
        if compare & {None, "production", "lendLease", "aircraft", "equipment"}:
            from . import lend_lease

            lend_lease.prepare(db, data, first, last, root, plan)
        if camps_shown or compare & {None, "production", "aircraft", "equipment"}:
            from . import movie_output

            movie_output.add_units(
                db, data, first, last, root, plan, history=camps_shown
            )
            if camps_shown:
                for camp in data["sides"].values():
                    join_trends(camp, first)
        if compare & {None, "production", "equipment", "aircraft", "honours"}:
            from . import movie_losses

            movie_losses.add_units(db, data, first, last, root, plan)
        # Resolve owner changes in the air ledger for the mixed stack too.
        # Selecting a single chapter must not change its coverage flags.
        if any(
            not p.get("side")
            and (
                p.get("compare") in (None, "aircraft")
                or (
                    p.get("compare") == "production"
                    and p.get("category") in (None, "all", "air")
                )
            )
            for p in parts
        ):
            from . import movie_air

            movie_air.add_units(db, data, first, last, root, plan)
        if "bombing" in compare:
            from .bombing import bombing

            data["bombing"] = bombing(db, root, first, last)
        economy = compare & {"industry", "construction", "fuel", "resources"}
        if economy or "trade" in compare:
            from . import movie_economy, trade

            readings = movie_economy.observations(db, first, last, root, plan)
            if "trade" in compare:
                data["trade"] = trade.series(
                    db, root, first, readings, camp_codes(plan)
                )
            if economy:
                movie_economy.prepare(
                    db, data, first, last, root, plan, film, readings=readings
                )
            del readings
        if "designs" in compare and quick:
            from . import image_designs

            image_designs.prepare(db, data, first, last, root, film)
        elif "designs" in compare:
            from . import movie_designs

            movie_designs.prepare(db, data, first, last, root, film, images=images)
            designs = data["designs"]
            selected = {
                key
                for p in parts
                if p.get("compare") == "designs"
                for key in p.get("series", designs["picks"])
            }
            designs["series"] = [s for s in designs["series"] if s["id"] in selected]
        if "designs" in compare and not images:
            annotate(db, data["designs"], root, film, first, last)
        if compare & {None, "navalProduction", "navalLoss", "naval"}:
            from . import movie_naval

            movie_naval.prepare(
                db, data, first, last, root, plan, include_fleet="naval" in compare
            )
    if history:
        from .front_counts import front_counts
        from .movie_stock import front_stock

        data["frontStock"] = front_stock(db, root)
        data["frontCounts"] = front_counts(db, root)
        selections = [
            spec
            for part in parts
            if part.get("compare") == "frontHistory"
            for spec, _ in part.get("fronts", ())
        ]
        theatres = [spec for spec in selections if isinstance(spec, dict)]
        if theatres:
            from .movie_theatres import assignments

            data["deployments"] = assignments(
                db, path, root, plan, theatres, first, last, film.get("playerFronts")
            )
        if not images and any(isinstance(spec, (list, dict)) for spec in selections):
            # A closed line can still contribute to the group's trailing week.
            from .image_damage import front_damage

            data["frontDamage"] = front_damage(db, root)
    return data


def annotate(db, designs, root, film, first, last):
    from . import design_equipment, design_grid, evolution

    if evolution.restore_designs(db, root, first, last, film, designs):
        return

    divisions = design_grid.enrich(db, designs, root, film)
    design_equipment.enrich(db, designs, root, film, divisions=divisions or {})


if __name__ == "__main__":
    path = Path(sys.argv[1])
    first, last = int(sys.argv[3]), int(sys.argv[4])
    plan = camps(path, sys.argv[2])
    root = Path(sys.argv[5]) if len(sys.argv) > 5 else None
    film = None
    if len(sys.argv) > 6:
        film = json.loads(Path(sys.argv[6]).read_text(encoding="utf-8"))
        if len(sys.argv) > 7:
            film["finale"] = [film["finale"][i] for i in json.loads(sys.argv[7])]
    with snapshot(path) as db:
        sys.stdout.buffer.write(packed(report(db, path, plan, first, last, root, film)))
