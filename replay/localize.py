"""Подписи для одной кампании из её установки HOI4 и модов."""

import re
import sqlite3
from collections import defaultdict
from pathlib import Path

LANGUAGES = {"ru": "russian", "en": "english"}

# В history/states и шаблонах фракций важна вложенность. Например, изменения
# в блоке 1939.1.1 не являются начальными значениями. Повторы ключей допустимы.
_TOKEN = re.compile(r'#[^\n]*|"(?:\\.|[^"\\])*"|[^\s#{}="]+|[{}=]')


def _tokens(path):
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    return [t.strip('"') for t in _TOKEN.findall(text) if not t.startswith("#")]


def _fields(tokens):
    """Прямые присваивания в блоке. Блок-значение остаётся списком токенов."""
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
    """Сохраняем порядок слоёв, учитывая замену файлов и каталогов модами."""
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


# Формат Paradox допускает номер версии после двоеточия и ссылки $KEY$.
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

    def _resolve(self, key, stack=()):
        value = self.raw.get(key, "")
        if not value:
            return ""
        if "$" in value:
            if key in stack or len(stack) >= 12:
                return ""

            def expand(match):
                return self._resolve(match[1], (*stack, key)) or match[0]

            value = _REF.sub(expand, value)
        # Переменные текущего правительства, персонажей и т.п. без контекста
        # сейва не вычисляем. Не выдаём частичную подпись вместо названия.
        if any(mark in value for mark in ("$", "[", "]", "�")):
            return ""
        value = re.sub(r"§.|£\w+|@[A-Z0-9]{3}\b", "", value)
        return " ".join(value.replace(r"\n", " ").replace(r"\"", '"').split())

    def __call__(self, *keys):
        for key in keys:
            if key and (value := self._resolve(key)):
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
    # У ряда городов есть имя, но нет начальной ценности. Она может появиться
    # в ходе партии. Обратное тоже возможно, название области не подставляем.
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
        elif " " in key or not key.isascii():  # Пользовательское имя уже в сейве.
            result[key] = key
    return result


# Историческая партия. В ваниле общий ключ у CHI, PRC, MAN и RNG имеет
# одинаковое значение. Для коротких форм используем другие ключи самой игры.
_HISTORICAL = {
    "SOV": "SOV_communism",
    "PRC": "PRC_communism",
    "MAN": "MAN_JAP_fascism_autonomy_puppet",
    "SAU": "SAU_neutrality",
    "SPR_republican_spain": "SPR_communism",
    "SPR_anarchist_spain": "SPR_anarchist_spain_neutrality",
}
_HISTORICAL_BY_LANGUAGE = {
    "ru": {
        **_HISTORICAL,
        "SOV": "SOV_THE_USSR_NAME_COMMUNIST",
        "PRC": "PRC_communism_RU_Acc",
        "SPR_anarchist_spain": "SPR_anarchist_spain_neutrality_adj",
    },
    "en": {**_HISTORICAL, "USA": "USA_democratic", "ENG": "ENG_democratic"},
}


def _country(names, tag):
    if not tag:
        return ""
    if tag not in names.overrides:
        if (
            names.language == "ru"
            and tag == "USA"
            and "USA_democratic" not in names.overrides
            and (long := names("USA_democratic"))
        ):
            words = long.split()
            if len(words) == 3 and all(w[0].isupper() for w in words):
                return "".join(w[0] for w in words)
        keys = _HISTORICAL_BY_LANGUAGE.get(names.language, _HISTORICAL)
        if name := names(keys.get(tag)):
            return name
    return names(
        tag,
        tag + "_neutrality",
        tag + "_democratic",
        tag + "_communism",
        tag + "_fascism",
    )


def _countries(db, names, states):
    # В сейве есть неактивные заготовки Dxx. В Испании одна из них даже
    # имеет другую сторону до начала войны. Предпочитаем записи со столицей.
    variants = defaultdict(set)
    active = defaultdict(set)
    for tag, original, cosmetic, capital in db.execute(
        "SELECT DISTINCT tag, original, cosmetic, capital FROM countries"
    ):
        row = (original or "", cosmetic or "", capital)
        variants[tag].add(row)
        if capital:
            active[tag].add(row)
    result = {}
    for tag, rows in variants.items():
        rows = active.get(tag, rows)
        originals = {o for o, _, _ in rows if o}
        cosmetics = {c for _, c, _ in rows}
        original = next(iter(originals)) if len(originals) == 1 else ""
        cosmetic = next(iter(cosmetics)) if len(cosmetics) == 1 else ""
        base = _country(names, tag)
        if re.fullmatch(r"D\d+", tag):
            base = _country(names, cosmetic) or base or _country(names, original)
        elif not base:
            base = _country(names, cosmetic) or _country(names, original)
        if (
            tag == "RNG"
            and tag not in names.overrides
            and base
            and base == names("CHI")
        ):
            capitals = {str(c) for _, _, c in rows if c}
            if len(capitals) == 1 and (region := states.get(capitals.pop())):
                base = f"{base} ({region})"
        if base:
            result[tag] = base
    return result


# Классы парсера и отчётов отличаются от ключей игры. Например, artillery
# как буквальный ключ обозначает только вспомогательное подразделение.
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
    # По составному PK units выбираем только крылья в каждом кадре.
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
        # У роли transport_plane подпись слишком общая («Транспорт»).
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
    db: sqlite3.Connection, game: Path, mods: list[Path], language: str = "ru"
) -> dict:
    """Собрать JSON-словари один раз при открытии архива, без записи в БД.

    Каталоги модов идут в порядке загрузки. countries индексируется по тегу,
    factions — по factions.name, equipment — по игровым ключам. Ключи states,
    cities и vp — строки с ID области или провинции. vp хранит начальные очки из
    history/states, без последующих событий и изменений в сейве. Неизвестные
    переводы опускаются, клиент может показать исходный ключ.
    """
    roots = [game, *mods]
    names = _Names(roots, language)
    states, cities, vp = _map(db, roots, names)
    return {
        "countries": _countries(db, names, states),
        "states": states,
        "cities": cities,
        "vp": vp,
        "factions": _factions(db, roots, names),
        "equipment": _equipment(db, names),
        **_ruleset(db, roots, names),
    }


def translated_labels(db, game, mods, language, original):
    """Fill gaps from the import, retaining its victory points and region assignments."""
    translated = localize(db, game, mods, language)
    result = dict(original)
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
