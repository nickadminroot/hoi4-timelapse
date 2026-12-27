"""Branch-local design history for the player, chart exports and film selection."""

import argparse
import gzip
import json
import sys
from hashlib import sha256
from pathlib import Path

from .camps import camp_entries
from .core import packed, snapshot
from .design_history import _shared, _stage, _title, field_links, history, lineage
from .design_players import attendance, cache_dir, save_cache
from .movie_designs import budget, duration, shortlist

SAMPLE_FIELDS = [
    "frame",
    "fielded",
    "combat",
    "factories",
    "ic",
    "produced",
    "converted",
    "estimated",
]


def _samples(row):
    # Combat in the chart is simultaneous, unlike the distinct participants
    # for the whole stage. IC and completions belong to [frame, frame + 1).
    for i in sorted(row.frames | row.fielded.keys()):
        combat = row.fighting.get(i)
        if i in row.equipment:
            combat = row.equipment[i] / 100000
        units = converted = estimated = None
        if row.design.kind == "ship" and row.hulls_known:
            units = row.launched[i]
        output = row.completions.get(i)
        if output and not output.missing:
            units = output.produced
            if output.classified:
                converted = output.converted
            else:
                units += output.converted
            estimated = output.estimated
        yield [
            i,
            row.fielded.get(i),
            combat,
            row.factories.get(i),
            round(row.costs[i], 5) if i in row.costs else None,
            units,
            converted,
            estimated,
        ]


def _versions(groups, links, dates, hours, name, players):
    versions = {}
    for key, group in sorted(groups.items(), key=lambda pair: str(pair[0])):
        tag, (side, since), kind = key
        prefix = f"{kind}:{tag}:{since}:"
        field = field_links(group, hours) if kind == "division" else {}
        for rev, row in sorted(
            group.items(), key=lambda pair: (pair[1].first, pair[0])
        ):
            d = row.design
            prior = links[key].get(rev)
            deployed = field.get(rev)
            ident = prefix + str(rev)
            link = None
            if prior:
                if kind == "division":
                    link = "template" if d.model == prior.design.model else "transfer"
                else:
                    link = "model" if d.model == prior.design.model else "parent"
            samples = list(_samples(row))
            versions[ident] = {
                **_stage(row, prior, dates, name),
                "id": ident,
                "tag": tag,
                "side": side,
                "kind": kind,
                "title": _title(row, name),
                "chassis": d.chassis or None,
                "parentModel": d.parent,
                "previous": prefix + str(prior.design.revision) if prior else None,
                "link": link,
                "sameLayout": bool(prior and prior.design.layout == d.layout),
                "fieldPrevious": prefix + str(deployed.design.revision)
                if deployed
                else None,
                "transferred": _shared(deployed, row, deployed=True)
                if deployed
                else None,
                "fielded": max(row.fielded.values(), default=None),
                "substantial": row.substantial(hours),
                "player": any(
                    a <= i <= b
                    for a, b in players["periods"].get(tag, ())
                    for i in (row.frames or row.fielded)
                ),
                "samples": samples,
            }
    return versions


def _paths(versions, field="previous"):
    # Each leaf references the same canonical ancestors. Never total a path
    # table, since a split can contain the same version more than once.
    leaves = set(versions) - {v[field] for v in versions.values()}
    for key in sorted(leaves):
        ids = []
        while key:
            ids.append(key)
            key = versions[key][field]
        yield ids[::-1]


