"""Observed ground damage per save, before camps or PvP periods are selected."""

import gzip
import json
from hashlib import sha256
from pathlib import Path

from .clashes import _branches
from .core import packed
from .design_players import cache_dir, save_cache
from .front_activity import DAMAGE_CACHE, FrontDamage, Lines


def _lines(path, previous):
    raw = gzip.decompress(path.read_bytes())
    # Keep nations and fronts. Skip the map and unit stacks between them in
    # the packed timeline layout. Fall back to full decoding on older layouts.
    start = raw.find(b',"coalitions":{')
    stop = raw.rfind(b',"fronts":[')
    if 0 <= start < stop and b'"nations":{' in raw[:start]:
        raw = raw[:start] + raw[stop:]
    frame = json.loads(raw)
    sides = {tag: row[0] for tag, row in frame["nations"].items()}
    return Lines(frame["fronts"], sides, previous)


def _rebuild(db, root):
    damage = FrontDamage(db)
    for frames, _ in _branches(db):
        damage.reset()
        lines = None
        for i in frames:
            lines = _lines(root / "frames" / f"{i}.gz", lines)
            damage.add(i, lines)
    return damage.intervals


def _private_cache(db, root):
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database or db.in_transaction:
        return None
    key = sha256()
    for path in (Path(database), root / "frames"):
        st = path.stat()
        key.update(packed([str(path), st.st_ino, st.st_size, st.st_mtime_ns]))
    for name in ("image_damage.py", "front_activity.py", "clashes.py"):
        key.update(Path(__file__).with_name(name).read_bytes())
    return cache_dir() / f"front-damage-{key.hexdigest()}.gz"


def front_damage(db, root):
    imported = root / DAMAGE_CACHE
    if imported.is_file():
        with gzip.open(imported) as src:
            return json.load(src)
    if (
        db.execute("PRAGMA user_version").fetchone()[0] < 6
        or not db.execute("PRAGMA table_info(land_combat)").fetchone()
    ):
        return {}  # No running battle counters. A measured zero is different.
    cache = _private_cache(db, root)
    if cache and cache.is_file():
        try:
            with gzip.open(cache) as src:
                return json.load(src)
        except (OSError, EOFError, ValueError):
            pass
    data = _rebuild(db, root)
    if cache:
        save_cache(cache, gzip.compress(packed(data), compresslevel=2))
    return data
