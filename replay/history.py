"""Front continuity and timeline marks derived entirely from campaign.sqlite.

history(db) takes an existing SQLite connection (read-only is sufficient). The
result is JSON-ready. All IDs are integers except the two levels of dict keys
in tracks. A run change, change of game or clock rollback starts a new baseline
without generating transitions. There is no interpolation over missing dates.

* tracks[str(frame)][str(front)] = track. Track IDs start at 1, are unique
  across runs and occur at most once per frame. Follow equal IDs first.
* links = [{frame, kind, from, to}, ...]. IDs here are TRACKS. At a split the
  main branch retains its ID and `from` also gives rise to `to`. At a merge
  `from` ends and continues in `to`. `frame` is the first frame after the
  change. Links are evidence of shared borders, not transfers of units.
* events are sorted by frame, then decreasing importance (3 major, 2 normal,
  1 minor). Each contains frame, importance, kind, a, b, province, front and
  value. a/b are tags or F:<id>, b may be empty. province is a representative
  land province for the camera, front is LOCAL to this frame. Both are nullable.
  A mark means "first observed in this snapshot", not an exact in-game time.

Kinds and extra fields:

* faction_join / faction_leave: a is the first of `members` (all affected
  country tags), b the faction, value the number of members changing. A switch
  produces both marks. Leaving uses the old faction ID.
* war_start / war_end: value direct hostile relations appeared / disappeared
  between a and b. `pairs` contains the exact [tag, tag] pairs, in a/b order,
  not attacker/defender order. For several unaligned countries with identical
  changes of opponents, a/b label one representative pair. Use `pairs` for
  the full list. A faction label groups several tags on that side without
  implying that every member fought. End uses the previous grouping.
  Neither disappearance nor a territory transfer proves a peace or surrender.
* capital_lost / capital_return: a lost control of its capital STATE to b /
  got a previously lost capital state back from b. `state` is that state ID.
  capital_control: while the same state is still listed as `capital_of`'s
  capital after such a loss, control passed from b to a (both other tags).
  capital_move: a changed capital without an observed loss of the old state,
  b is empty, `state` is the new one and `previous` the old one. value is null.
  The archive does not identify the exact capital city within a state.
* territory_gain / territory_return: a gained control of value land provinces
  from b since the previous frame (minimum 12). `returned` counts those seen
  under a in this run. Use territory_return only when *all* came back. These
  are gross transfers between controllers, not net area or changes of owner.
* front_open / front_close: notable independent line appeared / disappeared.
  front_peak: maximum observed assigned personnel of a large sustained line.
  a and b are sides. `track` is persistent, value is combined assigned people
  (not casualties or participants in combat). Close uses the last observation's
  sides, province and value, and front=null. Open/close require >=2 snapshots
  and >=100k at peak. Peak requires >=7 snapshots and >=1M on a line at least
  five typical province spacings long, after the first observation. At most
  one mark per kind and side pair per frame. Minor lines remain in tracks.
"""

import sqlite3
from collections import defaultdict
from dataclasses import dataclass, field
from itertools import groupby
from math import hypot
from statistics import median


def _event(
    frame, kind, importance, a, b="", province=None, front=None, value=None, **extra
):
    return dict(
        frame=frame,
        kind=kind,
        importance=importance,
        a=a,
        b=b,
        province=province,
        front=front,
        value=value,
        **extra,
    )


