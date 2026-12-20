#!/usr/bin/env python3
"""Read the name table from a local Linux x86-64 game file, without running it."""

import argparse
import re
from collections import Counter
from pathlib import Path
from struct import unpack_from


def table(data: bytes) -> dict[int, str]:
    if data[:6] != b"\x7fELF\x02\x01" or data[18:20] != b"\x3e\0":
        raise ValueError("Expected a Linux x86-64 ELF")
    # PC-relative string reference, three-byte move, token ID, register call.
    # Select the common registration function by frequency, never by address.
    pattern = rb"\x48\x8d\x15(....)...\xbe(..)\0\0\xe8(....)"
    matches = list(re.finditer(pattern, data, re.DOTALL))

    def target(m):
        return m.end() + int.from_bytes(m[3], "little", signed=True)

    calls = Counter(map(target, matches))
    if not calls or calls.most_common(1)[0][1] < 10000:
        raise ValueError("Unrecognized table layout")
    register = calls.most_common(1)[0][0]
    rows = {}
    previous = 0
    for m in matches:
        if target(m) != register:
            continue
        if previous and m.start() - previous != 27:
            raise ValueError("Unexpected gap in token table")
        previous = m.start()
        code = int.from_bytes(m[2], "little")
        start = m.end(1) + unpack_from("<i", m[1])[0]
        end = data.find(b"\0", start, start + 512)
        if not 0 < start < end or code in rows:
            raise ValueError(f"Invalid name or duplicate token {code}")
        name = data[start:end].decode("ascii")
        if not name.isprintable():
            raise ValueError(f"Bad token {code}")
        rows[code] = name
    return rows


def write_tokens(binary: Path, output: Path) -> int:
    rows = table(binary.read_bytes())
    keys = "\n".join(
        Path(__file__).with_name(f).read_text()
        for f in ("keys.hpp", "navy.cpp", "losses.cpp")
    )
    for key, value in re.findall(r"^\s*(\w+) = (\d+),", keys, re.MULTILINE):
        expected = {"faction_template": "template", "trade_export": "export"}.get(
            key, key
        )
        if rows.get(int(value)) != expected:
            raise ValueError(
                f"Check parser fields before upgrading: {value} no longer means {expected}"
            )
    with output.open("x", encoding="ascii") as out:
        for k, v in sorted(rows.items()):
            print(k, v, sep="\t", file=out)
    return len(rows)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("binary", type=Path)
    p.add_argument("new_tsv", type=Path, help="Write a new file for review")
    args = p.parse_args()
    try:
        count = write_tokens(args.binary, args.new_tsv)
    except (ValueError, OSError) as exc:
        p.error(str(exc))
    print(f"Wrote {count} tokens to {args.new_tsv}")


if __name__ == "__main__":
    main()
