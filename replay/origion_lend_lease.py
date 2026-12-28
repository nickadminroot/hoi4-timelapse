"""Origion's allies_ll decisions. The ordinary diplomacy ledger is independent."""

from collections import Counter, defaultdict

from .camps import side_at
from .loss_cost import SCALE
from .movie_stats import family

# ENG holds one cumulative ledger for all the Allies, including simultaneous
# missions. It does not identify a donor country. Targets are fixed by the mod.
LEDGER, RECIPIENT = "ENG", "SOV"
MARKER = "lend_lease_side_progress"
EQUIPMENT = {
    "fighters": "small_plane_airframe",
    "cas": "small_plane_cas_airframe",
    **{
        name: name + "_equipment"
        for name in (
            "infantry",
            "anti_air",
            "anti_tank",
            "artillery",
            "support",
            "motorized",
            "mechanized",
            "amphibious_mechanized",
            "train",
        )
    },
    **{
        name: name
        for size in ("light", "medium", "heavy")
        for role in ("", "aa_", "amphibious_", "artillery_", "destroyer_")
        if (name := f"{size}_tank_{role}chassis")
    },
}


def counters(variables):
    if (
        MARKER not in variables
        or not {"fighters_sent", "infantry_sent"} <= variables.keys()
    ):
        return {}
    return {k: variables[k + "_sent"] for k in EQUIPMENT if k + "_sent" in variables}


def category(key):
    if key in ("fighters", "cas"):
        return "air", "fighter" if key == "fighters" else "cas"
    if key == "amphibious_mechanized":
        return "general", "mechanized"
    return family("", EQUIPMENT[key])


def mixture(db, tables, prices, plan, frame, camp):
    """Evidence for unit prices only. Never count inventory changes as aid."""
    owners = {tag for tag in plan["spans"] if side_at(plan, tag, frame) == camp}
    # Equipment made by a former ally may still be in an ally's reserves.
    creators = owners | {
        tag
        for tag, spans in plan["spans"].items()
        if any(start <= frame and code == camp for start, _, code in spans)
    }
    inbound = Counter()
    outgoing = defaultdict(Counter)
    for table, where in [
        ("stockpiles", ""),
        ("deployment_stock", "AND tag=?"),
        ("stock", "AND tag=?"),
        ("loss_changes", "AND tag=?"),
    ]:
        if table not in tables:
            continue
        source = (
            "units CROSS JOIN stock USING(frame,kind,unit)"
            if table == "stock"
            else table
        )
        start = frame if table == "loss_changes" else frame - 1
        for i, tag, rev, amount in db.execute(
            f"""
          SELECT frame,tag,revision,sum(amount_raw) FROM {source}
          JOIN models USING(frame,model) WHERE frame BETWEEN ? AND ? {where}
          GROUP BY frame,tag,revision""",
            (start, frame, RECIPIENT) if where else (start, frame),
        ):
            change = amount if i == frame else -amount
            if (
                tag == RECIPIENT
                and rev in prices.designs
                and prices.designs[rev][1] in creators
            ):
                inbound[rev] += change
            elif tag in owners:
                outgoing[tag][rev] -= change
    return +inbound, [+stock for stock in outgoing.values()]


def valuation(prices, evidence, key, raw):
    # Compare matching revisions, not save-local equipment IDs. Stock already
    # issued or lost between observations may leave a much better sample on
    # the sender's side. Require a matching gain before using a donor sample.
    def matches(stock):
        return Counter(
            {
                rev: n
                for rev, n in stock.items()
                if rev in prices.designs
                and prices.designs[rev][0].startswith(EQUIPMENT[key])
            }
        )

    incoming, senders = evidence
    received = matches(incoming)
    if not received:
        return None, set()
    shipped = Counter()
    for stock in senders:
        sample = matches(stock)
        if sample & received:
            shipped.update(sample)
    mix = (
        min((received, shipped), key=lambda c: abs(raw - c.total()))
        if shipped
        else received
    )
    value = 0
    for rev, n in mix.items():
        cost = prices.price(rev, RECIPIENT)
        if cost is None:
            return None, set()
        value += cost * n
    return value / mix.total() * raw / SCALE, set(received)
