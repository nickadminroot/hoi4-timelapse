"""Estimate national factory capacity before consumer goods and spending."""

from collections import defaultdict

FIELDS = ("capacity_civ", "capacity_mil", "capacity_dock")
DAMAGE_FIELDS = ("damaged_civ", "damaged_mil", "damaged_dock")
ALL_FIELDS = FIELDS + DAMAGE_FIELDS
_BUILDINGS = {"industrial_complex": 0, "arms_factory": 1, "dockyard": 2}
_SCALE = 100_000  # ordinary HOI4 decimal fixed point


def _clamp(value):
    return max(0, min(value, _SCALE))


def _coefficient(table, name, variables, tag, state=0):
    if name not in table:
        return 0
    value = table[name]["value"]
    if isinstance(value, str):
        owner, _, key = value.rpartition(".")
        value = variables.get((owner or tag, 0 if owner else state, key.lower()), 0)
    return round(value * _SCALE)


def _domestic(db, frame, local, variables):
    # Sum fractional access within each building type before truncating. Seven
    # colonies with one factory each can supply several factories together.
    effects = defaultdict(list)
    for state, name in db.execute(
        "SELECT state,modifier FROM industry_effects WHERE frame=?", (frame,)
    ):
        effects[state].append(name)
    ratios = {}
    total = defaultdict(lambda: [0, 0, 0])
    damaged = defaultdict(lambda: [0, 0, 0])
    buildings = db.execute(
        """SELECT state,controller,core,owner_core,occupied,compliance,law,building,level,healthy
           FROM industry_access JOIN states USING(frame,state)
           JOIN industry_buildings USING(frame,state) WHERE frame=? AND level>0""",
        (frame,),
    )
    for (
        state,
        tag,
        core,
        owner_core,
        occupied,
        compliance,
        law,
        kind,
        level,
        healthy,
    ) in buildings:
        if state not in ratios:

            def factor(name, tag=tag, state=state):
                return _coefficient(local, name, variables, tag, state)

            ratio = _SCALE + sum(factor(name) for name in effects[state])
            if not owner_core:
                ratio += factor("non_core")
            if not core:
                ratio += factor("non_core_controller")
                if occupied:
                    ratio += factor(law) + factor("compliance_effect_base")
                    ratio += int(factor("compliance_effect") * compliance / 100)
            ratios[state] = max(0, ratio)
        index = _BUILDINGS[kind]
        total[tag][index] += level * ratios[state]
        # Partial health belongs to the next inactive level. Even at 99%
        # it is already included in level - healthy and cannot work yet.
        damaged[tag][index] += (level - healthy) * ratios[state]
    counts = {tag: [v // _SCALE for v in values] for tag, values in total.items()}
    # Apply the same national truncation to both parts in proportion. Keep
    # fractional damage for transfers and time-weighted annual percentages.
    for tag, levels in total.items():
        for i, weighted in enumerate(levels):
            if weighted:
                damaged[tag][i] = counts[tag][i] * damaged[tag][i] / weighted
    return counts, damaged


def _modifiers(db, frame, rules):
    # Restrict the large idea and modifier sets to relevant entries.
    names = set().union(
        *(set(table) for key, table in rules.items() if key != "local_factories")
    )
    modifiers = defaultdict(list)
    if not names:
        return modifiers
    for tag, name in db.execute(
        """SELECT tag,name FROM (
              SELECT tag,idea AS name FROM ideas WHERE frame=?
              UNION ALL SELECT tag,modifier FROM dynamic_modifiers WHERE frame=? AND enabled
              UNION ALL SELECT tag,decision FROM industry_decisions WHERE frame=?
           ) WHERE name IN ("""
        + ",".join("?" for _ in names)
        + ")",
        (frame, frame, frame, *names),
    ):
        modifiers[tag].append(name)
    return modifiers


def _shares(db, frame, rules, variables, modifiers):
    # Use the active diplomatic relation, not the subject's name or faction.
    for tag, master, autonomy in db.execute(
        """SELECT tag,overlord,autonomy FROM industry_accounts JOIN nations USING(frame,tag)
           WHERE frame=? AND overlord IS NOT NULL""",
        (frame,),
    ):
        effects = [autonomy, *modifiers[tag]]
        rates = [
            _clamp(
                sum(_coefficient(rules[key], name, variables, tag) for name in effects)
            )
            for key in ("cic_to_overlord_factor", "mic_to_overlord_factor")
        ]
        yield tag, master, rates


def _exiles(db, frame, defines, counts):
    def value(key):
        return defines.get("NDefines.NCountry.GIE_" + key, {}).get("value")

    maximum = value("MAX_LEGITIMACY")
    if not maximum:
        return
    limits = [
        value(f"HOST_{key}_FROM_LEGITIMACY_MAX") for key in ("CIC", "MIC", "DOCKYARDS")
    ]
    for host, legitimacy in db.execute(
        """SELECT exile_host,legitimacy FROM nations JOIN industry_accounts USING(frame,tag)
           WHERE frame=? AND exile_host IS NOT NULL AND legitimacy IS NOT NULL""",
        (frame,),
    ):
        ratio = min(1, max(0, legitimacy / maximum))
        for index, limit in enumerate(limits):
            if limit:
                counts.setdefault(host, [0, 0, 0])[index] += int(ratio * limit + 0.5)


def capacity(db, frame, profile):
    """Return available civilian, military and naval capacity for each country."""
    return {
        tag: values[:3]
        for tag, values in capacity_and_damage(db, frame, profile).items()
    }


def capacity_and_damage(db, frame, profile):
    """Return FIELDS followed by DAMAGE_FIELDS, a subset of each capacity."""
    rules = profile["industry"]
    variables = {
        (tag, state, key): value
        for tag, state, key, value in db.execute(
            "SELECT tag,state,name,value FROM industry_variables WHERE frame=?",
            (frame,),
        )
    }
    counts, damaged = _domestic(db, frame, rules["local_factories"], variables)
    for tag, civ, mil, dock in db.execute(
        """SELECT code,offsite_civ+trade_in+license_in,offsite_mil,offsite_dock
           FROM metrics WHERE frame=? AND scope='country'""",
        (frame,),
    ):
        levels = counts.setdefault(tag, [0, 0, 0])
        levels[0] += civ
        levels[1] += mil
        levels[2] += dock
    _exiles(db, frame, profile.get("defines", {}), counts)
    modifiers = _modifiers(db, frame, rules)
    for tag, effects in modifiers.items():
        levels = counts.setdefault(tag, [0, 0, 0])
        for index, key in enumerate(
            (
                "industrial_factory_donations",
                "military_factory_donations",
                "dockyard_donations",
            )
        ):
            bonus = sum(
                _coefficient(rules[key], name, variables, tag) for name in effects
            )
            levels[index] = max(0, levels[index] + int(bonus / _SCALE))
    # Off-map capacity, trade and bonuses have no recorded damage. A negative
    # modifier can reduce the available count below the damaged estimate.
    for tag, levels in counts.items():
        for i, level in enumerate(levels):
            damaged[tag][i] = min(level, damaged[tag][i])
    # Compute each transfer once on the same base, independently of tag order.
    incoming = defaultdict(lambda: [0, 0, 0])
    incoming_damage = defaultdict(lambda: [0, 0, 0])
    for tag, master, rates in _shares(db, frame, rules, variables, modifiers):
        levels = counts.setdefault(tag, [0, 0, 0])
        for index, rate in enumerate(rates):
            share = (levels[index] * rate + _SCALE // 2) // _SCALE
            if share:
                # No particular buildings are identified as transferred. Use
                # the share actually credited after rounding, on the same base.
                inactive = damaged[tag][index] * share / levels[index]
                damaged[tag][index] -= inactive
                incoming_damage[master][index] += inactive
            levels[index] -= share
            incoming[master][index] += share
    for tag, received in incoming.items():
        counts[tag] = [a + b for a, b in zip(counts.get(tag, (0, 0, 0)), received)]
        for i, value in enumerate(incoming_damage[tag]):
            damaged[tag][i] += value
    return {tag: levels + damaged[tag] for tag, levels in counts.items()}


def frame_damage(db, frame, profile):
    """Sparse lookup for maps imported before damage was frozen in series.gz."""
    if (
        not profile.get("industry")
        or db.execute("PRAGMA user_version").fetchone()[0] < 9
    ):
        return None
    if not db.execute(
        "SELECT 1 FROM industry_buildings WHERE frame=? AND healthy<level LIMIT 1",
        (frame,),
    ).fetchone():
        return {}
    # Include the matching base so the player can reject a stale estimate.
    return {
        tag: values
        for tag, values in capacity_and_damage(db, frame, profile).items()
        if any(values[3:])
    }


def reported_totals(db, frame):
    """Independent check only. A period average cannot apportion factories by type."""
    return dict(
        db.execute(
            """SELECT a.tag,b.factory_days-a.factory_days FROM industry_accounts a
           JOIN industry_accounts b ON b.tag=a.tag AND b.frame=a.frame+1
           JOIN frames f ON f.frame=a.frame JOIN frames g ON g.frame=b.frame
           WHERE a.frame=? AND f.run=g.run AND g.hours=f.hours+24
             AND a.report_date=b.report_date AND a.slot=b.slot AND b.days=a.days+1
             AND a.factory_days IS NOT NULL AND b.factory_days>=a.factory_days""",
            (frame,),
        )
    )
