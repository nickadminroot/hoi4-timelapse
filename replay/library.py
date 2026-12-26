"""Local library. Every published campaign is immutable, including its map and rules."""

import gzip
import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from parser.refresh_tokens import write_tokens

from . import profiles, storage
from .atlas import build_atlas
from .core import ROOT, packed, snapshot, store
from .flags import display_flags
from .identity import identity
from .localize import (
    COUNTRY_NAMES_VERSION,
    LANGUAGES,
    _countries,
    _Names,
    localize,
    translated_labels,
)
from .loss_cost import replacement
from .postings import districts, pixel_scale
from .rules import rules
from .saves import Saves
from .timeline import build_timeline

PARSER = (
    ROOT / "parser" / "build" / ("hoi4-parse.exe" if os.name == "nt" else "hoi4-parse")
)
DIST = ROOT / "web" / "dist"
DEFAULT = Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local/share")) / "hoi4-replay"


def _folder(value, label, folder=True):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Укажите путь. Поле «{label}»")
    path = Path(value.strip().strip('"')).expanduser().resolve()
    if not path.is_dir() and (folder or not path.is_file()):
        raise ValueError(f"Путь не найден. Поле «{label}» • {path}")
    return path


def profile_paths(params):
    game = _folder(params.get("game"), "Игра")
    mods = params.get("mods", [])
    if not isinstance(mods, list) or len(mods) > 128:
        raise ValueError("Укажите список папок модов в порядке загрузки")
    mods = [_folder(path, "Мод") for path in mods]
    if len({game, *mods}) != 1 + len(mods):
        raise ValueError("В профиле повторяется одна и та же папка")
    if not (game / "map").is_dir() or not (game / "common").is_dir():
        raise ValueError("Выберите корневой каталог игры с папками map и common")
    return game, mods


def _source(params):
    src = _folder(params.get("source"), "Архив", False)
    manifest = None
    if src.is_dir() and (src / "saves.tar.zst").is_file():
        src /= "saves.tar.zst"
    if not src.is_dir() and not src.name.endswith(
        (".tar.zst", ".tar.xz", ".zip", ".hoi4")
    ):
        raise ValueError(
            "Поддерживаются tar.zst, tar.xz, ZIP, .hoi4 и каталоги записей"
        )
    if src.name == "saves.tar.zst" and src.with_name("SHA256SUMS").is_file():
        manifest = src.with_name("SHA256SUMS")
    title = params.get("title", "")
    if not isinstance(title, str):
        raise ValueError("Задайте название текстом")  # noqa: TRY004 - User input, like other import fields.
    name = title.strip()[:96] or (
        src.parent.name if src.name == "saves.tar.zst" else src.name
    )
    land = params.get("land", "both")
    if land not in ("both", "landmass", "continent"):
        raise ValueError("Неизвестное правило привязки")
    return src, manifest, name, land


def ensure_built(web=True, parser=True, force=False):
    inspect = PARSER.with_name("hoi4-inspect" + PARSER.suffix)
    roster = PARSER.with_name("hoi4-roster" + PARSER.suffix)
    if parser and (force or not all(p.exists() for p in (PARSER, inspect, roster))):
        folder = PARSER.parent
        subprocess.run(
            [
                "cmake",
                "-S",
                ROOT / "parser",
                "-B",
                folder,
                "-DCMAKE_BUILD_TYPE=Release",
                "-DHOI4_PYTHON=OFF",
            ],
            check=True,
        )
        subprocess.run(
            [
                "cmake",
                "--build",
                folder,
                "--target",
                "hoi4-parse",
                "hoi4-inspect",
                "hoi4-roster",
                "-j",
                "4",
            ],
            check=True,
        )
    if web and (force or not (DIST / "index.html").is_file()):
        tool = shutil.which("pnpm")
        if not tool:
            raise RuntimeError("Для первой сборки интерфейса нужен pnpm")
        for command in (["install", "--frozen-lockfile"], ["build"]):
            subprocess.run([tool, *command], cwd=ROOT / "web", check=True)


def geometry(params):
    area = params.get("pocketArea", 40000)
    gap = params.get("pocketDistance", 1000)
    if type(area) not in (int, float) or not 0 <= area <= 1e8:
        raise ValueError("Укажите площадь от 0 до 100 000 000 км²")
    if type(gap) not in (int, float) or not 0 <= gap <= 50000:
        raise ValueError("Укажите расстояние от 0 до 50 000 км")
    return {"pocketArea": area, "pocketDistance": gap}


