"""Read is_converting on replays imported before military line conversions."""

from .save_supplement import supplement


def conversions(db, root):
    """Additional (frame, owner, line, model) keys. Never edit a published replay."""
    if db.execute(
        "SELECT 1 FROM metadata WHERE key='equipment_conversions' AND value='1'"
    ).fetchone():
        return set()
    rows = supplement(
        db,
        root,
        "conversions-v1",
        "--equipment-conversions",
        lambda tag, line, model: (tag, int(line), int(model)),
    )
    return None if rows is None else {tuple(row) for row in rows}
