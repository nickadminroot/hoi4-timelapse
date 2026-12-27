"""Build or audit a plan's mandatory multiplayer encirclements. Print JSON.

  python web/movie/pockets.py REPLAY PLAN [--periods PERIODS] > manifest.json
  python web/movie/pockets.py REPLAY PLAN --audit manifest.json

PERIODS is the value of plan.playerPeriods: {"AAA": [[1, 23], [41, 50]]}.
Inclusive save ranges record actual control, including at least one co-op
player. Lobby seats alone only give candidates. Rebuild after changing the
scene, control periods or replay. Run render.mjs audit for screen visibility.
"""

import argparse
import array
import gzip
import hashlib
import json
import math
import sqlite3
import struct
import sys
from collections import Counter, defaultdict
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from replay.core import snapshot
from replay.movie_pockets import audit_losses, branch, key


def read(path):
    with (gzip.open if path.suffix == ".gz" else open)(
        path, "rt", encoding="utf-8"
    ) as f:
        return json.load(f)


def periods_for(db, plan, frames, override):
    periods = override if override is not None else plan.get("playerPeriods")
    if periods is None:
        if db.execute(
            "SELECT 1 FROM sqlite_master WHERE name='player_seats'"
        ).fetchone():
            periods = defaultdict(list)
            for n, t in db.execute(
                "SELECT frame,tag FROM player_seats WHERE seats>0 AND tag!='---' ORDER BY frame,tag"
            ):
                spans = periods[t]
                if spans and spans[-1][1] + 1 == n:
                    spans[-1][1] = n
                else:
                    spans.append([n, n])
            if periods:
                return dict(periods), "lobby"
        raise ValueError(
            "Set playerPeriods or supply --periods. PlayerCountries and fronts do not establish attendance."
        )
    if not isinstance(periods, dict) or not periods:
        raise ValueError("Expected playerPeriods by tag")
    for t, spans in periods.items():
        if not isinstance(t, str) or not t or t == "---" or not isinstance(spans, list):
            raise ValueError(f"Invalid playerPeriods entry: {t}")
        last = 0
        for pair in spans:
            if (
                not isinstance(pair, list)
                or len(pair) != 2
                or any(type(n) is not int for n in pair)
                or not last < pair[0] <= pair[1] <= len(frames)
            ):
                raise ValueError(
                    f"Invalid or overlapping playerPeriods for {t}: {pair}"
                )
            last = pair[1]
    return periods, "reviewed"


def geography(root, atlas):
    with gzip.open(root / "raster.gz") as f:
        width, height, step, _ = struct.unpack("<4I", f.read(16))
        ids = array.array({2: "H", 4: "I"}[step])
        ids.frombytes(f.read(step * width * height))
        if len(ids) != width * height:
            raise ValueError("Incomplete imported map")
        if sys.byteorder != "little":
            ids.byteswap()
    land = {p[0] for p in atlas if p[5]}
    water = {p[0] for p in atlas if not p[5] and p[8] != "lakes"}
    coast = set()
    for i, u in enumerate(ids):
        if u not in land or u in coast:
            continue
        if (
            (i % width and ids[i - 1] in water)
            or (i % width < width - 1 and ids[i + 1] in water)
            or (i >= width and ids[i - width] in water)
            or (i + width < len(ids) and ids[i + width] in water)
        ):
            coast.add(u)
    return Counter(ids), coast


def continuations(imported, events):
    # Link old starts to the canonical observation only when the units and
    # time overlap. Some old keys disappear without a matching continuation.
    starts = defaultdict(list)
    for e in events:
        for r in e["episode"]["roster"]:
            starts[r["id"]].append((r["first"], r["until"], key(e)))
    links = {}
    for k in sorted(set(imported) - set(map(key, events))):
        n = imported[k]["frame"]
        matches = Counter(
            new
            for r in imported[k]["episode"]["roster"]
            if r["first"] == n
            for a, b, new in starts[r["id"]]
            if a <= n and (b is None or b > n)
        )
        links[k] = sorted(matches, key=lambda ref: (-matches[ref], ref))
    return links


