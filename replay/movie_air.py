"""Refine the regional air-loss ledger from the recording's per-wing evidence."""

import gzip
import json
import re
import sqlite3
import tarfile
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from compression import zstd

from .camps import side_at
from .core import packed
from .design_equipment import _inspect, _selected_saves
from .design_players import cache_dir, save_cache
from .library import PARSER
from .movie_stats import YEAR
from .prices import air_class

# A small fixed vocabulary for the binary 1.20 history. Do not re-extract the
# dictionary from a different version of the game installed after the import.
_TOKENS = """11\tid
198\treceiver
225\ttype
424\ttime
776\tvalue
10754\ttag
10864\tfriend
10983\tenemy
12247\tstrategic_air
14325\tcombat_history
"""
# Sender records are claims and type 3 counts disruptions. Only the owner's
# receiver channels for air combat, AA and armored trains can refine a debit in air_losses.
_RECEIVER = re.compile(r"receiver = \{\s+type = ([45]|10)\s+value = (\d+)\.0+\s+\}")


def _receipts(text, tag, *, victories=False):
    side = "enemy" if victories else "friend"
    for entry in text.split(f"{side} = {{\n")[1:]:
        owner = re.search(r'\n  tag = "([^"\n]+)"\n', entry)
        if not owner:
            continue
        unit = re.match(r"  id = (\d+)\n", entry)
        hour = re.search(r"\n  time = (\d+)\n", entry)
        if not unit or not hour:
            continue
        for reason, n in _RECEIVER.findall(entry):
            if not int(n):
                continue
            if not victories and owner[1] == tag:
                yield int(hour[1]), int(unit[1]), int(reason), int(n)
            elif victories and owner[1] != tag and reason == "4":
                yield int(hour[1]), int(unit[1]), owner[1], int(n)


def _receipt_cache(frames, targets, *, victories=False):
    # Frame hashes and regions bind the cache to this recording, independently
    # of camps, selected players, and the location of the original archive.
    key = sha256()
    for i, digest in frames.items():
        if i in targets:
            key.update(packed([i, digest, sorted(targets[i])]))
    prefix = "movie-air-victories-v1" if victories else "movie-air-v3"
    return cache_dir() / f"{prefix}-{key.hexdigest()}.gz"


def _combat(db, root, targets, *, victories=False):
    """Read only affected regions in verified original saves, once per recording."""
    if not targets or not root or not (root / "campaign.sqlite").is_file():
        return []
    rows = []
    try:
        frames = dict(db.execute("SELECT frame,sha256 FROM frames ORDER BY frame"))
        path = _receipt_cache(frames, targets, victories=victories)
        # Reuse a full export for a chapter cut, even on a portable copy with
        # no original archive. On a cold cache still inspect only the cut.
        candidates = [path]
        if not path.is_file() and frames and not victories:
            full = _targets(db, min(frames), max(frames))
            if full != targets:
                candidates.append(_receipt_cache(frames, full))
        for candidate in candidates:
            if not candidate.is_file():
                continue
            try:
                with gzip.open(candidate) as src:
                    return [row for row in json.load(src) if row[0] in targets]
            except (ValueError, OSError, EOFError):
                pass
        inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
        if not inspector.is_file():
            return []
        source = root / "recording" / "saves.tar.zst"
        if not source.exists() and not (root / "saves.pack").is_file():
            meta = json.loads((root / "campaign.json").read_bytes())
            source = root / (meta.get("source") or "recording")
        with (
            TemporaryDirectory() as folder,
            closing(_selected_saves(root, source, targets)) as saves,
            ThreadPoolExecutor(3) as pool,
        ):
            tokens = Path(folder) / "tokens.tsv"
            tokens.write_text(_TOKENS)
            side = "enemy" if victories else "friend"

            def inspect(item):
                frame, raw = item
                save = Path(folder) / f"{frame}.hoi4"
                requests = {
                    f"strategic_air/{tag}/combat_history/{zone}/{side}": (tag, zone)
                    for tag, zone in targets[frame]
                }
                try:
                    save.write_bytes(raw)
                    parts = _inspect(
                        inspector, save, tokens, dict.fromkeys(requests, (2, 30000))
                    )
                finally:
                    save.unlink(missing_ok=True)
                return [
                    (frame, tag, zone, *receipt)
                    for k, (tag, zone) in requests.items()
                    for receipt in _receipts(parts[k], tag, victories=victories)
                ]

            seen = 0
            for records in pool.map(inspect, saves, buffersize=3):
                rows.extend(records)
                seen += 1
        if seen == len(targets):
            save_cache(path, gzip.compress(packed(rows), compresslevel=2))
    except (
        OSError,
        ValueError,
        EOFError,
        sqlite3.Error,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
    ):
        # A portable import can lack original saves. Never cache a partial pass.
        pass
    return rows


