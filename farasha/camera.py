"""Shows the picture as a camera that other programs can choose.

Windows only accepts a camera from a signed driver, so this uses the one that OBS Studio installs,
"OBS Virtual Camera". OBS itself does not have to run: its camera reads pictures from a piece of
shared memory with a fixed name and layout (shared-memory-queue.c in the OBS source), and this
module writes them there. Nothing leaves the computer.
"""

from __future__ import annotations

import mmap
import os
import struct
import sys
import threading
import time
from pathlib import Path

NAME = "OBSVirtualCamVideo"
WIDTH, HEIGHT, FPS = 1280, 720, 30
INTERVAL = 10_000_000 // FPS  # in units of 100 nanoseconds
FRAME = WIDTH * HEIGHT * 3 // 2  # NV12: brightness for every pixel, then colour for every 2x2 block

HEADER = struct.Struct("<9I4xQ8I")  # write, read, state, 3 offsets, type, width, height, interval, reserved
SLOT_HEADER = 32  # each picture starts with its time
STARTING, READY, STOPPING = 1, 2, 3


def _round_up(n: int) -> int:
    return (n + 31) & ~31


OFFSETS = [_round_up(HEADER.size)]
for _ in range(2):
    OFFSETS.append(_round_up(OFFSETS[-1] + SLOT_HEADER + FRAME))
SIZE = _round_up(OFFSETS[-1] + SLOT_HEADER + FRAME)


def installed() -> str:
    """ "ready", "missing" (OBS has not been installed) or "unsupported" (not Windows)."""
    if sys.platform != "win32":
        return "unsupported"
    import winreg

    # Where Windows lists the cameras that are programs.
    cameras = r"CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance"
    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, cameras) as key:
            for i in range(winreg.QueryInfoKey(key)[0]):
                with winreg.OpenKey(key, winreg.EnumKey(key, i)) as camera:
                    if winreg.QueryValueEx(camera, "FriendlyName")[0] == "OBS Virtual Camera":
                        return "ready"
    except OSError:
        pass
    return "missing"


def prepare(folder: str | None = None) -> None:
    """Tells the virtual camera its picture size for the times when nobody is sending.

    OBS leaves this file behind the first time its camera is started. Without it, and without a
    picture, the camera offers no sizes at all, and a program that opens it then gets an error.
    """
    folder = folder or os.environ.get("APPDATA")
    if not folder:
        return
    try:
        with open(Path(folder) / "obs-virtualcam.txt", "x", encoding="ascii") as file:
            file.write(f"{WIDTH}x{HEIGHT}x{INTERVAL}")
    except OSError:
        pass  # it is there already: OBS's own choice stays


def _taken(name: str) -> bool:
    """Whether another program (OBS, or a second copy of this app) is sending pictures already."""
    import ctypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenFileMappingW.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel.OpenFileMappingW(4, False, name)
    if handle:
        kernel.CloseHandle(handle)
    return bool(handle)


class Busy(Exception):
    """Another program is using the virtual camera."""


class Camera:
    def __init__(self, name: str = NAME) -> None:
        self.name = name
        self.lock = threading.Lock()
        self.memory: mmap.mmap | None = None
        self.count = 0

    def _open(self) -> mmap.mmap:
        if _taken(self.name):
            raise Busy
        memory = mmap.mmap(-1, SIZE, tagname=self.name)
        HEADER.pack_into(memory, 0, 0, 0, STARTING, *OFFSETS, 0, WIDTH, HEIGHT, INTERVAL, *[0] * 8)
        self.count = 0
        return memory

    def show(self, picture: bytes) -> None:
        """Shows one picture of FRAME bytes."""
        with self.lock:
            if self.memory is None:
                self.memory = self._open()
            # Three places take turns: readers look at the last finished one while the next is filled.
            number = (self.count + 1) & 0xFFFFFFFF
            at = OFFSETS[number % 3]
            self.memory[at + SLOT_HEADER:at + SLOT_HEADER + FRAME] = picture
            struct.pack_into("<Q", self.memory, at, time.monotonic_ns())
            struct.pack_into("<III", self.memory, 0, number, number, READY)
            self.count = number

    def close(self) -> None:
        """Tells the programs that are watching that the picture has ended."""
        with self.lock:
            if self.memory is not None:
                struct.pack_into("<I", self.memory, 8, STOPPING)
                self.memory.close()
                self.memory = None