class _Map:
    def __init__(self, db):
        self.width = int(
            dict(db.execute("SELECT key,value FROM metadata")).get("width", 0)
        )
        self.points = {}
        self.landmass = {}
        self.state_of = {}
        self.provinces_in = defaultdict(list)
        for p, s, x, y, land in db.execute(
            "SELECT province,state,x,y,landmass FROM provinces WHERE land AND state>0"
        ):
            self.points[p] = x, y
            self.landmass[p] = land
            self.state_of[p] = s
            self.provinces_in[s].append(p)
        self.length = {}
        distances = []
        for border, a, b, length in db.execute(
            "SELECT border,a,b,length_px FROM borders"
        ):
            self.length[border] = length
            if a in self.points and b in self.points:
                distances.append(self.distance(self.points[a], self.points[b]))
        # Scale the tolerance to the installed map's typical province spacing.
        self.reach = 2 * median(distances) if distances else 0

        # The nearest province center can be far from a long frontier. Use
        # actual edge midpoints for shifted lines, unwrapping seam crossings.
        sums = {}
        for edge, x, y, dx, dy in db.execute(
            "SELECT border,x,y,dx,dy FROM segments "
            "WHERE border IN (SELECT DISTINCT border FROM front_edges)"
        ):
            weight = abs(dx) + abs(dy)
            x += dx / 2
            origin, sx, sy, total = sums.get(edge, (x, 0, 0, 0))
            sums[edge] = (
                origin,
                sx + weight * self.dx(x, origin),
                sy + weight * (y + dy / 2),
                total + weight,
            )
        self.centers = {
            e: (origin + sx / total, sy / total)
            for e, (origin, sx, sy, total) in sums.items()
            if total
        }

    def dx(self, x, origin):
        d = x - origin
        if self.width and abs(d) > self.width / 2:
            d += self.width if d < 0 else -self.width
        return d

    def distance(self, a, b):
        return hypot(self.dx(a[0], b[0]), a[1] - b[1])

    def anchor(self, provinces):
        """A real province nearest the group center, unwrapped across the seam."""
        if not provinces:
            return None
        x0 = self.points[min(provinces)][0]
        n = len(provinces)
        x = x0 + sum(self.dx(self.points[p][0], x0) for p in provinces) / n
        y = sum(self.points[p][1] for p in provinces) / n
        return min(provinces, key=lambda p: (self.distance(self.points[p], (x, y)), p))


@dataclass
class _Line:
    local: int
    sides: tuple[str, str]
    length: int
    people: int = 0
    edges: set = field(default_factory=set)
    provinces: set = field(default_factory=set)
    opponents: set = field(default_factory=set)
    track: int = 0
    anchor: int | None = None


class _Snapshot:
    def __init__(self, db, world, frame, wars, limit=None):
        self.frame = frame
        self.wars = wars
        self.side = {}
        self.capital = {}
        for tag, side, capital in db.execute(
            "SELECT tag,side,capital FROM countries WHERE frame=?", (frame,)
        ):
            self.side[tag] = side
            if capital:
                self.capital[tag] = capital
        self.states = dict(
            db.execute("SELECT state,controller FROM states WHERE frame=?", (frame,))
        )
        self.overrides = dict(
            db.execute(
                "SELECT province,controller FROM overrides WHERE frame=?", (frame,)
            )
        )
        self.lines = {}
        for local, a, b, length in db.execute(
            "SELECT front,a,b,length_px FROM fronts WHERE frame=? ORDER BY front",
            (frame,),
        ):
            self.lines[local] = _Line(local, tuple(sorted((a, b))), length)
        population = (
            db.execute("SELECT front,people FROM front_totals WHERE frame=?", (frame,))
            if limit is None
            else db.execute(
                """SELECT front,sum(people) FROM units
                             WHERE frame=? AND kind='D' AND front IS NOT NULL AND distance_px<=?
                             GROUP BY front""",
                (frame, limit),
            )
        )
        for local, people in population:
            self.lines[local].people += people
        for local, border, a, b in db.execute(
            "SELECT front,border,province_a,province_b FROM front_edges WHERE frame=?",
            (frame,),
        ):
            line = self.lines[local]
            if border not in world.centers:
                x, y = world.points[a]
                bx, by = world.points[b]
                world.centers[border] = (x + world.dx(bx, x) / 2, (y + by) / 2)
            line.edges.add(border)
            line.provinces.update((a, b))
            line.opponents.add(
                tuple(sorted((self.control(world, a), self.control(world, b))))
            )
        for line in self.lines.values():
            line.anchor = world.anchor(line.provinces)

    def capital_anchor(self, world, state):
        land = world.provinces_in.get(state)
        if not land:
            return None
        held = [p for p in land if self.control(world, p) == self.states[state]]
        return world.anchor(held or land)

    def control(self, world, province):
        return self.overrides.get(province, self.states[world.state_of[province]])