def _targets(db, first, last):
    targets = defaultdict(set)
    for i, tag, zone in db.execute(
        """SELECT frame,tag,region FROM air_losses
        WHERE frame>? AND frame<=? AND side='own' AND aircraft IN ('fighter','bomber')
        AND (air_combat>0 OR aa>0 OR armored_train>0)""",
        (first, last),
    ):
        targets[i].add((tag, zone))
    return targets


def _prices(db, root, first, last, losses):
    """Reproduce Day.air quotes before aggregation, including a vanished wing."""
    from .prices import Prices

    database = db.execute("PRAGMA database_list").fetchone()[2]
    cache = None
    if database and not db.in_transaction:
        signatures = []
        for src in (
            Path(database),
            root / "rules.gz",
            Path(__file__).with_name("prices.py"),
        ):
            if src.is_file():
                st = src.stat()
                signatures.append(
                    packed([str(src), st.st_ino, st.st_size, st.st_mtime_ns])
                )

        def cache_path(bounds):
            key = sha256(packed(bounds))
            for signature in signatures:
                key.update(signature)
            return cache_dir() / f"movie-air-quotes-v1-{key.hexdigest()}.gz"

        cache = cache_path((first, last))
        branch = db.execute(
            "SELECT min(frame),max(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
            (first,),
        ).fetchone()
        for candidate in (cache, cache_path(tuple(branch))):
            if not candidate.is_file():
                continue
            try:
                with gzip.open(candidate) as src:
                    return {tuple(key): cost for *key, cost in json.load(src)}
            except (ValueError, OSError, EOFError):
                pass
    rules = {}
    if (root / "rules.gz").is_file():
        with gzip.open(root / "rules.gz") as src:
            rules = json.load(src)
    prices = Prices(db, rules)
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    costs = {}
    for i in range(start, last + 1):
        prices.update(i)
        for tag, zone, role, *_ in losses.get(i, ()):
            group = air_class(role)
            costs[i, tag, zone, group] = prices.aircraft(tag, zone, group)
    if cache:
        save_cache(
            cache,
            gzip.compress(packed([(*k, n) for k, n in costs.items()]), compresslevel=2),
        )
    return costs


def _losses(db, first, last):
    losses = defaultdict(list)
    for i, *row in db.execute(
        """SELECT frame,tag,region,aircraft,total,air_combat,aa,accident,armored_train FROM air_losses
        WHERE frame>? AND frame<=? AND side='own' AND total>0""",
        (first, last),
    ):
        losses[i].append(row)
    return losses


_UNSPECIFIED = {
    "fighter": "fighter_unspecified",
    "bomber": "bomber",
    "misc_air": "misc_air",
}
_ROLES = {"fighter", "heavy_fighter", "nav_bomber", "tac_bomber", "strat_bomber"}


