"""Identify a subset of the owner's debits. Never book a second loss."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .camps import side_at
from .loss_cost import SCALE
from .prices import air_class


@dataclass
class Pool:
    revisions: set = field(default_factory=set)
    available: float = 0
    value: float = 0
    incoming: float = 0

    def receive(self, models, units, ic):
        self.revisions.update(models)
        self.available += units
        self.incoming += units
        self.value += ic

    def debit(self, cost, units):
        units = min(units, self.available)
        average = self.value / self.available
        self.available -= units
        self.value -= units * average
        return units, units * (cost or average)


def holdings(db, tables, tag, i):
    """Include reserves, training and active wings. Moving units is not loss."""
    values = Counter()
    for name in ("stock", "deployment_stock", "stockpiles"):
        if name not in tables:
            continue
        table = (
            "units CROSS JOIN stock USING(frame,kind,unit)" if name == "stock" else name
        )
        condition = "AND kind='W'" if name == "stock" else ""
        for rev, raw in db.execute(
            f"""SELECT revision,sum(amount_raw) FROM {table}
               JOIN models USING(frame,model) WHERE tag=? AND frame=? {condition}
               GROUP BY revision""",
            (tag, i),
        ):
            values[rev] += raw / SCALE
    return values


class Ownership:
    def __init__(self, db, tables):
        self.db = db
        self.tables = tables
        self.pools = defaultdict(Pool)
        self.last = {}

    def receive(self, tag, donor, group, kind, revisions, units, ic):
        if revisions and units and ic:
            self.pools[tag, donor, group, kind].receive(revisions, units, ic)

    def losses(self, plan, prices, i, year):
        if not self.pools:
            return
        # Ground journals carry the owner's design. Air journals carry only
        # a role. Bound the decline of delivered revisions by logged own losses
        # in the same role and interval, and by unspent supply across years.
        owners, ground, air = {}, Counter(), Counter()
        if "loss_changes" in self.tables:
            for tag, model, raw in self.db.execute(
                """SELECT tag,model,amount_raw FROM loss_changes
                WHERE frame=? AND amount_raw>0""",
                (i,),
            ):
                ground[tag, prices.models.get(model)] += raw / SCALE
        if {"air_losses", "stockpiles", "stock"} <= self.tables:
            for tag, role, n in self.db.execute(
                """SELECT tag,aircraft,total FROM air_losses
                WHERE frame=? AND side='own' AND total>0""",
                (i,),
            ):
                air[tag, air_class(role)] += n
        for (tag, donor, group, kind), pool in self.pools.items():
            if not pool.available:
                continue
            side = side_at(plan, tag, i)
            n = ic = 0
            if group == "air":
                if tag not in owners:
                    owners[tag] = holdings(self.db, self.tables, tag, i)
                    if tag not in self.last:
                        self.last[tag] = holdings(self.db, self.tables, tag, i - 1)
                decrease = pool.incoming + sum(
                    self.last[tag][rev] - owners[tag][rev] for rev in pool.revisions
                )
                role = tag, air_class(kind)
                n, ic = pool.debit(None, min(air[role], max(0, decrease)))
                air[role] -= n
            else:
                for rev in sorted(pool.revisions):
                    if ground[tag, rev] and pool.available:
                        qty, cost = pool.debit(prices.price(rev, tag), ground[tag, rev])
                        ground[tag, rev] -= qty
                        n += qty
                        ic += cost
            pool.incoming = 0
            if n and side and donor != side:
                yield {
                    "from": donor,
                    "to": side,
                    "year": year,
                    "group": group,
                    "type": kind,
                    "units": n,
                    "ic": ic,
                }
        self.last = owners
