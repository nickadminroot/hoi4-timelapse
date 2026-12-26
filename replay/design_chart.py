"""Self-contained, printable SVG using only the canonical observations."""

import gzip
import json
import re
from collections import Counter, defaultdict
from textwrap import wrap
from xml.sax.saxutils import escape

from .design_history import KINDS

_TITLES = {
    "division": ("Дивизии", "Divisions"),
    "tank": ("Танки", "Tanks"),
    "air": ("Авиация", "Aircraft"),
    "ship": ("Корабли", "Ships"),
}
_INK, _MUTED, _GREEN, _RUST = "#192d36", "#50646e", "#117568", "#aa4c2f"


def countries(root, language):
    from .movie_labels import dictionary

    path = root / ("labels-en.gz" if language == "en" else "labels.gz")
    if (root / "campaign.json").is_file() and (root / "labels.gz").is_file():
        path = dictionary(root, language)
    if path.is_file():
        with gzip.open(path) as f:
            return json.load(f).get("countries", {})
    return {}


def _order(rows, link):
    # Visit each fork's parent once, then its children in game order.
    children = defaultdict(list)
    for row in sorted(rows, key=lambda d: (d["samples"][0][0], d["revision"])):
        children[row[link]].append(row)
    stack = list(reversed(children[None]))
    while stack:
        d = stack.pop()
        yield d
        stack.extend(reversed(children[d["id"]]))


def _spans(samples):
    start = prev = None
    for frame in samples:
        if prev is not None and frame != prev + 1:
            yield start, prev
            start = None
        if start is None:
            start = frame
        prev = frame
    if start is not None:
        yield start, prev


def _num(n, estimate=False):
    if n is None:
        return "—"
    digits = 2 if 0 < n < 1 else 0
    return ("≈ " if estimate else "") + f"{n:,.{digits}f}".replace(",", "\u202f")


def _composition(d):
    parts = Counter()
    for unit in d["line"] + d["support"]:
        parts[unit["label"]] += unit["count"]
    grid = d.get("formation", {}).get("grid") or {}
    for unit in (grid.get("regimental") or {}).get("cells", []):
        parts[unit["label"]] += 1
    for module in d["modules"]:
        parts[module["label"]] += 1
    return parts


def _changes(row, prior):
    current = _composition(row)
    if prior:
        current.subtract(_composition(prior))
    changes = []
    for name, n in current.items():
        if not n:
            continue
        prefix = ("+" if n > 0 else "−") if prior else ""
        count = f"{abs(n)} × " if abs(n) != 1 else ""
        changes.append(prefix + count + name)
    previous = {v["type"]: v["level"] for v in (prior or {}).get("upgrades", [])}
    for u in row.get("upgrades", []):
        value = u["level"]
        old = previous.get(u["type"])
        if old != value and (old is not None or value):
            changes.append(
                u["label"] + " " + (f"{old} → " if old is not None else "") + str(value)
            )
    return wrap("  ·  ".join(changes), width=134)


