"""Presentation flags shared by the player and offline movie renderer."""

import base64
import gzip
import json
import struct
import sys
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory

from .core import packed
from .identity import _png

_CACHE = "flags-display-v1.gz"
_GERMANY = "GER_fascism"
# A portable recording can outlive its game installation. Keep a simple cross
# available even then, without distributing any artwork from the game.
_FALLBACK = "data:image/svg+xml;base64," + base64.b64encode(b"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 82 52" width="82" height="52">
<rect width="82" height="52" fill="#cd2828"/>
<path d="M0 26H82 M33 0V52" stroke="white" stroke-width="12"/>
<path d="M0 26H82 M33 0V52" stroke="black" stroke-width="7"/>
<circle cx="33" cy="26" r="17" fill="white" stroke="black"/>
<path d="M27 13H39Q34 26 46 20V32Q34 26 39 39H27Q32 26 20 32V20Q32 26 27 13"/>
</svg>""").decode("ascii")


def _disc_emblem(url):
    """Recognize the same red flag under custom tags, at either thumbnail size.

    Only inspect our own identity._png output (one unfiltered RGBA8 IDAT).
    Locate the white disc on the midline, then check the four diagonal arms
    and the white gaps on the same side of each bent tip. A straight cross,
    a tricolour or a plain red field does not match.
    """
    if not url.startswith("data:image/png;base64,"):
        return False
    try:
        png = base64.b64decode(url.partition(",")[2])
        w, h = struct.unpack_from(">II", png, 16)
        if w < 12 or h < 10 or w * h > 65536 or png[37:41] != b"IDAT":
            return False
        stride = 4 * w + 1
        data = zlib.decompressobj().decompress(png[41:], stride * h + 1)
    except (ValueError, struct.error, zlib.error):
        return False
    if len(data) != stride * h or any(data[::stride]):
        return False

    def pixel(x, y):
        i = int(y) * stride + 1 + int(x) * 4
        return data[i : i + 3]

    def red(x, y):
        r, g, b = pixel(x, y)
        return r > 120 and 2 * max(g, b) < r

    if not all(
        red(x, y)
        for x in (w // 10, w - 1 - w // 10)
        for y in (h // 10, h - 1 - h // 10)
    ):
        return False
    cy = h / 2
    span = [x for x in range(w) if not red(x, cy)]
    if not span:
        return False
    cx = (span[0] + span[-1] + 1) / 2
    radius = (span[-1] - span[0] + 1) / 2
    if not 0.2 * h <= radius <= cy or max(pixel(cx, cy)) > 130:
        return False

    def matches(x, y, dark):
        hits = 0
        for _ in range(4):
            rgb = pixel(cx + radius * x, cy + radius * y)
            hits += max(rgb) < 120 if dark else min(rgb) > 155
            x, y = -y, x
        return hits >= 3

    return (
        matches(0.28, 0.28, True)
        and matches(0.35, 0, False)
        and matches(0.45, -0.24, True)
        and matches(0.52, 0.16, False)
    )


def _vanilla(game):
    # Deliberately bypass mod load order and replace_path for just this icon.
    if game:
        for folder in ("gfx/flags", "gfx/flags/medium"):
            try:
                url = _png((Path(game) / folder / f"{_GERMANY}.tga").read_bytes())
                if not _disc_emblem(url):
                    return url
            except (OSError, ValueError):
                continue
    return None


def display_flags(folder: Path, game: str | Path | None) -> bytes:
    """Freeze the display copy at import or first use of an older recording."""
    cache = folder / _CACHE
    if cache.is_file():
        return cache.read_bytes()
    original = folder / "flags.gz"
    if not original.is_file():
        return gzip.compress(b"{}")
    with gzip.open(original) as stream:
        catalog = json.load(stream)
    flags = catalog.get("flags", {})
    replace = {url for url in set(flags.values()) if _disc_emblem(url)}
    if _GERMANY in flags:
        replace.add(flags[_GERMANY])
    cross = _vanilla(game) if replace else None
    for key, url in flags.items():
        if url in replace:
            flags[key] = cross or _FALLBACK
    data = gzip.compress(packed(catalog), compresslevel=4)
    if replace and not cross:
        return data  # Retry if the installation becomes available again.
    try:
        with TemporaryDirectory(dir=folder) as temp:
            path = Path(temp) / _CACHE
            path.write_bytes(data)
            path.replace(cache)
    except OSError:
        pass  # Read-only library.
    return data


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    game = json.loads((folder / "campaign.json").read_bytes()).get("game")
    sys.stdout.buffer.write(display_flags(folder, game))
