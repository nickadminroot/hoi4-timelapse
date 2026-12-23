"""Break the movie's two camp totals down without changing an imported replay."""

import json
import sys
from collections import Counter, defaultdict
from functools import cache
from pathlib import Path

from .camps import CAMPS, camps, side_at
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


def breakdown(db, plan, first, last):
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
            "casualties": defaultdict(Counter),
            "aircraft": defaultdict(Counter) if air else None,
            "airGaps": [],
            "flags": {},
        }
        for key in CAMPS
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
                result[side]["output"][tag][year] += value
                result[side]["equipment"][main][sub] += value
                result[side]["producers"][main][sub][tag] += value
                result[side]["production"][main][year] += value

    for i, victim, opponent, amount in war_losses(db, first, last, dates):
        for tag, other, metric in (
            (victim, opponent, "lost"),
            (opponent, victim, "inflicted"),
        ):
            side = side_at(plan, tag, i) or side_at(plan, tag, i - 1)
            if side:
                result[side][metric][tag][other] += amount
                if metric == "lost":
                    result[side]["casualties"][tag][observed[i]] += amount

    # The IC ledger values aircraft by role, but these bars count airframes,
    # including those with no price. Only the owner's record is a debit.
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
            for side in CAMPS:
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


if __name__ == "__main__":
    path = Path(sys.argv[1])
    first, last = int(sys.argv[3]), int(sys.argv[4])
    plan = camps(path, sys.argv[2])
    with snapshot(path) as db:
        data = breakdown(db, plan, first, last)
        history = len(sys.argv) == 6
        if len(sys.argv) > 6:
            from .honours import prepare

            film = json.loads(Path(sys.argv[6]).read_text(encoding="utf-8"))
            root = Path(sys.argv[5])
            if len(sys.argv) > 7:
                film["finale"] = [film["finale"][i] for i in json.loads(sys.argv[7])]
            prepare(db, data, first, last, root, path, film)
            parts = film.get("finale", [])
            compare = {p.get("compare") for p in parts if not p.get("side")}
            history = "frontHistory" in compare
            if compare & {"industry", "construction", "fuel", "resources"}:
                from . import movie_economy

                movie_economy.prepare(db, data, first, last, root, plan, film)
            if "designs" in compare:
                from . import design_equipment, design_grid, movie_designs

                movie_designs.prepare(db, data, first, last, root, film)
                divisions = design_grid.enrich(db, data["designs"], root, film)
                design_equipment.enrich(
                    db, data["designs"], root, film, divisions=divisions or {}
                )
            if compare & {None, "navalProduction", "navalLoss", "naval"} or any(
                p.get("side") for p in parts
            ):
                from . import movie_naval

                movie_naval.prepare(db, data, first, last, root, plan)
        if history:
            from .movie_stock import front_stock

            data["frontStock"] = front_stock(db, Path(sys.argv[5]))
        sys.stdout.buffer.write(packed(data))
