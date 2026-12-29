"""Who filed a Butler's task that goes to another machine, asked about again when it starts.

Such a task starts with this machine's access there, maybe days after it was filed: it waits for a slot, or
for the task before it. Whoever filed it was allowed to then. Until 2026-12-27 nothing kept who that was, so
work a device filed still went out after the device was removed, made a guest or paired again.

  - `butler_tasks.filed` is written with the attempt it is about, when it is filed or tried again, and only
    for a task with `node`. {"node", "from": [who]}: the machine it was filed for, and everyone whose words
    are in it. `who` is {"by": "you"} at this machine (its pages, Telegram), {"by": "agent"} for the Butler's
    own agent, and both with {"dev", "paired", "there"} when a paired device asked or made that Butler: its
    id, when it was paired, and when the other machine was. Paired again is another grant.
  - It is this machine's word, never the caller's: the device comes from the node port (asked_by), not from
    the body, and not from who made the Butler, as the owner's device may file on a Butler made here.
  - A task it doesn't hold for stays queued (held): no slot, nothing lost, and it says so on the board. A
    person who may starts it by cancelling it and running it again, which files it anew under them. It also
    goes once the same pairing is allowed again, but never by pairing again.
  - The Butler's agent is nobody new: a task it tries again keeps everyone in the record, and it may only
    while they all stand (again), also when the last attempt got a chat or ran. A person's retry files it anew.
  - One that can't be read is not an empty one. It holds, no agent's retry replaces it and no device's words
    go in beside it. Only a person's retry does.
  - An empty one is from before this. On a Butler a device made here it holds. On any other Butler it goes
    as it did: only the owner could file there, though one of their devices at admin may have. A device's
    words added to such a task today are kept as that device's, beside {"by": "unknown"}: whoever filed it
    stays unknown and counts as an empty record does, and the new words need the device's say (add_words).

Nothing outside this file reads the column (butler._row drops it), so it is on no board and in no prompt."""

import contextlib
import contextvars
import json
import sys
from contextlib import closing

from bridge import store

UNKNOWN = {"by": "unknown"}     # filed before this was kept
OLD = "it was filed before Mystical kept who files one"
UNREADABLE = "who filed it can't be read"

_asker = contextvars.ContextVar("butler_asker", default=None)


def _pairing(dev: str) -> dict:
    from bridge import node_trust
    return {"dev": dev, "paired": (node_trust.peer(dev) or {}).get("paired")}


@contextlib.contextmanager
def asked_by(via: "str | None"):
    """While this thread does what the paired device `via` asked. Its pairing is read here, before anything
    is checked, so one that ends and begins again meanwhile isn't taken for the one that was checked."""
    was = _asker.set(_pairing(via) if via else None)
    try:
        yield
    finally:
        _asker.reset(was)


def may_tell(who: dict, butler_id: str, child: "str | None") -> bool:
    """Whether the person who asked (source) may still write to this Butler's task, from a paired device: on the
    pairing it asked with, and where the board lets it. Always from this machine."""
    if "dev" not in who:
        return True
    from bridge.dashboard import server
    return (_pairing(who["dev"]) == {"dev": who["dev"], "paired": who.get("paired")}
            and server._via_may_reply(who["dev"], store.get_session(butler_id), child))      # noqa: SLF001


def _maker(butler_id: str) -> str:
    """The device that made this Butler here, or ""."""
    origin = str((store.get_session(butler_id) or {}).get("origin") or "")
    return (origin[len("node:"):] or "?") if origin.startswith("node:") else ""


def source(butler_id: str, agent: bool) -> dict:
    """Who is asking now. Take it before the checks, as asked_by does."""
    if agent:
        dev = _maker(butler_id)
        return {"by": "agent", **(_pairing(dev) if dev else {})}
    return {"by": "you", **(_asker.get() or {})}


def _there(node: str):
    from bridge import node_trust
    return (node_trust.remote(node) or {}).get("paired")


def record(node: "str | None", who: dict) -> "str | None":
    """What to keep with a task for `node`; nothing for one that stays here."""
    return json.dumps({"node": node, "from": [{**who, "there": _there(node)} if who.get("dev") else who]}) if node else None


def _raw(tid: str) -> "str | None":
    with closing(store._connect()) as c:  # noqa: SLF001
        r = c.execute("SELECT filed FROM butler_tasks WHERE id=?", (tid,)).fetchone()
    return r["filed"] if r else None


