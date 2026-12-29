"""The pictures in a Retro's answers: which are still what was added, and the copies a send hands over.

A draft keeps paths, and a path says nothing about what is in the file by the time it is read. So the
name _save_image gives a picture has the hash of what was uploaded in it. The path is in
retro.exact_of, which binds an exact send to the bytes too, and to the item they are on.

seal() copies every picture of a Retro and hashes it in the same read, before the Retro is claimed.
The Butler gets the copies: what happens to the draft's files later changes nothing. One that is off
refuses the whole send, with the drafts as they were. It is never left out in silence, as
butler/retro/submit does with a missing one (this machine's own screens show it is gone).

The copies are in UPLOAD_DIR/<run>, the id of the turn that takes them, where a turn's attachments
are looked for. It starts with the Retro's id, for retro.upload_owner when they went into a running turn.

RETRY of the queued message (retro.resend) copies the copies again, against the hashes the receipt kept
of them, for a turn of its own: the one that was cut has the first folder's id.

A client learns this from `pictures` on the open Retro and on its items (offered): counts and one word
each, no path or hash that isn't in the draft already. A machine without it can't promise any of this.
"""

import hashlib
import os
import re
import shutil
import stat
import uuid

from bridge import config

READY, GONE, CHANGED, UNKNOWN, BIG = "ready", "gone", "changed", "unknown", "big"
_NAME = re.compile(r"\d+-[0-9a-f]{6}-([0-9a-f]{64})\.\w+")
_seen: dict = {}        # (path, device, inode, size, mtime, ctime) -> hash. For showing only: seal() reads


def name(n: int, raw: bytes, ext: str) -> str:
    return f"{n}-{uuid.uuid4().hex[:6]}-{hashlib.sha256(raw).hexdigest()}.{ext}"


def kept(path: str) -> str:
    """The hash of what was uploaded, by the draft picture's name, or ""."""
    m = _NAME.fullmatch(os.path.basename(path))
    return m[1] if m else ""


def _read(butler_id: str, path: str, take, want: str = "") -> str:
    """One picture's state, its bytes given to take(chunk) as they are hashed. `want`: the hash it
    must have, for a copy, whose name doesn't say."""
    from bridge import retro
    folder = os.path.dirname(path)
    if (not (want or os.path.basename(folder).startswith("retro-")) or os.path.realpath(folder) != os.path.join(os.path.realpath(config.UPLOAD_DIR), os.path.basename(folder))
            or retro.upload_owner(os.path.basename(folder)) != butler_id):
        return GONE         # not a draft picture of this Butler's (a carried item keeps its first folder)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except (OSError, ValueError):
        return GONE
    st = os.fstat(fd)
    if not stat.S_ISREG(st.st_mode):
        os.close(fd)        # fdopen refuses a folder and leaves it open
        return GONE
    with os.fdopen(fd, "rb") as f:
        want = want or kept(path)
        if not want:
            return UNKNOWN      # added before 2026-12-27: nothing says what it was
        if st.st_size > config.UPLOAD_MAX_MB * 1024 * 1024:
            return BIG
        key = (path, st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        got = _seen.get(key) if take is None else None
        if got is None:
            h, left = hashlib.sha256(), st.st_size
            while left > 0:
                try:
                    chunk = f.read(min(left, 1 << 20))
                except OSError:
                    return GONE
                if not chunk:
                    break
                h.update(chunk)
                left -= len(chunk)
                if take:
                    take(chunk)         # a full disk is the copy's trouble, not this picture's
            got = h.hexdigest()
            if len(_seen) > 500:
                _seen.clear()
            _seen[key] = got
    return READY if got == want else CHANGED


def states(butler_id: str, it: dict) -> list:
    """A word for each of the item's `images`, in their order."""
    return [_read(butler_id, p, None) if isinstance(p, str) else GONE for p in it["images"]]


def offered(its: list) -> dict:
    """`pictures` of an open Retro, from its items' own: whether a send would take them all."""
    every = [s for i in its for s in i.get("pictures") or []]
    return {"count": len(every), "limit": config.UPLOAD_MAX_COUNT,
            "ready": len(every) <= config.UPLOAD_MAX_COUNT and all(s == READY for s in every)}


class Sealed:
    """The copies of one send. `of`: the drafts' paths they were made from. `files`: [copy, its hash].
    `off`: {item: state} of what couldn't be taken. drop() unless it went."""

    def __init__(self, retro_id: str, its: list):
        self.of = {i["id"]: i["images"] for i in its}
        self.run = retro_id + uuid.uuid4().hex[len(retro_id):]
        self.dir = os.path.join(config.UPLOAD_DIR, self.run)
        self.hold = None        # a held Retro's RETRY (bridge/retro_hold.py)
        self.off, self.items, self.files = {}, {}, []       # items: {item: [the copies' paths]}

    @property
    def paths(self) -> list:
        return [p for ps in self.items.values() for p in ps]

    def drop(self) -> None:
        if self.items:
            shutil.rmtree(self.dir, ignore_errors=True)


def over(its: list) -> bool:
    return sum(len(i["images"]) for i in its) > config.UPLOAD_MAX_COUNT


def seal(butler_id: str, retro_id: str, its: list) -> Sealed:
    """Every picture of every item, answered, set aside or left open, as a submit sends them."""
    out = Sealed(retro_id, its)
    if over(its):
        return out          # refused by its count: nothing to copy
    try:
        for n, i in enumerate(its, 1):
            for k, p in enumerate(i["images"], 1):
                os.makedirs(out.dir, mode=0o700, exist_ok=True)
                to = os.path.join(out.dir, f"item{n}-{k}{os.path.splitext(str(p))[1]}")
                out.items.setdefault(i["id"], []).append(to)
                out.files.append([to, kept(str(p))])
                with open(to, "xb") as f:
                    if (state := _read(butler_id, str(p), f.write)) != READY:
                        out.off[i["id"]] = state
    except BaseException:
        out.drop()
        raise
    return out


def again(butler_id: str, retro_id: str, files: list) -> Sealed:
    """New copies of what a receipt says went: `files`, as Sealed has them."""
    out = Sealed(retro_id, [])
    if not files:
        return out
    try:
        os.makedirs(out.dir, mode=0o700)
        for n, (p, want) in enumerate(files, 1):
            to = os.path.join(out.dir, f"{n}-{os.path.basename(p)}")
            out.items.setdefault("", []).append(to)
            with open(to, "xb") as f:
                if (state := _read(butler_id, p, f.write, want) if want else UNKNOWN) != READY:
                    out.off[p] = state
    except BaseException:
        shutil.rmtree(out.dir, ignore_errors=True)
        raise
    return out
