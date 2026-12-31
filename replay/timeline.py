"""Derive seekable map frames and column-indexed statistical series in one pass.

A map frame is independent of all other frames. Scrubbing can skip directly
between arbitrary saves, even if a previous HTTP request is still in flight.
The arrays shared by chart, spreadsheet and player use 0-based offsets into
meta.frames. All frame IDs in URLs and payloads are the original 1-based IDs.
"""

from collections import Counter, defaultdict
from pathlib import Path

from . import front_lines, industry
from .core import rows, store
from .division_stats import DivisionStats
from .episodes import encirclements
from .forces import is_artillery
from .front_activity import DAMAGE_CACHE, FrontActivity
from .history import history
from .naval_events import naval_battles
from .overruns import overruns
from .postings import DEFAULT_RADIUS, Postings, districts, range_km
from .raid_events import raid_events
from .raids import read_raids


def _value(n):
    if isinstance(n, float):
        if n.is_integer():
            return int(n)
        return round(n, 6)
    return n


def _group(category, typ):
    if category == "tank":
        return "tank"
    if is_artillery(category, typ):
        return "artillery"
    if category == "aircraft":
        return "plane"
    if typ.startswith(
        (
            "infantry_equipment",
            "support_equipment",
            "motorized_equipment",
            "mechanized_equipment",
        )
    ):
        return typ.split("_")[0]
    if typ.startswith("anti_air_equipment"):
        return "anti_air"
    if category in ("anti_tank", "tank_destroyer", "tank_aa"):
        return category
    return ""


# Army composition is computed from the same model revisions as the drill-down.
# Store quantities as raw game integers until the last summation.
_GROUPS = (
    "tank",
    "artillery",
    "plane",
    "infantry",
    "support",
    "motorized",
    "mechanized",
    "anti_air",
    "anti_tank",
    "tank_destroyer",
    "tank_aa",
)
_STOCK = [f"field_{k}" for k in _GROUPS[1:] if k != "plane"]
_EXTRA = [
    "controlled",
    "owned",
    "under_control",
    "occupied",
    "fighters",
    "cas",
    "bombers",
    "light_tanks",
    "medium_tanks",
    "heavy_tanks",
    "other_tanks",
    "field_guns",
    "field_spg",
    "field_rockets",
    "other_planes",
    "tac_bombers",
    "nav_bombers",
    "strat_bombers",
    *_STOCK,
]
_LOST = [f"loss_{k}" for k in _GROUPS if k != "plane"]
_RATIOS = [
    "fill",
    "mil_rate",
    "naval_rate",
    "civ_rate",
    "trade_balance",
    "total_ic",
    "est_total_ic",
    "factories",
]


_NATIONAL = [
    "manpower",
    "exile_manpower",
    "fuel",
    "max_fuel",
    "fuel_gain_24h",
    "fuel_consumed_24h",
    "research_slots",
]
_COUNTRY = [
    "political_power",
    "stability",
    "war_support",
    "command_power",
    "army_experience",
    "navy_experience",
    "air_experience",
    "technology_count",
    "completed_focus_count",
]
_AIR = [
    "loss_plane",
    "air_fight_lost",
    "air_aa_lost",
    "air_accidents",
    "air_train_lost",
    "air_bombed_lost",
    "air_kamikaze",
    "air_victories",
    "aa_victories",
]
_MISSIONS = ["mission_wings", "mission_planes", "mission_superiority"]
_INVENTORY = ["store_" + g for g in _GROUPS]


