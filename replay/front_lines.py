"""Compact front geometry for planning readable labels across the whole timeline."""

import gzip
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from .core import packed

CACHE = "front-lines-v1.gz"


def add_lines(lines, frame, fronts):
    # Only record changes. Track points already give the observation dates,
    # gaps and branches. Side names and counts are not part of the geometry.
    for front in fronts:
        changes = lines.setdefault(front["track"], [])
        edges = front["edges"]
        if not changes or edges != changes[-1][1]:
            changes.append((frame, edges))


def front_lines(folder: Path) -> bytes:
    cache = folder / CACHE
    if cache.is_file():
        return cache.read_bytes()
    # Upgrade an older replay once, using only its frozen map snapshots.
    count = json.loads((folder / "campaign.json").read_bytes())["count"]
    lines = {}
    for frame in range(1, count + 1):
        with gzip.open(folder / "frames" / f"{frame}.gz") as stream:
            add_lines(lines, frame, json.load(stream)["fronts"])
    data = gzip.compress(packed(lines), compresslevel=4)
    try:
        with TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / CACHE
            path.write_bytes(data)
            path.replace(cache)
    except OSError:
        pass  # Read-only library.
    return data


if __name__ == "__main__":
    sys.stdout.buffer.write(front_lines(Path(sys.argv[1])))
