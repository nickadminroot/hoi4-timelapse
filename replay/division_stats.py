"""Base land stats from effective battalions and the gear actually present.

This is a static estimate. Combat, tech, country, leader and terrain bonuses
are deliberately excluded. Stocks are quantities, never attack per rifle.
"""

from collections import defaultdict
from functools import lru_cache

CURRENT = ["organisation", "strength", "unit_fuel"]
COMBAT = ("soft_attack", "hard_attack", "defense", "breakthrough", "air_attack")
EQUIPMENT = (*COMBAT, "fuel_consumption", "hardness")
BASE = [
    *COMBAT,
    "fuel_demand",
    "hardness_sum",
    "line_battalions",
    "mobile_battalions",
    "combat_width",
    "supply_demand",
    "suppression",
]


def _design(profile, name, modules):
    item = profile["equipment"].get(name)
    if not item:
        return None
    stats = item["stats"]
    components = [profile["equipment_modules"].get(module, {}) for module in modules]

    def stat(k):
        flat = stats.get(k, 0) + sum(
            m.get("add_stats", {}).get(k, 0) for m in components
        )
        factor = 1 + sum(m.get("multiply_stats", {}).get(k, 0) for m in components)
        return max(0, flat * factor)

    return (item.get("archetype") or name, tuple(map(stat, EQUIPMENT)))


def _template(units, battalions, fuel):
    factors = defaultdict(lambda: [0] * (1 + len(EQUIPMENT)))
    width = supply = suppression = line = mobile = 0
    supply_factor = fuel_factor = 1
    for kind, typ in battalions:
        unit = units.get(typ, {})
        width += unit.get("combat_width", 0)
        supply += unit.get("supply_consumption", 0)
        suppression += unit.get("suppression", 0)
        supply_factor += unit.get("supply_consumption_factor", 0)
        fuel_factor += unit.get("fuel_consumption_factor", 0)
        need = unit.get("need", {})
        if kind == "line":
            line += 1
            mobile += any(
                any(s in t for s in ("motorized", "mechanized", "tank", "armored_car"))
                for t in need
            )
        for archetype, count in need.items():
            if count <= 0:
                continue
            weights = factors[archetype]
            weights[0] += count
            for j, key in enumerate(COMBAT, 1):
                weights[j] += max(0, 1 + unit.get(key, 0))
            weights[-2] += unit.get("own_equipment_fuel_consumption_mult", 1)
            weights[-1] += int(kind == "line")
    for weights in factors.values():
        weights[-2] *= fuel * max(0, fuel_factor)
    return factors, (line, mobile, width, supply * max(0, supply_factor), suppression)


class DivisionStats:
    def __init__(self, db, profile):
        self.keys = CURRENT.copy()
        if not profile or not profile.get("sub_units"):
            return
        self.keys.extend(BASE)
        defines = profile["defines"]

        def factor(key):
            return defines.get("NDefines.NMilitary." + key, {}).get("value", 1)

        # Nominal 24 h in combat, stationary. Actual activity is not logged hourly.
        fuel = 24 * factor("ARMY_FUEL_COST_MULT") * factor("ARMY_COMBAT_FUEL_MULT")
        modules = defaultdict(list)
        for rev, name in db.execute("SELECT revision,module FROM modules"):
            modules[rev].append(name)
        self.designs = {
            rev: _design(profile, name, modules[rev])
            for rev, name in db.execute("SELECT revision,type FROM designs")
        }
        battalions = defaultdict(list)
        for rev, kind, typ in db.execute("SELECT revision,kind,type FROM battalions"):
            battalions[rev].append((kind, typ))
        self.templates = {
            rev: _template(profile["sub_units"], units, fuel)
            for rev, units in battalions.items()
        }
        # Division loadouts repeat over hundreds of daily saves. Cache per campaign.
        self.calculate = lru_cache(maxsize=16384)(self._calculate)

    def _calculate(self, template, stock):
        if template not in self.templates:
            return (0,) * len(BASE)
        factors, direct = self.templates[template]
        score = [0.0] * len(EQUIPMENT)
        counts = defaultdict(int)
        for rev, amount in stock:
            design = self.designs.get(rev)
            if design:
                counts[design[0]] += amount
        for rev, amount in stock:
            design = self.designs.get(rev)
            if not design or design[0] not in factors:
                continue
            archetype, stats = design
            weights = factors[archetype]
            # Split mixed models in proportion to actual quantities. Shortages
            # reduce stats. Excess or captured equipment cannot exceed the need.
            share = amount / max(weights[0] * 100000, counts[archetype])
            for j, stat in enumerate(stats):
                score[j] += stat * weights[j + 1] * share
        score[-1] = min(score[-1], direct[0])
        return tuple(round(v * 100000) for v in (*score, *direct))

    def begin(self, db, frame):
        if len(self.keys) > len(CURRENT):
            self.frame_templates = dict(
                db.execute(
                    "SELECT template,revision FROM division_templates WHERE frame=?",
                    (frame,),
                )
            )
            self.stock = defaultdict(list)

    def add(self, unit, revision, amount):
        if len(self.keys) > len(CURRENT) and amount > 0:
            self.stock[unit].append((revision, amount))

    def values(self, unit, template, org, strength, fuel):
        result = [round((v or 0) * 100000) for v in (org, strength, fuel)]
        if len(self.keys) > len(CURRENT):
            result.extend(
                self.calculate(
                    self.frame_templates.get(template), tuple(self.stock.get(unit, ()))
                )
            )
        return result
