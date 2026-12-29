"""Identify tank division templates from the campaign's battalion requirements."""

_TANK_EQUIPMENT = (
    "_tank_chassis",
    "_tank_equipment",
    "_tank_amphibious_chassis",
    "_tank_amphibious_equipment",
    "_tank_destroyer_chassis",
    "_tank_destroyer_equipment",
)


def tank_battalion(kind, profiles):
    """Use the line battalion's requirements even when its tanks ran out."""
    if kind.startswith("hq_"):
        return False
    need = profiles.get(kind, {}).get("need")
    if not need:
        return kind == "armor" or kind.endswith(("_armor", "_tank_destroyer_brigade"))
    return any(
        quantity > 0
        and not equipment.startswith("anti_tank_")
        and equipment.endswith(_TANK_EQUIPMENT)
        for equipment, quantity in need.items()
    )


def tank_revisions(db, rules):
    """Return template revisions with at least one qualifying line battalion."""
    profiles = rules.get("sub_units", {})
    return {
        revision
        for revision, kind in db.execute(
            "SELECT revision,type FROM battalions WHERE kind='line'"
        )
        if tank_battalion(kind, profiles)
    }
