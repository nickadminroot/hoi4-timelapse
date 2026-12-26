"""Distinct land combats witnessed for each player and division template revision."""

from collections import defaultdict
from typing import NamedTuple

from .clashes import _branches

# As in design_observations._LAND, resolve the division and its owner at
# this save. Keep the combat number: one unit can fight in two at once.
_PARTICIPANTS = """
    SELECT DISTINCT p.battle,u.tag,t.revision
    FROM land_participants p
    CROSS JOIN division_ids d USING(id_type,raw_id)
    CROSS JOIN units u ON u.frame=p.frame AND u.kind='D' AND u.unit=d.unit
    CROSS JOIN division_templates t ON t.frame=p.frame AND t.template=u.template
    WHERE p.frame=? AND u.people>0 AND t.revision IS NOT NULL
"""


class _Combat(NamedTuple):
    identity: tuple[int, int]
    province: int
    duration: int
    earliest: int
    latest: int


def _running(db, frame, hour, previous):
    current = {}
    for battle, province, duration in db.execute(
        """SELECT DISTINCT battle,province,duration FROM land_combat
           WHERE frame=? AND province>0 AND duration>=0""",
        (frame,),
    ):
        # Even at the same save date the game can be on either side of its
        # combat tick. The inferred start may span one hour over the entire
        # fight. Comparing only consecutive durations would allow drift and
        # miss a recycled ID with a longer duration after a sparse interval.
        start = hour - duration
        old = previous.get(battle)
        if old and old.province == province and duration >= old.duration:
            low, high = min(old.earliest, start), max(old.latest, start)
            if high - low <= 1:
                current[battle] = _Combat(old.identity, province, duration, low, high)
                continue
        # A province and start hour alone can describe simultaneous combats.
        current[battle] = _Combat((frame, battle), province, duration, start, start)
    return current


def battle_ids(db, first, last, periods) -> dict[tuple[str, int], set[tuple[int, int]]]:
    """Map (owner, revision) to sets of (first observed frame, live combat ID).

    Both the cut and the attendance spans include their endpoints. Only a
    division on the combat front proves use of its revision. Journal reports
    have separate save-local IDs and no division references, so they cannot
    establish a template for fights entirely between saves.
    """
    required = {
        "frames",
        "units",
        "land_combat",
        "land_participants",
        "division_ids",
        "division_templates",
    }
    if not periods or not required.issubset(
        name
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    ):
        return {}

    result = defaultdict(set)
    for frames, hours in _branches(db):
        if frames[-1] < first or frames[0] > last:
            continue
        # Track the full branch prefix, even without a player or a resolved
        # participant, so that unions across revisions and cuts stay stable.
        active = {}
        for i, hour in zip(frames, hours):
            if i > last:
                break
            active = _running(db, i, hour, active)
            if i < first or not active:
                continue
            for battle, tag, revision in db.execute(_PARTICIPANTS, (i,)):
                if battle in active and any(
                    a <= i <= b for a, b in periods.get(tag, ())
                ):
                    result[tag, revision].add(active[battle].identity)
    return dict(result)
