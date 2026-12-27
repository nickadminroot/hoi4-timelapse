"""Completed civilian-to-military factory conversions, grouped by work period."""

import sys
from collections import defaultdict
from itertools import groupby
from pathlib import Path

from .core import packed, snapshot

# One transition per construction line. A disappearing order can also mean
# cancellation, conquest or a replaced queue. Confirm the paired change in
# physical levels in the same state, independently of damage and factory access.
_ORDERS = """
SELECT b.frame, p.tag, p.location, p.active, p.progress, q.progress,
       max(0, p.remaining - coalesce(q.remaining, 0))
FROM production p
JOIN frames a ON a.frame=p.frame
JOIN frames b ON b.frame=a.frame+1 AND b.run=a.run AND b.game_id IS a.game_id AND b.hours>=a.hours
JOIN states s ON s.frame=a.frame AND s.state=p.location AND s.controller=p.tag
JOIN states t ON t.frame=b.frame AND t.state=s.state AND t.owner=s.owner AND t.controller=s.controller
LEFT JOIN production q ON q.frame=b.frame AND q.tag=p.tag AND q.kind=p.kind AND q.line=p.line
    AND q.location=p.location AND q.building=p.building AND q.conversion=1 AND q.repair=0
WHERE p.kind='C' AND p.conversion=1 AND p.building='arms_factory' AND p.repair=0 AND p.allied=0
ORDER BY b.frame,p.tag,p.location
"""


def _completed(db, frame, state, removed):
    levels = {
        (i, kind): level
        for i, kind, level in db.execute(
            """SELECT frame,building,level FROM industry_buildings
            WHERE frame IN (?,?) AND state=? AND building IN ('industrial_complex','arms_factory')""",
            (frame - 1, frame, state),
        )
    }

    def change(kind):
        return levels.get((frame, kind), 0) - levels.get((frame - 1, kind), 0)

    return max(0, min(removed, -change("industrial_complex"), change("arms_factory")))


def periods(db):
    # Pool parallel lines before checking a state so the same building cannot
    # confirm two finishes. A queued but unfunded order cannot hold a series open.
    active = {}
    result = []
    for frame, orders in groupby(db.execute(_ORDERS), lambda row: row[0]):
        work = defaultdict(int)
        for (tag, state), group in groupby(orders, lambda row: row[1:3]):
            removed = 0
            for _, _, _, factories, before, after, drop in group:
                if factories or (after or 0) > (before or 0):
                    work.setdefault(tag, 0)
                removed += drop or 0
            if removed and (count := _completed(db, frame, state, removed)):
                work[tag] += count
        for tag, count in work.items():
            period = active.get(tag)
            if not period or period["end"] != frame - 1:
                period = active[tag] = {"tag": tag, "points": []}
            period["end"] = frame
            if count:
                points = period["points"]
                if not points:
                    result.append(period)
                points.append([frame, count + (points[-1][1] if points else 0)])
    return result


def factory_conversions(database: Path):
    if not database.is_file():
        return []
    with snapshot(database) as db:
        if not db.execute("PRAGMA table_info(industry_buildings)").fetchone():
            return []
        return periods(db)


if __name__ == "__main__":
    sys.stdout.buffer.write(packed(factory_conversions(Path(sys.argv[1]))))
