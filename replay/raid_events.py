"""Map resolved operations to journal entries without inventing point targets."""

from collections import defaultdict


def raid_events(db, operations):
    if not operations:
        return []
    provinces = {}
    areas = defaultdict(list)
    for province, state, x, y in db.execute(
        "SELECT province,state,x,y FROM provinces WHERE x IS NOT NULL AND y IS NOT NULL"
    ):
        provinces[province] = state
        if state:
            areas[state].append((province, x, y))

    def centre(state):
        points = areas[state]
        if not points:
            return None
        cx = sum(p[1] for p in points) / len(points)
        cy = sum(p[2] for p in points) / len(points)
        return min(points, key=lambda p: ((p[1] - cx) ** 2 + (p[2] - cy) ** 2, p[0]))[0]

    events = []
    for op in operations:
        target = op["province"]
        state = op["state"] or provinces.get(target)
        events.append(
            dict(
                kind="raid",
                frame=op["frame"],
                a=op["a"],
                b=op["b"],
                members=list(filter(None, (op["a"], op["b"]))),
                province=target if target in provinces else centre(state),
                importance=3 if "nuclear" in op["raidType"] else 2,
                front=None,
                value=1,
                **({"state": state} if state else {}),
                raid={
                    k: v for k, v in op.items() if k not in ("frame", "a", "b", "state")
                },
            )
        )
    return events
