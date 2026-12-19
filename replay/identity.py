"""Local HOI4 flags and scripted historical names for one campaign.

Look up flags by file stem. For a frame, try cosmetic, tag, original in that
order, each with ``_<ruling_party>`` first and then without the suffix. An
archive without party data can offer variants, but cannot select one reliably.

A nonempty saved name always wins. For unnamed units in replay.forces use
``divisions[f'{template.name_group}:{unit.name_type}:{unit.name_order}']`` or
``ships[f'{unit.id}:{unit.name_type}:{unit.name_order}']``. Missing keys
are intentional. No guesses from unit type, translation or fallback_name.
"""

import base64
import re
import sqlite3
import struct
import zlib
from collections import defaultdict
from pathlib import Path

from .rules import _SCRIPT, _fields, _File, _metadata, _tokens

_FLAGS = "gfx/flags"
_MEDIUM = "gfx/flags/medium"
_DIVISIONS = "common/units/names_divisions"
_SHIPS = "common/units/names_ships"
_IDEOLOGIES = "common/ideologies"
_COUNTRIES = "history/countries"


def _sources(roots, warnings):
    # Same VFS convention as rules.py. replace_path masks files directly
    # inside that folder. Files at the same relative path replace in full.
    sources = defaultdict(dict)
    for layer, root in enumerate(roots):
        if layer:
            for folder in _metadata(root, layer, warnings)["replace_path"]:
                sources.pop(folder, None)
        for folder in (_FLAGS, _MEDIUM, _DIVISIONS, _SHIPS, _IDEOLOGIES, _COUNTRIES):
            suffix = ".tga" if folder in (_FLAGS, _MEDIUM) else ".txt"
            for path in (root / folder).glob("*"):
                if path.suffix.lower() == suffix and path.is_file():
                    sources[folder][path.stem] = _File(
                        layer, path.relative_to(root).as_posix()
                    )
    return sources


def _scripts(roots, files, warnings, *, names=False):
    for file in sorted(files.values()):
        try:
            text = (roots[file.layer] / file.source).read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            warnings.append(f"{file.label(1)}: не удалось прочитать файл в UTF-8.")
            continue
        errors = []
        tokens = _tokens(text, _SCRIPT, file, errors)
        if errors and names:
            # Some vanilla groups have broken quotes or missing closing braces.
            # Retry independent, unindented group declarations, never repairing
            # or inferring a malformed entry in order to interpret its number.
            for block in re.split(r"(?m)^(?=[\w.-]+\s*=\s*\{)", text):
                local_errors = []
                tokens = _tokens(block, _SCRIPT, file, local_errors)
                if local_errors:
                    warnings.append(
                        f"{file.source}: пропущена повреждённая группа имён."
                    )
                else:
                    yield file, tokens
        else:
            warnings.extend(errors)
            yield file, tokens


def _pixels(data, offset, count, size, rle):
    if not rle:
        if len(data) < offset + count * size:
            raise ValueError("недостаточно пикселей")
        return data[offset : offset + count * size]
    pixels = bytearray()
    while count:
        if offset >= len(data):
            raise ValueError("нет заголовка пакета RLE")
        header = data[offset]
        offset += 1
        n = 1 + (header & 127)
        end = offset + (size if header & 128 else n * size)
        if n > count or end > len(data):
            raise ValueError("повреждённый пакет RLE")
        pixels.extend(data[offset:end] * (n if header & 128 else 1))
        count -= n
        offset = end
    return pixels


def _chunk(kind, data):
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data))
    )


def _png(data):
    """True-colour TGA, including RLE packets that span scan lines, to RGBA8."""
    if len(data) < 18:
        raise ValueError("неполный заголовок TGA")
    ident, palette, kind, w, h, depth, mode = struct.unpack_from("<BBB9xHHBB", data)
    if palette or kind not in (2, 10) or depth not in (16, 24, 32) or mode & 192:
        raise ValueError("неподдерживаемый формат TGA")
    if not 0 < w * h <= 4096 * 4096:
        raise ValueError("некорректные размеры флага")
    size = depth // 8
    pixels = _pixels(data, 18 + ident, w * h, size, kind == 10)
    rgba = bytearray(b"\xff" * (w * h * 4))
    if size == 2:
        for i, (pixel,) in enumerate(struct.iter_unpack("<H", pixels)):
            for c, shift in enumerate((10, 5, 0)):
                rgba[4 * i + c] = ((pixel >> shift) & 31) * 255 // 31
            if mode & 1 and not pixel & 0x8000:
                rgba[4 * i + 3] = 0
    else:
        for c in range(3):
            rgba[c::4] = pixels[2 - c :: size]
        if size == 4 and mode & 15:
            rgba[3::4] = pixels[3::4]
    scan = bytearray()
    for y in range(h) if mode & 32 else reversed(range(h)):
        row = rgba[4 * w * y : 4 * w * (y + 1)]
        if mode & 16:
            for c in range(4):
                row[c::4] = row[c::4][::-1]
        scan.append(0)  # PNG filter None
        scan.extend(row)
    header = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", header)
        + _chunk(b"IDAT", zlib.compress(scan))
        + _chunk(b"IEND", b"")
    )
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


