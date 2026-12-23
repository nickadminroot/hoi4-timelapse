"""Gross replacement IC from land reports with one country on each side."""

import argparse
import gzip
import json
from collections import Counter, defaultdict
from pathlib import Path

from .clashes import _branches
from .core import snapshot
from .front_activity import _reports
from .loss_cost import SCALE
from .prices import Prices


def matchups(db, rules, first, last):
    """Use the first observation of each report in (first, last]."""
    frames = next((f for f, _ in _branches(db) if first in f), [])
    if first >= last or last not in frames:
        raise ValueError("Expected two saves on the same branch")
    gear = defaultdict(list)
    _reports(db, gear)
    prices = Prices(db, rules)
    prices.air = False
    pairs = defaultdict(Counter)
    # Earlier prices on this branch may be the only ones for discontinued gear.
    for frame in frames:
        if frame > last:
            break
        prices.update(frame)
        if frame <= first:
            continue
        for _, sides, items in gear[frame]:
            if not all(len(set(tags)) == 1 for tags in sides):
                continue
            tags = [side[0] for side in sides]
            if tags[0] == tags[1]:
                continue
            costs = Counter()
            for side, recovered, model, raw in items:
                if recovered or raw <= 0:
                    continue
                revision = prices.models.get(model)
                if prices.designs.get(revision, (None, None, None))[2] == "air":
                    continue
                price = prices.price(revision, tags[side])
                if price is None:
                    # Never credit a win against a partially priced opponent.
                    pairs[tuple(sorted(tags))]["unpriced"] += 1
                    break
                costs[tags[side]] += price * raw / SCALE
            else:
                if costs:
                    pair = pairs[tuple(sorted(tags))]
                    pair["reports"] += 1
                    pair.update(costs)
    return [
        {
            "reports": row["reports"],
            "unpriced": row["unpriced"],
            "ground_ic": {
                t: round(row[t], 2) if row["reports"] else None for t in tags
            },
        }
        for tags, row in sorted(pairs.items())
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("campaign", type=Path)
    parser.add_argument("first", type=int, help="Baseline save, excluded")
    parser.add_argument("last", type=int, help="Last save, included")
    args = parser.parse_args()
    root = args.campaign
    config = json.loads((root / "campaign.json").read_text(encoding="utf-8"))
    database = Path(config.get("external_database", root / "campaign.sqlite"))
    with gzip.open(root / "rules.gz", "rt", encoding="utf-8") as source:
        rules = json.load(source)
    with snapshot(database) as db:
        for row in matchups(db, rules, args.first, args.last):
            print(json.dumps(row))


if __name__ == "__main__":
    main()
