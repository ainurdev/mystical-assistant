"""A picture's (width, height) read off its file header, stdlib only.

Two readers need it. verify_mcp tells the agent how big a shot it attached is, and
store.append_event writes each image's size onto the event (`sizes`), so the dashboard
holds a picture's box before the bytes arrive. Without that a picture was 0px tall
until it decoded, then hundreds: scrolling up a long chat, each one shoved the page by
its own height (tools/wheel-probe.mjs measured it).

Why the header and not PIL: no third-party packages on the backend, and the first few
hundred bytes are all it takes. PNG, JPEG, GIF and WebP; anything else is None, and a
None only means the page falls back to learning the size when the picture loads."""

import struct

_SOF = (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF)


def image_size(path: str) -> "tuple[int, int] | None":
    """(w, h) of a PNG, JPEG, GIF or WebP. None for any other format or a file that
    doesn't parse."""
    try:
        with open(path, "rb") as f:
            head = f.read(30)
            if head[:8] == b"\x89PNG\r\n\x1a\n" and head[12:16] == b"IHDR":
                w, h = struct.unpack(">II", head[16:24])
                return w, h
            if head[:6] in (b"GIF87a", b"GIF89a"):
                return struct.unpack("<HH", head[6:10])
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                return _webp(head)
            if head[:2] != b"\xff\xd8":
                return None
            f.seek(2)
            while True:                       # walk the segments to the first SOF
                marker = f.read(2)
                if len(marker) < 2 or marker[0] != 0xFF:
                    return None
                if marker[1] == 0xFF or marker[1] in (0x01, 0xD8) or 0xD0 <= marker[1] <= 0xD7:
                    f.seek(-1 if marker[1] == 0xFF else 0, 1)
                    continue                  # standalone markers carry no length
                (ln,) = struct.unpack(">H", f.read(2))
                if marker[1] in _SOF:
                    f.read(1)                 # sample precision
                    h, w = struct.unpack(">HH", f.read(4))
                    return w, h
                f.seek(ln - 2, 1)
    except (OSError, struct.error):
        return None


def _webp(head: bytes) -> "tuple[int, int] | None":
    kind = head[12:16]
    if kind == b"VP8X":                       # extended: 24-bit sizes, minus one
        w = int.from_bytes(head[24:27], "little") + 1
        h = int.from_bytes(head[27:30], "little") + 1
        return w, h
    if kind == b"VP8L" and head[20:21] == b"\x2f":   # lossless: 14-bit sizes, minus one
        bits = int.from_bytes(head[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if kind == b"VP8 " and head[23:26] == b"\x9d\x01\x2a":   # lossy: after the start code
        w, h = struct.unpack("<HH", head[26:30])
        return w & 0x3FFF, h & 0x3FFF
    return None


def sizes_of(paths: list) -> "list[list[int] | None] | None":
    """Each path's [w, h] (None where unreadable), or None when none could be read —
    so an event whose pictures are all elsewhere (a URL, a pruned upload) stays as it was."""
    out = []
    for p in paths:
        s = image_size(p) if isinstance(p, str) and p.startswith("/") else None
        out.append(list(s) if s and s[0] > 0 and s[1] > 0 else None)
    return out if any(out) else None