def _national(db, i, nations, extra, models):
    specific, unknown = {}, set()
    query = ",".join(_NATIONAL + _COUNTRY)
    for tag, party, *v in db.execute(
        "SELECT tag,ruling_party," + query + " FROM nations WHERE frame=?", (i,)
    ):
        if tag not in nations:
            continue
        nations[tag].append(party)
        for key, val in zip(_NATIONAL, v):
            if val is None:
                unknown.update([(tag, key), (nations[tag][0], key)])
            else:
                extra[tag][key] = val
        specific[tag] = [
            _value(
                value * 100
                if key in ("stability", "war_support") and value is not None
                else value
            )
            for key, value in zip(_COUNTRY, v[len(_NATIONAL) :])
        ]
    for tag, model, qty in db.execute(
        "SELECT tag,model,amount_raw FROM stockpiles WHERE frame=? AND amount_raw>0",
        (i,),
    ):
        group = models.get(model, ("", ""))[0]
        if group:
            extra[tag]["store_" + group] += qty / 100000
    for tag, resource, produced, available, balance in db.execute(
        """SELECT tag,resource,produced,available,balance
            FROM national_resources WHERE frame=?""",
        (i,),
    ):
        for measure, val in [
            ("produced", produced),
            ("available", available),
            ("balance", balance),
        ]:
            extra[tag][measure + "_" + resource] = val
    for tag, *v in db.execute(
        """SELECT tag,count(*),sum(effective_planes),sum(superiority)
            FROM air_missions WHERE frame=? AND executing<>'' GROUP BY tag""",
        (i,),
    ):
        for k, n in zip(_MISSIONS, v):
            extra[tag][k] = n or 0
    return specific, unknown


def _air(db, i, add):
    for tag, side, *v in db.execute(
        """SELECT tag,side,total,air_combat,aa,accident,armored_train,bombed,kamikaze
            FROM air_losses WHERE frame=?""",
        (i,),
    ):
        for key, count in zip(_AIR, v) if side == "own" else zip(_AIR[-2:], v[1:3]):
            if count:
                add(tag, key, count)


# Detail columns appended to a ground stack. The keys are also sent to the
# client so that old archives work and can omit any unsupported series.
GROUND_DETAIL = [
    "light_tanks",
    "medium_tanks",
    "heavy_tanks",
    "other_tanks",
    "field_guns",
    "field_spg",
    "field_rockets",
    *[k for k in _STOCK if k != "field_artillery"],
]
AIR_DETAIL = [
    "fighters",
    "cas",
    "bombers",
    "tac_bombers",
    "nav_bombers",
    "strat_bombers",
    "other_planes",
]


def _air_role(role):
    if "fighter" in role:
        return ("fighters",)
    if role in ("cas", "cv_cas"):
        return ("cas",)
    if "bomber" in role:
        for prefix in ("tac", "nav", "strat"):
            if prefix + "_bomber" in role:
                return ("bombers", prefix + "_bombers")
        return ("bombers",)
    return ("other_planes",)


def _detail(group, cat, typ):
    if group == "tank":
        size = typ.partition("_")[0]
        return (
            f"{size}_tanks" if size in ("light", "medium", "heavy") else "other_tanks"
        )
    if group == "artillery":
        if "rocket" in typ:
            return "field_rockets"
        return "field_spg" if cat == "tank_artillery" else "field_guns"
    if group and group != "plane":
        return "field_" + group
    return ""


def _model_info(db):
    info = {}
    for rev, cat, typ in db.execute("SELECT revision,category,type FROM designs"):
        group = _group(cat, typ)
        detail = _detail(group, cat, typ)
        info[rev] = (group, GROUND_DETAIL.index(detail) if detail else -1)
    return info


