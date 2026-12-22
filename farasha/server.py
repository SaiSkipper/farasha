"""Serves the app's own files to this computer and opens them in a window.

The server listens on 127.0.0.1 only and sends only files from the web folder.
It answers only to its own address in the Host header, so other web pages cannot
read from it through DNS rebinding. The one thing it takes is the finished picture
from its own page, which goes to the virtual camera on this computer (camera.py)
and nowhere else; it is never stored. It stops when the window is closed.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from . import camera, websocket

WEB = Path(__file__).resolve().parent / "web"
# Always the same port: the browser remembers the camera permission per address.
PORT = 47615
TYPES = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
    ".ico": "image/x-icon", ".tflite": "application/octet-stream", ".binarypb": "application/octet-stream",
    ".data": "application/octet-stream",
}
HELLO = b"farasha"
IDLE_LIMIT = 150.0  # seconds without a sign of life (browsers slow down hidden windows)
START_LIMIT = 120.0  # the first start of a browser can be slow
BYE_GRACE = 7.0  # after a reload, or with a second window open, a ping follows within seconds


class Life:
    """Whether the window is still open."""

    def __init__(self, clock=time.monotonic) -> None:
        self.clock = clock
        self.seen = False
        self.last = clock()
        self.left: float | None = None

    def ping(self) -> None:
        self.seen, self.last, self.left = True, self.clock(), None

    def bye(self) -> None:
        self.left = self.clock()

    def over(self) -> bool:
        now = self.clock()
        if self.left is not None and now - self.left > BYE_GRACE:
            return True
        return now - self.last > (IDLE_LIMIT if self.seen else START_LIMIT)


def own_folder() -> Path:
    """Where the app keeps what belongs to this computer: its window's settings and the user's own sound."""
    return Path(os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_CACHE_HOME") or tempfile.gettempdir()) / "Farasha"


def find_file(path: str, web: Path = WEB) -> Path | None:
    """The file in the web folder that a request path names, or None."""
    name = unquote(urlsplit(path).path).lstrip("/") or "index.html"
    try:
        file = (web / name).resolve()
        inside = file.is_relative_to(web.resolve())
        return file if inside and file.suffix in TYPES and file.is_file() else None
    except (OSError, ValueError):
        return None


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64  # the page asks for many files at once; Windows refuses those that find the queue full
    # On Windows, "reuse" would let a second copy share the port instead of failing.
    allow_reuse_address = os.name != "nt"

    def __init__(self, port: int = PORT) -> None:
        self.life = Life()
        self.camera = camera.Camera()
        super().__init__(("127.0.0.1", port), Handler)

    def handle_error(self, request, client_address) -> None:
        if not isinstance(sys.exc_info()[1], ConnectionError):  # a closed window is not an error
            super().handle_error(request, client_address)

    @property
    def port(self) -> int:
        return self.server_address[1]

    @property
    def names(self) -> tuple[str, str]:
        return f"127.0.0.1:{self.port}", f"localhost:{self.port}"


class Handler(BaseHTTPRequestHandler):
    server: Server
    server_version = "farasha"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 60

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def reply(self, code: int, body: bytes = b"", kind: str = "text/plain") -> None:
        self.send_response(code)
        self.send_header("Content-Type", kind)
        if code != 204:
            self.send_header("Content-Length", str(len(body)))
        if self.close_connection:
            self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except ConnectionError:
                pass  # the window was closed while loading

    def do_GET(self) -> None:  # noqa: N802
        if self.headers.get("Host") not in self.server.names:
            return self.reply(403, b"forbidden")
        if self.path == "/hello":
            return self.reply(200, HELLO)
        if self.path == "/camera":
            state = camera.installed()
            if state == "ready":
                camera.prepare()
            return self.reply(200, json.dumps({"state": state}).encode(), "application/json")
        if self.path == "/pictures":
            # Browsers let any web page open a WebSocket to any address: it has to be this app's page.
            return self.take_pictures() if self.from_own_page() else self.reply(403, b"forbidden")
        if self.path == "/vanish.mp3":  # the user's own sound, if there is one
            try:
                return self.reply(200, (own_folder() / "vanish.mp3").read_bytes(), "audio/mpeg")
            except OSError:
                return self.reply(204)
        file = find_file(self.path)
        if file is None:
            return self.reply(404, b"not found")
        self.reply(200, file.read_bytes(), TYPES[file.suffix])

    do_HEAD = do_GET  # noqa: N815

    def from_own_page(self) -> bool:
        return self.headers.get("Origin") in [f"http://{name}" for name in self.server.names]

    def do_POST(self) -> None:  # noqa: N802
        # Only the app's own page may say that it is open or closing.
        if self.headers.get("Content-Length", "0") != "0":
            self.close_connection = True  # nothing here has a body, so none is read
        if self.headers.get("Host") not in self.server.names or not self.from_own_page():
            return self.reply(403, b"forbidden")
        if self.path == "/ping":
            self.server.life.ping()
        elif self.path == "/bye":
            self.server.life.bye()
        else:
            return self.reply(404, b"not found")
        self.reply(204)

    def take_pictures(self) -> None:
        """Passes the pictures of the app's page on to the virtual camera, until the page stops."""
        if self.headers.get("Upgrade", "").lower() != "websocket":
            return self.reply(400, b"for the app's page only")
        if camera.installed() != "ready":
            return self.reply(404, b"no virtual camera")
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", websocket.accept(self.headers.get("Sec-WebSocket-Key", "")))
        self.end_headers()
        self.close_connection = True
        try:
            for picture in websocket.messages(self.rfile, camera.FRAME):
                try:
                    self.server.camera.show(picture)
                    shown = True
                except camera.Busy:
                    shown = False
                self.wfile.write(websocket.reply(shown))  # the page sends the next one after this
        except (ConnectionError, TimeoutError, ValueError):
            pass
        finally:
            self.server.camera.close()


