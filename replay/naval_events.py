"""Join observed engagements and the cumulative ship loss log within a run."""

from collections import Counter, defaultdict
from itertools import groupby

BATTLE_SIZE = 20
MIN_SIDE = 3
HEAVY_LOSSES = 5
EN_ROUTE = 4


def _battle(key, observed, losses, after):
    number, province = key
    tags = [Counter(), Counter()]
    ships = [{}, {}]
    samples = []
    for frame, (hours, roster) in observed.items():
        # The combat roster retains withdrawn and sunk ships. Count unique
        # participants to date, rather than treating the roster as survivors.
        for attacker, ship, tag, kind in roster:
            i = 0 if attacker else 1
            if ship not in ships[i]:
                tags[i][tag] += 1
                ships[i][ship] = kind
        samples.append(
            {
                "frame": frame,
                "province": province,
                "duration": hours,
                "count": [len(s) for s in ships],
            }
        )
    count = [len(s) for s in ships]
    if len(losses) < HEAVY_LOSSES and (
        min(count) < MIN_SIDE or sum(count) < BATTLE_SIZE
    ):
        return
    if not samples:
        # The entire battle may fit between two autosaves. Preserve its
        # confirmed loss report without inventing start time or fleet sizes.
        if not losses:
            return
        first = min(x[0] for x in losses)
        last = max(x[0] for x in losses)
        end = last
    else:
        first, last = samples[0]["frame"], samples[-1]["frame"]
        end = after.get(last)

    # A loss is identified by the game's naval combat ID and sea province,
    # never by a name alone, nor by withdrawal/sinking flags on a live unit.
    # When a tag is missing, recover its side from the recorded killer.
    def side(tag):
        if (tag in tags[0]) == (tag in tags[1]):
            return None
        return 0 if tag in tags[0] else 1

    for frame, tag, kind, name, killer in losses:
        if any(tags):
            break
        if tag and killer and killer != "---" and tag != killer:
            tags[0][tag] += 1
            tags[1][killer] += 1
    for frame, tag, kind, name, killer in losses:
        i, j = side(tag), side(killer)
        if i is None and j is not None:
            tags[1 - j][tag] += 1
        if i is not None and j is None and killer and killer != "---":
            tags[1 - i][killer] += 1
    if not all(tags):
        return
    sunk = []
    totals = [0, 0, 0]
    for frame, tag, kind, name, killer in losses:
        i = side(tag)
        i = i if i is not None else 2
        totals[i] += 1
        sunk.append({"frame": frame, "tag": tag, "kind": kind, "name": name, "side": i})
    for sample in samples:
        sample["lost"] = [
            sum(r["frame"] <= sample["frame"] and r["side"] == i for r in sunk)
            for i in range(3)
        ]
    parties = [[t for t, _ in team.most_common()] for team in tags]
    return {
        "kind": "naval_battle",
        "frame": first,
        "province": province,
        "front": None,
        "a": parties[0][0],
        "b": parties[1][0],
        "members": parties[0] + parties[1],
        "value": sum(count) if samples else None,
        "importance": 3 if sum(count) >= 50 or len(sunk) >= HEAVY_LOSSES else 2,
        "episode": {
            "type": "naval",
            "number": number,
            "end": end,
            "reason": "ended" if end else "ongoing",
            "parties": parties,
            "samples": samples,
            "classes": [dict(Counter(s.values())) for s in ships],
            "sunk": sunk,
            "lost": totals,
        },
    }


def _battles(db, frames):
    start, stop = frames[0]["frame"], frames[-1]["frame"]
    stamps = {s["frame"]: s for s in frames}
    after = {a: b for a, b in zip(stamps, list(stamps)[1:])}
    combats = defaultdict(dict)
    for f, b, p, h, attacker, ship, tag, kind, state in db.execute(
        """SELECT frame,battle,province,duration,attacker,ship,tag,definition,state
          FROM naval_combats JOIN naval_members USING(frame,battle) WHERE frame BETWEEN ? AND ?
          ORDER BY frame,battle,member""",
        (start, stop),
    ):
        # State 4 means the reinforcement has not entered combat. The numeric
        # arrival timer alone can remain positive after the ship has joined.
        if ship and tag:
            roster = combats[b, p].setdefault(f, (h, []))[1]
            if state != EN_ROUTE:
                roster.append((attacker, ship, tag, kind))
    losses = defaultdict(list)
    # Already sunk at baseline is history, not a new battle. Cumulative entries
    # must not be counted again on every day the engine retains them.
    for f, b, p, h, tag, kind, name, killer in db.execute(
        """SELECT MIN(frame),battle,province,hours,tag,definition,name,killer_tag
          FROM sunk_ships WHERE frame BETWEEN ? AND ? AND battle>0 AND province>0
          GROUP BY battle,province,hours,tag,model,definition,name,killer_tag,killer_name ORDER BY hours,tag,name""",
        (start, stop),
    ):
        key = b, p
        if f == start and key not in combats:
            continue
        if key in combats:
            i = next(iter(combats[key]))
            j = next(reversed(combats[key]))
            if h < stamps[i]["hours"] - combats[key][i][0] - 1 or f > after.get(j, j):
                continue
        losses[key].append((f, tag, kind, name, killer))
    for key in sorted(combats.keys() | losses.keys()):
        event = _battle(key, combats[key], losses[key], after)
        if event:
            yield event


def naval_battles(db, frames):
    for _, group in groupby(frames, key=lambda row: (row["run"], row["game_id"])):
        yield from _battles(db, list(group))