@contextmanager
def _dictionary(game):
    """Extract a temporary table for this installation and its local snapshot."""
    binary = game / "hoi4"
    if not binary.is_file():
        local = ROOT / "parser" / "tokens.tsv"
        if not local.is_file():
            raise ValueError(
                "Для импорта нужен файл hoi4 из установки Linux x86-64 "
                "или локальный parser/tokens.tsv для этой версии игры."
            )
        yield local
        return
    with TemporaryDirectory() as folder:
        table = Path(folder) / "tokens.tsv"
        try:
            write_tokens(binary, table)
        except (OSError, ValueError) as exc:
            raise ValueError(
                f"Не удалось прочитать словарь игры из {binary}. {exc}"
            ) from exc
        yield table


def _parse(
    dest,
    src,
    manifest,
    game,
    mods,
    tokens,
    land,
    report,
    scale,
    pocketArea,
    pocketDistance,
):
    total = 0
    if manifest:
        with open(manifest, "rb") as stream:
            total = sum(1 for line in stream if line.strip())
    cmd = [
        PARSER,
        src,
        "--game",
        game,
        "--output",
        dest,
        "--land",
        land,
        "--km-per-pixel",
        str(scale),
        "--pocket-area",
        str(pocketArea),
        "--pocket-distance",
        str(pocketDistance),
    ]
    if manifest:
        cmd.extend(["--manifest", manifest])
    for mod in mods:
        cmd.extend(["--mod", mod])
    report("Чтение сейвов", 0, total)
    with subprocess.Popen(
        [*cmd, "--tokens", tokens],
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    ) as p:
        message = ""
        for line in p.stderr:
            message = line.strip()[:900]
            match = re.match(r"^(\d+)\s+(\d{4}-\d{2}-\d{2})", line)
            if match:
                report("Чтение сейвов · " + match[2], int(match[1]), total)
        if p.wait():
            raise ValueError(
                f"Не удалось прочитать партию. Проверьте версию игры, моды и архив. {message}"
            )


def record(
    dest, ident, info, source, game, mods, title, land, profile, db=None, featured=0
):
    item = dict(
        id=ident,
        title=title,
        source=str(source),
        game=str(game),
        mods=list(map(str, mods)),
        land=land,
        fingerprint=profile["fingerprint"],
        layers=profile["layers"],
        created=datetime.now(UTC).isoformat(),
        featured=featured or info["count"],
        **info,
    )
    item.setdefault("pocketArea", 40000)
    item.setdefault("pocketDistance", 1000)
    if db:
        item["external_database"] = str(db)
    (dest / "campaign.json").write_bytes(packed(item))
    return item


def _build(dest, ident, params, report, archived=None):
    # Only an existing library entry can supply a pinned profile. Preserve
    # the user's installation paths rather than publishing temporary paths.
    if archived and "profileArchives" in archived.item:
        report("Распаковка профиля игры")
        with TemporaryDirectory(dir=dest) as temp:
            game, mods, tokens = profiles.unpack(
                archived.folder, archived.item, Path(temp)
            )
            return _index(
                dest,
                ident,
                params,
                report,
                game,
                mods,
                tokens,
                pinned=True,
            )
    game, mods = profile_paths(params)
    with _dictionary(game) as tokens:
        return _index(dest, ident, params, report, game, mods, tokens)


