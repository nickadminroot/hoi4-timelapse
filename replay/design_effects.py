"""Date-specific designer estimates. Keep measurements from the save intact."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from statistics import mean

from . import design_tech
from .division_stats import COMBAT
from .rules import _SCRIPT, _fields, _File, _text, _tokens


@dataclass
class Bonus:
    flat: Counter = field(default_factory=Counter)
    factors: Counter = field(default_factory=Counter)
    unit: Counter = field(default_factory=Counter)
    country: Counter = field(default_factory=Counter)
    sources: dict = field(default_factory=dict)

    def add(self, bucket, source, values):
        if values:
            bucket.update(values)
            self.sources.setdefault(source, Counter()).update(values)

    def apply(self, k, base, modules=0):
        # MIO and equipment_bonus share multiply_stats with the fitted modules.
        # The sub-unit receives the resulting model, e.g. an air doctrine
        # improves aircraft with the matching role after the aircraft is built.
        return (
            (base + self.flat[k])
            * max(0, 1 + modules + self.factors[k])
            * max(0, 1 + self.unit[k])
            * max(0, 1 + self.country[k])
        )

    def report(self, keys):
        return {
            src: {k: round(v, 7) for k, v in values.items() if k in keys and v}
            for src, values in self.sources.items()
            if any(k in keys and v for k, v in values.items())
        }


# Bonuses to operating range, speed or AA for the whole force affect
# the model in national service, independently of the designer's modules.
_SERVICE = {
    "air": {
        "air_range_factor": "air_range",
        "air_maximum_speed_factor": "maximum_speed",
    },
    "ship": {
        "navy_max_range_factor": "naval_range",
        "navy_anti_air_attack_factor": "anti_air_attack",
    },
}
_ARMY = {"army_org_factor", "supply_consumption_factor", "army_strength_factor"}
_BATTALION = {
    "max_organisation",
    "max_strength",
    "max_strength_factor",
    "supply_consumption",
    "supply_consumption_factor",
    "combat_width",
    *COMBAT,
}


def _named(text, assigned):
    """A non-instant project reward only applies to variants listing its id."""
    for outer, block in _fields(_tokens(text, _SCRIPT, _File(0, "save"), [])):
        if outer.text != "named_equipment_bonuses":
            continue
        for entry in block.body or []:
            fields = {k.text: v for k, v in _fields(entry.body or [])}
            identifier = _text(fields, "id")
            name = _text(fields, "name")
            if not name or identifier not in assigned:
                continue
            for key, v in fields.items():
                flags = {i.text: j for i, j in _fields(v.body or [])}
                if _text(flags, "instant") not in ("0", "no"):
                    continue
                stats = design_tech._numbers(v.body, {})
                if stats:
                    yield {
                        "source": f"project:{name}:{identifier}",
                        "equipment": {key: stats},
                    }


class Snapshot:
    def __init__(self, rules, equipment, sources, mio):
        self.rules = rules
        self.equipment = equipment
        self.sources = sources
        self.mio = mio
        self.country = Counter()
        for s in sources:
            self.country.update(s.get("country", {}))

    def gear(self, revision, name, kind=None, extra=()):
        bonus = Bonus()
        keys = self.rules.targets(name, self.equipment)
        crew = (
            self.rules.crew(name, self.equipment) if kind in ("air", "ship") else set()
        )
        for s in [*self.sources, *extra]:
            national = {
                stat: s["country"][k]
                for k, stat in _SERVICE.get(kind, {}).items()
                if s.get("country", {}).get(k)
            }
            bonus.add(bonus.country, s["source"], national)
            for key, stats in s.get("equipment", {}).items():
                if key in keys:
                    bonus.add(bonus.factors, s["source"], stats)
            for key, stats in s.get("units", {}).items():
                if key in crew:
                    bonus.add(bonus.unit, s["source"], stats)
        for s in self.mio.get(revision, []):
            bonus.add(bonus.factors, s["source"], s.get("stats"))
            bonus.add(bonus.flat, s["source"], s.get("flat"))
        return bonus

    def battalions(self, base, parts):
        """Resolve category and template-wide support effects before weighting stock."""
        types = Counter(t for _, t in parts)
        groups = {t: self.rules.categories.get(t, {t}) for t in types}
        providers = Counter(k for _, t in parts for k in groups[t])
        sources = [
            *self.sources,
            *(
                {"source": "support:" + t, "battalion_mult": self.rules.links[t]}
                for t in types
                if self.rules.links.get(t)
            ),
        ]
        result = {}
        applied = set()
        for t in types:
            unit = base[t].copy()
            raw = self.rules.units.get(t, {})
            for k in ("max_organisation", "max_strength_factor"):
                if k in raw:
                    unit[k] = raw[k]
            add, scale = Counter(), Counter()
            for s in sources:
                used = False
                for key, stats in s.get("units", {}).items():
                    if key in groups[t]:
                        add.update(stats)
                        used |= bool(stats.keys() & _BATTALION)
                for link in s.get("battalion_mult", ()):
                    count = providers[link["from"]]
                    if count and link["category"] in groups[t]:
                        dest = add if link.get("add") else scale
                        dest.update({k: v * count for k, v in link["stats"].items()})
                        used |= bool(link["stats"].keys() & _BATTALION)
                if used or s.get("country", {}).keys() & _ARMY:
                    applied.add(s["source"])
            for k in _BATTALION:
                if k not in unit and k not in COMBAT and not k.endswith("_factor"):
                    continue
                v = unit.get(k, 0) + add[k]
                if k in COMBAT:
                    # A support battalion's intrinsic penalty and the direct
                    # bonuses are both offsets to 1. Its equipment already
                    # includes upgrades, national design bonuses and the MIO.
                    v = (1 + v) * (1 + scale[k]) - 1
                else:
                    v *= 1 + scale[k]
                unit[k] = v
            if "max_strength" in unit:
                unit["max_strength"] *= 1 + unit.get("max_strength_factor", 0)
            if "max_organisation" in unit:
                for key in groups[t]:
                    k = f"modifier_army_sub_unit_{key}_max_org_factor"
                    if self.country[k]:
                        unit["max_organisation"] *= 1 + self.country[k]
                        applied.update(
                            s["source"] for s in sources if s.get("country", {}).get(k)
                        )
            result[t] = unit
        return result, applied

    def battle(self, parts):
        # General attack/defence modifiers are combat bonuses. Neither an army
        # attack percentage nor an infantry advisor adds to base soft_attack.
        line = [t for kind, t in parts if kind == "line"]
        kinds = set().union(*(self.rules.types.get(t, ()) for t in line))
        groups = set().union(*(self.rules.categories.get(t, ()) for t in line))
        keys = {"army_attack_factor", "army_defence_factor", "breakthrough_factor"}
        for typ in ("infantry", "artillery", "armor", "cavalry"):
            if typ in kinds or "category_line_" + typ in groups:
                keys.update(f"army_{typ}_{k}_factor" for k in ("attack", "defence"))
        if "category_special_forces" in groups:
            keys.update(
                ("special_forces_attack_factor", "special_forces_defence_factor")
            )
        return {k: round(self.country[k], 7) for k in sorted(keys) if self.country[k]}

    def template(self, stats, battalions):
        if stats.get("hp") is not None:
            stats["hp"] = round(
                stats["hp"] * (1 + self.country["army_strength_factor"]), 5
            )
        if stats.get("supply") is not None:
            stats["supply"] = round(
                stats["supply"] * max(0, 1 + self.country["supply_consumption_factor"]),
                5,
            )
        if battalions and all("max_organisation" in b for b in battalions):
            org = mean(b["max_organisation"] for b in battalions)
            stats["maxOrganisation"] = round(
                org * max(0, 1 + self.country["army_org_factor"]), 5
            )


class History:
    """Read each requested snapshot once for all three effect providers."""

    def __init__(self, db, data, profile, selected, divisions, targets):
        from .design_grid import _stock

        self.db = db
        self.profile = profile
        self.data = data
        self.rules = design_tech.Rules(db, data.roots)
        self.divisions = divisions
        self.revisions = defaultdict(lambda: defaultdict(set))
        self.snapshots = {}
        self.providers = None
        self.models = {}
        for s, stage, _, _, frame, _ in selected:
            self.revisions[frame][s["tag"]].add(stage["revision"])
        for frame, entries in divisions.items():
            for tag, stage, units in entries:
                if stage["formation"].get("grid"):
                    self.revisions[frame][tag].update(
                        r
                        for items in _stock(db, frame, units)
                        for r, _ in items
                        if r is not None
                    )
        for frame, rows in self.revisions.items():
            for rev in set().union(*rows.values()):
                if rev not in self.models:
                    name, creator, model, parent = db.execute(
                        "SELECT type,creator,model,parent FROM designs WHERE revision=?",
                        (rev,),
                    ).fetchone()
                    mods = [
                        {"slot": slot, "type": part}
                        for slot, part in db.execute(
                            "SELECT slot,module FROM modules WHERE revision=?", (rev,)
                        )
                    ]
                    self.models[rev] = name, creator, model, parent, mods
                name, creator, *_ = self.models[rev]
                targets[frame].add("equipments/" + name)
                if creator:
                    targets[frame].add(
                        "countries/" + creator + "/production/named_equipment_bonuses"
                    )

    def selectors(self, frame):
        if frame not in self.revisions:
            return {}
        requests = {
            "character_manager/*/character": (3, 100000),
            "doctrine/countries": (8, 65536),
        }
        for tag in self.revisions[frame]:
            requests["countries/" + tag] = (4, 100000)
            requests["countries/" + tag + "/production/named_equipment_bonuses"] = (
                8,
                65536,
            )
        return requests

    def at(self, frame, raw, tokens, parts):
        if frame not in self.revisions:
            return
        if self.providers is None:
            from . import design_country, design_doctrines, design_mio

            self.providers = [
                mod.Effects(self.db, self.data.roots, tokens)
                for mod in (design_country, design_doctrines, design_mio)
            ]
        country, doctrines, teams = self.providers
        for tag, revisions in self.revisions[frame].items():
            records_at_date = [
                *self.rules.at(frame, tag),
                *country.at(frame, tag, raw, parts=parts),
                *doctrines.at(frame, tag, raw, parts=parts),
            ]
            mio = teams.at(frame, tag, raw, revisions, parts=parts)
            self.snapshots[frame, tag] = Snapshot(
                self.rules, self.profile["equipment"], records_at_date, mio
            )

    def gear(self, frame, tag, revision, records, kind=None):
        from .design_equipment import _upgrade_levels, _variant

        snap = self.snapshots.get((frame, tag))
        if not snap or revision not in self.revisions[frame][tag]:
            return Bonus(), {}
        name, creator, model, parent, mods = self.models[revision]
        stage = {"model": model, "creator": creator, "modules": mods}
        text = records.get((frame, "equipments/" + name), "")
        variant = _variant(text, name, stage, parent)
        saved = variant.get("named_equipment_bonuses")
        extra = []
        if saved and saved.body:
            source = records.get(
                (frame, "countries/" + creator + "/production/named_equipment_bonuses"),
                "",
            )
            extra = list(_named(source, {v.text for v in saved.body}))
        return snap.gear(revision, name, kind, extra), _upgrade_levels(variant)

    def update_divisions(self, records):
        from .design_equipment import _values
        from .design_grid import _stats
        from .division_stats import EQUIPMENT
        from .prices import Prices

        for frame, entries in self.divisions.items():
            prices = Prices(self.db, self.profile)
            prices.update(frame, wings=False)
            for tag, stage, units in entries:
                snap = self.snapshots.get((frame, tag))
                if not snap or not stage["formation"].get("grid"):
                    continue
                designs, costs, used = {}, {}, {}
                for rev in self.revisions[frame][tag]:
                    name, _, _, _, mods = self.models[rev]
                    spec = snap.equipment.get(name, {})
                    attrs, _ = self.data.chassis(name)
                    bonus, levels = self.gear(frame, tag, rev, records)
                    values, _, missing = _values(
                        attrs,
                        mods,
                        levels,
                        self.data,
                        bonus,
                        {*EQUIPMENT, "build_cost_ic"},
                    )
                    if not missing.intersection(COMBAT):
                        designs[rev] = (
                            spec.get("archetype") or name,
                            tuple(max(0, values.get(k, 0)) for k in EQUIPMENT),
                        )
                    if spec.get("cost_kind") == "base" and (
                        price := values.get("build_cost_ic")
                    ):
                        costs[rev] = price
                    if applied := bonus.report({*COMBAT, "build_cost_ic"}):
                        used[rev] = applied
                _stats(
                    self.db,
                    self.profile,
                    designs,
                    prices,
                    set(),
                    tag,
                    stage,
                    units,
                    snap,
                    costs,
                )
                if "effects" in stage:
                    stage["effects"]["equipment"] = used
