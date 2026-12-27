"""Dated tank division counts for the movie map, without pricing equipment."""

import gzip
import json
import sys
from collections import Counter
from pathlib import Path

from .core import packed, snapshot
from .movie_pockets import key


def tank_battalion(kind, profiles):
    """Classify a line slot by its requirements, including mod-specific types."""
    if kind.startswith("hq_"):
        return False
    requirements = profiles.get(kind, {}).get("need")
    if not requirements:
        return kind == "armor" or kind.endswith("_armor")
    for equipment, quantity in requirements.items():
        if quantity <= 0 or equipment.startswith("anti_tank_"):
            continue
        if equipment.endswith(("_tank_chassis", "_tank_equipment")):
            return True
    return False


def pocket_armor(db, root, events, first, last):
    profiles = {}
    if (root / "rules.gz").is_file():
        with gzip.open(root / "rules.gz") as src:
            profiles = json.load(src).get("sub_units", {})
    armor = {
        rev
        for rev, kind in db.execute(
            "SELECT revision,type FROM battalions WHERE kind='line'"
        )
        if tank_battalion(kind, profiles)
    }

    def tank(n, unit):
        row = db.execute(
            "SELECT template_revision FROM divisions WHERE frame=? AND unit=?",
            (n, unit),
        ).fetchone()
        return row is not None and row[0] in armor

    result = {}
    for name, ep in events.items():
        roster = {u["id"]: u for u in ep["roster"]}
        samples = {}
        for sample in ep["samples"]:
            n, count = sample["frame"], sample["count"]
            if not count or not first <= n <= last:
                continue
            inside = [
                unit
                for unit, u in roster.items()
                if u["first"] <= n and (u["until"] is None or n < u["until"])
            ]
            # A division can leave and return during a siege. An interval
            # spanning both visits cannot identify a smaller observed group.
            if len(inside) == count:
                samples[n] = sum(tank(n, unit) for unit in inside)
        counts = Counter()
        partial = {}
        if ep["end"] is None:
            # A pocket still present on the last save can already have losses.
            # Keep one date per lost tank division, including simultaneous losses.
            dates = sorted(
                u["until"]
                for unit, u in roster.items()
                if u["status"] == "lost"
                and u["until"] is not None
                and u["until"] <= last
                and tank(u["until"] - 1, unit)
            )
            if dates:
                partial["lostAt"] = dates
        elif first <= ep["end"] <= last:
            for unit, u in roster.items():
                status, until = u["status"], u["until"]
                if until is None or until > ep["end"]:
                    continue
                # Escapes are observed on the first save back outside. A
                # disappearance (including one between saves) has no such row.
                n = until if status == "out" else until - 1
                if tank(n, unit):
                    counts[status] += 1
        result[name] = {"samples": samples, **counts, **partial}
    return result


if __name__ == "__main__":
    database, folder, script, first, last, keys = sys.argv[1:]
    root = Path(folder)
    selected = set(json.loads(keys))
    with gzip.open(root / "meta.gz") as src:
        journal = json.load(src)["events"]
    # Match the studio's withPockets override, including newly inferred losses.
    journal.extend(json.loads(Path(script).read_bytes()).get("pocketEvents", ()))
    events = {
        key(e): e["episode"]
        for e in journal
        if (e.get("episode") or {}).get("type") == "pocket" and key(e) in selected
    }
    with snapshot(Path(database)) as db:
        sys.stdout.buffer.write(
            packed(pocket_armor(db, root, events, int(first), int(last)))
        )
