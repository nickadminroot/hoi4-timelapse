"""Read HOI4 balance from an ordered local playset. No game code is executed."""

import hashlib
import json
import math
import operator
import re
from collections import ChainMap
from fnmatch import fnmatchcase
from pathlib import Path
from typing import NamedTuple


class _File(NamedTuple):
    layer: int
    source: str

    def at(self, line: int) -> dict:
        return {"layer": self.layer, "source": self.source, "line": line}

    def label(self, line: int) -> str:
        return f"Слой {self.layer}, {self.source}:{line}"


class _Token(NamedTuple):
    text: str
    line: int
    body: list["_Token"] | None = None


# Group braces before interpreting assignments. Braces and comment markers in
# quoted strings never affect nesting. Keep repeated fields (e.g. replace_path).
_SCRIPT = re.compile(r'(?P<skip>\s+|\#[^\n]*)|"(?:[^"\\]|\\.)*"|[^\s{}=<>#"]+|.')
_NUMBER = r"(?:0[xX][a-fA-F0-9]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)"
_LUA = re.compile(
    r"(?P<skip>\s+|--\[(?P<level>=*)\[.*?(?:\](?P=level)\]|\Z)|--[^\n]*"
    # The game ships two additional tables, followed by this exact merge idiom.
    r"|for\s+k\s*,\s*v\s+in\s+pairs\(\s*NDefines_(?:Graphics|CareerProfile)\s*\)"
    r"\s+do\s+NDefines\[k\]\s*=\s*v\s+end\b)"
    r"""|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[(?P<q>=*)\[.*?(?:\](?P=q)\]|\Z)"""
    r"""|[a-zA-Z_]\w*(?:(?:[ \t]*\.[ \t]*\w+)|(?:\[\s*(?:"\w+"|'\w+'|\d+)\s*\]))*"""
    r"""|\[\s*(?:"\w+"|'\w+'|\d+)\s*\]"""
    rf"|{_NUMBER}|.",
    re.DOTALL,
)


def _tokens(text, syntax, file, warnings):
    tokens = []
    stack = []
    line = 1
    for match in syntax.finditer(text):
        word = match[0]
        start = line
        line += word.count("\n")
        if match["skip"] is not None:
            continue
        if word == "{" or (syntax is _LUA and word == "("):
            if len(stack) >= 64:
                warnings.append(
                    f"{file.label(start)}: превышена глубина вложенности, файл пропущен."
                )
                return []
            stack.append(tokens)
            tokens.append(_Token(word, start, []))
            tokens = tokens[-1].body
        elif word == "}" or (syntax is _LUA and word == ")"):
            if not stack or stack[-1][-1].text != ("{" if word == "}" else "("):
                warnings.append(f"{file.label(start)}: лишняя скобка, файл пропущен.")
                return []
            tokens = stack.pop()
        elif syntax is _SCRIPT and word.startswith('"'):
            tokens.append(_Token(word[1:-1], start))
        else:
            tokens.append(_Token(word, start))
    if stack:
        warnings.append(f"{file.label(line)}: незакрытая скобка, файл пропущен.")
        return []
    return tokens


def _fields(tokens):
    i = 0
    while i + 2 < len(tokens):
        if tokens[i + 1].text == "=":
            yield tokens[i], tokens[i + 2]
            i += 3
        else:
            i += 1


def _metadata(root, layer, warnings):
    if not root.is_dir():
        raise NotADirectoryError(f"Слой {layer}: нет каталога {root}")
    if not layer:
        path = root / "launcher-settings.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
            version = data.get("rawVersion") or data["version"]
        except (FileNotFoundError, ValueError, KeyError, AttributeError):
            warnings.append(
                "Не удалось прочитать версию игры из launcher-settings.json."
            )
            version = ""
        return {
            "layer": 0,
            "name": "Hearts of Iron IV",
            "version": str(version),
            "replace_path": [],
        }

    file = _File(layer, "descriptor.mod")
    path = root / file.source
    info = {"layer": layer, "name": root.name, "version": "", "replace_path": []}
    if not path.is_file():
        warnings.append(
            f"Слой {layer}: нет descriptor.mod, неизвестны версия и replace_path."
        )
        return info
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    for key, value in _fields(_tokens(text, _SCRIPT, file, warnings)):
        if key.text == "replace_path":
            folder = value.text.replace("\\", "/").strip("/")
            if folder and folder not in info["replace_path"]:
                info["replace_path"].append(folder)
        elif key.text in ("version", "name", "supported_version", "remote_file_id"):
            info[key.text] = value.text
        elif key.text == "archive":
            warnings.append(
                f"{file.label(key.line)}: архивы модов не читаются, нужна распакованная папка."
            )
    return info


