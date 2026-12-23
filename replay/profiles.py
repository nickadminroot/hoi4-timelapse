"""Local, reproducible inputs for rebuilding a replay after Steam updates."""

import os
import re
import shutil
import tarfile
from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory

from compression import zstd

from .localize import LANGUAGES
from .rules import _files, _formation, _kind, _metadata, _read, rules


def _hash(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


# Keep this list in step with parser/map.cpp, atlas, identity and localize.
# A replacement default.map can point to a file in an earlier layer.
def _map_names(roots):
    names = {
        "default.map",
        "definition.csv",
        "provinces.bmp",
        "heightmap.bmp",
        "rivers.bmp",
        "adjacencies.csv",
        "buildings.txt",
        "unitstacks.txt",
    }
    for root in roots:
        settings = root / "map/default.map"
        if settings.is_file():
            for quoted, bare in re.findall(
                r'\b(?:definitions|provinces|adjacencies|heightmap|rivers)\s*=\s*(?:"([^"]+)"|([^#\s]+))',
                settings.read_text("utf-8-sig", errors="replace"),
            ):
                path = Path((quoted or bare).replace("\\", "/"))
                if path.is_absolute() or ".." in path.parts:
                    raise ValueError(f"Проверьте файл профиля • {path}")
                names.add(path.as_posix())
    return {"map/" + name for name in names}


def _used(name, maps):
    folder, _, filename = name.rpartition("/")
    if name.startswith("localisation/"):
        # _Names also reads mods that identify the language only in the header.
        return filename.endswith(".yml") and (
            "_l_" not in filename[:-4]
            or any(filename.endswith(f"_l_{lang}.yml") for lang in LANGUAGES.values())
        )
    if name.startswith("map/"):
        return name in maps or (
            folder == "map/strategicregions" and filename.endswith(".txt")
        )
    if name.startswith("gfx/"):
        return folder in {"gfx/flags", "gfx/flags/medium"}
    if _kind(name) or _formation(name):
        return True
    if name.startswith("common/doctrines/") and filename.lower().endswith(".txt"):
        return True
    if folder == "common/countries":
        return filename in {"colors.txt", "cosmetic.txt"}
    return folder in {
        "history/states",
        "history/countries",
        "common/ideas",
        "common/technologies",
        "common/units/equipment/upgrades",
        "common/equipment_groups",
        "common/dynamic_modifiers",
        "common/country_leader",
        "common/modifiers",
        "common/decisions",
        "common/continuous_focus",
        "common/national_focus",
        "common/ideologies",
        "common/factions/templates",
        "common/units/names_divisions",
        "common/units/names_ships",
    } and filename.lower().endswith(".txt")


def _inputs(root, tokens, maps):
    # Preserve layer boundaries. A base layer can be shared by many playsets.
    _, files = _files([root], [{"layer": 0, "replace_path": []}])
    # Some mods use non-standard extensions in default.map. The legacy
    # fingerprint only indexes known suffixes, but both readers follow the map.
    for name in sorted(
        files.keys() | {name for name in maps if (root / name).is_file()}
    ):
        if _used(name, maps):
            yield name, root / name
    for name in ("descriptor.mod", "launcher-settings.json"):
        if (root / name).is_file():
            yield name, root / name
    if tokens:
        yield "tokens.tsv", tokens


def _write(path, root, tokens, maps):
    # Stable member order and headers allow identical layers to share an inode.
    with (
        zstd.open(path, "wb", level=9) as output,
        tarfile.open(fileobj=output, mode="w|") as archive,
    ):
        for name, src in _inputs(root, tokens, maps):
            if src != tokens and not src.resolve().is_relative_to(root):
                raise ValueError(f"Проверьте файл профиля • {src}")
            with src.open("rb") as data:
                member = tarfile.TarInfo(name)
                member.size = os.fstat(data.fileno()).st_size
                archive.addfile(member, data)
    with path.open("rb") as stream:
        os.fsync(stream.fileno())


def _unpack(path, dest):
    # Only plain files in a new directory. Never restore links or permissions.
    with tarfile.open(path, "r:zst", stream=True) as archive:
        for member in archive:
            target = dest / member.name
            if (
                not member.isreg()
                or not target.is_relative_to(dest)
                or ".." in Path(member.name).parts
                or Path(member.name).is_absolute()
            ):
                raise ValueError("Повреждён архив профиля игры")
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as src, target.open("xb") as out:
                shutil.copyfileobj(src, out)
        while archive.fileobj.read(1 << 20):
            pass


def paths(folder, item):
    keys = item["profileArchives"]
    if len(keys) != len(item["mods"]) + 1:
        raise ValueError("Повреждён архив профиля игры")
    for key in keys:
        if not re.fullmatch("[a-f0-9]{64}", key):
            raise ValueError("Повреждён архив профиля игры")
        path = folder / "profile" / (key + ".tar.zst")
        if path.resolve() != path or _hash(path) != key:
            raise ValueError("Повреждён архив профиля игры")
        yield path


def unpack(folder, item, temp):
    roots = []
    for i, path in enumerate(paths(folder, item)):
        # A mod without a descriptor uses its original folder name as its name.
        name = Path(item["mods"][i - 1]).name if i else "game"
        if name in ("", ".", ".."):
            raise ValueError("Повреждён архив профиля игры")
        root = temp / str(i) / name
        root.mkdir(parents=True)
        _unpack(path, root)
        roots.append(root)
    return roots[0], roots[1:], roots[0] / "tokens.tsv"


def capture(folder, game, mods, tokens, fingerprint):
    """Build and check a complete snapshot before publishing it in one rename."""
    with TemporaryDirectory(dir=folder) as tmp:
        temp = Path(tmp)
        profile = temp / "profile"
        profile.mkdir()
        keys = []
        roots = [game, *mods]
        maps = _map_names(roots)
        for i, root in enumerate(roots):
            path = temp / "layer.tar.zst"
            _write(path, root, tokens if not i else None, maps)
            key = _hash(path)
            keys.append(key)
            target = profile / (key + ".tar.zst")
            if target.exists():
                continue
            for old in folder.parent.glob("*/profile/" + target.name):
                if old.resolve() == old and _hash(old) == key:
                    try:
                        os.link(old, target)
                    except OSError:
                        break  # Filesystem without hard links.
                    break
            if not target.exists():
                path.replace(target)
        saved_game, saved_mods, table = unpack(
            temp, {"mods": mods, "profileArchives": keys}, temp
        )
        # Legacy fingerprints also cover unused resources (e.g. all ten
        # translations). Verify the full installation and the exact subset
        # independently. Never compare a reduced profile to the old full hash.
        layers = [_metadata(root, i, []) for i, root in enumerate(roots)]
        vanilla, effective = _files(roots, layers)
        selected = {n: f for n, f in effective.items() if _used(n, maps)}
        _, expected = _read(roots, layers, vanilla, selected)
        _, current = _read(roots, layers, vanilla, effective)
        if (
            current != fingerprint
            or rules(saved_game, saved_mods)["fingerprint"] != expected
            or _hash(table) != _hash(tokens)
        ):
            raise ValueError(
                "Игровые файлы изменились после проверки. Обновите профиль."
            )
        # An interrupted archive job can leave verified layers behind.
        # Reuse those on retry without overwriting other files.
        final = folder / "profile"
        if final.resolve() != final:
            raise ValueError("Повреждён архив профиля игры")
        if not final.exists():
            profile.rename(final)
        else:
            for path in profile.iterdir():
                target = final / path.name
                if not target.exists():
                    path.rename(target)
                elif target.is_symlink() or _hash(target) != path.name.split(".")[0]:
                    raise ValueError("Повреждён архив профиля игры")
        return {"profileArchives": keys, "profileFingerprint": expected}
