"""Directed combat observations for the country tables at the end of a film."""

from collections import Counter, defaultdict
from math import sqrt
from statistics import median

from .flights import damage_source
from .front_activity import unique_reports
from .loss_cost import SCALE, shares
from .movie_stats import war_losses
from .prices import Prices

TARGETS = ("divisions", "buildings", "ships", "trains", "trucks", "railway_guns")


class Airspace:
    """Compare executing allied wings in the battle province's strategic region."""

    def __init__(self, db, first, last, rules, zones):
        self.zones = {int(p): z for p, z in zones.items() if z}
        self.sides = {}
        self.wings = defaultdict(Counter)
        self.planes = Counter()
        self.available = bool(db.execute("PRAGMA table_info(air_missions)").fetchone())
        if not self.available:
            return
        defines = rules.get("defines", {})

        def military(key):
            return defines.get("NDefines.NMilitary." + key, {}).get("value")

        self.fighter = military("ENEMY_AIR_SUPERIORITY_IMPACT")
        self.support = military("AIR_SUPPORT_BASE")
        self.sides = {
            (i, t): s or t
            for i, t, s in db.execute(
                "SELECT frame,tag,side FROM countries WHERE frame BETWEEN ? AND ?",
                (first, last),
            )
        }
        # effective_planes already includes mission efficiency. Use actual aircraft
        # committed to these missions as the cost, including ineffective aircraft.
        for i, tag, zone, task, power, effective, count in db.execute(
            """
            SELECT m.frame,m.tag,m.region,m.executing,m.superiority,m.effective_planes,
                (SELECT sum(amount_raw) FROM stock s WHERE s.frame=m.frame
                 AND s.kind='W' AND s.unit=m.unit)
            FROM air_missions m WHERE frame BETWEEN ? AND ? AND active=1 AND executing<>''
            AND executing NOT IN ('training','exercise','air_training')""",
            (first, last),
        ):
            self.planes[i, tag] += count / SCALE if count else effective or 0
            if not zone:
                continue
            side = self.sides.get((i, tag), tag)
            if task in ("air_superiority", "interception") and power:
                self.wings[i, zone, 0][side] += power
            elif task == "cas" and effective:
                self.wings[i, zone, 1][side] += effective
        # A single aircraft over an otherwise empty zone should not confer
        # the full modifier. Estimate a typical contested force from this run.
        self.scale = []
        for role in (0, 1):
            samples = [
                sum(row.values()) for (_, _, r), row in self.wings.items() if r == role
            ]
            self.scale.append(median(samples) if samples else 0)

    def edge(self, frame, province, winner, victim):
        """Estimated multiplier in favour of the inflicter. Reciprocal on reversal."""
        zone = self.zones.get(province)
        if (
            not zone
            or not self.available
            or self.fighter is None
            or self.support is None
        ):
            return None
        ratios = []
        for i in (frame - 1, frame):
            left = self.sides.get((i, winner), winner)
            right = self.sides.get((i, victim), victim)
            if left == right:
                continue
            ratio = 1.0
            for role, limit in enumerate((abs(self.fighter), max(0, self.support))):
                row = self.wings.get((i, zone, role))
                if not row:
                    continue
                a, b = row[left], row[right]
                bonus = 1 + limit * abs(a - b) / (a + b + self.scale[role])
                ratio *= bonus if a > b else 1 / bonus
            ratios.append(ratio)
        # Half the correction in each direction of the exchange. Average
        # in log space across the two observations bounding this interval.
        if not ratios:
            return None
        return sqrt(sqrt(ratios[0] * ratios[-1]))


def air_results(db, first, last):
    rows = defaultdict(Counter)
    gaps = set()
    for frame, tag, side, kills, total in db.execute(
        """
        SELECT frame,tag,side,sum(air_combat),sum(total) FROM air_losses
        WHERE frame>? AND frame<=? GROUP BY frame,tag,side""",
        (first, last),
    ):
        row = rows[frame, tag]
        if side == "enemy":
            row["kills"] += kills
        else:
            row["lost"] += total
            row["combatLost"] += kills
    for i, tag, *values in db.execute(
        f"""
        SELECT frame,tag,{",".join(TARGETS)} FROM {damage_source(db)}
        WHERE frame>? AND frame<=? AND side='enemy' """,
        (first, last),
    ):
        rows[i, tag].update(dict(zip(TARGETS, values)))
    for (tag,) in db.execute(
        "SELECT DISTINCT tag FROM air_gaps WHERE frame>? AND frame<=?", (first, last)
    ):
        gaps.add(tag)
    return rows, gaps


