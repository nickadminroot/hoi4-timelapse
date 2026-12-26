"""Recover country naming context omitted by older or filtered national snapshots."""

import sqlite3
import tarfile
import zipfile
from collections import defaultdict
from contextlib import closing, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory

from compression import zstd

from .design_equipment import _inspect, _selected_saves
from .rules import _SCRIPT, _fields, _File, _tokens

# The relation lives under the master. Read all masters in one inspector query.
_PUPPETS = "countries/*/diplomacy/active_relations/*/puppet"


def _relations(text):
    for key, block in _fields(_tokens(text, _SCRIPT, _File(0, "save"), [])):
        if key.text != "puppet":
            continue
        fields = {
            k.text: v.text for k, v in _fields(block.body or []) if v.body is None
        }
        master, subject = fields.get("first"), fields.get("second")
        if master and subject and master != subject:
            yield subject, master


def recover(
    db, folder: Path, source: Path, tokens: Path, countries: dict, missing=()
) -> dict[tuple[int, str], str]:
    """Only use explicit puppet relations from each subject's last active frame."""
    from .library import PARSER

    wanted = {(c.frame, tag) for tag, c in countries.items() if c.autonomy}
    tables = {
        r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if "industry_accounts" in tables:
        wanted.clear()
    wanted.update((countries[tag].frame, tag) for tag in missing)
    if not wanted or "nations" not in tables:
        return {}
    inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    if not inspector.is_file() or not tokens.is_file():
        return {}
    frames = {frame for frame, _ in wanted}
    masters = defaultdict(set)
    politics = {}
    try:
        with (
            TemporaryDirectory() as temp,
            closing(_selected_saves(folder, source, frames)) as saves,
        ):
            path = Path(temp) / "snapshot.hoi4"
            for frame, raw in saves:
                path.write_bytes(raw)
                requests = {_PUPPETS: (1, 50000)}
                for tag in missing:
                    if countries[tag].frame == frame:
                        requests[f"countries/{tag}/politics/ruling_party"] = (1, 20)
                        requests[
                            f"countries/{tag}/diplomacy/autonomy_state/current_state"
                        ] = (1, 20)
                parts = _inspect(inspector, path, tokens, requests)
                for key, text in parts.items():
                    if key == _PUPPETS:
                        continue
                    for field, value in _fields(
                        _tokens(text, _SCRIPT, _File(0, "save"), [])
                    ):
                        if field.text == key.split("/")[-1] and value.text:
                            politics.setdefault(key.split("/")[1], {})[field.text] = (
                                value.text
                            )
                for subject, master in _relations(parts.get(_PUPPETS, "")):
                    if (frame, subject) in wanted:
                        masters[frame, subject].add(master)
    except (
        OSError,
        ValueError,
        EOFError,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
        sqlite3.Error,
    ):
        return {}
    for tag, row in politics.items():
        countries[tag] = countries[tag]._replace(
            party=row.get("ruling_party"), autonomy=row.get("current_state")
        )
    return {key: next(iter(tags)) for key, tags in masters.items() if len(tags) == 1}


def identities(db, folder, source, tokens, packing=None, *, game=None):
    from .library import _dictionary
    from .localize import latest_countries

    countries = latest_countries(db)
    # Some mods keep allies with no territory, units or government in exile.
    # They appear on the roster but deliberately have no economic snapshot.
    missing = {
        tag
        for (tag,) in db.execute(
            "SELECT DISTINCT tag FROM countries WHERE faction IS NOT NULL"
        )
        if not countries[tag].party
    }
    if not missing and (
        not any(c.autonomy for c in countries.values())
        or db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='industry_accounts'"
        ).fetchone()
    ):
        return countries
    if missing and packing is not None:
        packing.result()
    with nullcontext(tokens) if tokens else _dictionary(game) as dictionary:
        links = recover(db, folder, source, dictionary, countries, missing)
    for (_, tag), master in links.items():
        countries[tag] = countries[tag]._replace(overlord=master)
    return countries
