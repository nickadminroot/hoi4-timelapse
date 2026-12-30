"""Resolve designer sprites in the replay owner's matching local game profile.

Only in-memory images for the selected pages of an offline export. Neither
rule values nor equipment selection depend on the available presentation art.
"""

import base64
import io
import re
import sys
from datetime import datetime
from pathlib import Path

from . import rules
from .rules import _fields, _text

# Restrict parsing to the designer declarations. Some .gfx files also contain
# unrelated shader code. Only literal texture references are supported.
_SPRITE = re.compile(r"\bspriteType\s*=\s*\{([^{}]*)\}", re.IGNORECASE)
_PROP = re.compile(r'(\w+)\s*=\s*(?:"([^"\r\n]*)"|([^"\s{}]+))')
_FOLDERS = {"air": "planes", "tank": "tanks", "ship": "ships"}
_BACK = {
    "air": "generic_plane_blueprint_background",
    "tank": "tank_blueprint_background",
    "ship": "ship_view_bg",
}
_UI = {
    "slot": "equipment_module_bg",
    "empty": "emsi_empty",
    "cell": "div_subunit_item_bg",
    "new": "new_regiment_slot",
    "less": "naval_decrease_amount",
    "more": "naval_increase_amount",
}


def _props(body):
    return {k.text.lower(): v for k, v in _fields(body or [])}


def _children(body, kind):
    for k, v in _fields(body or []):
        if k.text.lower() == kind:
            yield v.body, _props(v.body)


def _windows(body):
    return {
        _text(p, "name").lower(): v for v, p in _children(body, "containerwindowtype")
    }


