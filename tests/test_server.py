"""python -m unittest discover -s tests"""

import base64
import hashlib
import http.client
import json
import mmap
import os
import socket
import struct
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from farasha import camera, server


def masked(data, kind=2, last=True):
    """A WebSocket frame as a browser sends it."""
    mask, n = b"\x11\x22\xf3\x04", len(data)
    if n < 126:
        length = bytes([128 | n])
    else:
        length = b"\xfe" + n.to_bytes(2, "big") if n < 65536 else b"\xff" + n.to_bytes(8, "big")
    return bytes([128 * last | kind]) + length + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data))


class Launcher(unittest.TestCase):
    def test_an_error_at_the_start_is_shown(self):
        import runpy

        launcher = runpy.run_path(str(Path(__file__).parents[1] / "scripts" / "launcher.py"))
        start = launcher["main"]
        shown = []
        with (mock.patch.object(sys, "argv", ["Farasha.exe"]), mock.patch.dict(start.__globals__, show=shown.append),
              mock.patch.object(server, "main", side_effect=OSError("no port"))):
            self.assertEqual(start(), 1)
        self.assertEqual(str(shown[0]), "no port")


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

    def test_the_page_may_run_its_own_first_lines(self):
        import re
        html = (server.WEB / "index.html").read_text(encoding="utf-8")
        code = re.search(r"<script>(.*?)</script>", html, re.S)[1]
        self.assertIn("'sha256-" + base64.b64encode(hashlib.sha256(code.encode()).digest()).decode() + "'", html)

    def test_nothing_is_loaded_from_the_internet(self):
        for file in [server.WEB / "index.html", server.WEB / "style.css", *(server.WEB / "js").glob("*.js")]:
            text = file.read_text(encoding="utf-8").replace("http://www.w3.org/", "")
            self.assertNotRegex(text, r"https?://", file.name)


class OwnSound(unittest.TestCase):
    def test_sends_the_users_sound_or_nothing(self):
        srv = server.Server(0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(server, "own_folder", lambda: Path(folder)):
            for code, body in ((204, b""), (200, b"sound")):
                c = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=5)
                c.request("GET", "/vanish.mp3")
                r = c.getresponse()
                self.assertEqual((r.status, r.read()), (code, body))
                c.close()
                (Path(folder) / "vanish.mp3").write_bytes(b"sound")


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
        prepare = mock.patch.object(camera, "prepare")  # leave this computer's settings alone
        prepare.start()
        self.addCleanup(prepare.stop)
        asked = [("GET", "/hello", 200), ("POST", "/ping", 204), ("GET", "/camera", 200), ("GET", "/no", 404)]
        for method, path, status in asked:
            c.request(method, path, headers=own)
            r = c.getresponse()
            body = r.read()
            self.assertEqual(r.status, status, path)
            if path == "/camera":
                self.assertIn(json.loads(body)["state"], ("ready", "missing", "unsupported"))
        c.close()

    def connect(self, origin=None):
        """Opens /pictures like a browser does; returns the status and the connection."""
        s = socket.create_connection(("127.0.0.1", self.server.port), timeout=5)
        self.addCleanup(s.close)
        own = f"127.0.0.1:{self.server.port}"
        s.sendall(f"GET /pictures HTTP/1.1\r\nHost: {own}\r\nOrigin: {origin or 'http://' + own}\r\n"
                  "Upgrade: websocket\r\n"
                  "Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
                  "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n".encode())
        stream = s.makefile("rb")
        self.addCleanup(stream.close)
        status, headers = int(stream.readline().split()[1]), http.client.parse_headers(stream)
        if status == 101:
            self.assertEqual(headers["Sec-WebSocket-Accept"], "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")  # from the RFC
        return status, s, stream

    def test_takes_pictures_only_from_its_own_page(self):
        with mock.patch.object(camera, "installed", lambda: "ready"):
            self.assertEqual(self.connect("https://evil.example")[0], 403)
            self.assertEqual(self.connect("null")[0], 403)
            own = f"http://127.0.0.1:{self.server.port}"
            self.assertEqual(self.ask("GET", "/pictures", Origin=own)[0].status, 400)
        with mock.patch.object(camera, "installed", lambda: "missing"):
            self.assertEqual(self.connect()[0], 404)

    def test_passes_the_pictures_on(self):
        shown, ended = [], threading.Event()
        picture, busy = os.urandom(camera.FRAME), False

        def show(data):
            if busy:
                raise camera.Busy
            shown.append(data)

        with (mock.patch.object(camera, "installed", lambda: "ready"),
              mock.patch.object(self.server.camera, "show", show),
              mock.patch.object(self.server.camera, "close", ended.set)):
            status, s, stream = self.connect()
            self.assertEqual(status, 101)
            s.sendall(masked(picture))
            self.assertEqual(stream.read(3), b"\x82\x01\x01")
            s.sendall(masked(picture[:70000], 2, last=False) + masked(b"", 10) + masked(picture[70000:], 0))
            self.assertEqual(stream.read(3), b"\x82\x01\x01")
            busy = True
            s.sendall(masked(picture))
            self.assertEqual(stream.read(3), b"\x82\x01\x00")
            self.assertEqual(shown, [picture, picture])
            self.assertFalse(ended.is_set())
            s.sendall(masked(b"\x03\xe8", 8))
            self.assertTrue(ended.wait(5))  # the window went away: so does the picture
            busy = False
            for wrong in (masked(picture + b"x"), masked(picture[:-1]), b"\x82\x05hello"):
                ended.clear()
                _, s, stream = self.connect()
                try:
                    s.sendall(wrong)
                    self.assertEqual(stream.read(3), b"")
                except ConnectionError:
                    pass  # hung up before all of it was sent
                self.assertTrue(ended.wait(5))
            self.assertEqual(len(shown), 2)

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

    def test_leaves_the_size_for_when_nobody_is_sending(self):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "obs-virtualcam.txt"
            camera.prepare(folder)
            self.assertEqual(file.read_text(), "1280x720x333333")
            file.write_text("1920x1080x166666")  # what OBS chose is not touched
            camera.prepare(folder)
            self.assertEqual(file.read_text(), "1920x1080x166666")
            camera.prepare(str(Path(folder) / "missing"))

    @unittest.skipUnless(sys.platform == "win32", "named shared memory is a Windows thing")
    def test_another_program_sees_the_pictures(self):
        name = f"FarashaTest{os.getpid()}"
        cam = camera.Camera(name)

        def picture(value):
            return bytes([value]) * camera.FRAME

        cam.show(picture(1))
        reader = mmap.mmap(-1, camera.SIZE, tagname=name, access=mmap.ACCESS_READ)
        try:
            for value in range(2, 9):
                cam.show(picture(value))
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
