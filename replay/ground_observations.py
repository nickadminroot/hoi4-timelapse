"""Per-save ownership of ground debits, before assigning camps or years."""

from collections import defaultdict

from .loss_cost import SLOTS


class Supply:
    """The most recent slot is still open, even at 00:00 in a daily save."""

    def __init__(self, db):
        self.db = db
        self.end = {}
        self.amounts = {}
        self.hour = None

    def changes(self, i, hour):
        end, amounts = {}, {}
        for tag, resource, last, slot, raw in self.db.execute(
            """SELECT tag,resource,last_index,slot,amount_raw FROM supply_log
               WHERE frame=? AND resource IN ('trains','trucks_killed','trucks_attrition')
               AND amount_raw>0""",
            (i,),
        ):
            if 0 <= last < SLOTS and 0 <= slot < SLOTS:
                end[tag] = last
                amounts[tag, resource, slot] = raw
        result = []
        if self.hour is not None:
            days = hour // 24 - self.hour // 24
            for key, raw in amounts.items():
                tag, resource, slot = key
                age = (end[tag] - slot) % SLOTS
                advance = days
                if tag in self.end and days < SLOTS:
                    # A non-midnight snapshot can be on either side of the
                    # supply tick. Prefer the observed pointer when consistent.
                    moved = (end[tag] - self.end[tag]) % SLOTS
                    if abs(moved - days) <= 1:
                        advance = moved
                if age < advance:
                    delta = raw  # new day, possibly a reused slot
                elif age == advance and self.end.get(tag) == slot:
                    # Old saves export non-zero slots only. The last day can
                    # receive its first loss after the previous snapshot.
                    delta = raw - self.amounts.get(key, 0)
                else:
                    continue
                if delta > 0:
                    result.append((tag, resource, delta))
        self.end, self.amounts, self.hour = end, amounts, hour
        return result


def _holders(db, i, tags):
    # The design creator is not the owner. Captured and lend-leased models
    # can appear in an entirely different army. Look on both sides of the
    # observation, including divisions which disappeared in the battle.
    owners = defaultdict(set)
    if not tags or not db.execute("PRAGMA table_info(stock)").fetchone():
        return owners
    placeholders = ",".join("?" for _ in tags)
    for tag, revision in db.execute(
        f"""SELECT DISTINCT u.tag,m.revision FROM units u
          CROSS JOIN stock s USING(frame,kind,unit) JOIN models m USING(frame,model)
          WHERE u.frame BETWEEN ? AND ? AND u.kind='D' AND u.tag IN ({placeholders}) AND s.amount_raw>0""",
        (i - 1, i, *tags),
    ):
        owners[revision].add(tag)
    return owners


def report_gear(day, reports, logged):
    """Filter the report to unlogged owners before Day applies its weights.

    Never split a logged model over all allies by army size. A mixed side
    without a unique source of ownership cannot give a reliable residual:
    the owner's journal can have charged part of the battle on earlier days.
    """
    i = day.i
    joint = {
        tag
        for report in reports
        for tags in report[4]
        if len(tags) > 1 and any((i, t) not in logged for t in tags)
        for tag in tags
    }
    holders = _holders(day.p.db, i, joint)
    if joint:
        for tag, model in day.p.db.execute(
            "SELECT tag,model FROM loss_changes WHERE frame=? AND reason=0 AND amount_raw>0",
            (i,),
        ):
            if tag in joint:
                holders[day.p.models.get(model)].add(tag)
    prior = {}
    for edge, _, _, province, tags, _, _, items in reports:
        for side, recovered, model, raw in items:
            if recovered or raw <= 0:
                continue
            participants = set(tags[side])
            missing = {t for t in participants if (i, t) not in logged}
            if not missing:
                continue
            rev = day.p.models.get(model)
            if day.p.designs.get(rev, (None, None, None))[2] == "air":
                continue
            possible = (participants & holders.get(rev, set())) or participants
            missing &= possible
            if not missing:
                continue
            overlap = False
            for tag in missing:
                key = edge, province, tag
                if key not in prior:
                    prior[key] = _earlier_debits(day.p.db, edge, i, province, tag)
                if rev in prior[key]:
                    overlap = True
            if possible != missing or overlap:
                family = day.p.families.get(rev)
                for tag in missing:
                    flag = family[0] + "Partial" if family else "unknown"
                    day.nations[tag][flag] = True
                continue
            groups = list(tags)
            groups[side] = sorted(missing)
            yield province, groups, [(side, False, model, raw)]


def history_only(db, dates, reports, links, logged):
    """Do not mistake a copied journal for a new observation of combat.

    Be conservative for reports appearing after their interval or while an
    owner is still updating a journal. A late report might describe an earlier
    debit, including one with a different local model number.
    """
    if not links:
        return set()
    updated = set(
        db.execute(
            "SELECT DISTINCT frame,tag FROM loss_changes WHERE frame>? AND frame<=?",
            (min(dates), max(dates)),
        )
    )
    stale = set()
    for i, rows in reports.items():
        if i not in links:
            continue
        present, active = links[i]
        silent = set(present).difference(active)
        lost, delayed = set(), set()
        for _, _, hour, _, tags, _, _, items in rows:
            owners = delayed if hour < dates[i - 1] else lost
            for side, recovered, _, raw in items:
                if not recovered and raw > 0:
                    owners.update(tags[side])
        for tag in (lost & silent) - delayed:
            if (i, tag) in logged and (i, tag) not in updated:
                stale.add((i, tag))
    return stale


def _earlier_debits(db, edge, i, province, tag):
    """Models already debited while a battle was still running at the cut."""
    # A late report may surface after the owner's journal disappeared.
    # Compare revisions even when the personal debit preceded the film cut.
    start = (
        db.execute("SELECT hours FROM frames WHERE frame=?", (edge,)).fetchone()[0]
        if edge < i
        else None
    )
    if db.execute("PRAGMA table_info(land_combat)").fetchone():
        start = min(
            (
                hour - duration
                for tags, hour, duration in db.execute(
                    """SELECT tags,hours,duration FROM land_combat JOIN frames USING(frame)
         WHERE frame=? AND province=?""",
                    (edge - 1, province),
                )
                if tag in (tags or "").split() and duration
            ),
            default=start,
        )
    if start is None:
        return set()
    return {
        revision
        for (revision,) in db.execute(
            """SELECT DISTINCT revision FROM loss_changes l JOIN models USING(frame,model)
         WHERE frame BETWEEN (SELECT min(frame) FROM frames WHERE hours>=? AND run=(SELECT run FROM frames WHERE frame=?)) AND ?
         AND tag=? AND reason=0 AND amount_raw>0""",
            (start, i, i - 1, tag),
        )
    }
