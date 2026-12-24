"""A Butler's named locks (bridge/butler_locks.py) for its tasks on a paired machine.

The rows live with the Butler, on the hub. A task on a node runs there, with the node's own gateway, and
a node can't call its hub: pairing gives the hub a way in, not the node a way back. So the node keeps
each lock call in an outbox and the hub, which follows the turn anyway, long-polls for them over the same
signed, pinned port (run level):
  GET  /local/locks/calls?boot=&after=&v=&wait=   what this hub's sessions here ask (held open until there
                                                  is something), and the checks here that still run
  POST /local/locks/answer {boot, answers: [{n, result}]}
A node hands calls out only for sessions that very hub made there, and a hub answers only for a session
of its own that it maps to that node, so a node can take and give back slots for the tasks it runs and
nothing else: it can't set a limit or name another holder.

A manual slot belongs to the turn, which the hub follows, so it goes back as any turn's does. A check
outlives its turn: the node keeps a row for it from before it asks until its process ends, and sends the
list of them with each poll. A check that isn't on the list any more has freed its slot, so a lost
message, a restart on either side or a cancel all come out right, with no release call to lose.

Whose task a session here is, and whether that Butler limits `tests` (`capped`), is kept in butler_lock_hubs:
after a restart here its checks must not run as if nobody limited them.

When it can't be enforced, it says so and nothing runs on a guess:
  - the hub doesn't answer: the agent is told to not run it, a check waits UNREACHABLE_S, then Unreachable.
    Unless the hub last said its Butler limits no tests: then a check runs, as it does everywhere without a
    limit. If one was set meanwhile, the hub counts that check as soon as it hears of it (_adopt), over the
    limit if need be. The same for one it had given up as lost.
  - the node runs a Mystical from before this: its agents have no use_lock, and the Butler's list, its
    limit's answer and the task's chat say it is not enforced there.
  - the node goes silent: its checks keep their slots for LOST_S, then the hub frees them and records
    `lost`. Until it's back nobody knows if they ran on, so the limit may be passed. The same for a manual
    slot when the hub gives up on the turn (node_run.NODE_GRACE).
A helper that a task on a node starts there has no use_lock: the task takes the slot for it.
Stdlib only.
"""

import sys
import threading
import time
import uuid
from contextlib import closing
from urllib.parse import urlencode

from bridge import butler_locks as locks
from bridge import store

POLL_WAIT_S = 20
FETCH_S = 12               # a hub that follows a turn here fetches a call at once: longer, and it isn't there
SLACK_S = 15               # past a call's own wait, for its answer to arrive
UNREACHABLE_S = 120
HEARD_S = 60
LOST_S = 3600
_cond = locks._cond        # noqa: SLF001 — one lock for both: a check's row and its call change together
_boot = uuid.uuid4().hex

# ------- on the node: the outbox ------------------------------------------------------------

_hubs: "dict[str, str]" = {}      # session here -> the device whose Butler's task it is, as of its last turn
_capped: "dict[str, bool]" = {}   # session here -> does that Butler limit `tests`, as its machine last said
_loaded = False
_calls: "dict[str, dict]" = {}    # device -> {n: {n, session, op, args, fetched, answer}}
_n = 0
_v = 0                            # moves when a check here starts or ends


def _load() -> None:
    global _loaded
    with _cond:
        if _loaded:
            return
        with closing(store._connect()) as c:  # noqa: SLF001
            for r in c.execute("SELECT session, hub, capped FROM butler_lock_hubs").fetchall():
                _hubs.setdefault(r["session"], r["hub"])
                _capped.setdefault(r["session"], bool(r["capped"]))
        _loaded = True


def mark(sid: str, hub: "str | None", on: bool, capped: bool = True) -> None:
    """A turn from a paired device (POST /local/run): whether its session there is a Butler's task, and whether
    that Butler limits `tests`."""
    _load()
    with _cond:
        if on and hub:
            if (_hubs.get(sid), _capped.get(sid)) == (hub, capped):
                return
            _hubs[sid], _capped[sid] = hub, capped
        elif _hubs.pop(sid, None) is None:
            return
        else:
            _capped.pop(sid, None)
        with closing(store._connect()) as c:  # noqa: SLF001
            if on and hub:
                c.execute("INSERT OR REPLACE INTO butler_lock_hubs(session,hub,capped) VALUES(?,?,?)", (sid, hub, int(capped)))
            else:
                c.execute("DELETE FROM butler_lock_hubs WHERE session=?", (sid,))
            c.commit()