def army(db, prices, i):
    """All field divisions, regardless of front. Exclude depots and training queues."""
    result = defaultdict(Counter)
    for tag, people in db.execute(
        """
        SELECT tag,sum(people) FROM units WHERE frame=? AND kind='D' GROUP BY tag""",
        (i,),
    ):
        result[tag]["soldierDays"] = people or 0
    for tag, model, amount in db.execute(
        """
        SELECT u.tag,s.model,sum(s.amount_raw) FROM stock s JOIN units u USING(frame,kind,unit)
        WHERE s.frame=? AND s.kind='D' AND s.amount_raw>0 GROUP BY u.tag,s.model""",
        (i,),
    ):
        price = prices.price(prices.models.get(model), tag)
        row = result[tag]
        if price:
            row["icDays"] += price * amount / SCALE
        else:
            row["unpricedDays"] += amount / SCALE
    return result


class Contact:
    """Local evidence for a single direction, without adding a second loss ledger."""

    def __init__(self):
        self.observed = Counter()
        self.gear = Counter()
        self.live = Counter()

    def observe(self, weight, fraction, edge, *, active=False, gear=False):
        row = self.live if active else self.gear if gear else self.observed
        ground = weight * (1 - max(0, min(1, fraction)))
        row["total"] += weight
        row["ground"] += ground
        row["adjusted"] += ground / (edge or 1)
        if edge is not None:
            row["matched"] += weight

    def factors(self, gear=False):
        row = self.gear if gear and self.gear["total"] else self.observed
        if not row["total"]:
            row = self.live
        if not row["total"]:
            return 1, 1, 0
        return tuple(row[k] / row["total"] for k in ("ground", "adjusted", "matched"))


def participants(tags, people):
    # A joint report contains one loss amount per side. Where possible use
    # the directed war counters to divide it, never the full amount per flag.
    own, other = map(set, tags)
    weights = {
        (v, t): people[v, t] for v in sorted(own) for t in sorted(other) if v != t
    }
    return shares(weights if any(weights.values()) else dict.fromkeys(weights, 1))


def report_contacts(reports, air, directed, prices, contacts, equipment):
    for i, _, _, province, tags, lost, fractions, items in reports:
        for side in (0, 1):
            weights = participants((tags[side], tags[1 - side]), directed[i])
            for (victim, tag), portion in weights:
                value = 0
                for owner, recovered, model, raw in items:
                    if owner != side or recovered or raw <= 0:
                        continue
                    rev = prices.models.get(model)
                    if rev in prices.designs and prices.designs[rev][2] != "air":
                        value += (prices.price(rev, victim) or 0) * raw / SCALE
                if value:
                    equipment[i, victim][tag] += value * portion
                edge = air.edge(i, province, tag, victim)
                contact = contacts[i, victim, tag]
                contact.observe(lost[side] * portion, fractions[side] or 0, edge)
                contact.observe(value * portion, fractions[side] or 0, edge, gear=True)


def live_contacts(db, first, last, air, directed, contacts):
    """On days without a final report use changes in HP, never cumulative HP."""
    if not db.execute("PRAGMA table_info(land_combat)").fetchone():
        return
    previous = {}
    for i in range(first, last + 1):
        current = {}
        for bid, p, duration, side, own, opponents, hp, cas in db.execute(
            """
            SELECT a.battle,a.province,a.duration,a.attacker,a.tags,b.tags,a.ground_str,a.air_str
            FROM land_combat a JOIN land_combat b USING(frame,battle)
            WHERE a.frame=? AND a.attacker<>b.attacker""",
            (i,),
        ):
            key = bid, p, side
            current[key] = duration, hp, cas
            if i == first:
                continue
            old = previous.get(key)
            if old and old[0] <= duration:
                hp, cas = max(0, hp - old[1]), max(0, cas - old[2])
            if hp + cas <= 0:
                continue
            for (v, t), share in participants(
                (own.split(), opponents.split()), directed[i]
            ):
                contacts[i, v, t].observe(
                    (hp + cas) * share,
                    cas / (hp + cas),
                    air.edge(i, p, t, v),
                    active=True,
                )
        previous = current