def workshop(game: Path) -> list[dict]:
    """Suggest installed HOI4 mods from this Steam library only, in no load order."""
    if (
        game.parent.name.lower() != "common"
        or game.parent.parent.name.lower() != "steamapps"
    ):
        return []
    content = game.parent.parent / "workshop" / "content" / "394360"
    entries = []
    if content.is_dir():
        for path in content.iterdir():
            if not path.name.isdigit():
                continue
            try:
                descriptor = path / "descriptor.mod"
                if descriptor.is_file() and descriptor.stat().st_size < 1_048_576:
                    info = _metadata(path, 1, [])
                    entries.append(
                        {
                            k: info.get(k, "")
                            for k in ("name", "version", "supported_version")
                        }
                        | {"path": str(path), "id": path.name}
                    )
            except (ValueError, OSError):
                continue
    return sorted(entries, key=lambda item: item["name"].casefold())


# See https://hoi4.paradoxwikis.com/Modding#replace_path . Replacement applies
# to files directly in the named directory, not to its subdirectories.
_SUFFIXES = {
    "map": (".bmp", ".csv", ".map", ".txt"),
    "history/states": (".txt",),
    "history/countries": (".txt",),
    "gfx/flags": (".tga",),
    "common": (".lua", ".txt", ".csv", ".json"),
    "localisation": (".yml", ".yaml"),
}
_DEFINES = "common/defines"
_EQUIPMENT = "common/units/equipment"
_FORMATIONS = {
    "common/units": "sub_units",
    _EQUIPMENT + "/modules": "equipment_modules",
}


_INDUSTRY = {
    "common/modifiers",
    "common/occupation_laws",
    "common/resistance_compliance_modifiers",
    "common/dynamic_modifiers",
    "common/autonomous_states",
    "common/decisions",
    "common/ideas",
}


def _industry_script(name):
    return name.endswith(".txt") and name.rpartition("/")[0] in _INDUSTRY


def _formation(name):
    folder, _, filename = name.rpartition("/")
    if filename.lower().endswith(".txt"):
        return _FORMATIONS.get(folder)


def _kind(name):
    folder, _, filename = name.rpartition("/")
    if folder == _DEFINES and filename.lower().endswith(".lua"):
        return _DEFINES
    if folder == _EQUIPMENT and filename.lower().endswith(".txt"):
        return _EQUIPMENT
    return None


def _files(roots, layers):
    effective = {}
    vanilla = {}
    for root, info in zip(roots, layers):
        replaced = set(info["replace_path"])
        if replaced:
            effective = {
                n: f
                for n, f in effective.items()
                if n.rpartition("/")[0] not in replaced
            }
        for folder, suffixes in _SUFFIXES.items():
            base = root / folder
            if not base.is_dir():
                continue
            for directory, _, names in base.walk(on_error=_raise_io_error):
                prefix = directory.relative_to(root).as_posix() + "/"
                for name in names:
                    if name.lower().endswith(suffixes) and (directory / name).is_file():
                        rel = prefix + name
                        effective[rel] = _File(info["layer"], rel)
                        if not info["layer"] and _kind(rel):
                            vanilla[rel] = effective[rel]
    return vanilla, effective


def _raise_io_error(error):
    raise error


def _read(roots, layers, vanilla, effective):
    """Stream large data, retaining only the small scripts used in both parses."""
    digest = hashlib.sha256(json.dumps(layers, sort_keys=True).encode())
    scripts = {}
    for file in sorted(set(effective.values()) | set(vanilla.values())):
        path = roots[file.layer] / file.source
        if (
            _kind(file.source)
            or _formation(file.source)
            or _industry_script(file.source)
        ):
            data = path.read_bytes()
            content = hashlib.sha256(data)
            scripts[file] = data.decode("utf-8-sig", errors="replace")
        else:
            with path.open("rb") as stream:
                content = hashlib.file_digest(stream, "sha256")
        digest.update(json.dumps(file).encode())
        digest.update(content.digest())
    return scripts, digest.hexdigest()


