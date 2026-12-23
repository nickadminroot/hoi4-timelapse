"""Dated national modifiers for the offline designer chapters.

The profile supplies definitions only. An imported nation supplies officeholders
and ideas. Read character roles and dynamic values from the same original save,
including for imports that did not index script variables. Keep national factors
separate from equipment bonuses and never evaluate scripted effects or triggers.
"""

import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from . import library, rules

_INSPECTOR = library.PARSER.with_name("hoi4-inspect" + library.PARSER.suffix)


def _fields(body):
    for key, value in rules._fields(body or ()):
        yield key.text, value


def _definitions(roots, layers, folder):
    """Apply the same directory replacement and file shadowing as the profile."""
    directory = "common/" + folder
    files = {}
    for root, layer in zip(roots, layers):
        if directory in layer["replace_path"]:
            files.clear()
        for path in sorted((root / directory).glob("*")):
            if path.suffix.lower() == ".txt" and path.is_file():
                files[path.name] = (
                    path,
                    rules._File(layer["layer"], directory + "/" + path.name),
                )
    result = {}
    for path, file in sorted(files.values(), key=lambda pair: pair[1]):
        text = path.read_text("utf-8-sig", errors="replace")
        doc = rules._tokens(text, rules._SCRIPT, file, [])
        # Some shipped idea lists omit the closing brace of the outer ideas
        # container. Accept complete declarations, never close a partial idea.
        if not doc and folder == "ideas":
            doc = rules._tokens(text + "\n}", rules._SCRIPT, file, [])
            if not doc or doc[-1].body is None:
                continue
        constants = {
            k: v.text for k, v in _fields(doc) if k.startswith("@") and not v.body
        }
        for key, outer in _fields(doc):
            if not outer.body or (
                folder == "country_leader" and key != "leader_traits"
            ):
                continue
            if folder == "dynamic_modifiers":
                result[key] = (outer.body, constants)
                continue
            if folder == "ideas":
                if key != "ideas":
                    continue
                groups = (g.body for _, g in _fields(outer.body))
            else:
                groups = (outer.body,)
            for group in groups:
                for name, block in _fields(group):
                    if not block.body:
                        continue
                    if folder == "continuous_focus":
                        if name != "focus":
                            continue
                        name = next(
                            (v.text for k, v in _fields(block.body) if k == "id"), ""
                        )
                    if folder == "decisions" and not any(
                        k in {"modifier", "hidden_modifier", "equipment_bonus"}
                        for k, _ in _fields(block.body)
                    ):
                        continue
                    if name:
                        result[name] = (block.body, constants)
    return result


def _add(out, key, value):
    if value:
        total = out.get(key, 0) + value
        if total:
            out[key] = total
        else:
            out.pop(key, None)


def _numbers(block, out, constants):
    for key, value in _fields(block):
        if value.body is None and key not in (
            "instant",
            "add",
            "display_as_percentage",
        ):
            _add(out, key, rules._number(constants.get(value.text, value.text)))


def _equipment(block, instant, constants):
    for target, bonus in _fields(block):
        if not bonus.body:
            continue
        props = dict(_fields(bonus.body))
        if rules._text(props, "instant") != instant:
            continue
        stats = {}
        _numbers(bonus.body, stats, constants)
        if stats:
            yield target, stats


def _static(record, definition, *, trait=False):
    if not definition:
        return
    body, constants = definition

    for key, value in _fields(body):
        if key in ("modifier", "hidden_modifier"):
            _numbers(value.body, record.setdefault("country", {}), constants)
        elif key == "equipment_bonus":
            # Only instant bonuses apply to already existing equipment. Some
            # ideas have several separate equipment_bonus blocks.
            for target, stats in _equipment(value.body, "yes", constants):
                row = record.setdefault("equipment", {}).setdefault(target, {})
                for k, amount in stats.items():
                    _add(row, k, amount)
        elif (
            trait
            and value.body is None
            and key not in ("sprite", "cost", "random", "type")
        ):
            _add(
                record.setdefault("country", {}),
                key,
                rules._number(constants.get(value.text, value.text)),
            )


def _blocks(text, name, depth):
    # hoi4-inspect preserves repeated keys, anonymous lists and nesting. Anchor
    # both braces at the same depth to exclude nested roles and templates.
    indent = "  " * depth
    return re.findall(
        rf"^{indent}{name} = {{\n(.*?)^{indent}}}$", text, re.MULTILINE | re.DOTALL
    )


