"""Infer camps from the diplomatic history of an immutable recording."""

import json
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from itertools import groupby
from pathlib import Path

from .core import snapshot
from .multiple_camps import multiple_camps

CAMPS = ("F:A", "F:B")


def camp_codes(plan) -> tuple[str, ...]:
    if plan is not None and "groups" in plan:
        return tuple(group["code"] for group in plan["groups"])
    return CAMPS


def alliance_leaders(tags):
    # The economic leader of the Allied camp can change between recordings.
    return ("GER", "ENG" if "ENG" in tags else "USA", "SOV", "JAP")


def alliance_codes(plan, first=None, last=None):
    """Match the four main alliances by leader, preserving their stable codes."""
    groups = plan["groups"]
    if first is not None:
        active = {
            side
            for tag in plan["actors"]
            for start, end, side in plan["spans"].get(tag, ())
            if start <= last and end >= first
        }
        groups = [group for group in groups if group["code"] in active]
    codes = {g["leader"]: g["code"] for g in groups}
    leaders = alliance_leaders(codes)
    if all(tag in codes for tag in leaders):
        return {tag: codes[tag] for tag in leaders}
    return {}


@dataclass
class Period:
    tag: str
    side: str
    original: str
    subject: str | None
    start: int
    end: int
    first_war: int | None = None
    last_war: int | None = None
    # Separate simultaneous opponents from successive, unrelated wars.
    opponent_sets: set[frozenset[int]] = field(default_factory=set, repr=False)

    @property
    def fought(self):
        return self.first_war is not None


class Relations:
    """Disjoint sets with parity. Each edge either preserves or reverses camp."""

    def __init__(self, size):
        self.parent = list(range(size))
        self.flip = [0] * size
        self.size = [1] * size

    def find(self, i):
        if self.parent[i] != i:
            root, sign = self.find(self.parent[i])
            self.parent[i] = root
            self.flip[i] ^= sign
        return self.parent[i], self.flip[i]

    def connect(self, a, b, opposite):
        x, left = self.find(a)
        y, right = self.find(b)
        if x != y:
            if self.size[y] > self.size[x]:
                x, y = y, x
            self.parent[y] = x
            self.size[x] += self.size[y]
            self.flip[y] = left ^ right ^ opposite


def month_end(month):
    # HOI4 counts months from January of year 0, and hours from year -5000.
    if not month:
        return None
    year, number = divmod(month, 12)
    end = (31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365)[number]
    return ((year + 5000) * 365 + end) * 24 - 1


def snapshot_at(hours, first, current, hour):
    # The first snapshot confirming a change determines its date. Clamp logs
    # older than the recording or ending in the future to this run's bounds.
    if hour is None:
        return current
    return max(first, bisect_right(hours, hour, first - 1, current))


def side_at(plan, tag, frame):
    for a, b, side in plan["spans"].get(tag, ()):
        if a <= frame <= b:
            return side
    return None


def _naval_history(db, plan):
    # These three series count entries in the log still present at each save.
    # A negative delta may mean an old sinking expired, even after a switch.
    hours, starts, runs = [], {}, {}
    for frame, run, hour in db.execute(
        "SELECT frame,run,hours FROM frames ORDER BY frame"
    ):
        hours.append(hour)
        starts[frame] = runs.setdefault(run, frame)
    history = {side: defaultdict(lambda: [0, 0, 0]) for side in camp_codes(plan)}

    def record(frame, hour, owner, killer=None, count=None):
        day = snapshot_at(hours, starts[frame], frame, hour)
        lost = side_at(plan, owner, day)
        if lost:
            if count is None:
                history[lost][frame][0] += 1
            else:
                history[lost][frame][2] += count
        if killer and (won := side_at(plan, killer, day)):
            history[won][frame][1] += 1

    for row in db.execute("SELECT frame,hours,tag,killer_tag FROM sunk_ships"):
        record(*row)
    for frame, month, owner, count in db.execute(
        "SELECT frame,month,owner,convoys FROM sunk_convoys"
    ):
        record(frame, month_end(month), owner, count=count)
    return history


