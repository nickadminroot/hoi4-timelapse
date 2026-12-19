#!/usr/bin/env python3
"""Cross-check an exported DB against raw facts and optionally a separate CSV scan."""

import argparse
import csv
import gzip
import sqlite3
from itertools import zip_longest
from math import isclose
from pathlib import Path


def check_csv(db, path):
    sql = """SELECT m.*,f.run,f.date,f.hours,coalesce(f.delta_hours,0) AS elapsed,
        coalesce(c.side,m.code) AS member,coalesce(a.name,'') AS faction_name
        FROM metrics m JOIN frames f USING(frame)
        LEFT JOIN countries c ON m.scope='country' AND m.code=c.tag AND m.frame=c.frame
        LEFT JOIN factions a ON a.frame=m.frame AND 'F:'||a.faction=coalesce(c.side,m.code)
        ORDER BY m.frame,m.scope,m.code"""
    fields = [r["name"] for r in db.execute("pragma table_info(metrics)")][3:]
    with gzip.open(path, "rt", encoding="utf-8", newline="") as f:
        count = 0
        for row, vals in zip_longest(db.execute(sql), csv.DictReader(f)):
            count += 1
            if row is None or vals is None:
                raise ValueError(f"CSV and DB row counts differ at {count}")
            for k in (
                "frame",
                "scope",
                "code",
                "run",
                "date",
                "hours",
                "delta_hours",
                "side",
                "faction_name",
            ):
                expect = row[{"delta_hours": "elapsed", "side": "member"}.get(k, k)]
                if str(expect) != vals[k]:
                    raise ValueError(f"Row {count} {k}: {expect} vs {vals[k]}")
            for k in fields:
                if not isclose(row[k], float(vals[k]), abs_tol=1e-8, rel_tol=1e-13):
                    raise ValueError(f"Row {count} {k}: {row[k]} vs {vals[k]}")
    print(f"CSV: {count:,} rows × {len(fields)} metrics match")


