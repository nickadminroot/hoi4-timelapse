"""Sparse replacement-cost ledger. A row is an increment, not a running total.

One country owns each loss. Fronts receive only the geographically attributable
part, including a share of regional losses when several lines cross a region.
"""

import gzip
import json
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from .clashes import _branches
from .core import packed, snapshot
from .deployment import backfill
from .front_activity import Lines, _reports
from .postings import DEFAULT_RADIUS
from .prices import Prices, air_class

SCALE = 100_000
SLOTS = 30  # supply_system_2 daily ring. The parser exports non-empty slots.
CACHE = "replacement-v4.gz"


def shares(weights):
    total = sum(weights.values())
    if total:
        for key, n in weights.items():
            if n:
                yield key, n / total


class Deployment:
    """Relative exposure by origin country, equipment family and front."""

    def __init__(self, data, zones, previous):
        sides = {tag: n[0] for tag, n in data["nations"].items()}
        fronts = data["fronts"]
        self.lines = Lines(fronts, sides, previous)
        self.previous = previous
        self.air = defaultdict(Counter)
        self.weights = defaultdict(Counter)
        tracks = {}
        for f in fronts:
            tracks[f["id"]] = track = f["track"]
            for _, a, b in f["edges"]:
                for z in {zones.get(a), zones.get(b)} - {None, 0}:
                    for side in (f["a"], f["b"]):
                        self.air[side, z][track, side] += 1
        for stack in data["stacks"]:
            _, tag, side, front, divs, people, _, tanks, guns = stack[:9]
            if not divs:
                continue
            key = (
                (tracks[front], side)
                if front in tracks and stack[13] <= DEFAULT_RADIUS
                else None
            )
            # Unassigned and distant divisions retain their share outside all fronts.
            self.weights[tag, "people"][key] += people or divs
            self.weights[tag, "armor"][key] += tanks
            self.weights[tag, "guns"][key] += guns
            if len(stack) > 14:
                # The first GROUND_DETAIL columns are stable across imports.
                v = stack[14]
                if len(v) >= 13:
                    self.weights[tag, "infantry"][key] += v[7]
                    self.weights[tag, "support"][key] += v[8]
                    self.weights[tag, "transport"][key] += v[9] + v[10]
                    self.weights[tag, "guns"][key] += v[11] + v[12]

    def weights_for(self, tag, kind):
        w = self.weights.get((tag, kind))
        if w and any(w.values()):
            return w
        return self.weights[tag, "people"]

    def battle(self, province, tags, side):
        owner = self.lines.match(province, tags) or self.previous.match(province, tags)
        if owner:
            track, slots = owner
            for code, slot in self.lines.slots.get(track, {}).items():
                if slot == slots[side]:
                    return track, code

    def region(self, tag, zone):
        return self.air[self.lines.sides.get(tag, tag), zone]


class Day:
    def __init__(self, frame, prices, positions):
        self.i = frame
        self.p = prices
        self.at = positions
        self.nations = defaultdict(Counter)
        self.fronts = defaultdict(Counter)

    def record(self, tag, cost, keys, weights):
        if not cost:
            return
        for k in keys:
            self.nations[tag][k] += cost
        for front, portion in shares(weights):
            if front:
                for k in keys:
                    self.fronts[front][k] += cost * portion

    def ground(self, reports, logged):
        # Attribute as much as possible of the owner's observed combat debit to
        # the province of the same model's reported loss. For countries without
        # a log the unique report itself is the only source of the debit.
        reported = defaultdict(Counter)
        for province, tags, items in reports:
            contacts = [self.at.battle(province, tags, j) for j in (0, 1)]
            for side, recovered, model, raw in items:
                if raw <= 0:
                    continue
                rev = self.p.models.get(model)
                group = self.p.designs.get(rev, (None, None, "other"))[2]
                if group == "air":
                    continue
                owner = contacts[side]
                weights = {t: self.at.weights_for(t, group)[owner] for t in tags[side]}
                if not any(weights.values()):
                    weights = dict.fromkeys(tags[side], 1)
                for tag, fraction in shares(weights):
                    qty = raw * fraction / SCALE
                    if recovered:
                        value = self.p.price(rev, tag)
                        if value:
                            self.record(tag, qty * value, ["recovered"], {owner: 1})
                    else:
                        reported[tag, model][owner] += qty
        logs = Counter()
        for tag, reason, model, raw in self.p.db.execute(
            """
          SELECT tag,reason,model,amount_raw FROM loss_changes WHERE frame=?""",
            (self.i,),
        ):
            logs[tag, model, reason] += raw / SCALE
        for (tag, model), weights in reported.items():
            if (self.i, tag) not in logged and (tag, model, 0) not in logs:
                logs[tag, model, 0] = sum(weights.values())
        for (tag, model, reason), qty in logs.items():
            rev = self.p.models.get(model)
            group = self.p.designs.get(rev, (None, None, "other"))[2]
            if qty <= 0 or group == "air":
                continue
            cause = {0: "battle", 2: "combat_wear", 3: "training"}.get(reason, "wear")
            keys = ["ground", group, cause]
            price = self.p.price(rev, tag)
            if not price:
                keys, price = ["unpriced_ground"], 1
            if reason == 0 and (tag, model) in reported:
                weights = reported[tag, model]
                matched = min(qty, sum(weights.values()))
                self.record(tag, matched * price, keys, weights)
                qty -= matched
            weights = {} if reason == 3 else self.at.weights_for(tag, group)
            self.record(tag, qty * price, keys, weights)

    def logistics(self, rows, days):
        for tag, resource, last, slot, raw in rows:
            if last < 0 or slot < 0 or (last - slot) % SLOTS >= days:
                continue
            price = self.p.logistics(tag, resource)
            keys = (
                ["ground", "transport", "logistics"] if price else ["unpriced_ground"]
            )
            self.record(
                tag,
                raw / SCALE * (price or 1),
                keys,
                self.at.weights_for(tag, "transport"),
            )

    def air(self, gaps):
        for tag, z in gaps:
            self.record(tag, 1, ["air_gap"], self.at.region(tag, z))
        for (
            tag,
            z,
            role,
            total,
            fight,
            aa,
            accident,
            train,
            bombed,
            kamikaze,
        ) in self.p.db.execute(
            """
           SELECT tag,region,aircraft,total,air_combat,aa,accident,armored_train,bombed,kamikaze
           FROM air_losses WHERE frame=? AND side='own' AND total>0""",
            (self.i,),
        ):
            kind = air_class(role)
            weights = self.at.region(tag, z)
            self.record(tag, total, ["aircraft"], weights)
            cost = self.p.aircraft(tag, z, kind)
            if not cost:
                self.record(tag, total, ["unpriced_air"], weights)
                continue
            self.record(tag, cost * total, ["air", kind], weights)
            for reason, n in [
                ("dogfight", fight),
                ("aa", aa + train),
                ("accident", accident),
                ("bombed", bombed),
                ("kamikaze", kamikaze),
            ]:
                self.record(tag, cost * n, [reason], weights)


