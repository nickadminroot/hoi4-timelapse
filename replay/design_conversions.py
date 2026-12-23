"""Read is_converting on replays imported before military line conversions."""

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


def _scan(data):
    from .library import PARSER

    rows = (
        subprocess.run(
            [PARSER, "--equipment-conversions", str(len(data))],
            input=data,
            capture_output=True,
            check=True,
        )
        .stdout.decode()
        .splitlines()
    )
    result = []
    for row in rows:
        tag, line, model = row.split("\t")
        result.append((tag, int(line), int(model)))
    return result


def conversions(db, root):
    """Additional (frame, owner, line, model) keys. Never edit a published replay."""
    if db.execute(
        "SELECT 1 FROM metadata WHERE key='equipment_conversions' AND value='1'"
    ).fetchone():
        return set()
    database = db.execute("PRAGMA database_list").fetchone()[2]
    if not database:
        return None
    try:
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
        saves = Saves(source, Path(database), root)
        cache = (
            Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
            / "hoi4-replay"
        )
        path = cache / f"conversions-v1-{saves.identity()}.gz"
        if path.is_file():
            with gzip.open(path) as f:
                return {tuple(key) for key in json.load(f)}
        with closing(saves.published_frames()) as frames, ThreadPoolExecutor(3) as pool:
            result = {
                (i, *key)
                for i, keys in enumerate(pool.map(_scan, frames, buffersize=3), 1)
                for key in keys
            }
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
        # No original tape on a portable import. Do not claim to know which
        # completions were new and which were rebuilds.
        return None
    try:
        cache.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=cache, delete_on_close=False) as f:
            f.write(gzip.compress(packed(sorted(result))))
            f.close()
            Path(f.name).replace(path)
    except OSError:
        pass
    return result