class Designer:
    def __init__(self, roots, imported):
        self.layers = [
            (p, rules._metadata(p, i, [])["replace_path"]) for i, p in enumerate(roots)
        ]
        self.imported = imported
        self.sprites = {}
        self.windows = {}
        self.images = {}
        for src in self.files("interface", "*.gfx"):
            text = self.read(src)
            if not re.search(
                r"GFX_(?:unit_|EMI_|SMI_|TC_|SD_tv|SM_|EMSI_|equipment_module|div_subunit|new_regiment|naval_|\w*blueprint|ship_view)",
                text,
                re.IGNORECASE,
            ):
                continue
            for block in _SPRITE.findall(re.sub(r"#.*", "", text)):
                d = {
                    k.lower(): quoted or bare
                    for k, quoted, bare in _PROP.findall(block)
                }
                if "texturefile" in d and "name" in d:
                    self.sprites[d["name"].lower()] = d

    def files(self, folder, pattern):
        sources = {}
        for root, replace in self.layers:
            if folder in replace:
                sources.clear()
            for file in sorted((root / folder).glob(pattern)):
                if file.is_file() and file.resolve().is_relative_to(root / "interface"):
                    sources[file.name] = file
        return sources.values()

    def read(self, src):
        s = src.stat()
        if s.st_size > 16_777_216 or self.imported and s.st_mtime > self.imported:
            return ""
        return src.read_text("utf-8-sig", errors="replace")

    def image(self, name):
        from PIL import Image

        name = name.lower()
        if name in self.images:
            return self.images[name]
        ref = self.sprites.get(name, {})
        file = Path(ref.get("texturefile", "").replace("\\", "/"))
        if (
            not file.parts
            or file.parts[0] != "gfx"
            or ".." in file.parts
            or file.suffix.lower() not in {".dds", ".tga", ".png"}
        ):
            return None
        src = None
        for root, replace in self.layers:
            if file.parent.as_posix() in replace:
                src = None
            if (root / file).is_file():
                src = (
                    root / file
                    if (root / file).resolve().is_relative_to(root / "gfx")
                    else None
                )
        if not src or self.imported and src.stat().st_mtime > self.imported:
            return None
        try:
            frames = int(ref.get("noofframes", "1"))
            with Image.open(src, formats=("DDS", "TGA", "PNG")) as im:
                if im.width * im.height > 4194304 or frames < 1 or im.width % frames:
                    return None
                # The second unit frame is the alternative NATO counter.
                icon = im.crop((0, 0, im.width // frames, im.height)).convert("RGBA")
        except (OSError, ValueError, NotImplementedError, Image.DecompressionBombError):
            return None
        self.images[name] = icon
        return icon

    def gui(self, kind):
        if kind not in self.windows:
            entries = {}
            for path in self.files(
                "interface/equipmentdesigner/" + _FOLDERS[kind], "*.gui"
            ):
                tokens = rules._tokens(
                    self.read(path), rules._SCRIPT, rules._File(0, path.name), []
                )
                for body, _ in _children(tokens, "guitypes"):
                    entries.update(_windows(body))
            self.windows[kind] = entries
        return self.windows[kind]

    def blueprint(self, kind, chassis, archetype, tag, modules, specs):
        layouts = self.gui(kind)
        body = next(
            (
                layouts[k]
                for base in [chassis, archetype]
                if base
                for suffix in ["_" + tag, ""]
                if (k := "equipment_designer_" + base.lower() + suffix) in layouts
            ),
            None,
        )
        for _, icon in _children(body, "icontype"):
            if _text(icon, "name") in ("equipment_image", "equipment_image_overlay"):
                image = self.image(_text(icon, "spritetype"))
                if image is None:
                    continue
                result = image.copy()
                slots = _windows(_windows(body).get("module_slots"))
                for mod in modules:
                    options = _windows(slots.get(mod["slot"].lower()))
                    key = mod["type"]
                    info = specs.get(key, {})
                    # Use the normal sprite, never the hover highlight.
                    choice = next(
                        (
                            options[s.lower()]
                            for s in [key, info.get("gfx"), info.get("category")]
                            if s and s.lower() in options
                        ),
                        None,
                    )
                    for _, overlay in _children(choice, "icontype"):
                        part = self.image(_text(overlay, "spritetype"))
                        if part is None:
                            continue
                        pos = (
                            _props(overlay["position"].body)
                            if "position" in overlay
                            else {}
                        )
                        try:
                            x, y = (int(_text(pos, axis) or 0) for axis in "xy")
                        except ValueError:
                            continue
                        if abs(x) < result.width and abs(y) < result.height:
                            result.alpha_composite(part, (x, y))
                return result.crop(result.getbbox()) if result.getbbox() else None
        return None


def _png(image):
    out = io.BytesIO()
    image.save(out, "PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")


def enrich(designs, selected, profile, created):
    """Use roots already verified against the campaign's balance fingerprint."""
    if not profile.roots:
        return
    try:
        import PIL.Image  # noqa: F401
    except ImportError:
        print("Install Pillow to display the local designer icons", file=sys.stderr)
        return
    art = {}
    try:
        gui = Designer(
            profile.roots,
            datetime.fromisoformat(created).timestamp() if created else None,
        )
        if not gui.sprites:
            return

        def put(key, *names):
            if key in art:
                return
            for name in names:
                image = gui.image("gfx_" + name)
                if image is not None:
                    art[key] = _png(image)
                    return

        for key, sprite in _UI.items():
            put(key, sprite)
        for group in designs["series"]:
            for stage in group["stages"]:
                grid = stage.get("formation", {}).get("grid") or {}
                for column in grid.values():
                    for cell in (column or {}).get("cells", []):
                        unit = cell["type"]
                        put("unit:" + unit, f"unit_{unit}_icon_medium")
        for series, stage, chassis, *_ in selected:
            tag = (stage.get("creator") or series["tag"]).lower()
            kind = series["kind"]
            put("bg:" + kind, _BACK[kind])
            family = "smi_" if kind == "ship" else "emi_"
            for mod in stage["modules"]:
                name = mod["type"]
                info = profile.modules.get(name, {})
                sprite = info.get("gfx") or name
                put(
                    "module:" + tag + ":" + name,
                    family + tag + "_" + sprite,
                    family + sprite,
                    family + name,
                    family + info.get("category", ""),
                )
            attrs, _ = profile.chassis(chassis)
            result = gui.blueprint(
                kind,
                chassis,
                _text(attrs, "archetype"),
                tag,
                stage["modules"],
                profile.modules,
            )
            if result is not None:
                art["model:" + str(stage["revision"])] = _png(result)
    except (OSError, ValueError) as error:
        print("Unavailable designer art:", error, file=sys.stderr)
    if art:
        designs["art"] = art
