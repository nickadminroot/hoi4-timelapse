"""Evidence for designs in the movie, resolved against the model at each save."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .naval_events import EN_ROUTE


@dataclass(frozen=True)
class Design:
    revision: int
    model: int
    creator: str | None
    kind: str
    chassis: str
    parts: tuple[tuple[str, str], ...]
    parent: int | None = None
    category: str = ""

    @property
    def layout(self):
        return self.chassis, self.parts


def _kind(category, name):
    if category == "aircraft" or "_airframe_" in name:
        return "air"
    if (
        category == "tank"
        or category.startswith("tank_")
        or "tank_" in name
        and "chassis" in name
    ):
        return "tank"
    if category in ("ship", "warship") or name.startswith(
        (
            "ship_hull_",
            "destroyer_",
            "light_cruiser_",
            "heavy_cruiser_",
            "battle_cruiser_",
            "battleship_",
            "carrier_",
            "submarine_",
        )
    ):
        return "ship"


def _designs(db):
    # Save names are free text. Never put them (or names of players) in the film.
    parts = defaultdict(list)
    for revision, slot, module in db.execute(
        "SELECT revision,slot,module FROM modules"
    ):
        if slot and module and module not in ("empty", "none"):
            parts[revision].append((slot, module))
    gear = {}
    for rev, model, parent, name, tag, category in db.execute(
        "SELECT revision,model,parent,type,creator,category FROM designs"
    ):
        kind = _kind(category or "", name or "")
        if kind and name:
            gear[rev] = Design(
                rev,
                model,
                tag or None,
                kind,
                name,
                tuple(sorted(parts[rev])),
                parent,
                category or "",
            )
    parts.clear()
    for revision, kind, name in db.execute("SELECT revision,kind,type FROM battalions"):
        if kind in ("line", "support") and name:
            parts[revision].append((kind, name))
    templates = {
        rev: Design(
            rev, template, tag or None, "division", "", tuple(sorted(parts[rev]))
        )
        for rev, template, tag in db.execute(
            "SELECT revision,template,country FROM templates"
        )
        if any(k == "line" for k, _ in parts[rev])
    }
    return templates, gear


@dataclass
class Evidence:
    design: Design
    frames: set = field(default_factory=set)
    fighters: dict = field(default_factory=dict)
    hulls: set = field(default_factory=set)
    equipment: Counter = field(default_factory=Counter)
    factories: Counter = field(default_factory=Counter)
    roles: set = field(default_factory=set)
    ic: float = 0.0

    def absorb(self, other):
        # Variants with the same visible configuration can fight simultaneously.
        # Take the peak AFTER adding their quantities on each date.
        self.frames.update(other.frames)
        for unit, start in other.fighters.items():
            self.fighters[unit] = min(self.fighters.get(unit, start), start)
        self.hulls.update(other.hulls)
        self.equipment.update(other.equipment)
        self.factories.update(other.factories)
        self.roles.update(other.roles)
        self.ic += other.ic

    @property
    def first(self):
        return min(self.frames)

    @property
    def last(self):
        return max(self.frames)

    @property
    def combat(self):
        if self.equipment:
            return max(self.equipment.values()) / 100000
        return len(self.fighters) or None

    def substantial(self, hours):
        # One fleeting edit in a queue or a single deployment snapshot is weak
        # evidence. A new hull has actually appeared even on a sparse timeline.
        if self.hulls:
            return True
        if hours[self.last] == hours[self.first]:
            return False
        if self.design.kind == "division":
            return sum(k == "line" for k, _ in self.design.parts) > 1
        if self.combat:
            return True
        # Two isolated appearances in the queue do not establish a run.
        return any(
            i + 1 in self.factories and hours[i] < hours[i + 1] for i in self.factories
        )


# Start with actual participants. Scanning the units index first is orders of
# magnitude slower on long recordings. A division can appear in two combats.
_LAND = """
    SELECT DISTINCT p.frame,u.tag,u.unit,t.revision
    FROM land_participants p
    CROSS JOIN division_ids d USING(id_type,raw_id)
    CROSS JOIN units u ON u.frame=p.frame AND u.kind='D' AND u.unit=d.unit
    LEFT JOIN division_templates t ON t.frame=p.frame AND t.template=u.template
    WHERE p.frame BETWEEN ? AND ? AND u.people>0