def _number(text):
    if re.fullmatch(r"[+-]?" + _NUMBER, text):
        try:
            value = float.fromhex(text) if "x" in text.lower() else float(text)
        except OverflowError:
            return None
        if math.isfinite(value):
            return int(value) if value.is_integer() and abs(value) <= 2**53 else value
    return None


# Canonical names reflect the two tables merged into NDefines by vanilla Lua.
def _name(text):
    text = (
        re.sub(r"""\[\s*['"](\w+)['"]\s*\]""", r".\1", text)
        .replace(" ", "")
        .replace("\t", "")
    )
    return re.sub(r"^NDefines_(?:Graphics|CareerProfile)(?=\.|$)", "NDefines", text)


def _split(tokens):
    start = 0
    for i, token in enumerate(tokens):
        if token.text in (",", ";"):
            if i > start:
                yield tokens[start:i]
            start = i + 1
    if start < len(tokens):
        yield tokens[start:]


_OPS = {
    "+": (1, operator.add),
    "-": (1, operator.sub),
    "*": (2, operator.mul),
    "/": (2, operator.truediv),
    "%": (2, operator.mod),
    "^": (4, math.pow),
}


def _expression(tokens, values):
    """Only finite numbers, numeric arrays, references and arithmetic, never eval."""
    if len(tokens) == 1 and tokens[0].text == "{":
        # Lua arrays use 1-based indices. A sparse or keyed table cannot be
        # represented by a JSON list without inventing values.
        array = {}
        implicit = 1
        for part in _split(tokens[0].body):
            if len(part) > 1 and part[1].text == "=":
                index = int(part[0].text.removeprefix("[").removesuffix("]"))
                part = part[2:]
            else:
                index = implicit
                implicit += 1
            array[index] = _expression(part, values)
        return [array[n] for n in range(1, len(array) + 1)]
    i = 0

    def parse(min_precedence):
        nonlocal i
        token = tokens[i]
        i += 1
        if token.text == "-":
            result = -parse(3)
        elif token.text == "(":
            result = _expression(token.body, values)
        elif token.text.startswith("NDefines") or token.text in values:
            key, _, index = _name(token.text).partition("[")
            result = values[key]["value"]
            if index:
                n = int(index.removesuffix("]"))
                if n < 1:
                    raise ValueError
                result = result[n - 1]
        else:
            result = _number(token.text)
        if not isinstance(result, (float, int)):
            raise TypeError
        while i < len(tokens) and tokens[i].text in _OPS:
            op = tokens[i].text
            priority, fn = _OPS[op]
            if priority < min_precedence:
                break
            i += 1
            result = fn(result, parse(priority if op == "^" else priority + 1))
            if not math.isfinite(result):
                raise ValueError
        return result

    value = parse(0)
    if i != len(tokens):
        raise ValueError
    return value


def _forget(values, name):
    key = name.partition("[")[0]
    removed = values.pop(key, None) is not None
    if key.count(".") < 2:
        for old in list(values):
            if old.startswith(key + "."):
                del values[old]
                removed = True
    return removed


