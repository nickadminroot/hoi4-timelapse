"""Physical deliveries alongside the movie's independent dockyard IC ledger."""

from collections import Counter, defaultdict

from .camps import side_at
from .movie_stats import YEAR, split_years
from .naval_cost import SHIPS


def count_units(metric, tag, kind, qty, *, estimated=False):
    """An absent observation limits only the affected rows, not their IC."""
    country = metric.setdefault("countryUnits", {}).setdefault(tag, {})
    ship_class = metric.setdefault("classUnits", {}).setdefault(kind, {})
    for row in (metric, country, ship_class):
        if qty is None:
            row["unitsLower"] = True
            if not row.get("units"):
                row.pop("units", None)
        elif qty or not row.get("unitsLower"):
            row["units"] = row.get("units", 0) + qty
        if estimated:
            row["unitsEstimated"] = True


def _delta(before, after):
    if before is not None and after is not None:
        n = after - before
        if n >= 0 and n == int(n):
            return int(n)


class Deliveries:
    def __init__(self, navy, first):
        self.navy = navy
        self.hulls = "ship_changes" in navy.tables
        self.seen = (
            {
                r[0]
                for r in navy.db.execute(
                    "SELECT ship FROM ships WHERE frame=?", (first,)
                )
            }
            if "ships" in navy.tables
            else set()
        )
        # Both counters come from the cumulative equipment report. Older
        # imports can lack either column. The convoy pool includes transfers.
        fields = {r[1] for r in navy.db.execute("PRAGMA table_info(metrics)")}
        self.fields = [
            col if col in fields else "NULL" for col in ("ships_built", "convoys_built")
        ]
        # The importer fills missing country statistics with zeros. When the
        # raw report is available require an equipment entry at the baseline.
        self.raw = (
            "reports" in navy.tables
            and navy.db.execute(
                "SELECT 1 FROM reports WHERE kind='equipment' LIMIT 1"
            ).fetchone()
            is not None
        )
        self.previous = self.reports(first)

    def reports(self, frame):
        if self.fields == ["NULL", "NULL"]:
            return {}
        present = None
        if self.raw:
            present = {
                r[0]
                for r in self.navy.db.execute(
                    "SELECT DISTINCT tag FROM reports WHERE frame=? AND kind='equipment'",
                    (frame,),
                )
            }
        return {
            tag: (ships, convoys)
            for tag, ships, convoys in self.navy.db.execute(
                f"""SELECT code,{",".join(self.fields)} FROM metrics
                    WHERE frame=? AND scope='country'""",
                (frame,),
            )
            if present is None or tag in present
        }

    def changes(self, previous, frame, reports):
        """Credit a hull once. The recipient of a new ship may differ from its builder."""
        new = defaultdict(list)
        refits = Counter()
        if not self.hulls:
            return new, refits
        ships = (
            "ships"
            if "ships" in self.navy.tables
            else "(SELECT NULL frame,NULL ship,NULL tag,NULL definition)"
        )
        for tag, ship, old, rev, definition, owner in self.navy.db.execute(
            f"""SELECT c.tag,c.ship,c.old_model,m.revision,s.definition,p.tag
                FROM ship_changes c LEFT JOIN {self.navy.models} m USING(frame,model)
                LEFT JOIN {ships} s USING(frame,ship)
                LEFT JOIN {ships} p ON p.frame=? AND p.ship=c.ship WHERE c.frame=?""",
            (previous, frame),
        ):
            if old is not None:
                # A refit and transfer can land on the same tick. The old
                # owner's counter then records the work, not the recipient's.
                refits[owner or tag] += 1
            elif ship not in self.seen:
                kind = (
                    definition
                    if definition in SHIPS
                    else self.navy.classes.get(rev, "other")
                )
                new[tag].append((ship, kind, rev))
            self.seen.add(ship)

        def reported(tag):
            before = self.previous.get(tag, (None,))[0]
            after = reports.get(tag, (None,))[0]
            return _delta(before, after)

        # A scripted grant does not increase a dockyard counter. Only move
        # a delivery if one active yard had this exact design in its queue
        # and its report confirms the otherwise unmatched completion.
        if "production" in self.navy.tables:
            for tag, hulls in list(new.items()):
                if reported(tag) != refits[tag]:
                    continue
                for hull in hulls.copy():
                    yards = self.navy.db.execute(
                        f"""SELECT DISTINCT tag FROM production JOIN {self.navy.models} USING(frame,model)
                            WHERE frame=? AND revision=? AND kind='N' AND speed>0
                            AND NOT coalesce(repair,0) AND NOT coalesce(conversion,0)""",
                        (previous, hull[2]),
                    ).fetchall()
                    if len(yards) == 1:
                        builder = yards[0][0]
                        if (
                            reported(builder)
                            == refits[builder] + len(new.get(builder, ())) + 1
                        ):
                            hulls.remove(hull)
                            new[builder].append(hull)
        return new, refits

    def record(self, result, plan, previous, frame, start, end, rates):
        reports = self.reports(frame)
        new, refits = self.changes(previous, frame, reports)
        issued = {}
        work = defaultdict(set)
        for tag, task, kind in rates:
            if task == "output":
                work[tag].add(kind or "other")
        # Duplicate timestamps can straddle the daily production tick. Count
        # deliveries once, including on those pairs. Midnight closes December.
        years = [y for y, _ in split_years(start, end)] or [(end - 1) // YEAR - 5000]
        for tag in sorted(work.keys() | new.keys() | reports.keys()):
            before = self.previous.get(tag, (None, None))
            after = reports.get(tag, (None, None))
            if tag not in work and tag not in new and before == after:
                continue
            side = side_at(plan, tag, previous)
            if not side:
                continue
            metric = result[side]["output"]
            kinds = work[tag]
            convoys = _delta(before[1], after[1])
            # A first cumulative report of zero rules out any prior delivery.
            if self.raw and after[1] == 0 and tag not in self.previous:
                convoys = 0
            if convoys or "convoy" in kinds:
                self.add(metric, years, tag, "convoy", convoys)
            # The game's ship counter ALSO rises on refits. Use it only to
            # corroborate new IDs. Scripted grants can spawn new IDs without
            # a local construction line or any increase in the report.
            ships = _delta(before[0], after[0])
            observed = Counter(kind for _, kind, _ in new[tag])
            seen = len(new[tag]) + refits[tag]
            reported = ships == seen
            for ship, kind, _ in new[tag]:
                if reported or kind in kinds:
                    issued[ship] = side
            for kind in sorted((kinds | observed.keys()) - {"convoy"}):
                if kind not in kinds and not reported:
                    continue
                qty = observed[kind] if self.hulls else None
                if ships is not None and ships > seen:
                    # A ship may have sunk between saves. No extra ID can be
                    # inferred from a report that also includes conversions.
                    self.add(metric, years, tag, kind, None)
                self.add(
                    metric, years, tag, kind, qty, estimated=bool(qty) and not reported
                )
        self.previous = reports
        return issued

    @staticmethod
    def add(metric, years, tag, kind, qty, *, estimated=False):
        count_units(metric, tag, kind, qty, estimated=estimated)
        # A gap spanning New Year dates the delivery only to the interval.
        # Keep whole hulls on the observation date and flag both years.
        annual = metric["annual"]
        if annual and years[-1] < min(annual):
            # The range may start on the first of two identical Jan 1 saves.
            years = [min(annual)]
        for year in years:
            if year in annual:
                count_units(
                    annual[year],
                    tag,
                    kind,
                    qty if year == years[-1] or not qty else None,
                    estimated=estimated or (len(years) > 1 and bool(qty)),
                )