def _index(dest, ident, params, report, game, mods, tokens, pinned=False):
    src, manifest, title, land = _source(params)
    report("Чтение профиля игры")
    profile = rules(game, mods)
    expected = params["profileFingerprint"] if pinned else params.get("fingerprint")
    if expected and expected != profile["fingerprint"]:
        raise ValueError("Игровые файлы изменились после проверки. Обновите профиль.")
    if pinned:
        profile["fingerprint"] = params["fingerprint"]
    database = dest / "campaign.sqlite"
    ensure_built(web=False)
    _parse(
        database,
        src,
        manifest,
        game,
        mods,
        tokens,
        land,
        report,
        pixel_scale(profile),
        **geometry(params),
    )
    saves = Saves(src, database, dest)
    with snapshot(database) as db, ThreadPoolExecutor(1) as pool:
        packing = pool.submit(saves.prepare)
        report("Геометрия мира и рельеф")
        pixels = build_atlas(db, game, mods, dest, profile["warnings"])
        report("Города, техника, названия стран")
        from .legacy_overlords import identities

        countries = identities(db, dest, src, tokens, packing)
        labels = localize(db, game, mods, countries=countries)
        store(dest / "labels.gz", labels)
        for language in LANGUAGES.keys() - {"ru"}:
            store(
                dest / f"labels-{language}.gz",
                translated_labels(
                    db, game, mods, language, labels, countries=countries
                ),
            )
        report("Флаги и исторические имена частей")
        catalog = identity(db, game, mods)
        profile["warnings"].extend(catalog.pop("warnings", []))
        store(dest / "flags.gz", catalog)
        display_flags(dest, game)
        report("Сопоставление фронтов")
        info = build_timeline(
            db,
            dest,
            lambda n, total: report("Подготовка карты и графиков", n, total),
            scale=pixel_scale(profile),
            pixels=pixels,
            profile=profile,
            labels=labels,
        )
        report("Проверка индекса сейвов")
        packing.result()
    if pinned:
        game, mods = params["game"], params["mods"]
        info.update(
            profileArchives=params["profileArchives"], profileFingerprint=expected
        )
    else:
        report("Сохранение профиля игры")
        info.update(profiles.capture(dest, game, mods, tokens, profile["fingerprint"]))
    version = profile["layers"][0].get("version")
    if version and version not in info["version"]:
        profile["warnings"].insert(
            0,
            f"Установлена игра {version}. Версия записи отличается • {info['version']}",
        )
    store(dest / "rules.gz", profile)
    report("Расчёт потерь и стоимости снаряжения", 0, info["count"])
    replacement(
        dest,
        database,
        progress=lambda i: report(
            "Расчёт потерь и стоимости снаряжения", i, info["count"]
        ),
    )
    info.update(geometry(params))
    return record(dest, ident, info, src, game, mods, title, land, profile)


def _preserve_profile(campaign, without_profile, report):
    item = campaign.item
    if "profileArchives" in item:
        # Validate even an already saved snapshot before deleting the index.
        report("Проверка сохранённого профиля")
        with TemporaryDirectory(dir=campaign.folder) as tmp:
            game, mods, tokens = profiles.unpack(campaign.folder, item, Path(tmp))
            if (
                not tokens.is_file()
                or rules(game, mods)["fingerprint"] != item["profileFingerprint"]
            ):
                raise ValueError("Повреждён архив профиля игры")
        return {}
    if without_profile:
        # Only for a legacy import whose original installation is unavailable.
        try:
            game, mods = profile_paths(item)
            if rules(game, mods)["fingerprint"] != item["fingerprint"]:
                return None
        except (OSError, ValueError):
            return None
    report("Сохранение профиля игры")
    game, mods = profile_paths(item)
    with _dictionary(game) as tokens:
        return profiles.capture(
            campaign.folder, game, mods, tokens, item["fingerprint"]
        )


