"""Resolve labels using the HOI4 installation and mods for a single campaign."""

import re
import sqlite3
from pathlib import Path
from typing import NamedTuple

COUNTRY_NAMES_VERSION = 2
LANGUAGES = {"ru": "russian", "en": "english"}

# Nesting matters in history/states and faction templates. Changes inside a
# 1939.1.1 block are separate from initial values. Keys can repeat.
_TOKEN = re.compile(r'#[^\n]*|"(?:\\.|[^"\\])*"|[^\s#{}="]+|[{}=]')


def _tokens(path):
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    return [t.strip('"') for t in _TOKEN.findall(text) if not t.startswith("#")]


def _fields(tokens):
    """Yield direct assignments in a block, keeping nested values as token lists."""
    i = 0
    while i + 2 < len(tokens):
        if tokens[i + 1] != "=":
            i += 1
            continue
        key, value = tokens[i], tokens[i + 2]
        i += 3
        if value == "{":
            start, depth = i, 1
            while i < len(tokens) and depth:
                if tokens[i] == "{":
                    depth += 1
                elif tokens[i] == "}":
                    depth -= 1
                i += 1
            value = tokens[start : i - 1]
        yield key, value


def _files(roots, folder, pattern):
    """Preserve layer order and respect file and directory overrides from mods."""
    files = {}
    for layer, root in enumerate(roots):
        descriptor = root / "descriptor.mod"
        if descriptor.is_file():
            for key, path in _fields(_tokens(descriptor)):
                if key == "replace_path" and isinstance(path, str):
                    files = {
                        p: v for p, v in files.items() if not p.is_relative_to(path)
                    }
        for path in (root / folder).glob(pattern):
            rel = path.relative_to(root)
            files[rel] = (layer, "replace" in rel.parts, path)
    return [path for _, _, path in sorted(files.values())]


# Paradox allows a version number after the colon and $KEY$ references.
_LINE = re.compile(r'^[ \t]*([^\s#:"]+):\d*[ \t]*"((?:[^"\\\n]|\\.)*)"', re.MULTILINE)
_REF = re.compile(r"\$([\w.\-]+)(?:\|[^$]*)?\$")


class _Names:
    def __init__(self, roots, language):
        self.language = language
        header = "l_" + LANGUAGES[language]
        self.raw = {}
        self.overrides = set()
        for path in _files(roots, "localisation", "**/*.yml"):
            if "_l_" in path.stem and not path.stem.endswith("_" + header):
                continue
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            if not re.search(rf"(?m)^\s*{header}\s*:", text):
                continue
            entries = dict(_LINE.findall(text))
            self.raw.update(entries)
            if not path.is_relative_to(roots[0] / "localisation"):
                self.overrides.update(entries)

    def _resolve(self, key, stack=(), *, overlord_adj=""):
        if key == "OVERLORDADJ" and overlord_adj:
            return overlord_adj
        value = self.raw.get(key, "")
        if not value:
            return ""
        if "$" in value:
            if key in stack or len(stack) >= 12:
                return ""

            def expand(match):
                return (
                    self._resolve(match[1], (*stack, key), overlord_adj=overlord_adj)
                    or match[0]
                )

            value = _REF.sub(expand, value)
        # Government and character variables need the context of a save.
        # Discard unresolved names to avoid displaying partial labels.
        if any(mark in value for mark in ("$", "[", "]", "�")):
            return ""
        value = re.sub(r"§.|£\w+|@[A-Z0-9]{3}\b", "", value)
        return " ".join(value.replace(r"\n", " ").replace(r"\"", '"').split())

    def __call__(self, *keys, overlord_adj=""):
        for key in keys:
            if key and (value := self._resolve(key, overlord_adj=overlord_adj)):
                return value
        return ""


def _map(db, roots, names):
    provinces = dict(
        db.execute("SELECT province, state FROM provinces WHERE state > 0")
    )
    keys = {state: f"STATE_{state}" for state in set(provinces.values())}
    vp = {}
    for path in _files(roots, "history/states", "*.txt"):
        for key, block in _fields(_tokens(path)):
            if key != "state" or not isinstance(block, list):
                continue
            state = dict(_fields(block))
            if not isinstance(state.get("id"), str) or not state["id"].isdecimal():
                continue
            number = int(state["id"])
            if number not in keys:
                continue
            if isinstance(state.get("name"), str):
                keys[number] = state["name"]
            for field, values in _fields(state.get("history", [])):
                if field != "victory_points" or not isinstance(values, list):
                    continue
                for p, v in zip(values[::2], values[1::2]):
                    if not p.isdecimal() or provinces.get(int(p)) != number:
                        continue
                    if re.fullmatch(r"\d+(?:\.\d+)?", v):
                        weight = float(v)
                        vp[str(int(p))] = int(weight) if weight.is_integer() else weight
    states = {
        str(i): name for i, key in keys.items() if (name := names(key, f"STATE_{i}"))
    }
    # Named cities can gain victory points later. A province with victory
    # points can also lack a city name. Keep the state name separate.
    cities = {str(p): name for p in provinces if (name := names(f"VICTORY_POINTS_{p}"))}
    return states, cities, vp