def chart(report, tag, kind, name, language, *, deployed=False):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", tag) or kind not in KINDS:
        raise ValueError("Invalid chart")
    en = language == "en"

    def tr(a, b):
        return b if en else a

    land = kind == "division"
    ship = kind == "ship"
    link = "fieldPrevious" if land and deployed else "previous"
    versions = report["versions"]
    rows = list(
        _order(
            [d for d in versions.values() if d["tag"] == tag and d["kind"] == kind],
            link,
        )
    )
    if not rows:
        raise ValueError("No observations for this chart")
    frames = report["frames"]
    start = frames[0][2]
    span = max(1, frames[-1][2] - start)
    left, width = 550, 645

    def x(frame):
        return left + width * (frames[frame - report["first"]][2] - start) / span

    notes = [_changes(row, versions.get(row[link])) for row in rows]
    h = 302 + 58 * len(rows) + 21 * sum(map(len, notes))
    elements = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="1720" height="{h}" viewBox="0 0 1720 {h}" font-family="DejaVu Sans, Arial, sans-serif">'
    ]

    def rect(a, b, w, height, color):
        elements.append(
            f'<rect x="{a:.2f}" y="{b}" width="{w:.2f}" height="{height}" fill="{color}"/>'
        )

    def text(a, b, label, size=17, color=_INK, anchor="start", weight=400):
        value = escape(str(label))
        elements.append(
            f'<text x="{a:.2f}" y="{b}" font-size="{size}" text-anchor="{anchor}" font-weight="{weight}" fill="{color}">{value}</text>'
        )

    def number(a, b, label):
        text(a, b, label, 19, _INK, "end", 600)

    def bar(a, b, y, height, color):
        lo = min(x(a), left + width - 3)
        rect(lo, y, max(3, x(b) - lo), height, color)

    rect(0, 0, 1720, h, "#faf9f4")
    rect(0, 0, 1720, 8, _GREEN)
    text(
        48,
        50,
        f"{tr('ХРОНОС', 'CHRONOS')}    /    {tag}    /    {tr('ВЕТКА', 'BRANCH')} {report['run']}",
        16,
        _GREEN,
        weight=700,
    )
    text(
        48,
        103,
        f"{name}  ·  {_TITLES[kind][en]}",
        min(39, 1950 / max(1, len(name) + 14)),
        weight=700,
    )
    text(1670, 52, tr("ВЕРСИИ", "VERSIONS"), 15, _MUTED, "end", 700)
    text(1670, 103, len(rows), 42, _INK, "end", 700)
    mode = (
        tr("По развёрнутым частям", "Deployed formations")
        if deployed
        else tr("По участию в боях", "Combat participants")
    )
    text(
        48,
        141,
        mode if land else tr("По родительским моделям", "Model ancestry"),
        17,
        _MUTED,
    )
    ticks = []
    for i in range(5):
        frame, day, _ = min(frames, key=lambda f: abs(f[2] - start - span * i / 4))
        if ticks and x(frame) - x(ticks[-1]) < 120:
            continue
        ticks.append(frame)
        text(x(frame), 141, day[:10], 16, _MUTED, "middle")

    def heading(a, label, align="end"):
        text(a, 192, label, 16, _INK, align, 700)

    heading(48, tr("Версия", "Version"), "start")
    heading(221, tr("Пред.", "From"))
    heading(
        250, tr("Состав", "Composition") if land else tr("Назначение", "Role"), "start"
    )
    heading(
        1350,
        tr("В строю · пик", "Peak fielded")
        if land
        else tr("Морской IC", "Naval IC")
        if ship
        else "IC",
    )
    heading(
        1515,
        tr("В боях", "In combat")
        if land
        else tr("Корпуса", "Hulls")
        if ship
        else tr("Выпуск", "Built"),
    )
    heading(
        1670,
        tr("Общие части", "Shared units")
        if land
        else tr("В боях", "In combat")
        if ship
        else tr("Переделано", "Converted"),
    )
    players = report["players"]
    known = players["periods"].get(tag, [])
    if known:
        rect(left, 176, width, 9, "#dee6e3")
        for a, b in known:
            bar(a, b, 176, 9, "#d6ab57")
    rect(48, 207, 1622, 2, "#b7c7c5")
    y = 210
    for i, d in enumerate(rows):
        lines = notes[i]
        height = 58 + 21 * len(lines)
        if i % 2 == 0:
            rect(48, y, 1622, height, "#edf2ef")
        for frame in ticks:
            rect(x(frame), y, 1, 52, "#ccd8d6")
        text(54, y + 36, "#" + str(d["revision"]), 18, _GREEN, weight=700)
        parent = versions.get(d[link])
        if parent:
            text(221, y + 36, "#" + str(parent["revision"]), 17, _MUTED, "end")
        title = d["title"]
        text(250, y + 24, title, min(17, 390 / max(1, len(title))), weight=700)
        if land:
            count = sum(v["count"] for v in d["line"])
            support = sum(v["count"] for v in d["support"])
            sub = f"{tr('Бат.', 'Bn')} {count}   ·   {tr('Поддержка', 'Support')} {support}"
        else:
            sub = d["name"]
        text(250, y + 45, sub, min(15, 420 / max(1, len(sub))), _MUTED)
        for a, b in _spans(s[0] for s in d["samples"]):
            bar(a, b, y + 18, 12, _GREEN)
        for a, b in _spans(s[0] for s in d["samples"] if s[2]):
            bar(a, b, y + 34, 6, _RUST)
        number(1350, y + 36, _num(d["fielded"]) if land else _num(d["ic"], True))
        number(
            1515,
            y + 36,
            _num(d["combat"])
            if land
            else _num(d["produced"], d["estimatedProduction"]),
        )
        n = (
            d["transferred" if deployed else "shared"]
            if land
            else d["combat"]
            if ship
            else d["converted"]
        )
        number(
            1670,
            y + 36,
            _num(n, d["estimatedProduction"] if not ship and not land else False),
        )
        for j, line in enumerate(lines):
            text(250, y + 65 + 21 * j, line, 15, _GREEN if parent else _MUTED)
        y += height
    legend = [
        (
            _GREEN,
            tr("В строю", "Fielded")
            if land
            else tr("Производство или применение", "Production or use"),
        ),
        (
            _RUST,
            tr("На заданиях", "Flying missions")
            if kind == "air"
            else tr("В бою", "In combat"),
        ),
    ]
    if known:
        legend.append(
            (
                "#d6ab57",
                {
                    "reviewed": tr("Уточнённое управление", "Reviewed control"),
                    "lobby": tr("Место в лобби", "Lobby seat"),
                    "countries": tr("Страна игрока", "Player country"),
                }[players["source"]],
            )
        )
    for i, (color, label) in enumerate(legend):
        a = (48, 520, 825)[i]
        rect(a, h - 50, 30, 9, color)
        text(a + 41, h - 39, label, 17, _MUTED)
    text(
        1670,
        h - 39,
        tr("Сейвы", "Saves") + f" {report['first']} – {report['last']}",
        17,
        _MUTED,
        "end",
    )
    elements.append("</svg>")
    return "\n".join(elements).encode()


def write_charts(folder, root, report, language):
    names = countries(root, language)
    for tag, kind in sorted(
        {(d["tag"], d["kind"]) for d in report["versions"].values()}
    ):
        svg = chart(report, tag, kind, names.get(tag, tag), language)
        group = folder / ("players" if tag in report["players"]["periods"] else "other")
        group.mkdir(parents=True, exist_ok=True)
        (group / f"{report['first']}-{report['last']}-{tag}-{kind}.svg").write_bytes(
            svg
        )