def summarize(events, imported, evidence, frames, coords, coast, first, last):
    rows, overlays, required = [], [], []
    for e in events:
        f, p, ep = e["frame"], e["province"], e["episode"]
        end = ep["end"]
        if f > last or (end or ep["samples"][-1]["frame"]) < first:
            continue
        k = key(e)
        src = (
            "supplement"
            if k not in imported
            else "correction"
            if imported[k] != e
            else "import"
        )
        proofs = evidence.get(k, [])
        human = [v for v in proofs if v["players"] and first <= v["until"] <= last]
        if human:
            required.append(k)
        if src != "import":
            overlays.append(e)
        # Absence of an observed loss in an open or ambiguous episode
        # is a lower bound, not a known final zero.
        confidence = (
            (
                "probable"
                if f == end or any(v["confidence"] == "probable" for v in human)
                else "corroborated"
            )
            if human
            else None
        )
        rings = [s["frame"] for s in ep["samples"] if s["ring"]]
        ring = bool(rings)
        complete = end is not None and end <= last and not ep["unknown"]
        coastal = any(s["province"] in coast for s in ep["samples"])
        category = (
            "betweenSaves"
            if f == end
            else "ring"
            if ring
            else "coast"
            if coastal
            else "cut"
        )
        rows.append(
            {
                "episodeKey": k,
                "frame": f,
                "date": frames[f - 1]["date"],
                "run": frames[f - 1]["run"],
                "end": end,
                "endDate": frames[end - 1]["date"] if end else None,
                "province": p,
                "x": coords[p][0],
                "y": coords[p][1],
                "members": e["members"],
                "ring": ring,
                "firstRing": rings[0] if ring else None,
                "coastal": coastal,
                "category": category,
                "reason": ep["reason"],
                "source": src,
                "required": bool(human),
                "confidence": confidence,
                "lost": ep["lost"],
                "out": ep["out"],
                "unknown": ep["unknown"],
                "playerLost": len(human),
                "inside": sum(r["status"] == "inside" for r in ep["roster"]),
                "complete": complete,
                "finalLost": ep["lost"] if complete else None,
                "playerByTag": dict(Counter(v["tag"] for v in human)),
                "losses": proofs,
            }
        )
    return rows, overlays, required


def placements(scene):
    by_key = defaultdict(list)
    for i, spec in enumerate([scene, *scene.get("insets", [])]):
        features = [
            item["key"] for item in spec.get("events", []) if not item.get("marker")
        ]
        if i and spec.get("event") and spec["event"] not in features:
            features.append(spec["event"])
        for k in features:
            if k.startswith("ring-"):
                by_key[k].append("main" if not i else f"inset:{i - 1}")
    return by_key


def coverage(plan, manifest):
    scene = plan["scene"]
    placed = placements(scene)
    expected = manifest["required"]
    rows = {e["episodeKey"]: e for e in manifest["events"]}
    overlays = {key(e): e for e in manifest["pocketEvents"]}
    supplied = {key(e): e for e in plan.get("pocketEvents", ())}
    conflicts = []
    if (scene.get("from", 1), scene.get("to", manifest["count"])) != (
        manifest["from"],
        manifest["to"],
    ):
        conflicts.append("scene range changed")
    if plan.get("playerPeriods") != manifest["playerPeriods"]:
        conflicts.append("playerPeriods missing or changed")
    for spec in [scene, *scene.get("insets", [])]:
        for item in spec.get("events", []):
            if item["key"] in expected and item.get("hold") == 0:
                conflicts.append(f"{item['key']} has no result hold")
    if len(supplied) != len(plan.get("pocketEvents", ())):
        conflicts.append("duplicate pocketEvents")
    for k, places in placed.items():
        if len(places) != 1:
            conflicts.append(f"{k} placed more than once")
        if k not in rows:
            conflicts.append(f"{k} absent or superseded")
            continue
        if rows[k]["frame"] < manifest["from"]:
            conflicts.append(f"{k} begins before the scene")
        if rows[k]["source"] != "import" and k not in overlays:
            conflicts.append(f"{k} requires a rebuilt overlay")
        if supplied.get(k) != overlays.get(k):
            conflicts.append(f"{k} missing or stale pocketEvents data")
        for place in places:
            if place == "main":
                continue
            spec = scene["insets"][int(place.split(":")[1])]
            anchor = rows.get(spec.get("event"), {})
            # A clipped shot may cut to an ongoing pocket. The outcome
            # still has to fall in the shot and pass the frame audit.
            if spec.get("clip") and "from" in spec and "to" in spec:
                last = rows[k].get("end") or max(
                    (
                        v["until"]
                        for v in rows[k]["losses"]
                        if v.get("until") is not None and v["until"] <= manifest["to"]
                    ),
                    default=manifest["to"],
                )
                if not spec["from"] <= last <= spec["to"]:
                    conflicts.append(f"{k} outcome outside its inset")
            elif spec.get("from", anchor.get("frame", 0)) > rows[k]["frame"]:
                conflicts.append(f"{k} starts before its inset")
    missing = [k for k in expected if k not in placed]
    return {
        "ok": not missing and not conflicts,
        "required": len(expected),
        "covered": [k for k in expected if k in placed],
        "missing": missing,
        "conflicts": conflicts,
        "placements": dict(placed),
    }


