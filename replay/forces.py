"""Forces in one frame of an HOI4 SQLite archive. See forces() for the JSON schema."""

import sqlite3
from itertools import batched

_SCALE = 100_000  # hoi4::scale in parser/hoi4.hpp, for stock.amount_raw only


def is_artillery(category: str, type: str) -> bool:
    """Identify field and rocket artillery from designs.category and designs.type.

    Include self-propelled artillery (tank_artillery) and motorised rocket
    launchers even when their game keys omit "artillery". Exclude anti-tank
    and anti-aircraft weapons. Counts refer to guns or launchers. The division
    template determines the composition of each battery.
    """
    if category in ("anti_tank", "anti_air", "tank_destroyer", "tank_aa"):
        return False
    if "anti_tank" in type or "anti_air" in type:
        return False
    return category in ("artillery", "tank_artillery") or type.startswith(
        (
            "artillery_equipment",
            "rocket_artillery_equipment",
            "motorized_rocket_equipment",
        )
    )


def _quantity(raw):
    return raw // _SCALE if raw % _SCALE == 0 else raw / _SCALE


def _by_id(cur, sql, ids, *params):
    # Some SQLite builds allow only 999 parameters. Interpolate only the
    # placeholders into SQL and skip the query when there are no IDs.
    for batch in batched(ids, 900):
        marks = ",".join("?" * len(batch))
        yield from cur.execute(sql.format(marks), (*params, *batch))


def _select(cur, sql, frame, filters, order):
    params = [frame]
    for column, value in filters:
        if value is not None:
            sql += f" AND {column} = ?"
            params.append(value)
    cur.execute(f"{sql} ORDER BY {order}", params)
    columns = [c[0] for c in cur.description]
    return [dict(zip(columns, row)) for row in cur]


def _units(cur, frame, province, front, tag, side, *, wings):
    local = province is not None or front is not None
    extra = "u.template"
    join = ""
    if wings:
        extra = """u.role, u.pool, u.base, u.capacity, u.transferring_to, u.deployment,
                   b.state AS base_state, b.carrier, b.carrier_province, b.capacity AS base_capacity"""
        join = "LEFT JOIN bases b ON b.frame=u.frame AND b.base=u.base"
    rows = _select(
        cur,
        f"""
        SELECT u.unit AS id, u.tag, u.logical, u.combat_tag, u.side AS combat_side,
               c.side AS origin_side, u.name, u.name_type, u.name_order, u.province,
               u.x, u.y, u.front, u.reason, u.nearest_x, u.nearest_y, u.distance_px,
               u.people, u.required, u.strength, u.organisation, u.experience, u.fuel, {extra}
        FROM units u JOIN countries c ON c.frame=u.frame AND c.tag=u.tag
        {join}
        WHERE u.frame=?""",
        frame,
        (
            ("u.kind", "W" if wings else "D"),
            ("u.province", province),
            ("u.front", front),
            ("u.tag", tag),
            ("u.side" if local else "c.side", side),
        ),
        "u.unit",
    )
    for row in rows:
        row["side"] = row["combat_side" if local else "origin_side"]
        row["stock"] = []
        if wings:
            row["type"] = row["role"]
        else:
            row["personnel"] = []
    return rows


# Task force IDs can overlap between types 51 and 61. If task force data
# is missing, fall back to the position in ships. The home port may differ.
_POSITION = "coalesce(nullif(t.province,0),nullif(s.province,0))"


def _ships(cur, frame, province, tag, side):
    return _select(
        cur,
        f"""
        SELECT s.ship AS id, s.tag, c.side, s.name, s.name_type, s.name_order,
               s.definition AS type, nullif(s.model,0) AS model, s.exile_tag,
               s.manpower AS people, s.max_manpower AS required, s.strength,
               s.organisation, s.experience, s.critical_damage, s.sunk_convoys,
               {_POSITION} AS province, p.x, p.y, s.fleet, t.fleet_name,
               s.force_type, s.task_force, t.name AS task_force_name, t.logical,
               t.home_base, t.mission, t.activity, t.repair_target,
               t.fuel AS task_force_fuel, t.requested AS task_force_requested
        FROM ships s JOIN countries c ON c.frame=s.frame AND c.tag=s.tag
        LEFT JOIN task_forces t ON t.frame=s.frame AND t.force_type=s.force_type
                               AND t.task_force=s.task_force
        LEFT JOIN provinces p ON p.province={_POSITION}
        WHERE s.frame=?""",
        frame,
        (
            ("s.tag", tag),
            ("c.side", side),
            (_POSITION, province),
        ),
        "s.ship",
    )