def _assign(values, name, rhs, file, line, warnings, context, *, merge=False):
    key, _, index = name.partition("[")
    table = rhs[0].body if len(rhs) == 1 and rhs[0].text == "{" else None
    if table is not None and key.count(".") < 2:
        # Assigning a table replaces its previous fields. The two auxiliary
        # vanilla roots merge per section rather than replacing NDefines.
        # The RHS may refer back to a key inside the old version of the table.
        fields = {}
        for part in _split(table):
            if len(part) >= 3 and part[1].text == "=":
                field = _name(part[0].text).lstrip(".")
                _assign(
                    fields,
                    key + "." + field,
                    part[2:],
                    file,
                    part[0].line,
                    warnings,
                    context,
                )
            elif len(part) != 1 or _number(part[0].text) is None:
                # Anonymous numeric entries in a mixed table have no define name.
                warnings.append(
                    f"{file.label(part[0].line)}: пропущено поле таблицы {key}."
                )
        if not merge:
            _forget(values, key)
        else:
            for part in _split(table):
                _forget(values, key + "." + _name(part[0].text).lstrip("."))
        values.update(fields)
        return
    try:
        value = _expression(rhs, context)
        if index:
            n = int(index.removesuffix("]"))
            if n < 1:
                raise ValueError
            array = list(values[key]["value"])
            if n == len(array) + 1:
                array.append(value)
            else:
                array[n - 1] = value
            value = array
        values[key] = dict(value=value, **file.at(line))
    except (
        ArithmeticError,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        RecursionError,
    ):
        # A failed override must not leave an apparently valid old price/rule.
        old = _forget(values, key)
        literals = table if table is not None else rhs
        non_numeric = all(
            t.text in ("true", "false", "nil", ",", ";")
            or t.text.startswith(('"', "'", "["))
            for t in literals
        )
        if old or not non_numeric or not rhs:
            warnings.append(
                f"{file.label(line)}: значение {name} неизвестно, выражение Lua пропущено."
            )


def _lua(file, text, values, warnings):
    tokens = _tokens(text, _LUA, file, warnings)
    constants = {}
    context = ChainMap(constants, values)
    i = 0
    while i < len(tokens):
        local = (
            tokens[i].text == "local"
            and i + 2 < len(tokens)
            and tokens[i + 2].text == "="
            and tokens[i + 1].text.isidentifier()
            and not tokens[i + 1].text.startswith("NDefines")
        )
        if local:
            i += 1
        lhs = tokens[i]
        if lhs.text in (",", ";"):
            i += 1
            continue
        if i + 1 >= len(tokens) or tokens[i + 1].text != "=":
            # Once arbitrary control flow starts we cannot rely on later writes.
            warnings.append(
                f"{file.label(lhs.line)}: нестатический Lua, остаток файла не интерпретирован."
            )
            for token, following in zip(tokens[i:], tokens[i + 1 :]):
                if following.text == "=" and token.text.startswith("NDefines"):
                    _forget(values, _name(token.text))
            break
        i += 2
        start = i
        while i < len(tokens) and tokens[i].text not in (",", ";"):
            if tokens[i].text == "function" or (
                i + 1 < len(tokens) and tokens[i + 1].text == "="
            ):
                break
            if (
                i > start
                and tokens[i].line != tokens[i - 1].line
                and tokens[i].text not in _OPS
                and tokens[i - 1].text not in _OPS
            ):
                break
            i += 1
        key = _name(lhs.text)
        if key == "NDefines" or key.startswith("NDefines."):
            _assign(
                values,
                key,
                tokens[start:i],
                file,
                lhs.line,
                warnings,
                context,
                merge=lhs.text in ("NDefines_Graphics", "NDefines_CareerProfile"),
            )
        elif local or key in constants:
            _assign(constants, key, tokens[start:i], file, lhs.line, warnings, context)
        else:
            warnings.append(
                f"{file.label(lhs.line)}: переменная {lhs.text} вне NDefines пропущена."
            )


class _Model(NamedTuple):
    file: _File
    line: int
    fields: dict[str, _Token]
    cost_source: dict | None
    duplicate_of: str | None = None


def _text(fields, name):
    return fields[name].text if name in fields else ""


def _model(file, token, body, constants):
    fields = {}
    price = None
    for k, v in _fields(body):
        fields[k.text] = constants.get(v.text, v)
        if k.text == "build_cost_ic":
            price = file.at(k.line)
    return _Model(file, token.line, fields, price)


