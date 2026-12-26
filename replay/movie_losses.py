"""Physical labels for movie loss comparisons. Keep valuation and ranking separate."""

import gzip
import json
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path

from .camps import side_at
from .combat import Contact, allocate_ic, live_contacts, report_contacts
from .core import packed
from .design_players import cache_dir, save_cache
from .front_activity import Lines, unique_reports
from .ground_journals import cache_path as journal_cache_path
from .ground_journals import journals as read_journals
from .ground_observations import Supply, history_only, report_gear
from .loss_cost import CACHE, SCALE, SLOTS, Day, Deployment
from .movie_stats import YEAR, family, war_losses
from .prices import Prices, air_class

ROLES = ("fighter", "cas", "bomber", "misc_air")
GROUND = ("tanks", "general")


def _cached(db, root, dates, name, build):
    """Cache observations outside the replay, before choosing camps or players."""
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database or db.in_transaction:
        return build()
    key = sha256(packed([min(dates), max(dates)]))
    sources = [
        Path(__file__).with_name(name)
        for name in ("combat.py", "loss_cost.py", "front_activity.py", "prices.py")
    ]
    if name == "losses":
        sources.extend(
            (
                Path(__file__).with_name("movie_stats.py"),
                Path(__file__).with_name("ground_observations.py"),
                Path(__file__).with_name("ground_journals.py"),
                root / "rules.gz",
                root / "campaign.json",
            )
        )
        if sidecar := journal_cache_path(db):
            sources.append(sidecar)
    for path in (Path(database), Path(__file__), *sources, root / "frames"):
        if path.exists():
            st = path.stat()
            key.update(packed([str(path), st.st_ino, st.st_size, st.st_mtime_ns]))
    path = cache_dir() / f"movie-{name}-v1-{key.hexdigest()}.gz"
    if path.is_file():
        try:
            with gzip.open(path) as src:
                return json.load(src)
        except (ValueError, OSError, EOFError):
            pass
    data = build()
    save_cache(path, gzip.compress(packed(data), compresslevel=2))
    return data


def add_force_days(db, root, dates, land):
    """Same field divisions and trapezoids as combat.army, including unpriced gear."""
    if not land or not db.execute("PRAGMA table_info(stock)").fetchone():
        return

    def inventory():
        # Aggregate by unit first. A join grouped by country sorts millions of rows.
        return [
            (i, tag, raw)
            for i in dates
            for tag, raw in db.execute(
                """SELECT tag, sum((SELECT sum(amount_raw) FROM stock s
                WHERE s.frame=u.frame AND s.kind='D' AND s.unit=u.unit AND s.amount_raw>0))
                FROM units u WHERE u.frame=? AND u.kind='D' GROUP BY tag""",
                (i,),
            )
            if raw is not None
        ]

    stock = {(i, t): raw for i, t, raw in _cached(db, root, dates, "army", inventory)}
    for (i, tag), row in land.items():
        days = (dates[i] - dates[i - 1]) / 24
        if not days:
            continue
        for end in (i - 1, i):
            if (end, tag) in stock:
                row["unitDays"] += stock[end, tag] * days / (2 * SCALE)
            else:
                row["unitDaysGap"] = 1


class _Quantities(Prices):
    """Keep the ledger's deployment groups, but label debits like production.

    Day looks up a quote before recording one or both parts of a debit.
    Give it unit weights (also used by report_contacts) and retain the IC
    quote for those same parts, even when the model has no known price.
    """

    def __init__(self, db, rules):
        super().__init__(db, rules)
        self.families = {
            rev: family(category, kind)
            for rev, category, kind in db.execute(
                "SELECT revision,category,type FROM designs"
            )
        }

    def price(self, rev, tag):
        self.model = self.families.get(rev)
        self.cost = super().price(rev, tag)
        return 1 if rev in self.designs else None

    def logistics(self, tag, resource):
        self.model = "general", "train" if resource == "trains" else "motorized"
        self.cost = super().logistics(tag, resource)
        return 1


class _GroundDay(Day):
    def record(self, tag, qty, keys, weights):
        # Day already split shared reports and matched the owner's debit.
        # No front allocation is needed for the two national ledgers.
        if not qty or "recovered" in keys:
            return
        row = self.nations[tag]
        if self.p.model is None:
            row["unknown"] = True
            return
        group, kind = self.p.model
        # The same debit feeds both the complete column and its labels.
        # Record the count even if the price of this model is unknown.
        part = (
            row.setdefault("types", {})
            .setdefault(group, {})
            .setdefault(kind, Counter())
        )
        part["units"] += qty
        if self.p.cost:
            part["value"] += qty * self.p.cost
        else:
            part["unpriced"] = True
        row[group] += qty
        if self.p.cost:
            row[group + "IC"] += qty * self.p.cost
        else:
            row[group + "Unpriced"] = True
        if "battle" in keys:
            row["battle"] += qty
            row[group + "Battle"] = True