def _values(text, depth):
    return {
        k: v.strip('"')
        for k, v in re.findall(
            rf"^{'  ' * depth}([\w.:-]+) = (.+)$", text, re.MULTILINE
        )
    }


def _list(text, name, depth):
    return [
        v.strip().strip('"')
        for body in _blocks(text, name, depth)
        for v in body.splitlines()
    ]


def _roles(text, appointments):
    """Use the character's actual role at this date, including promoted officers."""
    for person in ("\n" + text).split("\ncharacter = {\n")[1:]:
        ids = _blocks(person, "id", 1)
        if not ids:
            continue
        ident = _values(ids[0], 2).get("id")
        if ident not in appointments:
            continue
        for kind, role_key in [("advisor", "slot"), ("country_leader", "ideology")]:
            for group in _blocks(person, kind + "s", 1):
                for role in _blocks(group, kind, 2):
                    name = _values(role, 3).get(role_key)
                    if (kind, name) in appointments[ident]:
                        yield f"{kind}:{ident}:{name}", _list(role, "traits", 3)


_DYNAMIC_META = {
    "icon",
    "attacker_modifier",
    "enable",
    "remove_trigger",
    "custom_modifier_tooltip",
}


def _dynamic(definition, saved, variables, tag, target):
    body, constants = definition
    fields = [
        (k, constants.get(v.text, v.text))
        for k, v in _fields(body)
        if v.body is None and k not in _DYNAMIC_META
    ]
    # The game refreshes this vector daily. A variable can already have been
    # changed by an event after that refresh. Never shift a truncated vector.
    cached = [rules._number(v) for v in saved]
    exact = len(cached) == len(fields) and None not in cached
    result = {}
    for i, (key, expression) in enumerate(fields):
        number = rules._number(expression)
        if exact:
            number = cached[i]
        elif number is None:
            owner, _, variable = expression.rpartition(".")
            if (owner or target or tag) == tag:
                number = variables.get(variable.lower())
        _add(result, key, number)
    return result


def _decisions(group):
    # Ordinary decisions with days_remove use a different list from timed
    # missions. A positive re-enable timer is only a cooldown. Neither a
    # historical choice nor a pending mission makes its modifier active.
    taken = set(_list(group, "decisions_taken", 2))
    active = set()
    for block in _blocks(group, "decision_to_remove", 2):
        fields = _values(block, 3)
        name = fields.get("decision")
        if name in taken and (rules._number(fields.get("days", "")) or 0) > 0:
            active.add((name, fields.get("target", "0")))
    pattern = "active_(?:timed_|targeted_|targeted_timed_)decision"
    for block in _blocks(group, pattern, 2):
        fields = _values(block, 3)
        name = fields.get("decision")
        if (
            name
            and fields.get("state") == "completed"
            and (rules._number(fields.get("days", "")) or 0) > 0
        ):
            active.add((name, fields.get("target", "0")))
    return sorted(active)


def _named_bonuses(country):
    # Granted event / project bonuses expose the actual option selected.
    # Prefixed records have another owner (in particular the doctrine tree).
    for production in _blocks(country, "production", 1):
        for text in _blocks(production, "named_equipment_bonuses", 2):
            for row in rules._tokens(
                text, rules._SCRIPT, rules._File(0, "bonuses"), []
            ):
                fields = dict(_fields(row.body))
                uid, name = rules._text(fields, "id"), rules._text(fields, "name")
                if not uid.isdecimal() or not name or "prefix" in fields:
                    continue
                gear = dict(_equipment(row.body, "1", {}))
                if gear:
                    yield f"named:{uid}:{name}", gear


