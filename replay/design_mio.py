"""Recover the design team's saved equipment modifiers for movie snapshots."""

import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from .library import PARSER
from .rules import _SCRIPT, _fields, _File, _number, _text, _tokens


def _inspect(raw, tokens, kinds):
    # A single equipment stage needs just its chassis. A division can have
    # many chassis, including captured weapons, so read them in one pass.
    path = "equipments/" + (next(iter(kinds)) if len(kinds) == 1 else "*")
    inspector = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    with TemporaryDirectory() as folder:
        save = Path(folder) / "snapshot.hoi4"
        save.write_bytes(raw)
        result = subprocess.run(
            [
                inspector,
                save,
                path,
                "--tokens",
                tokens,
                "--depth",
                "1",
                "--limit",
                "100000",
            ],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            check=True,
        )
    return _fields(_tokens(result.stdout, _SCRIPT, _File(0, "save"), []))


def _unique(block):
    fields = {}
    for key, value in _fields(block.body or []):
        if key.text in fields:
            return {}
        fields[key.text] = value
    return fields


def _id(block):
    return _text(_unique(block), "id") if block else ""


def _bonus(fields):
    # The variant already stores its signed sum, including any equipment
    # filters. Neither the current trait tree nor the line's manufacturer
    # describes the upgrades actually applied to this variant.
    if not {"design_team", "design_team_bonus"} <= fields.keys():
        return None
    team = _unique(fields["design_team"])
    kind, number = _text(team, "type"), _text(team, "id")
    if not all(n.isdecimal() and int(n) > 0 for n in (kind, number)):
        return None
    stats = {}
    for key, value in _unique(fields["design_team_bonus"]).items():
        if not key.isidentifier() or key.startswith("production_"):
            continue
        if n := _number(value.text):
            stats[key] = n
    if stats:
        return {"source": f"mio:{kind}:{number}", "stats": stats}
    return None


class Effects:
    """Only use a verified original for this frame, as supplied by design_grid."""

    def __init__(self, db, roots, tokens):
        # The snapshot works even for imported profiles without MIO scripts.
        self.db = db
        self.tokens = tokens

    def at(
        self, frame: int, tag: str, raw: bytes, revisions: set[int], *, parts=None
    ) -> dict[int, list[dict]]:
        # The tag is the recipient. Match creator on the design itself, never
        # against the recipient of a shipment or captured equipment.
        if not raw or not revisions or not self.tokens:
            return {}
        targets = {
            str(model): (rev, kind, creator, str(parent or ""))
            for model, rev, kind, creator, parent in self.db.execute(
                """SELECT model,revision,type,creator,parent FROM models
                   JOIN designs USING(model,revision) WHERE frame=?""",
                (frame,),
            )
            if rev in revisions and kind and creator
        }
        if not targets:
            return {}
        kinds = {entry[1] for entry in targets.values()}
        try:
            if parts is None:
                records = _inspect(raw, self.tokens, kinds)
            else:
                records = (
                    pair
                    for kind in sorted(kinds)
                    for pair in _fields(
                        _tokens(
                            parts.get("equipments/" + kind, ""),
                            _SCRIPT,
                            _File(0, "save"),
                            [],
                        )
                    )
                )
        except (OSError, ValueError, subprocess.CalledProcessError):
            return {}

        result, seen = {}, set()
        for key, block in records:
            if key.text not in kinds:
                continue
            fields = _unique(block)
            model = _id(fields.get("id"))
            if model not in targets:
                continue
            rev, kind, creator, parent = targets[model]
            if rev in seen:
                result.pop(rev, None)
                continue
            seen.add(rev)
            if (
                key.text != kind
                or _text(fields, "creator") != creator
                or _id(fields.get("parent_id")) != parent
            ):
                continue
            bonus = _bonus(fields)
            if not bonus:
                continue
            modules = []
            if "modules" in fields:
                modules = [
                    (k.text, v.text) for k, v in _fields(fields["modules"].body or [])
                ]
            expected = self.db.execute(
                "SELECT slot,module FROM modules WHERE revision=?", (rev,)
            )
            if sorted(modules) == sorted((s, m) for s, m in expected):
                result[rev] = [bonus]
        return result
