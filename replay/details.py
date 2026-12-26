"""Drill-downs fetched only for the current selection. Queries never edit the DB."""

from collections import defaultdict

from .camps import at, camp_codes, month_end, side_at, snapshot_at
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


def battles(db, frame, tags, province=None, member_at=None):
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
            battle = lookup[idx]
            side = battle["attack" if attack else "defense"]
            side["tags"].append(tag)
            member = member_at(tag, battle["hours"]) if member_at else tag in tags
            if member_at:
                side.setdefault("members", [])
                if member:
                    side["members"].append(tag)
            if member:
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


def losses(db, frame, tags, start, code, membership=False):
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
    if membership:
        match, codes = "in_camp(l.tag,l.frame)", ()
    elif code and code.startswith("F:"):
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
        if membership and name != "supply":
            # Crew and killer can both have changed sides since the sinking.
            when = "hours" if name == "ships" else "month"
            func = "in_camp_at" if name == "ships" else "in_camp_month"
            result[name] = rows(
                db,
                f"""SELECT *,{func}({keys[0]},{when}) AS own,
                    {func}({keys[1]},{when}) AS hit FROM {table}
                    WHERE frame=? AND (own OR hit)""",
                (frame,),
            )
            continue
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


def _membership(db, plan, frame, code):
    hours = [
        row[0]
        for row in db.execute(
            """SELECT hours FROM frames WHERE frame<=? AND
           run=(SELECT run FROM frames WHERE frame=?) ORDER BY frame""",
            (frame, frame),
        )
    ]
    first = frame - len(hours) + 1

    def contains(tag, day):
        return side_at(plan, tag, day) == code

    def member_at(tag, hour):
        day = snapshot_at(hours, 1, len(hours), hour)
        return contains(tag, first + day - 1)

    def member_month(tag, month):
        return member_at(tag, month_end(month))

    db.create_function("in_camp_month", 2, member_month, deterministic=True)
    db.create_function("in_camp", 2, contains, deterministic=True)
    db.create_function("in_camp_at", 2, member_at, deterministic=True)
    return member_at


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
    plan=None,
):
    if what == "route":
        return route(db, frame, kind, number)
    sides = at(plan, frame) if plan else None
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
            sides=sides,
        )
    if what == "battle":
        return battle(db, frame, number)
    if what == "national":
        return national(db, frame, code)
    membership = plan is not None and code in camp_codes(plan)
    member_at = None
    if membership:
        tags = [k for k, v in sides.items() if v == code and not k.startswith("F:")]
        if not tags:
            raise ValueError("Лагеря нет в текущем кадре")
        if what in ("losses", "flights", "battles"):
            member_at = _membership(db, plan, frame, code)
    else:
        tags = _tags(db, frame, code)
    if what == "flights":
        return flights(db, frame, list(tags), start or 1, membership=membership)
    if what == "economy":
        return economy(db, frame, tags)
    if what == "battles":
        return battles(db, frame, tags, province, member_at)
    if what == "losses":
        return losses(db, frame, tags, start, code, membership)
    if what == "inventory":
        return inventory(db, frame, tags)
    raise ValueError("Неизвестный запрос")