class Campaign:
    def __init__(self, folder, item):
        self.folder, self.item = folder, item
        self.database = Path(item.get("external_database", folder / "campaign.sqlite"))
        preference = folder / "camps.json"
        if preference.is_file():
            self.item["camps"] = json.loads(preference.read_text())
        # A stable player/renderer sharing this library still understands
        # camps.json. Keep the experimental mode as a separate preference.
        if (folder / "multiple-camps.json").is_file():
            self.item["camps"] = "multi"
        for name, key in (("camp-colors", "campColors"), ("camp-names", "campNames")):
            path = folder / f"{name}.json"
            if path.is_file():
                self.item[key] = json.loads(path.read_text())
        self.saves = Saves(Path(item["source"]), self.database, folder)
        self.readers = 0
        self.zones = None
        self.lines_lock = threading.Lock()
        self.replacement_lock = threading.Lock()
        self.naval_lock = threading.Lock()
        self.evolution_lock = threading.Lock()
        self.supply_lock = threading.Lock()
        self.naval = None
        self.labels_lock = threading.Lock()

    @contextmanager
    def _label_profile(self, temp):
        if self.item.get("profileArchives"):
            # unpack verifies the original hashes of every layer.
            yield profiles.unpack(self.folder, self.item, temp)
            return
        game, mods = profile_paths(self.item)

        def check():
            if rules(game, mods)["fingerprint"] != self.item.get("fingerprint"):
                raise ValueError("Профиль не совпадает с сохранённой партией")

        check()
        yield game, mods, None
        check()

    def labels(self, language):
        # Keep the import immutable. Equipment history and prices are keyed to
        # the original dictionaries even when a new display cache is available.
        if language not in LANGUAGES:
            language = "ru"

        def path(lang, versioned=False):
            base = "labels" if lang == "ru" else f"labels-{lang}"
            version = f"-v{COUNTRY_NAMES_VERSION}" if versioned else ""
            return self.folder / f"{base}{version}.gz"

        with self.labels_lock:
            if path(language, True).is_file():
                return path(language, True)
            original = path(language) if path(language).is_file() else path("ru")
            try:
                if original == path(language):
                    with gzip.open(original) as stream:
                        if (
                            json.load(stream).get("countryNamesVersion")
                            == COUNTRY_NAMES_VERSION
                        ):
                            return original
                from .legacy_overlords import identities

                with TemporaryDirectory(dir=self.folder) as temp:
                    tmp = Path(temp)
                    with (
                        self._label_profile(tmp) as (game, mods, tokens),
                        snapshot(self.database) as db,
                    ):
                        countries = identities(
                            db,
                            self.folder,
                            Path(self.item["source"]),
                            tokens,
                            game=game,
                        )
                        with gzip.open(path("ru")) as src:
                            russian = json.load(src)
                        if russian.get("countryNamesVersion") != COUNTRY_NAMES_VERSION:
                            russian["countries"] = _countries(
                                db, _Names([game, *mods], "ru"), countries
                            )
                            russian["countryNamesVersion"] = COUNTRY_NAMES_VERSION
                            store(tmp / path("ru", True).name, russian)
                        # Resolve both languages with the same verified snapshot pass.
                        for lang in LANGUAGES.keys() - {"ru"}:
                            if path(lang).is_file():
                                with gzip.open(path(lang)) as src:
                                    labels = json.load(src)
                                labels["countries"] = russian["countries"] | _countries(
                                    db, _Names([game, *mods], lang), countries
                                )
                                labels["countryNamesVersion"] = COUNTRY_NAMES_VERSION
                            elif lang == language:
                                labels = translated_labels(
                                    db, game, mods, lang, russian, countries=countries
                                )
                            else:
                                continue
                            store(tmp / path(lang, True).name, labels)
                    for file in tmp.glob("labels*.gz"):
                        file.replace(self.folder / file.name)
                return path(language, True)
            except (ValueError, OSError, sqlite3.Error) as exc:
                print(f"{original} • {exc}", file=sys.stderr)
                return original

    def districts(self, db):
        if self.zones is None:
            with gzip.open(self.folder / "labels.gz") as stream:
                self.zones = districts(db, json.load(stream))
        return self.zones


