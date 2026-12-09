"""Pictures in a chat on another machine, seen here through that machine, not copied.

A chat listed here from a paired node (bridge/node_mirror.py) or one of this machine's chats
whose turns run on a node (bridge/node_run.py) holds what the turn showed as that machine's
paths: a screenshot a tool took, a picture the agent showed you, a file you attached there.
This machine has no such file, so the transcript drew "picture gone".

Each such path is marked with the machine it lives on, `node:<id>:<path there>`, and
GET /local/attachment here fetches a marked one from that machine when the transcript draws
it (that machine's /local/attachment, through the node port, signed and pinned). Nothing is
kept here past a small in-memory cache, so what you see is what the node has now, and a
picture the node has dropped (UPLOAD_KEEP_DAYS) is gone here too, as it is there.

Why marks in the paths rather than a session id on each picture URL: a picture's URL is
built in a dozen places in each client (`api.attachmentUrl(path)`), none of which knows
whose chat it is drawing. A marked path carries that to the one server route.

Why not copy (what node_run did first): a copy is a second truth that goes stale, and the
user asked to see what is on the machine that does the work.

Safety, the same as the copies had:
  * Raster pictures and clips only (`TYPES`): an SVG or HTML from another machine served
    from this origin would run as this dashboard's page. Typed here, by the path's
    extension, never by what the node says; `nosniff` on the answer.
  * One hop: a marked path is refused through the node port (dashboard/server.py), so a
    device can't use this machine to reach the machines it paired with.
  * The node decides what it serves: through its port, /local/attachment hands out only
    uploads of chats that device may read (dashboard/server.py `_via_owns_upload`).

Stdlib only.
"""

from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict
from urllib.parse import quote

from bridge import node_client

MARK = "node:"
TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".bmp": "image/bmp", ".webm": "video/webm", ".mp4": "video/mp4",
}
CACHE_BYTES = 32 * 1024 * 1024
CACHE_S = 300.0
MAX_BYTES = 40 * 1024 * 1024

_lock = threading.Lock()
_cache: "OrderedDict[str, tuple[float, bytes]]" = OrderedDict()
_cached = 0


def mark(node: str, path: str) -> str:
    """`path` on `node`, as a path here. A path marked already, or empty, stays as it is."""
    if not node or not isinstance(path, str) or not path or path.startswith(MARK):
        return path
    return f"{MARK}{node}:{path}"


def unmark(p: str) -> "tuple[str, str] | None":
    """(node, path there) for a marked path, else None."""
    if not isinstance(p, str) or not p.startswith(MARK):
        return None
    node, sep, path = p[len(MARK):].partition(":")
    if not sep or not node or not path.startswith("/"):
        return None
    return node, path


def _here(path: str) -> bool:
    """A file of this machine's (node_run's copies, from before marks)."""
    from bridge import config

    up = os.path.realpath(config.UPLOAD_DIR)
    return os.path.realpath(path).startswith(up + os.sep) and os.path.isfile(path)


def mark_event(ev: dict, node: str) -> dict:
    """`ev` with its pictures' paths marked as `node`'s. A copy; `ev` is left alone."""
    if not node or not isinstance(ev, dict) or not isinstance(ev.get("images"), list):
        return ev
    imgs = [p if not isinstance(p, str) or _here(p) else mark(node, p) for p in ev["images"]]
    return {**ev, "images": imgs}


def mark_turn(turn: dict, node: str) -> dict:
    """A turn's attachments (what you sent with the prompt there), marked."""
    att = turn.get("attachments") if isinstance(turn, dict) else None
    if not node or not isinstance(att, list):
        return turn
    return {**turn, "attachments": [p if not isinstance(p, str) or _here(p) else mark(node, p) for p in att]}


def mark_transcript(data: dict, node: str) -> dict:
    """A transcript page (miniapp.server.transcript_for) with every picture marked."""
    if not node:
        return data
    out = dict(data)
    if isinstance(data.get("events"), list):
        out["events"] = [mark_event(e, node) for e in data["events"]]
    if isinstance(data.get("turns"), list):
        out["turns"] = [mark_turn(t, node) for t in data["turns"]]
    return out


def fetch(node: str, path: str) -> "tuple[bytes, str] | None":
    """The bytes of `path` on `node`, and their type, or None: not a picture or clip
    (by extension), not there, or the node didn't answer."""
    ctype = TYPES.get(os.path.splitext(path)[1].lower())
    if not ctype:
        return None
    key = f"{node}\n{path}"
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            _cache.move_to_end(key)
            return hit[1], ctype
    try:
        status, data, _ = node_client.call(node, "GET", "/node/api/attachment",
                                           query="path=" + quote(path, safe=""), timeout=30)
    except node_client.NodeError:
        return None
    if status != 200 or not data or len(data) > MAX_BYTES:
        return None
    _remember(key, data, now)
    return data, ctype


def _remember(key: str, data: bytes, now: float) -> None:
    global _cached
    with _lock:
        old = _cache.pop(key, None)
        if old:
            _cached -= len(old[1])
        _cache[key] = (now + CACHE_S, data)
        _cached += len(data)
        while _cached > CACHE_BYTES and _cache:
            _, (_, gone) = _cache.popitem(last=False)
            _cached -= len(gone)

