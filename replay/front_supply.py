"""Demand-weighted supply status on each replay ground posting.

The 1.20 division tooltip takes max(incoming fraction, hours / SUPPLY_GRACE),
capped at one. Only the second term is persisted. A non-full value therefore
bounds status from below. max_supply caps storage, supply_gain accelerates its
recovery, neither is a measure of demand met.
"""

import gzip
import json
import os
import sqlite3
import subprocess
import sys
import tarfile
import zipfile
from collections import defaultdict
from contextlib import closing
from functools import cache
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile

from compression import zstd

from .core import packed, snapshot
from .postings import districts, range_km
from .saves import Saves

SCALE = 100_000


def _read(path):
    with gzip.open(path) as stream:
        return json.load(stream)


def _decode(parser, data):
    return subprocess.run(
        [parser, "--division-supply", str(len(data))],
        input=data,
        capture_output=True,
        check=True,
    ).stdout


def _units(data):
    other, status = {}, {}
    for row in data.decode().split("\n"):
        if not row:
            continue
        kind, *fields = row.split("\t")
        if kind == "T":
            other[int(fields[0])] = tuple(fields[1:])
        elif kind == "D":
            typ, number, have, capacity = map(int, fields)
            key = typ, number
            status[key] = (
                have if key not in status and capacity > 0 and have >= 0 else None
            )
        else:
            raise ValueError("Unexpected division supply record")
    return other, status


def _demand(rules, names):
    units = rules["sub_units"]
    if not names or any(name not in units for name in names):
        return None
    total = sum(units[name].get("supply_consumption", 0) for name in names)
    factor = 1 + sum(units[name].get("supply_consumption_factor", 0) for name in names)
    minimum = (
        rules["defines"]
        .get("NDefines.NMilitary.MIN_SUPPLY_CONSUMPTION", {})
        .get("value", 0)
    )
    return round(max(minimum, total * max(0, factor)) * SCALE)


def division_supply(db, rules):
    """Prepare a reader shared by geographic theatres and ordinary postings."""
    grace = rules["defines"]["NDefines.NMilitary.SUPPLY_GRACE"]["value"]
    if not isinstance(grace, (int, float)) or grace <= 0:
        return None
    identities = {
        u: (typ, num)
        for u, typ, num in db.execute("SELECT unit,id_type,raw_id FROM division_ids")
    }
    templates = defaultdict(list)
    for revision, name in db.execute(
        "SELECT revision,type FROM battalions WHERE kind IN ('line','support')"
    ):
        templates[revision].append(name)

    @cache
    def weight(revision, extra):
        if extra is None or revision not in templates:
            return None
        return _demand(rules, (*templates[revision], *extra))

    def reader(frame, raw):
        additions, status = _units(raw)
        weights = {
            t: weight(rev, additions.get(t))
            for t, rev in db.execute(
                "SELECT template,revision FROM division_templates WHERE frame=?",
                (frame,),
            )
        }

        def supply(uid, template):
            need = weights.get(template)
            have = status.get(identities.get(uid))
            if need is not None and have is not None:
                return need, need * min(SCALE, int(have // grace))

        return supply

    return reader


def _rows(db, rules, frames, postings, scale, regions, tracks):
    """Flat pairs of fixed-point [demand, met] per posting, in frame order.

    Constant runs keep one pair. Negative demand denotes incomplete coverage.
    The posting already owns the date, side, tag, district, track and radius.
    """
    reader = division_supply(db, rules)
    if not reader:
        return []
    result = []
    starts = defaultdict(list)
    for j, posting in enumerate(postings):
        starts[posting[0]].append(j)
        result.append([])
    active = {}
    for i, raw in enumerate(frames):
        for j in starts.pop(i, ()):
            active[tuple(postings[j][2:7])] = j
        supply = reader(i + 1, raw)
        local = tracks(i + 1)
        sums = defaultdict(lambda: [0, 0, 0])
        for uid, tag, side, province, front, px, template in db.execute(
            "SELECT unit,tag,side,province,front,distance_px,template FROM units WHERE frame=? AND kind='D'",
            (i + 1,),
        ):
            key = (
                tag,
                side,
                regions.get(province, 0),
                local.get(front, 0),
                range_km(px, scale),
            )
            pair = supply(uid, template)
            if pair is None:
                continue
            row = sums[key]
            row[0] += pair[0]
            row[1] += pair[1]
            row[2] += 1
        for key, j in list(active.items()):
            need, met, count = sums.get(key, (0, 0, 0))
            item = postings[j]
            pair = [need, met] if count == item[7] else [-1, 0]
            run = result[j]
            if not run or len(run) > 2:
                run.extend(pair)
            elif run != pair:
                run *= i - item[0]
                run.extend(pair)
            if i + 1 == item[1]:
                del active[key]
    if active or starts:
        raise ValueError("Incomplete supply timeline")
    return result


def _cache_path(folder, database, saves):
    root = Path(
        os.environ.get("CHRONOS_SUPPLY_CACHE")
        or Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
        / "hoi4-replay"
    )
    key = sha256(saves.identity().encode())
    for p in (
        database,
        folder / "series.gz",
        folder / "rules.gz",
        folder / "labels.gz",
    ):
        s = p.stat()
        key.update(repr((s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns)).encode())
    return root / f"supply-v1-{key.hexdigest()}.gz"


def front_supply(folder, database):
    from .library import PARSER

    try:
        meta = json.loads((folder / "campaign.json").read_bytes())
        saves = Saves(
            Path(meta.get("source") or folder / "recording"), database, folder
        )
        path = _cache_path(folder, database, saves)
        if path.is_file():
            return path.read_bytes()
        if not PARSER.is_file():
            return gzip.compress(b"{}")

        def tracks(frame):
            return {
                f["id"]: f["track"]
                for f in _read(folder / "frames" / f"{frame}.gz")["fronts"]
            }

        with snapshot(database) as db, closing(saves.published_frames()) as saves_iter:
            rows = _rows(
                db,
                _read(folder / "rules.gz"),
                (_decode(PARSER, data) for data in saves_iter),
                _read(folder / "series.gz")["postings"],
                _read(folder / "meta.gz")["scale"],
                districts(db, _read(folder / "labels.gz")),
                tracks,
            )
        data = gzip.compress(packed({"runs": rows}), compresslevel=3)
    except (
        KeyError,
        ValueError,
        OSError,
        sqlite3.Error,
        subprocess.CalledProcessError,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
        EOFError,
    ) as error:
        # Old imports may lack typed division IDs, the rules or the archive.
        print(f"Front supply unavailable: {error}", file=sys.stderr)
        return gzip.compress(b"{}")
    try:
        path.parent.mkdir(exist_ok=True, parents=True)
        with NamedTemporaryFile(dir=path.parent, delete_on_close=False) as tmp:
            tmp.write(data)
            tmp.close()
            Path(tmp.name).replace(path)
    except OSError:
        pass
    return data


if __name__ == "__main__":
    sys.stdout.buffer.write(front_supply(Path(sys.argv[1]), Path(sys.argv[2])))