class Effects:
    """One instance per verified playset. State never carries across frames."""

    def __init__(self, db, roots, tokens):
        self.db = db
        self.tokens = tokens
        self.roots = [Path(root) for root in roots]
        self.layers = [
            rules._metadata(root, i, []) for i, root in enumerate(self.roots)
        ]
        self.ideas = self._load("ideas")
        self.traits = self._load("country_leader")
        self.dynamic = self._load("dynamic_modifiers")
        self.focuses = self._load("continuous_focus")
        self.decisions = None

    def _load(self, name):
        return _definitions(self.roots, self.layers, name)

    def _inspect(self, path, selector):
        result = subprocess.run(
            [
                _INSPECTOR,
                path,
                selector,
                "--tokens",
                self.tokens,
                "--depth",
                "4" if selector.startswith("countries/") else "3",
                "--limit",
                "100000",
            ],
            capture_output=True,
            check=False,
        )
        return (
            result.stdout.decode("utf-8", "replace") if result.returncode == 0 else ""
        )

    def at(self, frame: int, tag: str, raw: bytes, *, parts=None) -> list[dict]:
        if not re.fullmatch(r"[A-Za-z0-9_]{3}", tag):
            return []
        args = (frame, tag)
        nation = self.db.execute(
            "SELECT current_focus, continuous_focus, focus_paused FROM nations WHERE frame=? AND tag=?",
            args,
        ).fetchone()
        if not nation:
            return []
        effects = {}

        def emit(source, definition=None, traits=(), country=None, equipment=None):
            if source in effects:
                return
            record = {"source": f"country:{tag}:{source}"}
            if country:
                record["country"] = country
            if equipment:
                record["equipment"] = equipment
            _static(record, definition)
            if traits:
                record["traits"] = list(dict.fromkeys(traits))
                for name in record["traits"]:
                    _static(record, self.traits.get(name), trait=True)
            if "equipment" in record:
                record["equipment"] = {
                    k: v for k, v in record["equipment"].items() if v
                }
            if record.get("country") or record.get("equipment"):
                effects[source] = {k: v for k, v in record.items() if v}

        # Includes hidden ideas, laws and spirits. Do not add the three denormalized
        # law columns or infer current effects from a completed focus.
        for (name,) in self.db.execute(
            "SELECT idea FROM ideas WHERE frame=? AND tag=? AND (days IS NULL OR days>0) ORDER BY seq",
            args,
        ):
            definition = self.ideas.get(name)
            if not definition:
                continue
            fields = list(_fields(definition[0]))
            if any(k == "do_effect" for k, _ in fields):
                continue
            traits = [
                item.text for k, v in fields if k == "traits" for item in v.body or ()
            ]
            emit("idea:" + name, definition, traits)
        focus, continuous, paused = nation
        if focus and continuous and paused == 0:
            emit("focus:" + focus, self.focuses.get(focus))

        appointments = {}
        for ident, slot in self.db.execute(
            "SELECT character,slot FROM advisors WHERE frame=? AND tag=?", args
        ):
            appointments.setdefault(str(ident), set()).add(("advisor", slot))
        for ident, ideology in self.db.execute(
            """SELECT p.leader,p.ideology FROM parties p JOIN nations n USING(frame,tag)
               WHERE p.frame=? AND p.tag=? AND p.party=n.ruling_party""",
            args,
        ):
            appointments.setdefault(str(ident), set()).add(("country_leader", ideology))

        if not raw or not self.tokens or not _INSPECTOR.is_file():
            return list(effects.values())
        if parts is None:
            with TemporaryDirectory() as tmp:
                path = Path(tmp) / "snapshot.hoi4"
                path.write_bytes(raw)
                country = self._inspect(path, "countries/" + tag)
                characters = (
                    self._inspect(path, "character_manager/*/character")
                    if appointments and country
                    else ""
                )
        else:
            country = parts.get("countries/" + tag, "")
            characters = parts.get("character_manager/*/character", "")
        if appointments and country:
            for source, traits in _roles(characters, appointments):
                emit(source, traits=traits)

        for source, equipment in _named_bonuses(country):
            emit(source, equipment=equipment)

        variables = {
            k.lower(): rules._number(v)
            for block in _blocks(country, "variables", 1)
            for k, v in _values(block, 2).items()
        }
        for group in _blocks(country, "dynamic_modifier", 1):
            for block in _blocks(group, "modifier", 2):
                fields = _values(block, 3)
                name = fields.get("modifier")
                if fields.get("enabled") != "1" or name not in self.dynamic:
                    continue
                target = fields.get("tag", "")
                values = _dynamic(
                    self.dynamic[name], _list(block, "value", 3), variables, tag, target
                )
                emit(
                    "dynamic:" + name + (":" + target if target else ""), country=values
                )

        for group in _blocks(country, "decision_status", 1):
            for name, target in _decisions(group):
                if self.decisions is None:
                    self.decisions = self._load("decisions")
                emit(f"decision:{name}:{target}", self.decisions.get(name))
        return list(effects.values())
