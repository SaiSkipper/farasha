"""What Farasha.exe runs: the app, or, with --check FOLDER, a quick try-out of the packed program.

The release workflow runs the check before it publishes, because a packed program can miss a file
that is there when the same code runs from its folder.
"""

import sys
import traceback
from pathlib import Path


def check(folder: Path) -> None:
    import threading
    import urllib.request

    from farasha import camera, server

    camera.installed()
    site = server.Server(0)
    threading.Thread(target=site.serve_forever, daemon=True).start()
    for file in server.WEB.rglob("*"):
        if file.is_file() and file.suffix in server.TYPES:
            address = f"http://127.0.0.1:{site.port}/{file.relative_to(server.WEB).as_posix()}"
            with urllib.request.urlopen(address) as answer:
                if answer.read() != file.read_bytes():
                    raise RuntimeError(f"{file.name} is not served as it is")
    for name in ("/", "/vendor/hands/hands.js"):
        if server.find_file(name) is None:
            raise RuntimeError(f"{name} is not packed")
    site.shutdown()


def show(error: Exception) -> None:
    """Say why the app could not start: it has no console to print to, and its window is a web page."""
    if sys.stderr:
        traceback.print_exception(error)
    if sys.platform == "win32":
        import ctypes

        text = f"Farasha could not start because of an unexpected error:\n\n{type(error).__name__}: {error}"
        ctypes.windll.user32.MessageBoxW(None, text, "Farasha", 0x10)  # 0x10: the error picture


def main() -> int:
    if sys.argv[1:2] != ["--check"]:
        try:
            from farasha import server

            return server.main()
        except Exception as error:
            show(error)
            return 1
    folder = Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    try:
        check(folder)
    except BaseException:  # a packed window has no console, so the reason goes to a file
        (folder / "error.txt").write_text(traceback.format_exc(), encoding="utf-8")
        return 1
    (folder / "ok.txt").write_text("ok", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