def _frames(db):
    # Ignore unused country slots. After annexation the countries row often
    # remains forever, while the national snapshot and active units disappear.
    national = db.execute("PRAGMA user_version").fetchone()[0] >= 3
    status = "n.autonomy" if national else "NULL"
    join = "LEFT JOIN nations n USING(frame,tag)" if national else ""
    present = "AND (n.tag IS NOT NULL OR c.fighting)" if national else ""
    countries = db.execute(f"""
        SELECT c.frame,c.tag,c.side,c.original,{status} FROM countries c {join}
        WHERE c.tag IN (SELECT a FROM wars UNION SELECT b FROM wars) {present}
        ORDER BY c.frame,c.tag""")
    wars = db.execute("SELECT frame,a,b FROM wars ORDER BY frame,a,b")
    populations = groupby(countries, key=lambda row: row[0])
    battles = groupby(wars, key=lambda row: row[0])
    people = next(populations, None)
    pairs = next(battles, None)
    for frame, run in db.execute("SELECT frame,run FROM frames ORDER BY frame"):
        population = {}
        enemies = defaultdict(set)
        if people and people[0] == frame:
            population = {
                tag: (side, orig, status) for _, tag, side, orig, status in people[1]
            }
            people = next(populations, None)
        if pairs and pairs[0] == frame:
            for _, a, b in pairs[1]:
                enemies[a].add(b)
                enemies[b].add(a)
            pairs = next(battles, None)
        yield run, frame, population, enemies


def _history(frames):
    periods, allies, wars, continuity = [], set(), set(), []
    active, previous = {}, {}
    for _, frame, population, enemies in frames:
        current, factions = {}, {}
        for tag, (side, original, subject) in population.items():
            i = active.get(tag)
            old = periods[i] if i is not None else None
            opponents = enemies.get(tag, set())
            # A civil-war tag can be recycled for a completely different country.
            same = old and old.original == original
            new_war = (
                same
                and old.fought
                and opponents
                and opponents.isdisjoint(previous.get(tag, ()))
            )
            if not same or side != old.side or subject != old.subject or new_war:
                if same:
                    # Only use continuity after processing actual diplomacy.
                    # A new dependency or exit from an alliance is the weaker
                    # bridge if the two wars require different allegiances.
                    weight = 3
                    if side != old.side and old.side != tag:
                        weight = 2
                    if subject != old.subject:
                        weight = 1
                    continuity.append((weight, i, len(periods)))
                i = len(periods)
                periods.append(Period(tag, side, original, subject, frame, frame))
            current[tag] = i
            periods[i].end = frame
            if opponents:
                if not periods[i].fought:
                    periods[i].first_war = frame
                periods[i].last_war = frame
            if side != tag:
                leader = factions.setdefault(side, i)
                if leader != i:
                    allies.add((leader, i))
        for tag, opponents in enemies.items():
            if tag in current and len(opponents) > 1:
                periods[current[tag]].opponent_sets.add(
                    frozenset(current[o] for o in opponents if o in current)
                )
            for other in opponents:
                if tag < other and tag in current and other in current:
                    wars.add((current[tag], current[other]))
        active, previous = current, enemies
    return periods, allies, wars, continuity


def _append(rows, start, end, side, *, split=False):
    if rows and not split and rows[-1][1] + 1 == start and rows[-1][2] == side:
        rows[-1][1] = end
    else:
        rows.append([start, end, side])


def _solve(history, anchor, result):
    periods, allies, wars, continuity = history
    graph = Relations(len(periods) + 1)
    root = len(periods)
    combatants = {(p.tag, p.original) for p in periods if p.fought}
    for i, p in enumerate(periods):
        if p.tag == anchor and (p.tag, p.original) in combatants:
            graph.connect(root, i, 0)
    for a, b in sorted(allies):
        graph.connect(a, b, 0)
    # A three-sided war need not be bipartite. Direct hostilities with the
    # reference country take precedence over a more distant inference.
    for a, b in sorted(
        wars, key=lambda pair: (all(periods[i].tag != anchor for i in pair), pair)
    ):
        graph.connect(a, b, 1)
    for _, a, b in sorted(continuity, reverse=True):
        graph.connect(a, b, 0)
    base, sign = graph.find(root)
    factions = defaultdict(list)
    for i, p in enumerate(periods):
        group, parity = graph.find(i)
        if group != base or (p.tag, p.original) not in combatants:
            continue
        side = CAMPS[sign ^ parity]
        _append(result["spans"][p.tag], p.start, p.end, side)
        if p.side != p.tag:
            factions[p.side].append((p.start, p.end, side))
    for key, intervals in factions.items():
        rows = result["spans"][key]
        for start, end, side in sorted(intervals):
            if rows and rows[-1][1] >= start:
                rows[-1][1] = max(rows[-1][1], end)
            else:
                _append(rows, start, end, side)
    for a, b in sorted(wars):
        if graph.find(a) == graph.find(b) and graph.find(a)[0] == base:
            p, q = periods[a], periods[b]
            result["conflicts"].append([max(p.start, q.start), p.tag, q.tag])


