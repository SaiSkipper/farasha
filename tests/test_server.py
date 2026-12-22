"""python -m unittest discover -s tests"""

import http.client
import threading
import unittest
from pathlib import Path

from farasha import server


class Files(unittest.TestCase):
    def test_finds_only_files_of_the_app(self):
        self.assertEqual(server.find_file("/").name, "index.html")
        self.assertEqual(server.find_file("/js/main.js?x=1").name, "main.js")
        for path in ("/../server.py", "/..%2fserver.py", "/js/../../server.py", "/..\\server.py", "/%2e%2e/__init__.py",
                     "//etc/passwd", "/C:/Windows/win.ini", "/js", "/nothing.js", "/a%00.js"):
            self.assertIsNone(server.find_file(path), path)

    def test_every_file_of_the_app_has_a_type(self):
        for file in server.WEB.rglob("*"):
            if file.is_file():
                self.assertIn(file.suffix, server.TYPES, file.name)

    def test_the_page_names_only_files_that_exist(self):
        import re
        html = (server.WEB / "index.html").read_text(encoding="utf-8")
        css = (server.WEB / "style.css").read_text(encoding="utf-8")
        names = re.findall(r'(?:src|href)="([^"#]+)"', html) + re.findall(r"url\(['\"]?([^)'\"]+)", css)
        self.assertGreater(len(names), 4)
        for name in names:
            self.assertTrue((server.WEB / name).is_file(), name)

    def test_nothing_is_loaded_from_the_internet(self):
        for file in [server.WEB / "index.html", server.WEB / "style.css", *(server.WEB / "js").glob("*.js")]:
            text = file.read_text(encoding="utf-8").replace("http://www.w3.org/", "")
            self.assertNotRegex(text, r"https?://", file.name)


class Web(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = server.Server(0)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def ask(self, method, path, **headers):
        c = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=5)
        c.request(method, path, headers={k.replace("_", "-"): v for k, v in headers.items()})
        r = c.getresponse()
        body = r.read()
        c.close()
        return r, body

    def test_serves_the_page_and_the_models(self):
        r, body = self.ask("GET", "/")
        self.assertEqual((r.status, r.headers["Content-Type"]), (200, "text/html; charset=utf-8"))
        self.assertIn(b"js/main.js", body)
        r, _ = self.ask("HEAD", "/vendor/hands/hands_solution_simd_wasm_bin.wasm")
        self.assertEqual((r.status, r.headers["Content-Type"]), (200, "application/wasm"))

    def test_listens_on_this_computer_only(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def test_refuses_other_names_for_this_computer(self):
        self.assertEqual(self.ask("GET", "/", Host="evil.example")[0].status, 403)
        self.assertEqual(self.ask("GET", "/", Host=f"localhost:{self.server.port}")[0].status, 200)

    def test_only_its_own_page_can_close_it(self):
        own = f"http://127.0.0.1:{self.server.port}"
        for origin in ({}, {"Origin": "https://evil.example"}, {"Origin": "null"}):
            self.assertEqual(self.ask("POST", "/bye", **origin)[0].status, 403)
        self.assertIsNone(self.server.life.left)
        self.assertEqual(self.ask("POST", "/bye", Origin=own)[0].status, 204)
        self.assertIsNotNone(self.server.life.left)
        self.assertEqual(self.ask("POST", "/ping", Origin=own)[0].status, 204)
        self.assertIsNone(self.server.life.left)

    def test_a_second_copy_finds_the_first(self):
        self.assertTrue(server.running(self.server.port))
        with self.assertRaises(OSError):
            server.Server(self.server.port)


class Closing(unittest.TestCase):
    def setUp(self):
        self.now = 0.0
        self.life = server.Life(clock=lambda: self.now)

    def after(self, seconds):
        self.now += seconds
        return self.life.over()

    def test_waits_for_a_slow_first_start(self):
        self.assertFalse(self.after(100))
        self.assertTrue(self.after(30))

    def test_stops_soon_after_the_window_closes(self):
        self.life.ping()
        self.life.bye()
        self.assertFalse(self.after(6))
        self.assertTrue(self.after(2))

    def test_closing_one_of_two_windows_does_not_stop_it(self):
        self.life.ping()
        self.life.bye()
        self.now += 3.5  # the other window's next ping
        self.life.ping()
        self.assertFalse(self.after(10))

    def test_a_reload_does_not_stop_it(self):
        self.life.ping()
        self.life.bye()
        self.now += 1
        self.life.ping()
        self.assertFalse(self.after(100))


class Window(unittest.TestCase):
    def test_opens_as_an_app_with_its_own_profile(self):
        cmd = server.window_command("browser", "http://127.0.0.1:1/", Path("p"))
        self.assertIn("--app=http://127.0.0.1:1/", cmd)
        self.assertIn("--user-data-dir=p", cmd)
        # The camera question belongs to the person: never answer it for them.
        self.assertFalse([a for a in cmd if "fake" in a or "media" in a])


if __name__ == "__main__":
    unittest.main()