def _duplicate(models, name, model, warnings):
    """HOI4 generates e.g. medium_tank_destroyer_chassis_1 from a chassis."""
    src = _text(model.fields, "archetype")
    if src not in models:
        warnings.append(
            f"{model.file.label(model.line)}: нет исходного архетипа {src} для {name}."
        )
        return
    original = models[src]
    fields = original.fields.copy()
    fields.pop("type", None)  # explicitly excluded from duplication by HOI4
    fields.update(model.fields)
    fields.pop("archetype", None)
    models[name] = model._replace(
        fields=fields,
        cost_source=model.cost_source or original.cost_source,
        duplicate_of=src,
    )
    if _text(fields, "only_duplicate_archetype") == "yes":
        return
    adjustments = {}
    price = None
    if "for_each" in fields:
        for k, v in _fields(fields["for_each"].body or []):
            changes = {a.text: b for a, b in _fields(v.body or [])}
            # Unsupported operations shadow inherited numbers instead of
            # silently presenting the original value as the changed one.
            adjustments[k.text] = changes.get("set", v)
            if k.text == "build_cost_ic":
                price = model.file.at(k.line)
    for base, child in list(models.items()):
        if _text(child.fields, "archetype") != src or not base.startswith(src + "_"):
            continue
        generated = name + base[len(src) :]
        attrs = child.fields.copy()
        attrs.pop("type", None)
        attrs["archetype"] = _Token(name, model.line)
        parent = _text(attrs, "parent")
        if parent.startswith(src + "_"):
            attrs["parent"] = _Token(name + parent[len(src) :], model.line)
        attrs.update(adjustments)
        models[generated] = model._replace(
            fields=attrs, duplicate_of=base, cost_source=price or child.cost_source
        )


def _equipment(file, text, models, warnings):
    constants = {}
    for group, block in _fields(_tokens(text, _SCRIPT, file, warnings)):
        if group.text.startswith("@"):
            constants[group.text] = block
        if group.text not in ("equipments", "duplicate_archetypes"):
            continue
        for key, value in _fields(block.body or []):
            if value.body is None:
                continue
            model = _model(file, key, value.body, constants)
            if key.text in models:
                warnings.append(
                    f"{file.label(key.line)}: повтор {key.text}, принято последнее определение."
                )
            if group.text == "duplicate_archetypes":
                _duplicate(models, key.text, model, warnings)
            else:
                models[key.text] = model


_STATS = [
    "reliability",
    "maximum_speed",
    "fuel_consumption",
    "manpower",
    "defense",
    "breakthrough",
    "hardness",
    "armor_value",
    "soft_attack",
    "hard_attack",
    "ap_attack",
    "air_attack",
    "air_agility",
    "air_range",
    "air_defence",
    "air_superiority",
    "air_bombing",
    "air_ground_attack",
    "naval_strike_attack",
    "naval_speed",
    "naval_range",
    "lg_attack",
    "hg_attack",
    "torpedo_attack",
    "anti_air_attack",
    "max_strength",
    "max_military_factories",
    "max_dockyard_factories",
]


def _modular(name, own, base, models):
    # Legacy (pre-designer) tanks and aircraft share a modular archetype
    # with the frames. Their upgrade track starts on the first generation.
    seen = set()
    while True:
        slots = _text(own, "module_slots")
        if slots in ("none", "no"):
            return False
        if slots == "{" or "default_modules" in own or _text(own, "is_frame") == "yes":
            return True
        legacy = re.search(r"_equipment_\d+$", name) and _text(
            own, "archetype"
        ).endswith(("_airframe", "_chassis"))
        if not slots and ("upgrades" in own or legacy):
            return False
        parent = _text(own, "parent")
        if parent in seen or parent not in models:
            break
        seen.add(parent)
        name, own = parent, models[parent].fields
    return bool(
        base
        and (
            _text(base.fields, "module_slots") == "{"
            or "default_modules" in base.fields
        )
    )