def _rounded(values):
    return {k: round(n, 5) for k, n in values.items() if n > 0}


def ledger(db, rules, labels, frame_data, archived=None):
    queue_table = bool(db.execute("PRAGMA table_info(deployment_stock)").fetchone())
    gear, supply, gaps = defaultdict(list), defaultdict(list), defaultdict(list)
    _reports(db, gear)
    logged = set(
        db.execute(
            "SELECT DISTINCT frame,tag FROM equipment_log WHERE kind='equipment'"
        )
    )
    for (
        i,
        *row,
    ) in db.execute("""SELECT frame,tag,resource,last_index,slot,amount_raw FROM supply_log
             WHERE resource IN ('trains','trucks_killed','trucks_attrition') AND amount_raw>0"""):
        supply[i].append(row)
    air = db.execute("PRAGMA user_version").fetchone()[0] >= 3
    if air:
        for i, t, z in db.execute("SELECT frame,tag,region FROM air_gaps"):
            gaps[i].append((t, z))
    zones = {int(k): z for k, z in labels.get("zone", {}).items()}
    countries, fronts, assets = [], [], []
    stores = False
    for frames, hours in _branches(db):
        prices = Prices(db, rules)
        stores = prices.stockpiles
        prev = Lines([], {})
        for j, i in enumerate(frames):
            prices.update(i)
            at = Deployment(frame_data(i), zones, prev)
            prev = at.lines
            queue = (
                db.execute(
                    "SELECT tag,model,amount_raw FROM deployment_stock WHERE frame=?",
                    (i,),
                )
                if queue_table
                else archived[i]
                if archived is not None
                else ()
            )
            for tag, amounts in prices.inventory(i, queue).items():
                assets.append(
                    (
                        i,
                        tag,
                        at.lines.sides.get(tag, tag),
                        *(round(n / SCALE, 4) for n in amounts),
                    )
                )
            if not j:
                continue
            day = Day(i, prices, at)
            day.ground(gear[i], logged)
            days = hours[j] // 24 - hours[j - 1] // 24
            day.logistics(supply.pop(i, ()), days)
            if air:
                day.air(gaps[i])
            for tag, values in day.nations.items():
                countries.append(
                    (i, tag, at.lines.sides.get(tag, tag), _rounded(values))
                )
            for (track, side), values in day.fronts.items():
                fronts.append((i, track, side, _rounded(values)))
    return {
        "assets": assets,
        "aircraft": True,
        "stores": stores,
        "queue": queue_table or archived is not None,
        "countries": countries,
        "fronts": fronts,
        "air": air,
        "regions": bool(zones),
    }


def _read(path):
    with gzip.open(path) as stream:
        return json.load(stream)


def replacement(folder: Path, database: Path, *, progress=None):
    """Cache independently of camp choice and never change imported snapshots."""
    cache = folder / CACHE
    if cache.is_file():
        return cache.read_bytes()
    if not database.is_file():
        return gzip.compress(b"null")
    rules = _read(folder / "rules.gz") if (folder / "rules.gz").is_file() else {}
    labels = _read(folder / "labels.gz")
    with snapshot(database) as db:
        legacy = (
            None
            if db.execute("PRAGMA table_info(deployment_stock)").fetchone()
            else backfill(folder, database)
        )

        def read_frame(i):
            if progress:
                progress(i)
            return _read(folder / "frames" / f"{i}.gz")

        data = ledger(db, rules, labels, read_frame, legacy)
    raw = gzip.compress(packed(data), compresslevel=4)
    try:
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / CACHE
            path.write_bytes(raw)
            path.replace(cache)
    except OSError:
        pass  # Read-only replay libraries are supported too.
    return raw


if __name__ == "__main__":
    sys.stdout.buffer.write(replacement(Path(sys.argv[1]), Path(sys.argv[2])))
