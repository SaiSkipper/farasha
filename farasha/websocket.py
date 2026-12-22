"""The receiving half of a WebSocket (RFC 6455): just enough to take pictures of a known size."""

from __future__ import annotations

import base64
import hashlib
from collections.abc import Iterator
from typing import BinaryIO


def accept(key: str) -> str:
    """The answer that shows the browser that it is talking to a WebSocket."""
    return base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()


def unmask(data: bytes, mask: bytes) -> bytes:
    """Browsers scramble what they send with four repeating bytes. One big number is the quick way back."""
    n = len(data)
    key = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(data, "little") ^ int.from_bytes(key, "little")).to_bytes(n, "little")


def messages(stream: BinaryIO, size: int) -> Iterator[bytes]:
    """Every message until the other side closes. ValueError if one is not exactly `size` bytes."""
    parts: list[bytes] = []
    have = 0
    while True:
        head = stream.read(2)
        if len(head) < 2:
            return
        last, kind, length = head[0] & 0x80, head[0] & 0x0F, head[1] & 0x7F
        if not head[1] & 0x80:
            raise ValueError("not from a browser")
        if length > 125:
            length = int.from_bytes(stream.read(2 if length == 126 else 8), "big")
        if have + length > size:
            raise ValueError("too long")
        mask, data = stream.read(4), stream.read(length)
        if len(mask) + len(data) < 4 + length or kind == 8:
            return
        if kind > 8:
            continue  # ping and pong
        parts.append(unmask(data, mask))
        have += length
        if last:
            if have != size:
                raise ValueError("too short")
            yield b"".join(parts)
            parts, have = [], 0


def reply(byte: int) -> bytes:
    """A message of one byte."""
    return bytes((0x82, 1, byte))
