"""Another machine's chats, listed and continued here (mirrors).

Nodes (bridge/node_run.py) keep a chat on the machine it was started on. That
leaves a gap the moment you pair a second laptop: the chats the first machine
already had, and every chat it keeps starting on its own (automations, Rivendell
jobs, `mystical run` from other tools, Telegram), never show on the second one.
This module closes it: for every paired node that gave this machine `admin`, its
chats are copied into this machine's list and opened from here.

How:
  * The list. GET /local/sessions on the node (through node_client, signed and
    pinned), at most every LIST_EVERY seconds, asked for when this machine's own
    list is built. Each chat becomes a row here with the node's session id as its
    own id and origin `mirror:<node>`; its `node` column is node_run's, pointing at
    the node's session ({id, project, remote: {node: same id}}), plus `mirror`
    {node, cursor, linked}. Its project is matched the way the sidebar merges
    projects (web lib/nodes.ts): the GitHub remote, else the same path when neither
    has one, else `@<node>/<path there>`.
  * Pictures. The copied history keeps the node's paths; a read here marks them with
    the node, and the transcript draws them from there (bridge/node_content.py).
  * The history. Opening one (GET /local/sessions/<id> here) first copies what the
    node has past `cursor`: its turns (runtime `node:<node>`, so catch_up never
    re-tells the node its own turns) and their events, each journaled and
    published like a turn's events here, so an open page sees them come in. A turn
    still running there is followed (FOLLOW_EVERY) until it ends.
  * A turn sent from here. The row's `node` already names the node and its session,
    so runner hands it to node_run as for any chat on a node: it runs in the
    node's own session, which the node keeps as its own chat. Its events arrive
    here through RemoteJob; node_run._finish calls link() with the node's turn id
    so the copy skips it. The node side lets a device do that only when it is one
    of the owner's own devices at admin (dashboard/server.py _via_owns).

Not built, on purpose:
  * Two-way edits. Renaming, archiving or deleting a mirror changes this machine's
    copy only; the next list refresh sets the title and archive flag back from
    the node. A deleted one comes back too. shortcut: deleting through to the node
    would be one more forwarded POST, left out until somebody misses it.
  * Search across the whole history of every mirror: only opened ones have events
    here. shortcut: copying every chat's history up front is 896 transcripts on
    the first machine this was built for, on every pairing.
  * Chats the node itself runs for this machine (origin `node:<this machine>`):
    they are this machine's chats already. Nor the node's own mirrors (`mirror:`):
    one hop, as everything else about nodes.
  * Telling the node that a turn came from another device. Its own Telegram (when
    it runs a bot) may ping for it as well as this machine's. shortcut: the node's
    runner keys its quiet on origin `node:`, and this chat's origin is its own.
  * A guest, or a device below admin: GET /local/sessions isn't forwarded to it,
    and the owner's chats hold their whole history. They list nothing.

Everything here is best-effort: a node that doesn't answer leaves the copies as
they were, and nothing raises into a request or a turn.
"""

from __future__ import annotations

import sys
import json
import threading
import time

from bridge import node_client, node_content, node_trust, pubsub, sender, store

LIST_EVERY = 45.0  # seconds between asking a node for its list
SYNC_EVERY = 2.0  # a chat's history is asked for at most this often
FOLLOW_EVERY = 1.5  # while a turn runs there and nobody here runs one
FOLLOW_IDLE = 6 * 3600.0  # stop following a turn that never ends
LINKED_KEEP = 400

_lock = threading.Lock()
_listed: "dict[str, float]" = {}  # node -> when its list was last asked for
_listing: "set[str]" = set()
_synced: "dict[str, float]" = {}  # session -> when its history was last asked for
_sid_locks: "dict[str, threading.Lock]" = {}
_catching: "set[str]" = set()    # chats catch_up is asking about now
_following: "set[str]" = set()
_on_change = []  # callbacks: the dashboard's list cache


def on_change(fn) -> None:
    """Call `fn()` when the copies of a node's list changed (the dashboard drops its
    cached list)."""
    _on_change.append(fn)


def _changed() -> None:
    for fn in list(_on_change):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            print(f"[node_mirror] on_change: {e!r}", file=sys.stderr)


def _meta(session: "dict | None") -> dict:
    from bridge import node_run

    return node_run.meta(session)


