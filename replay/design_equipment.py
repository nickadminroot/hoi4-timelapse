"""Reconstruct the designer for selected equipment on an immutable replay."""

import gzip
import io
import json
import math
import sqlite3
import subprocess
import sys
import tarfile
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple

from compression import zstd

from .design_effects import Bonus, History
from .design_equipment_profile import Profile, layout, matches, profile
from .localize import _Names
from .rules import _SCRIPT, _fields, _File, _number, _text, _tokens
from .saves import Saves, _frames, _originals, _sources

_LABELS = {
    "build_cost_ic": ("Цена единицы", "Unit cost"),
    "maximum_speed": ("Макс. скорость", "Max speed"),
    "armor_value": ("Броня", "Armour"),
    "soft_attack": ("Против пехоты", "Soft attack"),
    "hard_attack": ("Против техники", "Hard attack"),
    "ap_attack": ("Пробитие", "Piercing"),
    "breakthrough": ("Прорыв", "Breakthrough"),
    "defense": ("Защита", "Defence"),
    "hardness": ("Доля техники", "Hardness"),
    "reliability": ("Надёжность", "Reliability"),
    "air_range": ("Дальность", "Range"),
    "air_agility": ("Манёвренность", "Agility"),
    "air_attack": ("Воздушная атака", "Air attack"),
    "air_defence": ("Воздушная защита", "Air defence"),
    "air_ground_attack": ("Штурмовка", "Ground attack"),
    "air_bombing": ("Бомбардировка", "Bombing"),
    "thrust": ("Тяга", "Thrust"),
    "weight": ("Масса", "Weight"),
    "naval_speed": ("Скорость", "Speed"),
    "naval_range": ("Дальность", "Range"),
    "lg_attack": ("Лёгкие орудия", "Light attack"),
    "hg_attack": ("Тяжёлые орудия", "Heavy attack"),
    "torpedo_attack": ("Торпедная атака", "Torpedo attack"),
    "sub_attack": ("Против подлодок", "Depth charges"),
    "anti_air_attack": ("ПВО", "Anti-air"),
    "surface_detection": ("Поиск кораблей", "Surface detection"),
    "sub_detection": ("Поиск подлодок", "Sub detection"),
    "sub_visibility": ("Заметность ПЛ", "Sub visibility"),
    "carrier_size": ("Ангар", "Deck size"),
}
_UNITS = {
    "build_cost_ic": ("IC", "IC"),
    "maximum_speed": ("км/ч", "km/h"),
    "naval_speed": ("уз.", "kn"),
    "air_range": ("км", "km"),
    "naval_range": ("км", "km"),
    "reliability": ("%", "%"),
    "hardness": ("%", "%"),
}
_STATS = {
    "tank": "maximum_speed armor_value soft_attack hard_attack ap_attack air_attack breakthrough defense reliability hardness",
    "air": "maximum_speed air_range air_agility air_attack air_defence air_ground_attack air_bombing thrust weight reliability",
    "ship": "naval_speed naval_range carrier_size lg_attack hg_attack torpedo_attack anti_air_attack sub_attack armor_value sub_visibility sub_detection surface_detection reliability",
}


def _values(attrs, fitted, levels, data, bonus, keys):
    # Use the same order for a standalone design and every issued model.
    base, factors = Counter(), Counter()
    unknown = set() if attrs else set(keys)
    for key in keys & attrs.keys():
        value = _number(attrs[key].text)
        if value is None:
            unknown.add(key)
        else:
            base[key] = value
    parts = [(data.modules.get(m["type"]), 1) for m in fitted]
    for key, level in levels.items():
        if level:
            parts.append((data.upgrades.get(key), level))
    for part, count in parts:
        if part is None:
            unknown.update(keys)
            break
        # Direct upgrade modifiers and add_average_stats are not add_stats.
        # Omit affected values instead of assuming the same stacking rule.
        unknown.update(part.keys() & keys)
        unknown.update(part.get("add_average_stats", {}))
        for block, dest in (("add_stats", base), ("multiply_stats", factors)):
            for key, n in part.get(block, {}).items():
                if n is None:
                    unknown.add(key)
                else:
                    dest[key] += n * count
    base.update({k: 0 for k in bonus.flat if k in keys})
    values = {
        k: bonus.apply(k, n, factors[k]) for k, n in base.items() if k not in unknown
    }
    return values, factors, unknown


