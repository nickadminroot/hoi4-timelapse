import argparse
import json
import subprocess
import sys
import threading
import webbrowser
from http.client import HTTPConnection, HTTPException
from pathlib import Path

from .library import DEFAULT, Library, ensure_built
from .server import LocalServer


def running(port, root):
    """Only reuse our own loopback server, and only for the same library."""
    if not port:
        return False
    conn = HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        conn.request("GET", "/api/instance")
        response = conn.getresponse()
        return response.status == 200 and json.loads(response.read(8192)) == {
            "app": "hoi4-chronos",
            "library": str(root.resolve()),
        }
    except (OSError, ValueError, HTTPException):
        return False
    finally:
        conn.close()


def main(open_browser=False):
    cmd = argparse.ArgumentParser(description="Плеер Hearts of Iron IV")
    cmd.add_argument(
        "--library", type=Path, default=DEFAULT, help="Каталог локальной библиотеки"
    )
    cmd.add_argument("--port", type=int, default=8642)
    cmd.add_argument(
        "--open",
        default=open_browser,
        action=argparse.BooleanOptionalAction,
        help="Открыть плеер в браузере. Повторно использует уже запущенный сервер для этой библиотеки",
    )
    cmd.add_argument(
        "--build",
        action="store_true",
        help="Пересобрать интерфейс и парсер перед запуском",
    )
    cmd.add_argument("--source", help="Импортировать новую партию перед запуском")
    cmd.add_argument("--game", help="Папка установленной игры")
    cmd.add_argument(
        "--mod",
        dest="mods",
        default=[],
        action="append",
        help="Каталог мода в порядке загрузки",
    )
    cmd.add_argument(
        "--land", default="both", choices=["both", "landmass", "continent"]
    )
    cmd.add_argument("--pocket-area", dest="pocketArea", type=float, default=40000)
    cmd.add_argument(
        "--pocket-distance", dest="pocketDistance", type=float, default=1000
    )
    cmd.add_argument("--title", default="")
    cmd.add_argument(
        "--import-only", action="store_true", help="Завершить работу после импорта"
    )
    args = cmd.parse_args()
    args.library = args.library.expanduser()
    if not 0 <= args.port <= 65535:
        cmd.error("Порт должен быть от 0 до 65535")
    if args.import_only and not args.source:
        cmd.error("Нужен --source")
    if not args.import_only and running(args.port, args.library):
        if args.source or args.build:
            cmd.error(
                "Плеер уже работает. Импортируйте через библиотеку или остановите сервер перед пересборкой."
            )
        url = f"http://127.0.0.1:{args.port}/"
        print(url, flush=True)
        if args.open:
            webbrowser.open(url)
        return
    lib = Library(args.library)
    ensure_built(
        web=not args.import_only,
        parser=bool(args.build or args.source),
        force=args.build,
    )
    if args.source:
        key = lib.start(vars(args), background=False)
        print("Добавлена партия", key)
    if not args.import_only:
        with LocalServer(args.port, lib) as app:
            url = f"http://127.0.0.1:{app.server_port}/"
            print(url, flush=True)
            if args.open:
                threading.Thread(
                    target=webbrowser.open, args=(url,), daemon=True
                ).start()
            try:
                app.serve_forever()
            except KeyboardInterrupt:
                pass


def run(open_browser=False):
    try:
        main(open_browser)
    except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))


if __name__ == "__main__":
    run()
