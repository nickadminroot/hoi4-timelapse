"""Lossless ground totals indexed by the smallest eligible radius in km.

Front search, including land constraints, runs once in C++. Keeping *all*
nearest points in SQLite lets the viewer vary the radius without reparsing
saves. Positions at sea are accounted for separately from land garrisons.
"""

from math import ceil, isfinite

DEFAULT_RADIUS = 1000


def pixel_scale(profile):
    data = profile["defines"].get("NDefines.NGame.MAP_SCALE_PIXEL_TO_KM", {})
    n = data.get("value")
    if isinstance(n, (int, float)) and 0 < n and isfinite(n):
        return float(n)
    profile["warnings"].append(
        "Масштаб MAP_SCALE_PIXEL_TO_KM не определён. Используется оценка 7,114 км/пиксель."
    )
    return 7.114


def districts(db, labels):
    zones = labels.get("zone", {})
    result = {0: 0}
    for p, state, land in db.execute("SELECT province,state,land FROM provinces"):
        # Water may also have a strategic region. A convoy in transit is not a
        # garrison of an adjacent land region. 0 also covers unknown positions.
        result[p] = (
            int(zones.get(str(p)) or zones.get(p) or -(state or 0)) if land else 0
        )
    return result


def range_km(distance_px, scale):
    # Integer slider. Inclusive limit, including the exact boundary.
    return ceil(distance_px * scale) if distance_px is not None else 0


class Postings:
    """Run-length encode identical totals across saves, indexed from zero."""

    def __init__(self, regions):
        self.regions = regions
        self._active = {}
        self.runs = []

    def add(self, i, stacks, tracks):
        cells = {}
        for stack in stacks:
            p, tag, side, front, divisions, soldiers, required, tanks, guns = stack[:9]
            km = stack[13]
            if not divisions:
                continue
            key = tag, side, self.regions.get(p, 0), tracks.get(str(front), 0), km
            if key not in cells:
                cells[key] = [0] * 5
            row = cells[key]
            if len(stack) > 14:
                if len(row) == 5:
                    row.append(stack[14].copy())
                else:
                    for j, qty in enumerate(stack[14]):
                        row[5][j] += qty
            row[0] += divisions
            row[1] += soldiers
            row[2] += required
            row[3] += tanks
            row[4] += guns
        current = {}
        for key, amounts in cells.items():
            active = self._active.get(key)
            if active and active[7:] == amounts:
                active[1] = i + 1
            else:
                active = [i, i + 1, *key, *amounts]
                self.runs.append(active)
            current[key] = active
        self._active = current
