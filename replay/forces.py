"""Состав сил в одном кадре SQLite-архива HOI4. Контракт JSON см. в forces()."""

import sqlite3
from itertools import batched

_SCALE = 100_000  # hoi4::scale в parser/hoi4.hpp, только для stock.amount_raw


def is_artillery(category: str, type: str) -> bool:
    """Признак полевой или реактивной артиллерии по designs.category и designs.type.

    Включает артиллерийские САУ (tank_artillery) и моторизованные РСЗО,
    у которых в игровом ключе нет слова artillery. Исключает ПТО и ПВО.
    Количество означает орудия или установки. Состав батарей задан шаблоном.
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
    # В некоторых сборках SQLite предел — 999 параметров. В текст SQL
    # подставляем только знаки параметров, а пустой набор пропускаем.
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


# У типов 51 и 61 могут совпадать номера соединений. Для позиции корабля
# при отсутствии данных соединения используем копию из ships, не порт приписки.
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
    # Суммируем в целых до пересчёта. Дробные остатки разных моделей
    # могут в сумме давать целое количество машин.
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
    """Вернуть JSON-совместимый состав сил в кадре frame (ID из frames).

    Только SELECT. Фильтры пересекаются, None снимает фильтр. Без фильтров
    возвращается весь мир. front локален для кадра и исключает корабли.
    tag всегда страна части. side (например 'F:1' или 'SPR') одновременно
    поле результата и фильтр. Для province и/или front это боевая сторона
    (combat_side, по combat_tag с учётом добровольцев), иначе сторона страны
    происхождения (origin_side, по tag). Корабли учитываются за владельца.

    divisions, wings, ships — массивы по id, ID уникален в пределах массива.
    name — сохранённое имя, иногда пустое, когда игра генерирует его по
    name_type/name_order. Числа strength (HP), organisation, experience и
    fuel уже в игровых единицах, без пересчёта в проценты. people — текущий
    личный состав. x,y в пикселях карты от левого верхнего угла. province
    может быть null. У дивизий и крыльев reason объясняет назначение front,
    nearest_x, nearest_y и distance_px дают ближайшую точку и расстояние.

    * У дивизий type — имя шаблона, template — его ID. В templates[str(ID)]
      есть name, country, revision, name_group и battalions [[line|support,
      тип], ...] с повторами. personnel = [[тег источника, факт, штат], ...].
    * У крыльев type = role, позиция по базе/авианосцу, base и pool — ID,
      base_state, carrier (ID корабля), carrier_province, base_capacity —
      сведения о базе. capacity — поле count крыла, planes — сумма техники.
      transferring_to и deployment переданы как в БД. У крыльев required,
      strength, organisation, fuel могут быть нулевыми по умолчанию парсера.
    * У кораблей type — класс, model — ID чертежа, model_name — имя чертежа,
      required — max_manpower. Позиция по соединению (force_type, task_force),
      координаты центра провинции. fleet_name, task_force_name, home_base,
      mission, activity, repair_target, task_force_fuel и task_force_requested
      относятся ко всему соединению/флоту, топливо по кораблям не суммировать.

    stock = [[ID модели, количество], ...] в порядке сейва, без нулей,
    amount_raw / 100000, до пяти знаков после запятой. У корабля один корпус
    известной модели либо [] при отсутствии ID. models[str(ID)] содержит
    name, type, creator, category, revision, parent (ID), modules [[слот,
    модуль], ...] только для моделей из stock. creator — разработчик, сам
    по себе иностранный чертёж не доказывает захват техники в бою.

    В totals divisions/wings/ships — числа объектов. people и required — факт
    и штат только дивизий, sailors и air_crew — экипажи отдельно. tanks —
    модели категории tank, artillery — по is_artillery, обе суммы в дивизиях.
    planes — фактические самолёты в крыльях. Складские резервы не входят.
    """
    cur = db.cursor()
    cur.row_factory = None  # Сохраняем настройки соединения вызывающей стороны.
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
