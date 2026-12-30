"""Reconstruct observed encirclements from the land graph and division rosters.

A small geographic component by itself can be an island, a beachhead or a
country. Require a witnessed split of controlled land at an enemy contact,
or a closed ring. Front IDs, assignment radii and proximity merges do not
participate. A single episode can outlive several changes of its perimeter.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass, field


def changed_id(db, n, u):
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


class Land:
    def __init__(self, db, pixels, scale):
        self.pixels = pixels
        self.pixel_area = scale * scale
        self.state = {
            p: s
            for p, s in db.execute(
                "SELECT province,state FROM provinces WHERE land AND NOT impassable AND state>0"
            )
        }
        self.neighbors = defaultdict(list)
        for a, b in db.execute("SELECT a,b FROM borders"):
            if a in self.state and b in self.state:
                self.neighbors[a].append(b)
                self.neighbors[b].append(a)

    def components(self, db, frame):
        sides = dict(
            db.execute(
                "SELECT tag, side FROM countries WHERE frame=? AND fighting", (frame,)
            )
        )
        states = {
            s: sides.get(t)
            for s, t in db.execute(
                "SELECT state,controller FROM states WHERE frame=?", (frame,)
            )
        }
        control = {p: states.get(s) for p, s in self.state.items() if states.get(s)}
        for p, t in db.execute(
            "SELECT province,controller FROM overrides WHERE frame=?", (frame,)
        ):
            if p in self.state:
                control[p] = sides.get(t)
        # Only components touching an actual hostile edge can be pockets.
        # No crossing a lake, inactive faction member or neutral country.
        contact = defaultdict(Counter)
        rings = {}
        for u, v, inside, area in db.execute(
            """SELECT e.province_a,e.province_b,p.side,p.area_km2 FROM front_edges e
            LEFT JOIN pocket_edges d USING(frame,border) LEFT JOIN pockets p ON p.frame=d.frame
            AND p.pocket=d.pocket AND p.kind='ring' WHERE e.frame=?""",
            (frame,),
        ):
            a, b = control.get(u), control.get(v)
            if not a or not b or a == b:
                continue
            contact[u][b] += 1
            contact[v][a] += 1
            if inside in (a, b) and area:
                p = u if inside == a else v
                rings[p] = max(rings.get(p, 0), round(area / self.pixel_area))
        components = {}
        for p in contact:
            if p in components:
                continue
            side = control[p]
            group = Group(side)
            capacity = 0
            stack = [p]
            components[p] = group
            while stack:
                u = stack.pop()
                group.land.add(u)
                if u in contact:
                    group.foes.update(contact[u])
                    capacity = max(capacity, rings.get(u, 0))
                for v in self.neighbors[u]:
                    if v not in components and control.get(v) == side:
                        stack.append(v)
                        components[v] = group
            # A stray patch of a multi-part province can close a pixel loop
            # while the province still connects to the entire mainland. The
            # whole component must fit inside one ring, never a sum of loops.
            if capacity:
                group.ring = sum(self.pixels[u] for u in group.land) <= capacity
        return components, control


@dataclass(eq=False)
class Group:
    side: str
    land: set = field(default_factory=set)
    foes: Counter = field(default_factory=Counter)
    troops: dict = field(default_factory=dict)
    ring: bool = False


def cuts(before, now, control, neighbors):
    """Smaller surviving pieces, with a newly lost hostile boundary."""
    branches = defaultdict(Counter)
    for p, g in now.items():
        parent = before.get(p)
        if parent and g.side == parent.side:
            branches[parent][g] += 1
    for parent, parts in branches.items():
        if len(parts) < 2:
            continue
        main = max(
            parts, key=lambda g: (parts[g], len(g.land), len(g.troops), -min(g.land))
        )
        for part in parts:
            if part is main:
                continue
            if any(
                v in parent.land and control.get(v) in part.foes
                for u in part.land
                for v in neighbors[u]
            ):
                yield part


@dataclass
class Siege:
    side: str
    enemy: str
    land: set = field(default_factory=set)
    inside: set = field(default_factory=set)
    roster: dict = field(default_factory=dict)
    samples: list = field(default_factory=list)
    end: int | None = None
    reason: str = "ongoing"

    def observe(self, frame, groups, army, strength, elapsed, close=None):
        present = {u: army[u] for g in groups for u in g.troops}
        # Missing from the pocket is not the same as missing from the army.
        # A long interval, mass capitulation or reconnection makes attribution
        # too uncertain even when a division actually disappeared from the save.
        for u in self.inside - present.keys():
            row = self.roster[u]
            tag = row["tag"]
            status = "out" if u in army else "unknown"
            if u not in army and not close and elapsed <= 72 and strength[tag] > 0:
                status = "lost"
            row.update(status=status, until=frame)
        for u, (tag, _, _, _) in present.items():
            row = self.roster.setdefault(u, {"id": u, "tag": tag, "first": frame})
            row.update(status="inside", until=None)
        if not groups or not present:
            self.end = frame
            self.reason = close or "ended"
            return
        self.land = set().union(*(g.land for g in groups))
        self.inside = set(present)
        by_place = Counter()
        for _, p, _, people in present.values():
            by_place[p] += max(1, people)
        old = self.samples[-1]["province"] if self.samples else None
        province = max(by_place, key=lambda p: (by_place[p], p == old, -p))
        self.samples.append(
            {
                "frame": frame,
                "province": province,
                "count": len(present),
                "people": sum(r[3] for r in present.values()),
                "ring": all(g.ring for g in groups),
            }
        )

    def export(self, last_seen):
        first = self.samples[0]
        roster = sorted(self.roster.values(), key=lambda r: (r["first"], r["id"]))
        for row in roster:
            # Protect against temporarily absent divisions and reused saves.
            if row["status"] == "lost" and last_seen[row["id"]] >= row["until"]:
                row["status"] = "unknown"
        totals = Counter(r["status"] for r in roster)
        if self.reason == "ended":
            if totals["unknown"]:
                self.reason = "uncertain"
            elif totals["out"]:
                self.reason = "escaped"
            else:
                self.reason = "destroyed"
        losses = Counter(r["until"] for r in roster if r["status"] == "lost")
        cumulative = 0
        for sample in self.samples:
            cumulative += losses[sample["frame"]]
            sample["lost"] = cumulative
        peak = max(s["count"] for s in self.samples)
        return {
            "kind": "pocket_siege",
            "frame": first["frame"],
            "province": first["province"],
            "front": None,
            "a": self.side,
            "b": self.enemy,
            "value": first["count"],
            "importance": 3 if peak >= 5 else 2,
            "members": sorted({r["tag"] for r in roster}),
            "episode": {
                "type": "pocket",
                "end": self.end,
                "reason": self.reason,
                "samples": self.samples,
                "lost": totals["lost"],
                "out": totals["out"],
                "unknown": totals["unknown"],
                "roster": roster,
            },
        }


def encirclements(db, frames, *, pixels, scale):
    world = Land(db, pixels, scale)
    before = {}
    active = []
    series = []
    events = []
    last_seen = {}
    previous = None
    capitulated = set()
    for stamp in frames:
        frame = stamp["frame"]
        if previous and (
            stamp["run"] != previous["run"]
            or stamp["game_id"] != previous["game_id"]
            or stamp["hours"] <= previous["hours"]
        ):
            events.extend(s.export(last_seen) for s in series)
            active, series, before, last_seen = [], [], {}, {}
            capitulated.clear()
        elapsed = stamp["hours"] - previous["hours"] if previous else 0
        previous = stamp
        now, control = world.components(db, frame)
        army = {}
        strength = Counter()
        for u, tag, p, side, people in db.execute(
            "SELECT unit,tag,province,side,people FROM units WHERE frame=? AND kind='D'",
            (frame,),
        ):
            army[u] = (tag, p, side, people or 0)
            strength[tag] += 1
            last_seen[u] = frame
            if p in now and side == now[p].side:
                now[p].troops[u] = people
        # Governments in exile can retain other divisions after surrender.
        # Their presence cannot establish how a missing division was lost.
        surrendered = {
            tag
            for (tag,) in db.execute(
                "SELECT tag FROM nations WHERE frame=? AND capitulated", (frame,)
            )
        }
        for tag in surrendered - capitulated:
            strength[tag] = 0
        capitulated = surrendered
        split = set(cuts(before, now, control, world.neighbors))
        possible = split | {g for g in set(now.values()) if g.ring}
        # Match the whole footprint, even after a pocket breaks into fragments.
        # A restored corridor to an outside body ends this siege. Joining a
        # second pocket transfers its participants only after closing the old
        # observation, so no division can be lost twice at the same time.
        old_isolated = set().union(*(s.land for s in active))
        claimed = set()
        keep = []
        for siege in active:
            following = {
                now[p] for p in siege.land if p in now and now[p].side == siege.side
            }
            for u in siege.inside & army.keys():
                p = army[u][1]
                if now.get(p) in possible and now[p].side == siege.side:
                    following.add(now[p])
            relief = {
                g
                for g in following
                if not g.ring
                and any(
                    p not in old_isolated
                    and p in before
                    and before[p].side == siege.side
                    for p in g.land
                )
            }
            linked = following & claimed
            following -= relief | claimed
            close = None
            if not following:
                if relief:
                    close = "relieved"
                elif linked:
                    close = "joined"
                elif any(control.get(p) == siege.side for p in siege.land):
                    close = "uncertain"
            siege.observe(frame, following, army, strength, elapsed, close)
            if siege.end is None:
                keep.append(siege)
                claimed.update(following)
        for g in sorted(possible - claimed, key=lambda g: min(g.land)):
            if not g.troops:
                continue
            siege = Siege(g.side, g.foes.most_common(1)[0][0])
            siege.observe(frame, [g], army, strength, elapsed)
            series.append(siege)
            keep.append(siege)
        active = keep
        before = now
    events.extend(s.export(last_seen) for s in series)
    return events
