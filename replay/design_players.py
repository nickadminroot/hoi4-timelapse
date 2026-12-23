"""Anonymous lobby seats. A saved assignment alone does not prove attendance."""

import gzip
import json
import os
import subprocess
from collections import defaultdict
from itertools import zip_longest
from pathlib import Path
from tempfile import NamedTemporaryFile

from .core import packed
from .library import PARSER
from .saves import Saves


def cache_dir():
    return (
        Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "hoi4-replay"
    )


def save_cache(path, data):
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=path.parent, delete_on_close=False) as f:
            f.write(data)
            f.close()
            Path(f.name).replace(path)
    except OSError:
        pass  # A read-only cache must not prevent analysis.


def _read(rows, lines):
    seats = []
    for row, line in zip_longest(rows, lines):
        if row is None or not line:
            raise ValueError("Recording length differs from replay")
        frame, digest = row
        sha, present, *fields = line.rstrip().split("\t")
        if sha != digest:
            raise ValueError(f"Recording differs at frame {frame}")
        if present == "1":
            for field in fields:
                if field.startswith("P,"):
                    _, tag, alias, _ = field.split(",")
                    if tag and tag != "---" and int(alias) > 0:
                        seats.append((frame, tag, int(alias)))
    return seats


def _legacy(db, root):
    # hoi4-roster assigns recording-local numbers. Never use free text or
    # assume an unchanged roster from the country that wrote the autosaves.
    path = db.execute("PRAGMA database_list").fetchone()[2]
    if not path or not (root / "campaign.json").is_file():
        return []
    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
        saves = Saves(source, Path(path), root)
        cache = cache_dir() / f"lobby-v1-{saves.identity()}.gz"
        if cache.is_file():
            with gzip.open(cache) as f:
                return json.load(f)
        if not source.exists():
            return []
        roster = PARSER.with_name("hoi4-roster" + PARSER.suffix)
        with subprocess.Popen([roster, source], stdout=subprocess.PIPE, text=True) as p:
            rows = db.execute("SELECT frame,sha256 FROM frames ORDER BY frame")
            seats = _read(rows, p.stdout)
            if p.wait():
                return []
        save_cache(cache, gzip.compress(packed(seats), compresslevel=2))
        return seats
    except (ValueError, OSError, EOFError, TypeError):
        return []


def _spans(frames):
    spans = []
    for frame, value in sorted(frames.items()):
        if spans and spans[-1][1] == frame - 1 and spans[-1][2] == value:
            spans[-1][1] = frame
        else:
            spans.append([frame, frame, value])
    return spans


def attendance(db, root, first, last, options):
    """Return both observations and optional editorial corrections, separately."""
    lobby = defaultdict(dict)
    aliases = defaultdict(dict)
    if db.execute("PRAGMA table_info(player_seats)").fetchone():
        for frame, tag, count in db.execute(
            "SELECT frame, tag, seats FROM player_seats WHERE frame BETWEEN ? AND ? AND seats>0",
            (first, last),
        ):
            if tag and tag != "---":
                lobby[tag][frame] = count
    if db.execute("PRAGMA table_info(player_assignments)").fetchone():
        for frame, tag, alias in db.execute(
            "SELECT frame,tag,alias FROM player_assignments WHERE frame BETWEEN ? AND ?",
            (first, last),
        ):
            aliases[alias][frame] = tag
    else:
        for frame, tag, alias in _legacy(db, root):
            if first <= frame <= last and alias:
                aliases[alias][frame] = tag
        if not lobby:
            for history in aliases.values():
                for frame, tag in history.items():
                    lobby[tag][frame] = lobby[tag].get(frame, 0) + 1
    periods = options.get("playerPeriods")
    if periods is not None:
        source = "reviewed"
    elif "playerCountries" in options:
        source = "countries"
        periods = {tag: [[first, last]] for tag in options["playerCountries"]}
    elif lobby:
        source = "lobby"
        periods = {t: [[a, b] for a, b, _ in _spans(v)] for t, v in lobby.items()}
    else:
        source = "unknown"
        periods = {}
    return {
        "source": source,
        "periods": {
            tag: [
                [max(a, first), min(b, last)]
                for a, b in spans
                if a <= last and b >= first
            ]
            for tag, spans in sorted(periods.items())
            if any(a <= last and b >= first for a, b in spans)
        },
        "seats": {t: _spans(lobby[t]) for t in sorted(lobby)},
        "assignments": [
            {"number": i, "spans": _spans(aliases[i])} for i in sorted(aliases)
        ],
    }