def _parties(db):
    # countries includes hundreds of dormant tags. Include short-lived owners,
    # occupation overrides and wars anywhere in the timeline, even in one frame.
    active = {
        tag
        for (tag,) in db.execute("""
        SELECT owner FROM states UNION SELECT controller FROM states
        UNION SELECT controller FROM overrides
        UNION SELECT tag FROM countries WHERE fighting
        UNION SELECT a FROM wars UNION SELECT b FROM wars
    """)
        if tag and tag != "---"
    }
    parties = defaultdict(set)
    if db.execute("SELECT 1 FROM sqlite_schema WHERE name='nations'").fetchone():
        query = """SELECT DISTINCT c.tag, c.original, c.cosmetic, n.ruling_party
                   FROM countries c LEFT JOIN nations n USING(frame, tag)"""
    else:
        query = "SELECT DISTINCT tag, original, cosmetic, NULL FROM countries"
    for tag, original, cosmetic, party in db.execute(query):
        if tag in active:
            for key in (tag, original, cosmetic):
                if key and key != "---":
                    parties[key].add(party or None)
    for tag in active - parties.keys():
        parties[tag].add(None)
    return parties


def _flags(db, roots, sources, warnings):
    parties = _parties(db)
    stems = set(parties)
    available = sources[_FLAGS].keys() | sources[_MEDIUM].keys()
    missing = {tag for tag, values in parties.items() if None in values}
    if missing:
        warnings.append(
            "Для части кадров нет правящей партии. Варианты флагов сохранены без выбора идеологии."
        )
        ideologies = set()
        for _, tokens in _scripts(roots, sources[_IDEOLOGIES], warnings):
            for key, value in _fields(tokens):
                if key.text == "ideologies":
                    ideologies.update(k.text for k, _ in _fields(value.body or []))
        if not ideologies:
            # Some installations provide only flags, without ideology scripts.
            prefixes = tuple(t + "_" for t in missing)
            stems.update(s for s in available if s.startswith(prefixes))
        for tag in missing:
            parties[tag].update(ideologies)
    stems.update(f"{tag}_{p}" for tag, values in parties.items() for p in values if p)
    flags = {}
    for stem in sorted(stems & available):
        for folder in (_FLAGS, _MEDIUM):
            file = sources[folder].get(stem)
            if not file:
                continue
            try:
                flags[stem] = _png((roots[file.layer] / file.source).read_bytes())
                break
            except OSError:
                warnings.append(f"Не удалось прочитать флаг {file.source}.")
            except ValueError as error:
                warnings.append(f"Флаг {file.source} пропущен ({error}).")
    if parties and not flags:
        warnings.append(
            "Для участников партии не найдено подходящих флагов в gfx/flags."
        )
    return flags


def _roman(number):
    result = ""
    for value, letters in (
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ):
        n, number = divmod(number, value)
        result += n * letters
    return result


def _ordered(body):
    # Only the first argument is a name. Subsequent ones are tooltip / URL.
    for key, entry in _fields(body):
        if not re.fullmatch(r"[0-9]{1,9}", key.text) or not entry.body:
            continue
        number = int(key.text)
        text = entry.body[0].text
        if number < 1 or entry.body[0].body is not None:
            continue
        text = text.replace("%d", str(number))
        if "%s" in text and number < 4000:
            text = text.replace("%s", _roman(number))
        if "%" not in text and text:
            yield number, text


