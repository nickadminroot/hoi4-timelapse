"""Estimate replacement IC from the designs and lines observed so far in a run."""

from collections import defaultdict
from statistics import median

from .forces import is_artillery


def equipment_group(category, kind):
    if category == "aircraft":
        return "air"
    if category in ("tank", "tank_destroyer", "tank_aa"):
        return "armor"
    if is_artillery(category, kind) or "anti_tank" in kind or "anti_air" in kind:
        return "guns"
    if kind.startswith(("motorized_", "mechanized_", "train_", "armored_car_")):
        return "transport"
    if kind.startswith("infantry_equipment"):
        return "infantry"
    if kind.startswith("support_equipment"):
        return "support"
    return "other"


def air_class(role):
    if "fighter" in role:
        return "fighter"
    if "cas" in role:
        return "cas"
    if "bomber" in role:
        return "bomber"
    return "misc_air"


class Prices:
    def __init__(self, db, rules):
        self.db = db
        self.rules = rules.get("equipment", {})
        alternatives = defaultdict(list)
        for name, info in self.rules.items():
            if info.get("cost_kind") == "base" and info.get("cost"):
                alternatives[info.get("archetype", name)].append(info["cost"])
        self.base = {k: median(costs) for k, costs in alternatives.items()}
        self.designs = {
            rev: (name, creator, equipment_group(category, name))
            for rev, name, creator, category in db.execute(
                "SELECT revision,type,creator,category FROM designs"
            )
        }
        self.lines = {}
        self.analogues = defaultdict(dict)
        self.supply = {}
        self.wings = {}
        self.regional = {}
        self.air = db.execute("PRAGMA user_version").fetchone()[0] >= 3
        self.stockpiles = bool(
            db.execute("SELECT 1 FROM sqlite_master WHERE name='stockpiles'").fetchone()
        )

    def update(self, frame, *, wings=True):
        # Model numbers are local to a save. A revision is a particular design,
        # including its modules. Conversions quote a different operation.
        self.models = dict(
            self.db.execute("SELECT model,revision FROM models WHERE frame=?", (frame,))
        )
        current = defaultdict(list)
        for tag, model, cost in self.db.execute(
            """
          SELECT tag,model,cost FROM production WHERE frame=? AND kind='M'
          AND conversion=0 AND repair=0 AND cost>0""",
            (frame,),
        ):
            rev = self.models.get(model)
            if rev in self.designs:
                current[rev, tag].append(cost)
        for (rev, tag), values in current.items():
            kind, creator, _ = self.designs[rev]
            cost = median(values)
            self.lines[rev, tag] = cost
            if tag == creator or (rev, creator) not in self.lines:
                self.lines[rev, None] = self.analogues[kind][rev] = cost
            for family in ("motorized_equipment", "train_equipment"):
                if kind.startswith(family + "_"):
                    self.supply[tag, family] = cost
        if self.air and wings:
            self._wings(frame)

    def price(self, rev, tag):
        """Never use a bare modular chassis as a finished tank or aircraft."""
        if rev not in self.designs:
            return None
        kind, _, _ = self.designs[rev]
        cost = self.lines.get((rev, tag)) or self.lines.get((rev, None))
        if cost:
            return cost
        base = self.rules.get(kind, {})
        if base.get("cost_kind") == "base" and base.get("cost"):
            return base["cost"]
        if peers := self.analogues.get(kind):
            return median(peers.values())
        return self.base.get(base.get("archetype"))

    def logistics(self, tag, resource):
        family = "train_equipment" if resource == "trains" else "motorized_equipment"
        if (tag, family) in self.supply:
            return self.supply[tag, family]
        return self.base.get(family)

    def inventory(self, frame, queue):
        """Replacement cost across units, issued training gear and reserves.
        Sum before rounding. Transfers must cancel even for fractional items.
        """
        # Ground IC, aircraft IC, unpriced items and physical aircraft.
        values = defaultdict(lambda: [0.0, 0.0, 0, 0])

        def include(tag, model, raw, slot):
            rev = self.models.get(model)
            # Wing stock identifies aircraft even without a known design.
            if slot == 1:
                values[tag][3] += raw
            if rev not in self.designs:
                values[tag][2] += raw
                return
            kind, _, group = self.designs[rev]
            if slot is None:
                if kind.startswith(("convoy_", "ship_hull_", "submarine_")):
                    return
                slot = 1 if group == "air" else 0
                if slot == 1:
                    values[tag][3] += raw
            price = self.price(rev, tag)
            if price:
                values[tag][slot] += price * raw
            else:
                values[tag][2] += raw

        for tag, kind, model, qty in self.db.execute(
            """
            SELECT u.tag,u.kind,s.model,sum(s.amount_raw)
            FROM units u JOIN stock s USING(frame,kind,unit)
            WHERE u.frame=? AND u.kind IN ('D','W') AND s.amount_raw>0
            GROUP BY u.tag,u.kind,s.model""",
            (frame,),
        ):
            include(tag, model, qty, 1 if kind == "W" else 0)
        for tag, model, qty in queue:
            if qty > 0:
                include(tag, model, qty, 0)
        if self.stockpiles:
            for tag, model, qty in self.db.execute(
                "SELECT tag,model,amount_raw FROM stockpiles WHERE frame=? AND amount_raw>0",
                (frame,),
            ):
                include(tag, model, qty, None)
        return values

    def _wings(self, frame):
        totals = defaultdict(float)
        counts = defaultdict(int)
        for tag, zone, role, model, n in self.db.execute(
            """
          SELECT u.tag,a.region,u.role,s.model,s.amount_raw FROM units u
          JOIN stock s USING(frame,kind,unit)
          LEFT JOIN air_missions a USING(frame,tag,unit)
          WHERE u.frame=? AND u.kind='W' AND s.amount_raw>0""",
            (frame,),
        ):
            cost = self.price(self.models.get(model), tag)
            if not cost:
                continue
            # Unassigned aircraft are useful for the national mean only.
            kind = air_class(role or "")
            keys = [(tag, None, kind), (None, None, kind)]
            if zone:
                keys.append((tag, zone, kind))
            for key in keys:
                counts[key] += n
                totals[key] += n * cost
        # The last wing can disappear in the interval that reports its losses.
        self.regional = {key: totals[key] / count for key, count in counts.items()}
        self.wings.update(self.regional)

    def aircraft(self, tag, zone, kind):
        for t, z in [(tag, zone), (tag, None), (None, None)]:
            if price := self.wings.get((t, z, kind)):
                return price
        return None
