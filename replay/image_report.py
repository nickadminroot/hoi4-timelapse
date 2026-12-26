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

from .core import ROOT, packed, snapshot
from .image_war import choose_anchor

WEB = ROOT / "web"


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
            if (
                preferred
                and db.execute(
                    "SELECT 1 FROM wars WHERE frame BETWEEN ? AND ? AND (a=? OR b=?) LIMIT 1",
                    (first, last, preferred, preferred),
                ).fetchone()
            ):
                anchor = preferred
            else:
                anchor = choose_anchor(db, campaign.folder, first, last)
            if anchor:
                branches.append((first, last, anchor))
        if not branches:
            raise ValueError("В записи нет войн для сравнения лагерей")
        return branches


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
            plan["camps"] = anchor
            plan["scene"] = {"from": first, "to": last}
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
    database, folder, first, last = sys.argv[1:]
    with snapshot(Path(database)) as db:
        print(choose_anchor(db, Path(folder), int(first), int(last)) or "")
