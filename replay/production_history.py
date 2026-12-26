"""Read the daily land and air production queues of an immutable recording."""

import gzip
import json
import os
import re
import sqlite3
import tarfile
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory

from compression import zstd

from .core import packed
from .saves import Saves

# logistics/history 11 and 13 record completed equipment by archetype. Queue
# 12 is naval. Queue 14 is a combined total, not an additional delivery.
_QUEUES = (11, 13)
_CAPACITY = 30


def _daily(text, width):
    """Newest completed day first. Reject changed layouts and truncated replies."""
    match = re.fullmatch(
        r"0 = \{\s+max_elements = (\d+)\s+offset = (\d+)\s+is_full = ([01])"
        r"(?:\s+data = \{([^{}]*)\})?\s+\}\s*",
        text,
    )
    if not match:
        return None
    size, offset, full = map(int, match.groups()[:3])
    if size != _CAPACITY or not 0 <= offset < size:
        return None
    values = match[4]
    slots = [{} for _ in range(size)]
    if values is not None:
        # The engine omits the data array on an empty queue, but retains its
        # header and cursor. A missing queue itself is never read as zero.
        values = values.split()
        if len(values) != size * width:
            return None
        for i, value in enumerate(values):
            if value == "0.00000":
                continue
            count, _, fraction = value.partition(".")
            if not count.isdecimal() or fraction != "00000":
                return None
            slots[i // width][i % width] = int(count)
    return offset, [slots[offset - 1 - j] for j in range(size if full else offset)]


def _samples(db):
    """Use overlapping windows. A solid archive only needs one sequential pass."""
    wanted = set()
    start = previous = last_hour = run = None
    for i, branch, hours in db.execute(
        "SELECT frame,run,hours FROM frames ORDER BY frame"
    ):
        if previous is None or branch != run:
            # Capture zero categories before the first orders complete.
            wanted.add(i)
        if previous is None or branch != run or hours - start > 24 * (_CAPACITY - 5):
            if previous:
                wanted.add(previous)
            start = hours if branch != run else last_hour
            run = branch
        previous, last_hour = i, hours
    if previous:
        wanted.add(previous)
    return wanted


def _scan(root, source, wanted, tags, width, game):
    from .design_equipment import _inspect, _selected_saves
    from .library import PARSER, _dictionary

    inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    if not inspector.is_file():
        raise FileNotFoundError(inspector)
    queries = {
        f"countries/{tag}/logistics/history/{q}/history_queue/0": (tag, q)
        for tag in tags
        for q in _QUEUES
    }
    # parse.cpp stores only nonzero categories. Recover the actual set of
    # explicit zero fields instead of assuming every mod role is reported.
    queries.update(
        {f"countries/{t}/country_reports/equipment_production": (t, 0) for t in tags}
    )
    requests = dict.fromkeys(queries, (1, max(256, width * _CAPACITY + 1)))
    with (
        TemporaryDirectory() as temp,
        _dictionary(game) as tokens,
        closing(_selected_saves(root, source, wanted)) as saves,
        ThreadPoolExecutor(2) as readers,
    ):

        def inspect(item):
            i, raw = item
            path = Path(temp) / f"{i}.hoi4"
            try:
                path.write_bytes(raw)
                parts = _inspect(inspector, path, tokens, requests)
            finally:
                path.unlink(missing_ok=True)
            rows = []
            for key, text in parts.items():
                if queries[key][1] == 0:
                    zeros = re.findall(r"^  (\w+) = 0\.00000$", text, re.MULTILINE)
                    if zeros:
                        rows.append((*queries[key], 0, zeros))
                elif text and (queue := _daily(text, width)):
                    rows.append((*queries[key], *queue))
            return i, rows

        result = list(readers.map(inspect, saves, buffersize=2))
    if {i for i, _ in result} != wanted:
        raise ValueError("Incomplete equipment history")
    return result


def _archive(db, root, names):
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database or Path(database).resolve() != (root / "campaign.sqlite").resolve():
        return []
    meta = json.loads((root / "campaign.json").read_bytes())
    source = root / (meta.get("source") or "recording")
    recording = Saves(source, Path(database), root).identity()
    tags = [
        t
        for (t,) in db.execute(
            "SELECT DISTINCT tag FROM production WHERE kind='M' ORDER BY tag"
        )
    ]
    wanted = _samples(db)
    key = sha256(packed([recording, names, tags, sorted(wanted)])).hexdigest()
    cache = (
        Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "hoi4-replay"
    )
    path = cache / f"production-v2-{key}.gz"
    if path.is_file():
        with gzip.open(path) as stream:
            return json.load(stream)
    result = _scan(
        root, source, wanted, tags, len(names), Path(meta.get("game") or ".")
    )
    try:
        cache.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=cache, delete_on_close=False) as f:
            f.write(gzip.compress(packed(result)))
            f.close()
            Path(f.name).replace(path)
    except OSError:
        pass
    return result


