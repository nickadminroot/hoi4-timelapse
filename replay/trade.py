"""Production inputs and external resource contracts at each recorded save."""

from collections import defaultdict

from .camps import camp_codes, side_at
from .movie_economy import _columns, _inputs, _labels, _number, _sum


def _contracts(db, bounds, owners):
    """Count both legs once, even when only one participant is on the chart."""
    columns = _columns(db, "trade")
    if not {"seller", "buyer", "resource", "delivered", "lent_cic"} <= columns:
        return None
    flows = defaultdict(lambda: [0, 0])
    resources = set()
    for frame, seller, buyer, key, delivered, paid in db.execute(
        """SELECT frame,seller,buyer,resource,delivered,lent_cic FROM trade
           WHERE frame BETWEEN ? AND ?""",
        bounds,
    ):
        i = frame - bounds[0]
        source = owners[seller][i] if seller in owners else None
        target = owners[buyer][i] if buyer in owners else None
        if source == target:
            continue
        # As in the economy inspector, use the contracting buyer, even if the
        # cargo is routed to a third party. Never reapply convoy efficiency.
        resources.add(key)
        for slot, side in enumerate((source, target)):
            if side:
                for resource, value in ((key, delivered), (None, paid)):
                    pair = flows[side, i, resource]
                    pair[slot] = _sum((pair[slot], value))
    return flows, resources


def series(db, root, first, readings, sides):
    hours, owners, inputs = readings
    bounds = first, first + len(hours) - 1
    contracts = _contracts(db, bounds, owners)
    # Sparse rows mean zero only inside an observed national economy.
    snapshots = {
        (tag, frame)
        for frame, tag in db.execute(
            """SELECT frame,code FROM metrics WHERE scope='country'
               AND frame BETWEEN ? AND ?""",
            bounds,
        )
        if tag in owners
    }
    members = {side: [[] for _ in hours] for side in sides}
    for tag, affiliations in owners.items():
        for i, side in enumerate(affiliations):
            if side:
                members[side][i].append((tag, first + i))

    direct = sorted(inputs.direct) if inputs.has_lines else []
    keys = sorted(set(direct) | (contracts[1] if contracts else set()))
    result = {}
    for side, groups in members.items():
        valid = [bool(tags) and all(t in snapshots for t in tags) for tags in groups]
        lines = {}
        for key in direct:
            used, missing = [], []
            for i, tags in enumerate(groups):
                allocations = [
                    inputs.allocations.get(t, {}).get(key, (0, 0)) for t in tags
                ]
                amount = _sum(v[0] for v in allocations) if valid[i] else None
                need = _sum(v[1] for v in allocations) if valid[i] else None
                used.append(_number(amount))
                missing.append(_number(need))
            lines[key] = {"used": used, "missing": missing}
        row = result[side] = {"lines": lines, "trade": {}}
        if contracts is not None:
            flows, _ = contracts
            for key in [None, *keys]:
                sold, bought = [], []
                for i, known in enumerate(valid):
                    a, b = flows.get((side, i, key), (0, 0)) if known else (None, None)
                    sold.append(_number(a))
                    bought.append(_number(b))
                pair = {"sold": sold, "bought": bought}
                if key is None:
                    row["factories"] = pair
                else:
                    row["trade"][key] = pair
    return {
        "first": first,
        "hours": hours,
        "labels": _labels(root, keys, set()),
        "sides": result,
    }


def history(db, root, frame, code, plan):
    """Read a country, in-game faction or analytical camp on the selected run."""
    from .evolution import bounds

    first, last = bounds(db, frame)
    hours = [
        h
        for (h,) in db.execute(
            "SELECT hours FROM frames WHERE frame BETWEEN ? AND ? ORDER BY frame",
            (first, last),
        )
    ]
    if plan and code in camp_codes(plan):
        owners = {
            tag: [
                code if side_at(plan, tag, f) == code else None
                for f in range(first, last + 1)
            ]
            for tag in plan["actors"]
        }
        owners = {tag: values for tag, values in owners.items() if any(values)}
    else:
        owners = defaultdict(lambda: [None] * len(hours))
        field = "side" if code.startswith("F:") else "tag"
        for t, tag in db.execute(
            f"SELECT frame,tag FROM countries WHERE frame BETWEEN ? AND ? AND {field}=?",
            (first, last, code),
        ):
            owners[tag][t - first] = code
    if not owners:
        raise ValueError("Стороны нет в этой ветке")
    inputs = _inputs(db, (first, last), owners, root)
    return series(db, root, first, (hours, owners, inputs), [code])