def mirror_of(session: "dict | None") -> str:
    """The node a mirrored chat was copied from; "" for any other chat."""
    origin = str((session or {}).get("origin") or "")
    return origin[len("mirror:"):] if origin.startswith("mirror:") else ""


# ── projects ─────────────────────────────────────────────────────────────────


def _local_projects() -> "tuple[set[str], dict[str, str], dict[str, str]]":
    """(this machine's project paths, path -> GitHub slug, slug -> path)."""
    import os

    from bridge import browser, config, github

    paths = set(browser.list_projects())
    slugs: "dict[str, str]" = {}
    for p in paths:
        try:
            s = github.origin_slug(os.path.join(config.BASE_PATH, p.lstrip("/")))
        except Exception:  # noqa: BLE001
            s = None
        if s:
            slugs[p] = s.lower()
    return paths, slugs, {s: p for p, s in slugs.items()}


def map_project(node: str, rel: str, theirs: "dict[str, str]", local) -> str:
    """This machine's key for the node's project `rel`: the project here with the
    same GitHub remote, else the same path when neither has a remote, else the
    node's own key `@<node>/<rel>`. A label that isn't a path there (a session in
    "~", the home folder, outside its projects root) keeps its own form after the
    node: "@<node>/~/x". The lists group those by the node's own key
    (brief `mirror.project`), the way that machine does."""
    paths, slugs, by_slug = local
    if rel.startswith("/"):
        slug = (theirs.get(rel) or "").lower()
        if slug and slug in by_slug:
            return by_slug[slug]
        if not slug and rel in paths and rel not in slugs:
            return rel
    return f"@{node}/{rel.lstrip('/')}"


# ── the list ─────────────────────────────────────────────────────────────────


def _nodes() -> "list[dict]":
    return [r for r in node_trust.remotes() if r.get("id")]


def refresh_lists(chat: int, wait: bool = False) -> None:
    """Ask every paired node for its chats, when its last list is LIST_EVERY old.
    In the background unless `wait`."""
    now = time.time()
    due = []
    with _lock:
        for r in _nodes():
            nid = r["id"]
            if nid in _listing or now - _listed.get(nid, 0) < LIST_EVERY:
                continue
            _listing.add(nid)
            _listed[nid] = now
            due.append(nid)
    for nid in due:
        if wait:
            _list_one(chat, nid)
        else:
            threading.Thread(
                target=_list_one, args=(chat, nid), daemon=True, name="mirror-list"
            ).start()


STATUS_EVERY = 5.0          # a node's running states are asked for at most this often
STATUS_STALE = 30.0         # and dropped once this old (a node gone quiet shows nothing)
_status: "dict[str, tuple[float, dict]]" = {}   # node -> (when, {its session id: state})
_status_asking: "set[str]" = set()


def live_states() -> dict:
    """The running state of every chat listed here from a paired node, as that node's
    /local/running says it ({session id: {state, kind, label}}), for this machine's own
    running answer: without it a chat the node runs on its own (its Butler's tasks, say)
    sat IDLE here while it worked or waited on you (2026-12-14), and a Butler here never
    read as busy. Never waits on a node: answers from the last read, and asks again in
    the background when that is STATUS_EVERY old. Only nodes this machine lists chats from."""
    now = time.time()
    out: dict = {}
    with _lock:
        nodes = list({*_listed, *(r["id"] for r in _nodes())})
        for nid in nodes:
            when, st = _status.get(nid, (0.0, {}))
            if now - when < STATUS_STALE:
                out.update(st)
            if now - when >= STATUS_EVERY and nid not in _status_asking:
                _status_asking.add(nid)
                threading.Thread(target=_ask_status, args=(nid,), daemon=True, name="mirror-status").start()
    return out


def last_state(sid: str, node: str) -> "tuple[dict, float]":
    """What `node` last said of this chat's session there, and how many seconds ago it last
    answered. For a reader that can't wait on it, and must know a machine that went quiet."""
    with _lock:
        when, st = _status.get(node, (0.0, {}))
        return dict(st.get(sid) or {}), time.time() - when