def verify(db):
    def reject(name, query):
        row = db.execute(query).fetchone()
        if row is not None:
            raise ValueError(f"{name}: {dict(row)}")
        print("OK", name, flush=True)

    if db.execute("pragma integrity_check").fetchone()[0] != "ok":
        raise ValueError("SQLite integrity check failed")
    reject(
        "clock",
        """select * from (select frame,run,delta_hours,hours-lag(hours) over
        (partition by run order by frame) gap from frames) where gap is not delta_hours or gap<0""",
    )
    reject(
        "province controllers",
        """select frame,count(*) n from control group by frame
        having n<>(select count(*) from provinces where state is not null)""",
    )
    reject(
        "province overrides relative to state controllers",
        """select o.* from overrides o left join provinces p using(province)
        left join states s using(frame,state)
        where s.controller is null or o.controller is null or o.controller=s.controller""",
    )
    reject(
        "war pairs",
        """select frame,min(a,b),max(a,b),count(*) n from wars
        group by frame,min(a,b),max(a,b) having n>1""",
    )
    reject(
        "front sides",
        """select f.frame,f.front,count(t.side) n from fronts f
        left join front_totals t using(frame,front) group by f.frame,f.front having n<>2""",
    )
    reject(
        "assignments",
        """select u.frame,u.unit from units u left join front_totals t using(frame,front,side)
        where (u.reason='assigned')<>(t.side is not null) or (u.front is not null and t.side is null)""",
    )
    reject(
        "front personnel",
        """select t.frame,t.front,t.side from front_totals t left join units u
        using(frame,front,side) group by t.frame,t.front,t.side having
        t.people<>sum(case when u.kind='D' then u.people else 0 end) or
        t.required<>sum(case when u.kind='D' then u.required else 0 end) or
        t.divisions<>count(*) filter(where u.kind='D') or t.wings<>count(*) filter(where u.kind='W')""",
    )
    reject(
        "front equipment",
        """with e as (select frame,front,side,
        sum(case when kind='W' then amount else 0 end) air,
        sum(case when kind='D' and category='tank' then amount else 0 end) armour
        from equipment where front is not null group by frame,front,side)
        select * from front_totals left join e using(frame,front,side)
        where abs(planes-coalesce(air,0))>0.000001 or abs(tanks-coalesce(armour,0))>0.000001""",
    )
    reject(
        "industry by country",
        """with p as (select frame,tag,
        sum(case when kind='M' then speed else 0 end) m,
        sum(case when kind='N' then speed else 0 end) n,
        sum(case when kind='C' then speed else 0 end) c
        from production group by frame,tag)
        select frame,tag from country_stats left join p using(frame,tag)
        where abs(mil_ic-coalesce(m,0))+abs(naval_ic-coalesce(n,0))+abs(civ_ic-coalesce(c,0))>1e-7""",
    )
    reject(
        "factory shares",
        """select frame,tag,line from military_factories group by frame,tag,line
        having abs(sum(estimated_factory_ic)-line_ic)>1e-7""",
    )
    reject(
        "trade & licenses",
        """with cash as (
        select frame,seller tag,lent_cic x from trade union all select frame,buyer,-lent_cic from trade
        union all select frame,seller,lent_cic from licenses union all select frame,buyer,-lent_cic from licenses),
        net as (select frame,tag,sum(x) balance from cash group by frame,tag)
        select frame,tag from country_stats left join net using(frame,tag)
        where civ_after_trade<>healthy_civ+coalesce(balance,0)""",
    )
    reject(
        "fleet",
        """with navy as (select frame,tag,count(*) n,sum(manpower) mp from ships group by frame,tag)
        select frame,tag from country_stats left join navy using(frame,tag)
        where coalesce(n,0)<>ships or coalesce(mp,0)<>sailors""",
    )
    reject(
        "side totals",
        """with sums as (select frame,side code,sum(mil_ic) m,sum(naval_ic) n,
        sum(soldiers) army,sum(ships) hulls,sum(civ_after_trade) civ,sum(war_casualties) lost
        from country_stats group by frame,side)
        select frame,code from sums left join side_stats using(frame,code) where scope is null
        or abs(mil_ic-m)+abs(naval_ic-n)>1e-7 or soldiers<>army or ships<>hulls or civ_after_trade<>civ
        or war_casualties<>lost""",
    )
    reject(
        "cumulative IC",
        """with rates as (select frame,code,scope,run,delta_hours,
        est_mil_ic,est_naval_ic,est_civ_ic,lag(mil_ic) over w m,lag(naval_ic) over w n,lag(civ_ic) over w c
        from metrics join frames using(frame) window w as (partition by scope,code,run order by frame)),
        totals as (select *, sum(m*delta_hours/24.0) over w tm,sum(n*delta_hours/24.0) over w tn,
        sum(c*delta_hours/24.0) over w tc from rates window w as (partition by scope,code,run order by frame))
        select * from totals where scope='country' and abs(est_mil_ic-coalesce(tm,0))+
        abs(est_naval_ic-coalesce(tn,0))+abs(est_civ_ic-coalesce(tc,0))>1e-6""",
    )
    reject(
        "equipment loss changes",
        """with d as (select frame,tag,sum(amount_raw) delta from loss_changes
        group by frame,tag), totals as (select frame,tag,observed_equipment,
        sum(coalesce(delta,0)) over (partition by tag,run order by frame) / 100000.0 amount
        from country_stats left join d using(frame,tag)) select * from totals where abs(amount-observed_equipment)>1e-6""",
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("database", type=Path)
    cli.add_argument("--csv", type=Path, help="Full, unfiltered stats.csv.gz")
    args = cli.parse_args()
    db = sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    verify(db)
    if args.csv:
        check_csv(db, args.csv)


if __name__ == "__main__":
    main()