def _details(name, model, models, warnings):
    # parent denotes the preceding generation, not the source of default stats.
    # https://hoi4.paradoxwikis.com/Equipment_modding
    own = model.fields
    is_archetype = _text(own, "is_archetype") == "yes"
    archetype = name if is_archetype else _text(own, "archetype")
    base = models.get(archetype)
    if archetype and not base:
        warnings.append(
            f"{model.file.label(model.line)}: для {name} не найден архетип {archetype}."
        )
    attrs = (base.fields | own) if base else own
    roles = []
    if "type" in attrs:
        t = attrs["type"]
        roles = [t.text] if t.body is None else [item.text for item in t.body]
    role = next((role for role in roles if role != "armor"), roles[0] if roles else "")
    modular = _modular(name, own, base, models)
    cost = _number(_text(attrs, "build_cost_ic"))
    if "build_cost_ic" in attrs and cost is None:
        warnings.append(
            f"{model.file.label(model.line)}: неизвестное выражение build_cost_ic у {name}."
        )
    stats = {
        k: n for k in _STATS if k in attrs and (n := _number(attrs[k].text)) is not None
    }
    resources = {}
    if "resources" in attrs:
        resources = {
            k.text: n
            for k, v in _fields(attrs["resources"].body or [])
            if (n := _number(v.text)) is not None
        }
    result = dict(
        **model.file.at(model.line),
        archetype=archetype,
        is_archetype=is_archetype,
        role=role,
        roles=roles,
        category=_text(attrs, "interface_category").removeprefix("interface_category_"),
        year=_number(_text(attrs, "year")),
        modular=modular,
        cost=cost,
        cost_kind="unknown" if cost is None else ("frame" if modular else "base"),
        stats=stats,
        resources=resources,
    )
    if "parent" in own:
        result["parent"] = own["parent"].text
    if model.duplicate_of:
        result["duplicate_of"] = model.duplicate_of
    if cost is not None:
        result["cost_source"] = model.cost_source or base.cost_source
    return result


def _balance(files, scripts, kind, warnings):
    data = {}
    for file in files:
        if kind == _DEFINES:
            _lua(file, scripts[file], data, warnings)
        else:
            _equipment(file, scripts[file], data, warnings)
    if kind == _EQUIPMENT:
        return {
            name: _details(name, model, data, warnings) for name, model in data.items()
        }
    return data


def _formation_rules(files, scripts, warnings):
    """Retain only static numeric inputs for land battalions and modules."""
    result = {name: {} for name in _FORMATIONS.values()}
    for path, file in sorted(files.items()):
        name = _formation(path)
        if not name:
            continue
        constants = {}
        for group, body in _fields(_tokens(scripts[file], _SCRIPT, file, warnings)):
            if group.text.startswith("@"):
                constants[group.text] = body.text
            if group.text != name:
                continue
            for key, value in _fields(body.body or []):
                fields = {}
                for k, v in _fields(value.body or []):
                    if k.text in ("need", "add_stats", "multiply_stats"):
                        fields[k.text] = {
                            a.text: n
                            for a, b in _fields(v.body or [])
                            if (n := _number(constants.get(b.text, b.text))) is not None
                        }
                    elif k.text in _STATS or k.text in (
                        "combat_width",
                        "max_strength",
                        "supply_consumption",
                        "suppression",
                        "own_equipment_fuel_consumption_mult",
                        "supply_consumption_factor",
                        "fuel_consumption_factor",
                    ):
                        n = _number(constants.get(v.text, v.text))
                        if n is not None:
                            fields[k.text] = n
                result[name][key.text] = fields
    return result


def _industry_rules(effective, scripts, warnings):
    """Only direct modifiers. Triggers, AI weights and future rewards do not apply."""
    keys = (
        "local_factories",
        "cic_to_overlord_factor",
        "mic_to_overlord_factor",
        "industrial_factory_donations",
        "military_factory_donations",
        "dockyard_donations",
    )
    result = {key: {} for key in keys}

    def items(block):
        return {k.text: v for k, v in _fields(block.body or [])}

    def register(name, fields):
        for key in keys:
            if key not in fields:
                continue
            token = fields[key]
            value = _number(constants.get(token.text, token.text))
            if value is None:
                # A dynamic modifier can name a state variable or TAG.variable.
                if not re.fullmatch(r"(?:\w+\.)?\w+", token.text):
                    warnings.append(
                        f"{file.label(token.line)}: пропущено выражение {key}."
                    )
                    continue
                value = token.text
            result[key][name] = {"value": value, **file.at(token.line)}

    for path in sorted(effective):
        if not _industry_script(path):
            continue
        file = effective[path]
        source = scripts[file]
        if not any(k in source for k in keys):
            continue
        folder = path.rsplit("/", 2)[-2]
        entries = list(_fields(_tokens(source, _SCRIPT, file, warnings)))
        constants = {k.text: v.text for k, v in entries if k.text.startswith("@")}
        for name, block in entries:
            if folder in ("ideas", "decisions"):
                if folder == "ideas" and name.text != "ideas":
                    continue
                # An active decision applies once per live target. Its AI
                # weights can also have a nested 'modifier' and are irrelevant.
                groups = items(block).values() if folder == "ideas" else [block]
                for group in groups:
                    for effect, content in _fields(group.body or []):
                        for key, mod in _fields(content.body or []):
                            if key.text == "modifier":
                                register(effect.text, items(mod))
                continue
            fields = items(block)
            if folder == "autonomous_states":
                if (
                    name.text == "autonomy_state"
                    and "id" in fields
                    and "modifier" in fields
                ):
                    register(fields["id"].text, items(fields["modifier"]))
            elif folder in ("occupation_laws", "resistance_compliance_modifiers"):
                if "state_modifier" in fields:
                    register(name.text, items(fields["state_modifier"]))
            else:
                register(name.text, fields)
    return result


