"""Build a small, self-contained province index from the selected local map.

File format, little-endian: width, height, bytes per ID and layer mask (4×u32),
then a dense w*h raster of *actual* province IDs, optionally w*h elevation
bytes and w*h river palette indices. Rows always run from north to south.
"""

import re
import struct
import sys
from array import array
from collections import Counter
from pathlib import Path

from .core import store


def _map_files(roots):
    def lookup(name):
        p = Path(name.replace("\\", "/"))
        if ".." in p.parts or p.is_absolute():
            raise ValueError(f"Недопустимое имя файла карты {name}")
        return next(
            (
                root / "map" / p
                for root in reversed(roots)
                if (root / "map" / p).is_file()
            ),
            None,
        )

    names = {
        "definitions": "definition.csv",
        "provinces": "provinces.bmp",
        "heightmap": "heightmap.bmp",
        "rivers": "rivers.bmp",
    }
    settings = lookup("default.map")
    if settings:
        for line in settings.read_text("utf-8-sig", errors="replace").splitlines():
            m = re.match(r'\s*(\w+)\s*=\s*"?([^"#\s]+)', line)
            if m and m[1] in names:
                names[m[1]] = m[2]
    return {k: lookup(v) for k, v in names.items()}


def _bitmap(path, width, height, bits):
    if not path:
        raise ValueError("Не найден файл карты")
    if path.stat().st_size > width * height * (bits // 8 + 1) + 65536:
        raise ValueError(f"Слишком большой файл {path.name}")
    data = path.read_bytes()
    if len(data) < 54 or data[:2] != b"BM":
        raise ValueError(f"Повреждён заголовок {path.name}")
    offset, _, w, h, _, bpp, codec = struct.unpack_from("<IIiiHHI", data, 10)
    size = width * (bits // 8)
    stride = (size + 3) & ~3
    if (w, abs(h), bpp, codec) != (
        width,
        height,
        bits,
        0,
    ) or offset + stride * height > len(data):
        raise ValueError(f"Не подходит формат или размер {path.name}")
    order = range(height - 1, -1, -1) if h > 0 else range(height)
    return b"".join(
        data[offset + y * stride : offset + y * stride + size] for y in order
    )


def _points(db, ids, w, h, types):
    # Islands and thin, curved provinces may have their geometric centroid
    # outside. Move the marker to the closest cell belonging to the province.
    records = list(
        db.execute(
            "SELECT province,x,y,state,continent,land,impassable,landmass FROM provinces ORDER BY province"
        )
    )
    missing = {
        i: [x, y, float("inf"), x, y]
        for i, x, y, *_ in records
        if not (0 <= x < w and 0 <= y < h and ids[int(y) * w + int(x)] == i)
    }
    if missing:
        for pos, p in enumerate(ids):
            if p in missing:
                v = missing[p]
                y, x = divmod(pos, w)
                d = (x + 0.5 - v[0]) ** 2 + (y + 0.5 - v[1]) ** 2
                if d < v[2]:
                    v[2:] = d, x + 0.5, y + 0.5
    result = []
    for i, x, y, state, continent, land, blocked, mass in records:
        if i in missing:
            x, y = missing[i][3:]
        result.append(
            (
                i,
                round(x, 2),
                round(y, 2),
                state or 0,
                continent,
                land,
                blocked,
                mass or 0,
                types.get(i, ""),
            )
        )
    return result


def _leaders(db):
    # Older databases did not preserve the order of faction members.
    if not db.execute("PRAGMA table_info(faction_leaders)").fetchone():
        return {}
    changes = {}
    for frame, faction, tag in db.execute(
        "SELECT frame,faction,tag FROM faction_leaders ORDER BY frame,faction"
    ):
        history = changes.setdefault(f"F:{faction}", [])
        if not history or history[-1][1] != tag:
            history.append([frame, tag])
    return changes


def build_atlas(db, game: Path, mods: list[Path], dest: Path, warnings: list[str]):
    files = _map_files([game, *mods])
    meta = dict(db.execute("SELECT key,value FROM metadata"))
    w, h = int(meta["width"]), int(meta["height"])
    if w <= 0 or h <= 0 or w * h > 200_000_000:
        raise ValueError("Неподдерживаемый размер карты")
    colors = {
        i.to_bytes(3, "little"): p
        for i, p in db.execute("SELECT rgb,province FROM provinces")
    }
    if not colors:
        raise ValueError("В снимке нет провинций")
    raw = _bitmap(files["provinces"], w, h, 24)
    try:
        ids = array(
            "I" if max(colors.values()) > 65535 else "H",
            (colors[raw[pos : pos + 3]] for pos in range(0, len(raw), 3)),
        )
    except KeyError as e:
        raise ValueError("Цвета провинций в базе и текущей карте не совпадают") from e
    del raw
    types = {}
    if files["definitions"]:
        for line in (
            files["definitions"].read_text("utf-8-sig", errors="replace").splitlines()
        ):
            parts = line.split(";")
            if len(parts) >= 7 and parts[0].strip().isdigit():
                # Match the extra separator accepted by load_map in map.cpp.
                if (
                    len(parts) >= 9
                    and not parts[4]
                    and parts[5] in ("land", "lake", "sea")
                    and parts[6] in ("true", "false")
                ):
                    del parts[4]
                types[int(parts[0])] = parts[6].strip()
    provinces = _points(db, ids, w, h, types)
    pixels = Counter(ids)
    if sys.byteorder == "big":
        ids.byteswap()
    mask, layers = 0, []
    for bit, name in enumerate(["heightmap", "rivers"]):
        if not files[name]:
            continue
        try:
            layers.append(_bitmap(files[name], w, h, 8))
            mask |= 1 << bit
        except ValueError as exc:
            warnings.append(f"Дополнительный слой пропущен. {exc}")
    store(
        dest / "raster.gz",
        b"".join([struct.pack("<4I", w, h, ids.itemsize, mask), ids, *layers]),
    )
    # Only the borders of actual fronts need to be stroked individually.
    edges = {}
    for i, x, y, dx, dy in db.execute("""SELECT border,x,y,dx,dy FROM segments
            WHERE border IN (SELECT DISTINCT border FROM front_edges) ORDER BY border,seq"""):
        edges.setdefault(i, []).extend((x, y, x + dx, y + dy))
    required = {b for (b,) in db.execute("SELECT DISTINCT border FROM front_edges")}
    if required != edges.keys():
        raise ValueError("В атласе отсутствуют отрезки действующих фронтов")
    store(
        dest / "atlas.gz",
        {
            "width": w,
            "height": h,
            "provinces": provinces,
            "borders": edges,
            "colors": dict(db.execute("SELECT tag,rgb FROM colors")),
            "leaders": _leaders(db),
        },
    )
    return pixels
