"""Run the built-in static report as a local library job, without a movie plan."""

import json
import os
import re
import shutil
import subprocess
import sys
from collections import deque
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from .camps import alliance_codes, alliance_leaders, camps
from .core import ROOT, packed, snapshot
from .image_war import choose_anchor

WEB = ROOT / "web"


def report_camps(plan, first, last):
    """Project the quick comparison without mutating the cached replay."""
    codes = alliance_codes(plan, first, last)
    if not codes:
        return plan
    return select_camps(plan, codes.values())


def select_camps(plan, codes):
    """Keep dated affiliations and naval ledgers for the requested sides only."""
    groups = {g["code"]: g for g in plan["groups"]}
    kept = dict.fromkeys(codes)
    if missing := kept.keys() - groups.keys():
        raise ValueError(f"Unknown camps in comparison: {sorted(missing)}")
    return dict(
        plan,
        groups=[groups[code] for code in kept],
        comparison=list(kept),
        spans={
            key: [row for row in rows if row[2] in kept]
            for key, rows in plan["spans"].items()
        },
        navy={key: rows for key, rows in plan.get("navy", {}).items() if key in kept},
    )


def default_anchor(db, database, root, first, last):
    participants = {
        tag
        for row in db.execute(
            "SELECT DISTINCT a,b FROM wars WHERE frame BETWEEN ? AND ?", (first, last)
        )
        for tag in row
    }
    if participants.issuperset(alliance_leaders(participants)) and alliance_codes(
        camps(database, "multi"), first, last
    ):
        return "multi"
    return choose_anchor(db, root, first, last)


def _branches(campaign):
    """Each rollback can have its own major war and leading producer."""
    preferred = campaign.item.get("camps")
    with snapshot(campaign.database) as db:
        spans = db.execute(
            """SELECT min(frame), max(frame) FROM frames
               GROUP BY run HAVING max(hours)>min(hours) ORDER BY min(frame)"""
        ).fetchall()
        if not spans:
            raise ValueError(
                "Для отчёта нужны два сохранения на разные даты одной ветки"
            )
        branches = []
        for first, last in spans:
            if preferred == "multi":
                if db.execute(
                    "SELECT 1 FROM wars WHERE frame BETWEEN ? AND ? LIMIT 1",
                    (first, last),
                ).fetchone():
                    branches.append((first, last, preferred))
                continue
            if (
                preferred
                and db.execute(
                    "SELECT 1 FROM wars WHERE frame BETWEEN ? AND ? AND (a=? OR b=?) LIMIT 1",
                    (first, last, preferred, preferred),
                ).fetchone()
            ):
                anchor = preferred
            else:
                anchor = default_anchor(
                    db, campaign.database, campaign.folder, first, last
                )
            if anchor:
                branches.append((first, last, anchor))
        if not branches:
            raise ValueError("В записи нет войн для сравнения лагерей")
        return branches


def multi_finale(database, first, last, chapters):
    """Keep the replay's stable group order and codes across rollbacks."""
    if not chapters:
        chapters = json.loads((WEB / "movie/report.json").read_bytes())["finale"]
    plan = camps(database, "multi")
    codes = alliance_codes(plan, first, last)
    if codes:
        plan = select_camps(plan, codes.values())
        axis, allies, _, japan = codes.values()
        chapters = [
            dict(part, navalSides=[allies, axis, japan])
            if part.get("compare") == "naval" and "navalSides" not in part
            else part
            for part in chapters
        ]
    active = {
        side
        for tag in plan["actors"]
        for start, end, side in plan["spans"].get(tag, ())
        if start <= last and end >= first
    }
    sides = [
        {"side": group["code"], "title": group["leader"]}
        for group in plan["groups"]
        if group["code"] in active
    ]
    if not sides:
        raise ValueError("В записи нет войн для сравнения лагерей")
    return [
        {
            "compare": "camps",
            "title": "Сравнение лагерей",
            "titleEn": "Camp comparison",
        },
        *sides,
        *(
            p
            for p in chapters
            if not p.get("side")
            and p.get("compare")
            in (
                None,
                "lendLease",
                "naval",
                "industry",
                "bombing",
                "construction",
                "resources",
                "trade",
                "fuel",
                "frontHistory",
                "designs",
                "honours",
            )
        ),
    ]


def _render(folder, script, destination, progress):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Для экспорта PNG нужен Node.js")
    args = [node, "movie/render.mjs", folder, script, destination, "images"]
    log = deque(maxlen=40)
    with subprocess.Popen(
        args,
        cwd=WEB,
        env=dict(os.environ, PYTHON=sys.executable),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
    ) as proc:
        for line in proc.stdout:
            if re.match(r"^\d+-[a-z0-9-]+\.png ", line):
                progress()
            else:
                log.append(line.rstrip())
        if proc.wait():
            print("\n".join(log), file=sys.stderr)
            if any("Executable doesn't exist" in line for line in log):
                raise RuntimeError("Установите Chromium для Playwright в каталоге web")
            cause = next((s for s in log if "Error:" in s), "См. журнал плеера")
            raise RuntimeError(f"Не удалось сохранить отчёт PNG. {cause[:300]}")
    return len(json.loads((destination / "images.json").read_bytes())["files"])


def export(campaign, language, report):
    """Make a new folder on each run. Never accept paths from a browser."""
    branches = _branches(campaign)
    plan = json.loads((WEB / "movie/report.json").read_bytes())
    plan["language"] = language
    chapters = plan["finale"]
    title = re.sub(r"[^\w .()-]+", "-", campaign.item["title"]).strip(" .-")[:52]
    parent = Path.home() / "Documents/Chronos/Отчёты"
    parent.mkdir(parents=True, exist_ok=True)
    # Treat the render as a read transaction. A failed run leaves no partial
    # report and does not invalidate a previous export of the same replay.
    count = saved = 0

    def progress():
        nonlocal saved
        saved += 1
        report("Сохранение PNG", saved)

    with TemporaryDirectory(dir=parent, prefix=".png-") as tmp:
        work = Path(tmp)
        script = work / "report.json"
        result = work / "pages"
        for index, (first, last, anchor) in enumerate(branches, 1):
            plan["finale"] = chapters
            plan["camps"] = anchor
            plan["scene"] = {"from": first, "to": last}
            if anchor == "multi":
                plan["finale"] = multi_finale(campaign.database, first, last, chapters)
            script.write_bytes(packed(plan))
            destination = (
                result if len(branches) == 1 else result / f"{index:02}-{first}-{last}"
            )
            count += _render(campaign.folder, script, destination, progress)
        stamp = datetime.now().strftime("%Y-%m-%d %H-%M-%S")
        output = parent / f"{title or campaign.item['id']} · {stamp} · {work.name[-5:]}"
        result.rename(output)
    return output, count


if __name__ == "__main__":
    database, folder, first, last, *script = sys.argv[1:]
    if script == ["--groups"]:
        plan = report_camps(camps(Path(database), "multi"), int(first), int(last))
        print(json.dumps(plan))
    elif script:
        chapters = json.loads(Path(script[0]).read_bytes()).get("finale")
        print(json.dumps(multi_finale(Path(database), int(first), int(last), chapters)))
    else:
        with snapshot(Path(database)) as db:
            print(
                default_anchor(db, Path(database), Path(folder), int(first), int(last))
                or ""
            )