def solve(histories, anchor=None, *, db=None, entries=()):
    histories = tuple(histories)  # Both the actor list and the solver need each run.
    opponents = defaultdict(set)
    for periods, _, wars, _ in histories:
        for a, b in wars:
            left, right = periods[a].tag, periods[b].tag
            opponents[left].add(right)
            opponents[right].add(left)
    actors = sorted(opponents, key=lambda tag: (-len(opponents[tag]), tag))
    if anchor and anchor != "multi" and anchor not in opponents:
        raise ValueError("Опорная страна не участвовала в войнах этой записи")
    anchor = anchor or (actors[0] if actors else None)
    result = {
        "anchor": anchor,
        "actors": actors,
        "spans": defaultdict(list),
        "conflicts": [],
    }
    if anchor == "multi":
        result["groups"], intervals = multiple_camps(histories, actors, db, entries)
        # The dashboard can open with the report's four series without
        # hiding smaller wars or combining camps from different branches.
        if len(histories) == 1 and (codes := alliance_codes(result)):
            result["comparison"] = list(codes.values())
        if entries:
            result["entries"] = {tag: start for tag, start, _ in entries}
        for tag, rows in intervals.items():
            previous = None
            for start, end, side, original in rows:
                # Preserve the identity boundary even within one coalition.
                _append(
                    result["spans"][tag], start, end, side, split=original != previous
                )
                previous = original
    else:
        for history in histories:
            _solve(history, anchor, result)
    return result


@lru_cache(maxsize=8)
def _read(database):
    with snapshot(database) as db:
        return [
            _history(frames)
            for _, frames in groupby(_frames(db), key=lambda row: row[0])
        ]


def camp_entries(database, anchor):
    if anchor != "multi":
        return ()
    path = Path(database).with_name("camp-entries.json")
    if not path.is_file():
        return ()
    settings = json.loads(path.read_bytes())
    if not isinstance(settings, dict) or any(
        not isinstance(rule, dict)
        or type(rule.get("from")) is not int
        or not isinstance(rule.get("with"), str)
        for rule in settings.values()
    ):
        raise ValueError("Неверный формат camp-entries.json")
    return tuple((tag, rule["from"], rule["with"]) for tag, rule in settings.items())


def camps(database, anchor=None):
    return _cached(database, anchor, camp_entries(database, anchor))


@lru_cache(maxsize=24)
def _cached(database, anchor, entries):
    histories = _read(database)
    with snapshot(database) as db:
        plan = solve(histories, anchor, db=db, entries=entries)
        for tag, start, _ in entries:
            for frame, a, b in db.execute(
                "SELECT frame,a,b FROM wars WHERE frame>=? AND (a=? OR b=?)",
                (start, tag, tag),
            ):
                side = side_at(plan, a, frame)
                if side and side == side_at(plan, b, frame):
                    raise ValueError(f"{a} и {b} воюют друг с другом на сейве {frame}")
        plan["navy"] = _naval_history(db, plan)
        # Avoid loading historical frames in the UI just to show a flag.
        plan["identity"] = {}
        if db.execute("PRAGMA user_version").fetchone()[0] >= 3:
            for tag in plan["actors"]:
                for i, (start, _, _) in enumerate(plan["spans"].get(tag, ())):
                    if not i and plan.get("entries", {}).get(tag) != start:
                        continue
                    row = db.execute(
                        """SELECT cosmetic,original,ruling_party FROM countries
                        LEFT JOIN nations USING(frame,tag) WHERE frame=? AND tag=?""",
                        (start, tag),
                    ).fetchone()
                    if row:
                        plan["identity"][f"{tag}:{start}"] = list(row)
    return plan


def at(plan, frame):
    return {
        code: side
        for code, spans in plan["spans"].items()
        for start, end, side in spans
        if start <= frame <= end
    }


if __name__ == "__main__":
    import sys

    print(json.dumps(camps(Path(sys.argv[1]), sys.argv[2])))
