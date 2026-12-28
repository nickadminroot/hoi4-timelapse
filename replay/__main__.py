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
    cmd = argparse.ArgumentParser(
        description="Chronos replay viewer for Hearts of Iron IV"
    )
    cmd.add_argument(
        "--library", type=Path, default=DEFAULT, help="Local replay library directory"
    )
    cmd.add_argument(
        "--port",
        type=int,
        default=8642,
        help="Local server port (default %(default)s). Use 0 for an available port",
    )
    cmd.add_argument(
        "--open",
        default=open_browser,
        action=argparse.BooleanOptionalAction,
        help="Open the player in a browser, reusing a running server for the same library",
    )
    cmd.add_argument(
        "--build",
        action="store_true",
        help="Rebuild the interface and parser before starting",
    )
    cmd.add_argument("--source", help="Import a campaign before starting")
    cmd.add_argument("--game", help="HOI4 installation directory")
    cmd.add_argument(
        "--mod",
        dest="mods",
        default=[],
        action="append",
        help="Mod directory. Repeat in load order",
    )
    cmd.add_argument(
        "--land",
        default="both",
        choices=["both", "landmass", "continent"],
        help="What a division and its front must share (default %(default)s)",
    )
    cmd.add_argument(
        "--pocket-area",
        dest="pocketArea",
        type=float,
        default=40000,
        metavar="KM2",
        help="Maximum pocket area, in-game km² (default %(default)s)",
    )
    cmd.add_argument(
        "--pocket-distance",
        dest="pocketDistance",
        type=float,
        default=1000,
        metavar="KM",
        help="Maximum distance to the main front, in-game km (default %(default)s)",
    )
    cmd.add_argument("--title", default="", help="Campaign name in the library")
    cmd.add_argument(
        "--import-only", action="store_true", help="Exit after importing the campaign"
    )
    args = cmd.parse_args()
    args.library = args.library.expanduser()
    if not 0 <= args.port <= 65535:
        cmd.error("Port must be between 0 and 65535")
    if args.import_only and not args.source:
        cmd.error("--import-only requires --source")
    if not args.import_only and running(args.port, args.library):
        if args.source or args.build:
            cmd.error(
                "The player is running. Import via the library or stop the server before rebuilding."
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
        print("Imported campaign", key)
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
