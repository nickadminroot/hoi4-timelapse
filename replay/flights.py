"""Regional air history for an interval and executing wings at its endpoint."""

import sqlite3
from collections import defaultdict
from itertools import groupby
from operator import itemgetter

from .core import rows

_LOSSES = (
    "total",
    "air_combat",
    "aa",
    "accident",
    "bombed",
    "armored_train",
    "kamikaze",
)
_DAMAGE = ("buildings", "divisions", "ships", "trains", "trucks", "railway_guns")


def damage_source(db):
    # Old imports contain only non-negative regional deltas. New ones also
    # reconcile the signed values with individual, time-matched strikes.
    if db.execute("SELECT 1 FROM sqlite_schema WHERE name='air_impact'").fetchone():
        return "air_impact"
    return "air_damage"


def _score():
    return {"own": dict.fromkeys(_LOSSES, 0), "enemy": dict.fromkeys(_LOSSES, 0)}


def _history():
    return dict(
        **_score(), dealt=dict.fromkeys(_DAMAGE, 0), taken=dict.fromkeys(_DAMAGE, 0)
    )


def _interval(db, result, match, params):
    classes = defaultdict(_score)
    regions = defaultdict(_history)
    # Including side lets the (tag, side, frame) indexes bound short intervals.
    where = f"frame>? AND frame<=? AND {match} AND side IN ('own','enemy')"
    sums = ",".join(f"sum({key})" for key in _LOSSES)
    for region, aircraft, side, *values in db.execute(
        f"""
            SELECT region,aircraft,side,{sums} FROM air_losses
            WHERE {where} GROUP BY region,aircraft,side""",
        params,
    ):
        for target in (result, classes[aircraft], regions[region]):
            for key, count in zip(_LOSSES, values):
                target[side][key] += count

    # The parser converts the game's fixed-point counters to REAL with scale 1e5.
    # Keep the two sides and the target types separate throughout aggregation.
    sums = ",".join(f"sum({key})" for key in _DAMAGE)
    for region, side, *values in db.execute(
        f"""
            SELECT region,side,{sums} FROM {damage_source(db)}
            WHERE {where} GROUP BY region,side""",
        params,
    ):
        direction = "dealt" if side == "enemy" else "taken"
        for key, value in zip(_DAMAGE, values):
            regions[region][direction][key] = round(value, 5)
            result[direction][key] = round(result[direction][key] + value, 5)

    result["classes"] = [dict(aircraft=k, **v) for k, v in sorted(classes.items())]
    result["regions"] = [dict(region=k, **v) for k, v in sorted(regions.items())]
    result["gaps"] = rows(
        db,
        f"""SELECT frame,tag,region,reason FROM air_gaps
        WHERE frame>? AND frame<=? AND (tag='' OR {match})
        ORDER BY frame,tag,region,reason""",
        params,
    )


def _activity(wings):
    # Some mission types omit superiority. Report only recorded contributions
    # and their coverage. Effectiveness is a per-wing fraction, never additive.
    superiority = [w["superiority"] for w in wings if w["superiority"] is not None]
    effective = [w["effective_planes"] for w in wings]
    return {
        "wings": len(wings),
        "planes": round(sum(w["planes"] for w in wings), 5),
        "effective_planes": None if None in effective else sum(effective),
        "superiority": round(sum(superiority), 5) if superiority else None,
        "superiority_wings": len(superiority),
    }


def flights(
    db: sqlite3.Connection, frame: int, tags: list[str], start: int, *, membership=False
) -> dict:
    """Use the selected tags or historical camp membership in (start, frame].

    own/enemy contain losses by cause, also broken down by class and region.
    enemy is the credit recorded for the selected tags. Only enemy.air_combat
    counts air-to-air victories. No individual opponent is identified. dealt
    and taken are damage in game graph units. With gaps, all interval figures
    are known subtotals. Empty-tag gaps apply to every selection.

    active, missions (per region and executing token) and wings are snapshots.
    A wing may execute without a region. Its cumulative accident counter can
    overlap regional history and is deliberately excluded from these totals.
    """
    tables = db.execute("""SELECT count(*) FROM sqlite_schema WHERE name IN
        ('air_losses','air_damage','air_gaps','air_missions','air_wings')""").fetchone()[
        0
    ]
    if tables != 5:
        return {"available": False}
    # The parser starts a new, contiguous run at every rollback/game change.
    first = db.execute(
        """SELECT min(frame) FROM frames
        WHERE run=(SELECT run FROM frames WHERE frame=?)""",
        (frame,),
    ).fetchone()[0]
    if first is None:
        raise ValueError("Кадр не найден")
    start = max(start or first, first)
    if start > frame:
        raise ValueError("Начало интервала позже текущего кадра")

    match = f"tag IN ({','.join('?' * len(tags))})" if tags else "1"
    result = dict(
        available=True,
        start=start,
        frame=frame,
        **_history(),
        classes=[],
        regions=[],
        gaps=[],
    )
    if start < frame:
        if membership:
            _interval(db, result, "in_camp(tag,frame)", (start, frame))
        else:
            _interval(db, result, match, (start, frame, *tags))
    wings = rows(
        db,
        f"""SELECT m.tag,m.unit,m.region,m.mission,m.executing,
        m.effective_planes,m.effectiveness,m.superiority,w.role,w.name,w.name_type,
        w.name_order,w.planes,w.capacity,w.base_state,w.carrier
        FROM air_missions m JOIN air_wings w USING(frame,tag,unit)
        WHERE m.frame=? AND m.active=1 AND m.executing<>'' AND {match}
        ORDER BY m.region,m.executing,m.tag,m.unit""",
        (frame, *tags),
    )
    missions = [
        dict(region=region, executing=token, **_activity(list(group)))
        for (region, token), group in groupby(wings, itemgetter("region", "executing"))
    ]
    result.update(active=_activity(wings), missions=missions, wings=wings)
    return result