class _RawExchange:
    # The table shows the exchange before the score's air correction.
    @staticmethod
    def edge(*args):
        return None


def _ground(db, root, dates):
    first, last = min(dates), max(dates)
    logged = set(
        db.execute(
            """SELECT DISTINCT frame,tag FROM equipment_log
        WHERE frame>? AND frame<=? AND kind='equipment'""",
            (first, last),
        )
    )
    directed = defaultdict(Counter)
    people = defaultdict(Counter)
    for i, victim, tag, amount in war_losses(db, first, last, dates):
        directed[i][victim, tag] += amount
        people[i, victim][tag] += amount
    reports = defaultdict(list)
    # The ledger charges equipment at the first save containing the report.
    # Its battle may have ended before the cut. Model IDs belong to that save.
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    for report in unique_reports(db, start, last):
        if report[1] > first and report[-1]:
            reports[report[1]].append(report)
    links = read_journals(db, root) if reports else {}
    stale = history_only(db, dates, reports, links, logged)
    logged.difference_update(stale)
    contacts = defaultdict(Contact)
    live_contacts(db, first, last, _RawExchange, directed, contacts)
    live = defaultdict(Counter)
    for (i, victim, tag), contact in contacts.items():
        if contact.live["total"]:
            live[i, victim][tag] = contact.live["total"]
    rules = {}
    if (root / "rules.gz").is_file():
        with gzip.open(root / "rules.gz") as src:
            rules = json.load(src)
    counts = _Quantities(db, rules)
    # A cut may depend on a line last observed before the first selected save.
    for i in range(start, first + 1):
        counts.update(i, wings=False)
    entries = []
    reported = defaultdict(Counter)
    previous = Lines([], {})
    supply = bool(db.execute("PRAGMA table_info(supply_log)").fetchone())
    ring = Supply(db) if supply else None
    for i in range(first, last + 1):
        # Use the original deployment for joint reports, including the previous
        # front line when the province changed hands. No regional air split here.
        path = root / "frames" / f"{i}.gz"
        if path.is_file():
            with gzip.open(path) as src:
                frame = json.load(src)
        else:
            frame = {"nations": {}, "fronts": [], "stacks": []}
        at = Deployment(frame, {}, previous)
        previous = at.lines
        changes = ring.changes(i, dates[i]) if ring else ()
        if i == first:
            continue
        counts.update(i, wings=False)
        day = _GroundDay(i, counts, at)
        day.ground(report_gear(day, reports[i], logged), logged)
        for tag, resource, raw in changes:
            counts.logistics(tag, resource)
            day.record(tag, raw / SCALE, ["ground", "transport", "logistics"], {})
            if (i, tag) not in logged:
                day.nations[tag]["generalPartial"] = True
        report_contacts(
            reports.pop(i), _RawExchange, directed, counts, contacts, reported
        )
        entries.extend((i, victim, row) for victim, row in day.nations.items())
    # Match combat.observations: a delayed report can identify an opponent on
    # an earlier debit, even though the model IDs belong to a later save.
    # Use the same allocation rule with quantities, retaining unassigned debits
    # only on the owner's side. A tank and a rifle each count once here.
    dealt = Counter()
    for i, victim, row in entries:
        if battle := row["battle"]:
            dealt.update(
                allocate_ic(
                    battle, reported[i, victim], people[i, victim], live[i, victim]
                )
            )
    return entries, dealt, sorted(logged), supply


def _air(db, root, dates):
    """Use the replay's archived regional wing prices, never a country-wide IC ratio."""
    first, last = min(dates), max(dates)
    if (root / CACHE).is_file():
        with gzip.open(root / CACHE) as src:
            ledger = json.load(src)
        if ledger and ledger.get("air"):
            for i, tag, _, row in ledger["countries"]:
                if first < i <= last and row.get("aircraft"):
                    yield i, tag, row
            return
    # A report can also be requested before the library has built its IC cache.
    rules = {}
    if (root / "rules.gz").is_file():
        with gzip.open(root / "rules.gz") as src:
            rules = json.load(src)
    prices = Prices(db, rules)
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    for i in range(start, last + 1):
        prices.update(i)
        if i <= first:
            continue
        rows = defaultdict(Counter)
        for tag, region, aircraft, total in db.execute(
            """SELECT tag,region,aircraft,total FROM air_losses
            WHERE frame=? AND side='own' AND total>0""",
            (i,),
        ):
            role = air_class(aircraft)
            price = prices.aircraft(tag, region, role)
            if price:
                rows[tag][role] += total * price
            else:
                rows[tag]["unpriced_air"] += total
        for tag, row in rows.items():
            yield i, tag, row