def _units(db, i, sides, designs, extra, scale, stats=None):
    """One marker per origin / combat side / province / assigned front."""
    revisions = dict(
        db.execute("SELECT model,revision FROM models WHERE frame=?", (i,))
    )
    models = {m: designs[rev] for m, rev in revisions.items()}
    ground = len(GROUND_DETAIL)
    unit_stats = []
    if stats:
        stats.begin(db, i)
        ground += len(stats.keys)
    positions, by_unit, shells = {}, {}, Counter()
    air_counts = defaultdict(Counter)
    sql = """SELECT kind,unit,tag,province,side,front,people,required,role,distance_px
             FROM units WHERE frame=? ORDER BY kind,unit"""
    if stats:
        sql = sql.replace(
            "distance_px", "distance_px,template,organisation,strength,fuel"
        )
    for (
        kind,
        uid,
        tag,
        p,
        side,
        front,
        people,
        req,
        role,
        distance,
        *values,
    ) in db.execute(sql, (i,)):
        radius = range_km(distance, scale) if kind == "D" else 0
        key = (p or 0, tag, side, front or 0, radius)
        if key not in positions:
            positions[key] = [0] * 9 + [[0] * ground, [0] * len(AIR_DETAIL)]
        pos = positions[key]
        by_unit[kind, uid] = (pos, tag, side, front, role)
        if kind == "D":
            pos[0] += 1
            pos[1] += people
            pos[2] += req
            if stats:
                unit_stats.append((pos[9], uid, values))
        else:
            pos[5] += 1
    sql = "SELECT kind,unit,model,amount_raw FROM stock WHERE frame=?"
    for kind, uid, model, qty in db.execute(sql, (i,)):
        pos, tag, side, front, role = by_unit[kind, uid]
        if kind == "W":
            pos[6] += qty
            for name in _air_role(role):
                pos[10][AIR_DETAIL.index(name)] += qty
                extra[tag][name] += qty
                if front:
                    air_counts[front, side][name] += qty
            continue
        if stats:
            stats.add(uid, revisions.get(model), qty)
        group, column = models.get(model, ("", -1))
        if column >= 0:
            pos[9][column] += qty
            extra[tag][GROUND_DETAIL[column]] += qty
        if group == "tank":
            pos[3] += qty
        elif group == "artillery":
            extra[tag]["field_artillery"] += qty
            pos[4] += qty
            if front:
                shells[front, side] += qty
    for row, uid, values in unit_stats:
        for j, val in enumerate(stats.values(uid, *values), len(GROUND_DETAIL)):
            row[j] += val
    for counter in extra.values():
        for name in counter:
            counter[name] /= 100000
    for p, tag, people, count in db.execute(
        """SELECT coalesce(nullif(t.province,0),s.province,0),s.tag,sum(s.manpower),count(*)
        FROM ships s LEFT JOIN task_forces t USING(frame,force_type,task_force) WHERE s.frame=? GROUP BY 1,2""",
        (i,),
    ):
        pos = positions.setdefault((p, tag, sides.get(tag, tag), 0, 0), [0] * 9)
        pos[8] = people
        pos[7] = count
    stacks = []
    for key, pos in positions.items():
        for n in (3, 4, 6):
            pos[n] = _value(pos[n] / 100000)
        row = (*key[:-1], *pos[:9], key[-1])
        if pos[0]:
            row = (*row, [_value(n / 100000) for n in pos[9]])
        if pos[5]:
            if not pos[0]:
                row = (*row, [])
            row = (*row, [_value(n / 100000) for n in pos[10]])
        stacks.append(row)
    return stacks, shells, air_counts, models


def _territory(db, i, province_state, sizes, extra):
    industry = defaultdict(lambda: [0, 0, 0])
    for state, building, level in db.execute(
        "SELECT state,building,level FROM industry_buildings WHERE frame=?", (i,)
    ):
        col = {"industrial_complex": 0, "arms_factory": 1, "dockyard": 2}.get(building)
        if col is not None:
            industry[state][col] = level
    areas, territory = [], {}
    for state, owner, controller in db.execute(
        "SELECT state,owner,controller FROM states WHERE frame=?", (i,)
    ):
        areas.append((state, owner, controller, *industry[state]))
        territory[state] = owner, controller
        n = sizes[state]
        extra[controller]["controlled"] += n
        extra[controller]["under_control"] += 1
        extra[owner]["owned"] += n
        if owner != controller:
            extra[controller]["occupied"] += n
    changes = list(
        db.execute("SELECT province,controller FROM overrides WHERE frame=?", (i,))
    )
    for prov, actual in changes:
        if prov not in province_state:
            continue
        owner, prev = territory[province_state[prov]]
        extra[prev]["controlled"] -= 1
        extra[actual]["controlled"] += 1
        if prev != owner:
            extra[prev]["occupied"] -= 1
        if actual != owner:
            extra[actual]["occupied"] += 1
    return areas, changes


