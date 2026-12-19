"""Observed service of a single participant selected in replay.forces."""

import sqlite3

from .core import rows
from .forces import _POSITION, _quantity, is_artillery

# Keep frames on the outside of each lookup. All three large tables have
# frame FIRST in their primary key. A scan by unit alone can touch millions
# of rows. The divisions and air_wings views resolve templates, bases and
# plane counts in the corresponding frame, including on v2 archives.
_RUN = """
    WHERE f.run=(SELECT run FROM frames WHERE frame=:frame) ORDER BY f.frame"""
_UNITS = (
    """
    SELECT f.frame, u.tag, u.name, u.name_type, u.name_order, u.province, u.x, u.y,
           u.logical, u.combat_tag, u.side AS combat_side, u.front, u.people, u.required,
           u.strength, u.organisation, u.experience, u.fuel, {fields}
    FROM frames f CROSS JOIN {source} u ON u.frame=f.frame AND u.unit=:unit
    {joins}"""
    + _RUN
)
_DIVISIONS = _UNITS.format(
    source="divisions",
    fields="u.template, u.template_revision, coalesce(u.template_name,'') AS type, u.name_group",
    joins="",
)
_WING_FIELDS = """u.role, u.role AS type, u.pool, u.base, u.base_state, u.carrier,
                  u.capacity, u.planes, u.transferring_to, u.deployment"""
_WINGS = _UNITS.format(source="air_wings", fields=_WING_FIELDS, joins="")
_MISSIONS = _UNITS.format(
    source="air_wings",
    fields=_WING_FIELDS
    + """, a.region, a.mission, a.active, a.executing, a.effective_planes,
                              a.effectiveness, a.superiority, a.accidents, a.accident_delta""",
    joins="LEFT JOIN air_missions a ON a.frame=f.frame AND a.tag=u.tag AND a.unit=u.unit",
)
_SHIPS = (
    f"""
    SELECT f.frame, s.tag, s.name, s.name_type, s.name_order, {_POSITION} AS province, p.x, p.y,
           s.manpower AS people, s.max_manpower AS required, s.strength, s.organisation,
           s.experience, s.critical_damage, s.sunk_convoys, s.definition AS type,
           nullif(s.model,0) AS model, coalesce(d.name,'') AS model_name, s.exile_tag,
           s.fleet, t.fleet_name, s.force_type, s.task_force, t.name AS task_force_name,
           t.mission, t.activity
    FROM frames f CROSS JOIN ships s ON s.frame=f.frame AND s.ship=:unit
    LEFT JOIN task_forces t ON t.frame=f.frame AND t.force_type=s.force_type AND t.task_force=s.task_force
    LEFT JOIN provinces p ON p.province={_POSITION}
    LEFT JOIN models m ON m.frame=f.frame AND m.model=nullif(s.model,0)
    LEFT JOIN designs d ON d.revision=m.revision"""
    + _RUN
)


def _equipment(db, points, unit):
    # Accumulate in raw units just like forces(). Do not use a design from
    # another snapshot to classify a missing model, even for the same ID.
    first = points[0]["frame"]
    for point in points:
        point["tanks"] = point["artillery"] = 0
    for frame, raw, category, model_type in db.execute(
        """SELECT f.frame, s.amount_raw, d.category, d.type
           FROM frames f CROSS JOIN stock s ON s.frame=f.frame AND s.kind='D' AND s.unit=?
           JOIN models m ON m.frame=f.frame AND m.model=s.model
           JOIN designs d ON d.revision=m.revision
           WHERE f.frame BETWEEN ? AND ? AND s.amount_raw<>0""",
        (unit, first, points[-1]["frame"]),
    ):
        point = points[frame - first]
        if category == "tank":
            point["tanks"] += raw
        elif is_artillery(category, model_type or ""):
            point["artillery"] += raw
    for point in points:
        point["tanks"] = _quantity(point["tanks"])
        point["artillery"] = _quantity(point["artillery"])


def _boundary(a, b, kind):
    if b["frame"] != a["frame"] + 1:
        return "перерыва в наблюдениях"
    if a["tag"] != b["tag"]:
        return "смены страны"
    if kind != "D" and a["type"] != b["type"]:
        return "смены класса корабля" if kind == "S" else "смены роли авиакрыла"
    if a["name"] and b["name"]:
        return "смены названия" if a["name"] != b["name"] else None
    if kind == "W" or (kind == "D" and a["template"] != b["template"]):
        return None
    if (
        a["name_order"] is not None
        and b["name_order"] is not None
        and (a["name_type"], a["name_order"]) != (b["name_type"], b["name_order"])
    ):
        return "смены номера в названии"
    return None


def route(db: sqlite3.Connection, frame: int, kind: str, unit: int) -> dict:
    """Return {kind, unit, first, last, points, warning} for one observed stint.

    frame is a frames.frame ID, unit is forces()'s id within divisions (D),
    wings (W) or ships (S). first and last are inclusive. Each point is an
    actual save in ascending frame order. Fields shared with forces() have
    the same units and meaning. front is local to that frame. W positions
    follow the base or carrier, not sorties. As in forces(), W required,
    strength, organisation and fuel may be parser defaults. v3 adds the raw
    air_missions fields, nullable when no mission row exists.

    The archive has no unique lifetime token. Require consecutive frame IDs
    within one run and the same kind, unit and owning tag. A transfer ends
    service for that owner, even if the same vessel was handed over. Changing
    combat_tag (volunteers), base, pool, task force, division template or ship
    model is allowed. A new template may assign a new generated division
    number. Otherwise conflicting known names/numbers, wing roles and ship
    classes conservatively split the track, even for a possible rename/refit.
    warning is a Russian string for a split within this run, otherwise None.
    Reuse between saves with identical identifiers and matching attributes
    cannot be detected. Endpoints do not prove formation or destruction.
    """
    if kind not in ("D", "W", "S"):
        raise ValueError("Укажите тип части D, W или S")
    if any(type(i) is not int or not 0 < i < 2**63 for i in (frame, unit)):
        raise ValueError("Проверьте номер кадра и идентификатор части")

    if kind == "D":
        query = _DIVISIONS
    elif kind == "S":
        query = _SHIPS
    else:
        query = (
            _MISSIONS
            if db.execute("PRAGMA user_version").fetchone()[0] >= 3
            else _WINGS
        )
    matches = rows(db, query, {"frame": frame, "unit": unit})
    anchor = next((i for i, p in enumerate(matches) if p["frame"] == frame), None)
    if anchor is None:
        raise ValueError("В выбранном кадре нет такой части")

    left = right = anchor
    reasons = []
    while left > 0:
        if reason := _boundary(matches[left - 1], matches[left], kind):
            reasons.append(reason)
            break
        left -= 1
    while right + 1 < len(matches):
        if reason := _boundary(matches[right], matches[right + 1], kind):
            if reason not in reasons:
                reasons.append(reason)
            break
        right += 1
    points = matches[left : right + 1]
    if kind == "D":
        _equipment(db, points, unit)
    warning = f"Маршрут ограничен из-за {' и '.join(reasons)}." if reasons else None
    return {
        "kind": kind,
        "unit": unit,
        "first": points[0]["frame"],
        "last": points[-1]["frame"],
        "points": points,
        "warning": warning,
    }