def allocate_ic(total, reported, people, live):
    """Only spend the victim's logged IC once, even with several opponents."""
    result = Counter()
    covered = min(total, sum(reported.values()))
    for tag, part in shares(reported):
        result[tag] += covered * part
    if total > covered:
        for tag, part in shares(people or live or reported):
            result[tag] += (total - covered) * part
    return result


def observations(db, dates, rules, zones, ledger):
    first, last = min(dates), max(dates)
    air = Airspace(db, first, last, rules, zones)
    flights, gaps = air_results(db, first, last) if air.available else ({}, set())
    directed = defaultdict(Counter)
    for i, v, t, amount in war_losses(db, first, last, dates):
        directed[i][v, t] += amount
    reports = defaultdict(list)
    for report in unique_reports(db, first, last):
        reports[report[1]].append(report)
    contacts = defaultdict(Contact)
    equipment = defaultdict(Counter)
    live_contacts(db, first, last, air, directed, contacts)
    start = db.execute(
        "SELECT min(frame) FROM frames WHERE run=(SELECT run FROM frames WHERE frame=?)",
        (first,),
    ).fetchone()[0]
    prices = Prices(db, rules)
    forces = {}
    for i in range(start, last + 1):
        prices.update(i, wings=False)
        if i < first:
            continue
        forces[i] = army(db, prices, i)
        report_contacts(reports[i], air, directed, prices, contacts, equipment)

    people = defaultdict(Counter)
    live = defaultdict(Counter)
    for i, pairs in directed.items():
        for (v, t), amount in pairs.items():
            people[i, v][t] += amount
    for (i, v, t), contact in contacts.items():
        if contact.live["total"]:
            live[i, v][t] = contact.live["total"]
    # "battle" already resolves missing country logs with unique reports.
    # No wear, training, recovered equipment or logistics in this ledger.
    debits = {
        (i, t): data["battle"]
        for i, t, _, data in ledger["countries"]
        if first < i <= last and data.get("battle")
    }
    land = defaultdict(Counter)
    for i, v in sorted(people.keys() | debits.keys()):
        losses = people[i, v]
        cost = debits.get((i, v), 0)
        ic = allocate_ic(cost, equipment[i, v], losses, live[i, v])
        for t in sorted(losses.keys() | ic.keys()):
            for key, value in (("men", losses[t]), ("ic", ic[t])):
                if not value:
                    continue
                ground, adjusted, matched = contacts[i, v, t].factors(gear=key == "ic")
                for tag, suffix in ((t, ""), (v, "Lost")):
                    row = land[i, tag]
                    row[key + suffix] += value
                    row["ground" + key.title() + suffix] += value * ground
                    row["adjusted" + key.title() + suffix] += value * adjusted
                    row["matched" if key == "men" else "matchedIc"] += matched * value
        unknown = cost - sum(ic.values())
        if unknown > 1e-6:
            row = land[i, v]
            for key in ("icLost", "groundIcLost", "adjustedIcLost", "unassignedIc"):
                row[key] += unknown

    for i, tag, _, values in ledger["countries"]:
        if first < i <= last and (i, tag) in land and values.get("unpriced_ground"):
            land[i, tag]["unpricedLoss"] += values["unpriced_ground"]

    for (i, tag), row in land.items():
        days = (dates[i] - dates[i - 1]) / 24
        row["days"] = days
        for end in (i - 1, i):
            for k, n in forces[end].get(tag, {}).items():
                row[k] += n * days / 2
    if air.available:
        for (i, tag), planes in air.planes.items():
            for end in (i, i + 1):
                if first < end <= last:
                    days = (dates[end] - dates[end - 1]) / 24
                    flights[end, tag]["planeDays"] += planes * days / 2
                    flights[end, tag]["days"] += days / 2
    return land, flights, gaps, air.available
