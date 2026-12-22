"""python -m unittest discover -s tests"""

import http.client
import json
import mmap
import os
import struct
import sys
import threading
import unittest
from pathlib import Path
from unittest import mock

from farasha import camera, server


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

    def test_several_questions_on_one_connection(self):
        c = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=5)
        own = {"Origin": f"http://127.0.0.1:{self.server.port}"}
        asked = [("GET", "/hello", 200), ("POST", "/ping", 204), ("GET", "/camera", 200), ("GET", "/no", 404)]
        for method, path, status in asked:
            c.request(method, path, headers=own)
            r = c.getresponse()
            body = r.read()
            self.assertEqual(r.status, status, path)
            if path == "/camera":
                self.assertIn(json.loads(body)["state"], ("ready", "missing", "unsupported"))
        c.close()

    def post(self, path, body, origin=None):
        c = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=5)
        try:
            c.request("POST", path, body, {"Origin": origin or f"http://127.0.0.1:{self.server.port}"})
            r = c.getresponse()
            r.read()
            return r
        except ConnectionError:  # refused before all of it was sent
            return None
        finally:
            c.close()

    def test_takes_pictures_only_from_its_own_page_and_only_whole_ones(self):
        shown = []

        def show(read_into):
            place = bytearray(camera.FRAME)
            read_into(memoryview(place))
            shown.append(bytes(place))

        picture = os.urandom(camera.FRAME)
        ready = mock.patch.object(camera, "installed", lambda: "ready")
        with ready, mock.patch.object(self.server.camera, "show", show):
            for body, origin in ((picture, "https://evil.example"), (b"small", None), (picture + b"x", None)):
                r = self.post("/frame", body, origin)
                self.assertTrue(r is None or (r.status in (400, 403) and r.headers["Connection"] == "close"))
            self.assertEqual(shown, [])
            self.assertEqual(self.post("/frame", picture).status, 204)
            self.assertEqual(shown, [picture])
        with mock.patch.object(camera, "installed", lambda: "missing"):
            r = self.post("/frame", picture)
            self.assertTrue(r is None or r.status == 404)

    def test_a_second_copy_finds_the_first(self):
        self.assertTrue(server.running(self.server.port))
        with self.assertRaises(OSError):
            server.Server(self.server.port)


class VirtualCamera(unittest.TestCase):
    """The layout is the one in OBS's shared-memory-queue.c."""

    def test_layout(self):
        self.assertEqual(camera.HEADER.size, 80)
        self.assertEqual(camera.OFFSETS, [96, 96 + 1382432, 96 + 2 * 1382432])
        self.assertEqual(camera.SIZE, 96 + 3 * 1382432)

    @unittest.skipUnless(sys.platform == "win32", "named shared memory is a Windows thing")
    def test_another_program_sees_the_pictures(self):
        name = f"FarashaTest{os.getpid()}"
        cam = camera.Camera(name)

        def picture(value):
            def read_into(place):
                place[:] = bytes([value]) * camera.FRAME
            return read_into

        def broken(place):
            place[:10] = b"\xff" * 10
            raise ConnectionError

        cam.show(picture(1))
        reader = mmap.mmap(-1, camera.SIZE, tagname=name, access=mmap.ACCESS_READ)
        try:
            for value in range(2, 9):
                cam.show(picture(value))
                with self.assertRaises(ConnectionError):
                    cam.show(broken)  # half a picture is never the one that is read
                write, read, state, *offsets, kind, width, height, interval = struct.unpack_from("<9I4xQ", reader)
                self.assertEqual((write, read, state, kind), (value, value, 2, 0))
                self.assertEqual((width, height, interval), (1280, 720, 333333))
                at = offsets[read % 3] + 32
                self.assertEqual(set(reader[at:at + camera.FRAME]), {value})
            with self.assertRaises(camera.Busy):
                camera.Camera(name).show(picture(0))
            cam.close()
            self.assertEqual(struct.unpack_from("<I", reader, 8)[0], 3)
        finally:
            reader.close()
        cam.show(picture(1))  # and it can start again
        cam.close()
        cam.close()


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
        # A browser listens to the last of several lists only.
        self.assertEqual(len([a for a in cmd if a.startswith("--disable-features")]), 1)
        # The camera question belongs to the person: never answer it for them.
        self.assertFalse([a for a in cmd if "fake" in a or "media" in a])


if __name__ == "__main__":
    unittest.main()
