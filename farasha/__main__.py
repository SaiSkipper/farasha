"""Command line: python -m farasha [--no-window] [--port N] | --install-shortcut"""

from __future__ import annotations

import argparse
import sys

from . import __version__, server, shortcut


def main() -> int:
    ap = argparse.ArgumentParser(prog="farasha", description="Vanish into butterflies in front of the camera.")
    ap.add_argument("--port", type=int, default=server.PORT, help="port on this computer (default: %(default)s)")
    ap.add_argument("--no-window", action="store_true", help="only serve; open the address in a browser yourself")
    ap.add_argument("--install-shortcut", action="store_true", help="add the app to the Windows Start Menu")
    ap.add_argument("--version", action="version", version=f"farasha {__version__}")
    args = ap.parse_args()
    if args.install_shortcut:
        return shortcut.install()
    return server.main(port=args.port, window=not args.no_window)


if __name__ == "__main__":
    sys.exit(main())
