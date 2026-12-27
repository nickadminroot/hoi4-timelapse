"""Restrict a movie plan to fronts where players actually fought one another."""

import argparse
import csv
import gzip
import json
import re
from collections import defaultdict
from pathlib import Path

from .clashes import _branches
from .core import snapshot
from .front_activity import Lines
from .postings import DEFAULT_RADIUS


def roster(db, file, away=()):
    """Read the anonymous per-save CSV produced by web/movie/roster.py."""
    dates = {
        n: (str(run), date)
        for n, run, date in db.execute("SELECT frame,run,date FROM frames")
    }
    present = defaultdict(set)
    seen = set()
    for row in csv.DictReader(file):
        n, tag = int(row["frame"]), row["tag"]
        if dates.get(n) != (row["run"], row["date"]) or (n, tag) in seen:
            raise ValueError(f"Roster mismatch at save {n} for {tag}")
        seen.add((n, tag))
        # Multiple seats on one country still supply just one army. An absent
        # lobby, unknown seat or a checked AI marker is never positive evidence.
        if (
            tag != "---"
            and not row["idea"]
            and any(
                re.fullmatch(r"P[1-9]\d*\*?", seat) for seat in row["lobby"].split()
            )
        ):
            present[n].add(tag)
    if {n for n, _ in seen} != dates.keys():
        raise ValueError("Incomplete roster")
    # In some mods the marker only refreshes monthly. Exclude intervals
    # identified in the local review without guessing exits from army size.
    for tag, first, last in away:
        a, b = int(first), int(last)
        if a > b or (a, tag) not in seen or (b, tag) not in seen:
            raise ValueError(f"Invalid absence for {tag} at {a}..{b}")
        for n in range(a, b + 1):
            present[n].discard(tag)
    return present


def contacts(db, n, frame, players):
    """Distinguish fighting the opposing players from just sharing a theatre."""
    fronts = frame["fronts"]
    lines = Lines(fronts, {k: v[0] for k, v in frame["nations"].items()})
    local = {f["id"]: f["track"] for f in fronts}
    deployed = defaultdict(lambda: [set(), set()])
    for stack in frame["stacks"]:
        _, tag, side, line, _, men = stack[:6]
        if line and men and tag in players and stack[13] <= DEFAULT_RADIUS:
            track = local[line]
            deployed[track][lines.slots[track][side]].add(tag)
    opposed = {t: pair for t, pair in deployed.items() if all(pair)}
    if not opposed:
        return
    # Combat tags locate the line. Actual division owners identify the
    # players, including volunteers fighting under another country's flag.
    owners = defaultdict(lambda: [set(), set()])
    for battle, attack, tag in db.execute(
        """SELECT p.battle,p.attacker,u.tag FROM land_participants p
           JOIN division_ids d USING(id_type,raw_id)
           JOIN units u ON u.frame=p.frame AND u.kind='D' AND u.unit=d.unit
           WHERE p.frame=? AND u.people>0""",
        (n,),
    ):
        if tag in players:
            owners[battle][attack].add(tag)
    encounters = defaultdict(set)
    fighting = set()
    for battle, province, defenders, attackers in db.execute(
        """SELECT d.battle,d.province,d.tags,a.tags FROM land_combat d
           JOIN land_combat a USING(frame,battle)
           WHERE d.frame=? AND d.attacker=0 AND a.attacker=1""",
        (n,),
    ):
        match = lines.match(province, [defenders.split(), attackers.split()])
        if not match or match[0] not in opposed:
            continue
        track, slots = match
        fighting.add(track)
        pair = [
            tags & opposed[track][slot] for tags, slot in zip(owners[battle], slots)
        ]
        if all(pair):
            encounters[track].update(*pair)
    for track in opposed:
        yield track, track in fighting, encounters[track]


def player_fronts(db, players, first, last, read, *, min_hours=0):
    frames = next((f for f, _ in _branches(db) if first in f), [])
    if first >= last or last not in frames:
        raise ValueError("Expected two saves on the same branch")
    clock = (
        dict(
            db.execute(
                "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ?",
                (first, last),
            )
        )
        if min_hours
        else None
    )
    periods = defaultdict(list)
    for n in frames:
        if not first <= n <= last:
            continue
        for track, battle, pair in contacts(db, n, read(n), players[n]):
            spans = periods[track]
            if not spans or spans[-1][-1][0] != n - 1:
                spans.append([])
            spans[-1].append((n, battle, pair))
    result = defaultdict(list)
    for track, spans in periods.items():
        for span in spans:
            direct = [n for n, _, pair in span if pair]
            if not direct:
                continue
            # Keep quiet days between encounters. Drop a bot-only opening
            # and leave one save for the final combat report before a tail.
            start, end = span[0][0], span[-1][0]
            if any(battle and n < direct[0] for n, battle, _ in span):
                start = direct[0]
            tail = any(battle and n > direct[-1] for n, battle, _ in span)
            # A final report may be carried one save past the PvP contact.
            # Count neither that extra time nor gaps between separate stints.
            stop = direct[-1] if tail else end
            if clock and clock[stop] - clock[start] < min_hours:
                continue
            if tail:
                end = stop + 1
            tags = sorted({tag for _, _, pair in span for tag in pair})
            result[track].append({"from": start, "to": end, "players": tags})
    return dict(result)


def restrict(plan, periods):
    if not periods:
        raise ValueError("No player encounters in this scene")
    # Trim named chapters too, so the MP4 bookmark count and pacing stay in sync.
    finale = [part.copy() for part in plan.get("finale", [])]
    for part in finale:
        if not part.get("fronts"):
            continue
        original = part["fronts"]
        kept = []
        for spec, title in original:
            tracks = spec["tracks"] if isinstance(spec, dict) else spec
            if isinstance(tracks, list):
                tracks = [track for track in tracks if track in periods]
                if tracks:
                    selection = (
                        dict(spec, tracks=tracks) if isinstance(spec, dict) else tracks
                    )
                    kept.append([selection, title])
            elif tracks in periods:
                kept.append([tracks, title])
        if not kept and part.get("compare") in ("frontHistory", "fronts"):
            raise ValueError(f"No player encounters in {part['title']}")
        if part.get("compare") == "frontHistory":
            part["seconds"] = part["seconds"] * len(kept) / len(original)
        part["fronts"] = kept
    return {**plan, "finale": finale, "playerFronts": periods}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("campaign", type=Path)
    parser.add_argument("roster", type=Path, help="CSV from web/movie/roster.py")
    parser.add_argument("plan", type=Path)
    parser.add_argument(
        "--away", action="append", nargs=3, metavar=("TAG", "FIRST", "LAST"), default=[]
    )
    args = parser.parse_args()
    root = args.campaign
    config = json.loads((root / "campaign.json").read_text(encoding="utf-8"))
    database = Path(config.get("external_database", root / "campaign.sqlite"))
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    scene = plan["scene"]

    def read(n):
        with gzip.open(root / "frames" / f"{n}.gz") as frame:
            return json.load(frame)

    with (
        snapshot(database) as db,
        args.roster.open(newline="", encoding="utf-8") as file,
    ):
        players = roster(db, file, args.away)
        first, last = scene.get("from", 1), scene.get("to", config["count"])
        periods = player_fronts(db, players, first, last, read)
        # Do not lose players who flew, produced, or never met a human army.
        plan["playerCountries"] = sorted(
            {t for i in range(first, last + 1) for t in players[i]}
        )
    print(json.dumps(restrict(plan, periods), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
