"""Put the app in the Windows Start Menu: python -m farasha --install-shortcut"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ICON = Path(__file__).resolve().parent / "web" / "icon.ico"

# Values travel as environment variables, not inside the script.
SCRIPT = (
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:FARASHA_LINK);"
    "$s.TargetPath = $env:FARASHA_TARGET;"
    "$s.Arguments = '-m farasha';"
    "$s.WorkingDirectory = $env:USERPROFILE;"
    "$s.IconLocation = $env:FARASHA_ICON;"
    "$s.Description = 'Vanish into butterflies in front of the camera';"
    "$s.Save()"
)


def install() -> int:
    if sys.platform != "win32":
        print("farasha: the shortcut is for Windows; elsewhere run: python -m farasha", file=sys.stderr)
        return 2
    python = Path(sys.executable).with_name("pythonw.exe")
    if not python.exists():
        python = Path(sys.executable)
    link = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Farasha.lnk"
    env = {**os.environ, "FARASHA_LINK": str(link), "FARASHA_TARGET": str(python), "FARASHA_ICON": str(ICON)}
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", SCRIPT],
                       env=env, capture_output=True, text=True)
    if r.returncode != 0:
        print(f"farasha: could not create the shortcut:\n{r.stderr}", file=sys.stderr)
        return 1
    print(f"farasha: added to the Start Menu ({link})")
    return 0
