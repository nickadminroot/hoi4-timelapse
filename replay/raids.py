"""Read resolved raid events without scanning the original saves during playback."""

import gzip
import json
from pathlib import Path

from .core import rows, snapshot


def read_raids(directory: Path) -> list[dict]:
    """Return one event per concluded attempt within each recorded run.

    ``frame`` is the first 1-based save with the outcome. ``hours`` is the
    actual end_date on the HOI4 clock. ``a`` is the ordering country, which
    can differ from ``sourceTag``. An unknown victim is the empty string.
    A state-only target has province 0. ``result`` preserves the distinction
    between failure, limited_success, success and critical_success.
    """
    database = directory / "campaign.sqlite"
    if database.is_file():
        with snapshot(database) as db:
            if db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='raids'"
            ).fetchone():
                return rows(
                    db,
                    """SELECT frame, id, hours, attacker AS a, victim AS b,
                              province, state, type AS raidType, result,
                              source_province AS sourceProvince,
                              source_tag AS sourceTag, source_type AS sourceType
                       FROM raids ORDER BY frame, hours, attacker, id""",
                )

    # Legacy indexes can be supplemented offline from their verified saves.
    # Avoid a full archive scan or an index rewrite when opening an old replay.
    supplement = directory / "raids-v1.gz"
    if not supplement.is_file():
        return []
    with gzip.open(supplement) as stream:
        events = json.load(stream)
    return sorted(events, key=lambda e: (e["frame"], e["hours"], e["a"], e["id"]))