def _templates(cur, frame, divisions):
    units = {d["id"]: d for d in divisions}
    for unit, tag, actual, required in _by_id(
        cur,
        """
            SELECT division, source_tag, actual, required FROM personnel
            WHERE frame=? AND division IN ({}) ORDER BY division,source_tag""",
        units,
        frame,
    ):
        units[unit]["personnel"].append([tag, actual, required])

    ids = {d["template"] for d in divisions if d["template"] is not None}
    templates = {}
    for tid, revision, name, country, group, kind, battalion in _by_id(
        cur,
        """
            SELECT dt.template, dt.revision, t.name, t.country, t.name_group, b.kind, b.type
            FROM division_templates dt JOIN templates t USING(revision)
            LEFT JOIN battalions b USING(revision)
            WHERE dt.frame=? AND dt.template IN ({}) ORDER BY dt.template,b.rowid""",
        ids,
        frame,
    ):
        if tid not in templates:
            templates[tid] = {
                "revision": revision,
                "name": name,
                "country": country,
                "name_group": group,
                "battalions": [],
            }
        if kind is not None:
            templates[tid]["battalions"].append([kind, battalion])
    for d in divisions:
        template = templates.get(d["template"])
        d["type"] = template["name"] if template else ""
    return {str(k): v for k, v in templates.items()}


def _models(cur, frame, ids):
    models = {}
    for mid, rev, parent, name, type_, creator, category, slot, module in _by_id(
        cur,
        """
            SELECT m.model, m.revision, d.parent, d.name, d.type, d.creator, d.category,
                   a.slot, a.module
            FROM models m JOIN designs d USING(revision) LEFT JOIN modules a USING(revision)
            WHERE m.frame=? AND m.model IN ({}) ORDER BY m.model,a.rowid""",
        ids,
        frame,
    ):
        if mid not in models:
            models[mid] = {
                "revision": rev,
                "parent": parent,
                "name": name,
                "type": type_,
                "creator": creator,
                "category": category,
                "modules": [],
            }
        if slot is not None:
            models[mid]["modules"].append([slot, module])
    return models


def _equipment(cur, frame, divisions, wings, ships, totals):
    ids = {s["model"] for s in ships if s["model"] is not None}
    for kind, rows in (("D", divisions), ("W", wings)):
        units = {row["id"]: row for row in rows}
        for unit, model, raw in _by_id(
            cur,
            """
                SELECT unit, model, amount_raw FROM stock
                WHERE frame=? AND kind=? AND unit IN ({}) AND amount_raw<>0
                ORDER BY unit,seq""",
            units,
            frame,
            kind,
        ):
            units[unit]["stock"].append([model, raw])
            ids.add(model)

    models = _models(cur, frame, ids)
    tanks = {mid for mid, m in models.items() if m["category"] == "tank"}
    guns = {mid for mid, m in models.items() if is_artillery(m["category"], m["type"])}
    # Sum raw integers before conversion. Fractions across different
    # models can add up to a whole vehicle.
    for rows, air in ((divisions, False), (wings, True)):
        for row in rows:
            armour = artillery = planes = 0
            for item in row["stock"]:
                mid, raw = item
                if air:
                    planes += raw
                elif mid in tanks:
                    armour += raw
                elif mid in guns:
                    artillery += raw
                item[1] = _quantity(raw)
            row["tanks"] = _quantity(armour)
            row["artillery"] = _quantity(artillery)
            row["planes"] = _quantity(planes)
            totals["tanks"] += armour
            totals["artillery"] += artillery
            totals["planes"] += planes
    for key in ("tanks", "artillery", "planes"):
        totals[key] = _quantity(totals[key])
    for ship in ships:
        mid = ship["model"]
        ship["stock"] = [[mid, 1]] if mid is not None else []
        ship["model_name"] = models.get(mid, {}).get("name", "")
    return {str(k): v for k, v in models.items()}