def _near(world, left, right, reach):
    """At least half the line must be near the other one, in both directions."""
    nearby = 0
    for e in left.edges:
        if any(
            world.distance(world.centers[e], world.centers[f]) <= reach
            for f in right.edges
        ):
            nearby += world.length[e]
            if 2 * nearby >= left.length:
                return True
    return False


def _match(world, old, new, next_id, links):
    # A pair of actual controllers may stay at war through a faction change.
    # Equal local numbers, or just one common belligerent, mean nothing.
    candidates, overlap, shifted = [], [], []
    retained, inherited = set(), set()
    for p in old:
        for q in new.lines.values():
            if p.sides != q.sides and p.opponents.isdisjoint(q.opponents):
                continue
            shared = sum(world.length[e] for e in p.edges & q.edges)
            common = len(p.provinces & q.provinces)
            if shared and 5 * shared >= min(p.length, q.length):
                overlap.append((p, q))
                retained.add(p.track)
                inherited.add(q.local)
                candidates.append(
                    (-shared, -common, abs(p.length - q.length), p.track, q.local)
                )
            elif p.anchor and q.anchor:
                shifted.append((p, q, common))

    # Do not let a nearby vanishing pocket steal a real split's child.
    for p, q, common in shifted:
        if p.track in retained or q.local in inherited:
            continue
        if world.landmass[p.anchor] != world.landmass[q.anchor]:
            continue
        reach = world.reach * (1.75 if common else 1)
        if _near(world, p, q, reach) and _near(world, q, p, reach):
            distance = world.distance(world.points[p.anchor], world.points[q.anchor])
            candidates.append((0, -common, distance, p.track, q.local))

    # Largest surviving piece wins an ID. Never give it to two components,
    # even if both are wholly contained in yesterday's line.
    used = set()
    for *_, track, local in sorted(candidates):
        q = new.lines[local]
        if track not in used and not q.track:
            q.track = track
            used.add(q.track)
    for q in new.lines.values():
        if not q.track:
            q.track = next_id
            next_id += 1
    for p, q in overlap:
        if (p.track in used) != (q.track in used):
            links.append(
                {
                    "frame": new.frame,
                    "kind": "split" if p.track in used else "merge",
                    "from": p.track,
                    "to": q.track,
                }
            )
    return next_id


class _Span:
    """Only the endpoints and maximum are needed after matching a frame."""

    def __init__(self, frame, line, baseline):
        self.first = self.last = self.peak = (frame, line)
        self.baseline = baseline
        self.count = 1
        self.closed = None

    def extend(self, frame, line):
        self.count += 1
        self.last = (frame, line)
        if line.people > self.peak[1].people:
            self.peak = self.last


def _front_events(world, spans, links):
    # Suppress one-frame fragments and avoid calling a split a new theater.
    branches = {
        (link["frame"], link["to"] if link["kind"] == "split" else link["from"])
        for link in links
    }
    marks = {}
    for track, span in spans.items():
        if span.count < 2 or span.peak[1].people < 100_000:
            continue
        choices = []
        if not span.baseline:
            choices.append(("front_open", *span.first))
        if span.closed is not None:
            choices.append(("front_close", span.closed, span.last[1]))
        # The nearest-front allocation can assign millions to a tiny pocket.
        # Highlight peaks only on lines at least five province spacings long.
        frame, peak = span.peak
        if (
            span.count >= 7
            and frame != span.first[0]
            and peak.people >= 1_000_000
            and peak.length >= 2.5 * world.reach
        ):
            choices.append(("front_peak", frame, peak))
        for kind, frame, line in choices:
            if (frame, track) in branches:
                continue
            key = frame, kind, line.sides
            event = _event(
                frame,
                kind,
                2 if line.people >= 500_000 else 1,
                *line.sides,
                line.anchor,
                None if kind == "front_close" else line.local,
                line.people,
                track=track,
            )
            if key not in marks or marks[key]["value"] < line.people:
                marks[key] = event
    return marks.values()