def _annual(row, logged):
    # A report or a truck loss alone cannot establish zero losses of another
    # family. A recorded equipment journal can, even without a new debit.
    units_lower = bool(row["gap"]) or (not logged and not row["units"])
    lower = units_lower or bool(row["unpriced"])
    return {
        "value": round(row["value"], 5) if row["value"] or not lower else None,
        "units": round(row["units"], 5) if row["units"] or not units_lower else None,
        "lower": lower,
        "unitsLower": units_lower,
    }


def add_units(db, data, first, last, root, plan):
    """Enrich breakdown after honours.prepare. Keep all existing IC and score fields."""
    dates = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ? ORDER BY frame",
            (first, last),
        )
    )
    years = {
        i: max(dates[first], h - 1) // YEAR - 5000
        for i, h in dates.items()
        if i > first
    }
    sides = data["sides"]
    costs = defaultdict(Counter)
    ground = defaultdict(Counter)
    by_type = defaultdict(lambda: defaultdict(Counter))
    journals = set()
    gaps = defaultdict(set)
    air_gaps = {s: set(values.get("airGaps", ())) for s, values in sides.items()}
    tables = {
        t for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if {"loss_changes", "equipment_log", "models", "designs"} <= tables:
        entries, dealt, logged, supply = _cached(
            db, root, dates, "losses", lambda: _ground(db, root, dates)
        )
        own = Counter()
        partial = set()
        logged = {(i, tag) for i, tag in logged}
        for i, tag in logged:
            journals.add((side_at(plan, tag, i), years[i]))
        for i, tag, row in entries:
            side, year = side_at(plan, tag, i), years[i]
            battle = row.get("battle", 0)
            fallback = battle and (i, tag) not in logged
            if side:
                for group in GROUND:
                    cell = ground[side, year, group]
                    for kind, part in row.get("types", {}).get(group, {}).items():
                        by_type[side, group][kind, year].update(part)
                    cell["units"] += row.get(group, 0)
                    cell["value"] += row.get(group + "IC", 0)
                    if row.get(group + "Unpriced"):
                        cell["unpriced"] = True
                    # An unidentified design could belong to either group.
                    # Report-only debits have a known family but incomplete coverage.
                    if (
                        row.get("unknown")
                        or row.get(group + "Partial")
                        or (fallback and row.get(group + "Battle"))
                    ):
                        cell["gap"] = True
                        gaps[side].add(year)
            if battle:
                own[tag] += battle
            if (
                row.get("unknown")
                or fallback
                or any(row.get(g + "Partial") for g in GROUND)
            ):
                partial.add(tag)
        for i, year in years.items():
            if not supply or dates[i] // 24 - dates[i - 1] // 24 > SLOTS:
                for s in sides:
                    gaps[s].add(year)
                    ground[s, year, "general"]["gap"] = True
        land = data.get("honours", {}).get("land")
        if land:
            for row in land["rows"]:
                tag, values = row["tag"], row["values"]
                if tag in dealt:
                    values["units"] = dealt[tag]
                if tag in own:
                    values["unitsLost"] = own[tag]
                    if tag in partial:
                        values["unitsLostGap"] = 1
            for field, counts in (("units", dealt), ("unitsLost", own)):
                if counts:
                    land["total"][field] = sum(counts.values())
    if (
        any(v.get("aircraft") is not None for v in sides.values())
        and "air_losses" in tables
    ):
        for i, tag, row in _air(db, root, dates):
            side = side_at(plan, tag, i)
            if side:
                year = years[i]
                for role in ROLES:
                    if row.get(role):
                        costs[side, role][year] += row[role]
                if row.get("unpriced_air"):
                    air_gaps[side].add(year)
    for side, values in sides.items():
        values["equipmentUnits"] = {}
        for y in data["years"]:
            qty = sum(ground[side, y, group]["units"] for group in GROUND)
            covered = (side, y) in journals and y not in gaps[side]
            values["equipmentUnits"][y] = round(qty, 5) if qty or covered else None
        values["equipmentGaps"] = sorted(gaps[side])
        values["groundLosses"] = {
            group: {
                y: _annual(ground[side, y, group], (side, y) in journals)
                for y in data["years"]
            }
            for group in GROUND
        }
        values["groundLossTypes"] = {}
        for group in GROUND:
            parts = defaultdict(dict)
            for (kind, year), counts in by_type[side, group].items():
                counts["gap"] = ground[side, year, group]["gap"]
                parts[kind][year] = _annual(counts, (side, year) in journals)
            values["groundLossTypes"][group] = dict(parts)
        aircraft = values.get("aircraft")
        matrix = {role: dict(costs[side, role]) for role in ROLES if costs[side, role]}
        if aircraft is not None:
            for role, counts in aircraft.items():
                air_gaps[side].update(
                    y for y, n in counts.items() if n and not costs[side, role][y]
                )
        values["aircraftIC"] = (
            matrix if aircraft is not None and (matrix or not aircraft) else None
        )
        values["aircraftICGaps"] = sorted(air_gaps[side])
