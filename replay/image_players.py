"""Anonymous player control and observed player-vs-player fronts for static sheets."""

import gzip
import json
import subprocess
from collections import defaultdict
from pathlib import Path

from . import design_players, movie_pvp
from .core import packed
from .design_players import cache_dir, save_cache
from .library import PARSER
from .saves import Saves


def _read_roster(db, lines):
    """Verify the whole recording before sharing counts across selections."""
    frames = db.execute("SELECT frame, sha256 FROM frames ORDER BY frame")
    lobby, orders = [], []
    for row, line in zip(frames, lines, strict=True):
        # Use the same digest check and anonymous seats as attendance().
        seats = design_players._read([row], [line])
        lobby.extend(seats)
        occupied = {tag for _, tag, _ in seats}
        for field in line.rstrip().split("\t"):
            if field.startswith("A,"):
                _, tag, groups, count, *_ = field.split(",")
                if int(groups) or tag in occupied:
                    orders.append((row[0], tag, int(groups), int(count)))
    return lobby, orders


def _legacy_orders(db, root, *, need_lobby=False):
    path = db.execute("PRAGMA database_list").fetchone()[2]
    if not path or not (root / "campaign.json").is_file():
        return []
    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
        key = Saves(source, Path(path), root).identity()
        lobby_cache = cache_dir() / f"lobby-v1-{key}.gz"
        cache = cache_dir() / f"army-orders-v1-{key}.gz"
        if need_lobby and lobby_cache.is_file():
            return []
        if not need_lobby and cache.is_file():
            try:
                with gzip.open(cache) as f:
                    return json.load(f)
            except (ValueError, OSError, EOFError):
                pass  # Recover a damaged cache if the archive is still here.
        if not source.exists():
            return []
        roster = PARSER.with_name("hoi4-roster" + PARSER.suffix)
        with subprocess.Popen([roster, source], stdout=subprocess.PIPE, text=True) as p:
            lobby, orders = _read_roster(db, p.stdout)
            if p.wait():
                return []
        if not lobby_cache.is_file():
            save_cache(lobby_cache, gzip.compress(packed(lobby), compresslevel=2))
        save_cache(cache, gzip.compress(packed(orders), compresslevel=2))
        return orders
    except (ValueError, OSError, EOFError, TypeError):
        return []  # Without matching originals, use the observed AI dates alone.


def _orders(db, root, starts):
    tags = {tag for tag, _ in starts}
    if db.execute("PRAGMA table_info(army_orders)").fetchone():
        args = ",".join("?" for _ in tags)
        rows = db.execute(
            f"SELECT frame, tag, groups, orders FROM army_orders WHERE tag IN ({args})",
            tuple(tags),
        )
    else:
        rows = _legacy_orders(db, root)
    # The same recording can be imported with different branch boundaries.
    times = {
        n: (run, h) for n, run, h in db.execute("SELECT frame, run, hours FROM frames")
    }
    result = defaultdict(dict)
    for n, tag, groups, count in rows:
        if tag in tags:
            result[tag][n] = *times[n], groups, count
    return result


def _takeover(mark, seated, orders):
    # Like roster.jump, look back at most one monthly refresh plus a few
    # days. Only use a reorganisation to refine a confirmed AI takeover.
    if mark not in orders:
        return mark
    run, start, _, _ = orders[mark]
    n = best = mark
    score = 0
    while n - 1 in seated and n - 1 in orders:
        branch, hour, groups, count = orders[n - 1]
        _, later, new_groups, new_count = orders[n]
        if branch != run or hour > later or start - hour > 35 * 24:
            break
        if new_groups > groups and new_count > count:
            jump = (new_groups - groups) * (new_count - count)
            if jump > score:
                best, score = n, jump
        n -= 1
    return best


def _spans(frames):
    spans = []
    for n in sorted(frames):
        if spans and spans[-1][1] == n - 1:
            spans[-1][1] = n
        else:
            spans.append([n, n])
    return spans


def players(db, root, first, last, film):
    """Inclusive control periods by country. Explicit reviews always win."""
    film = film or {}
    # attendance() always builds an assignment history, even for a reviewed
    # plan. A static sheet only needs periods, so skip the archive entirely.
    if film.get("playerPeriods") is not None:
        result = {}
        for tag, spans in sorted(film["playerPeriods"].items()):
            clipped = [
                [max(a, first), min(b, last)]
                for a, b in spans
                if a <= last and b >= first
            ]
            if clipped:
                result[tag] = clipped
        return result
    if "playerCountries" in film:
        return {tag: [[first, last]] for tag in sorted(film["playerCountries"])}
    # Old imports also require hoi4-roster for attendance. Populate both
    # caches from one pass on the first use of such a recording.
    if not db.execute("PRAGMA table_info(player_assignments)").fetchone():
        _legacy_orders(db, root, need_lobby=True)
    info = design_players.attendance(db, root, first, last, film)
    if info["source"] != "lobby":
        return info["periods"]
    # A change in co-op head count does not interrupt country control.
    seated = {
        tag: {n for a, b in spans for n in range(a, b + 1)}
        for tag, spans in info["periods"].items()
    }
    marked = defaultdict(set)
    if db.execute("PRAGMA table_info(ideas)").fetchone():
        # smart_bots is granted to AI countries monthly and cancelled on
        # return. Never guess from arbitrary ideas containing 'bot' or 'ai'.
        for tag, n in db.execute(
            "SELECT tag, frame FROM ideas WHERE idea=? AND frame BETWEEN ? AND ?",
            (film.get("botIdea", "smart_bots"), first, last),
        ):
            if tag in seated and n in seated[tag]:
                marked[tag].add(n)
    for tag, dates in marked.items():
        seated[tag] -= dates
    # Avoid reading an entire recording when no marker follows a lobby seat.
    starts = [
        (tag, n) for tag, dates in marked.items() for n in dates if n - 1 in seated[tag]
    ]
    if starts:
        orders = _orders(db, root, starts)
        for tag, mark in starts:
            start = _takeover(mark, seated[tag], orders.get(tag, {}))
            seated[tag].difference_update(range(start, mark))
    return {tag: _spans(dates) for tag, dates in seated.items() if dates}


def fronts(db, root, first, last, periods):
    """Use the same division owners, battles and report tails as the movie."""
    present = defaultdict(set)
    for tag, spans in periods.items():
        for a, b in spans:
            for n in range(max(first, a), min(last, b) + 1):
                present[n].add(tag)
    if not any(len(tags) >= 2 for tags in present.values()):
        return {}
    if not db.execute("PRAGMA table_info(land_participants)").fetchone():
        return {}

    def read(n):
        with gzip.open(root / "frames" / f"{n}.gz") as frame:
            return json.load(frame)

    if first == last:
        return {}
    return movie_pvp.player_fronts(db, present, first, last, read, min_hours=7 * 24)