def _stats(kind, attrs, fitted, levels, data, agility, price, en, bonus=None):
    bonus = bonus or Bonus()
    values, factors, _ = _values(attrs, fitted, levels, data, bonus, _LABELS.keys())
    if kind == "air" and "air_agility" in values:
        # NAir documents this as an additive bonus per excess point of thrust.
        if (
            agility is not None
            and {"thrust", "weight"} <= values.keys()
            and not factors["air_agility"]
        ):
            excess = max(0, values["thrust"] - values["weight"]) * agility
            values["air_agility"] += bonus.apply(
                "air_agility", excess - bonus.flat["air_agility"]
            )
        else:
            del values["air_agility"]
    if price is not None:
        values["build_cost_ic"] = price
    result = []
    for key in ["build_cost_ic", *_STATS[kind].split()]:
        value = values.get(key)
        if value is None or not math.isfinite(value) or value < 0:
            continue
        if value == 0 and key == "build_cost_ic":
            continue
        unit = _UNITS.get(key, ("", ""))[en]
        result.append(
            {
                "key": key,
                "label": _LABELS[key][en],
                "unit": unit,
                "value": round(value * (100 if unit == "%" else 1), 5),
                "source": "line"
                if key == "build_cost_ic" and price is not None
                else "adjusted"
                if bonus.flat[key]
                or bonus.factors[key]
                or bonus.unit[key]
                or bonus.country[key]
                else "base",
            }
        )
    return result


def _comparison(series):
    # Keep an explicit zero if a weapon was removed between stages. An unknown
    # stat has no row on that stage. Limit the union, including optional stats.
    available = {
        s["key"]
        for stage in series["stages"]
        for s in stage.get("stats", [])
        if s["value"] or s["key"] in ("armor_value", "air_defence")
    }
    order = ["build_cost_ic", *_STATS[series["kind"]].split()]
    keys = [key for key in order if key in available][:10]
    for stage in series["stages"]:
        if "stats" in stage:
            stage["stats"] = [s for s in stage["stats"] if s["key"] in keys]


class _Quote(NamedTuple):
    frame: int
    path: str
    line: int
    cost: float


def _quote(db, series, stage):
    # Price from the exact snapshot. A later line can include new modifiers.
    # A refit or conversion buys a different operation. Ambiguous quotes stay out.
    quote = db.execute(
        """
        SELECT p.frame,min(p.line),min(p.cost),max(p.cost) FROM production p
        CROSS JOIN models m USING(frame,model)
        WHERE p.frame=? AND p.tag=? AND p.kind=?
        AND p.model=? AND m.revision=? AND p.conversion=0 AND p.repair=0
        AND p.active>0 AND p.speed>0 AND p.cost>0
        GROUP BY p.frame ORDER BY p.frame LIMIT 1""",
        (
            stage["first"],
            series["tag"],
            "N" if series["kind"] == "ship" else "M",
            stage["model"],
            stage["revision"],
        ),
    ).fetchone()
    if quote and quote[2] == quote[3]:
        kind = "naval" if series["kind"] == "ship" else "military"
        path = f"countries/{series['tag']}/production/{kind}_lines"
        return _Quote(quote[0], path, quote[1], quote[2])


def _blocks(body):
    return {k.text: v for k, v in _fields(body or [])}


def _price(records, quote, model):
    if not quote:
        return None
    # Some game versions save is_converting where the importer expected
    # converting. Only a positively matched, ordinary line is a unit price.
    text = records.get((quote.frame, quote.path), "")
    for name, spec in _fields(_tokens(text, _SCRIPT, _File(0, "save"), [])):
        if name.text != quote.path.rsplit("/", 1)[-1]:
            continue
        line = _blocks(spec.body)
        if not {"id", "equipment_variant_index", "cost"} <= line.keys():
            continue
        if _text(_blocks(line["id"].body), "id") != str(quote.line):
            continue
        if _text(_blocks(line["equipment_variant_index"].body), "id") != str(model):
            continue
        for key, value in line.items():
            if any(
                word in key for word in ("conver", "refit", "repair")
            ) and value.text not in ("0", "no", "false"):
                return None
        if _number(line["cost"].text) == quote.cost:
            return quote.cost
    return None


def _variant(text, chassis, stage, parent):
    # Inspect just the matching chassis. Verify the identity and saved modules
    # against the import before trusting any fields omitted by the SQLite schema.
    for name, spec in _fields(_tokens(text, _SCRIPT, _File(0, "save"), [])):
        if name.text != chassis:
            continue
        fields = _blocks(spec.body)
        id_ = fields.get("id")
        if not id_ or _text(_blocks(id_.body), "id") != str(stage["model"]):
            continue
        src = fields.get("parent_id")
        if (src and _text(_blocks(src.body), "id")) != (
            str(parent) if parent else None
        ):
            continue
        if _text(fields, "creator") != stage["creator"]:
            continue
        modules = sorted(
            (k.text, v.text)
            for k, v in _fields(
                (fields["modules"].body or []) if "modules" in fields else []
            )
            if v.text not in ("empty", "none")
        )
        if modules != sorted((m["slot"], m["type"]) for m in stage["modules"]):
            continue
        return fields
    return {}


