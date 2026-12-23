"""Resolve completed research and unit targets against the selected playset."""

from collections import Counter, defaultdict

from . import rules
from .rules import _fields, _number, _text


def _items(t):
    return [v.text for v in t.body] if t.body is not None else [t.text]


def _numbers(body, constants):
    stats = Counter()
    for k, v in _fields(body):
        n = _number(constants.get(v.text, v.text))
        if n is not None and k.text not in ("instant", "add", "display_as_percentage"):
            stats[k.text] += n
    return stats


def _links(unit, body, constants):
    # Support companies can give stats to other battalions of the same
    # template. The target and the provider are two independent conditions.
    for k, v in _fields(body):
        if k.text != "battalion_mult" or not v.body:
            continue
        flags = {a.text: b for a, b in _fields(v.body)}
        target = _text(flags, "category")
        if target and (stats := _numbers(v.body, constants)):
            yield {
                "from": unit,
                "category": target,
                "add": _text(flags, "add") == "yes",
                "stats": stats,
            }


def _scripts(roots):
    folders = {"common/units", "common/equipment_groups", "common/technologies"}
    layers = [rules._metadata(root, i, []) for i, root in enumerate(roots)]
    _, files = rules._files(roots, layers)
    for path, f in sorted(files.items()):
        parent = path.rpartition("/")[0]
        if parent not in folders or not path.lower().endswith(".txt"):
            continue
        text = (roots[f.layer] / path).read_text("utf-8-sig", errors="replace")
        constants = {}
        for key, v in _fields(rules._tokens(text, rules._SCRIPT, f, [])):
            if key.text.startswith("@"):
                constants[key.text] = v.text
            elif parent == "common/equipment_groups":
                yield parent, key.text, v.body or [], constants
            elif key.text in ("technologies", "sub_units"):
                for name, values in _fields(v.body or []):
                    if name.text.startswith("@"):
                        constants[name.text] = values.text
                    elif values.body is not None:
                        yield parent, name.text, values.body, constants


class Rules:
    def __init__(self, db, roots):
        self.db = db
        self.units = {}
        self.categories = {}
        self.links = {}
        self.groups = {}
        self.types = {}
        self.needs = {}
        tech = {}
        for folder, name, body, constants in _scripts(roots):
            fields = {k.text: v for k, v in _fields(body)}
            if folder == "common/units":
                self.units[name] = _numbers(body, constants)
                self.categories[name] = {
                    name,
                    *(_items(fields["categories"]) if "categories" in fields else ()),
                }
                self.types[name] = (
                    set(_items(fields["type"])) if "type" in fields else set()
                )
                self.needs[name] = (
                    set(_numbers(fields["need"].body or [], constants))
                    if "need" in fields
                    else set()
                )
                self.links[name] = list(_links(name, body, constants))
            elif folder == "common/equipment_groups":
                self.groups[name] = {
                    t
                    for k, v in _fields(body)
                    if k.text == "equipment_type"
                    for t in _items(v)
                }
            else:
                tech[name] = body, constants.copy()
        selectors = set().union(*self.categories.values())
        self.research = {}
        for name, (body, constants) in tech.items():
            units, gear = defaultdict(Counter), defaultdict(Counter)
            links = []
            for k, v in _fields(body):
                if k.text in selectors and v.body:
                    if stats := _numbers(v.body, constants):
                        units[k.text].update(stats)
                    links.extend(_links(k.text, v.body, constants))
                elif k.text == "equipment_bonus":
                    for a, b in _fields(v.body or []):
                        flags = {i.text: j for i, j in _fields(b.body or [])}
                        if _text(flags, "instant") == "yes":
                            gear[a.text].update(_numbers(b.body or [], constants))
            country = {
                k: v
                for k, v in _numbers(body, constants).items()
                if k.endswith("_factor")
            }
            if any((units, gear, links, country)):
                self.research[name] = {
                    "source": "tech:" + name,
                    "units": dict(units),
                    "equipment": dict(gear),
                    "battalion_mult": links,
                    "country": country,
                }

    def at(self, frame, tag):
        # Only completed items from this exact snapshot. Do not search by
        # year, advance active slots, or take the union across game branches.
        rows = self.db.execute(
            """SELECT t.technology FROM nations n JOIN tech_sets t
            ON t.revision=n.tech_revision WHERE n.frame=? AND n.tag=? AND t.level>0""",
            (frame, tag),
        )
        return [self.research[k] for (k,) in rows if k in self.research]

    def targets(self, name, equipment):
        spec = equipment.get(name, {})
        keys = {name, *spec.get("roles", ())}
        if arch := spec.get("archetype"):
            keys.add(arch)
        # A duplicate archetype (e.g. a heavy fighter) can inherit effects
        # targeting the original frame, but keeps its own unit role.
        if (source := spec.get("duplicate_of")) and (
            original := equipment.get(source, {}).get("archetype")
        ):
            keys.add(original)
        return keys | {g for g, members in self.groups.items() if keys & members}

    def crew(self, name, equipment):
        # The Navy and Air Force also have bonuses scoped to sub-units. A
        # cruiser hull alone is ambiguous, so check the profile's type too.
        spec = equipment.get(name, {})
        arch, roles = spec.get("archetype"), set(spec.get("roles", ()))
        matches = [u for u, need in self.needs.items() if arch in need]
        if len(matches) > 1:
            matches = [u for u in matches if self.types[u] & roles]
        return self.categories[matches[0]] if len(matches) == 1 else set()