def _windows(samples, names, clocks):
    # The offset points at the still open slot. A monthly autosave can land
    # during that update. Never use it as the oldest completed day. Overlaps
    # are redundant observations, not deliveries to add a second time.
    observed = {}
    for i, rows in samples:
        for tag, queue, _, days in rows:
            if not queue or (clock := clocks.get((i, tag))) is None:
                continue
            run, end = clock
            for distance, row in enumerate(days[: _CAPACITY - 1]):
                key = run, tag, queue, end - distance
                values = {names[int(k)]: n for k, n in row.items()}
                if observed.setdefault(key, values) != values:
                    observed[key] = None
    return observed


def _explicit_zeros(samples, clocks, totals):
    """Recover only the sparse fields whose zero encoding was directly seen.

    The importer suppresses a zero category inside a country report. Require
    the imported report and clock, the same branch and tag, and a zero field
    verified on tape. Never synthesize a missing country's report.
    """
    fields = {}
    for i, rows in samples:
        for tag, queue, _, names in rows:
            if queue or (clock := clocks.get((i, tag))) is None:
                continue
            fields.setdefault((clock[0], tag), set()).update(names)
    for key, report in totals.items():
        if (clock := clocks.get(key)) is not None and report:
            for role in fields.get((clock[0], key[1]), ()):
                report.setdefault(role, 0)


def _verified(days, equipment, before, after, military):
    # A column index is meaningful only in the imported archetype order.
    # Require independent agreement with the country's cumulative counters,
    # including secondary roles, before using a subtype split. Missing rows in
    # reports are suppressed zero categories only within a saved report.
    totals = Counter()
    for _, day in days:
        for name, n in day.items():
            spec = equipment[name]
            for role in spec.get("roles") or (spec.get("role"),):
                totals[role] += n
    return all(
        totals[role] == after.get(role, 0) - before.get(role, 0)
        for role in totals.keys() | (military & (before.keys() | after.keys()))
    )


def observations(db, root, totals, first, last):
    """Return the production clock and verified daily observations, if present."""
    ticks, daily, archetypes = {}, {}, {}
    if not totals or not root:
        return ticks, daily, archetypes
    try:
        with gzip.open(root / "rules.gz") as stream:
            equipment = json.load(stream)["equipment"]
        names = [k for k, v in equipment.items() if v.get("is_archetype")]
        if not names:
            return ticks, daily, archetypes
        clocks = {
            (i, tag): (run, hour // 24)
            for i, tag, run, hour in db.execute(
                """SELECT DISTINCT frame,tag,run,report_hours+days*24 AS tick
                   FROM reports JOIN frames USING(frame) WHERE kind='equipment'
                   AND tick%24=0 AND hours-tick BETWEEN 0 AND 24"""
            )
        }
        # Monthly and daily autosaves may bracket the same midnight tick.
        # Use the report date + completed days, not the displayed date gap.
        for (i, tag), (run, start) in clocks.items():
            right = clocks.get((i + 1, tag))
            if first <= i < last and right and right[0] == run and right[1] >= start:
                ticks[i, tag] = right[1] - start
        samples = _archive(db, root, names)
        if not samples:
            return ticks, daily, archetypes
        _explicit_zeros(samples, clocks, totals)
        windows = _windows(samples, names, clocks)
        archetypes = {
            rev: equipment[kind]["archetype"]
            for rev, kind in db.execute("SELECT revision,type FROM designs")
            if equipment.get(kind, {}).get("archetype") in names
        }
        # Only use roles actually attached to military orders in this playset.
        # Hull and convoy increments belong to a separate naval queue.
        military = set()
        for (kind,) in db.execute(
            "SELECT DISTINCT type FROM output_rates WHERE kind='M'"
        ):
            spec = equipment.get(kind, {})
            military.update(spec.get("roles") or (spec.get("role"),))
        for (i, tag), span in ticks.items():
            if not 0 < span < _CAPACITY:
                continue
            run, start = clocks[i, tag]
            days = []
            for day in range(start + 1, start + span + 1):
                land, air = (windows.get((run, tag, q, day)) for q in _QUEUES)
                if land is None or air is None or land.keys() & air.keys():
                    break
                days.append((day * 24, land | air))
            else:
                if _verified(
                    days, equipment, totals[i, tag], totals[i + 1, tag], military
                ):
                    daily[i, tag] = days
    except (
        OSError,
        ValueError,
        EOFError,
        KeyError,
        IndexError,
        sqlite3.Error,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
    ):
        # A portable replay can lack source saves. Preserve the ordinary
        # counters and the same unknown/estimated semantics in that case.
        pass
    return ticks, daily, archetypes