def _levels(text, chassis, stage, parent):
    return _upgrade_levels(_variant(text, chassis, stage, parent))


def _upgrade_levels(fields):
    if "upgrades" in fields:
        group = _blocks(fields["upgrades"].body).get("upgrades")
        levels = {}
        for pair in group.body if group and group.body else []:
            if not pair.body or len(pair.body) != 2:
                return {}
            key, n = (v.text for v in pair.body)
            if not n.isdecimal() or key in levels:
                return {}
            levels[key] = int(n)
        return levels
    return {}


def _selected_saves(root, source, wanted):
    db = root / "campaign.sqlite"
    if (root / "saves.pack").is_file():
        saves = Saves(source, db, root)
        for frame in sorted(wanted):
            yield frame, saves.read(frame, published=True)
        return
    # Solid archive: skip other members in a single pass. Authenticate each
    # selected member against the import's ordinal, length and SHA-256.
    frames = _frames(db)
    with closing(_originals(_sources(source))) as members:
        for frame, src in zip(frames, members):
            if frame.number in wanted:
                yield frame.number, frame.verify(src.read(frame.size + 1))
                if frame.number == max(wanted):
                    break


def _inspect(inspector, path, tokens, requests):
    # Frame replies by byte count. Neither a quoted newline nor an absent
    # path may shift the following replies onto another model or country.
    data = "".join(
        f"{depth} {limit}\t{key}\n" for key, (depth, limit) in requests.items()
    )
    result = subprocess.run(
        [inspector, path, "--batch", "--tokens", tokens],
        check=False,
        input=data.encode(),
        capture_output=True,
    )
    if result.returncode:
        if b"Unknown option --batch" not in result.stderr:
            raise ValueError("Could not inspect design snapshot")
        # Older local installations may predate the multi-path reader.
        parts = {}
        for key, (depth, limit) in requests.items():
            one = subprocess.run(
                [
                    inspector,
                    path,
                    key,
                    "--tokens",
                    tokens,
                    "--depth",
                    str(depth),
                    "--limit",
                    str(limit),
                ],
                check=False,
                capture_output=True,
            )
            if not one.returncode:
                parts[key] = one.stdout.decode("utf-8", errors="replace")
        return parts
    stream = io.BytesIO(result.stdout)
    parts = {}
    for key in requests:
        size = int(stream.readline())
        text = stream.read(size)
        if len(text) != size:
            raise ValueError("Truncated design snapshot")
        parts[key] = text.decode("utf-8", errors="replace")
    if stream.read(1):
        raise ValueError("Unexpected design snapshot response")
    return parts


def _recover(root, meta, data, targets, temp, history=None):
    from .library import PARSER, _dictionary

    inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    if not targets or not data.roots or not inspector.is_file():
        return {}
    archive = root / "recording" / "saves.tar.zst"
    source = (
        archive if archive.is_file() else root / (meta.get("source") or "recording")
    )
    records = {}
    try:
        table = nullcontext(data.tokens) if data.tokens else _dictionary(data.roots[0])
        with (
            table as tokens,
            closing(_selected_saves(root, source, targets)) as saves,
            ThreadPoolExecutor(3) as readers,
        ):

            def inspect(item):
                frame, raw = item
                path = temp / f"{frame}.hoi4"
                try:
                    path.write_bytes(raw)
                    requests = dict.fromkeys(sorted(targets[frame]), (5, 30000))
                    if history is not None:
                        requests.update(history.selectors(frame))
                    return frame, raw, _inspect(inspector, path, tokens, requests)
                except (OSError, ValueError) as exc:
                    print(f"Skipped design snapshot {frame}: {exc}", file=sys.stderr)
                    return frame, raw, None
                finally:
                    path.unlink(missing_ok=True)

            for frame, raw, parts in readers.map(inspect, saves, buffersize=3):
                if parts is None:
                    continue
                for key in targets[frame]:
                    records[frame, key] = parts.get(key, "")
                if history is not None:
                    history.at(frame, raw, tokens, parts)
    except (
        OSError,
        ValueError,
        EOFError,
        tarfile.TarError,
        zipfile.BadZipFile,
        zstd.ZstdError,
        sqlite3.Error,
    ) as exc:
        # Preserve completed snapshots, but never silently cache a broken tape.
        print(f"Incomplete design history: {exc}", file=sys.stderr)
    return records


