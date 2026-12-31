"""Data for the static report. Never include lobby seats or source file names."""

import gzip
import json
import sys
from hashlib import sha256
from pathlib import Path

from . import movie_stats
from .camps import camp_entries, camps
from .core import packed, snapshot
from .design_players import cache_dir, save_cache
from .front_activity import DAMAGE_CACHE
from .library import PARSER
from .loss_cost import CACHE


def cache_path(path, root, first, last, film):
    # Only cache facts from the immutable replay. Resolve optional designer
    # graphics and stats separately, including a newly available player cache.
    key = sha256(packed([first, last, film, camp_entries(path, film.get("camps"))]))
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
                "raids-v1.gz",
                "labels.gz",
                "labels-en.gz",
            )
        ),
    ]:
        if p.exists():
            st = p.stat()
            key.update(packed([str(p), st.st_size, st.st_mtime_ns, st.st_ino]))
    return cache_dir() / f"images-v1-{key.hexdigest()}.gz"


def check_designs(designs, film):
    """Catch a lost profile before publishing an entire chapter of text lists."""
    art = designs.get("art", {})
    ids = {
        key
        for chapter in film["finale"]
        if chapter.get("compare") == "designs"
        for key in chapter.get("series", designs.get("picks", ()))
    }
    for series in designs["series"]:
        if series["id"] not in ids:
            continue
        for stage in series["stages"]:
            if series["kind"] == "division":
                grid = (stage.get("formation") or {}).get("grid")
                if grid and any(
                    "unit:" + cell["type"] in art
                    for group in grid.values()
                    if group
                    for cell in group["cells"]
                ):
                    continue
            elif "model:" + str(stage["revision"]) in art:
                continue
            raise ValueError(
                f"Не загружен конструктор {series['tag']} №{stage['revision']}. "
                "Проверьте доступ к оригиналам сохранений, профилю игры и графике мода."
            )


def export(path, root, first, last, film, selected, *, video=False):
    # A direct CLI export can still point to the original two-camp template.
    # Video uses the authored order, including a stand-alone designer reel.
    if (
        not video
        and film.get("quick")
        and film["camps"] == "multi"
        and (not film.get("finale") or film["finale"][0].get("compare") != "camps")
    ):
        from .image_report import multi_finale

        film = dict(film, finale=multi_finale(path, first, last, film.get("finale")))
    # Resolve the full comparison before trimming an excerpt. Otherwise two
    # economy-only cuts for different alliances would share a cache entry.
    sides = None
    if video and film.get("quick") and film["camps"] == "multi":
        parts = film["finale"]
        if any(p.get("compare") == "camps" for p in parts):
            sides = [p["side"] for p in parts if p.get("side")]
        film = dict(film, videoSides=sides)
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
            plan = camps(path, film["camps"])
            if sides == []:
                sides = plan.get("comparison")
            if sides:
                from .image_report import select_camps

                plan = select_camps(plan, sides)
            elif quick and not video and film["camps"] == "multi":
                from .image_report import report_camps

                plan = report_camps(plan, first, last)
            data = movie_stats.report(
                db,
                path,
                plan,
                first,
                last,
                root,
                film,
                images=True,
                quick=quick,
            )
            if quick and film["camps"] == "multi":
                # A small camp may have no one above the honours threshold.
                # Keep its leader identifiable without changing the rankings.
                for group in plan["groups"]:
                    side = data["sides"][group["code"]]
                    leader = group["leader"]
                    if "visible" in side and any(
                        leader in side[k] for k in ("output", "lost", "inflicted")
                    ):
                        side["visible"] = sorted({*side["visible"], leader})
            if "frontHistory" in compare:
                from .image_damage import front_damage
                from .image_pockets import pocket_units

                data["frontDamage"] = front_damage(db, root)
                data["pocketUnits"] = pocket_units(
                    db, root, first, last, film.get("pocketEvents", ())
                )
                if quick:
                    data["playerFronts"] = image_players.fronts(
                        db, root, first, last, periods
                    )
            save_cache(key, gzip.compress(packed(data), compresslevel=2))
        if not any(p.get("compare") == "designs" for p in film["finale"]):
            data.pop("designs", None)
        if "designs" in data:
            movie_stats.annotate(db, data["designs"], root, film, first, last)
            if film.get("quick") and not video:
                check_designs(data["designs"], film)
        return data


if __name__ == "__main__":
    path, anchor, start, stop, root, script, selected, *options = sys.argv[1:]
    film = json.loads(Path(script).read_bytes())
    film["camps"] = anchor
    # Pocket supplements change the roster. Camera edits do not affect statistics.
    for k in ("scene", "colors", "fps", "resolution"):
        film.pop(k, None)
    data = export(
        Path(path),
        Path(root),
        int(start),
        int(stop),
        film,
        json.loads(selected),
        video=options == ["--video"],
    )
    sys.stdout.buffer.write(packed(data))