def _hear(hub: str, capped: list, free: list) -> None:
    """With each poll: which of its sessions here have a `tests` limit now, and which have none."""
    for sids, on in ((capped, True), (free, False)):
        for sid in sids:
            if _hubs.get(sid) == hub:
                mark(sid, hub, True, on)


def capped(sid: str) -> bool:
    return _capped.get(sid) is not False


def hub_of(sid: "str | None") -> "str | None":
    _load()
    return _hubs.get(sid or "")


def relayed(s: "dict | None") -> "str | None":
    """The session here that a hub knows, for this one or the chat it helps."""
    for _ in range(4):
        if not s:
            return None
        if hub_of(s["id"]):
            return s["id"]
        s = store.get_session(s["parent_session"]) if s.get("parent_session") else None
    return None


def changed() -> None:
    global _v
    with _cond:
        _v += 1
        _cond.notify_all()


def _ask(sid: str, op: str, args: dict, wait: float, wanted=lambda: True) -> "dict | None":
    """One call to the hub, and its answer. None once `wanted` says nobody needs it. Raises Unreachable."""
    global _n
    hub = hub_of(sid)
    if not hub:
        raise locks.Unreachable("No Butler's machine is known for this chat.")
    t0 = time.monotonic()
    with _cond:
        _n += 1
        e = {"n": _n, "session": sid, "op": op, "args": args, "fetched": False, "answer": None}
        _calls.setdefault(hub, {})[_n] = e
        _cond.notify_all()
        try:
            while e["answer"] is None:
                if not wanted():
                    return None
                left = t0 + (wait + SLACK_S if e["fetched"] else FETCH_S) - time.monotonic()
                if left <= 0:
                    raise locks.Unreachable(
                        "The Butler's machine doesn't answer, so whether there is a free slot is unknown. Don't run the "
                        "operation. Try again, or end your turn and say the lock couldn't be reached.")
                _cond.wait(left)
        finally:
            _calls[hub].pop(e["n"], None)
        return e["answer"]


def tool(s: dict, a: dict) -> str:
    """use_lock for a task whose Butler is on another machine: that machine runs it."""
    try:
        wait = min(max(float(a.get("wait_seconds", locks.WAIT_MAX_S)), 0.0), locks.WAIT_MAX_S)
    except (TypeError, ValueError):
        raise locks.Refused("wait_seconds must be a number.") from None
    args = {k: a[k] for k in ("action", "name", "key", "what") if isinstance(a.get(k), str)}
    got = _ask(s["id"], "tool", {**args, "wait_seconds": wait}, wait if a.get("action") == "acquire" else 0) or {}
    if got.get("error"):
        raise locks.Refused(str(got["error"]))
    return str(got.get("text") or "NOT acquired: the Butler's machine gave no answer. Don't run the operation.")


def check(sid: str, name: str, key: str, label: str, on_state=None, alive=None) -> "locks.CheckSlot":
    """check_slot for a session a hub sent. Not `enforced` when no Butler owns it any more, or when there was no
    limit as far as is known here and that Butler's machine doesn't answer."""
    from bridge import node_trust
    hub = hub_of(sid)
    if node_trust.peer(hub) is None:
        return locks.CheckSlot(None)        # that machine isn't paired any more: nothing here is its Butler's
    with locks._tx() as (c, after):  # noqa: SLF001
        i = c.execute("INSERT INTO butler_lock_slots(butler,name,session,kind,key,label,boot,state,since) "
                      "VALUES(?,?,?,'check',?,?,?,'waiting',?)",
                      ("@" + hub, name, sid, key, label, locks._BOOT, time.time())).lastrowid  # noqa: SLF001
        after.append(changed)

    def here() -> bool:
        return bool(locks._rows("id=?", (i,)))  # noqa: SLF001
    said, down, wait = None, None, 1.0      # the first answer comes soon, so a check in line reads so
    try:
        if alive is not None and not alive():
            raise locks.Cancelled("cancelled before it started")
        while True:
            try:
                got = _ask(sid, "check", {"name": name, "key": key, "label": label, "wait": wait}, wait, here)
                down, wait = None, locks.WAIT_MAX_S
            except locks.Unreachable:
                if name == locks.TESTS and not capped(sid):
                    _hold(i)
                    return locks.CheckSlot(i, enforced=False)
                down = down or time.monotonic()
                if time.monotonic() - down + FETCH_S > UNREACHABLE_S:
                    raise
                got = {"state": "unreachable"}
            state = (got or {}).get("state")
            if not here() or state in (None, "cancelled"):
                raise locks.Cancelled("cancelled before it started")
            if state == "none":
                _forget(i)
                return locks.CheckSlot(None)
            if state == "held":
                _hold(i)
                return locks.CheckSlot(i)
            if state != said:
                locks._say(on_state, state)  # noqa: SLF001
            said = state
    except BaseException:
        _forget(i)
        raise


