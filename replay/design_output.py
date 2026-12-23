"""Completed units for the same intervals and lines as a designer's IC."""

import gzip
import json
from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby
from math import floor
from typing import NamedTuple

from .design_conversions import conversions


@dataclass
class Output:
    produced: int = 0
    converted: int = 0
    estimated: bool = False
    missing: bool = False
    classified: bool = True

    def add(self, other):
        self.produced += other.produced
        self.converted += other.converted
        self.estimated |= other.estimated
        self.missing |= other.missing
        self.classified &= other.classified


class Line(NamedTuple):
    frame: int
    tag: str
    kind: str
    line: int
    model: int
    revision: int
    active: int
    speed: float
    cost: float | None
    progress: float | None
    end: float | None
    remaining: int | None
    conversion: int | None

    def estimate(self, days):
        if not self.cost or self.cost < 0:
            return None
        # The saved 'produced' is IC carried into the next item. Do not pool
        # unfinished items across factories on different lines or model swaps.
        budget = (self.progress or 0) + self.speed * days
        if self.end is None:
            count = floor(round(budget, 5) / self.cost + 1e-9)
        else:
            count = round((budget - self.end) / self.cost)
        if self.remaining and self.remaining > 0:
            count = min(count, self.remaining)
        return max(0, count)


def _roles(root):
    # Country reports use the primary equipment role of the imported playset.
    # A medium airframe can be a heavy fighter or a tactical bomber.
    try:
        with gzip.open(root / "rules.gz") as f:
            rules = json.load(f)
        return {
            name: (v.get("role"), v.get("roles", ()))
            for name, v in rules["equipment"].items()
        }
    except (OSError, ValueError, EOFError, KeyError):
        return {}


def _reports(db, first, last, roles):
    totals = defaultdict(dict)
    if roles:
        for i, tag, key, total in db.execute(
            """SELECT frame,tag,category,total FROM reports
               WHERE kind='equipment' AND frame BETWEEN ? AND ?""",
            (first, last),
        ):
            totals[i, tag][key] = total
    return totals


def _increase(totals, i, tag, role):
    before = totals.get((i, tag))
    after = totals.get((i + 1, tag))
    if before and after and role in after:
        # The importer omits zero-valued categories. Require an actual report
        # at both endpoints, never assume a missing country's baseline is zero.
        delta = after[role] - before.get(role, 0)
        if delta >= 0 and delta == int(delta):
            return int(delta)


def _counts(lines, days, delta):
    if delta is not None:
        if len(lines) == 1:
            return [delta]
        if delta == 0:
            return [0] * len(lines)
    counts = [line.estimate(days) for line in lines]
    if delta is None:
        return counts
    # The daily tick can fall on either side of a save, especially at the
    # turn of the month. Infer its count from the class total and the IC
    # carried over on each line. Only use it where the class reconciles.
    if None not in counts and sum(counts) != delta:
        rate = sum(p.speed / p.cost for p in lines)
        credit = sum(((p.progress or 0) - (p.end or 0)) / p.cost for p in lines)
        span = max(0, (delta - credit) / rate)
        for ticks in (round(span), span):
            adjusted = [p.estimate(ticks) for p in lines]
            if sum(adjusted) == delta:
                return adjusted
    # If exactly one queue item has disappeared, the unchanged lines plus
    # the class report can still identify how many of it were finished.
    missing = [i for i, p in enumerate(lines) if p.end is None or counts[i] is None]
    if len(missing) == 1:
        j = missing[0]
        residual = delta - sum(n for i, n in enumerate(counts) if i != j)
        if residual >= 0:
            counts[j] = residual
    return counts


def record(db, first, last, hours, gear, root, see, *, timeline=False):
    roles = _roles(root)
    totals = _reports(db, first, last, roles)
    classes = {
        r: roles.get(t, (None, ()))
        for r, t in db.execute("SELECT revision,type FROM designs")
    }
    extra = (
        conversions(db, root)
        if any(d.kind in ("tank", "air") for d in gear.values())
        else set()
    )
    # Match the next snapshot only to the very same queue item. Keep the
    # owner/camp, revision, operation, price and rate at the left endpoint.
    rows = db.execute(
        """SELECT p.frame,p.tag,p.kind,p.line,p.model,m.revision,p.active,p.speed,
                  p.cost,p.progress,n.progress,p.remaining,p.conversion
           FROM production p CROSS JOIN models m USING(frame,model)
           LEFT JOIN production n ON p.kind='M' AND n.frame=p.frame+1 AND n.frame<=?
             AND n.tag=p.tag AND n.kind=p.kind AND n.line=p.line AND n.model=p.model
             AND n.repair=0
           WHERE p.frame BETWEEN ? AND ? AND p.kind IN ('M','N') AND p.speed>0
             AND p.active>0 AND p.repair=0 ORDER BY p.frame,p.tag""",
        (last, first, last),
    )
    for (i, tag), group in groupby(rows, key=lambda r: (r[0], r[1])):
        daily = {}
        days = (hours[i + 1] - hours[i]) / 24 if i < last else 0
        batches = defaultdict(list)
        for values in group:
            p = Line(*values)
            design = gear.get(p.revision)
            output = None
            if design and (design.kind == "ship") == (p.kind == "N"):
                row = see(i, tag, design)
                row.factories[i] += p.active
                row.ic += p.speed * days
                output = row.output
                if timeline:
                    row.costs[i] += p.speed * days
                    if p.kind == "M" and i < last:
                        daily[p.revision] = row
                        output = row.completions.setdefault(i, Output())
            if p.kind == "M" and i < last:
                # An item can count towards several reports (e.g. a flame
                # tank is also armour). Include auxiliary lines in the class
                # balance, but attribute each item only via its primary role.
                role, memberships = classes.get(p.revision, (None, ()))
                batches[role].append((p, output))
                for other in memberships:
                    if other != role:
                        batches[other].append((p, None))
        for role, batch in batches.items():
            if not any(output for _, output in batch):
                continue
            delta = _increase(totals, i, tag, role)
            if not days and not delta:
                continue
            lines, outputs = zip(*batch)
            counts = _counts(lines, days, delta)
            for p, output, count in zip(lines, outputs, counts):
                if output is None:
                    continue
                if count is None:
                    output.missing = True
                    continue
                output.estimated |= delta is None or len(lines) > 1
                if p.conversion or (extra and (i, tag, p.line, p.model) in extra):
                    output.converted += count
                else:
                    output.produced += count
                    output.classified &= extra is not None
        for row in daily.values():
            row.output.add(row.completions[i])