def _evidence(db, root, dates, tables):
    """Identify the owner and role of each recorded debit, not just a nearby wing."""
    first, last = min(dates), max(dates)
    found = defaultdict(Counter)
    if not {"air_missions", "units"} <= tables:
        return found
    if "air_receipts" in tables:
        events = db.execute(
            """SELECT frame,tag,region,hours,unit,reason,amount
            FROM air_receipts WHERE frame>? AND frame<=?""",
            (first, last),
        )
    else:
        events = _combat(db, root, _targets(db, first, last))
    # Combat histories overlap. Each observation closes (previous, current],
    # even when two saves have the same clock or a wing subsequently disappears.
    by_unit = defaultdict(list)
    for i, tag, zone, hour, unit, reason, n in events:
        if dates[i - 1] < hour <= dates[i] and reason in (4, 5, 10) and n > 0:
            by_unit[i, tag, unit].append((zone, reason, n))
    roles = {}
    for i, tag, unit, zone, role, accidents in db.execute(
        """
        SELECT a.frame,a.tag,a.unit,a.region,u.role,a.accident_delta
        FROM air_missions a CROSS JOIN units u USING(frame,tag,unit)
        WHERE a.frame BETWEEN ? AND ? AND u.kind='W' """,
        (first, last),
    ):
        role = (role or "").removeprefix("cv_")
        if (i, tag, unit) in by_unit or (i + 1, tag, unit) in by_unit:
            roles[i, tag, unit] = role
        # The wing counter also contains out-of-region accidents. Never add it
        # to totals. Use it only to identify a matching regional debit below.
        if accidents and zone and role in _ROLES:
            found[i, tag, zone, air_class(role), "accident"][role] += accidents
    for (i, tag, unit), records in by_unit.items():
        before = roles.get((i - 1, tag, unit))
        after = roles.get((i, tag, unit))
        if before and after and before != after:
            continue
        role = after or before
        if role in _ROLES:
            for zone, reason, n in records:
                found[i, tag, zone, air_class(role), reason][role] += n
    return found


def _split(key, aircraft, total, combat, aa, accident, train, evidence):
    if aircraft not in ("fighter", "bomber"):
        name = aircraft.removeprefix("cv_")
        if name == "transport":
            name = "transport_plane"
        if name not in _ROLES | {"cas", "transport_plane"}:
            name = "misc_air"
        return Counter({name: total})
    parts = Counter()
    for reason, bound in ((4, combat), (5, aa), (10, train), ("accident", accident)):
        row = evidence.get((*key, reason))
        if not row or row.total() > bound:
            continue
        if reason != "accident" or row.total() == bound:
            parts.update(row)
    if parts.total() > total:
        parts.clear()
    if total > parts.total():
        parts[_UNSPECIFIED[aircraft]] = total - parts.total()
    return parts


def _reused(db, i, tag):
    # Inactive slots can keep a civil war's history for months. Reassignment
    # to a different original country clears that old history. The new country
    # never owned it. An ordinary missing region still means incomplete data.
    return db.execute(
        """SELECT 1 FROM countries old JOIN countries new USING(tag)
        JOIN nations n ON n.frame=new.frame AND n.tag=new.tag
        WHERE old.frame=? AND new.frame=? AND old.tag=? AND old.original!=''
        AND new.original!='' AND old.original!=new.original AND NOT old.fighting
        AND NOT EXISTS(SELECT 1 FROM nations WHERE frame=old.frame AND tag=old.tag)
        AND NOT EXISTS(SELECT 1 FROM air_missions WHERE frame=old.frame AND tag=old.tag)""",
        (i - 1, i, tag),
    ).fetchone()


def _clear_resets(db, sides, plan, years, tables, unpriced):
    if not {"air_gaps", "countries", "nations", "air_missions"} <= tables:
        return
    cleared, keep = set(), set()
    for i, tag, reason in db.execute(
        """SELECT DISTINCT frame,tag,reason FROM air_gaps
            WHERE frame BETWEEN ? AND ?""",
        (min(years), max(years)),
    ):
        for side in sides:
            if tag and side_at(plan, tag, i) != side:
                continue
            reset = tag and reason == "history_removed" and _reused(db, i, tag)
            (cleared if reset else keep).add((side, years[i]))
    for side, year in cleared - keep:
        row = sides[side]
        for field in ("airGaps", "aircraftICGaps"):
            if field == "aircraftICGaps" and (side, year) in unpriced:
                continue
            row[field] = [y for y in row.get(field, ()) if y != year]