def _ask_status(node: str) -> None:
    try:
        got = node_client.api(node, "GET", "/local/running", timeout=10)
        st = (got or {}).get("status") if isinstance(got, dict) else None
        keep = {}
        for sid, v in (st or {}).items():
            if not isinstance(v, dict):
                continue
            row = store.get_session(sid)
            here = sid if row and mirror_of(row) == node else _ours_there(node, sid)
            if here:
                keep[here] = {k: v.get(k) for k in ("state", "kind", "label", "then", "checks", "since") if v.get(k) is not None}
                keep[here]["source"] = "bridge"   # a bridge holds it: the node's
                if here != sid and v.get("state") == "awaiting":
                    # A turn the node started in a chat of ours (a Butler's follow-up there):
                    # its card isn't drawn here, and a message is how to answer it (node_run._join).
                    keep[here]["label"] = "waiting on you there: send a message to answer"
        with _lock:
            _status[node] = (time.time(), keep)
        _adopt_theirs(node, got, keep)
    except Exception as e:  # noqa: BLE001 — a node that doesn't answer keeps its last read till stale
        print(f"[node_mirror] running of {node[:8]}: {e!r}", file=sys.stderr)
    finally:
        with _lock:
            _status_asking.discard(node)


WATCH_EVERY = 5.0
_watching = False


def watch() -> None:
    """At boot: ask the paired nodes what they run every WATCH_EVERY seconds, so a turn a
    node starts in a chat of ours is followed here (node_run.adopt) with no dashboard open,
    for Telegram too. The dashboard's running poll asks through live_states as well; the
    two share its STATUS_EVERY pace."""
    global _watching
    with _lock:
        if _watching:
            return
        _watching = True

    def loop():
        while True:
            time.sleep(WATCH_EVERY)
            try:
                if _nodes():
                    live_states()
            except Exception as e:  # noqa: BLE001 — never ends the loop
                print(f"[node_mirror] watch: {e!r}", file=sys.stderr)

    threading.Thread(target=loop, daemon=True, name="node-watch").start()


def _adopt_theirs(node: str, got: dict, keep: dict) -> None:
    """Every turn the node runs in a chat listed or kept here that nobody here follows:
    followed from now as a turn of that chat here (node_run.adopt), cards and all."""
    from bridge import node_run
    for j in (got or {}).get("jobs") or []:
        if not isinstance(j, dict) or not j.get("job_id") or not j.get("session_id"):
            continue
        rid = str(j["session_id"])
        row = store.get_session(rid)
        here = rid if row and mirror_of(row) == node else _ours_there(node, rid)
        if here:
            try:
                node_run.adopt(here, node, rid, str(j["job_id"]))
            except Exception as e:  # noqa: BLE001
                print(f"[node_mirror] adopt {rid[:8]}: {e!r}", file=sys.stderr)


def _ours_there(node: str, rid: str) -> "str | None":
    """This machine's chat whose turns run on `node` as session `rid` there (node_run), when
    this machine isn't running a turn in it itself: the node's own turn in it (a Butler's
    follow-up) shows on its row. None otherwise."""
    from bridge import node_run, runner
    for s in store.sessions_with_node_like(rid):
        if mirror_of(s) or node_run.meta(s)["remote"].get(node) != rid or node_run.current(s) != node:
            continue
        return None if runner.live_job(s["id"]) else s["id"]
    return None


def _list_one(chat: int, node: str) -> int:
    try:
        return sync_list(chat, node)
    except node_client.NodeError as e:
        if e.status not in (0, 403):
            print(f"[node_mirror] {node} list: {e}", file=sys.stderr)
        return 0
    except Exception as e:  # noqa: BLE001
        print(f"[node_mirror] {node} list: {e!r}", file=sys.stderr)
        return 0
    finally:
        with _lock:
            _listing.discard(node)