def _hold(i: int) -> None:
    with locks._tx() as (c, _):  # noqa: SLF001
        if not c.execute("UPDATE butler_lock_slots SET state='held', granted=? WHERE id=?", (time.time(), i)).rowcount:
            raise locks.Cancelled("cancelled before it started")


def _forget(i: int) -> None:
    locks.CheckSlot(i).release()


def calls(hub: str, boot: str = "", after: int = 0, v: int = -1, wait: float = POLL_WAIT_S,
          capped: "list | tuple" = (), free: "list | tuple" = ()) -> dict:
    """GET locks/calls, for the device `hub`."""
    _hear(hub, capped, free)
    if boot != _boot:
        after, v = 0, -1
    until = time.monotonic() + max(0.0, min(wait, POLL_WAIT_S))
    with _cond:
        while True:
            new = [e for n, e in sorted(_calls.get(hub, {}).items()) if n > after]
            left = until - time.monotonic()
            if new or v != _v or left <= 0:
                break
            _cond.wait(left)
        for e in new:
            e["fetched"] = True
        _cond.notify_all()       # _ask waits longer for one that was fetched
        rows = locks._rows("butler=?", ("@" + hub,))  # noqa: SLF001
        return {"boot": _boot, "v": _v, "calls": [{k: e[k] for k in ("n", "session", "op", "args")} for e in new],
                "checks": [r["key"] for r in rows],
                "running": [{k: r[k] for k in ("key", "session", "name", "label")} for r in rows if r["pid"]]}


def answer(hub: str, body: dict) -> dict:
    """POST locks/answer, from the device `hub`."""
    with _cond:
        mine = _calls.get(hub, {}) if body.get("boot") == _boot else {}
        for a in body.get("answers") or []:
            e = mine.get(a.get("n")) if isinstance(a, dict) and isinstance(a.get("n"), int) else None
            if e is not None and isinstance(a.get("result"), dict):
                e["answer"] = a["result"]
        _cond.notify_all()
    return {"ok": True}


# ------- on the hub: answering ---------------------------------------------------------------

_jobs: "dict[str, list]" = {}         # node -> the turns followed there that belong to a Butler's task
_watching: "set[str]" = set()
_old: "dict[str, str]" = {}           # node -> why its Mystical can't do this
_seen: "dict[str, float]" = {}
_started = time.time()


def follow(job) -> None:
    """node_run follows a turn on a node: answer its lock calls if it is a Butler's task."""
    try:
        if locks.owner(store.get_session(job.store_session_id)) is None:
            return
        with _cond:
            _jobs.setdefault(job.node, []).append(job)
            _old.pop(job.node, None)      # it may have been updated since: ask again
        watch(job.node)
    except Exception as e:  # noqa: BLE001 — never the turn
        print(f"[butler_locks] follow: {e!r}", file=sys.stderr)


def watch(node: str) -> None:
    with _cond:
        if node in _watching:
            return
        _watching.add(node)
    threading.Thread(target=_loop, args=(node,), daemon=True, name=f"butler-locks-{node[:8]}").start()


def _wanted(node: str) -> bool:
    live = [j for j in _jobs.get(node, []) if not j.exited.is_set()]
    _jobs[node] = live
    return bool(live or locks._rows("node=? AND kind='check'", (node,)))  # noqa: SLF001