def _annual(matrix, group, year):
    row = (matrix or {}).get(group, {})
    return row.get(year, row.get(str(year)))


def regional_losses(db, root, first, last):
    """One source of owner-side aircraft losses and prices for both reports."""
    tables = {
        name
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if "air_losses" not in tables:
        return
    # A portable report may retain only broad aggregates. Keep them intact
    # when their regional and per-cause source columns are unavailable.
    fields = {r[1] for r in db.execute("PRAGMA table_info(air_losses)")}
    if not {"region", "air_combat", "aa", "accident", "armored_train"} <= fields:
        return
    losses = _losses(db, first, last)
    prices = {}
    if (
        root
        and losses
        and {"models", "designs", "production", "stock", "units", "air_missions"}
        <= tables
    ):
        prices = _prices(db, root, first, last, losses)
    return losses, prices, tables


def add_units(db, data, first, last, root, plan):
    """Partition the recorded counts and estimated replacement IC of each camp.

    A residual is an explicit part of the ledger. Combine it with the detailed
    types of that class on both sides of a production/loss comparison.
    """
    sides = data["sides"]
    if first >= last or not any(s.get("aircraft") is not None for s in sides.values()):
        return
    source = regional_losses(db, root, first, last)
    if source is None:
        return
    losses, prices, tables = source
    dates = dict(
        db.execute(
            "SELECT frame,hours FROM frames WHERE frame BETWEEN ? AND ?", (first, last)
        )
    )
    years = {
        i: max(dates[first], h - 1) // YEAR - 5000
        for i, h in dates.items()
        if i > first
    }
    if not years:
        return
    evidence = _evidence(db, root, dates, tables) if losses else {}
    counts, costs = defaultdict(Counter), defaultdict(Counter)
    unpriced = set()
    for i, rows in losses.items():
        for tag, zone, aircraft, n, combat, aa, accident, train in rows:
            side = side_at(plan, tag, i)
            if not side or side not in sides:
                continue
            group, year = air_class(aircraft), years[i]
            key = i, tag, zone, group
            parts = _split(key, aircraft, n, combat, aa, accident, train, evidence)
            counts[side, year, group].update(parts)
            if price := prices.get(key):
                for name, amount in parts.items():
                    costs[side, year, group][name] += amount * price
            else:
                unpriced.add((side, year))
    _clear_resets(db, sides, plan, years, tables, unpriced)
    for side, row in sides.items():
        if row.get("aircraft") is None:
            continue
        result = defaultdict(dict)
        for (camp, year, group), parts in counts.items():
            if camp != side:
                continue
            if parts.total() != _annual(row["aircraft"], group, year):
                break
            expected = _annual(row.get("aircraftIC"), group, year)
            values = costs[camp, year, group]
            if not expected:
                values = {}
            elif len(parts) == 1:
                values = {next(iter(parts)): expected}
            elif values and abs(values.total() - expected) <= (last - first) * 0.00001:
                # The archived ledger rounds each country/day to 5 decimals.
                # Reconcile only that rounding, never reprice an entire camp.
                largest = max(values, key=values.get)
                values[largest] += expected - values.total()
            else:
                # The historical prices cannot be reproduced. Keep this class
                # together so both published totals remain recoverable.
                unknown = _UNSPECIFIED[group]
                parts = {unknown: parts.total()}
                values = {unknown: expected}
            gap = year in row.get("airGaps", ())
            for name, units in parts.items():
                value = values.get(name)
                result[name][year] = {
                    "value": value,
                    "units": units,
                    "lower": gap or not value or year in row.get("aircraftICGaps", ()),
                    "unitsLower": gap,
                }
        else:
            row["airLossTypes"] = dict(result)
