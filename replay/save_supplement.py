"""Recover supplemental fields from a verified recording without rewriting its index."""

import gzip
import json
import os
import sqlite3
import subprocess
import tarfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import NamedTemporaryFile

from compression import zstd

from .core import packed
from .saves import Saves


def supplement(db, root, name, command, parse):
    from .library import PARSER

    def scan(data):
        result = subprocess.run(
            [PARSER, command, str(len(data))],
            input=data,
            capture_output=True,
            check=True,
        )
        return [parse(*row.split("\t")) for row in result.stdout.decode().splitlines()]

    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database or root is None:
        return None
    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
        saves = Saves(source, Path(database), root)
        cache = (
            Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
            / "hoi4-replay"
        )
        path = cache / f"{name}-{saves.identity()}.gz"
        if path.is_file():
            with gzip.open(path) as f:
                return json.load(f)
        with closing(saves.published_frames()) as frames, ThreadPoolExecutor(3) as pool:
            result = [
                (i, *key)
                for i, keys in enumerate(pool.map(scan, frames, buffersize=3), 1)
                for key in keys
            ]
    except (
        OSError,
        ValueError,
        sqlite3.Error,
        EOFError,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
        subprocess.CalledProcessError,
    ):
        # Portable imports may lack an original tape. Unknown differs from zero.
        return None
    try:
        cache.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=cache, delete_on_close=False) as f:
            f.write(gzip.compress(packed(result)))
            f.close()
            Path(f.name).replace(path)
    except OSError:
        pass
    return result