def _groups(roots, files, warnings, wanted, *, ships=False):
    groups = defaultdict(dict)
    conflicting = set()
    for _, tokens in _scripts(roots, files, warnings, names=True):
        for key, value in _fields(tokens):
            if key.text not in wanted or not value.body:
                continue
            fields = {k.text: v for k, v in _fields(value.body)}
            if "ordered" in fields and not {"unique", "unordered"}.intersection(fields):
                # The game allows extra files to patch individual numbers.
                entries = dict(_ordered(fields["ordered"].body or []))
            elif ships and "unique" in fields and "ordered" not in fields:
                # Ships with is_name_ordered=no use a zero-based list index.
                names = fields["unique"].body or []
                if any(t.body is not None or t.text == "=" for t in names):
                    continue
                entries = {i: t.text for i, t in enumerate(names) if t.text}
            else:
                continue
            prefix = fields["prefix"].text if "prefix" in fields else ""
            names = {i: prefix + text for i, text in entries.items()}
            if ships and key.text in groups and groups[key.text] != names:
                # Two competing ship lists can shift every following index.
                conflicting.add(key.text)
            groups[key.text].update(names)
    for key in sorted(conflicting):
        del groups[key]
        warnings.append(f"Группа имён кораблей {key} задана по-разному и пропущена.")
    return groups


def _divisions(db, roots, sources, warnings):
    wanted = defaultdict(set)
    for group, order in db.execute("""
        SELECT DISTINCT name_group, name_order FROM divisions
        WHERE name_type=0 AND name_order>0 AND coalesce(name,'')='' AND name_group<>''
    """):
        wanted[group].add(order)
    if not wanted:
        return {}
    groups = _groups(roots, sources[_DIVISIONS], warnings, wanted)
    return {
        f"{group}:0:{i}": name
        for group, names in groups.items()
        for i, name in names.items()
        if i in wanted[group]
    }


def _variants(tokens):
    # DLC, scenario and other conditions may be nested. Consider *all* possible
    # branches: conflicting name groups make a historical match ambiguous.
    for key, value in _fields(tokens):
        if not value.body:
            continue
        if key.text == "create_equipment_variant":
            yield {k.text: v.text for k, v in _fields(value.body)}
        else:
            yield from _variants(value.body)


def _ships(db, roots, sources, warnings):
    # Schema 2/3 omits the design's division_names_group. Match an exact
    # creator + hull + variant name, never the present owner or ship class.
    # A refit or a custom variant can have no identifiable historical group.
    rows = db.execute("""
        SELECT DISTINCT s.ship, s.name_order, d.creator, d.type, d.name
        FROM ships s LEFT JOIN models m USING(frame, model)
        LEFT JOIN designs d USING(revision)
        WHERE s.ship>0 AND s.name_type=1 AND s.name_order>=0 AND coalesce(s.name,'')=''
    """).fetchall()
    if not rows:
        return {}
    creators = {r[2] for r in rows}
    variants = defaultdict(set)
    files = {k: f for k, f in sources[_COUNTRIES].items() if k[:3] in creators}
    for file, tokens in _scripts(roots, files, warnings):
        creator = Path(file.source).stem[:3]
        for d in _variants(tokens):
            variants[creator, d.get("type"), d.get("name")].add(d.get("name_group"))
    candidates = defaultdict(set)
    # Ship IDs survive refits. A class change can preserve the original name,
    # so omit this ship when its observed designs disagree. The parser's -1
    # sentinel can represent an omitted zero OR an unknown index. Skip both.
    for ship, order, creator, hull, name in rows:
        candidates[ship, order].update(variants.get((creator, hull, name), {None}))
    resolved = {
        key: next(iter(v))
        for key, v in candidates.items()
        if len(v) == 1 and None not in v
    }
    if not resolved:
        return {}
    groups = _groups(
        roots, sources[_SHIPS], warnings, set(resolved.values()), ships=True
    )
    result = {
        f"{ship}:1:{i}": groups[group][i]
        for (ship, i), group in resolved.items()
        if i in groups[group]
    }
    if result:
        warnings.append(
            "Имена кораблей восстановлены по историческим проектам. Смена группы имён в игре в базе не сохранена."
        )
    return result


def identity(db: sqlite3.Connection, game: Path, mods: list[Path]) -> dict:
    """Build JSON-ready dictionaries using only the supplied read-only inputs."""
    roots = [game, *mods]
    warnings = []
    sources = _sources(roots, warnings)
    return {
        "flags": _flags(db, roots, sources, warnings),
        "divisions": _divisions(db, roots, sources, warnings),
        "ships": _ships(db, roots, sources, warnings),
        "warnings": list(dict.fromkeys(warnings)),
    }
