"""Land combat markers for the player and the offline movie server."""

import sys
from bisect import bisect_left
from pathlib import Path

from .core import packed, snapshot


def _branches(db):
    frames, hours = [], []
    previous = None
    for frame, hour, run, game in db.execute(
        "SELECT frame,hours,run,game_id FROM frames ORDER BY frame"
    ):
        if frames and ((run, game) != previous or hour < hours[-1]):
            yield frames, hours
            frames, hours = [], []
        frames.append(frame)
        hours.append(hour)
        previous = run, game
    if frames:
        yield frames, hours


def clashes(database: Path):
    """Return [ending frame (1-based), province, hours since previous save]."""
    if not database.is_file():
        return []
    result = []
    with snapshot(database) as db:
        if not db.execute("PRAGMA table_info(battles)").fetchone():
            return []
        for frames, hours in _branches(db):
            # combat_data.date is an absolute game hour. Reports persist across
            # saves and battle IDs are frame-local. Coincident marks draw once.
            marks = db.execute(
                """SELECT DISTINCT b.hours,b.province FROM battles b JOIN frames f USING(frame)
                   WHERE b.frame BETWEEN ? AND ? AND b.province>0
                     AND b.hours>? AND b.hours<=f.hours""",
                (frames[0], frames[-1], hours[0]),
            )
            # A report stamped exactly at a save may first appear in a later
            # journal. Find the first right endpoint, even for repeated dates.
            for hour, province in sorted(marks):
                i = bisect_left(hours, hour)
                result.append([frames[i], province, hour - hours[i - 1]])
    return result


if __name__ == "__main__":
    sys.stdout.buffer.write(packed(clashes(Path(sys.argv[1]))))