def check_visibility(plan, manifest, result, audit, seconds):
    """Test contiguous intervals with final counts, not accumulated label time."""
    fps = plan.get("fps", 60)
    total = round(plan["scene"]["seconds"] * fps)
    if audit["fps"] != fps or audit.get("frames", total) != total:
        raise ValueError("Visibility report has a different frame rate or duration")
    if not math.isfinite(seconds) or seconds < 0:
        raise ValueError("Expected non-negative seconds")
    minimum = max(1, math.ceil(fps * seconds))
    by_key = defaultdict(list)
    for event in audit["events"]:
        by_key[event["key"]].append(event)
    longest = {}
    for episode in manifest["required"]:
        rows = by_key[episode]
        if len(rows) != 1:
            result["conflicts"].append(f"{episode} has {len(rows)} visibility entries")
            continue
        frames = max(
            (
                end - start
                for start, end in rows[0].get("resultSpans", [])
                if 0 <= start < end <= total
            ),
            default=0,
        )
        longest[episode] = frames
        if frames < minimum:
            result["conflicts"].append(
                f"{episode} final result visible for {frames} frames, expected {minimum}"
            )
    result["longestResultFrames"] = longest
    result["ok"] = result["ok"] and not result["conflicts"]


def manifest(root, plan, override=None):
    meta = read(root / "meta.gz")
    profile = read(root / "campaign.json")
    frames = meta["frames"]
    scene = plan["scene"]
    first, last = scene.get("from", 1), scene.get("to", len(frames))
    segment = branch(frames, first, last)
    dbfile = Path(profile.get("external_database") or root / "campaign.sqlite")
    with snapshot(dbfile) as db:
        identity = list(
            db.execute("SELECT frame,run,game_id,hours FROM frames ORDER BY frame")
        )
        if identity != [
            (f["frame"], f["run"], f["game_id"], f["hours"]) for f in frames
        ]:
            raise ValueError("Imported metadata and database do not match")
        periods, source = periods_for(db, plan, frames, override)
        atlas = read(root / "atlas.gz")["provinces"]
        pixels, coast = geography(root, atlas)
        events, evidence, review = audit_losses(
            db, segment, pixels, meta["scale"], periods
        )
    imported = {
        key(e): e
        for e in meta["events"]
        if e["kind"] == "pocket_siege"
        and segment[0]["frame"] <= e["frame"] <= segment[-1]["frame"]
    }
    coords = {p[0]: p[1:3] for p in atlas}
    rows, overlays, required = summarize(
        events, imported, evidence, frames, coords, coast, first, last
    )
    review = [v for v in review if first <= v["until"] <= last]
    mandatory = [r for r in rows if r["required"]]
    selected = set(placements(scene)) | set(required)
    links = continuations(imported, events)
    result = {
        "version": 1,
        "metadataSha256": hashlib.sha256((root / "meta.gz").read_bytes()).hexdigest(),
        "from": first,
        "replay": profile["id"],
        "count": len(frames),
        "to": last,
        "periodSource": source,
        "playerPeriods": periods,
        "required": required,
        "events": rows,
        "pocketEvents": [e for e in overlays if key(e) in selected],
        "superseded": list(links),
        "continuedBy": links,
        "review": review,
        "summary": {
            "imported": len(imported),
            "required": len(required),
            "playerLost": sum(r["playerLost"] for r in mandatory),
            "bySource": dict(Counter(r["source"] for r in mandatory)),
            "byCategory": dict(Counter(r["category"] for r in mandatory)),
            "byConfidence": dict(Counter(r["confidence"] for r in mandatory)),
            "excluded": dict(Counter(r["reason"] for r in review)),
        },
    }
    result["coverage"] = coverage(plan, result)
    return result


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("root", type=Path)
    parser.add_argument("plan", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--periods",
        type=Path,
        help="Use this reviewed tag-to-ranges JSON instead of plan.playerPeriods",
    )
    mode.add_argument(
        "--audit",
        type=Path,
        help="Check required keys and overlay contents. Exit 1 if incomplete.",
    )
    parser.add_argument(
        "--visibility",
        type=Path,
        help="Check result intervals in a render.mjs audit (001.json)",
    )
    parser.add_argument(
        "--min-seconds",
        type=float,
        help="Minimum uninterrupted time to read the result",
    )
    args = parser.parse_args()
    if (
        args.visibility
        and not args.audit
        or args.min_seconds is not None
        and not args.visibility
    ):
        parser.error("Use --audit with --visibility and optionally --min-seconds")
    try:
        plan = read(args.plan)
        if args.audit:
            data = read(args.audit)
            profile = read(args.root / "campaign.json")
            if profile["id"] != data["replay"] or profile["count"] != data["count"]:
                parser.error("Manifest is for a different recording")
            if (
                hashlib.sha256((args.root / "meta.gz").read_bytes()).hexdigest()
                != data["metadataSha256"]
            ):
                parser.error("Imported metadata changed. Rebuild the manifest.")
            result = coverage(plan, data)
            if args.visibility:
                check_visibility(
                    plan, data, result, read(args.visibility), args.min_seconds or 0
                )
        else:
            result = manifest(
                args.root, plan, read(args.periods) if args.periods else None
            )
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.audit and not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