def _fronts(db, i, shells, tracks):
    fronts = {
        f: {
            "id": f,
            "a": a,
            "b": b,
            "length": length,
            "track": tracks[str(f)],
            "edges": [],
            "totals": {},
        }
        for f, a, b, length in db.execute(
            "SELECT front,a,b,length_px FROM fronts WHERE frame=?", (i,)
        )
    }
    for f, side, num, people, required, tanks, wings, planes in db.execute(
        """SELECT front,side,
            divisions,people,required,tanks,wings,planes FROM front_totals WHERE frame=?""",
        (i,),
    ):
        fronts[f]["totals"][side] = {
            "divisions": num,
            "soldiers": people,
            "required": required,
            "tanks": _value(tanks),
            "wings": wings,
            "planes": _value(planes),
            "field_artillery": _value(shells[f, side] / 100000),
        }
    for f, edge, a, b in db.execute(
        "SELECT front,border,province_a,province_b FROM front_edges WHERE frame=?", (i,)
    ):
        fronts[f]["edges"].append((edge, a, b))
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='pockets'").fetchone():
        anchor = dict(
            db.execute(
                "SELECT pocket,min(border) FROM pocket_edges WHERE frame=? GROUP BY pocket",
                (i,),
            )
        )
        for num, f, kind, side, area, gap, joined in db.execute(
            """SELECT pocket,front,kind,side,area_km2,gap_km,joined
                FROM pockets WHERE frame=? ORDER BY pocket""",
            (i,),
        ):
            fronts[f].setdefault("sections", []).append(
                {
                    "kind": kind,
                    "side": side,
                    "area": area,
                    "gap": gap,
                    "joined": bool(joined),
                    "edge": anchor.get(num),
                }
            )
    return sorted(
        fronts.values(), key=lambda r: -sum(t["soldiers"] for t in r["totals"].values())
    )


def _ratios(m):
    def ratio(a, b, scale=1):
        return _value(m[a] * scale / m[b]) if m[b] else None

    return [
        ratio("soldiers", "required", 100),
        ratio("mil_ic", "active_mil"),
        ratio("naval_ic", "active_dock"),
        ratio("civ_ic", "active_civ"),
        m["trade_in"] - m["trade_out"],
        _value(m["mil_ic"] + m["naval_ic"] + m["civ_ic"]),
        _value(m["est_mil_ic"] + m["est_naval_ic"] + m["est_civ_ic"]),
        m["civilian"] + m["military"] + m["dockyards"],
    ]


def _activity(db, i, sides, models, last, accum, first, national):
    def add(tag, k, n):
        accum[tag][k] += n
        side = sides.get(tag, tag)
        if side != tag:
            accum[side][k] += n

    if national:
        _air(db, i, add)
    for tag, kind, category, total in db.execute(
        "SELECT tag,kind,category,total FROM reports WHERE frame=?", (i,)
    ):
        key = f"made_{kind}_{category}"
        old = last.get((tag, key), 0)
        # The engine occasionally resets a counter. Do not subtract the old
        # historical total from the first value of the replacement counter.
        if not first:
            add(tag, key, total - old if total >= old else total)
        last[tag, key] = total
    for tag, model, qty in db.execute(
        "SELECT tag,model,amount_raw FROM loss_changes WHERE frame=?", (i,)
    ):
        group = models.get(model, ("", ""))[0]
        if group and group != "plane":
            add(tag, f"loss_{group}", qty / 100000)


def _metadata(db):
    frames = rows(db, "SELECT * FROM frames ORDER BY frame")
    if not frames or any(row["frame"] != n for n, row in enumerate(frames, 1)):
        raise ValueError("Нет кадров или нарушен порядок кадров")
    factions = {}
    for i, name, color in db.execute(
        "SELECT faction,name,rgb FROM factions ORDER BY frame"
    ):
        factions["F:" + str(i)] = {"name": name, "color": color}
    return frames, factions