def _selection(db, designs, film):
    ids = {
        key
        for chapter in film.get("finale", [])
        if chapter.get("compare") == "designs"
        for key in chapter.get("series", designs.get("picks", []))
    }
    for series in designs["series"]:
        if series["id"] not in ids or series["kind"] not in _STATS:
            continue
        for stage in series["stages"]:
            # Identical layouts can be grouped into a stage. Use its named
            # representative only, and never cross a replay rollback.
            row = db.execute(
                """
                SELECT d.type,d.parent,m.frame FROM designs d
                JOIN models m ON m.model=d.model AND m.revision=d.revision
                JOIN frames a ON a.frame=? JOIN frames b ON b.frame=? AND a.run=b.run
                WHERE d.model=? AND d.revision=? AND m.frame=a.frame AND b.frame>=a.frame
                ORDER BY m.frame LIMIT 1""",
                (stage["first"], stage["last"], stage["model"], stage["revision"]),
            ).fetchone()
            if row:
                yield series, stage, *row, _quote(db, series, stage)


def enrich(db, designs, root, film, *, divisions=None, full=False):
    """Add slots, level counters and design stats only to featured revisions."""
    root = Path(root).resolve()
    selected = list(_selection(db, designs, film))
    if not selected and not any(
        d.get("formation") for s in designs["series"] for d in s["stages"]
    ):
        return
    en = film.get("language") == "en"
    meta, data, agility = {}, Profile(), None
    with TemporaryDirectory() as folder:
        temp = Path(folder)
        try:
            meta = json.loads((root / "campaign.json").read_bytes())
            with gzip.open(root / "rules.gz") as src:
                rules = json.load(src)
            if meta.get("fingerprint") == rules.get("fingerprint"):
                data = profile(root, meta, {s["kind"] for s, *_ in selected}, temp)
                agility = (
                    rules.get("defines", {})
                    .get("NDefines.NAir.THRUST_WEIGHT_AGILITY_FACTOR", {})
                    .get("value")
                )
        except (OSError, ValueError, EOFError, tarfile.TarError, zstd.ZstdError):
            pass
        names = _Names(data.roots, "en" if en else "ru")

        def label(slot):
            return names(slot, f"EQ_MOD_SLOT_{slot}_TITLE") or (
                "Slot" if en else "Слот"
            )

        targets = defaultdict(set)
        for series, stage, key, _, frame, quote in selected:
            if series["kind"] == "tank" and stage["modules"]:
                targets[frame].add("equipments/" + key)
            if quote:
                targets[quote.frame].add(quote.path)
        history = None
        if divisions is not None and data.roots:
            history = History(db, data, rules, selected, divisions, targets)
        records = _recover(root, meta, data, targets, temp, history)
        if history is not None:
            history.update_divisions(records)
            if full:
                designs["missingFrames"] = sorted(
                    set(history.revisions) - {i for i, _ in history.snapshots}
                )

        for series, stage, key, parent, frame, quote in selected:
            for field in ("stats", "slots", "upgrades", "effects"):
                stage.pop(field, None)
            attrs, slots = data.chassis(key)
            kind = series["kind"]
            cells = layout(slots, data.positions.get(kind, {}), stage["modules"], label)
            if cells:
                stage["slots"] = cells
            levels = _levels(
                records.get((frame, "equipments/" + key), ""), key, stage, parent
            )
            if levels:
                stage["upgrades"] = [
                    {
                        "type": k,
                        "label": names(k) or ("Upgrade" if en else "Улучшение"),
                        "level": n,
                    }
                    for k, n in levels.items()
                ]
            bonus = Bonus()
            if history is not None:
                bonus, _ = history.gear(
                    frame, series["tag"], stage["revision"], records, kind
                )
            stats = _stats(
                kind,
                attrs if matches(slots, stage["modules"]) else {},
                stage["modules"],
                levels,
                data,
                agility,
                _price(records, quote, stage["model"]),
                en,
                bonus,
            )
            if history is not None and (frame, series["tag"]) in history.snapshots:
                stage["effects"] = {
                    "frame": frame,
                    "equipment": bonus.report(
                        {v["key"] for v in stats if v["source"] == "adjusted"}
                    ),
                }
            if stats:
                stage["stats"] = stats
        for series in {s["id"]: s for s, *_ in selected}.values():
            if not full:
                _comparison(series)
        from . import design_art

        design_art.enrich(designs, selected, data, meta.get("created"))