class Library:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.lock = threading.Condition()
        self.job = None
        self.items = {}
        for path in self.root.glob("*/campaign.json"):
            try:
                item = json.loads(path.read_bytes())
                if item["id"] == path.parent.name and re.fullmatch(
                    r"[a-z0-9-]+", item["id"]
                ):
                    self.items[item["id"]] = Campaign(path.parent, item)
            except (OSError, ValueError, TypeError, KeyError) as exc:
                print(f"{path} • {exc}", file=sys.stderr)

    def get(self, ident):
        with self.lock:
            return self.items.get(ident)

    @contextmanager
    def reading(self, ident):
        # Let in-flight requests finish before removing any published files.
        with self.lock:
            campaign = self.items.get(ident)
            if campaign:
                if campaign.item.get("archived"):
                    raise ValueError("Сначала восстановите партию из архива")
                if (
                    self.job
                    and self.job["id"] == ident
                    and self.job["status"] == "running"
                    and self.job["action"] != "images"
                ):
                    raise ValueError("Идёт архивация партии")
                campaign.readers += 1
        try:
            yield campaign
        finally:
            if campaign:
                with self.lock:
                    campaign.readers -= 1
                    self.lock.notify_all()

    def storage_info(self, ident):
        with self.reading(ident) as campaign:
            if not campaign:
                raise ValueError("Партия не найдена")
            src, manifest, *_ = _source(campaign.item)
            info = storage.storage_info(campaign, src, manifest)
            if "profileArchives" in campaign.item:
                info["profileBytes"] = sum(
                    p.stat().st_size
                    for p in profiles.paths(campaign.folder, campaign.item)
                )
                info["matches"] = True
                return info
            try:
                profile = rules(*profile_paths(campaign.item))
                info["matches"] = profile["fingerprint"] == campaign.item.get(
                    "fingerprint"
                )
            except (OSError, ValueError):
                info["matches"] = False
            return info

    def set_camps(self, campaign, anchor):
        with self.lock:
            multiple = campaign.folder / "multiple-camps.json"
            path = multiple if anchor == "multi" else campaign.folder / "camps.json"
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(anchor))
            tmp.replace(path)
            if path != multiple:
                multiple.unlink(missing_ok=True)
            campaign.item = dict(campaign.item, camps=anchor)

    def listing(self):
        with self.lock:
            items = sorted(
                (c.item for c in self.items.values()),
                key=lambda x: x["created"],
                reverse=True,
            )
            return {"campaigns": items, "job": self.job}

    def start(self, params, background=True):
        _source(params)
        geometry(params)
        profile_paths(params)
        return self._start("import", secrets.token_hex(8), params, background)

    def manage(self, action, data, background=True):
        if action not in ("archive", "restore", "images"):
            raise ValueError("Нет такой команды")
        return self._start(action, str(data.get("id")), data, background)

    def _start(self, action, ident, params, background):
        with self.lock:
            if self.job and self.job["status"] == "running":
                raise ValueError("Библиотека уже выполняет другую задачу")
            campaign = self.items.get(ident)
            if action == "images":
                if not campaign or campaign.item.get("archived"):
                    raise ValueError("Выберите доступную партию")
                language = params.get("language", "ru")
                if language not in ("ru", "en"):
                    raise ValueError("Неизвестный язык отчёта")
                params = {"title": campaign.item["title"], "language": language}
            elif action != "import":
                if not campaign or bool(campaign.item.get("archived")) != (
                    action == "restore"
                ):
                    raise ValueError("Обновите список партий")
                # The caller chooses a library ID only. Never take paths, game
                # parameters or a replacement recording from the request.
                params = dict(
                    campaign.item,
                    compress=params.get("compress") is True,
                    withoutProfile=params.get("withoutProfile") is True,
                )
                _source(params)
                if not params.get("fingerprint"):
                    raise ValueError("У партии нет сохранённого профиля игры")
            self.job = {
                "id": ident,
                "action": action,
                "stage": "Подготовка отчёта"
                if action == "images"
                else "Открытие архива",
                "status": "running",
                "done": 0,
                "total": 0,
                "started": time.time(),
                "title": params.get("title"),
            }
        if background:
            threading.Thread(
                target=self._run,
                args=(action, ident, params, campaign, False),
                daemon=False,
            ).start()
        else:
            self._run(action, ident, params, campaign, True)
        return ident

    def _run(self, action, ident, params, campaign, verbose):
        def report(stage, done=0, total=0):
            if verbose:
                print(stage, f"{done}/{total or '…'}" if done else "", flush=True)
            with self.lock:
                self.job = dict(self.job, stage=stage, done=done, total=total)

        try:
            if action == "images":
                from . import image_report

                ensure_built(web=False)
                output, count = image_report.export(
                    campaign, params["language"], report
                )
                with self.lock:
                    self.job = dict(
                        self.job,
                        status="done",
                        stage="Готово",
                        done=count,
                        total=count,
                        output=str(output),
                    )
                return
            if action == "archive":
                with self.lock:
                    self.lock.wait_for(lambda: not campaign.readers)
                src, manifest, *_ = _source(params)
                storage.archive(
                    campaign,
                    src,
                    manifest,
                    params["compress"],
                    report,
                    lambda: _preserve_profile(
                        campaign, params["withoutProfile"], report
                    ),
                )
                item = campaign.item
            else:
                with TemporaryDirectory(dir=self.root, prefix=".import-") as temp:
                    dest = Path(temp)
                    item = _build(dest, ident, params, report, campaign)
                    if action == "restore":
                        saves = Saves(item["source"], dest / "campaign.sqlite", dest)
                        if saves.identity() != params["saveDigest"]:
                            raise ValueError(
                                "Оригиналы не совпадают с архивной партией"
                            )
                        # Retain bookmarks and preferences, invalidate HTTP caches.
                        item.update(
                            created=params["created"],
                            featured=params["featured"],
                            revision=secrets.token_hex(8),
                        )
                        storage.restore(campaign, dest, item)
                    else:
                        dest.rename(self.root / ident)
            with self.lock:
                self.items[ident] = Campaign(self.root / ident, item)
                self.job = dict(
                    self.job,
                    status="done",
                    stage="Готово",
                    done=item["count"],
                    total=item["count"],
                )
        except Exception as exc:
            with self.lock:
                self.job = dict(self.job, status="error", stage=str(exc))
            if verbose:
                raise
