"""Recover combat log ownership omitted by the original SQLite export.

A saved journal can outlive its last update by a year. Its references, unlike
its rolling equipment totals, identify the reports it actually received.
Only the current save can resolve combat_data_index.id. Never join IDs across
saves or use a report's player_is_attacker flag to identify a country.
"""

import gzip
import json
import re
import struct
import tarfile
import zipfile
from collections import Counter
from hashlib import sha256
from pathlib import Path

from compression import zstd

from .core import packed
from .design_players import cache_dir, save_cache
from .saves import Saves


def _field(code, kind=3):
    return struct.pack("<HHH", code, 1, kind)


# Fixed-width prefixes in HOI4bin 1.20, same tokens as parser/losses.cpp.
# Restrict the scan to the journal section following supply_system_2. Check
# *each* reference count against the shared report before using any absence.
_SUPPLY = _field(19687)
_LOG = _field(14037)
_ENTRY = _field(14169)
_INDEX = _field(14168)
_COUNTRY = re.compile(
    re.escape(_LOG + _field(10754, 15) + b"\x03\0") + rb"([A-Z0-9]{3})"
)
_ID = _field(11, 12)
_REF = re.compile(
    re.escape(_INDEX + _ID)
    + b"(.{4})"
    + re.escape(_field(10485, 14))
    + b"[\x00\x01]\x04\x00",
    re.DOTALL,
)
_REPORT = re.compile(
    re.escape(_ENTRY + _ID)
    + b"(.{4})"
    + re.escape(_field(14170, 12))
    + b"(.{4})"
    + re.escape(_field(14167)),
    re.DOTALL,
)


def _journals(data, fresh, count):
    """Return present and freshly referenced countries, or None for another layout."""
    start = data.rfind(_SUPPLY)
    stop = data.find(_ENTRY, start)
    if not data.startswith(b"HOI4bin") or start < 0 or stop < 0:
        return None
    logs = list(_COUNTRY.finditer(data, start, stop))
    if len(logs) != data.count(_LOG, start, stop):
        return None
    reports = {
        int.from_bytes(b, "little"): int.from_bytes(n, "little")
        for b, n in _REPORT.findall(data, stop)
    }
    if len(reports) != count or not fresh <= reports.keys():
        return None
    present, active = set(), set()
    refs = Counter()
    for j, log in enumerate(logs):
        tag = log[1].decode("ascii")
        present.add(tag)
        end = logs[j + 1].start() if j + 1 < len(logs) else stop
        for raw in _REF.findall(data, log.end(), end):
            battle = int.from_bytes(raw, "little")
            refs[battle] += 1
            if battle in fresh:
                active.add(tag)
    if refs != Counter(reports) or refs.total() != data.count(_INDEX, start, stop):
        return None
    return sorted(present), sorted(active)


def cache_path(db):
    if not any(row[1] == "sha256" for row in db.execute("PRAGMA table_info(frames)")):
        return None
    frames = list(db.execute("SELECT frame,sha256 FROM frames ORDER BY frame"))
    if not frames or any(not digest for _, digest in frames):
        return None
    return cache_dir() / f"ground-journals-v1-{sha256(packed(frames)).hexdigest()}.gz"


def journals(db, root):
    """Optional sidecar. Portable imports without original saves still work."""
    path = cache_path(db)
    if not path:
        return {}
    if path.is_file():
        try:
            with gzip.open(path) as src:
                return dict(json.load(src))
        except (ValueError, OSError, EOFError):
            pass
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database or not (root / "campaign.json").is_file():
        return {}
    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        saves = Saves(root / (meta.get("source") or "recording"), Path(database), root)
        rows = db.execute("SELECT frame,run,hours FROM frames ORDER BY frame")
        result = {}
        previous, last = None, None
        for (i, run, hour), data in zip(rows, saves.published_frames(), strict=True):
            if previous == run:
                fresh = {
                    b
                    for (b,) in db.execute(
                        "SELECT battle FROM battles WHERE frame=? AND hours BETWEEN ? AND ?",
                        (i, last, hour),
                    )
                }
                if fresh:
                    count = db.execute(
                        "SELECT count(*) FROM battles WHERE frame=?", (i,)
                    ).fetchone()[0]
                    info = _journals(data, fresh, count)
                    if info is not None:
                        result[i] = info
            previous, last = run, hour
    except (
        ValueError,
        OSError,
        EOFError,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
    ):
        return {}
    save_cache(path, gzip.compress(packed(list(result.items())), compresslevel=2))
    return result
