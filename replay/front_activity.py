"""Front-local battle history. A journal follows an orders group and can vanish.

Use every save. The journal is authoritative for finished battles. A running
combat can supply an estimate only if it disappears without a matching report.
"""

from bisect import bisect_right
from collections import Counter, defaultdict, deque
from dataclasses import dataclass, field

from .clashes import _branches

DAMAGE_CACHE = "front-damage-v1.gz"
WEEK = 7 * 24
LAST_BATTLES = 10
LOSSES = [
    "front_losses",
    "loss_per_battle",
    "reported_losses",
    "estimated_losses",
    "front_battles",
]
DAMAGE = ["org_damage", "str_damage", "air_org_damage", "air_str_damage"]
AIR = ["air_power", "planes_lost"]


def unique_reports(db, first_frame=None, last_frame=None):
    for report, _ in battle_reports(db, first_frame, last_frame):
        yield report


def battle_reports(db, first_frame=None, last_frame=None, *, flags=False):
    # Decide on the first observation, before filtering by outcome. Some
    # reloads set overrun retroactively on whole blocks of ordinary battles.
    outcome = "b.overrun AND NOT b.defensive_victory" if flags else "0"
    for frames, hours in _branches(db):
        if first_frame is not None and (
            frames[-1] <= first_frame or frames[0] > last_frame
        ):
            continue
        # Local IDs and army/theatre references are not stable. Different
        # theatres may also own identical copies of one report in a single save.
        first = {}
        seen = set()
        # For overrun detection retain the number of identical flagged
        # copies in the first journal only. Never count a later reload.
        flagged = {}
        for i, b, h, p, d, a, ld, la, fd, fa, overrun in db.execute(
            f"""
            SELECT b.frame,b.battle,b.hours,b.province,d.people_lost,a.people_lost,d.leader,a.leader,
                   d.air_factor,a.air_factor,{outcome}
            FROM battles b JOIN frames f USING(frame)
            JOIN battle_sides d USING(frame,battle) JOIN battle_sides a USING(frame,battle)
            WHERE b.frame BETWEEN ? AND ? AND b.hours>=? AND b.hours<=f.hours
              AND d.attacker=0 AND a.attacker=1 ORDER BY b.frame,b.battle""",
            (frames[0], min(frames[-1], last_frame or frames[-1]), hours[0]),
        ):
            key = h, p, d, a, ld, la
            # Several divisions can be destroyed in the same place and hour,
            # even under the same leader with identical manpower. Compare their
            # equipment in the first save (model IDs are local to that save).
            if first.setdefault(key, i) != i:
                continue
            if i == frames[0]:
                continue
            tags = [[], []]
            for side, tag in db.execute(
                "SELECT attacker,tag FROM battle_countries WHERE frame=? AND battle=?",
                (i, b),
            ):
                tags[side].append(tag)
            equipment = tuple(
                db.execute(
                    """SELECT attacker,recovered,model,amount_raw FROM battle_equipment
                   WHERE frame=? AND battle=? ORDER BY 1,2,3,4""",
                    (i, b),
                )
            )
            signature = key, tuple(tuple(sorted(t)) for t in tags), equipment
            if overrun and signature in flagged:
                flagged[signature][1] += 1
            if all(tags) and signature not in seen:
                seen.add(signature)
                # A save stamped h can still have the battle running at h.
                # Use the first save after that hour, capped by the first
                # actual report. The same closure must not yield an estimate.
                stop = bisect_right(hours, h)
                frame = min(i, frames[stop]) if stop < len(frames) else i
                if first_frame is None or first_frame < frame:
                    report = frame, i, h, p, tags, (d, a), (fd, fa), equipment
                    if flags:
                        flagged[signature] = [report, int(bool(overrun))]
                    else:
                        yield report, 0
        yield from flagged.values()


def _reports(db, gear=None):
    reports = defaultdict(list)
    for frame, i, h, p, tags, lost, _, equipment in unique_reports(db):
        reports[frame].append((h, p, tags, lost))
        if gear is not None and equipment:
            # Model IDs are local to the first save containing the report.
            gear[i].append((p, tags, equipment))
    return reports


def _side(tags, sides):
    found = {sides[t] for t in tags if t in sides}
    return next(iter(found)) if len(found) == 1 else None