def running(port: int) -> bool:
    """Whether the program on this port is another copy of this app."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/hello", timeout=2) as r:
            return r.read(20) == HELLO
    except (OSError, urllib.error.URLError, ValueError):
        return False


def find_browser() -> str | None:
    """A Chromium browser, which can open a page as a window of its own."""
    if sys.platform == "win32":
        for base in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
            for name in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
                file = Path(os.environ.get(base) or "?") / name
                if file.is_file():
                    return str(file)
    elif sys.platform == "darwin":
        for name in ("Google Chrome", "Microsoft Edge", "Chromium"):
            file = Path(f"/Applications/{name}.app/Contents/MacOS/{name}")
            if file.is_file():
                return str(file)
    for name in ("msedge", "microsoft-edge", "google-chrome", "chromium", "chromium-browser"):
        if exe := shutil.which(name):
            return exe
    return None


def window_command(browser: str, url: str, profile: Path) -> list[str]:
    return [browser, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1360,860",
            "--no-first-run", "--no-default-browser-check",
            # The window is usually behind the program that shows its picture: it has to keep up there.
            "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
            "--disable-background-timer-throttling",
            "--disable-features=Translate,msEdgeTranslate,CalculateNativeWinOcclusion"]


def open_window(url: str) -> None:
    """A window without a browser's toolbar where possible, else a normal tab."""
    browser = find_browser()
    if not browser:
        webbrowser.open(url)
        return
    profile = own_folder() / "window"
    profile.mkdir(parents=True, exist_ok=True)
    subprocess.Popen(window_command(browser, url, profile), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main(port: int = PORT, window: bool = True) -> int:
    try:
        server = Server(port)
    except OSError:
        if running(port):
            if window:
                open_window(f"http://127.0.0.1:{port}/")
            return 0
        server = Server(0)  # some other program has the port; the camera permission is asked again
    url = f"http://127.0.0.1:{server.port}/"

    def watch() -> None:
        while not server.life.over():
            time.sleep(1)
        server.shutdown()

    if window:
        threading.Thread(target=watch, daemon=True).start()
        open_window(url)
    if sys.stdout:  # None when started without a console
        print(f"Farasha is at {url}" + ("  (stops when its window is closed)" if window else ""), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    server.camera.close()
    server.server_close()
    return 0