def catalogue(db, root, first, last, options):
    dates, hours, groups, gear, name = history(
        db, first, last, root, options, timeline=True
    )
    players = attendance(db, root, first, last, options)
    active = {
        key: {rev: row for rev, row in group.items() if row.frames}
        for key, group in groups.items()
    }
    links = {k: lineage(db, g, gear, hours) for k, g in active.items()}
    versions = _versions(groups, links, dates, hours, name, players)
    seconds = budget(options)
    periods = players["periods"] if players["source"] != "unknown" else None
    movie = shortlist(active, links, dates, hours, name, periods, seconds)
    candidates = {s["id"]: s for s in movie["series"]}
    picks = []
    for key in movie["picks"]:
        s = candidates[key]
        prefix = key.rsplit(":", 1)[0] + ":"
        picks.append(
            {
                "id": key,
                "seconds": duration(s),
                "prominence": s["prominence"],
                "stages": [
                    [prefix + str(rev) for rev in d["revisions"]] for d in s["stages"]
                ],
            }
        )
    return {
        "schema": 1,
        "run": db.execute("SELECT run FROM frames WHERE frame=?", (first,)).fetchone()[
            0
        ],
        "first": first,
        "last": last,
        "frames": [[i, dates[i], hours[i]] for i in range(first, last + 1)],
        "players": players,
        "sampleFields": SAMPLE_FIELDS,
        "versions": versions,
        "paths": list(_paths(versions)),
        "fieldPaths": list(
            _paths(
                {k: d for k, d in versions.items() if d["kind"] == "division"},
                "fieldPrevious",
            )
        ),
        "movie": {
            "budget": seconds,
            "seconds": sum(p["seconds"] for p in picks),
            "picks": picks,
        },
    }


def _details(db, root, report, language):
    from . import design_equipment, design_grid

    # One entry per revision, even when several branches share the same root.
    data = {
        "series": [
            {"id": key, "tag": d["tag"], "kind": d["kind"], "stages": [d]}
            for key, d in report["versions"].items()
        ],
        "picks": list(report["versions"]),
    }
    options = {"language": language, "finale": [{"compare": "designs"}]}
    divisions = design_grid.enrich(db, data, root, options)
    design_equipment.enrich(
        db, data, root, options, divisions=divisions or {}, full=True
    )
    if "art" in data:
        report["art"] = data["art"]
    if data.get("missingFrames"):
        report["missingFrames"] = data["missingFrames"]


_DETAIL_KEYS = ("effects", "formation", "stats", "slots", "upgrades")


def _cache(db, root, first, last, options):
    database = Path(db.execute("PRAGMA database_list").fetchone()[2])
    paths = [database, root / "campaign.json", root / "rules.gz", root / "labels.gz"]
    if options["language"] == "en":
        paths.append(root / "labels-en.gz")
    key = sha256(packed([first, last, options]))
    if entries := camp_entries(database, options.get("camps")):
        key.update(packed(entries))
    for path in paths:
        if path.is_file():
            st = path.stat()
            key.update(
                repr((str(path), st.st_size, st.st_mtime_ns, st.st_ino)).encode()
            )
    return cache_dir() / f"evolution-v2-{key.hexdigest()}.gz"


def _profile(root, options):
    language = options.get("language", "ru")
    common = {"language": language}
    if options.get("camps") is not None:
        common["camps"] = options["camps"]
    elif (root / "camps.json").is_file():
        common["camps"] = json.loads((root / "camps.json").read_bytes())
    return common


def restore_designs(db, root, first, last, options, designs):
    """Reuse only exact revision/date matches from this replay's player catalogue."""
    path = _cache(db, root, first, last, _profile(root, options)).with_suffix(
        ".details.gz"
    )
    if not path.is_file():
        return False
    with gzip.open(path) as src:
        annotations = json.load(src)
    matches = []
    for s in designs["series"]:
        prefix = s["id"].rsplit(":", 1)[0]
        for d in s["stages"]:
            key = d.get("catalogueId", f"{prefix}:{d['revision']}")
            values = annotations["versions"].get(key, {})
            # A merged film stage may start on a different save. Never move
            # the representative's bonuses back to that earlier date.
            if values.get("effects", {}).get("frame") != d["first"]:
                return False
            matches.append((d, values))
    for stage, values in matches:
        stage.update(values)
    models = {f"model:{d['revision']}" for d, _ in matches}
    designs["art"] = {
        k: v
        for k, v in annotations["art"].items()
        if not k.startswith("model:") or k in models
    }
    return True


def _annotations(report):
    # Stats and sprites for the very same uncut stages can be reused across
    # editorial budgets and reviewed attendance. Never cache movie totals here.
    return {
        "art": report.get("art", {}),
        "versions": {
            key: {k: d[k] for k in _DETAIL_KEYS if k in d}
            for key, d in report["versions"].items()
        },
    }