class Lines:
    """One owner for each province and opposing pair. Skip ambiguous contacts."""

    def __init__(self, fronts, sides, previous=None):
        self.sides = sides
        self.index = defaultdict(set)
        self.slots = {}
        for f in fronts:
            track = f["track"]
            a, b = f["a"], f["b"]
            pair = frozenset((a, b))
            # A track can survive a faction change and even a reversal of
            # a/b in the export. Follow the unchanged opponent or its members.
            old = previous.slots.get(track) if previous else None
            left = 0
            if old:
                if a in old:
                    left = old[a]
                elif b in old:
                    left = 1 - old[b]
                else:
                    votes = Counter()
                    for tag, code in sides.items():
                        before = previous.sides.get(tag)
                        if code in pair and before in old:
                            votes[old[before] if code == a else 1 - old[before]] += 1
                    left = int(votes[1] > votes[0])
            self.slots[track] = {a: left, b: 1 - left}
            for _, a, b in f["edges"]:
                self.index[a, pair].add(track)
                self.index[b, pair].add(track)

    def match(self, province, tags):
        sides = tuple(_side(t, self.sides) for t in tags)
        tracks = self.index.get((province, frozenset(sides)))
        if tracks and len(tracks) == 1:
            track = next(iter(tracks))
            return track, tuple(self.slots[track][side] for side in sides)


@dataclass
class Battle:
    province: int
    duration: int
    tags: list = field(default_factory=list)
    counters: list = field(default_factory=list)
    lost: list = field(default_factory=list)
    owner: tuple | None = None


def _participants(db, i):
    return {
        (b, attack): (men, hp)
        for b, attack, men, hp in db.execute(
            """
        SELECT p.battle,p.attacker,sum(u.people),sum(u.strength) FROM land_participants p
        JOIN division_ids d USING(id_type,raw_id) JOIN units u ON u.frame=p.frame AND u.kind='D' AND u.unit=d.unit
        WHERE p.frame=? AND u.strength>0 GROUP BY p.battle,p.attacker""",
            (i,),
        )
    }


def _combats(db, i, *, losses):
    participants = _participants(db, i) if losses else None
    current = {}
    for bid, p, d, attack, tags, people, org, hp, air_org, air_hp in db.execute(
        """
        SELECT battle,province,duration,attacker,tags,people,ground_org,ground_str,air_org,air_str
        FROM land_combat WHERE frame=? ORDER BY battle,attacker""",
        (i,),
    ):
        b = current.setdefault(bid, Battle(p, d))
        b.tags.append(tags.split())
        b.counters.append((org, hp, air_org, air_hp))
        if participants is None:
            continue
        # The running manpower counter may only cover departed divisions.
        # Convert observed HP loss at the participating divisions' men/HP ratio.
        men, strength = participants.get((bid, attack), (0, 0))
        estimate = round((hp + air_hp) * men / strength) if strength else 0
        b.lost.append(max(people, estimate))
    return {key: b for key, b in current.items() if len(b.tags) == 2}


class FrontDamage:
    """Share counter continuity and attribution with older, read-only imports."""

    def __init__(self, db, *, losses=False):
        self.db = db
        self.losses = losses
        self.intervals = {}
        self.reset()

    def reset(self):
        self.running = None

    def add(self, i, lines):
        daily = Counter()
        first = self.running is None
        closed = self.running or {}
        self.running = _combats(self.db, i, losses=self.losses)
        for bid, b in self.running.items():
            old = closed.get(bid)
            if old and old.province == b.province and old.duration <= b.duration:
                closed.pop(bid)
            else:
                old = None
            b.owner = lines.match(b.province, b.tags) or (old.owner if old else None)
            if not b.owner:
                continue
            track, codes = b.owner
            for side, received in enumerate(b.counters):
                # The game puts damage on the victim. Display it on the inflicter.
                key = track, codes[1 - side]
                for j, total in enumerate(received):
                    before = old.counters[side][j] if old else 0
                    daily[key, DAMAGE[j]] += max(0, total - before)
        # The first observation includes fighting before the branch. Keep it
        # for the existing weekly display and as the next interval's baseline.
        if not first:
            for track, slots in lines.slots.items():
                self.intervals.setdefault(str(track), {})[str(i)] = {
                    side: [round(daily[(track, slot), k], 5) for k in DAMAGE[:2]]
                    for side, slot in slots.items()
                }
        return daily, closed