def _tags(db):
    # The save also contains hundreds of dormant country definitions. Keep all
    # participants throughout the run, even after they have lost all territory.
    return {
        r[0]
        for r in db.execute("""SELECT controller FROM states UNION SELECT owner FROM states
        UNION SELECT controller FROM overrides UNION SELECT tag FROM countries WHERE faction IS NOT NULL OR fighting
        UNION SELECT code FROM metrics WHERE scope='country' AND
        (divisions>0 OR wings>0 OR ships>0 OR military>0 OR civilian>0 OR dockyards>0 OR observed_casualties>0)""")
        if r[0]
    }


def add_episodes(db, frames, events, *, pixels, scale, profile=None):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version >= 5:
        events.extend(encirclements(db, frames, pixels=pixels, scale=scale))
        if version >= 10:
            events.extend(overruns(db, frames, events, profile))
        events.extend(naval_battles(db, frames))
        events.sort(key=lambda e: (e["frame"], -e["importance"]))


def build_timeline(
    db, dest: Path, progress=None, *, labels, scale, pixels, profile=None
):
    def status(n, total):
        if progress:
            progress(n, total)

    (dest / "frames").mkdir(exist_ok=True)
    frames, factions = _metadata(db)
    n = len(frames)
    data = history(db, DEFAULT_RADIUS / scale)
    data["events"].extend(raid_events(db, read_raids(dest)))
    add_episodes(
        db, frames, data["events"], pixels=pixels, scale=scale, profile=profile
    )
    postings = Postings(districts(db, labels))
    stats = DivisionStats(db, profile)
    activity = FrontActivity(db, labels)
    tags, designs = _tags(db), _model_info(db)
    province_state = dict(
        db.execute(
            "SELECT province,state FROM provinces WHERE state IS NOT NULL AND land=1"
        )
    )
    sizes = Counter(province_state.values())
    base = [r[1] for r in db.execute("PRAGMA table_info(metrics)")][3:]
    made = [
        f"made_{k}_{c}"
        for k, c in db.execute(
            "SELECT DISTINCT kind,category FROM reports ORDER BY kind,category"
        )
    ]
    schema = db.execute("PRAGMA user_version").fetchone()[0]
    national = schema >= 3
    has_capacity = schema >= 9 and profile and "industry" in profile
    more, totals, specific = list(_EXTRA), _LOST + made, []
    if national:
        resources = (
            v[0]
            for v in db.execute(
                "SELECT DISTINCT resource FROM national_resources ORDER BY 1"
            )
        )
        more += _NATIONAL + _INVENTORY + _MISSIONS
        more += [
            m + "_" + res
            for res in resources
            for m in ("available", "produced", "balance")
        ]
        totals += _AIR
        specific = _COUNTRY
    if has_capacity:
        more.extend(industry.ALL_FIELDS)
    fields = base + _RATIOS + more + totals + specific
    curves = defaultdict(lambda: [None] * n)
    front_curves = {}
    lines = {}
    prev, last, accum = None, {}, defaultdict(Counter)
    first_activity = {}
    for meta in frames:
        i = meta["frame"]
        if prev != meta["run"]:
            last.clear()
            accum.clear()
        nations = {
            tag: row
            for tag, *row in db.execute(
                """SELECT tag,side,fighting,rgb,capital,cosmetic,original
                   FROM countries WHERE frame=?""",
                (i,),
            )
            if tag in tags
        }
        coalitions = {
            "F:" + str(num): name
            for num, name in db.execute(
                "SELECT faction,name FROM factions WHERE frame=?", (i,)
            )
        }
        sides = {tag: row[0] for tag, row in nations.items()}
        extra = defaultdict(Counter)
        stacks, shells, air_counts, models = _units(
            db, i, sides, designs, extra, scale, stats
        )
        postings.add(i - 1, stacks, data["tracks"][str(i)])
        areas, changes = _territory(db, i, province_state, sizes, extra)
        individual, unknown = (
            _national(db, i, nations, extra, models) if national else ({}, set())
        )
        if has_capacity:
            for tag, counts in industry.capacity_and_damage(db, i, profile).items():
                extra[tag].update(dict(zip(industry.ALL_FIELDS, counts, strict=True)))
        for tag, side in sides.items():
            if tag != side and tag in extra:
                extra[side].update(extra[tag])
        _activity(db, i, sides, models, last, accum, prev != meta["run"], national)
        prev = meta["run"]
        fronts = _fronts(db, i, shells, data["tracks"].get(str(i), {}))
        front_lines.add_lines(lines, i, fronts)
        for f in fronts:
            record = front_curves.setdefault(
                f["track"], {"a": f["a"], "b": f["b"], "points": []}
            )
            for side in (f["a"], f["b"]):
                f["totals"].setdefault(
                    side,
                    {
                        "divisions": 0,
                        "soldiers": 0,
                        "required": 0,
                        "tanks": 0,
                        "wings": 0,
                        "planes": 0,
                        "field_artillery": 0,
                    },
                )
                for k, qty in air_counts[f["id"], side].items():
                    f["totals"][side][k] = _value(qty / 100000)
            record["points"].append((i, f["length"], f["totals"]))
        activity.add(meta, fronts, sides)
        wars = list(
            db.execute(
                """SELECT a,b,start_hours,casualties_a,casualties_b,a_started,unknown_a,unknown_b
                               FROM wars WHERE frame=?""",
                (i,),
            )
        )
        # Fetch only country rows and named coalitions. Lone countries have a
        # duplicate scope='side' row and are never counted twice.
        query = "SELECT * FROM metrics WHERE frame=? AND (scope='country' OR code LIKE 'F:%')"
        for _, scope, tag, *values in db.execute(query, (i,)):
            if (
                scope == "country"
                and tag not in tags
                or scope == "side"
                and tag not in coalitions
            ):
                continue
            m = dict(zip(base, values))
            first_activity.setdefault(tag, i)
            curves[tag][i - 1] = (
                [_value(v) for v in values]
                + _ratios(m)
                + [None if (tag, k) in unknown else _value(extra[tag][k]) for k in more]
                + [_value(accum[tag][k]) for k in totals]
                + individual.get(tag, [None] * len(specific))
            )
        meta["fronts"] = len(fronts)
        meta["wars"] = len(wars)
        store(
            dest / "frames" / f"{i}.gz",
            {
                "frame": i,
                "nations": nations,
                "coalitions": coalitions,
                "areas": areas,
                "changes": changes,
                "stacks": stacks,
                "fronts": fronts,
                "wars": wars,
            },
            level=2,
        )
        if i % 10 == 0 or i == n:
            status(i, n)
    store(dest / front_lines.CACHE, lines)
    if activity.active:
        store(dest / DAMAGE_CACHE, activity.combats.intervals)
    store(
        dest / "series.gz",
        {
            "fields": fields,
            "values": curves,
            "fronts": front_curves,
            "postings": postings.runs,
            "groundKeys": GROUND_DETAIL + stats.keys,
            "airKeys": AIR_DETAIL,
            "frontKeys": activity.keys,
        },
    )
    store(
        dest / "meta.gz",
        {
            "frames": frames,
            "scale": scale,
            "factions": factions,
            "events": data["events"],
            "links": data["links"],
            "tags": sorted(first_activity),
            "land": db.execute(
                "SELECT value FROM metadata WHERE key='land'"
            ).fetchone()[0],
        },
    )
    return {
        "count": n,
        "scale": scale,
        "start": frames[0]["date"],
        "end": frames[-1]["date"],
        "version": frames[-1]["version"],
        "runs": frames[-1]["run"],
        "events": len(data["events"]),
        "fields": len(fields),
        "fronts": len(front_curves),
    }
