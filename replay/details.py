"""Drill-downs fetched only for the current selection. Queries never edit the DB."""

from collections import defaultdict

from .core import rows
from .flights import flights
from .forces import _models, forces
from .route import route


def _tags(db, frame, code):
    if not code:
        return ()
    field = "side" if code.startswith("F:") else "tag"
    tags = tuple(
        t
        for (t,) in db.execute(
            f"SELECT tag FROM countries WHERE frame=? AND {field}=?", (frame, code)
        )
    )
    if not tags:
        raise ValueError("Стороны нет в текущем кадре")
    return tags


def _one(db, sql, *args):
    result = rows(db, sql, args)
    return result[0] if result else None


def _ids(db, frame, items):
    return _models(
        db.cursor(), frame, {i["model"] for i in items if i["model"] is not None}
    )


def _where(tags, *fields):
    if not tags:
        return "1", ()
    marks = ",".join("?" * len(tags))
    return "(" + " OR ".join(f"{k} IN ({marks})" for k in fields) + ")", tags * len(
        fields
    )


def economy(db, frame, tags):
    filt, vals = _where(tags, "tag")
    args = (frame, *vals)
    lines = rows(
        db,
        f"""SELECT * FROM output_rates WHERE frame=? AND {filt}
                       ORDER BY tag,kind,priority,line""",
        args,
    )
    resources = defaultdict(list)
    slots = defaultdict(list)
    for tag, k, line, r, quantity, needed in db.execute(
        f"SELECT tag,kind,line,resource,amount,need FROM line_resources WHERE frame=? AND {filt}",
        args,
    ):
        resources[tag, k, line].append((r, quantity, needed))
    for tag, line, slot, eff, share in db.execute(
        f"""SELECT tag,line,slot,efficiency_percent,estimated_factory_ic FROM military_factories
                WHERE frame=? AND {filt} ORDER BY tag,line,slot""",
        args,
    ):
        slots[tag, line].append((slot, eff, share))
    for row in lines:
        tag, k, line = row["tag"], row["kind"], row["line"]
        row["resources"] = resources[tag, k, line]
        if k == "M":
            row["slots"] = slots[tag, line]
    result = {"lines": lines, "models": _ids(db, frame, lines)}
    result["reports"] = rows(
        db, f"SELECT * FROM reports WHERE frame=? AND {filt}", args
    )
    select, params = _where(tags, "s.controller")
    result["buildings"] = rows(
        db,
        f"""SELECT s.controller tag, b.state, b.building, b.level, b.healthy, b.partial
        FROM industry_buildings b JOIN states s USING(frame,state) WHERE b.frame=? AND {select}
        ORDER BY b.level DESC""",
        (frame, *params),
    )
    for table in ("trade", "licenses", "market"):
        match, countries = _where(tags, "buyer", "seller")
        result[table] = rows(
            db, f"SELECT * FROM {table} WHERE frame=? AND {match}", (frame, *countries)
        )
    if _national(db):
        result["resources"] = rows(
            db, f"SELECT * FROM national_resources WHERE frame=? AND {filt}", args
        )
    return result


def battles(db, frame, tags, province=None):
    # A shared report can list multiple participants on either side. Preserve
    # the report once, including the opposing side of the selected countries.
    select = "AND province=?" if province else ""
    args = (frame, province) if province else (frame,)
    items = rows(
        db,
        f"""SELECT battle,hours,province,defensive_victory,snow FROM battles
                        WHERE frame=? {select} ORDER BY hours DESC,battle""",
        args,
    )
    relevant = set()
    lookup = {b["battle"]: b for b in items}
    for b in items:
        b.update(attack={"tags": []}, defense={"tags": []})
    for idx, attack, leader, lost, air in db.execute(
        """SELECT battle,attacker,leader,people_lost,air_factor
                                          FROM battle_sides WHERE frame=?""",
        (frame,),
    ):
        if idx in lookup:
            lookup[idx]["attack" if attack else "defense"].update(
                leader=leader, lost=lost, air=air
            )
    for idx, attack, tag in db.execute(
        "SELECT battle,attacker,tag FROM battle_countries WHERE frame=?", (frame,)
    ):
        if idx in lookup:
            lookup[idx]["attack" if attack else "defense"]["tags"].append(tag)
            if tag in tags:
                relevant.add(idx)
    return [i for i in items if not tags or i["battle"] in relevant]


