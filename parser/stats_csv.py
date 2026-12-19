#!/usr/bin/env python3
"""Stream a campaign to gzip CSV. Does not need a database or extracted saves."""

import argparse
import csv
import gzip
import os
import tempfile
from pathlib import Path

import hoi4tl


def clean(value):
    # No noise from floating point addition. More precision than the save's IC.
    return int(value) if value.is_integer() else round(value, 9)


def write_series(parser, args, out):
    writer = csv.writer(out, lineterminator="\n")
    names = None
    count = 0

    def visit(source, frame):
        nonlocal names, count
        groups = {f"F:{f.id}": f.name for f in frame.factions}
        membership = {tag: f"F:{f.id}" for f in frame.factions for tag in f.members}
        stamp = source.index, frame.run, frame.timestamp, frame.date, frame.delta_hours
        for scope, stats in [("country", frame.stats), ("side", frame.sides)]:
            for code, row in stats.items():
                if args.code and code not in args.code:
                    continue
                side = membership.get(code, code) if scope == "country" else code
                fields = row.as_dict()
                if names is None:
                    names = tuple(fields)
                    writer.writerow(
                        [
                            "frame",
                            "run",
                            "date",
                            "hours",
                            "delta_hours",
                            "scope",
                            "code",
                            "side",
                            "faction_name",
                            *names,
                        ]
                    )
                writer.writerow(
                    [
                        *stamp,
                        scope,
                        code,
                        side,
                        groups.get(side, ""),
                        *(clean(fields[k]) for k in names),
                    ]
                )
                count += 1

    parser.scan(args.input, visit, jobs=args.jobs, manifest=args.manifest)
    if not count:
        raise ValueError("No matching countries or sides")
    return count


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("input", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--game", required=True, type=Path)
    cli.add_argument("--mod", type=Path, action="append", default=[])
    cli.add_argument("--tokens", type=Path)
    cli.add_argument("--manifest", type=Path)
    cli.add_argument("--jobs", type=int, default=4)
    cli.add_argument(
        "--code", action="append", help="Optional filter, e.g. GER or F:1. Repeatable."
    )
    args = cli.parse_args()
    if args.output.exists():
        cli.error(f"File already exists: {args.output}")
    kwargs = {"tokens": args.tokens} if args.tokens else {}
    parser = hoi4tl.Parser(args.game, mods=args.mod, **kwargs)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as folder:
        path = Path(folder) / "series.csv.gz"
        with gzip.open(
            path, "wt", encoding="utf-8", newline="", compresslevel=5
        ) as out:
            count = write_series(parser, args, out)
        os.link(path, args.output)
    print(f"{count} rows in {args.output} ({args.output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
