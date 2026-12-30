"""Find city transfers, journal events and local army strengths in an imported replay."""

import argparse
import gzip
import json
from collections import Counter
from pathlib import Path


def read(root, name):
    with gzip.open(root / f"{name}.gz", "rt", encoding="utf-8") as f:
        return json.load(f)


def frame_summary(snapshot, cities, region):
    states = {r[0]: r[2] for r in snapshot["areas"]}
    changes = dict(snapshot["changes"])
    control = {i: changes.get(i, states.get(prov[3])) for i, prov in cities.items()}
    soldiers = Counter()
    if region is not None:
        for prov, tag, _, _, _, strength, *_ in snapshot["stacks"]:
            if prov and prov in region and strength:
                soldiers[tag] += strength
    return control, soldiers


def scan(root, first, last, query, view, kinds, language="ru"):
    meta = read(root, "meta")
    frames = meta["frames"]
    last = len(frames) if last is None else last
    if not 1 <= first <= last <= len(frames):
        raise ValueError(f"Choose a range within 1..{len(frames)}")
    # Older imports may only have the original dictionary. Province IDs work in both.
    english = language == "en" and (root / "labels-en.gz").is_file()
    labels = read(root, "labels-en" if english else "labels")
    atlas = read(root, "atlas")["provinces"]
    coordinates = {p[0]: p[1:3] for p in atlas}
    cities = {}
    region = None
    if view:
        x, y, zoom = view
        if zoom <= 0:
            raise ValueError("Expected positive zoom")
        region = {
            p[0]
            for p in atlas
            if abs(p[1] - x) <= 960 / zoom and abs(p[2] - y) <= 450 / zoom
        }
    for p in atlas:
        key = str(p[0])
        name = labels["cities"].get(key, "")
        if p[5] and any(q == key or q.casefold() in name.casefold() for q in query):
            cities[p[0]] = p
            yield {
                "kind": "place",
                "province": p[0],
                "name": name,
                "x": p[1],
                "y": p[2],
            }
    if query and not cities:
        raise ValueError(
            "No matching locations. Use a localised name or a province number."
        )
    events = {}
    for e in meta["events"]:
        if not kinds or e["kind"] in kinds:
            events.setdefault(e["frame"], []).append(e)
    previous, run = {}, None
    for n in range(first, last + 1):
        f = frames[n - 1]
        stamp = {"frame": n, "date": f["date"], "run": f["run"]}
        if kinds or not (view or cities):
            for e in events.get(n, []):
                row = {**stamp, **e}
                if ep := e.get("episode"):
                    province = e["province"]
                    if ep["type"] == "naval":
                        key = f"sea-{ep['number']}-{province}-{n}"
                    elif ep["type"] in ("overrun", "loss"):
                        members = "-".join(e["members"])
                        key = f"{ep['type']}-{n}-{province}-{ep['hours']}-{members}"
                        if ep["type"] == "loss":
                            key += f"-{ep['roster'][0]['id']}"
                    else:
                        key = f"ring-{n}-{province}"
                    row["episodeKey"] = key
                    row["x"], row["y"] = coordinates[e["province"]]
                yield row
        if view or cities:
            control, soldiers = frame_summary(read(root, f"frames/{n}"), cities, region)
            for prov, tag in control.items():
                if run != f["run"] or tag != previous.get(prov):
                    yield dict(**stamp, kind="control", province=prov, tag=tag)
            if view:
                yield dict(
                    **stamp, kind="soldiers", totals=dict(soldiers.most_common())
                )
            previous, run = control, f["run"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument(
        "--language",
        choices=("ru", "en"),
        default="ru",
        help="City names for search and output",
    )
    parser.add_argument("--first", type=int, default=1)
    parser.add_argument("--last", type=int)
    parser.add_argument(
        "--place",
        action="append",
        default=[],
        help="Substring or province ID. Repeatable.",
    )
    parser.add_argument("--view", nargs=3, type=float, metavar=("X", "Y", "ZOOM"))
    parser.add_argument(
        "--kind", action="append", default=[], help="Journal event type. Repeatable."
    )
    args = parser.parse_args()
    for row in scan(
        args.root,
        args.first,
        args.last,
        args.place,
        args.view,
        args.kind,
        args.language,
    ):
        print(json.dumps(row, ensure_ascii=False))


if __name__ == "__main__":
    main()
