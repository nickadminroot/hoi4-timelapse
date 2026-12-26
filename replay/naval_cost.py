"""Naval replacement IC from recorded designs, dockyard lines and sinking logs."""

import gzip
import json
import sys
from bisect import bisect_left
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median

from .camps import month_end
from .clashes import _branches
from .core import packed, snapshot

SHIPS = (
    "carrier",
    "battleship",
    "battle_cruiser",
    "heavy_cruiser",
    "light_cruiser",
    "cruiser",
    "destroyer",
    "submarine",
)


def ship_class(kind, modules, profile):
    """A ship in a queue may not yet have a saved unit definition."""
    if (
        kind.startswith("convoy_")
        or profile.get("archetype") == "convoy"
        or profile.get("role") == "convoy"
    ):
        return "convoy"
    for name in SHIPS:
        if kind == name or kind.startswith(name + "_"):
            return name
    if not kind.startswith("ship_hull_"):
        return "other"
    if "submarine" in kind:
        return "submarine"
    if "carrier" in kind:
        return "carrier"
    if "cruiser" in kind:
        if any(
            m.startswith(("ship_medium_battery_", "ship_heavy_battery_"))
            for m in modules
        ):
            return "heavy_cruiser"
        if any(m.startswith("ship_light_medium_battery_") for m in modules):
            return "light_cruiser"
        return "cruiser"
    if "heavy" in kind or "dreadnought" in kind:
        return (
            "battle_cruiser"
            if any(m.startswith("ship_armor_bc_") for m in modules)
            else "battleship"
        )
    if kind.startswith("ship_hull_light_"):
        return "destroyer"
    return "other"


def design_cost(hull, modules, parts):
    base = hull.get("cost")
    if not base or base <= 0:
        return None
    if hull.get("cost_kind") == "base":
        return base
    # A bare modular hull is not the cost of replacing a finished ship.
    if hull.get("cost_kind") != "frame" or not modules:
        return None
    factor = 1.0
    for key in modules:  # once per fitted slot, including duplicate batteries
        if key not in parts:
            return None
        part = parts[key]
        base += part.get("add_stats", {}).get("build_cost_ic", 0)
        factor += part.get("multiply_stats", {}).get("build_cost_ic", 0)
    return base * factor if base * factor > 0 else None


