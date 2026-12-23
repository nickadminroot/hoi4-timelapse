"""Active HOI4 doctrine bonuses for a single, verified movie snapshot."""

import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from . import library, rules

# The other direct scalars are country modifiers. Never descend into scripts,
# triggers, costs, mastery gain formulas or rewards while reading the base tier.
_METADATA = {
    "folder",
    "name",
    "description",
    "icon",
    "track",
    "tracks",
    "xp_cost",
    "xp_type",
    "max_track_rows",
    "max_track_columns",
    "allow_in_multiple_tracks",
    "reward_gfx",
    "mastery",
    "available",
    "visible",
    "allowed",
    "active",
    "ai_will_do",
    "xor",
    "effect",
    "enable_tactic",
    "rewards",
    "milestones",
    "equipment_bonus",
    "if",
    "else_if",
    "else",
    "limit",
    "trigger",
    "hidden_effect",
    "custom_effect_tooltip",
}


def _items(node):
    for key, value in rules._fields(node.body or []):
        yield key.text, value


def _blocks(fields, key):
    """Keep all slots, including empty and anonymous ones, in serialized order."""
    if key not in fields:
        return []
    return [t for t in fields[key].body or [] if t.body is not None]


def _names(fields, key):
    if key not in fields:
        return []
    value = fields[key]
    if value.body is None:
        return [value.text]
    return [t.text for t in value.body]


def _definitions(roots):
    layers = [rules._metadata(root, i, []) for i, root in enumerate(roots)]
    _, files = rules._files(roots, layers)
    grand, sub = {}, {}
    for _, file in sorted(files.items()):
        if not file.source.lower().endswith(".txt"):
            continue
        if file.source.startswith("common/doctrines/grand_doctrines/"):
            table = grand
        elif file.source.startswith("common/doctrines/subdoctrines/"):
            table = sub
        else:
            continue
        text = (roots[file.layer] / file.source).read_text(encoding="utf-8-sig")
        errors = []
        tokens = rules._tokens(text, rules._SCRIPT, file, errors)
        if errors:
            # A shipped 1.20 naval file ends just after the last rewards block,
            # without its enclosing doctrine's closing brace. Accept that one
            # EOF omission only if it leaves a complete list of rewards.
            tokens = rules._tokens(text + "\n}", rules._SCRIPT, file, [])
            if (
                not tokens
                or table is not sub
                or "rewards" not in dict(_items(tokens[-1]))
            ):
                continue
        for key, block in rules._fields(tokens):
            if block.body is not None:
                table[key.text] = block
    return grand, sub


def _inspect(save, tokens, path):
    # Use the binary reader's structural paths. Searching for tag bytes would
    # also match other countries' references, scripted strings and history.
    inspector = library.PARSER.with_name("hoi4-inspect" + library.PARSER.suffix)
    result = subprocess.run(
        [inspector, save, path, "--depth", "8", "--limit", "65536", "--tokens", tokens],
        capture_output=True,
        check=False,
    )
    if result.returncode and b"Error: Path not found" in result.stderr:
        return []
    result.check_returncode()
    return _nodes(result.stdout.decode("utf-8", errors="replace"), path)


def _nodes(text, path):
    nodes = rules._tokens(
        text,
        rules._SCRIPT,
        rules._File(0, path),
        [],
    )
    return _blocks({k.text: v for k, v in rules._fields(nodes)}, path.split("/")[-1])


def _numbers(node):
    return {
        key: value
        for key, item in _items(node)
        if (value := rules._number(item.text)) is not None
    }


def _effect(source, block):
    result = {"source": "doctrine:" + source}
    for key, value in _items(block):
        if key in _METADATA or key.startswith("@"):
            continue
        if value.body is None:
            if (n := rules._number(value.text)) is not None:
                result.setdefault("country", {})[key] = n
        elif key in {"modifier", "modifiers"}:
            # Only an unconditional group of country modifiers.
            if not any(v.body is not None for _, v in _items(value)) and (
                changes := _numbers(value)
            ):
                result.setdefault("country", {}).update(changes)
        else:
            # Unit or unit category. Terrain and weather blocks describe a
            # particular fight. Battalions can also affect *other* battalions.
            if changes := _numbers(value):
                result.setdefault("units", {}).setdefault(key, {}).update(changes)
            for field, modifier in _items(value):
                if field != "battalion_mult":
                    continue
                fields = dict(_items(modifier))
                category = rules._text(fields, "category")
                stats = _numbers(modifier)
                if (
                    category
                    and stats
                    and rules._text(fields, "add") in ("", "yes", "no")
                ):
                    result.setdefault("battalion_mult", []).append(
                        {
                            "from": key,
                            "category": category,
                            "add": rules._text(fields, "add") == "yes",
                            "stats": stats,
                        }
                    )
    return result