def battle(db, frame, number):
    if number is None:
        raise ValueError("Укажите номер боя")
    equipment = rows(
        db,
        """SELECT attacker,recovered,model,amount_raw/100000.0 amount FROM battle_equipment
                          WHERE frame=? AND battle=? ORDER BY amount_raw DESC""",
        (frame, number),
    )
    return {"equipment": equipment, "models": _ids(db, frame, equipment)}


def losses(db, frame, tags, start, code):
    (run,) = db.execute("SELECT run FROM frames WHERE frame=?", (frame,)).fetchone()
    (first,) = db.execute(
        "SELECT min(frame) FROM frames WHERE run=?", (run,)
    ).fetchone()
    start = max(start or first, first)
    if start > frame:
        raise ValueError("Начало интервала позже текущего кадра")
    # Membership is evaluated at the time of each change, so an alliance does
    # not inherit the previous losses of a new member.
    match, codes = _where(tags, "l.tag")
    if code and code.startswith("F:"):
        match = "c.side=?"
        codes = (code,)
    items = rows(
        db,
        f"""SELECT l.tag,l.model,d.name,d.type,d.category,d.creator,l.reason,
        sum(l.amount_raw)/100000.0 amount, min(l.frame) first, max(l.frame) last
        FROM loss_changes l JOIN countries c USING(frame,tag)
        LEFT JOIN models m USING(frame,model) LEFT JOIN designs d USING(revision)
        WHERE l.frame > ? AND l.frame <= ? AND {match}
        GROUP BY l.tag,l.model,m.revision,l.reason HAVING sum(l.amount_raw)<>0 ORDER BY amount DESC""",
        (start, frame, *codes),
    )
    result = {"equipment": items, "start": start}
    for table, name, keys in [
        ("sunk_ships", "ships", ("tag", "killer_tag")),
        ("sunk_convoys", "convoys", ("owner", "killer")),
        ("supply_log", "supply", ("tag",)),
    ]:
        filt, cond = _where(tags, *keys)
        result[name] = rows(
            db, f"SELECT * FROM {table} WHERE frame=? AND {filt}", (frame, *cond)
        )
    return result


def _national(db):
    return db.execute("PRAGMA user_version").fetchone()[0] >= 3


def national(db, frame, tag):
    if not _national(db):
        return {"available": False}
    nation = _one(db, "SELECT * FROM nations WHERE frame=? AND tag=?", frame, tag)
    if not nation:
        return {"available": True, "nation": None}
    result = {"available": True, "nation": nation}
    for table in (
        "research",
        "technologies",
        "completed_focuses",
        "ideas",
        "parties",
        "advisors",
        "special_projects",
        "national_resources",
        "dynamic_modifiers",
    ):
        result[table] = rows(
            db, f"SELECT * FROM {table} WHERE frame=? AND tag=?", (frame, tag)
        )
    return result


def inventory(db, frame, tags):
    if not _national(db):
        return {"available": False}
    match, params = _where(tags, "tag")
    entries = rows(
        db,
        f"""SELECT tag,model,amount_raw/100000.0 amount,market_raw/100000.0 market
        FROM stockpiles WHERE frame=? AND {match} ORDER BY amount_raw DESC""",
        (frame, *params),
    )
    return {"available": True, "stock": entries, "models": _ids(db, frame, entries)}


def detail(
    db,
    what,
    frame,
    *,
    province=None,
    front=None,
    code=None,
    start=None,
    number=None,
    kind=None,
    radius_px=None,
    district=None,
    zones=None,
):
    if what == "route":
        return route(db, frame, kind, number)
    if what == "forces":
        alliance = district is not None or code and code.startswith("F:")
        return forces(
            db,
            frame,
            province=province,
            front=front,
            tag=None if alliance else code,
            side=code if alliance else None,
            radius_px=radius_px,
            district=district,
            zones=zones,
        )
    if what == "battle":
        return battle(db, frame, number)
    if what == "national":
        return national(db, frame, code)
    tags = _tags(db, frame, code)
    if what == "flights":
        return flights(db, frame, list(tags), start or 1)
    if what == "economy":
        return economy(db, frame, tags)
    if what == "battles":
        return battles(db, frame, tags, province)
    if what == "losses":
        return losses(db, frame, tags, start, code)
    if what == "inventory":
        return inventory(db, frame, tags)
    raise ValueError("Неизвестный запрос")