class Navy:
    def __init__(self, db, root):
        self.db = db
        self.tables = {
            name
            for (name,) in db.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        try:
            with gzip.open(root / "rules.gz") as stream:
                rules = json.load(stream)
        except (OSError, EOFError, ValueError):
            rules = {}
        equipment = rules.get("equipment", {})
        parts = rules.get("equipment_modules", {})
        # Neither the recorded transport pool nor its losses specify a model.
        # Use a national quote when possible, otherwise a unique profile price.
        costs = {
            info["cost"]
            for kind, info in equipment.items()
            if not info.get("is_archetype")
            and info.get("cost_kind") == "base"
            and (info.get("cost") or 0) > 0
            and ship_class(kind, (), info) == "convoy"
        }
        self.convoy = next(iter(costs)) if len(costs) == 1 else None
        self.types, self.base, self.creator = {}, {}, {}
        modules = defaultdict(list)
        if "modules" in self.tables:
            for rev, module in db.execute("SELECT revision,module FROM modules"):
                if module and module not in ("none", "empty"):
                    modules[rev].append(module)
        if "designs" in self.tables:
            for rev, kind, creator in db.execute(
                "SELECT revision,type,creator FROM designs"
            ):
                info = equipment.get(kind, {})
                self.types[rev] = ship_class(kind or "", modules[rev], info)
                self.base[rev] = design_cost(info, modules[rev], parts)
                self.creator[rev] = creator
        self.models = (
            "models"
            if "models" in self.tables
            else "(SELECT NULL frame, NULL model, NULL revision)"
        )
        self.pool = any(
            row[1] == "convoys" for row in db.execute("PRAGMA table_info(metrics)")
        ) and bool(
            db.execute(
                "SELECT 1 FROM metrics WHERE scope='country' AND convoys IS NOT NULL LIMIT 1"
            ).fetchone()
        )

    def observe_classes(self, frame, first):
        # Some cruisers use an unexpected main battery. Prefer a class already
        # observed for the same design over a prediction from its hull.
        if "ships" not in self.tables:
            return
        source = "ships"
        if not first:
            if "ship_changes" not in self.tables:
                return
            source = "ship_changes JOIN ships USING(frame,ship,model)"
        for rev, kind in self.db.execute(
            f"""SELECT revision,definition FROM {source}
            LEFT JOIN {self.models} USING(frame,model) WHERE frame=?""",
            (frame,),
        ):
            if rev is not None and kind in SHIPS:
                self.classes[rev] = kind

    def losses(self, frames, hours):
        # Journal entries can expire and reappear. Keep the peak multiplicity,
        # including entries already present on the first save of this branch.
        events = defaultdict(list)
        peak = Counter()
        for i, frame in enumerate(frames):
            if "sunk_ships" in self.tables:
                ships = defaultdict(list)
                for (
                    rev,
                    tag,
                    definition,
                    hour,
                    name,
                    province,
                    battle,
                ) in self.db.execute(
                    f"""SELECT revision,tag,definition,hours,name,province,battle
                    FROM sunk_ships LEFT JOIN {self.models} USING(frame,model)
                    WHERE frame=?""",
                    (frame,),
                ):
                    # Model IDs are local to a save. An old entry can be
                    # renumbered or gain killer details on a later snapshot.
                    ships[tag, definition, hour, name, province, battle].append(rev)
                for key, revisions in ships.items():
                    tag, definition, hour, *_ = key
                    seen = peak[key]
                    if len(revisions) <= seen:
                        continue
                    peak[key] = len(revisions)
                    hour = hour or hours[i]
                    if not i or hour <= hours[0] or hour > hours[i]:
                        continue
                    end = frames[bisect_left(hours, hour, 1, i + 1)]
                    for rev in revisions[seen:]:
                        events[end].append((tag, rev, definition, 1, hour))
            if "sunk_convoys" in self.tables:
                for tag, killer, month, count in self.db.execute(
                    """
                    SELECT owner,killer,month,sum(convoys) FROM sunk_convoys
                    WHERE frame=? GROUP BY owner,killer,month""",
                    (frame,),
                ):
                    key = (tag, killer, month)
                    delta = count - peak[key]
                    if delta <= 0:
                        continue
                    peak[key] = count
                    hour = min(hours[i], month_end(month) or hours[i])
                    if not i or hour <= hours[0]:
                        continue
                    end = frames[bisect_left(hours, hour, 1, i + 1)]
                    events[end].append((tag, None, "convoy", delta, hour))
        return events

    def rates(self, frame):
        prices = defaultdict(list)
        rates = Counter()
        if "production" not in self.tables:
            return rates
        for tag, rev, rate, price, repair, conversion in self.db.execute(
            f"""
            SELECT tag,revision,speed,cost,repair,conversion
            FROM production LEFT JOIN {self.models} USING(frame,model)
            WHERE frame=? AND kind='N'""",
            (frame,),
        ):
            kind = self.classes.get(rev, "other")
            task = "repairs" if repair else "refits" if conversion else "output"
            if rate is None or rate < 0:
                rates[tag, task, None] = None
            elif rate > 0:
                rates[tag, task, kind] += rate
            if task == "output" and rev is not None and price and price > 0:
                prices[rev, tag].append(price)
                prices[rev, None].append(price)
                if kind == "convoy":
                    prices[None, tag].append(price)
        self.quotes.update({key: median(values) for key, values in prices.items()})
        return rates

    def value(self, tag, rev, definition, qty, hour):
        if definition == "convoy":
            kind = definition
            cost = self.quotes.get((None, tag), self.convoy)
        else:
            kind = definition if definition in SHIPS else self.classes.get(rev, "other")
            cost = (
                None
                if rev is None
                else (
                    self.quotes.get((rev, tag))
                    or self.quotes.get((rev, self.creator.get(rev)))
                    or self.quotes.get((rev, None))
                    or self.base.get(rev)
                )
            )
        return tag, kind, qty, cost * qty if cost else None, hour

    def inventory(self, frame):
        if "ships" in self.tables:
            # Group before joining to resolve a design once per local model.
            for tag, rev, definition, qty in self.db.execute(
                f"""
                SELECT tag,revision,definition,qty FROM (
                    SELECT frame,tag,model,definition,count(*) qty FROM ships
                    WHERE frame=? GROUP BY model,tag,definition
                ) LEFT JOIN {self.models} USING(frame,model)""",
                (frame,),
            ):
                yield self.value(tag, rev, definition, qty, None)
        if self.pool:
            for tag, qty in self.db.execute(
                """
                SELECT code,convoys FROM metrics
                WHERE frame=? AND scope='country' AND convoys>0""",
                (frame,),
            ):
                yield self.value(tag, None, "convoy", qty, None)

    def branch(self, frames, hours, *, final_only=False):
        self.quotes = {}
        self.classes = self.types.copy()
        losses = self.losses(frames, hours)
        for frame in frames:
            self.observe_classes(frame, frame == frames[0])
            rates = self.rates(frame)
            assets = (
                self.inventory(frame) if not final_only or frame == frames[-1] else ()
            )
            lost = [self.value(*event) for event in losses.get(frame, ())]
            yield frame, rates, assets, lost


def ledger(db, root):
    navy = Navy(db, root)
    data = {
        "ships": "ships" in navy.tables,
        "convoys": navy.pool,
        "lost": "sunk_ships" in navy.tables,
        "convoyLost": "sunk_convoys" in navy.tables,
        "assets": [],
        "countries": [],
        "starts": [],
    }
    sides = {
        (i, tag): side
        for i, tag, side in db.execute(
            "SELECT frame,tag,side FROM countries WHERE side!=tag"
        )
    }
    for frames, hours in _branches(db):
        data["starts"].append(frames[0])
        for frame, _, assets, lost in navy.branch(frames, hours):
            values = defaultdict(lambda: [0, 0, 0, 0])
            for tag, kind, qty, cost, _ in assets:
                index = 2 if kind == "convoy" else 0
                values[tag][index + (cost is None)] += qty if cost is None else cost
            for tag, stock in values.items():
                data["assets"].append(
                    [frame, tag, sides.get((frame, tag), tag), *stock]
                )
            changes = defaultdict(Counter)
            for tag, kind, qty, cost, _ in lost:
                key = "convoy" if kind == "convoy" else "naval"
                # Count each hull with its ledger debit, even when its price is missing.
                if key == "naval":
                    changes[tag]["ship_count"] += qty
                if cost is None:
                    changes[tag]["unpriced_" + key] += qty
                else:
                    changes[tag][key] += cost
            for tag, amounts in changes.items():
                data["countries"].append(
                    [frame, tag, sides.get((frame, tag), tag), amounts]
                )
    return data


def naval_cost(root: Path, database: Path):
    with snapshot(database) as db:
        return gzip.compress(packed(ledger(db, root)), compresslevel=4)


if __name__ == "__main__":
    sys.stdout.buffer.write(naval_cost(Path(sys.argv[1]), Path(sys.argv[2])))
