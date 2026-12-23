"""Audit the fate of divisions in one continuous branch, independently of movie cameras.

The journal follows territories. Here we also follow IDs, including transfers,
units already retreating on occupied ground, losses on the day the last exit
fell, and defended beaches without a witnessed split of the mainland. The
result belongs to the movie. It never changes the imported history.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from math import inf, nextafter
from typing import NamedTuple

from .episodes import Land, encirclements
from .front_activity import unique_reports


def key(event):
    return f"ring-{event['frame']}-{event['province']}"


def branch(frames, first, last):
    if not 1 <= first <= last <= len(frames):
        raise ValueError("Expected a scene within the recording")
    start = 0
    for i in range(1, len(frames) + 1):
        a = frames[i - 1]
        if i != a["frame"]:
            raise ValueError("Missing or unordered replay frames")
        if i < len(frames):
            b = frames[i]
            if (a["run"], a["game_id"]) == (b["run"], b["game_id"]) and a["hours"] <= b[
                "hours"
            ]:
                continue
        if first <= i:
            if last > i:
                raise ValueError(
                    "Select a single replay branch in scene.from and scene.to"
                )
            return frames[start:i]
        start = i


def _ordered(frames):
    # Import treats equal hours like a rollback. Same-hour saves in one run
    # may contain different troops. Retain both for tracking, using a strict
    # ordering ONLY inside the detector. Evidence uses original timestamps.
    previous = -inf
    for f in frames:
        previous = max(f["hours"], nextafter(previous, inf))
        yield dict(f, hours=previous)


class Unit(NamedTuple):
    tag: str
    host: str
    side: str
    province: int
    people: int
    template: int


@dataclass(eq=False)
class Strand:
    """Consecutive defence of one province with no friendly land neighbour."""

    side: str
    province: int
    enemy: str | None
    samples: list = field(default_factory=list)
    roster: dict = field(default_factory=dict)
    previous: set = field(default_factory=set)
    end: int | None = None

    def record(self, n, present, army):
        for u in self.previous - present.keys():
            self.roster[u].update(until=n, status="out" if u in army else "unknown")
        if not present:
            self.end = n
            return
        self.previous = set(present)
        for u, d in present.items():
            r = self.roster.setdefault(u, {"id": u, "first": n})
            r.update(tag=d.tag, until=None, status="inside")
        self.samples.append(
            {
                "frame": n,
                "province": self.province,
                "count": len(present),
                "people": sum(d.people or 0 for d in present.values()),
                "ring": False,
            }
        )

    def event(self, first):
        samples = [s for s in self.samples if s["frame"] >= first]
        start = samples[0]
        return {
            "kind": "pocket_siege",
            "frame": start["frame"],
            "province": self.province,
            "front": None,
            "a": self.side,
            "b": self.enemy,
            "value": start["count"],
            "importance": 2,
            "members": [],
            "episode": {
                "type": "pocket",
                "end": self.end,
                "reason": "ongoing" if self.end is None else "ended",
                "samples": samples,
                "roster": [
                    dict(r, first=max(first, r["first"]))
                    for r in self.roster.values()
                    if r["until"] is None or r["until"] > first
                ],
            },
        }


@dataclass
class Position:
    units: dict
    sides: dict
    control: dict
    opponents: dict
    surrendered: set
    counts: Counter
    casualties: Counter


def _position(db, n, states, peaks):
    army = {
        u: Unit(tag, host or tag, side, p, people, template)
        for u, tag, host, side, p, people, template in db.execute(
            "SELECT unit,tag,combat_tag,side,province,people,template FROM units WHERE frame=? AND kind='D'",
            (n,),
        )
    }
    sides = dict(
        db.execute("SELECT tag,side FROM countries WHERE frame=? AND fighting", (n,))
    )
    areas = {
        s: sides.get(t)
        for s, t in db.execute(
            "SELECT state,controller FROM states WHERE frame=?", (n,)
        )
    }
    control = {p: areas[s] for p, s in states.items() if areas.get(s)}
    for p, t in db.execute(
        "SELECT province,controller FROM overrides WHERE frame=?", (n,)
    ):
        if p in states:
            control[p] = sides.get(t)
    surrendered = {
        t
        for (t,) in db.execute(
            "SELECT tag FROM nations WHERE frame=? AND capitulated", (n,)
        )
    }
    casualties, opponents = Counter(), defaultdict(set)
    for a, b, start, x, y in db.execute(
        "SELECT a,b,start_hours,casualties_a,casualties_b FROM wars WHERE frame=?", (n,)
    ):
        for tag, foe, total in ((a, b, x), (b, a, y)):
            if foe in sides:
                opponents[sides.get(tag)].add(sides[foe])
            k = tag, foe, start
            if total is not None:
                if k in peaks:
                    casualties[tag] += max(0, total - peaks[k])
                peaks[k] = max(total, peaks.get(k, 0))
    return Position(
        army,
        sides,
        control,
        opponents,
        surrendered,
        Counter(d.tag for d in army.values()),
        casualties,
    )


def _strands(active, n, position, neighbors):
    isolated = defaultdict(dict)
    for u, d in position.units.items():
        p = d.province
        if not d.side or position.control.get(p) != d.side:
            continue
        if not any(position.control.get(v) == d.side for v in neighbors[p]):
            isolated[d.side, p][u] = d
    for match in active.keys() - isolated.keys():
        active.pop(match).record(n, {}, position.units)
    for (side, p), troops in isolated.items():
        if (side, p) not in active:
            foes = Counter(
                position.control.get(v)
                for v in neighbors[p]
                if position.control.get(v) in position.opponents[side]
            )
            active[side, p] = Strand(
                side, p, foes.most_common(1)[0][0] if foes else None
            )
        active[side, p].record(n, troops, position.units)


def _changed_id(db, n, u):
    # A new ID with the same numbered or named formation at exactly the
    # same spot is ambiguous. Never infer identity from template alone.
    return (
        db.execute(
            """SELECT 1 FROM units a JOIN units b
      ON b.frame=a.frame+1 AND b.kind='D' AND b.tag=a.tag AND b.province=a.province
      AND b.people=a.people AND b.template=a.template
      WHERE a.frame=? AND a.kind='D' AND a.unit=? AND
      ((a.name!='' AND b.name=a.name) OR
       (a.name_order>0 AND a.name_order=b.name_order AND a.name_type=b.name_type))
      AND NOT EXISTS (SELECT 1 FROM units x WHERE x.frame=a.frame AND x.kind='D' AND x.unit=b.unit)
      LIMIT 1""",
            (n - 1, u),
        ).fetchone()
        is not None
    )


def _origin(db, n, u, d):
    tags = {
        t
        for (t,) in db.execute(
            "SELECT source_tag FROM personnel WHERE frame=? AND division=? AND actual>0",
            (n, u),
        )
    }
    if len(tags) != 1 or d.tag in tags:
        return None
    # The template and manpower together support an expeditionary origin.
    # A foreign manpower pool by itself can also be a colonial template.
    template = db.execute(
        """SELECT t.country FROM division_templates dt JOIN templates t USING(revision)
                              WHERE dt.frame=? AND dt.template=?""",
        (n, d.template),
    ).fetchone()
    return template[0] if template and template[0] in tags else None


def _journal(db, frames):
    # Theatre copies and reports repeated in later saves share a signature.
    # Keep reports with identical manpower but distinct equipment separate.
    by_save = defaultdict(list)
    for n, _, _, p, parties, losses, _, _ in unique_reports(
        db, frames[0]["frame"], frames[-1]["frame"]
    ):
        if losses[0] is not None:
            by_save[n].append((p, set(parties[0]), parties[1], losses[0]))
    return by_save


def _combat(db, n, elapsed):
    defenders = {
        u
        for (u,) in db.execute(
            """SELECT unit FROM land_participants JOIN division_ids USING(id_type,raw_id)
           WHERE frame=? AND NOT attacker""",
            (n - 1,),
        )
    }
    # A formation can disappear from the reserves without joining the
    # small list of units fighting at the tick of the preceding save.
    # Compare local counts at consecutive saves of the SAME battle.
    increases = Counter()
    attackers = defaultdict(set)
    for p, tags, duration, total, previous, before, enemy in db.execute(
        """SELECT b.province, b.tags, b.duration, b.people, a.duration, a.people, c.tags
           FROM land_combat b LEFT JOIN land_combat c
           ON c.frame=b.frame AND c.battle=b.battle AND c.attacker
           LEFT JOIN land_combat a
           ON a.frame=b.frame-1 AND a.battle=b.battle AND a.province=b.province AND NOT a.attacker
           WHERE b.frame=? AND NOT b.attacker""",
        (n,),
    ):
        if (
            total is None
            or duration is None
            or (previous is not None and previous > duration)
            or (previous is None and duration > elapsed + 1)
        ):
            continue
        for tag in set((tags or "").split()):
            increases[p, tag] += max(0, total - (before or 0))
            attackers[p, tag].update((enemy or "").split())
    return defenders, increases, attackers


@dataclass
class Missing:
    info: dict
    episode: dict | None
    strand: Strand | None
    enemy: str | None
    rejected: str | None
    escaped: tuple = ()


def _check(db, n, u, old, new, times, neighbors, combat, periods, event, strand):
    d = old.units[u]
    origin = _origin(db, n - 1, u, d)
    # The host of volunteers is the combatant. It need not control them.
    tags = {t for t in (d.tag, origin) if t}
    players = sorted(
        t for t in tags if any(a <= n - 1 <= b for a, b in periods.get(t, ()))
    )
    p, side = d.province, d.side
    allies = [v for v in neighbors[p] if old.control.get(v) == side]
    foes = old.opponents[side]
    exits = [v for v in allies if new.control.get(v) in foes]
    taken = new.control.get(p) in foes
    last_exit = bool(allies) and len(exits) == len(allies)
    cut = strand is not None and bool(strand.enemy or not neighbors[p])
    if not players and not (event or last_exit or cut):
        return None
    entry = event and event["frame"] == n
    observed = event and not entry
    at_home = old.control.get(p) == side
    # Out on allied soil is evacuation. Only follow a retreat still on
    # enemy-held ground while the same siege is under way.
    route = (
        "observed"
        if observed
        else "lastExit"
        if last_exit
        else "isolated"
        if cut
        else "none"
    )
    defenders, increases, attacking, reports = combat
    amounts, attackers, nearby = [], set(), set()
    for q, holding, enemy_tags, lost in reports:
        if not tags & holding:
            continue
        if q == p:
            amounts.append(lost)
            attackers.update(enemy_tags)
        elif lost == d.people and q in neighbors[p]:
            # Matches on a retreat route support a disappearance. With
            # another exit open they cannot establish encirclement.
            nearby.add(q)
    report = sum(amounts) if amounts else None
    for t in tags:
        attackers.update(attacking.get((p, t), ()))
    running = max((increases[p, t] for t in tags if (p, t) in increases), default=None)
    volume = max((new.casualties[t] for t in tags if t in new.casualties), default=None)
    enemy = next(
        (old.sides[t] for t in sorted(attackers) if old.sides.get(t) in foes), None
    )
    if not enemy:
        enemy = new.control[p] if taken else new.control[exits[0]] if exits else None
    evidence = {
        "id": u,
        "side": side,
        "tag": d.tag,
        "origin": origin,
        "host": d.host,
        "players": players,
        "province": p,
        "until": n,
        "people": d.people,
        "route": route,
        "defender": u in defenders if defenders is not None else None,
        "warIncrease": volume,
        "defenceLoss": report,
        "nearbyMatches": sorted(nearby),
        "ongoingLoss": running,
        "captured": taken,
        "exits": sorted(exits),
    }
    supported = bool(d.people and max(report or 0, running or 0) >= d.people)
    compatible = bool(d.people and (volume or 0) >= d.people)
    elapsed = times[1] - times[0]
    why = None
    if not d.people or not foes or not p or not side:
        why = "noHostileEvidence"
    elif elapsed <= 0 or (elapsed > 72 and not supported):
        why = "timeGap"
    elif (
        tags & (new.surrendered - old.surrendered)
        or not new.counts[d.tag]
        and not supported
    ):
        why = "surrenderOrWithdrawal"
    elif new.sides.get(d.host, side) != side:
        why = "sideChange"
    elif _changed_id(db, n, u):
        why = "possibleReplacement"
    elif not (observed or entry or last_exit or cut):
        why = "noSeverance"
    elif (
        not at_home
        and not observed
        and not (last_exit and old.control.get(p) in foes and taken)
    ):
        why = "outsidePocket"
    elif not (supported or compatible):
        why = "unverifiedLoss"
    elif not (taken or report or running or (defenders and u in defenders)):
        why = "noLocalEvidence"
    elif not event and not (enemy or (strand and strand.enemy)):
        why = "unverifiedEnemy"
    evidence["confidence"] = "corroborated" if supported else "probable"
    return Missing(evidence, event, strand, enemy, why)


def _disappearances(db, frames, world, events, periods):
    tables = {
        name
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    daily = {"land_combat", "land_participants", "division_ids"} <= tables
    journal = _journal(db, frames)
    assigned, entry, exits = {}, {}, defaultdict(list)
    for event in events:
        ep = event["episode"]
        entry[event["frame"], event["province"], event["a"]] = event
        for r in ep["roster"]:
            u, n = r["id"], r["until"]
            if r["status"] in ("lost", "unknown"):
                assigned[n, u] = event
            elif r["status"] == "out" and (ep["end"] is None or n < ep["end"]):
                exits[n].append((u, event))
    old, previous = None, None
    peaks, active, retreat = {}, {}, {}
    seen, missing = {}, []
    for stamp in frames:
        n = stamp["frame"]
        new = _position(db, n, world.state, peaks)
        for u in new.units:
            seen[u] = n
        if old:
            gone = old.units.keys() - new.units.keys()
            combat = (
                _combat(db, n, stamp["hours"] - previous)
                if gone and daily
                else (None, {}, {})
            )
            for u in sorted(gone):
                d = old.units[u]
                event = (
                    assigned.get((n, u))
                    or retreat.get(u)
                    or entry.get((n, d.province, d.side))
                )
                m = _check(
                    db,
                    n,
                    u,
                    old,
                    new,
                    (previous, stamp["hours"]),
                    world.neighbors,
                    (*combat, journal.get(n, ())),
                    periods,
                    event,
                    active.get((d.side, d.province)),
                )
                if m:
                    if not event and not m.strand and not m.rejected:
                        # A loss as the last route falls may be partial.
                        # Preserve observed survivors rather than labelling
                        # the entire garrison destroyed.
                        m.escaped = tuple(
                            (i, unit.tag)
                            for i, unit in old.units.items()
                            if unit.side == d.side
                            and unit.province == d.province
                            and i in new.units
                            and new.units[i].province != unit.province
                        )
                    missing.append(m)
        retreat.update(exits.get(n, ()))
        for u, event in list(retreat.items()):
            d = new.units.get(u)
            end = event["episode"]["end"]
            if (
                not d
                or d.side != event["a"]
                or new.control.get(d.province) != event["b"]
                or (end and n >= end)
            ):
                del retreat[u]
        _strands(active, n, new, world.neighbors)
        old, previous = new, stamp["hours"]
    for m in missing:
        if seen[m.info["id"]] >= m.info["until"]:
            m.rejected = "reappeared"
    # The same war counter or battle report cannot be spent independently
    # on every vanished division in a batch (e.g. a mass disband).
    groups = defaultdict(list)
    for m in missing:
        if not m.rejected:
            groups[m.info["until"], m.info["tag"]].append(m)
    for batch in groups.values():
        men = Counter()
        for m in batch:
            men[m.info["province"]] += m.info["people"]
        for m in batch:
            i = m.info
            if max(i["defenceLoss"] or 0, i["ongoingLoss"] or 0) < men[i["province"]]:
                i["confidence"] = "probable"
                if (i["warIncrease"] or 0) < men.total():
                    m.rejected = "unverifiedBatch"
    return missing


def _gap(m):
    # Only the result is known. Do not invent a start before the previous
    # save, a duration, a closed ring or strength observed inside the gap.
    n, p = m.info["until"], m.info["province"]
    return {
        "kind": "pocket_siege",
        "frame": n,
        "province": p,
        "front": None,
        "a": m.info["side"],
        "b": m.enemy,
        "value": 0,
        "importance": 2,
        "members": [],
        "episode": {
            "type": "pocket",
            "end": n,
            "reason": "ended",
            "samples": [
                {"frame": n, "province": p, "count": 0, "people": 0, "ring": False}
            ],
            "roster": [
                {"id": u, "tag": t, "first": n - 1, "until": n, "status": "out"}
                for u, t in m.escaped
            ],
        },
    }


def _finish(event):
    ep = event["episode"]
    roster = ep["roster"]
    roster.sort(key=lambda r: (r["first"], r["id"]))
    event["members"] = sorted({r["tag"] for r in roster})
    totals = Counter(r["status"] for r in roster)
    for status in ("lost", "out", "unknown"):
        ep[status] = totals[status]
    if ep["reason"] in ("ended", "destroyed", "escaped", "uncertain"):
        ep["reason"] = (
            "uncertain" if ep["unknown"] else "escaped" if ep["out"] else "destroyed"
        )
    losses = Counter(r["until"] for r in roster if r["status"] == "lost")
    cumulative = 0
    for sample in ep["samples"]:
        cumulative += losses[sample["frame"]]
        sample["lost"] = cumulative
    if event["frame"] == ep["end"]:
        event["value"] = ep["lost"]
    if event["value"] >= 5:
        event["importance"] = 3


def _resolve(events, missing):
    by_key = {key(e): e for e in events}
    # Include allied divisions in a supplemental event without generating
    # additional supplements for unrelated AI-only positions.
    new_sites = {
        (m.info["until"], m.info["side"], m.info["province"])
        for m in missing
        if m.info["players"] and not m.rejected and not m.episode
    }
    new_strands = {}
    for m in missing:
        if m.strand and m.info["players"] and not m.rejected and not m.episode:
            pos = m.strand
            # On an island with no land border a standing garrison may
            # predate the war. Start with the first affected formation.
            first = (
                pos.samples[0]["frame"]
                if pos.enemy
                else pos.roster[m.info["id"]]["first"]
            )
            new_strands[pos] = min(first, new_strands.get(pos, first))
    evidence = defaultdict(list)
    review = []
    for m in missing:
        info, e = m.info, m.episode
        u, n, p = info["id"], info["until"], info["province"]
        if m.rejected:
            if e:
                for r in e["episode"]["roster"]:
                    if r["id"] == u and r["until"] == n and r["status"] == "lost":
                        r["status"] = "unknown"
            if info["players"]:
                review.append(
                    dict(
                        info,
                        confidence="unknown",
                        reason=m.rejected,
                        episodeKey=key(e) if e else None,
                    )
                )
            continue
        if not e:
            if (n, info["side"], p) not in new_sites and m.strand not in new_strands:
                continue
            if m.strand:
                first = new_strands[m.strand]
                if n <= first:
                    continue
                k = f"ring-{first}-{p}"
                if k not in by_key:
                    by_key[k] = m.strand.event(first)
            else:
                k = f"ring-{n}-{p}"
                if k not in by_key:
                    by_key[k] = _gap(m)
            e = by_key[k]
            if not e["b"] and m.enemy:
                e["b"] = m.enemy
        ep = e["episode"]
        row = next((r for r in ep["roster"] if r["id"] == u), None)
        if not row:
            row = {"id": u, "first": n - 1}
            ep["roster"].append(row)
        row.update(tag=info["tag"], until=n, status="lost")
        evidence[key(e)].append(info)
    for e in by_key.values():
        _finish(e)
    return (
        sorted(by_key.values(), key=lambda e: (e["frame"], e["province"])),
        evidence,
        review,
    )


def audit_losses(db, frames, pixels, scale, periods):
    events = encirclements(db, _ordered(frames), pixels=pixels, scale=scale)
    world = Land(db, pixels, scale)
    return _resolve(events, _disappearances(db, frames, world, events, periods))
