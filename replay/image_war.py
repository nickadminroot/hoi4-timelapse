"""Choose a camp anchor from one replay branch, without a plan or original saves."""

import sqlite3
from collections import defaultdict
from pathlib import Path


def _conflicts(db, first, last):
    """Yield cumulative casualties and participants of each inferred war.

    In 1.20 active_relations/war_relation is bilateral. The optional ID
    belongs to a war goal. There is no shared war ID or roster in the save.
    Link relations through a common belligerent in the same snapshot.
    The same pair and start time carry a conflict across snapshots, even as
    allies enter or leave. Mere faction membership or successive wars of
    the same country do not link them. Concurrent wars sharing a combatant
    cannot always be distinguished from a single coalition war.
    """
    # Aggregate in SQLite to avoid unpacking every counter on every save.
    # Keeping exact frame numbers avoids bridging gaps in observations.
    rows = db.execute(
        """SELECT a,b,start_hours,max(casualties_a),max(casualties_b),
                  group_concat(frame)
           FROM wars WHERE frame BETWEEN ? AND ? GROUP BY a,b,start_hours""",
        (first, last),
    )
    links = defaultdict(set)
    fighting = defaultdict(dict)
    peaks = {}
    for a, b, start, x, y, frames in rows:
        if a > b:
            a, b, x, y = b, a, y, x
        pair = a, b, start
        # Rank the whole observed war, including its opening balance if
        # recording began mid-war. Each directed cumulative counter counts
        # once, even across corrections, reversals or duplicate saves.
        old_x, old_y = peaks.get(pair, (0, 0))
        peaks[pair] = max(old_x, x), max(old_y, y)
        observed = frames.split(",")
        for tag in (a, b):
            by_frame = fighting[tag]
            for frame in observed:
                other = by_frame.setdefault(frame, pair)
                if pair != other:
                    links[pair].add(other)
                    links[other].add(pair)

    for seed in tuple(peaks):
        if seed not in peaks:
            continue
        todo = [seed]
        participants = set()
        lost = 0
        while todo:
            pair = todo.pop()
            if pair in peaks:
                participants.update(pair[:2])
                lost += sum(peaks.pop(pair))
                todo.extend(links[pair])
        yield lost, participants


def choose_anchor(
    db: sqlite3.Connection, root: Path, first: int, last: int
) -> str | None:
    """Return the top military IC producer in the largest war of this branch."""
    count, runs = db.execute(
        """SELECT count(*), count(DISTINCT run) FROM frames
           WHERE frame BETWEEN ? AND ?""",
        (first, last),
    ).fetchone()
    if first < 1 or runs != 1 or count != last - first + 1:
        raise ValueError("Expected a single continuous replay branch")

    # Human losses measure fighting independently of how frequently saves
    # were made. Participant count breaks ties, including zero-loss wars.
    _, participants = min(
        _conflicts(db, first, last),
        key=lambda war: (-war[0], -len(war[1]), sorted(war[1])),
        default=(0, set()),
    )
    if not participants:
        return None

    # Same integral as movie_stats.breakdown, over the entire branch including
    # pre-war production. A rate applies until the next save, never beyond it.
    output = dict(
        db.execute(
            """SELECT o.tag, sum(o.speed * ((b.hours - a.hours) / 24.0))
               FROM output_rates o JOIN frames a ON a.frame=o.frame
               JOIN frames b ON b.frame=o.frame+1
               WHERE o.frame>=? AND o.frame<? AND o.kind='M' AND o.speed>0
                 AND b.hours>a.hours GROUP BY o.tag""",
            (first, last),
        )
    )
    return min(participants, key=lambda tag: (-output.get(tag, 0), tag))
