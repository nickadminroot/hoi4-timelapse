"""Loopback-only HTTP interface for the player, import worker and verified saves."""

import gzip
import json
import mimetypes
import re
import sys
import threading
import traceback
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from .camps import camps
from .clashes import clashes
from .core import packed, saved_rules, snapshot
from .details import detail
from .factory_conversions import factory_conversions
from .flags import display_flags
from .front_lines import front_lines
from .front_supply import front_supply
from .industry import frame_damage
from .library import DIST, Library, profile_paths
from .loss_cost import replacement
from .naval_cost import naval_cost
from .postings import DEFAULT_RADIUS
from .rules import rules, workshop

JSON = "application/json; charset=utf-8"
BIN = "application/octet-stream"
DETAILS = {
    "forces",
    "battles",
    "battle",
    "economy",
    "losses",
    "national",
    "inventory",
    "flights",
    "route",
}
CACHE = "private, max-age=31536000, immutable"


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 32
    allow_reuse_address = True

    def __init__(self, port: int, library: Library):
        self.library = library
        self.slots = threading.BoundedSemaphore(4)
        super().__init__(("127.0.0.1", port), Player)
        self.hosts = {
            f"{host}:{self.server_port}" for host in ("127.0.0.1", "localhost")
        }


class Player(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if " 200 " not in (fmt % args):
            super().log_message(fmt, *args)

    def send_data(
        self,
        data,
        mime=JSON,
        *,
        cache="no-store",
        compressed=False,
        status=200,
        filename=None,
    ):
        if compressed and "gzip" not in self.headers.get("Accept-Encoding", ""):
            data = gzip.decompress(data)
            compressed = False
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; "
            "object-src 'none'; base-uri 'none'; form-action 'self'",
        )
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        if filename:
            self.send_header(
                "Content-Disposition", f'attachment; filename="{filename}"'
            )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_json(self, obj, **options):
        raw = packed(obj)
        if len(raw) > 2048 and "gzip" in self.headers.get("Accept-Encoding", ""):
            return self.send_data(
                gzip.compress(raw, compresslevel=2), compressed=True, **options
            )
        self.send_data(raw, **options)

    def reject(self, msg, status=400):
        self.close_connection = True
        self.send_json({"error": msg}, status=status)

    def do_GET(self):
        try:
            self.dispatch()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        except (ValueError, OSError, IndexError, TypeError) as exc:
            self.reject(str(exc))
        except Exception as exc:  # noqa: BLE001 - Keep unexpected errors local to the current request.
            traceback.print_exc(file=sys.stderr)
            self.reject(
                f"Ошибка чтения данных. {exc}", HTTPStatus.INTERNAL_SERVER_ERROR
            )

    do_POST = do_HEAD = do_GET

    def dispatch(self):
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        if host not in self.server.hosts or (origin and origin != "http://" + host):
            return self.reject("Только локальный доступ", 403)
        parsed = urlsplit(self.path)
        path = parsed.path
        library = self.server.library
        if self.command == "POST":
            # A foreign page cannot submit forms, import arbitrary local paths
            # or read campaign data. The API does not grant CORS preflights.
            if (
                not origin
                or self.headers.get_content_type() != "application/json"
                or self.headers.get("X-Replay") != "1"
            ):
                return self.reject("Импорт доступен только из плеера", 403)
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 64 * 1024 or "Transfer-Encoding" in self.headers:
                return self.reject("Проверьте размер запроса", 413)
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                return self.reject("Ожидался профиль партии")
            if path == "/api/workshop":
                game, _ = profile_paths(data)
                return self.send_json(workshop(game))
            if path == "/api/profile":
                with self.server.slots:
                    return self.send_json(rules(*profile_paths(data)))
            if path == "/api/camps":
                with library.reading(str(data.get("id"))) as campaign:
                    if not campaign:
                        return self.reject("Партия не найдена", 404)
                    anchor = str(data.get("anchor", ""))
                    if anchor:
                        with self.server.slots:
                            camps(campaign.database, anchor)
                    library.set_camps(campaign, anchor)
                    return self.send_json({"anchor": anchor})
            if path == "/api/storage":
                with self.server.slots:
                    return self.send_json(library.storage_info(str(data.get("id"))))
            if path in ("/api/archive", "/api/restore", "/api/images"):
                ident = library.manage(path.split("/")[-1], data)
                return self.send_json({"id": ident}, status=202)
            if path == "/api/import":
                return self.send_json({"id": library.start(data)}, status=202)
            return self.reject("Нет такой команды", 404)
        if path == "/api/instance":
            return self.send_json({"app": "hoi4-chronos", "library": str(library.root)})
        if path == "/api/library":
            return self.send_json(library.listing())
        if path.startswith("/api/"):
            parts = path.split("/")[2:]
            with library.reading(parts[0]) as campaign:
                if len(parts) not in (2, 3) or not campaign:
                    return self.reject("Партия не найдена", 404)
                return self.api(
                    campaign, parts, parse_qs(parsed.query, max_num_fields=11)
                )
        if path == "/":
            path = "/index.html"
        if not re.fullmatch(r"/(?:assets/)?[A-Za-z0-9_][A-Za-z0-9_.-]*", path):
            return self.reject("Страница не найдена", 404)
        file = DIST / path[1:]
        if not file.is_file():
            return self.reject(
                "Интерфейс не собран. Запустите pnpm build из каталога web.", 404
            )
        mime = mimetypes.guess_file_type(file)[0] or BIN
        cache = CACHE if path.startswith("/assets/") else "no-cache"
        raw = file.read_bytes()
        compress = file.suffix in {".css", ".js", ".svg"}
        if compress:
            raw = gzip.compress(raw, compresslevel=2)
        self.send_data(raw, mime, cache=cache, compressed=compress)

    def api(self, c, parts, query):
        def param(key, numeric=False):
            if key not in query:
                return None
            val = query[key][0]
            if numeric:
                if not re.fullmatch("[0-9]{1,10}", val):
                    raise ValueError("Неверный номер")
                return int(val)
            return val

        what = parts[1]
        if len(parts) == 2 and what == "labels":
            language = param("lang") or "ru"
            with self.server.slots:
                path = c.labels(language)
            if language != "ru" and not path.name.startswith(f"labels-{language}"):
                # An unavailable original profile may be restored later.
                return self.send_json(
                    dict(json.loads(gzip.decompress(path.read_bytes())), fallback=True)
                )
            return self.send_data(path.read_bytes(), compressed=True, cache="no-cache")
        if len(parts) == 2 and what == "front-lines":
            with c.lines_lock, self.server.slots:
                data = front_lines(c.folder)
            return self.send_data(data, compressed=True, cache=CACHE)
        if len(parts) == 2 and what == "flags":
            with self.server.slots:
                data = display_flags(c.folder, c.item.get("game"))
            return self.send_data(data, compressed=True)
        if len(parts) == 2 and what == "replacement":
            with c.replacement_lock, self.server.slots:
                data = replacement(c.folder, c.database)
            return self.send_data(data, compressed=True, cache=CACHE)
        if len(parts) == 2 and what == "supply":
            with c.supply_lock, self.server.slots:
                data = front_supply(c.folder, c.database)
            return self.send_data(data, compressed=True)
        if len(parts) == 2 and what == "naval":
            with c.naval_lock, self.server.slots:
                if c.naval is None:
                    c.naval = naval_cost(c.folder, c.database)
            return self.send_data(c.naval, compressed=True, cache=CACHE)
        if len(parts) == 2 and what == "camps":
            with self.server.slots:
                anchor = param("anchor")
                if not anchor:
                    from .evolution import bounds
                    from .image_war import choose_anchor

                    with snapshot(c.database) as db:
                        branch = bounds(db, param("frame", True) or c.item["featured"])
                        anchor = choose_anchor(db, c.folder, *branch)
                return self.send_json(camps(c.database, anchor))
        if len(parts) == 2 and what == "factory-conversions":
            with self.server.slots:
                data = factory_conversions(c.database)
            return self.send_json(data, cache=CACHE)
        if len(parts) == 2 and what == "clashes":
            with self.server.slots:
                data = clashes(c.database)
            return self.send_json(data, cache=CACHE)
        if len(parts) == 2 and what in (
            "meta",
            "atlas",
            "raster",
            "rules",
            "series",
        ):
            file = c.folder / f"{what}.gz"
            return self.send_data(
                file.read_bytes(),
                BIN if what == "raster" else JSON,
                compressed=True,
                cache=CACHE,
            )
        if len(parts) != 3 or not re.fullmatch(r"[0-9]{1,10}", parts[2]):
            return self.reject("Проверьте номер кадра", 404)
        frame = int(parts[2])
        if not 1 <= frame <= c.item["count"]:
            return self.reject("Такого кадра нет", 404)
        if what == "evolution":
            from .evolution import bounds, export

            language = param("lang") or "ru"
            mode = param("details")
            if param("chart"):
                mode = "ready"
            if language not in ("ru", "en") or mode not in (None, "ready", "1"):
                raise ValueError("Invalid evolution report options")
            options = {"language": language}
            if param("camps"):
                options["camps"] = param("camps")
            with c.evolution_lock, self.server.slots, snapshot(c.database) as db:
                data = export(
                    db,
                    c.folder,
                    *bounds(db, frame),
                    options,
                    details=True if mode == "1" else mode,
                )
            if tag := param("chart"):
                from .design_chart import chart, countries

                name = countries(c.folder, language).get(tag, tag)
                kind = param("kind")
                svg = chart(
                    json.loads(gzip.decompress(data)),
                    tag,
                    kind,
                    name,
                    language,
                    deployed=param("field") == "1",
                )
                return self.send_data(
                    svg, "image/svg+xml", filename=f"{tag}-{kind}.svg"
                )
            return self.send_data(data, compressed=True)
        if what == "factory-damage":
            with self.server.slots, snapshot(c.database) as db:
                data = frame_damage(db, frame, saved_rules(c.folder))
            return self.send_json(data, cache=CACHE)
        if what == "frame":
            return self.send_data(
                (c.folder / "frames" / f"{frame}.gz").read_bytes(),
                compressed=True,
                cache=CACHE,
            )
        with self.server.slots:
            if what == "save":
                with snapshot(c.database) as db:
                    (day,) = db.execute(
                        "SELECT date FROM frames WHERE frame=?", (frame,)
                    ).fetchone()
                name = "HOI4_" + re.sub("[^0-9-]", "", day[:10]) + f"_{frame:06d}.hoi4"
                return self.send_data(
                    c.saves.read(frame, published=True), BIN, filename=name
                )
            if what == "trade-history" and param("code"):
                from .trade import history

                plan = camps(c.database, param("camps")) if param("camps") else None
                with snapshot(c.database) as db:
                    data = history(db, c.folder, frame, param("code"), plan)
                return self.send_json(data, cache="private, max-age=3600")
            if what in DETAILS:
                radius = param("radius", True)
                district = param("district")
                if district is not None and not re.fullmatch("-?[0-9]{1,10}", district):
                    raise ValueError("Неверный район")
                with snapshot(c.database) as db:
                    data = detail(
                        db,
                        what,
                        frame,
                        code=param("code"),
                        plan=camps(c.database, param("camps"))
                        if param("camps")
                        else None,
                        province=param("province", True),
                        front=param("front", True),
                        kind=param("kind"),
                        start=param("start", True),
                        number=param("number", True),
                        radius_px=(DEFAULT_RADIUS if radius is None else radius)
                        / c.item.get("scale", 7.114),
                        district=int(district) if district is not None else None,
                        zones=c.districts(db) if district is not None else None,
                    )
                return self.send_json(data, cache="private, max-age=3600")
        return self.reject("Нет таких данных", 404)