def _war_groups(source, other):
    # Factions are already a useful grouping. Unaffiliated countries can
    # also enter in one wave. Coalesce them only for identical opponent sets.
    changes = source.wars - other.wars
    opponents = defaultdict(set)
    for a, b, _ in changes:
        opponents[a].add(b)
        opponents[b].add(a)

    def group(tag):
        side = source.side.get(tag, tag)
        return (side,) if side != tag else ("", *sorted(opponents[tag]))

    groups = defaultdict(list)
    for a, b, _ in changes:
        sa, sb = group(a), group(b)
        if sa > sb:
            sa, sb, a, b = sb, sa, b, a
        groups[sa, sb].append([a, b])
    for (sa, sb), pairs in groups.items():
        pairs.sort()
        enemies = {tuple(sorted(p)) for p in pairs}
        line = max(
            (
                line
                for line in source.lines.values()
                if not enemies.isdisjoint(line.opponents)
            ),
            key=lambda line: (line.people, line.length),
            default=None,
        )
        # Use a real pair, preferably on the selected line, as the label.
        sample = next(
            (p for p in pairs if line and tuple(sorted(p)) in line.opponents), pairs[0]
        )
        a = sa[0] if sa[0] and len({p[0] for p in pairs}) > 1 else sample[0]
        b = sb[0] if sb[0] and len({p[1] for p in pairs}) > 1 else sample[1]
        yield a, b, pairs, line


def _diplomacy(world, old, new):
    groups = defaultdict(list)
    for tag in old.side.keys() | new.side.keys():
        before, after = old.side.get(tag, tag), new.side.get(tag, tag)
        if before != after:
            if before != tag:
                groups["faction_leave", before].append(tag)
            if after != tag:
                groups["faction_join", after].append(tag)
    for (kind, side), members in groups.items():
        members.sort()
        snapshot = old if kind == "faction_leave" else new
        capital = snapshot.capital.get(members[0])
        yield _event(
            new.frame,
            kind,
            2,
            members[0],
            side,
            snapshot.capital_anchor(world, capital),
            value=len(members),
            members=members,
        )

    # Compare wars by actual countries BEFORE grouping. Joining a faction
    # changes labels on the map but cannot start or end a direct relation.
    for kind, source, other in (("war_end", old, new), ("war_start", new, old)):
        for a, b, pairs, line in _war_groups(source, other):
            yield _event(
                new.frame,
                kind,
                3 if line or len(pairs) > 1 else 2,
                a,
                b,
                line.anchor if line else None,
                line.local if line and source is new else None,
                len(pairs),
                pairs=pairs,
            )


