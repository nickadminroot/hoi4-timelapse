"""Read the designer's slot declarations, GUI positions and static modifiers."""

import re
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from . import rules
from .rules import _SCRIPT, _fields, _number, _text, _tokens

_GUI = {
    "tank": "interface/tank_designer_view.gui",
    "air": "interface/plane_designer_view.gui",
    "ship": "interface/equipmentdesignerview.gui",
}
_UPGRADES = "common/units/equipment/upgrades"
_POSITION = re.compile(r"pos_(fixed|custom)_module_slot_window_(\d+)")


def _positions(file, text):
    # The GUI numbers fixed and custom windows separately. Resolve literal
    # coordinates and scoped constants only. Never infer a grid from slot names.
    points = {}

    def visit(tokens, constants):
        constants = constants.copy()
        for key, value in _fields(tokens):
            if key.text.startswith("@"):
                constants[key.text] = constants.get(value.text, value.text)
            elif key.text.lower() == "positiontype":
                spec = {k.text: v for k, v in _fields(value.body or [])}
                match = _POSITION.fullmatch(_text(spec, "name"))
                if not match or "position" not in spec:
                    continue
                xy = {
                    k.text: _number(constants.get(v.text, v.text))
                    for k, v in _fields(spec["position"].body or [])
                }
                idx = (match[1], int(match[2]))
                if idx in points or xy.get("x") is None or xy.get("y") is None:
                    raise ValueError("Unknown or ambiguous designer position")
                points[idx] = xy["x"], xy["y"]
            elif value.body:
                visit(value.body, constants)

    try:
        visit(_tokens(text, _SCRIPT, file, []), {})
    except ValueError:
        return {}
    xs = sorted({x for x, y in points.values()})
    ys = sorted({y for x, y in points.values()})
    return {key: (ys.index(y), xs.index(x)) for key, (x, y) in points.items()}


def _gui(roots, layers, path, imported):
    file = None
    for root, layer in zip(roots, layers):
        if "interface" in layer["replace_path"]:
            file = None
        if (root / path).is_file():
            file = rules._File(layer["layer"], path)
    if file:
        source = roots[file.layer] / path
        # The legacy fingerprint excludes GUI resources. A newer live GUI is
        # positive evidence that its historical layout cannot be established.
        if imported and source.stat().st_mtime > imported:
            return {}
        text = source.read_text("utf-8-sig", errors="replace")
        return _positions(file, text)
    return {}


def _slots(token, inherited):
    # common/units/equipment/_documentation.md defines whole-block inheritance,
    # per-slot inheritance and aliases to *earlier* slots within the same block.
    if not token:
        return {}
    if token.text == "inherit":
        return inherited
    result = {}
    for slot, spec in _fields(token.body or []):
        key = slot.text
        if spec.text == "inherit":
            required = inherited.get(key)
        elif spec.body is None:
            required = result.get(spec.text)
        else:
            flags = {k.text: v.text for k, v in _fields(spec.body)}
            required = {"yes": True, "no": False}.get(flags.get("required"))
        if required is None or key in result:
            return {}
        result[key] = required
    return result


def matches(slots, modules):
    fitted = {m["slot"] for m in modules}
    required = {s for s, needed in slots.items() if needed}
    return len(fitted) == len(modules) and required <= fitted <= slots.keys()


def layout(slots, positions, modules, label):
    fitted = {m["slot"]: m for m in modules}
    if not matches(slots, modules):
        return []
    indices = {"fixed": 0, "custom": 0}
    cells = {}
    for slot, required in slots.items():
        group = "fixed" if slot.startswith("fixed_") else "custom"
        pos = positions.get((group, indices[group]))
        if not pos or pos in cells:
            return []
        indices[group] += 1
        mod = fitted.get(slot, {})
        cells[pos] = {
            "slot": slot,
            "slotLabel": mod.get("slotLabel") or label(slot),
            "row": pos[0],
            "col": pos[1],
            "required": required,
            "type": mod.get("type"),
            "label": mod.get("label"),
        }
    return [cells[key] for key in sorted(cells)]


def _modifiers(file, text, group):
    constants = {}
    for name, block in _fields(_tokens(text, _SCRIPT, file, [])):
        if name.text.startswith("@"):
            constants[name.text] = block.text
        if name.text != group:
            continue
        for key, spec in _fields(block.body or []):
            if spec.body is None:
                continue
            changes = {}
            for k, value in _fields(spec.body):
                if k.text in ("add_stats", "multiply_stats", "add_average_stats"):
                    changes[k.text] = {
                        a.text: _number(constants.get(v.text, v.text))
                        for a, v in _fields(value.body or [])
                    }
                elif (
                    group == "upgrades" or k.text in ("gfx", "category")
                ) and value.body is None:
                    changes[k.text] = value.text
            yield key.text, changes


@dataclass
class Profile:
    models: dict = field(default_factory=dict)
    modules: dict = field(default_factory=dict)
    upgrades: dict = field(default_factory=dict)
    positions: dict = field(default_factory=dict)
    roots: tuple = ()
    tokens: Path | None = None

    def chassis(self, key):
        if key not in self.models:
            return {}, {}
        own = self.models[key].fields
        base = self.models.get(_text(own, "archetype"))
        if not base and _text(own, "archetype"):
            return {}, {}
        parent = base.fields if base else {}
        inherited = _slots(parent.get("module_slots"), {})
        return parent | own, _slots(own.get("module_slots"), inherited)


def _load(roots, expected, kinds, tokens=None, imported=None):
    layers = [rules._metadata(root, i, []) for i, root in enumerate(roots)]
    vanilla, files = rules._files(roots, layers)
    scripts, fingerprint = rules._read(roots, layers, vanilla, files)
    if not expected or expected != fingerprint:
        raise ValueError("Equipment profile changed")
    data = Profile(roots=tuple(roots), tokens=tokens)
    for path, file in sorted(files.items()):
        if rules._kind(path) == rules._EQUIPMENT:
            rules._equipment(file, scripts[file], data.models, [])
        elif rules._formation(path) == "equipment_modules":
            data.modules.update(_modifiers(file, scripts[file], "equipment_modules"))
        elif path.rpartition("/")[0] == _UPGRADES and path.endswith(".txt"):
            text = (roots[file.layer] / path).read_text("utf-8-sig", errors="replace")
            data.upgrades.update(_modifiers(file, text, "upgrades"))
    data.positions = {k: _gui(roots, layers, _GUI[k], imported) for k in kinds}
    return data


def profile(root, meta, kinds, temp):
    from .library import profile_paths
    from .profiles import unpack

    try:
        game, mods = profile_paths(meta)
        created = meta.get("created")
        imported = datetime.fromisoformat(created).timestamp() if created else None
        return _load([game, *mods], meta.get("fingerprint"), kinds, imported=imported)
    except (OSError, ValueError):
        pass
    # New imports pin a subset under a separate fingerprint. Older subsets do
    # not include interface/*.gui or upgrades. Do not mix in newer live files.
    if meta.get("profileArchives") and meta.get("profileFingerprint"):
        game, mods, tokens = unpack(root, meta, temp)
        return _load([game, *mods], meta["profileFingerprint"], kinds, tokens)
    return Profile()
