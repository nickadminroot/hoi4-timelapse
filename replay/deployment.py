"""Recover issued training equipment from pre-v7 campaign archives."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

from .saves import Saves


def issued(parser, data):
    rows = (
        subprocess.run(
            [parser, "--deployment-stock", str(len(data))],
            input=data,
            capture_output=True,
            check=True,
        )
        .stdout.decode()
        .splitlines()
    )
    return [
        (tag, int(model), int(n))
        for tag, model, n in (line.split("\t") for line in rows)
    ]


def backfill(folder: Path, database: Path):
    from .library import PARSER

    if not PARSER.is_file():
        return None
    try:
        meta = json.loads((folder / "campaign.json").read_bytes())
        saves = Saves(Path(meta["source"]), database, folder)
        with closing(saves.published_frames()) as frames, ThreadPoolExecutor(3) as pool:
            return dict(
                enumerate(
                    pool.map(lambda data: issued(PARSER, data), frames, buffersize=3), 1
                )
            )
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError):
        # A portable SQLite-only import can be missing its archive. Never
        # present a partially backfilled time series as the complete one.
        return None