def _territory(world, old, new, lost, capitals):
    # Overrides can outlive the state-level transfer, or disappear while
    # actual control stays unchanged. Compare only potentially touched land.
    touched = (old.overrides.keys() | new.overrides.keys()) & world.state_of.keys()
    for state, tag in new.states.items():
        if old.states.get(state) != tag:
            touched.update(world.provinces_in[state])
    transfers = defaultdict(list)
    returned = defaultdict(int)
    for p in touched:
        a, b = new.control(world, p), old.control(world, p)
        if a != b:
            transfers[a, b].append(p)
            returned[a, b] += (a, p) in lost
            lost.add((b, p))
    for (a, b), provinces in transfers.items():
        n = len(provinces)
        if n >= 12:
            count = returned[a, b]
            kind = "territory_return" if count == n else "territory_gain"
            yield _event(
                new.frame,
                kind,
                3 if n >= 50 else 2,
                a,
                b,
                world.anchor(provinces),
                value=n,
                returned=count,
            )

    # Inactive tags also have nominal capitals. Only losing a state that
    # the country actually controlled counts. This says nothing about why.
    for tag, state in old.capital.items():
        controller = new.states.get(state)
        if old.states.get(state) != tag or not controller:
            continue
        if controller != tag:
            capitals.add((tag, state))
            yield _event(
                new.frame,
                "capital_lost",
                3,
                tag,
                controller,
                new.capital_anchor(world, state),
                state=state,
            )
        elif (
            (target := new.capital.get(tag))
            and target != state
            and new.states.get(target) == tag
            and (tag, target) not in capitals
        ):
            yield _event(
                new.frame,
                "capital_move",
                1,
                tag,
                province=new.capital_anchor(world, target),
                state=target,
                previous=state,
            )
    for tag, state in tuple(capitals):
        before, after = old.states[state], new.states[state]
        if after == tag:
            capitals.remove((tag, state))
            yield _event(
                new.frame,
                "capital_return",
                3,
                tag,
                before,
                new.capital_anchor(world, state),
                state=state,
            )
        elif (
            tag != before != after
            and old.capital.get(tag) == new.capital.get(tag) == state
        ):
            yield _event(
                new.frame,
                "capital_control",
                2,
                after,
                before,
                new.capital_anchor(world, state),
                state=state,
                capital_of=tag,
            )


def history(db: sqlite3.Connection, limit=None) -> dict:
    """Build {tracks, links, events} using SELECT only. See module for the JSON contract."""
    cursor = db.cursor()
    cursor.row_factory = None
    world = _Map(cursor)
    # wars has no frame index. Stream one ordered query instead of scanning
    # the full table for each frame or retaining every relation in Python.
    war_cursor = db.cursor()
    war_cursor.row_factory = None
    war_cursor.execute("SELECT frame,a,b,start_hours FROM wars ORDER BY frame")
    wars = groupby(war_cursor, key=lambda row: row[0])
    war_frame, relations = next(wars, (None, ()))
    tracks, links, events = {}, [], []
    spans = {}
    next_id = 1
    old = identity = previous_hours = None
    frames = cursor.execute(
        "SELECT frame,run,game_id,hours FROM frames ORDER BY frame"
    ).fetchall()
    for frame, run, game, hours in frames:
        hostile = set()
        if frame == war_frame:
            hostile = {(min(a, b), max(a, b), start) for _, a, b, start in relations}
            war_frame, relations = next(wars, (None, ()))
        new = _Snapshot(cursor, world, frame, hostile, limit)
        if old is None or (run, game) != identity or hours < previous_hours:
            old = None
            lost, capitals = set(), set()
        next_id = _match(world, old.lines.values() if old else (), new, next_id, links)
        tracks[str(frame)] = {
            str(line.local): line.track for line in new.lines.values()
        }
        if old:
            events.extend(_diplomacy(world, old, new))
            events.extend(_territory(world, old, new, lost, capitals))
            active = set(tracks[str(frame)].values())
            for line in old.lines.values():
                if line.track not in active:
                    spans[line.track].closed = frame
        for line in new.lines.values():
            if line.track in spans:
                spans[line.track].extend(frame, line)
            else:
                spans[line.track] = _Span(frame, line, old is None)
        old, identity, previous_hours = new, (run, game), hours
    events.extend(_front_events(world, spans, links))
    events.sort(
        key=lambda e: (
            e["frame"],
            -e["importance"],
            e["kind"],
            e["a"],
            e["b"],
            e.get("state", 0),
            e.get("capital_of", ""),
        )
    )
    return {"tracks": tracks, "links": links, "events": events}
