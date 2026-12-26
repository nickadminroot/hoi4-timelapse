"""Data for the static report. Never include lobby seats or source file names."""

import gzip
import json
import sys
from hashlib import sha256
from pathlib import Path

from . import movie_stats
from .camps import camps
from .core import packed, snapshot
from .design_players import cache_dir, save_cache
from .front_activity import DAMAGE_CACHE
from .library import PARSER
from .loss_cost import CACHE


def cache_path(path, root, first, last, film):
    # Only cache facts from the immutable replay. Resolve optional designer
    # graphics and stats separately, including a newly available player cache.
    key = sha256(packed([first, last, film]))
    for p in sorted(Path(__file__).parent.glob("*.py")):
        key.update(p.read_bytes())
    # The raw ledgers can become available *after* the first export, e.g.
    # when the original recording is restored or the inspector is rebuilt.
    source = root / "recording"
    if (root / "campaign.json").is_file():
        meta = json.loads((root / "campaign.json").read_bytes())
        source = root / (meta.get("source") or "recording")
    for p in [
        path,
        source,
        source / "saves.tar.zst",
        PARSER,
        PARSER.with_name("hoi4-inspect" + PARSER.suffix),
        PARSER.with_name("hoi4-roster" + PARSER.suffix),
        *(
            root / f
            for f in (
                "campaign.json",
                "saves.pack",
                "recording/saves.tar.zst",
                "frames",
                CACHE,
                DAMAGE_CACHE,
                "meta.gz",
                "rules.gz",
                "labels.gz",
                "labels-en.gz",
            )
        ),
    ]:
        if p.exists():
            st = p.stat()
            key.update(packed([str(p), st.st_size, st.st_mtime_ns, st.st_ino]))
    return cache_dir() / f"images-v1-{key.hexdigest()}.gz"


def export(path, root, first, last, film, selected):
    key = cache_path(path, root, first, last, film)
    # Reuse a completed report. On a cold cache avoid scanning unrelated
    # chapters and never store a subset under the key of the entire report.
    if set(selected) != set(range(len(film["finale"]))):
        film = {**film, "finale": [film["finale"][i] for i in selected]}
        if not key.is_file():
            key = cache_path(path, root, first, last, film)

    with snapshot(path) as db:
        if key.is_file():
            with gzip.open(key) as src:
                data = json.load(src)
        else:
            quick = bool(film.get("quick"))
            compare = {p.get("compare") for p in film["finale"]}
            if quick:
                from . import image_players

                periods = image_players.players(db, root, first, last, film)
                film = dict(
                    film, playerCountries=sorted(periods), playerPeriods=periods
                )
            data = movie_stats.report(
                db,
                path,
                camps(path, film["camps"]),
                first,
                last,
                root,
                film,
                defer_designs=True,
                quick=quick,
            )
            if "frontHistory" in compare:
                from .image_damage import front_damage

                data["frontDamage"] = front_damage(db, root)
                if quick:
                    data["playerFronts"] = image_players.fronts(
                        db, root, first, last, periods
                    )
            save_cache(key, gzip.compress(packed(data), compresslevel=2))
        if not any(p.get("compare") == "designs" for p in film["finale"]):
            data.pop("designs", None)
        if "designs" in data:
            movie_stats.annotate(db, data["designs"], root, film, first, last)
        return data


if __name__ == "__main__":
    path, anchor, start, stop, root, script, selected = sys.argv[1:]
    film = json.loads(Path(script).read_bytes())
    film["camps"] = anchor
    # Map cues and camera edits do not change the numbers in a report.
    for k in ("scene", "pocketEvents", "colors", "fps", "resolution"):
        film.pop(k, None)
    data = export(
        Path(path), Path(root), int(start), int(stop), film, json.loads(selected)
    )
    sys.stdout.buffer.write(packed(data))