def _loop(node: str) -> None:
    from bridge import node_client, node_trust
    boot, after, v, pause = "", 0, -1, 1.0
    while True:
        try:
            with _cond:
                if not node_trust.remote(node) or not _wanted(node):
                    _watching.discard(node)
                    break
            locks.sweep()      # a node silent for LOST_S, also when nobody waits
            got = node_client.api(node, "GET", "/local/locks/calls", timeout=POLL_WAIT_S + 15,
                                  query=urlencode({"boot": boot, "after": after, "v": v, "wait": POLL_WAIT_S,
                                                   **_limits_there(node)}))
            if not isinstance(got.get("checks"), list) or not got.get("boot"):
                raise node_client.NodeError("no locks there", 404)
            if got["boot"] != boot:
                boot, after = got["boot"], 0
            _seen[node], pause = time.time(), 1.0
            _reconcile(node, got["checks"])
            _adopt(node, got.get("running") or [])
            v = got.get("v", -1)
            for call in got.get("calls") or []:
                after = max(after, int(call["n"]))
                _serve(node, boot, call)
        except node_client.NodeError as e:
            if e.status in (403, 404, 409):
                _unsupported(node, e.status)
                pause = 30.0
            time.sleep(pause)
            pause = min(pause * 2, 30.0)
        except Exception as e:  # noqa: BLE001 — one odd answer doesn't end the watch
            print(f"[butler_locks] {node[:8]}: {e!r}", file=sys.stderr)
            time.sleep(pause)
            pause = min(pause * 2, 30.0)
    locks._tick()              # noqa: SLF001 — unpaired: its checks' slots go now


def _unsupported(node: str, status: int) -> None:
    from bridge import butler
    name = butler._node_name(node)  # noqa: SLF001
    why = (f"EXPERIMENTAL is off on {name}" if status == 409 else
           f"{name} runs a Mystical from before locks. Update it there (its ⟳)")
    with _cond:
        first = node not in _old
        _old[node] = why
        live = [j for j in _jobs.get(node, []) if not j.exited.is_set()]
    if not first:
        return
    for j in live:
        t = locks.owner(store.get_session(j.store_session_id))
        if t and locks.brief(t["butler"]):
            j.add({"type": "log", "src": "butler", "label": "Butler", "error": True,
                   "text": f"This Butler's locks aren't enforced here: {why}."})


def _reconcile(node: str, keys: list) -> None:
    """A check of ours that the node no longer has is over (or was cancelled there)."""
    if all(r["key"] in keys for r in locks._rows("node=? AND kind='check'", (node,))):  # noqa: SLF001
        return
    with locks._tx() as (c, after):  # noqa: SLF001
        for r in c.execute("SELECT * FROM butler_lock_slots WHERE node=? AND kind='check'", (node,)).fetchall():
            if r["key"] not in keys:
                locks._drop(c, after, dict(r), "cancelled" if r["state"] == "waiting" else "released")  # noqa: SLF001


def _limits_there(node: str) -> dict:
    """Which of the turns followed there are of a Butler that limits `tests` now: {capped, free}, their ids there."""
    out: dict = {"capped": [], "free": []}
    for j in list(_jobs.get(node, [])):
        t = locks.owner(store.get_session(j.store_session_id)) if getattr(j, "remote_sid", None) else None
        if t:
            out["capped" if locks.limited(t["butler"]) else "free"].append(j.remote_sid)
    return {k: ",".join(v) for k, v in out.items() if v}


def _adopt(node: str, running: list) -> None:
    """A check that runs there without a slot here (given up as lost, or started while this machine was away):
    it uses memory all the same, so it is counted from now, also past the limit."""
    for r in running:
        try:
            if not isinstance(r, dict) or not r.get("key") or locks._rows("kind='check' AND key=?", (str(r["key"]),)):  # noqa: SLF001
                continue
            s = _session(node, r.get("session"))
            t = locks.owner(s)
            if t is None:
                continue
            with locks._tx() as (c, after):  # noqa: SLF001
                now = time.time()
                i = c.execute("INSERT OR IGNORE INTO butler_lock_slots(butler,name,session,task,kind,key,label,node,boot,state,since,"
                              "granted) VALUES(?,?,?,?,'check',?,?,?,?,'held',?,?)",
                              (t["butler"], locks.clean(r.get("name")), s["id"], t["id"], str(r["key"]), str(r.get("label") or "")[:200],
                               node, locks._BOOT, now, now)).lastrowid  # noqa: SLF001
                row = locks._get(c, i)  # noqa: SLF001
                if row:
                    locks._event(c, after, t["butler"], row["name"], "acquired", row,  # noqa: SLF001
                                 why="it ran on that machine without a slot, and counts from now")
        except locks.Refused:
            continue


