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

Files, Git inspections, documents, commits, design boards, saved views, pictures, terminals,
sub-agents' runs, a chat's full review report and an automation's editor open as tabs too (the dashboard's lib/itemtabs): a tab whose `session` starts
with one of ITEM_PREFIXES is an item, not a session, and is never pruned as a
missing one: it stays until you close it. A terminal's tab is the one the
dashboard closes by itself, when the shell in it ends. Its id is the
dashboard's to read; here it is only a string, capped like any.

A tab can hold several panes side by side (splits, the dashboard's lib/splits):
its optional `split` is the layout, a small tree whose leaves name sessions,
helpers (only in their own session's tab) and items. It is checked for shape
and size here. Pruning reaches into it: a pane whose session has gone is taken
out and its space given to its neighbours (lib/splits `remove`, mirrored in
_cut), so a split outlives the session it was named for. The name passes to
the first pane left that can hold a tab (not a helper); with none, the tab
goes. The dashboard's lib/maintabs prune does the same to a strip it hasn't
heard back on yet.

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
ITEM_PREFIXES = ("file:", "inspect:", "doc:", "commit:", "design:", "view:", "image:", "term:", "agent:", "council:", "auto:")
MAX_SPLIT = 64 * 1024  # a split tree's JSON, bytes
MAX_PANE_TABS = 64     # tabs in one pane of a split
MAX_DEPTH = 12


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


def _tree_ok(n, depth: int = 0) -> bool:
    """A tab's split (the dashboard's lib/splits): a leaf {t: "leaf", id, folded?,
    tabs?: [ids, id among them], dock?: "files" | "terminals"} or a split {t: "split", dir: row|col,
    kids: [2+ nodes], sizes: [a number each]}. A leaf's `tabs` is what that pane holds
    (an editor group), `id` the one it shows."""
    if not isinstance(n, dict) or depth > MAX_DEPTH:
        return False
    if n.get("t") == "leaf":
        i, tabs = n.get("id"), n.get("tabs")
        return (isinstance(i, str) and 0 < len(i) <= MAX_ID and isinstance(n.get("folded", False), bool)
                and n.get("dock") in (None, "files", "terminals")
                and (tabs is None or (isinstance(tabs, list) and 0 < len(tabs) <= MAX_PANE_TABS and i in tabs
                                      and all(isinstance(x, str) and 0 < len(x) <= MAX_ID for x in tabs))))
    kids, sizes = n.get("kids"), n.get("sizes")
    return (
        n.get("t") == "split"
        and n.get("dir") in ("row", "col")
        and isinstance(kids, list)
        and isinstance(sizes, list)
        and len(kids) >= 2
        and len(sizes) == len(kids)
        and all(isinstance(s, (int, float)) and not isinstance(s, bool) and s >= 0 for s in sizes)
        and all(_tree_ok(k, depth + 1) for k in kids)
    )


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
        tab = {"session": t["session"], "pinned": t["pinned"]}
        split = t.get("split")
        if split is not None:
            if not _tree_ok(split) or len(json.dumps(split)) > MAX_SPLIT:
                raise ValueError("a tab's split is a tree of {t: leaf|split}")
            tab["split"] = split
        out.append(tab)
    return out


def _leaves(n: dict) -> list:
    """Everything a tree holds: every pane's tabs, the ones behind included."""
    return (n.get("tabs") or [n["id"]]) if n["t"] == "leaf" else [i for k in n["kids"] for i in _leaves(k)]


def _cut(n: dict, gone: set):
    """The tree without the `gone` leaves (lib/splits remove): their share goes to
    their neighbours, a split left with one child is that child, a child split the
    same way as its parent joins it. None when nothing is left."""
    if n["t"] == "leaf":
        tabs = n.get("tabs") or [n["id"]]
        keep = [i for i in tabs if i not in gone]
        if not keep:
            return None
        if keep == tabs:
            return n
        at = tabs.index(n["id"])
        # The tab it showed gone: the next one still there, else the nearest before it (lib/splits remove).
        after = [i for i in tabs[at + 1:] if i in keep]
        shown = n["id"] if n["id"] in keep else (after[0] if after else keep[-1])
        out = {k: v for k, v in n.items() if k != "tabs"}
        out["id"] = shown
        if len(keep) > 1 or n.get("dock"):
            out["tabs"] = keep
        return out
    kids, sizes = [], []
    for k, size in zip(n["kids"], n["sizes"]):
        c = _cut(k, gone)
        if c is None:
            continue
        if c["t"] == "split" and c["dir"] == n["dir"]:
            sub = sum(c["sizes"]) or 1
            kids += c["kids"]
            sizes += [s / sub * size for s in c["sizes"]]
        else:
            kids.append(c)
            sizes.append(size)
    if not kids:
        return None
    if len(kids) == 1:
        return kids[0]
    total = sum(sizes) or 1
    return {**n, "kids": kids, "sizes": [s / total for s in sizes]}


def _pruned(tabs: list, chat_id: int) -> list:
    ids = {i for t in tabs for i in (_leaves(t["split"]) if t.get("split") else [t["session"]])}
    live = store.pane_sessions(chat_id, [i for i in ids if not i.startswith(ITEM_PREFIXES)])

    def ok(i):
        return i.startswith(ITEM_PREFIXES) or i in live

    def names(i):   # may name a tab: an item or a session, never a helper
        return i.startswith(ITEM_PREFIXES) or live.get(i) is False

    out = []
    for t in tabs:
        if not t.get("split"):
            if names(t["session"]):
                out.append(t)
            continue
        gone = {i for i in _leaves(t["split"]) if not ok(i)}
        tree = _cut(t["split"], gone) if gone else t["split"]
        if tree is None:
            continue
        left = _leaves(tree)
        name = t["session"] if t["session"] in left and names(t["session"]) else next(filter(names, left), None)
        if name is None:
            continue
        tab = {k: v for k, v in t.items() if k != "split"}
        tab["session"] = name
        if tree["t"] == "split" or len(tree.get("tabs") or []) > 1:
            tab["split"] = tree
        out.append(tab)
    return out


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