"""


def observations(db, first, last, hours, period):
    templates, gear = _designs(db)
    tables = {
        t for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    groups = defaultdict(dict)

    def see(i, tag, design):
        group = groups[tag, period(tag, i), design.kind]
        if design.revision not in group:
            group[design.revision] = Evidence(design)
        row = group[design.revision]
        row.frames.add(i)
        return row

    if {"land_participants", "division_ids"} <= tables:
        # Left join only the tanks carried into battle. Preserve infantry
        # formations, even with an empty inventory, and visit each unit once.
        for i, tag, unit, rev, vehicle, n in db.execute(
            f"""
            SELECT f.frame,f.tag,f.unit,f.revision,m.revision,s.amount_raw FROM ({_LAND}) f
            LEFT JOIN stock s ON s.frame=f.frame AND s.kind='D' AND s.unit=f.unit
                AND s.amount_raw>0 AND s.model IN (
                    SELECT model FROM designs WHERE category='tank' OR category GLOB 'tank_*'
                    OR type GLOB '*tank_*chassis*')
            LEFT JOIN models m ON m.frame=f.frame AND m.model=s.model""",
            (first, last),
        ):
            if rev in templates:
                fighters = see(i, tag, templates[rev]).fighters
                fighters[unit] = min(hours[i], fighters.get(unit, hours[i]))
            if vehicle in gear and gear[vehicle].kind == "tank":
                see(i, tag, gear[vehicle]).equipment[i] += n

    if "air_missions" in tables:
        # An order is not a sortie. Count the contents of executing wings, not
        # 'effective_planes' of the whole wing once for every constituent model.
        for i, tag, rev, role, n in db.execute(
            """
            SELECT a.frame,a.tag,m.revision,u.role,s.amount_raw FROM air_missions a
            CROSS JOIN units u ON u.frame=a.frame AND u.kind='W' AND u.unit=a.unit AND u.tag=a.tag
            CROSS JOIN stock s ON s.frame=a.frame AND s.kind='W' AND s.unit=a.unit
            CROSS JOIN models m ON m.frame=a.frame AND m.model=s.model
            WHERE a.frame BETWEEN ? AND ? AND a.active=1 AND a.effective_planes>0
            AND a.executing NOT IN ('','none','training','exercise','pilot_exercises')
            AND s.amount_raw>0""",
            (first, last),
        ):
            if rev in gear and gear[rev].kind == "air":
                row = see(i, tag, gear[rev])
                row.equipment[i] += n
                if role:
                    row.roles.add(role)

    if {"naval_members", "ships"} <= tables:
        for i, tag, rev, ship, role in db.execute(
            """
            SELECT n.frame,n.tag,m.revision,n.ship,s.definition FROM naval_members n
            CROSS JOIN ships s ON s.frame=n.frame AND s.ship=n.ship AND s.tag=n.tag
            CROSS JOIN models m ON m.frame=n.frame AND m.model=s.model
            WHERE n.frame BETWEEN ? AND ? AND n.state!=?""",
            (first, last, EN_ROUTE),
        ):
            if rev in gear and gear[rev].kind == "ship":
                row = see(i, tag, gear[rev])
                row.fighters.setdefault(ship, i)
                if role:
                    row.roles.add(role)
    if "ship_changes" in tables:
        for i, tag, rev, ship in db.execute(
            """
            SELECT c.frame,c.tag,m.revision,c.ship FROM ship_changes c
            CROSS JOIN models m ON m.frame=c.frame AND m.model=c.model
            WHERE c.frame>? AND c.frame<=? AND c.old_model IS NULL""",
            (first, last),
        ):
            if rev in gear and gear[rev].kind == "ship":
                see(i, tag, gear[rev]).hulls.add(ship)

    # Rate is IC/day. Use the left endpoint's owner/camp and exclude repairs.
    # The last snapshot still confirms activity and factory count but adds no IC.
    for i, tag, rev, kind, active, speed in db.execute(
        """
        SELECT p.frame,p.tag,m.revision,p.kind,p.active,p.speed FROM production p
        CROSS JOIN models m USING(frame,model)
        WHERE p.frame BETWEEN ? AND ? AND p.kind IN ('M','N') AND p.speed>0
          AND p.active>0 AND p.repair=0""",
        (first, last),
    ):
        elapsed = hours[i + 1] - hours[i] if i < last else 0
        if rev in gear and (gear[rev].kind == "ship") == (kind == "N"):
            row = see(i, tag, gear[rev])
            row.factories[i] += active
            row.ic += speed * elapsed / 24
    return groups, gear