def _stands(butler_id: str, node: str, who: dict) -> bool:
    """Whether this one may still have this machine start work on `node`: what the filing asked
    (dashboard/server.py _via_may_act, butler._stays_here), of the same pairing."""
    from bridge import node_trust
    dev, agent = who.get("dev"), who.get("by") == "agent"
    if who == UNKNOWN:
        return not _maker(butler_id)
    if who.get("by") not in ("you", "agent"):
        return False
    if agent and _maker(butler_id) != (dev or ""):
        return False
    if not dev:
        return "dev" not in who
    p, r = node_trust.peer(dev), node_trust.remote(node)
    return bool(p and r and who.get("paired") and p.get("paired") == who["paired"] and r.get("paired") == who.get("there")
                and p.get("kind") == "mine" and p.get("network") != "off" and (agent or p.get("level") == "admin"))


def _parse(raw: str) -> dict:
    """A record as record() writes it. ValueError for anything else."""
    d = json.loads(raw)
    if not isinstance(d, dict) or not isinstance(d.get("node"), str) or not isinstance(d.get("from"), list) \
            or not d["from"] or not all(isinstance(who, dict) for who in d["from"]):
        raise ValueError("not a record")
    return d


def look(t: dict) -> "tuple[str | None, str]":
    """(the record as kept, why the task may not start or ""). For a task as read from the table."""
    if not t.get("node"):
        return None, ""
    raw = None
    try:
        raw = _raw(t["id"])
        if raw is None:
            return raw, "" if _stands(t["butler"], t["node"], UNKNOWN) else OLD
        d = _parse(raw)
        if d["node"] != t["node"]:
            return raw, "it was filed for another machine"
        if all(_stands(t["butler"], t["node"], who) for who in d["from"]):
            return raw, ""
        if UNKNOWN in d["from"] and not _stands(t["butler"], t["node"], UNKNOWN):
            return raw, OLD
        return raw, "the device it came from may not start work there now, or was paired again"
    except Exception as e:  # noqa: BLE001 — can't tell: it waits
        print(f"[butler_filing] {t.get('id')}: {e!r}", file=sys.stderr)
        return raw, UNREADABLE


def held(t: dict) -> str:
    """Why this queued task doesn't start by itself, for its board and its Butler, or ""."""
    why = look(t)[1]
    return f"on hold, needs you: {why}. To start it, cancel it and run it again" if why else ""


def again(t: dict, who: dict) -> "tuple[str | None, str]":
    """(what to keep when the Butler's agent, `who`, tries this task again, why it may not or ""). One with no
    record goes on as before there was any: with a chat it may, without one only where it would start anyway."""
    if not t.get("node"):
        return None, ""
    raw, why = look(t)
    if raw is None and t.get("session") and why == OLD:
        return record(t["node"], who), ""
    if why:
        return raw, why
    mine = json.loads(record(t["node"], who))["from"]
    had = [UNKNOWN] if raw is None else _parse(raw)["from"]
    return json.dumps({"node": t["node"], "from": [*had, *(x for x in mine if x not in had)]}), ""


def take(t: dict, raw: "str | None", **kw) -> bool:
    """Out of the queue, if it is still the task that was looked at: same attempt, machine and record."""
    with closing(store._connect()) as c:  # noqa: SLF001
        return c.execute(f"UPDATE butler_tasks SET {', '.join(f'{k}=?' for k in kw)} WHERE id=? AND state='queued' "
                         "AND attempt IS ? AND node IS ? AND filed IS ?",
                         (*kw.values(), t["id"], t["attempt"], t.get("node"), raw)).rowcount == 1


def add_words(t: dict, brief: str, who: dict, now: float) -> str:
    """Words into the brief of a task that hasn't started. A device's: from then on it needs that device's
    say too, also one nothing says who filed. Only into the attempt `t` was read as: one started, cancelled or
    tried again since has another `updated`. Why they weren't taken, the task left as it was, or ""."""
    raw = _raw(t["id"])
    filed = raw
    if not t.get("node"):
        if who["by"] == "you" and not may_tell(who, t["butler"], None):
            return "may not take words from that device now"
    elif who.get("dev"):
        who = {**who, "there": _there(t["node"])}
        if not _stands(t["butler"], t["node"], who):      # its access ended since it asked
            return "may not take words from that device now"
        try:
            d = _parse(raw) if raw is not None else {"node": t["node"], "from": [UNKNOWN]}
        except ValueError:
            return f"takes no words from a device: {UNREADABLE}"
        filed = json.dumps({**d, "from": [*d["from"], *([] if who in d["from"] else [who])]})
    with closing(store._connect()) as c:  # noqa: SLF001
        n = c.execute("UPDATE butler_tasks SET brief=?,filed=?,updated=? WHERE id=? AND state=? AND updated=? AND node IS ? "
                      "AND ifnull(brief,'')=? AND filed IS ?", (brief, filed, now, t["id"], t["state"], t["updated"],
                                                                t.get("node"), t.get("brief") or "", raw)).rowcount
    return "" if n == 1 else "just changed: look at it again"