class FrontActivity:
    def __init__(self, db, labels, *, active=None):
        self.db = db
        self.zones = {int(p): z for p, z in labels.get("zone", {}).items()}
        self.combats = FrontDamage(db, losses=True)
        self.reports = _reports(db)
        version = db.execute("PRAGMA user_version").fetchone()[0]
        self.active = version >= 6 if active is None else active
        self.air = version >= 3 and bool(self.zones)
        self.keys = LOSSES + (DAMAGE if self.active else []) + (AIR if self.air else [])
        self.gaps = defaultdict(list)
        if self.air:
            for i, t, z in db.execute("SELECT frame,tag,region FROM air_gaps"):
                self.gaps[i].append((t, z))
        self.run = None
        self.hour = None

    def _reset(self):
        self.previous = Lines([], {})
        self.combats.reset()
        self.people = defaultdict(Counter)
        self.recent = defaultdict(lambda: deque(maxlen=LAST_BATTLES))
        self.week = deque()
        self.planes = Counter()
        self.missing = Counter()
        self.damage = Counter()

    def _finish(self, owner, hour, losses, estimated):
        track, codes = owner
        for k, lost in zip(codes, losses):
            totals = self.people[track, k]
            totals["front_losses"] += lost
            totals["estimated_losses" if estimated else "reported_losses"] += lost
            totals["front_battles"] += 1
            self.recent[track, k].append((hour, lost))

    def _battles(self, i, hour, lines):
        daily, closed = self.combats.add(i, lines) if self.active else (Counter(), {})
        for h, p, tags, lost in sorted(self.reports.get(i, ())):
            owner = lines.match(p, tags) or self.previous.match(p, tags)
            for bid, b in closed.items():
                if b.province == p and (
                    (owner and b.owner == owner)
                    or all(set(a).intersection(t) for a, t in zip(b.tags, tags))
                ):
                    owner = b.owner or owner
                    closed.pop(bid)
                    break
            if owner:
                self._finish(owner, h, lost, False)
        for b in closed.values():
            if b.owner and any(b.lost):
                self._finish(b.owner, hour, b.lost, True)
        self.previous = lines
        return daily

    def _air(self, i, sides):
        power, losses, gaps = Counter(), Counter(), Counter()
        if self.air:
            for tag, z, n in self.db.execute(
                """SELECT tag,region,sum(superiority) FROM air_missions
                    WHERE frame=? AND active=1 AND executing<>'' GROUP BY tag,region""",
                (i,),
            ):
                power[sides.get(tag, tag), z] += n or 0
            for tag, z, n in self.db.execute(
                """SELECT tag,region,sum(total) FROM air_losses
                    WHERE frame=? AND side='own' GROUP BY tag,region""",
                (i,),
            ):
                losses[tag, z] += n
            for tag, z in self.gaps[i]:
                gaps[tag, z] += 1
        return power, losses, gaps

    def add(self, meta, fronts, sides):
        i, hour = meta["frame"], meta["hours"]
        run = meta["run"], meta["game_id"]
        if run != self.run or hour < self.hour:
            self._reset()
        self.run, self.hour = run, hour
        lines = Lines(fronts, sides, self.previous)
        daily = self._battles(i, hour, lines)
        power, losses, gaps = self._air(i, sides)
        self.week.append((hour, daily, losses, gaps))
        self.damage.update(daily)
        self.planes.update(losses)
        self.missing.update(gaps)
        while self.week[0][0] <= hour - WEEK:
            _, expired, air, missing = self.week.popleft()
            self.damage.subtract(expired)
            self.planes.subtract(air)
            self.missing.subtract(missing)
        # Store the window by country. A new faction ID must not erase the
        # last seven days of the same air forces' losses.
        weekly, missing = Counter(), set()
        for (tag, zone), count in self.planes.items():
            if count:
                weekly[sides.get(tag, tag), zone] += count
        for (tag, zone), count in self.missing.items():
            if count:
                missing.add((sides.get(tag, tag), zone))
        for f in fronts:
            zones = sorted(
                {
                    self.zones[p]
                    for _, a, b in f["edges"]
                    for p in (a, b)
                    if self.zones.get(p)
                }
            )
            for side in (f["a"], f["b"]):
                key = f["track"], lines.slots[f["track"]][side]
                totals = f["totals"][side]
                recent = self.recent[key]
                totals.update({k: self.people[key][k] for k in LOSSES})
                totals["loss_per_battle"] = (
                    round(sum(n for _, n in recent) / len(recent), 3)
                    if recent
                    else None
                )
                if recent:
                    f.setdefault("recentLosses", {})[side] = list(recent)
                if self.active:
                    for k in DAMAGE:
                        totals[k] = round(max(0, self.damage[key, k]), 5)
                if self.air:
                    regions = [
                        (
                            z,
                            round(power[side, z], 5),
                            None if (side, z) in missing else weekly[side, z],
                        )
                        for z in zones
                    ]
                    f.setdefault("regionStats", {})[side] = regions
                    totals["air_power"] = (
                        round(sum(row[1] for row in regions), 5) if zones else None
                    )
                    totals["planes_lost"] = (
                        sum(row[2] for row in regions)
                        if zones and all(row[2] is not None for row in regions)
                        else None
                    )
