"""Read resource allocations omitted from older production imports."""

import gzip
import json
import math
import re
import sqlite3
import tarfile
import zipfile
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from compression import zstd

from .core import packed
from .design_equipment import _inspect, _selected_saves
from .design_players import cache_dir, save_cache
from .rules import _SCRIPT, _fields, _File, _tokens
from .saves import Saves

# Ordinary military_lines and naval_lines already have rows in line_resources.
_QUEUES = {"railway_gun_lines": "M", "ship_refit_lines": "N"}


def _allocations(text, queue):
    warnings = []
    blocks = _tokens(text, _SCRIPT, _File(0, "save"), warnings)
    if warnings or re.search(r"^ *\.\.\.$", text, re.MULTILINE):
        raise ValueError("Truncated production queue")
    # The save has independent ID spaces per queue, and an ID may be absent.
    # Match the importer's one-based order, including inactive lines.
    for ordinal, (key, block) in enumerate(_fields(blocks), 1):
        if key.text != queue or block.body is None:
            continue
        active = 0
        entries = []
        for name, value in _fields(block.body):
            if name.text == "active_factories":
                active = int(value.text)
            elif name.text == "resources":
                entries.extend(value.body or [])
        if active < 0:
            raise ValueError("Invalid number of active factories")
        for entry in entries:
            item = {k.text: v.text for k, v in _fields(entry.body or [])}
            if not item.get("resource"):
                continue  # Unused slots are empty objects.
            amount, need = float(item.get("amount", 0)), float(item.get("need", 0))
            if not all(math.isfinite(v) and v >= 0 for v in (amount, need)):
                raise ValueError("Invalid resource allocation")
            yield _QUEUES[queue], ordinal, active, item["resource"], amount, need


def _scan(root, source, game, wanted):
    from .library import PARSER, _dictionary

    inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    if not inspector.is_file():
        raise FileNotFoundError(inspector)
    tags = defaultdict(list)
    for frame, tag in sorted(wanted):
        tags[frame].append(tag)
    with (
        TemporaryDirectory() as temp,
        _dictionary(game) as tokens,
        closing(_selected_saves(root, source, set(tags))) as saves,
        ThreadPoolExecutor(2) as readers,
    ):

        def inspect(item):
            frame, raw = item
            path = Path(temp) / f"{frame}.hoi4"
            requests = {
                f"countries/{tag}/production/{queue}": (3, 50000)
                for tag in tags[frame]
                for queue in _QUEUES
            }
            try:
                path.write_bytes(raw)
                parts = _inspect(inspector, path, tokens, requests)
            finally:
                path.unlink(missing_ok=True)
            return {
                (frame, tag): [
                    row
                    for queue in _QUEUES
                    for row in _allocations(
                        parts.get(f"countries/{tag}/production/{queue}", ""), queue
                    )
                ]
                for tag in tags[frame]
            }

        result = {}
        for rows in readers.map(inspect, saves, buffersize=2):
            result.update(rows)
    if result.keys() != wanted:
        raise ValueError("Incomplete recording")
    return result


def _cached(path, sizes):
    try:
        with gzip.open(path) as stream:
            return {
                (frame, tag): rows
                for frame, tag, size, rows in json.load(stream)
                if sizes.get(frame) == size
                and isinstance(rows, list)
                and all(isinstance(row, list) and len(row) == 6 for row in rows)
            }
    except (OSError, EOFError, TypeError, ValueError, zlib.error):
        return {}


def recover(db, root: Path, wanted: set[tuple[int, str]]) -> list[tuple]:
    """Return (frame, tag, kind, line, active, resource, amount, need) rows."""
    if not root or not wanted:
        return []
    found = {}
    try:
        if db.execute(
            "SELECT 1 FROM sqlite_master WHERE name='extra_line_resources'"
        ).fetchone():
            return []
        database = db.execute("PRAGMA database_list").fetchone()[2]
        if (
            not database
            or Path(database).resolve() != (root / "campaign.sqlite").resolve()
        ):
            return []
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
        recording = Saves(source, Path(database), root).identity()
        sizes = dict(db.execute("SELECT frame,bytes FROM frames"))
        path = cache_dir() / f"extra-resources-v1-{recording}.gz"
        found = _cached(path, sizes)
        # Subranges and different sets of participants share verified frames.
        # _selected_saves checks both byte length and SHA-256 against this import.
        if missing := wanted - found.keys():
            found.update(_scan(root, source, Path(meta.get("game") or "."), missing))
            data = [[i, tag, sizes[i], rows] for (i, tag), rows in found.items()]
            save_cache(path, gzip.compress(packed(data)))
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        IndexError,
        EOFError,
        sqlite3.Error,
        tarfile.TarError,
        zipfile.BadZipFile,
        zlib.error,
        zstd.ZstdError,
    ):
        # An unavailable or mismatched original leaves a gap in national demand.
        pass
    return [(*key, *row) for key in sorted(wanted) for row in found.get(key, ())]