def _session(node: str, rsid) -> dict:
    """The chat here that runs on `node` as `rsid`. The node only names its own session, and this decides."""
    from bridge import node_run
    if not isinstance(rsid, str) or not rsid:
        raise locks.Refused("No such chat.")
    with closing(store._connect()) as c:  # noqa: SLF001
        ids = [r[0] for r in c.execute("SELECT id FROM sessions WHERE instr(node, ?) > 0", (rsid,))]
    for i in ids:
        s = store.get_session(i)
        if node_run.meta(s)["remote"].get(node) == rsid:
            return s
    raise locks.Refused("No chat here runs as that one.")


def _serve(node: str, boot: str, call: dict) -> None:
    """Take the place in line now, in the order the calls came; wait for it on a thread of its own."""
    n, a = call["n"], call.get("args") if isinstance(call.get("args"), dict) else {}
    try:
        s = _session(node, call.get("session"))
        if call.get("op") == "tool":
            if getattr(locks._job(s["id"]), "node", None) != node:  # noqa: SLF001
                raise locks.Refused("This chat has no turn on that machine now.")
            locks._spawn(_tool, node, boot, n, s, a)  # noqa: SLF001
            return
        if call.get("op") != "check":
            raise locks.Refused("No such lock call.")
        key = str(a.get("key") or "")
        t = locks.owner(s)
        if t is None or not key:
            return _reply(node, boot, n, {"state": "none"})
        i = locks._enter(s, t["butler"], t["id"], locks.clean(a.get("name")), "check", key,  # noqa: SLF001
                         str(a.get("label") or "")[:200], node=node)
        wait = a.get("wait")
        wait = min(max(float(wait), 0.0), locks.WAIT_MAX_S) if type(wait) in (int, float) and wait == wait else locks.WAIT_MAX_S
        locks._spawn(_check, node, boot, n, i, wait)  # noqa: SLF001
    except locks.Refused as e:
        _reply(node, boot, n, {"error": str(e), "state": "cancelled"})


def _tool(node: str, boot: str, n: int, s: dict, a: dict) -> None:
    try:
        out = {"text": locks.tool(s, a)}
    except Exception as e:  # noqa: BLE001 — the agent there reads it
        out = {"error": str(e) or "that failed"}
    _reply(node, boot, n, out)


def _check(node: str, boot: str, n: int, i: int, wait: float) -> None:
    with _cond:
        locks._expected[i] = time.time() + wait + SLACK_S  # noqa: SLF001
    r = locks._await(i, time.monotonic() + wait)  # noqa: SLF001
    _reply(node, boot, n, {"state": r["state"] if r else "cancelled"})


def _reply(node: str, boot: str, n: int, result: dict) -> None:
    from bridge import node_client
    for pause in (1, 3, 0):
        try:
            node_client.api(node, "POST", "/local/locks/answer", {"boot": boot, "answers": [{"n": n, "result": result}]},
                            timeout=10)
            return
        except node_client.NodeError as e:       # the call runs out there, and says so to its agent
            print(f"[butler_locks] answer to {node[:8]}: {e}", file=sys.stderr)
            time.sleep(pause)


def last_heard(node: str) -> float:
    return _seen.get(node, 0)


def heard(node: str) -> bool:
    return time.time() - last_heard(node) < HEARD_S


def gone(node: str) -> "str | None":
    """Why a check's slot on this node is given up, or None."""
    from bridge import node_trust
    if not node_trust.remote(node):
        return "that machine isn't paired any more"
    if time.time() - _seen.get(node, _started) > LOST_S:
        return "that machine stopped answering, its check may still run"
    return None


def unenforced(butler_id: str) -> list:
    """The machines where this Butler's limits don't hold now: [{node, name, why, tasks: [seq]}]."""
    from bridge import butler, node_run
    if not locks.brief(butler_id):
        return []
    out: dict = {}
    for t in butler.tasks(butler_id):
        if t["state"] != "running" or not t.get("session"):
            continue
        node = node_run.current(store.get_session(t["session"]))
        if not node:
            continue
        live = any(j.store_session_id == t["session"] and not j.exited.is_set() for j in _jobs.get(node, []))
        why = _old.get(node) or ("it isn't answering about locks now" if live and not heard(node) else None)
        if why:
            out.setdefault(node, {"node": node, "name": butler._node_name(node), "why": why, "tasks": []})  # noqa: SLF001
            out[node]["tasks"].append(t["seq"])
    return list(out.values())


def boot() -> None:
    for node in {r["node"] for r in locks._rows("kind='check' AND node IS NOT NULL")}:  # noqa: SLF001
        watch(node)