def _factions(db, roots, names):
    templates = {}
    for path in _files(roots, "common/factions/templates", "*.txt"):
        for key, block in _fields(_tokens(path)):
            if isinstance(block, list):
                name = dict(_fields(block)).get("name")
                if isinstance(name, str):
                    templates[key] = name
    result = {}
    for (key,) in db.execute("SELECT DISTINCT name FROM factions WHERE name != ''"):
        if name := names(templates.get(key), key):
            result[key] = name
        elif " " in key or not key.isascii():  # The save contains a custom name.
            result[key] = key
    return result


class _Country(NamedTuple):
    frame: int
    tag: str
    cosmetic: str
    original: str
    party: str | None
    autonomy: str | None
    overlord: str | None

    def tags(self):
        return tuple(
            dict.fromkeys(filter(None, (self.cosmetic, self.tag, self.original)))
        )


def latest_countries(db):
    # countries retains annexed countries and unused civil-war slots. A row in
    # nations marks an actual government. Only use capital as a fallback for
    # tags without any such row. Frame order also handles rollbacks.
    last = db.execute("""WITH last AS (
        SELECT tag, coalesce(max(CASE WHEN capital > 0 THEN frame END), max(frame)) AS frame
        FROM countries GROUP BY tag)
        SELECT frame,tag,cosmetic,original FROM last JOIN countries USING(frame,tag)""")
    result = {t: _Country(f, t, c, o, None, None, None) for f, t, c, o in last}
    tables = {
        r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if "nations" not in tables:
        return result
    accounts = "industry_accounts" in tables
    master = "a.overlord" if accounts else "NULL"
    join = "LEFT JOIN industry_accounts a USING(frame,tag)" if accounts else ""
    for row in db.execute(f"""WITH last AS (SELECT tag,max(frame) AS frame FROM nations GROUP BY tag)
        SELECT frame,tag,cosmetic,original,ruling_party,autonomy,{master}
        FROM last JOIN countries USING(frame,tag) JOIN nations USING(frame,tag) {join}"""):
        result[row[1]] = _Country(*row)
    return result


def _country_keys(country, tag):
    party = country.party
    if country.autonomy or country.overlord:
        # Specific subject and autonomy keys precede generic forms. Mods may
        # supply their own party names, autonomy levels and cosmetic tags.
        stems = [tag]
        if country.overlord:
            stems.insert(0, f"{tag}_{country.overlord}")
        for stem in stems:
            for suffix in (country.autonomy, "subject"):
                if suffix:
                    if party:
                        yield f"{stem}_{party}_{suffix}"
                    yield f"{stem}_{suffix}"
    if party:
        yield f"{tag}_{party}"
    yield tag


def _countries(db, names, countries):
    result = {}
    for tag, country in countries.items():
        adj = ""
        if country.overlord:
            # An annexed subject's last day need not be the overlord's last day.
            master = db.execute(
                """SELECT cosmetic,tag,original,ruling_party FROM countries
                LEFT JOIN nations USING(frame,tag) WHERE frame=? AND tag=?""",
                (country.frame, country.overlord),
            ).fetchone()
            if master:
                for base in filter(None, master[:3]):
                    adj = names(
                        f"{base}_{master[3]}_ADJ" if master[3] else None, f"{base}_ADJ"
                    )
                    if adj:
                        break
        for base in country.tags():
            name = names(*_country_keys(country, base), overlord_adj=adj)
            if name:
                result[tag] = name
                break
    return result


# Parser and report categories differ from game keys. The literal key
# artillery, for instance, refers only to the support company.
_CLASS_KEYS = {
    "aircraft": "air_equipment",
    "armor": "EQUIPMENT_ARMOR",
    "anti_air": "EQUIPMENT_ANTI_AIR",
    "anti_tank": "EQUIPMENT_ANTI_TANK",
    "artillery": "EQUIPMENT_ARTILLERY",
    "tank": "category_tanks",
    "tank_aa": "category_self_propelled_anti_air",
    "tank_artillery": "category_self_propelled_artillery",
    "tank_destroyer": "category_tank_destroyers",
    "tank_flame": "sp_land_flamethrower_tank",
    "tank_amphibious": "EQUIPMENT_AMPHIBIOUS",
    "air_transport": "transport_plane",
    "naval_bomber": "nav_bomber",
    "strategic_bomber": "strat_bomber",
    "tactical_bomber": "tac_bomber",
    "civilian_factory": "industrial_complex",
    "military_factory": "arms_factory",
    "naval_fort": "coastal_bunker",
    "port": "naval_base",
    "refinery": "synthetic_refinery",
    "flame": "sp_land_flamethrower_tank",
    "support": "support_equipment",
    "train": "train_equipment",
    "other": "COMBAT_LOG_BATTLE_LOSS_OTHER",
    "bus": "SWE_per_albin_bus_idea",
}


def _equipment(db, names):
    keys = set()
    # Use the composite primary key of units to select only air wings in each frame.
    for columns, source in (
        ("type, category", "designs"),
        ("module, slot", "modules"),
        ("type", "battalions"),
        ("definition", "ships"),
        ("definition, killer_definition", "sunk_ships"),
        ("role", "frames f CROSS JOIN units u ON u.frame=f.frame AND u.kind='W'"),
        ("building", "production"),
        ("building", "industry_buildings"),
        ("category", "reports"),
        ("resource", "trade"),
        ("resource", "line_resources"),
    ):
        for row in db.execute(f"SELECT DISTINCT {columns} FROM {source}"):
            keys.update(row)
    result = {}
    for key in sorted(k for k in keys if k and k != "none"):
        alias = None if key in names.overrides else _CLASS_KEYS.get(key)
        preferred = alias or key
        # The transport_plane role has a generic label ("Transport").
        exact = None
        if preferred == "transport_plane" and preferred not in names.overrides:
            exact = "transport_plane_equipment"
        if label := names(
            exact,
            alias,
            key,
            f"EQ_MOD_SLOT_{key}_TITLE",
            "PRODUCTION_MATERIALS_" + key.upper(),
        ):
            result[key] = label
    return result


def _ruleset(db, roots, names):
    terms, regions, zone = {}, {}, {}
    for key in names.raw:
        if not key.startswith("raid_type_") or key.endswith(("_desc", "_tt")):
            continue
        if title := names(key):
            terms[key] = title
    for path in _files(roots, "map/strategicregions", "*.txt"):
        for key, data in _fields(_tokens(path)):
            if key != "strategic_region" or not isinstance(data, list):
                continue
            region = dict(_fields(data))
            number = region.get("id")
            if not isinstance(number, str) or not number.isdigit():
                continue
            name = region.get("name")
            label = names(name, "STRATEGICREGION_" + number)
            if label or names.language == "ru":
                regions[number] = label or name or number
            for province in region.get("provinces", []):
                if province.isdigit():
                    zone[province] = int(number)
    if db.execute("PRAGMA user_version").fetchone()[0] >= 3:
        for table, cols in (
            (
                "nations",
                "autonomy,ruling_party,ideology,current_focus,economy_law,trade_law,conscription_law",
            ),
            ("focus_sets", "focus"),
            ("idea_sets", "idea,category"),
            ("modifier_sets", "modifier"),
            ("research", "technology,design_team"),
            ("tech_sets", "technology"),
            ("special_projects", "project,building"),
            ("national_resources", "resource"),
            ("party_profiles", "name,long_name,ideology,leader_token,leader_name"),
            ("party_popularity", "party"),
            ("advisor_sets", "slot,token,name"),
            ("air_missions", "executing"),
        ):
            for row in db.execute(f"SELECT DISTINCT {cols} FROM {table}"):
                for k in row:
                    if (
                        k
                        and k not in terms
                        and (
                            label := names(
                                k, "PRODUCTION_MATERIALS_" + k.upper(), k.upper()
                            )
                        )
                    ):
                        terms[k] = label
    return {"terms": terms, "regions": regions, "zone": zone}


def localize(
    db: sqlite3.Connection,
    game: Path,
    mods: list[Path],
    language: str = "ru",
    *,
    countries=None,
) -> dict:
    """Build JSON dictionaries once when opening the archive, without database writes.

    Supply mod directories in load order. The countries dictionary uses tags,
    factions uses factions.name and equipment uses game keys. The keys in
    states, cities and vp are state or province IDs as strings. The vp values
    come from the initial history/states data and exclude subsequent events
    and changes in saves. Omit missing translations so that the client can
    display the original key.
    """
    roots = [game, *mods]
    names = _Names(roots, language)
    states, cities, vp = _map(db, roots, names)
    return {
        "countries": _countries(
            db, names, countries if countries is not None else latest_countries(db)
        ),
        "countryNamesVersion": COUNTRY_NAMES_VERSION,
        "states": states,
        "cities": cities,
        "vp": vp,
        "factions": _factions(db, roots, names),
        "equipment": _equipment(db, names),
        **_ruleset(db, roots, names),
    }


def translated_labels(db, game, mods, language, original, *, countries=None):
    """Fill gaps from the import, retaining its victory points and region assignments."""
    translated = localize(db, game, mods, language, countries=countries)
    result = dict(original, countryNamesVersion=COUNTRY_NAMES_VERSION)
    for field in (
        "countries",
        "states",
        "cities",
        "factions",
        "equipment",
        "terms",
        "regions",
    ):
        result[field] = original.get(field, {}) | translated[field]
    return result
