"""Compare the saved MP lobby with army orders and an optional mod-specific idea."""

import argparse
import csv
import json
import os
import sqlite3
import subprocess
from collections import defaultdict
from contextlib import closing
from dataclasses import dataclass
from itertools import groupby, pairwise, zip_longest
from pathlib import Path


@dataclass
class Snapshot:
    n: int
    run: int
    hours: int
    date: str
    lobby: dict | None
    armies: dict
    marked: set


def read(db, lines, idea=None, extra=()):
    markers = defaultdict(set)
    if idea:
        for n, tag in db.execute("SELECT frame, tag FROM ideas WHERE idea=?", (idea,)):
            markers[n].add(tag)
    frames = db.execute(
        "SELECT frame, run, hours, date, sha256 FROM frames ORDER BY frame"
    )
    tags = set(extra)
    history = []
    for frame, line in zip_longest(frames, lines):
        if not frame or not line:
            raise ValueError("Recording and campaign have different lengths")
        n, run, hours, date, expected = frame
        digest, present, *records = line.rstrip("\n").split("\t")
        if digest != expected:
            raise ValueError(f"Recording mismatch at save {n}")
        lobby, armies = defaultdict(list), {}
        for record in records:
            kind, tag, *fields = record.split(",")
            if kind == "P":
                alias, leader = fields
                lobby[tag].append(
                    ("P" + alias if alias != "0" else "?")
                    + ("*" if leader == "1" else "")
                )
                tags.add(tag)
            elif kind == "A":
                armies[tag] = tuple(map(int, fields))
            else:
                raise ValueError(f"Unknown roster record at save {n}")
        history.append(
            Snapshot(
                n,
                run,
                hours,
                date,
                dict(lobby) if present == "1" else None,
                armies,
                markers[n],
            )
        )
    if not history:
        raise ValueError("Empty recording")
    return history, sorted(tags)


def seats(frame, tag):
    if frame.lobby is None:
        return "?"
    return " ".join(sorted(frame.lobby.get(tag, []))) or "—"


def spans(frames, key):
    for val, group in groupby(frames, key):
        items = list(group)
        yield val, items[0], items[-1]


def stamp(f):
    return f"#{f.n} {f.date}"


def jump(frames, tag, start, days, language="ru"):
    # A lead for manual review. A battle plan or a front split can do the same.
    candidates = []
    for a, b in pairwise(frames):
        if (
            not 0 <= start.hours - a.hours <= days * 24
            or b.n > start.n
            or tag in a.marked
        ):
            continue
        if tag not in a.armies or tag not in b.armies:
            continue
        ga, oa, *_ = a.armies[tag]
        gb, ob, *_ = b.armies[tag]
        if gb > ga and ob > oa:
            candidates.append(
                (
                    (gb - ga) * (ob - oa),
                    a.n,
                    f"#{a.n} → {stamp(b)} · "
                    + (
                        f"army groups {ga} → {gb}, orders {oa} → {ob}"
                        if language == "en"
                        else f"группы {ga} → {gb}, приказы {oa} → {ob}"
                    ),
                )
            )
    return max(candidates)[2] if candidates else "—"


