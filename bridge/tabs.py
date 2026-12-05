"""Tabs: the Main area's Tab strip, one for the whole Install (ADR 0008).

The dashboard's Main area opens every session you look at as a Tab. Which tabs
are open, in what order and which are pinned is kept here, in tabs.json beside
the DB, and not in each browser: a reload, ⟳ go-live, a bridge restart, a
crash or quitting the app must never cost you your working set, and every
window (the installed app, a browser on either address) shows the same strip.
Which tab a window *shows* is that window's own (its address, #/s/<id>), so
two windows can sit on two tabs of one strip.

The stored shape is `{version, tabs: [{session, pinned}]}`: `tabs` in strip
order, pinned tabs first. The dashboard sends the whole strip with the version
it was based on (`save(base, tabs)`); a stale base is refused with the current
strip (Stale), and the window applies its change again to that and saves
again, so two windows changing the strip at once both keep their change.
Whole-strip writes rather than one route per operation: the rules (where a new
tab goes, which tab comes forward, what a bulk close skips) live in one pure
dashboard module (lib/maintabs.ts) that `npm run check` runs, and the bridge
only guards the shape. It never reorders what it is given: a refusal means
that module has a bug, and a silent fix here would hide it.

Pruning: a tab whose session is missing, another chat's, a Helper (its chat
opens in the parent's tab), or hidden (archived; done, abandoned and backlog
all set the flag) drops out on every read and every save. One rule here covers
every way a session can leave (the dashboard, Telegram, an agent, the week-old
device-run cleanup) without each of them knowing tabs exist. The shortened list
is written back at once, so un-archiving a session doesn't bring its tab back,
and the version isn't raised for it: a prune changes nothing a window's base
could disagree about, since the same prune runs on what the window sends.

Files, documents, commits, design boards, saved views and pictures open as
tabs too (the dashboard's lib/itemtabs): a tab whose `session` starts with one
of ITEM_PREFIXES is an item, not a session, and
is never pruned as a missing one: it stays until you close it. Its id is the
dashboard's to read; here it is only a string, capped like any.

Not carried by MOVE (bridge/move.py `_STATE_FILES`): the strip names sessions
in this bridge's DB, and a move doesn't bring those sessions with it.

Only the dashboard reads this; Telegram and the Mini App never do.
"""

import json
import os
import threading

from bridge import config, store

_lock = threading.RLock()
_PATH = os.path.join(os.path.dirname(config.BRIDGE_DB), "tabs.json")

MAX_TABS = 1000
MAX_ID = 4096
ITEM_PREFIXES = ("file:", "doc:", "commit:", "design:", "view:", "image:")


class Stale(Exception):
    """A save based on a version that isn't the stored one. Carries the
    current strip, which the 409 answers with."""

    def __init__(self, current: dict):
        super().__init__("the strip changed since this window read it")
        self.current = current


def _load() -> dict:
    try:
        with open(_PATH, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(d: dict) -> None:
    os.makedirs(os.path.dirname(_PATH), exist_ok=True)
    tmp = _PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(tmp, _PATH)


def _version(d: dict) -> int:
    v = d.get("version")
    return v if isinstance(v, int) and not isinstance(v, bool) and v >= 0 else 0


def _check(tabs) -> list:
    """The strip as given, or ValueError naming what's wrong with it."""
    if not isinstance(tabs, list):
        raise ValueError("tabs must be a list")
    if len(tabs) > MAX_TABS:
        raise ValueError(f"at most {MAX_TABS} tabs")
    out, seen, unpinned = [], set(), False
    for t in tabs:
        if not (
            isinstance(t, dict)
            and isinstance(t.get("session"), str)
            and t["session"]
            and len(t["session"]) <= MAX_ID
            and isinstance(t.get("pinned"), bool)
        ):
            raise ValueError("a tab is {session: string, pinned: boolean}")
        if t["session"] in seen:
            raise ValueError(f"session {t['session']} has two tabs")
        if t["pinned"] and unpinned:
            raise ValueError("pinned tabs lead the strip")
        unpinned = unpinned or not t["pinned"]
        seen.add(t["session"])
        out.append({"session": t["session"], "pinned": t["pinned"]})
    return out


def _pruned(tabs: list, chat_id: int) -> list:
    live = store.tab_sessions(chat_id, [t["session"] for t in tabs if not t["session"].startswith(ITEM_PREFIXES)])
    return [t for t in tabs if t["session"] in live or t["session"].startswith(ITEM_PREFIXES)]


def _stored(chat_id: int) -> dict:
    """The stored strip, pruned; the shortened list goes back to the file."""
    d = _load()
    try:
        tabs = _check(d.get("tabs") or [])
    except ValueError:
        tabs = []  # a hand-edited file that's wrong reads as empty
    kept = _pruned(tabs, chat_id)
    out = {"version": _version(d), "tabs": kept}
    if kept != d.get("tabs") and (kept or d.get("tabs")):
        _save(out)
    return out


def listing(chat_id: int) -> dict:
    """{version, tabs: [{session, pinned}]} in strip order, pruned."""
    with _lock:
        return _stored(chat_id)


def save(base, tabs, chat_id: int) -> dict:
    """Replace the whole strip when `base` is the stored version, and raise it.
    ValueError for a malformed strip (the 400), Stale for a stale base (the
    409). Answers {ok, version, tabs}, pruned."""
    given = _check(tabs)
    if not isinstance(base, int) or isinstance(base, bool):
        raise ValueError("base must be the version the strip was read at")
    with _lock:
        cur = _stored(chat_id)
        if base != cur["version"]:
            raise Stale(cur)
        out = {"version": cur["version"] + 1, "tabs": _pruned(given, chat_id)}
        _save(out)
        return {"ok": True, **out}
