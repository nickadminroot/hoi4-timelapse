#!/usr/bin/env python3
"""Build an offline comparison chart from the small stats CSV, with no dependencies."""

import argparse
import csv
import gzip
import json
from pathlib import Path

# Codes are campaign-specific. Resolve names from the archive, never by faction ID.
FACTIONS = {
    "en": {
        "faction_template_axis": "Axis",
        "faction_template_allies": "Allies",
        "faction_template_comintern": "Comintern",
        "faction_template_chinese_united_front": "Chinese United Front",
    },
    "ru": {
        "faction_template_axis": "Ось",
        "faction_template_allies": "Союзники",
        "faction_template_comintern": "Коминтерн",
        "faction_template_chinese_united_front": "Китайский фронт",
    },
}


def extract(path, codes, run, language="ru"):
    data = {k: {} for k in codes}
    names = dict(zip(codes, codes))
    clock = {}
    with gzip.open(path, "rt", encoding="utf-8", newline="") as f:
        rows = csv.reader(f)
        header = next(rows)
        cols = header[9:]
        for row in rows:
            frame, branch, date, hours, delta, kind, code, _side, name = row[:9]
            if branch != str(run):
                continue
            clock[frame] = (int(hours), date, int(delta), int(frame))
            if code not in data or kind != (
                "side" if code.startswith("F:") else "country"
            ):
                continue
            if kind == "side" and name:
                names[code] = FACTIONS[language].get(name, name)
            data[code][frame] = [
                int(x) if x.lstrip("-").isdigit() else float(x) for x in row[9:]
            ]
    for k, series in data.items():
        if not series:
            raise ValueError(f"No rows for {k} in run {run}")
    return {
        "language": language,
        "cols": cols,
        "names": names,
        "times": list(clock.values()),
        "series": {k: [seq.get(i) for i in clock] for k, seq in data.items()},
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument(
        "codes", nargs="+", help="Two or more countries (GER) and/or factions (F:1)"
    )
    p.add_argument("--run", type=int, default=1)
    p.add_argument(
        "--language", choices=tuple(FACTIONS), default="ru", help="Chart language"
    )
    args = p.parse_args()
    if len(set(args.codes)) < 2:
        p.error("Specify at least two distinct codes")
    dataset = extract(args.csv, args.codes, args.run, args.language)
    payload = json.dumps(
        dataset, allow_nan=False, ensure_ascii=False, separators=(",", ":")
    ).replace("<", "\\u003c")
    html = Path(__file__).with_name("chart.html").read_text(encoding="utf-8")
    with args.output.open("x", encoding="utf-8") as f:
        f.write(html.replace("/*DATA*/null", payload))


if __name__ == "__main__":
    main()