def report(history, tags, idea, days, language="ru"):
    en = language == "en"
    lines = [
        "# Lobby and signs of human control" if en else "# Лобби и признаки управления",
        "",
        f"Verified {len(history)} saves against their SHA-256 hashes. "
        "Each P number links identical names within this recording. "
        "An asterisk marks `country_leader`. The `---` tag means a slot with no country. "
        "Players can remain in the lobby after leaving. A question mark means data is missing."
        if en
        else f"Проверено сейвов по SHA-256 — {len(history)}. Номера P связывают одинаковые имена внутри записи. "
        "Звёздочка означает `country_leader`. Тег `---` означает место без страны. "
        "В лобби могут оставаться вышедшие игроки. Знак вопроса означает отсутствие данных.",
    ]
    if idea:
        lines.extend(
            [
                "",
                f"Mod marker `{idea}`. The last column shows the largest simultaneous increase "
                f"in army groups and orders over the {days} in-game days leading up to the first "
                "save with the marker, including that save. The ranking uses the product of the "
                "two increases. Check the neighbouring saves. The disconnect date is unknown."
                if en
                else f"Отметка мода — `{idea}`. В последней колонке показан наибольший одновременный рост числа групп и приказов "
                f"за {days} игровых суток до появления отметки, включая первый сейв с ней. "
                "Ранжирование по произведению приростов. Это повод проверить соседние сейвы. Дата отключения неизвестна.",
            ]
        )
    if not tags:
        lines.extend(
            [
                "",
                "No lobby slots are available. Use `--tag` to check individual countries."
                if en
                else "В лобби нет доступных мест. Для проверки отдельных стран используйте `--tag`.",
            ]
        )
    for run, group in groupby(history, lambda f: f.run):
        frames = list(group)
        lines.extend(
            [
                "",
                f"## {'Branch' if en else 'Ветка'} {run} · {stamp(frames[0])} — {stamp(frames[-1])}",
                "",
                "| Tag | Lobby slots | First save | Last save |"
                if en
                else "| Тег | Места в лобби | Первый сейв | Последний сейв |",
                "|---|---|---|---|",
            ]
        )
        for tag in tags:
            for s, a, b in spans(frames, lambda f, tag=tag: seats(f, tag)):
                if s != "—":
                    lines.append(f"| {tag} | `{s}` | {stamp(a)} | {stamp(b)} |")
        if not idea:
            continue
        lines.extend(
            [
                "",
                "| Tag | Marked from | Through | What to check |"
                if en
                else "| Тег | Отметка с | По | Что проверить |",
                "|---|---|---|---|",
            ]
        )
        found = False
        for tag in tags:
            for marked, a, b in spans(frames, lambda f, tag=tag: tag in f.marked):
                if marked:
                    found = True
                    lines.append(
                        f"| {tag} | {stamp(a)} | {stamp(b)} | {jump(frames, tag, a, days, language)} |"
                    )
        if not found:
            lines.extend(
                [
                    "",
                    "No marker found for the selected countries."
                    if en
                    else "У выбранных стран отметка не найдена.",
                ]
            )
    return "\n".join(lines)


def trace(file, history, tags, idea):
    writer = csv.writer(file)
    writer.writerow(
        [
            "run",
            "frame",
            "date",
            "tag",
            "lobby",
            "groups",
            "orders",
            "target_templates",
            "ai_targets",
            "idea",
        ]
    )
    for f in history:
        for tag in tags:
            if tag == "---":
                continue
            writer.writerow(
                [
                    f.run,
                    f.n,
                    f.date,
                    tag,
                    seats(f, tag),
                    *f.armies.get(tag, ("",) * 4),
                    idea if tag in f.marked else "",
                ]
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("campaign", type=Path)
    parser.add_argument(
        "--language",
        choices=("ru", "en"),
        default="ru",
        help="Markdown report language",
    )
    parser.add_argument(
        "--recording",
        type=Path,
        help="Original source if not bundled with the campaign",
    )
    parser.add_argument(
        "--bot-idea",
        help="Only after checking the active mod and its cancellation conditions",
    )
    parser.add_argument(
        "--tag",
        action="append",
        default=[],
        help="Also include this country even without a lobby entry",
    )
    parser.add_argument(
        "--lookback",
        type=int,
        default=35,
        help="Game days before the first sighting of an idea",
    )
    parser.add_argument(
        "--csv", type=Path, help="Per-save observations for all lobby countries"
    )
    args = parser.parse_args()
    tool = (
        Path(__file__).resolve().parents[2]
        / "parser"
        / "build"
        / ("hoi4-roster.exe" if os.name == "nt" else "hoi4-roster")
    )
    if not tool.exists():
        parser.error("Build hoi4-roster in parser/build first")
    if args.lookback < 0:
        parser.error("Expected a non-negative lookback")
    root = args.campaign.resolve()
    config = json.loads((root / "campaign.json").read_text(encoding="utf-8"))
    database = Path(config.get("external_database", root / "campaign.sqlite"))
    source = args.recording or root / "recording"
    if not source.exists():
        parser.error("Original saves unavailable. Specify --recording")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        with subprocess.Popen(
            [tool, source], stdout=subprocess.PIPE, text=True, encoding="ascii"
        ) as proc:
            history, tags = read(db, proc.stdout, args.bot_idea, args.tag)
        if proc.returncode:
            parser.error("Could not read recording")
    if args.csv:
        with args.csv.open("x", newline="", encoding="utf-8") as file:
            trace(file, history, tags, args.bot_idea)
    print(report(history, tags, args.bot_idea, args.lookback, args.language))


if __name__ == "__main__":
    main()
