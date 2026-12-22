import json
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from replay.__main__ import main, running
from replay.core import store
from replay.library import Campaign, Library
from replay.server import LocalServer


class LocalApp(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.server = LocalServer(0, Library(self.root))
        self.port = self.server.server_port
        self.url = f"http://127.0.0.1:{self.port}"
        thread = threading.Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, path, headers, method="GET"):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request(method, path, b"{}" if method == "POST" else None, headers)
            res = conn.getresponse()
            return res.status, json.loads(res.read())
        finally:
            conn.close()

    def test_language_is_scoped_to_each_request(self):
        saved = {"countries": {"AAA": "Север"}}
        store(self.root / "labels.gz", saved)
        self.server.library.items["sample"] = Campaign(
            self.root, {"source": str(self.root)}
        )
        path = "/api/sample/labels"
        self.assertEqual(
            self.request(path + "?lang=en", {}), (200, dict(saved, fallback=True))
        )
        english = {"countries": {"AAA": "North"}}
        store(self.root / "labels-en.gz", english)
        self.assertEqual(self.request(path + "?lang=en", {}), (200, english))
        self.assertEqual(self.request(path, {}), (200, saved))
        self.assertEqual(self.request(path + "?lang=ru", {}), (200, saved))

    def test_repeat_launch_reuses_the_correct_library(self):
        self.assertFalse(running(self.port, self.root / "other"))
        self.assertTrue(running(self.port, self.root))
        cmd = ["chronos", "--library", str(self.root), "--port", str(self.port)]
        with (
            patch("sys.argv", cmd),
            patch("webbrowser.open") as browser,
            patch("replay.__main__.ensure_built") as build,
        ):
            main(open_browser=True)
            browser.assert_called_once_with(self.url + "/")
            build.assert_not_called()

    def test_http_access_is_local_and_import_requires_same_origin(self):
        self.assertEqual(
            self.request("/api/library", {}), (200, {"campaigns": [], "job": None})
        )
        for headers in ({"Host": "example.org"}, {"Origin": "https://example.org"}):
            self.assertEqual(self.request("/api/library", headers)[0], 403)
        expected = {
            "Origin": self.url,
            "Content-Type": "application/json",
            "X-Replay": "1",
        }
        for name in expected:
            headers = expected.copy()
            del headers[name]
            self.assertEqual(self.request("/api/import", headers, "POST")[0], 403)
        self.assertEqual(self.request("/api/import", expected, "POST")[0], 400)
        self.assertEqual(self.request("/api/no-campaign/save/1", {})[0], 404)
        self.assertEqual(self.request("/../README.md", {})[0], 404)