def forces(
    db: sqlite3.Connection,
    frame: int,
    *,
    province: int | None = None,
    front: int | None = None,
    tag: str | None = None,
    side: str | None = None,
    district: int | None = None,
    zones: dict | None = None,
    radius_px: float | None = None,
    sides: dict | None = None,
) -> dict:
    """Return the forces in a frame (an ID from frames) as JSON-compatible data.

    Only SELECT queries are issued. Filters intersect. Set a filter to None to
    disable it, or omit all filters for worldwide coverage. A front ID is local
    to the frame and excludes ships. The tag always identifies the unit's own
    country. The side (e.g. 'F:1' or 'SPR') is both a filter and a result field.
    A province, front or district query uses combat_side, derived from combat_tag
    to account for volunteers. Other queries use origin_side, derived from tag.
    Ships count towards their owner's side. A district selects only divisions
    outside the front lines, using the province-to-district mapping in zones.
    The optional radius_px limits how far a division can be from its front.

    The divisions, wings and ships arrays are sorted by id. IDs are unique
    within each array. The saved name can be empty when the game generates a
    name from name_type and name_order. Values for strength (HP), organisation,
    experience and fuel are in game units without conversion to percentages.
    The people field gives current manpower. Coordinates x and y are in map
    pixels from the top left. The province can be null. For divisions and
    wings, reason explains the front assignment. The fields nearest_x,
    nearest_y and distance_px give the nearest point and its distance.

    * Divisions use type for the template name and template for its ID.
      Each templates[str(ID)] has name, country, revision, name_group and
      battalions as [[line|support, type], ...], including repeated entries.
      The personnel list contains [[source tag, actual, required], ...].
    * Air wings use type for the role and take their position from the air
      base or carrier. Both base and pool are IDs. Base details include
      base_state, carrier (ship ID), carrier_province and base_capacity.
      The capacity field holds the wing's count, while planes sums its actual
      aircraft. The transferring_to and deployment fields come directly from
      the database. The parser may default required, strength, organisation
      and fuel to zero for wings.
    * Ships use type for the class, model for the design ID, model_name for
      the design name and required for max_manpower. Position comes from the
      task force (force_type, task_force) at the centre of its province.
      Fields fleet_name, task_force_name, home_base, mission, activity,
      repair_target, task_force_fuel and task_force_requested describe the
      entire task force or fleet. Never sum task force fuel across ships.

    The stock list contains [[model ID, quantity], ...] in save order, omitting
    zeros. Quantities are amount_raw / 100000 with up to five decimal places.
    A ship has one hull of a known model or [] if its ID is missing. Only
    models in stock appear in models[str(ID)], with name, type, creator,
    category, revision, parent (an ID) and modules as [[slot, module], ...].
    The creator designed the model. A foreign design alone does not establish
    that equipment was captured in battle.

    In totals, divisions, wings and ships count objects. The people and
    required fields give actual and authorised manpower for divisions only.
    Crew counts are separate in sailors and air_crew. The tanks field counts
    models in the tank category and artillery uses is_artillery, both within
    divisions. The planes field counts actual aircraft in wings. These totals
    exclude stockpiles.
    """
    cur = db.cursor()
    cur.row_factory = None  # Leave the caller's connection settings intact.
    try:
        # With synthetic camps, use the combat side on a front (including
        # volunteers), and the country of origin in the global roster.
        local = front is not None or province is not None or district is not None
        actual = None if sides is not None else side

        def regroup(units):
            if sides is None:
                return units
            result = []
            for u in units:
                if "combat_side" in u:
                    u["origin_side"] = sides.get(u["tag"], u["tag"])
                    u["combat_side"] = sides.get(u["combat_side"], u["combat_side"])
                    u["side"] = u["combat_side" if local else "origin_side"]
                else:
                    u["side"] = sides.get(u["tag"], u["tag"])
                if not side or side == u["side"]:
                    result.append(u)
            return result

        divisions = regroup(
            _units(
                cur,
                frame,
                province,
                front,
                tag,
                None if district is not None else actual,
                wings=False,
            )
        )
        if radius_px is not None:
            for d in divisions:
                if (
                    d["front"]
                    and d["distance_px"] is not None
                    and d["distance_px"] > radius_px
                ):
                    d.update(nearest_front=d["front"], front=None, reason="distance")
            if front is not None:
                divisions = [d for d in divisions if d["front"] is not None]
        if district is not None:
            divisions = [
                d
                for d in divisions
                if not d["front"]
                and (not side or d["combat_side"] == side)
                and zones.get(d["province"], 0) == district
            ]
            for d in divisions:
                d["side"] = d["combat_side"]
            wings, ships = [], []
        else:
            wings = regroup(
                _units(cur, frame, province, front, tag, actual, wings=True)
            )
            ships = (
                regroup(_ships(cur, frame, province, tag, actual))
                if front is None
                else []
            )
        totals = {
            "divisions": len(divisions),
            "wings": len(wings),
            "ships": len(ships),
            "people": sum(d["people"] for d in divisions),
            "required": sum(d["required"] for d in divisions),
            "sailors": sum(s["people"] for s in ships),
            "air_crew": sum(w["people"] for w in wings),
            "tanks": 0,
            "artillery": 0,
            "planes": 0,
        }
        templates = _templates(cur, frame, divisions)
        models = _equipment(cur, frame, divisions, wings, ships, totals)
        return {
            "divisions": divisions,
            "wings": wings,
            "ships": ships,
            "totals": totals,
            "templates": templates,
            "models": models,
        }
    finally:
        cur.close()