def sync_list(chat: int, node: str, local=None) -> int:
    """Copy `node`'s list of chats here. Returns how many rows changed."""
    from bridge import butler    # lazy: butler reaches the node modules
    me = node_trust.node_id()
    got = node_client.api(node, "GET", "/local/sessions", timeout=15)
    try:
        theirs = dict(
            node_client.api(node, "GET", "/local/projects", timeout=8).get("remotes")
            or {}
        )
    except node_client.NodeError:
        theirs = {}
    local = local or _local_projects()
    n = 0
    # `old_tasks`: its Butlers' task chats past the list's age cutoff (dashboard _sessions_payload).
    # They keep their age here, so this machine's own cutoff holds them out of its lists too.
    for b in [*(got.get("sessions") or []), *(got.get("old_tasks") or [])]:
        sid = str(b.get("id") or "")
        origin = str(b.get("origin") or "")
        if sid and b.get("butler") and origin == f"node:{me}":
            # A Butler of this machine's whose turns run there: written to over there.
            for s in store.sessions_with_node_like(sid):
                if _meta(s)["remote"].get(node) == sid and butler.heard_there(s, node, b.get("butler_said"), me):
                    n += 1
        if not sid or origin.startswith(("node:", "mirror:")) or b.get("parent_session"):
            continue
        rel = str(b.get("project") or "/")
        project = map_project(node, rel, theirs, local)
        have = store.get_session(sid)
        m = _meta(have) if have else {"id": node, "project": {}, "remote": {}}
        if have and mirror_of(have) != node:
            continue  # a chat of this machine's own with that id: never touched
        m["project"][node] = rel  # as that machine has it: node_run sends it back there
        m["remote"][node] = sid
        mi = m.get("mirror") if isinstance(m.get("mirror"), dict) else {}
        m["mirror"] = {"node": node, "cursor": int(mi.get("cursor") or 0),
                       "linked": list(mi.get("linked") or []),
                       "origin": origin or None}
        bo = _butler_of_here(node, b.get("butler_of"))
        if bo:
            m["mirror"]["butler_of"] = bo
        if not have:
            m["id"] = node
        r = store.upsert_mirror(
            chat, sid, project, b.get("title"), float(b.get("updated") or 0),
            float(b.get("created") or b.get("updated") or 0), m,
            archived=bool(b.get("archived")),
        )
        if r in ("new", "changed"):
            n += 1
        if r != "taken" and have and (mi.get("butler_of") or None) != (bo or None):
            store.set_node(sid, m)    # upsert_mirror keeps an old row's meta: this field moves
            n += 1
        if r != "taken":
            # A Butler there (bridge/butler.py) is one here too: its board, asked of that machine.
            want = json.dumps({"since": None, "by": "mirror"}) if b.get("butler") else None
            if bool((have or {}).get("butler")) != bool(want):
                store.set_session_field(sid, "butler", want)
                n += 1
                have = store.get_session(sid)
            if want and butler.heard_there(have, node, b.get("butler_said"), me):
                n += 1
    if n:
        _changed()
    return n


def _butler_of_here(node: str, bo) -> "dict | None":
    """A task chat's `butler_of` from that machine, its Butler's id made this machine's: a
    Butler started here and run there has its own id here (node_run's remote map), one made
    there is listed here under its id there. So the sidebar finds the Butler row to lift
    while its tasks work (web lib/lanes.ts rowView), and the task's link opens it."""
    if not isinstance(bo, dict) or not bo.get("butler"):
        return None
    rid = str(bo["butler"])
    here = rid
    try:
        for s in store.sessions_with_node_like(rid):
            if s.get("butler") and _meta(s)["remote"].get(node) == rid:
                here = s["id"]
                break
    except Exception as e:  # noqa: BLE001 — best-effort, as everything here
        print(f"[node_mirror] butler of: {e!r}", file=sys.stderr)
    return {**{k: bo.get(k) for k in ("title", "task", "seq")}, "butler": here}


# ── a chat's history ─────────────────────────────────────────────────────────


def _sid_lock(sid: str) -> threading.Lock:
    with _lock:
        return _sid_locks.setdefault(sid, threading.Lock())


def _busy_here(sid: str) -> bool:
    """A turn sent from here is running: RemoteJob brings its events."""
    from bridge import state

    try:
        return bool(state.is_running(sid))
    except Exception:  # noqa: BLE001
        return False


def sync(session: dict, force: bool = False) -> int:
    """Copy what the node added to this chat since the last look. Returns how many
    events came in. Never raises."""
    node = mirror_of(session)
    if not node:
        return 0
    sid = session["id"]
    now = time.time()
    if not force and now - _synced.get(sid, 0) < SYNC_EVERY:
        return 0
    lock = _sid_lock(sid)
    if not lock.acquire(timeout=0.1):
        return 0
    try:
        _synced[sid] = now
        if _busy_here(sid):
            return 0
        return _sync(store.get_session(sid) or session, node)
    except node_client.NodeError as e:
        if e.status not in (0, 403):
            print(f"[node_mirror] {sid} history: {e}", file=sys.stderr)
        return 0
    except Exception as e:  # noqa: BLE001
        print(f"[node_mirror] {sid} history: {e!r}", file=sys.stderr)
        return 0
    finally:
        lock.release()