def rules(game: Path, mods: list[Path]) -> dict:
    """Return a JSON-ready snapshot for unpacked HOI4 directories, vanilla first.

    ``layers`` contains layer (zero-based), name, version, replace_path and any
    supported_version / remote_file_id from descriptor.mod. Later layers win
    identical paths. After replacement, surviving files run in filename order.
    ``fingerprint`` is SHA-256 of layer metadata, relative names and actual
    contents of gameplay scripts, state history, map data, localisation and
    the vanilla scripts used for comparison. No absolute paths or timestamps.

    ``defines['NDefines.NProduction.BASE_FACTORY_SPEED_MIL']`` has numeric
    value (or list), optional vanilla base, layer, source relative to that
    layer and 1-based line. Graphics and CareerProfile aliases use NDefines.
    ``equipment[designs.type]`` has the same location fields, archetype,
    is_archetype, year, category, role, roles (raw type list), stats, resources,
    optional parent, duplicate_of and vanilla base_cost. cost is build_cost_ic
    or None, with separate cost_source for inherited values. cost_kind is
    'base', 'frame' (modular=True, excluding modules) or 'unknown'. Never use
    frame prices as finished designs. Even base prices exclude modifiers.
    Modular status is inferred from slots and the legacy upgrade chain / IDs.
    The role is a display hint (first non-armor type), roles is authoritative.

    ``warnings`` lists limitations and partial results in Russian. Missing
    directories or failed reads raise OSError rather than caching a partial
    fingerprint. No Lua VM, DLC archive extraction or save access is needed.
    """
    roots = [Path(game), *map(Path, mods)]
    warnings = []
    layers = [_metadata(root, i, warnings) for i, root in enumerate(roots)]
    version = layers[0]["version"]
    for info in layers[1:]:
        supported = info.get("supported_version", "")
        if version and supported and not fnmatchcase(version, supported):
            warnings.append(
                f"{info['name']}: указана совместимость с {supported}, установлена игра {version}."
            )
    vanilla, effective = _files(roots, layers)
    scripts, fingerprint = _read(roots, layers, vanilla, effective)
    result = {"layers": layers, "fingerprint": fingerprint}
    for kind, key, field, baseline in [
        (_DEFINES, "defines", "value", "base"),
        (_EQUIPMENT, "equipment", "cost", "base_cost"),
    ]:
        original, selected = [
            [table[n] for n in sorted(table) if _kind(n) == kind]
            for table in (vanilla, effective)
        ]
        base = _balance(original, scripts, kind, warnings)
        data = (
            base
            if original == selected
            else _balance(selected, scripts, kind, warnings)
        )
        for name, item in data.items():
            if name in base and base[name][field] is not None:
                item[baseline] = base[name][field]
        if not data:
            warnings.append(f"Нет доступных данных в {kind}.")
        result[key] = data
    warnings.extend(
        [
            "Учтены только указанные распакованные папки. Состав партии, DLC и порядок модов по сейву не проверяются.",
            (
                "Из defines читаются только статические числа и массивы. Lua не исполняется, "
                "применение ключей движком не проверяется."
            ),
            (
                "Стоимость и характеристики базовые, без модулей, технологий и модификаторов. "
                "Тип конструкции определён по слотам, ветке улучшений и идентификатору. "
                "Цена шасси или корпуса не равна цене готового проекта."
            ),
        ]
    )
    result.update(_formation_rules(effective, scripts, warnings))
    result["industry"] = _industry_rules(effective, scripts, warnings)
    result["warnings"] = list(dict.fromkeys(warnings))
    return result