def export(db, root, first, last, options, *, details=False, refresh=False):
    language = options.get("language", "ru")
    common = _profile(root, options)
    options = (
        common
        | {k: options[k] for k in ("playerCountries", "playerPeriods") if k in options}
        | {"finale": [{"compare": "designs", "seconds": budget(options)}]}
    )
    cache = _cache(db, root, first, last, options)
    annotations = _cache(db, root, first, last, common).with_suffix(".details.gz")
    if details == "ready":
        details = annotations.is_file()
    if not refresh and cache.is_file():
        if not details:
            return cache.read_bytes()
        with gzip.open(cache) as f:
            result = json.load(f)
    else:
        result = catalogue(db, root, first, last, options)
        raw = gzip.compress(packed(result), compresslevel=3)
        save_cache(cache, raw)
        if not details:
            return raw
    if not refresh and annotations.is_file():
        with gzip.open(annotations) as f:
            extra = json.load(f)
        for key, d in result["versions"].items():
            d.update(extra["versions"][key])
        result["art"] = extra["art"]
    else:
        _details(db, root, result, language)
        if not result.get("missingFrames") and any(
            v.get("effects") for v in result["versions"].values()
        ):
            save_cache(
                annotations,
                gzip.compress(packed(_annotations(result)), compresslevel=3),
            )
    result["detailed"] = True
    return gzip.compress(packed(result), compresslevel=3)


def bounds(db, frame):
    first, last = db.execute(
        "SELECT min(frame),max(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (frame,),
    ).fetchone()
    if first is None:
        raise ValueError("No such replay frame")
    return first, last


def main():
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("campaign", type=Path)
    scope = cmd.add_mutually_exclusive_group()
    scope.add_argument("--frame", type=int, help="Only the branch containing this save")
    scope.add_argument(
        "--range",
        type=int,
        nargs=2,
        metavar=("FIRST", "LAST"),
        help="Inclusive save range on one branch",
    )
    cmd.add_argument(
        "--plan", type=Path, help="Read reviewed player periods, language and camps"
    )
    cmd.add_argument("--language", choices=("ru", "en"))
    cmd.add_argument("--seconds", type=int, help="Reading budget for the film only")
    cmd.add_argument(
        "--details",
        action="store_true",
        help="Recover designer stats and positions from original saves",
    )
    cmd.add_argument(
        "--charts", type=Path, help="Write SVG timelines by country and kind"
    )
    cmd.add_argument("--refresh", action="store_true")
    cmd.add_argument("-o", "--output", type=Path)
    args = cmd.parse_args()
    root = args.campaign.resolve()
    options = json.loads(args.plan.read_bytes()) if args.plan else {}
    if args.language:
        options["language"] = args.language
    if args.seconds is not None:
        if args.seconds < 0:
            cmd.error("Expected non-negative seconds")
        options["finale"] = [{"compare": "designs", "seconds": args.seconds}]
    meta = json.loads((root / "campaign.json").read_bytes())
    with snapshot(Path(meta.get("external_database", root / "campaign.sqlite"))) as db:
        ranges = (
            [args.range]
            if args.range
            else [bounds(db, args.frame)]
            if args.frame is not None
            else db.execute(
                "SELECT min(frame),max(frame) FROM frames GROUP BY run ORDER BY min(frame)"
            ).fetchall()
        )
        branches = []
        for first, last in ranges:
            raw = export(
                db,
                root,
                first,
                last,
                options,
                details=args.details,
                refresh=args.refresh,
            )
            branch = json.loads(gzip.decompress(raw))
            branch.pop("art", None)  # Never bundle local game sprites into reports.
            if args.charts:
                from .design_chart import write_charts

                write_charts(args.charts, root, branch, options.get("language", "ru"))
            branches.append(branch)
        data = packed({"branches": branches}) + b"\n"
    if args.output:
        args.output.write_bytes(data)
    else:
        sys.stdout.buffer.write(data)


if __name__ == "__main__":
    main()