def catch_up(session: dict, wait: float = 5) -> None:
    """sync() for a page that shows the chat: it waits this long for what the node added, and
    no longer. A slow line's answer takes most of that; a node that took the connection and says
    nothing would take 15 s and more. One at a time per chat: a page that reads again meanwhile
    doesn't wait. What comes too late is there on the page's next read."""
    sid, node = session["id"], mirror_of(session)
    with _lock:
        if not node or sid in _catching:
            return
        _catching.add(sid)

    def run():
        try:
            if node_client.online(node):
                sync(session)
        finally:
            with _lock:
                _catching.discard(sid)

    t = threading.Thread(target=run, daemon=True, name="mirror-catch-up")
    t.start()
    t.join(wait)


def _sync(session: dict, node: str) -> int:
    sid = session["id"]
    m = _meta(session)
    mi = m.get("mirror") if isinstance(m.get("mirror"), dict) else {}
    cursor = int(mi.get("cursor") or 0)
    linked = set(mi.get("linked") or [])
    rsid = m["remote"].get(node) or sid
    d = node_client.api(node, "GET", f"/local/sessions/{rsid}", timeout=15,
                        query=f"cursor={cursor}")
    # shortcut: the node's event numbering is taken to only grow. It does for a
    # journaled chat; a chat the node had only as Claude's own file numbers its
    # events the same way when a turn there adopts it (store.import_transcript).
    nxt = int(d.get("next_cursor") or 0)
    turns = [t for t in d.get("turns") or [] if t.get("id") and t["id"] not in linked]
    store.mirror_turns(sid, f"node:{node}", turns, d.get("now"))
    n = 0
    for ev in d.get("events") or []:
        tid = ev.get("turn_id")
        if tid in linked and ev.get("type") == "butler_activity":
            # That turn's events came with the turn itself, but a card can join it after it
            # ended (bridge/butler_activity.py): only those still go in, under their own turn here.
            tid = store.place_activity(sid, ev)
        elif tid in linked:
            continue
        if not tid:
            continue
        clean = {k: v for k, v in ev.items() if k not in ("seq", "turn_id", "at")}
        # Your steer or answer keeps the time it was said: stamped with the copy's, an old one
        # would outrank a later correction (butler_memory). Never later than now.
        said = ev.get("at") if ev.get("type") in ("steer", "question_answered") else None
        if ev.get("type") == "steer":
            clean["said_at"] = sender.here(clean.pop("said_at", None), d.get("now"))
        said = min(said, time.time()) if isinstance(said, (int, float)) and said > 0 else None
        seq = store.append_event(sid, tid, clean, ts=said)
        # Kept as the node's paths (a read marks them: node_content); an open page
        # gets them marked, to draw them from there.
        pubsub.publish(f"session:{sid}", {**node_content.mark_event(clean, node), "seq": seq})
        n += 1
    if nxt != cursor:
        _save_cursor(sid, node, nxt)
    if any(t.get("status") == "running" for t in turns):
        _follow(sid)
    return n


def _save_cursor(sid: str, node: str, cursor: int) -> None:
    s = store.get_session(sid)
    if not s:
        return
    m = _meta(s)
    mi = m.get("mirror") if isinstance(m.get("mirror"), dict) else {"node": node}
    m["mirror"] = {**mi, "cursor": cursor}
    store.set_node(sid, m)


def link(session_id: str, remote_turn: "str | None") -> None:
    """A turn sent from here ran on the node as `remote_turn`: its events are here
    already (RemoteJob), so the copy skips it."""
    if not remote_turn:
        return
    s = store.get_session(session_id)
    if not mirror_of(s):
        return
    m = _meta(s)
    mi = dict(m.get("mirror") or {})
    linked = [x for x in (mi.get("linked") or []) if x != remote_turn] + [remote_turn]
    mi["linked"] = linked[-LINKED_KEEP:]
    m["mirror"] = mi
    store.set_node(session_id, m)


def _follow(sid: str) -> None:
    """Keep copying a chat while a turn the node started runs there."""
    with _lock:
        if sid in _following:
            return
        _following.add(sid)

    def loop():
        start = time.time()
        try:
            while time.time() - start < FOLLOW_IDLE:
                time.sleep(FOLLOW_EVERY)
                s = store.get_session(sid)
                if not s or _busy_here(sid):
                    return
                sync(s, force=True)
                if not store.running_turn_id(sid):
                    return
        finally:
            with _lock:
                _following.discard(sid)

    threading.Thread(target=loop, daemon=True, name="mirror-follow").start()