def _equipment(status, bonuses):
    # Older archives may have no doctrine scripts, but these values and the
    # identities of their current owners are still known directly from the save.
    active = set()
    for node in _blocks(status, "folder"):
        folder = dict(_items(node))
        if grand := rules._text(folder, "grand_doctrine"):
            active.add(grand)
            for state in _blocks(folder, "tracks"):
                if sub := rules._text(dict(_items(state)), "sub_doctrine"):
                    active.add(sub)

    # One unlock can issue several bonuses. These IDs point to named production
    # bonuses in the SAME country's save. The links' index is not a reward count.
    linked = {}
    for row in _blocks(status, "equipment_bonus"):
        fields = dict(_items(row))
        owner = rules._text(fields, "id")
        uid = rules._text(fields, "equipment_bonus")
        if owner in active and uid:
            linked[uid] = owner
    for row in bonuses:
        fields = dict(_items(row))
        uid = rules._text(fields, "id")
        if (
            uid not in linked
            or rules._text(fields, "prefix") != "MODIFIER_DOCTRINE_PREFIX"
        ):
            continue
        equipment = {}
        for name, block in fields.items():
            if rules._text(dict(_items(block)), "instant") != "1":
                continue  # Non-instant changes belong to specific variants.
            stats = _numbers(block)
            stats.pop("instant", None)
            if stats:
                equipment[name] = stats
        if equipment:
            yield {
                "source": f"doctrine:equipment:{linked.pop(uid)}:{uid}",
                "equipment": equipment,
            }


class Effects:
    """One installation per export. No joins against later frames or other forks."""

    def __init__(self, db, roots, tokens):
        self.grand, self.sub = _definitions(list(map(Path, roots)))
        self.tokens = tokens

    def _folder(self, node):
        folder = dict(_items(node))
        name = rules._text(folder, "grand_doctrine")
        if name not in self.grand:
            return
        grand = dict(_items(self.grand[name]))
        if rules._text(grand, "folder") != rules._text(folder, "folder"):
            return
        yield _effect(f"grand:{name}", self.grand[name])
        tracks = _names(grand, "tracks")
        saved = _blocks(folder, "tracks")
        if len(saved) != len(tracks):
            return  # The save contains positions, not track names.
        milestones = _blocks(grand, "milestones")
        completed = _names(folder, "completed_subdoctrines")
        for index, (track, state) in enumerate(zip(tracks, saved)):
            fields = dict(_items(state))
            choice = rules._text(fields, "sub_doctrine")
            if choice not in self.sub:
                continue
            sub = dict(_items(self.sub[choice]))
            if track not in _names(sub, "track"):
                continue
            key = f"{name}:{track}:{choice}"
            yield _effect(f"sub:{key}", self.sub[choice])
            # The explicit count is authoritative, including for mods with
            # per-reward costs. Never spend banked or projected daily mastery.
            count = rules._number(rules._text(fields, "rewards"))
            rewards = _blocks(sub, "rewards")
            if type(count) is not int or not 0 <= count <= len(rewards):
                continue
            for n, reward in enumerate(rewards[:count], 1):
                yield _effect(f"reward:{key}:{n}", reward)
            # Milestones follow grand.tracks, not the order in which tracks
            # were completed. Previous selections cannot grant a milestone.
            if (
                count
                and count == len(rewards)
                and index < len(milestones)
                and ("completed_subdoctrines" not in folder or choice in completed)
            ):
                yield _effect(f"milestone:{name}:{track}", milestones[index])

    def at(self, frame: int, tag: str, raw: bytes, *, parts=None) -> list[dict]:
        """Read only the caller's verified HOI4bin payload for this frame."""
        if not raw or not self.tokens or not tag:
            return []
        if parts is not None:

            def read(path):
                if ("nodes", path) not in parts:
                    parts["nodes", path] = _nodes(parts.get(path, ""), path)
                return parts["nodes", path]

            return self._saved(tag, read)
        with TemporaryDirectory() as directory:
            save = Path(directory) / f"{frame}.hoi4"
            save.write_bytes(raw)
            return self._saved(tag, lambda path: _inspect(save, self.tokens, path))

    def _saved(self, tag, read):
        countries = read("doctrine/countries")
        for row in countries:
            status = dict(_items(row))
            if rules._text(status, "country") != tag:
                continue
            records = [
                source
                for node in _blocks(status, "folder")
                for source in self._folder(node)
            ]
            if _blocks(status, "equipment_bonus"):
                path = f"countries/{tag}/production/named_equipment_bonuses"
                records.extend(_equipment(status, read(path)))
            return records
        return []
