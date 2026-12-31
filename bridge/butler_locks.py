"""Named locks for a Butler's agents: "only two of you run tests at a time".

A lock is a counting semaphore with a name ("tests", "api:example.com"), owned by one Butler and
shared by all its tasks, now and later, in any worktree, here or on a paired machine. Nothing is
limited until the Butler (or you) gives a name a limit, and there is no cap on names or slots.
butler.MAX_RUNNING, how many tasks run at once, is another thing and isn't touched here.

One table row per slot (butler_lock_slots), whatever its state:
  waiting  in line. The row's id is its place: first come, first served, and nobody passes it.
  offered  its turn came while its agent was between calls. The agent is told, and has OFFER_S to
           take it (acquire again). It counts as used meanwhile. Not taken: `asleep`, the slot goes
           to the next in line and the row keeps its place for when the agent does come back.
  held     in use.
A row exists even for a name with no limit, so a limit set mid-task counts who is busy already.
Every change is one BEGIN IMMEDIATE transaction under _cond, and whatever frees a place promotes
the next in line in the same transaction, so there is no window for a lost wake-up. Waiting is a
Condition wait, never a poll.

Who holds a slot, so none leaks:
  manual (use_lock)     the session *and its turn* (a job id). The gateway token names the session, so
                        no agent can name another. A turn that ends, fails, is stopped or crashes gives
                        its slots back (turn_over); one that a usage limit or a restart carried on under
                        a new job id keeps them. A place in line outlives the turn, because ending
                        the turn is how an agent waits: it is woken when its turn comes.
  check (check_slot)    one process, from before its launch to its true end, whatever happens to the
                        turn that asked. Its pid and start time are kept, so after a restart here a
                        process that survived keeps its slot and one that didn't gives it back.
                        One that needs more than a slot, a quiet machine say, brings `ready`. It is asked
                        when the slot comes, since an answer from before the line is old by then. On a no the
                        check steps aside (waiting and `asleep`): the slot goes to the next in line, and
                        the check keeps its place for when the answer is yes. A command that slept until the
                        laptop was quiet once held an only slot for 27 minutes, 21 of them asleep (2026-12-27).
A cancelled task (wakes.py) is in no line. The word that a slot is free goes out after the change that offered it,
on a thread, so a close can come between: _wake looks again once the word is out and takes it back when its offer
is gone, and _drop takes back one that still waits in the queue. A place left by a crash in the middle of a
close goes at boot(). Whoever waits next is offered the slot by the same change that takes the place away.
sweep() is the backstop for a hook that never ran. It runs only while somebody waits.

Lowering a limit takes nothing away: holders finish, and nobody new gets in until there is room.

What it isn't: manual names are cooperative. Nothing intercepts an agent's network calls or counts
requests per minute; an agent that doesn't ask isn't stopped, and a process it detaches from its turn
isn't followed. Two Butlers with a "tests" lock have two locks. A Butler that steps down leaves its
limits on, since its tasks run on.

A task on a paired machine asks through butler_locks_node.py; the rows are always here, with the Butler.
Stdlib only.
"""

import json
import os
import subprocess
import sys
import threading
import time
import uuid
from contextlib import closing, contextmanager

from bridge import store

TESTS = "tests"            # the name run_checks takes a slot of
NAME_MAX = 200
WAIT_MAX_S = 40            # one acquire call: Kimi Code ends an MCP call at 60 s
OFFER_S = 300
LOST_SHOWN_S = 6 * 3600    # a slot given up on a machine that went silent stays on the board this long at most
SWEEP_S, SWEEP_ORPHANS_S = 60, 5
ROOM_S = 15                # how often a check that waits for room (check_slot's `ready`) looks again
EVENTS_KEEP = 500          # per Butler
WAKE_BY = "mystical:wait"  # who says a slot is free (bridge/wakes.py)
_BOOT = uuid.uuid4().hex   # this process: a row of another one is checked before it is trusted

_cond = threading.Condition(threading.RLock())
_blocked: "dict[int, int]" = {}      # slot id -> calls waiting on it right now: they take it without an offer
_expected: "dict[int, float]" = {}   # slot id of a check on another machine -> until when its next ask keeps its turn
_waking: "dict[int, bool]" = {}      # slot id whose agent is being told right now -> its task or turn was ended meanwhile
_timer: "threading.Timer | None" = None


class Refused(Exception):
    pass


class Cancelled(Exception):
    """A check's place in line was taken away before it started: don't launch it."""


class Unreachable(Exception):
    """The Butler's machine doesn't answer, so whether there is room is unknown: don't launch."""


# ------- names and owners ------------------------------------------------------------------

def clean(name) -> str:
    """One spelling per lock: an agent's "API: Example.com" must not slip past api:example.com."""
    n = "-".join(str(name or "").split()).casefold().replace(":-", ":").replace("-:", ":")
    if not n or len(n) > NAME_MAX or not n.isprintable():
        raise Refused(f"A lock needs a name of 1 to {NAME_MAX} characters, like tests or api:example.com.")
    return n


def _chat_of(s: "dict | None") -> tuple:
    """(task, session id) of the attempt this session works for: its own, or its chat's for a helper. An earlier
    attempt of a restarted task counts: its session may still be running."""
    from bridge import butler
    for _ in range(4):
        if not s:
            break
        t = butler.task_of(s["id"])
        if t is None:
            with closing(store._connect()) as c:  # noqa: SLF001
                r = c.execute("SELECT task FROM butler_attempts WHERE session=?", (s["id"],)).fetchone()
            t = butler.task(r[0]) if r else None
        if t:
            return t, s["id"]
        s = store.get_session(s["parent_session"]) if s.get("parent_session") else None
    return None, None


def owner(s: "dict | None") -> "dict | None":
    """The Butler's task this session works for, or None."""
    return _chat_of(s)[0]


def _over(session: str, since: "float | None" = None) -> bool:
    """Was this session's attempt cancelled, with nobody carrying it on, or (`since`) after it got in line?
    Never under _cond: it asks the queue."""
    from bridge import wakes
    sid = _chat_of(store.get_session(session))[1] or session
    return wakes.still(sid) or (since is not None and wakes.cut_since(sid, since))


def may_use(s: dict) -> bool:
    """Whether this session's agent gets use_lock: a Butler's task, or a helper of one."""
    from bridge import butler_locks_node
    return bool(butler_locks_node.hub_of(s["id"]) or owner(s))


# ------- storage ----------------------------------------------------------------------------

@contextmanager
def _tx():
    """One change: (connection, list of calls to make once it is committed and the lock is free)."""
    after: list = []
    with _cond:
        with closing(store._connect()) as c:  # noqa: SLF001
            c.execute("BEGIN IMMEDIATE")
            try:
                yield c, after
            except BaseException:
                c.execute("ROLLBACK")
                raise
            c.execute("COMMIT")
        _cond.notify_all()
        _schedule()
    for fn in after:
        try:
            fn()
        except Exception as e:  # noqa: BLE001 — a ping never undoes the change
            print(f"[butler_locks] {e!r}", file=sys.stderr)


def _spawn(fn, *args) -> None:
    threading.Thread(target=fn, args=args, daemon=True, name="butler-locks").start()


def _get(c, sid: int) -> "dict | None":
    r = c.execute("SELECT * FROM butler_lock_slots WHERE id=?", (sid,)).fetchone()
    return dict(r) if r else None


def _rows(where: str = "1", args: tuple = ()) -> list:
    with closing(store._connect()) as c:  # noqa: SLF001
        return [dict(r) for r in c.execute(f"SELECT * FROM butler_lock_slots WHERE {where} ORDER BY id", args)]


def _limit(c, butler: str, name: str) -> "int | None":
    r = c.execute("SELECT cap FROM butler_locks WHERE butler=? AND name=?", (butler, name)).fetchone()
    return r["cap"] if r else None


def limited(butler: str, name: str = TESTS) -> bool:
    with closing(store._connect()) as c:  # noqa: SLF001
        return _limit(c, butler, name) is not None


def _event(c, after, butler: str, name: str, what: str, slot: "dict | None" = None, **more) -> None:
    d = {k: slot.get(k) for k in ("session", "task", "kind", "key", "label", "node") if slot.get(k)} if slot else {}
    n = c.execute("INSERT INTO butler_lock_events(butler,name,event,detail,at) VALUES(?,?,?,?,?)",
                  (butler, name, what, json.dumps({**d, **more}), time.time())).lastrowid
    if n % 50 == 0:
        c.execute("DELETE FROM butler_lock_events WHERE butler=? AND id NOT IN (SELECT id FROM butler_lock_events "
                  "WHERE butler=? ORDER BY id DESC LIMIT ?)", (butler, butler, EVENTS_KEEP))
    if not any(getattr(f, "board", None) == butler for f in after):
        def publish():
            from bridge import butler as b
            b._publish(butler)  # noqa: SLF001
        publish.board = butler
        after.append(publish)


def _promote(c, after, butler: str, name: str) -> None:
    """Give free places to the front of the line."""
    cap = _limit(c, butler, name)
    used = c.execute("SELECT COUNT(*) FROM butler_lock_slots WHERE butler=? AND name=? AND state!='waiting'",
                     (butler, name)).fetchone()[0]
    now = time.time()
    for r in c.execute("SELECT * FROM butler_lock_slots WHERE butler=? AND name=? AND state='waiting' AND asleep=0 "
                       "ORDER BY id", (butler, name)).fetchall():
        if cap is not None and used >= cap:
            return
        r = dict(r)
        if _blocked.get(r["id"]):
            c.execute("UPDATE butler_lock_slots SET state='held', granted=? WHERE id=?", (now, r["id"]))
            _event(c, after, butler, name, "acquired", r)
        elif r["kind"] == "check":
            # Nobody is there to launch it. Its machine asks again at once: its place is kept for that, so nobody
            # passes it between two asks. One that doesn't come back is passed over (sweep).
            used += _expected.get(r["id"], 0) > now
            continue
        else:
            c.execute("UPDATE butler_lock_slots SET state='offered', granted=?, deadline=? WHERE id=?",
                      (now, now + OFFER_S, r["id"]))
            _event(c, after, butler, name, "offered", r)
            after.append(lambda r={**r, "granted": now}: _spawn(_wake, r))
        used += 1


def _drop(c, after, r: dict, what: str, **more) -> None:
    c.execute("DELETE FROM butler_lock_slots WHERE id=?", (r["id"],))
    _expected.pop(r["id"], None)
    if r["butler"].startswith("@"):      # a check here for a Butler elsewhere: the row's absence is the news
        after.append(_relay_changed)
        return
    if r["state"] != "held" and r["kind"] == "manual":
        if r["id"] in _waking:
            _waking[r["id"]] = "why" in more         # not when its own agent gave it up
        after.append(lambda: _take_back(r))
    _event(c, after, r["butler"], r["name"], what, r, **more)
    _promote(c, after, r["butler"], r["name"])


def _relay_changed() -> None:
    from bridge import butler_locks_node
    butler_locks_node.changed()


# ------- taking a slot ----------------------------------------------------------------------

def _job(sid: str):
    """The session's turn whose child is still up (done answering but waiting on background work counts)."""
    from bridge import runner
    job = runner.live_job(sid)
    if job is None:
        job = runner._latest_jobs().get(sid)  # noqa: SLF001
    done = getattr(job, "exited", None)
    return None if job is None or (done is not None and done.is_set()) else job


def _enter(s: dict, butler: str, task: "str | None", name: str, kind: str, key: str, label: str,
           node: "str | None" = None) -> int:
    """Take a slot or a place in line, as one call that then waits in _await. Asking again for the same
    (session, name, key) is the same slot, never a second one. The slot's id."""
    with _tx() as (c, after):
        turn = None
        if kind == "manual":
            job = _job(s["id"])      # under the lock: a turn that ends after this releases it in turn_over
            if job is None:
                raise Refused("No turn is running in this chat, so nothing would give the slot back.")
            turn, node = job.id, getattr(job, "node", None) or None
        r = c.execute("SELECT * FROM butler_lock_slots WHERE session=? AND name=? AND kind=? AND key=?",
                      (s["id"], name, kind, key)).fetchone()
        now = time.time()
        if r is None and kind == "check":
            # The agent took the slot by hand for this very check: one place, not a wait on itself.
            r = c.execute("SELECT * FROM butler_lock_slots WHERE session=? AND name=? AND kind='manual' AND "
                          "state!='waiting' ORDER BY id LIMIT 1", (s["id"], name)).fetchone()
        if r is not None:
            i = r["id"]
            c.execute("UPDATE butler_lock_slots SET kind=?, key=?, turn=?, node=?, boot=?, asleep=0, label=CASE WHEN ?='' "
                      "THEN label ELSE ? END WHERE id=?", (kind, key, turn, node, _BOOT, label, label, i))
            if r["state"] == "offered":
                c.execute("UPDATE butler_lock_slots SET state='held', granted=?, deadline=NULL WHERE id=?", (now, i))
                _event(c, after, butler, name, "acquired", _get(c, i))
        else:
            _reap(c, after, butler, name)
            i = c.execute("INSERT INTO butler_lock_slots(butler,name,session,task,kind,key,label,node,turn,boot,state,since)"
                          " VALUES(?,?,?,?,?,?,?,?,?,?,'waiting',?)",
                          (butler, name, s["id"], task, kind, key, label, node, turn, _BOOT, now)).lastrowid
        _blocked[i] = _blocked.get(i, 0) + 1
        try:
            _promote(c, after, butler, name)
            if r is None and _get(c, i)["state"] == "waiting":
                _event(c, after, butler, name, "queued", _get(c, i))
        except BaseException:
            _unblock(i)
            raise
    return i


def _unblock(i: int) -> None:
    n = _blocked.get(i, 0) - 1
    if n > 0:
        _blocked[i] = n
    else:
        _blocked.pop(i, None)


def _await(i: int, until: "float | None") -> "dict | None":
    """Wait for the slot until `until` (monotonic; None: as long as it takes). The row, held or still
    waiting, or None when it was cancelled."""
    with _cond:
        try:
            while True:
                with closing(store._connect()) as c:  # noqa: SLF001
                    r = _get(c, i)
                left = None if until is None else until - time.monotonic()
                if r is None or r["state"] == "held" or (left is not None and left <= 0):
                    return r
                _cond.wait(left)
        finally:
            _unblock(i)
            _schedule()


def acquire(s: dict, name: str, key: str = "", label: str = "", wait: float = WAIT_MAX_S) -> "dict | None":
    """A manual slot for this session's running turn. The row (state held or waiting), or None if cancelled."""
    t = owner(s)
    if t is None:
        raise Refused("This chat isn't a Butler's task, so no Butler's lock applies to it.")
    from bridge import team, wakes
    if _over(s["id"]):
        raise Refused(wakes.CANCELLED)
    label = team.redact(" ".join(str(label or "").split()))[0][:200]        # an agent's own words, shown to you
    i = _enter(s, t["butler"], t["id"], clean(name), "manual", str(key or "")[:NAME_MAX], label)
    if _over(s["id"]):                  # cancelled between the look and the line: task_over may not have seen it
        _await(i, time.monotonic())
        _remove(i)
        raise Refused(wakes.CANCELLED)
    return _await(i, time.monotonic() + max(0.0, min(float(wait), WAIT_MAX_S)))


def release(s: dict, name: str, key: str = "", only_waiting: bool = False) -> "str | None":
    """Give back this session's own slot, or its place in line. What it was in, or None for nothing."""
    with _tx() as (c, after):
        r = c.execute("SELECT * FROM butler_lock_slots WHERE session=? AND name=? AND kind='manual' AND key=?",
                      (s["id"], clean(name), str(key or "")[:NAME_MAX])).fetchone()
        if r is None:
            return None
        if only_waiting and r["state"] == "held":
            return "held"
        _drop(c, after, dict(r), "cancelled" if r["state"] == "waiting" else "released")
        return r["state"]


# ------- a check's slot (run_checks) ----------------------------------------------------------

class CheckSlot:
    """A slot for one process. `enforced` is False for a chat no Butler owns: launch works all the same.

        with butler_locks.check_slot(s["id"], check_id, label=cmd, on_state=say) as slot:
            proc = slot.launch(lambda: subprocess.Popen(cmd, ..., start_new_session=True))
            proc.communicate()

    Leaving the block frees the slot, so leave it only when the process is really over."""

    def __init__(self, row_id: "int | None", enforced: bool = True):
        self.id = row_id
        self.enforced = row_id is not None and enforced

    def launch(self, start):
        """start() -> a Popen, atomically with cancel_check: either it was cancelled and this raises
        Cancelled with nothing launched, or it is running and can't be cancelled here any more."""
        if self.id is None:
            return start()
        with _cond:
            with closing(store._connect()) as c:  # noqa: SLF001
                if _get(c, self.id) is None:
                    raise Cancelled("cancelled before it started")
                proc = start()
                c.execute("UPDATE butler_lock_slots SET pid=?, pid_start=? WHERE id=?",
                          (proc.pid, _born(proc.pid), self.id))
        return proc

    def limited(self) -> bool:
        """Is there a limit on its name now?"""
        r = next(iter(_rows("id=?", (self.id,))), None)
        if r and r["butler"].startswith("@"):
            from bridge import butler_locks_node
            return butler_locks_node.capped(r["session"])
        return bool(r) and limited(r["butler"], r["name"])

    def release(self) -> None:
        if self.id is None:
            return
        with _tx() as (c, after):
            r = _get(c, self.id)
            if r:
                _drop(c, after, r, "released")

    def __enter__(self):
        return self

    def __exit__(self, *exc) -> None:
        self.release()


def _say(on_state, what: str) -> None:
    try:
        if on_state:
            on_state(what)
    except Exception as e:  # noqa: BLE001 — a word about the wait never ends it, nor leaks its row
        print(f"[butler_locks] state: {e!r}", file=sys.stderr)


def _aside(i: int) -> None:
    """A check that has its slot but can't use it yet: the next in line gets it, and its place is kept."""
    with _tx() as (c, after):
        r = _get(c, i)
        if r:
            c.execute("UPDATE butler_lock_slots SET state='waiting', asleep=1, granted=NULL WHERE id=?", (i,))
            _event(c, after, r["butler"], r["name"], "lapsed", r)
            _promote(c, after, r["butler"], r["name"])


def _back(i: int) -> None:
    """In line again, at its old place. _await comes next: it takes this call off _blocked."""
    with _tx() as (c, after):
        _blocked[i] = _blocked.get(i, 0) + 1
        r = _get(c, i)
        if r:
            c.execute("UPDATE butler_lock_slots SET asleep=0 WHERE id=?", (i,))
            _promote(c, after, r["butler"], r["name"])


def _until_ready(ready, here) -> None:
    """Ask `ready` every ROOM_S until it says yes. Cancelled once here() is False."""
    while True:
        until = time.monotonic() + ROOM_S
        while (left := until - time.monotonic()) > 0:
            if not here():
                raise Cancelled("cancelled before it started")
            time.sleep(min(left, 1.0))
        if ready():
            return


def check_slot(session_id: str, key: str, *, name: str = TESTS, label: str = "", on_state=None, alive=None,
               ready=None) -> CheckSlot:
    """Wait for a slot for one check process, for as long as it takes, and return it. Blocks: call it on the
    check's own thread, never in a tool call. `key` is this check's own id, never used twice.
    `ready()` says whether it may start now, apart from the slot. It is asked while it has one, so it must be quick;
    on a no the slot goes to others and it is asked every ROOM_S. What it raises ends the wait, and comes out here.
    `on_state("waiting" | "unreachable" | "room")` says why it is held up, once per change. `alive()` is asked once its
    place is taken: a cancel marks the check first and then looks for its place, so one of the two sees the other.
    Raises Cancelled (cancel_check, or its task was closed) or Unreachable: launch nothing on either."""
    from bridge import butler, butler_locks_node
    s = store.get_session(session_id)
    if not s:
        raise Refused("No such chat.")
    if not key:
        raise Refused("A check needs an id of its own.")
    name = clean(name)
    if _rows("kind='check' AND key=?", (key,)):
        raise Refused("That check has a slot or a place in line already.")
    top = butler_locks_node.relayed(s)
    wanted = alive or (lambda: True)
    if top:
        while True:
            slot = butler_locks_node.check(top, name, key, label[:200], on_state, alive)
            try:
                if ready is None or ready():
                    return slot
            except BaseException:
                slot.release()
                raise
            # shortcut: it loses its place in line, since the hub knows a check only as in line or gone. Enough while
            # few tasks run on a paired machine; keeping it needs a word of its own in the locks/calls protocol.
            slot.release()
            _say(on_state, "room")
            _until_ready(ready, wanted)
    t = owner(s)
    boss = t["butler"] if t else s["id"] if butler.is_butler(s) else None   # a Butler's own check counts too
    if boss is None:
        if ready is not None and not ready():
            _say(on_state, "room")
            _until_ready(ready, wanted)
        return CheckSlot(None)
    i = _enter(s, boss, t["id"] if t else None, name, "check", key, label[:200])
    if alive is not None and not alive():
        cancel_check(key)
    elif any(r["state"] == "waiting" for r in _rows("id=?", (i,))):
        _say(on_state, "waiting")
    slot = CheckSlot(i)
    try:
        while _await(i, None) is not None:
            if ready is None or ready():
                return slot         # a cancel meanwhile took the row away: launch() sees that
            _aside(i)
            _say(on_state, "room")
            _until_ready(ready, lambda: bool(_rows("id=?", (i,))))
            _back(i)
            if any(r["state"] == "waiting" for r in _rows("id=?", (i,))):
                _say(on_state, "waiting")
    except BaseException:
        slot.release()
        raise
    raise Cancelled("cancelled before it started")


def cancel_check(key: str) -> bool:
    """Take a check out of line, or stop one that has its slot but isn't launched. False when there is no such
    check or its process runs: end the process then, and its slot is freed as it ends. Call it on the machine the
    check runs on: elsewhere nobody knows whether it was launched, so it is False."""
    with _tx() as (c, after):
        r = c.execute("SELECT * FROM butler_lock_slots WHERE kind='check' AND key=? AND pid IS NULL "
                      "AND node IS NULL", (key,)).fetchone()
        if r is None:
            return False
        _drop(c, after, dict(r), "cancelled")
        return True


def _born(pid: int) -> "str | None":
    """What tells this process from a later one with its pid, or None when there is no such process."""
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
            ticks = f.read().rsplit(")", 1)[1].split()[19]
        with open("/proc/sys/kernel/random/boot_id", encoding="ascii") as f:
            return f"{f.read().strip()}:{ticks}"
    except (OSError, IndexError):
        if os.path.isdir("/proc/self"):
            return None
    try:      # macOS
        p = subprocess.run(["ps", "-o", "lstart=", "-p", str(pid)], capture_output=True, text=True, timeout=5)
        return p.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _running(r: dict) -> bool:
    """Whether a check's process, or anything left of its group, is still up."""
    pid = r.get("pid")
    if not pid:
        return False
    now = _born(pid)
    if now is not None and now == r.get("pid_start"):
        try:
            os.waitpid(pid, os.WNOHANG)     # a child of ours from before an in-place re-exec: nobody else reaps it
            now = _born(pid)
        except OSError:
            pass
    if now is not None:
        return now == r.get("pid_start")
    try:
        os.killpg(pid, 0)       # its shell is gone, what the shell started may not be
        return True
    except PermissionError:
        return True
    except OSError:
        return False


# ------- giving slots back --------------------------------------------------------------------

def turn_over(job, resumed: bool = False) -> None:
    """A turn's child is gone (butler.turn_ended, for every turn): its manual slots go back. A carried-on
    turn keeps them under its new job. A turn you stopped, or one that failed for good, leaves the line too."""
    sid = getattr(job, "store_session_id", None)
    jid = getattr(job, "id", None)
    if not sid or not _rows("session=? AND kind='manual'", (sid,)):
        return
    stopped = bool(getattr(job, "interrupted", False))
    failed = getattr(job, "status", "") == "error" and not resumed
    lost = bool(getattr(job, "lost", False))
    with _tx() as (c, after):
        nxt = _job(sid) if resumed else None
        for r in c.execute("SELECT * FROM butler_lock_slots WHERE session=? AND kind='manual'", (sid,)).fetchall():
            r = dict(r)
            if r["state"] == "held":
                if r["turn"] != jid:
                    continue
                if nxt is not None and nxt.id != jid:
                    c.execute("UPDATE butler_lock_slots SET turn=?, boot=? WHERE id=?", (nxt.id, _BOOT, r["id"]))
                else:
                    _drop(c, after, r, "lost" if lost else "released",
                          why="that machine stopped answering, its work may still run" if lost else
                          "its turn was stopped" if stopped else "its turn failed" if failed else "its turn ended")
            elif stopped or failed:
                _drop(c, after, r, "cancelled", why="its turn was stopped" if stopped else "its turn failed")


def task_over(task: str, spare: str = "") -> None:
    """A task was closed or restarted: nobody of it waits any more. What is in use ends with its turn or process.
    `spare`: the chat of an attempt started since, which keeps its place."""
    if not _rows("task=? AND state!='held' AND session!=?", (task, spare)):
        return
    with _tx() as (c, after):
        for r in c.execute("SELECT * FROM butler_lock_slots WHERE task=? AND state!='held' AND session!=?", (task, spare)).fetchall():
            _drop(c, after, dict(r), "cancelled", why="its task was closed")


def _remove(i: int) -> None:
    """Take a cancelled attempt's place in line, or its offer, away. A slot it holds goes with its turn."""
    with _tx() as (c, after):
        r = _get(c, i)
        if r and r["state"] != "held":
            _drop(c, after, r, "cancelled", why="its task was cancelled")


def _reap(c, after, butler: "str | None" = None, name: "str | None" = None) -> None:
    """Free what nothing stands behind: the hook that should have never ran."""
    from bridge import butler_locks_node
    q, a = "SELECT * FROM butler_lock_slots WHERE state='held'", ()
    if butler:
        q, a = q + " AND butler=? AND name=?", (butler, name)
    for r in c.execute(q, a).fetchall():
        r = dict(r)
        if r["kind"] == "manual":
            # Of this process only: right after a restart its turn may be about to be carried on (boot()).
            if r["boot"] == _BOOT and _job(r["session"]) is None:
                _drop(c, after, r, "released", why="its turn is gone")
        elif r["node"]:
            why = butler_locks_node.gone(r["node"])
            if why:
                _drop(c, after, r, "lost", why=why)
        elif r["boot"] != _BOOT and not _running(r):
            _drop(c, after, r, "released", why="its process ended while Mystical was down")


def sweep(now: "float | None" = None) -> None:
    """Offers nobody took, and _reap. From the timer."""
    now = time.time() if now is None else now
    with _tx() as (c, after):
        for r in c.execute("SELECT * FROM butler_lock_slots WHERE state='offered' AND deadline<=?", (now,)).fetchall():
            c.execute("UPDATE butler_lock_slots SET state='waiting', asleep=1, granted=NULL, deadline=NULL WHERE id=?",
                      (r["id"],))
            _event(c, after, r["butler"], r["name"], "lapsed", dict(r))
            _promote(c, after, r["butler"], r["name"])
        _reap(c, after)
        for r in c.execute("SELECT DISTINCT butler, name FROM butler_lock_slots WHERE state='waiting' AND butler NOT LIKE '@%'"
                           ).fetchall():
            _promote(c, after, r["butler"], r["name"])


def _schedule() -> None:
    """The next sweep, only while someone waits or is offered a slot (or a survivor of a restart is watched)."""
    global _timer
    with _cond:
        if _timer is not None:
            _timer.cancel()
            _timer = None
        try:
            rows = _rows("(state='waiting' AND asleep=0) OR state='offered' OR (kind='check' AND node IS NULL AND boot!=?)",
                         (_BOOT,))
        except Exception:  # noqa: BLE001 — no table yet
            return
        if not rows:
            return
        wait = SWEEP_ORPHANS_S if any(r["kind"] == "check" and r["boot"] != _BOOT for r in rows) else SWEEP_S
        ends = [r["deadline"] - time.time() for r in rows if r["deadline"]]
        ends += [left for r in rows if (left := _expected.get(r["id"], 0) - time.time()) > 0]
        _timer = threading.Timer(max(0.05, min([wait, *ends])), _tick)
        _timer.daemon = True
        _timer.start()


def _tick() -> None:
    try:
        sweep()
    except Exception as e:  # noqa: BLE001 — a timer thread
        print(f"[butler_locks] sweep: {e!r}", file=sys.stderr)
        with _cond:
            _schedule()


def _left(session: str) -> bool:
    """Is this session an earlier attempt of a task that was started again, and not one you took over?"""
    from bridge import wakes
    t, sid = _chat_of(store.get_session(session))
    if t is None or t.get("session") == sid:
        return False
    last = store.last_turn(sid)
    return not last or not wakes.person(last.get("sent_by")) or wakes.woke(sid, last)


def boot() -> None:
    """After a restart, once the cut turns were carried on (recovery.recover): a slot whose turn runs again
    stays with it, the rest is freed, and the line moves on."""
    from bridge import butler_locks_node
    try:
        for r in _rows("state!='held' AND kind='manual' AND butler NOT LIKE '@%'"):
            if _over(r["session"], r["since"]) or _left(r["session"]):
                _remove(r["id"])
        with _tx() as (c, after):
            for r in c.execute("SELECT * FROM butler_lock_slots WHERE boot!=?", (_BOOT,)).fetchall():
                r = dict(r)
                if r["kind"] == "manual":
                    job = _job(r["session"])
                    if job is None and r["state"] == "held":
                        _drop(c, after, r, "released", why="a restart ended its turn")
                    else:
                        c.execute("UPDATE butler_lock_slots SET boot=?, turn=? WHERE id=?",
                                  (_BOOT, job.id if job else r["turn"], r["id"]))
                elif not r["node"] and not _running(r):
                    _drop(c, after, r, "released" if r["state"] == "held" else "cancelled", why="a restart ended it")
            for r in c.execute("SELECT DISTINCT butler, name FROM butler_lock_slots WHERE butler NOT LIKE '@%'").fetchall():
                _promote(c, after, r["butler"], r["name"])
        butler_locks_node.boot()
    except Exception as e:  # noqa: BLE001 — never into the start
        print(f"[butler_locks] boot: {e!r}", file=sys.stderr)


# ------- telling agents ------------------------------------------------------------------------

def _tell(sid: str, text: str, why: str, queue: bool, by: str, cause: "str | None" = None):
    """Into its running turn, else (`queue`) as its next one. `by` is one of wakes.KINDS: nobody carries a stopped
    turn on with this. `cause`: the turn it is for (bridge/run_target.py). The answered turn it started a
    follow-up in, if it did."""
    from bridge import queue_manager, run_target, runner
    s = store.get_session(sid)
    if not s or s.get("archived"):
        return None
    job = runner.live_job(sid)
    if job is not None and not run_target.enters(cause, job):
        job = None      # a paired device's message waits for this lock, and another turn is at work
    answered = job is not None and job.status != "running"
    if job is not None and runner.steer(sid, text, sent_by=by):
        return job if answered else None
    if queue:
        queue_manager.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                              width=None, sel=[], surface="wait", chat_id=s["chat_id"],
                              project=s.get("cwd") or s.get("project") or "", sent_by=by, sent_why=why, cause=cause)
    return None


def _call(r: dict) -> str:
    return f"action=acquire, name={r['name']}" + (f" and key={r['key']}" if r["key"] else "") + " now to take it"


def _take_back(r: dict, job=None, stop: bool = False) -> None:
    """The word that this slot is free, still in its session's queue. `stop`: also the turn it started already,
    or the answered turn `job` it woke, unless you wrote into it."""
    from bridge import queue_manager, runner, wakes
    ran = queue_manager.get().withdraw(r["session"], lambda it, _turn: it.sent_by == WAKE_BY and _call(r) in it.prompt)
    if stop:
        wakes._stop([job, *(runner.get_job(j) for j in ran)])  # noqa: SLF001


def _wake(r: dict) -> None:
    def offered() -> bool:
        with closing(store._connect()) as c:  # noqa: SLF001
            now = _get(c, r["id"])
        return bool(now) and now["state"] == "offered" and now["granted"] == r["granted"]
    job = None
    try:
        with _cond:
            if not offered():
                return              # taken, given up or closed before anybody was told
            _waking[r["id"]] = False
        if _over(r["session"], r["since"]):
            _remove(r["id"])
            return
        job = _tell(r["session"], f"⧖ [mystical] It's your turn for the lock `{r['name']}`"
              f"{' (' + r['label'] + ')' if r['label'] else ''}. Call use_lock with {_call(r)}: "
              f"the slot is kept for {OFFER_S // 60} minutes. Run the operation only once that says you hold "
              "it, and release it right after. If you don't need it any more, use action=cancel.",
              f"it waited for the lock {r['name']}, and a slot is free", queue=True, by=WAKE_BY,
                    cause=store.turn_at(r["session"], r["since"]))
    except Exception as e:  # noqa: BLE001 — the offer lapses and the next in line gets it
        print(f"[butler_locks] wake: {e!r}", file=sys.stderr)
    finally:
        with _cond:
            ended, gone = _waking.pop(r["id"], False), not offered()
    try:
        over = _over(r["session"], r["since"])
        if over:
            _remove(r["id"])
        if over or gone:
            _take_back(r, job, stop=over or ended)
    except Exception as e:  # noqa: BLE001
        print(f"[butler_locks] take back: {e!r}", file=sys.stderr)


def _announce(butler_id: str, name: str, cap: int, note: str, here: bool = False, kept: bool = False) -> None:
    """A new limit, to the tasks in a turn right now. The others read it when they start or look (use_lock),
    and so does one on another machine when who set it may not write there (`here`).
    `kept`: the note is an earlier one, not from whoever set this."""
    from bridge import butler, runner, wakes
    for t in butler.tasks(butler_id):
        try:
            at = time.time()
            job = runner.live_job(t["session"]) if t["state"] == "running" and t.get("session") else None
            if job is None or getattr(job, "pending", None) or _over(t["session"]):
                continue
            if here and butler._elsewhere(t, job):  # noqa: SLF001
                continue
            words = "" if kept and butler._elsewhere(t, job) and _guests(butler_id) else note  # noqa: SLF001
            own = " run_checks keeps to it by itself, so this is for a test run outside that tool." if name == TESTS else ""
            woke = _tell(t["session"], f"[mystical] Your Butler limited `{name}` to {cap} at a time{': ' + words if words else ''}.{own} Only if "
                  f"your task does exactly that: from now on call use_lock (action=acquire, name={name}) before each such "
                  "operation, wait until it says you hold it, and release it right after, also when it failed. Anything "
                  "else carries on as it was.", "", queue=False, by="mystical:lock")
            if woke is not None and _over(t["session"], at):
                wakes._stop([woke])  # noqa: SLF001
        except Exception as e:  # noqa: BLE001
            print(f"[butler_locks] announce: {e!r}", file=sys.stderr)


# ------- the Butler's side ----------------------------------------------------------------------

def _count(v) -> int:
    if isinstance(v, str) and v.strip().isascii() and v.strip().isdigit():
        v = int(v.strip()[:20])
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if type(v) is not int or not 1 <= v < 2 ** 63:
        raise Refused("limit must be a whole number, 1 or more. For no limit use action=unlimited.")
    return v


def set_limit(butler_id: str, name: str, cap: "int | None", note: "str | None" = None, by: str = "butler") -> dict:
    """Create or resize a lock; None: no limit, the name and its note kept. Works on live holders and waiters."""
    from bridge import butler
    name = clean(name)
    cap = None if cap is None else _count(cap)
    # A guest's device, or the agent of the Butler it made: both are answered with here_only on.
    here = bool(butler._here.get() and butler._stays_here({"id": butler_id}))  # noqa: SLF001
    with _tx() as (c, after):
        old = c.execute("SELECT * FROM butler_locks WHERE butler=? AND name=?", (butler_id, name)).fetchone()
        kept = note is None
        note = " ".join(str(note).split())[:300] if note is not None else (old["note"] if old else "")
        now = time.time()
        c.execute("INSERT INTO butler_locks(butler,name,cap,note,by,created,updated) VALUES(?,?,?,?,?,?,?) "
                  "ON CONFLICT(butler,name) DO UPDATE SET cap=excluded.cap, note=excluded.note, by=excluded.by, "
                  "updated=excluded.updated", (butler_id, name, cap, note, by, now, now))
        was = old["cap"] if old else None
        if was != cap:
            _event(c, after, butler_id, name, "limit", **{"from": was, "to": cap, "by": by})
            _promote(c, after, butler_id, name)
            if was is None:
                after.append(lambda: _spawn(_announce, butler_id, name, cap, note, here, kept))
    return next(r for r in view(butler_id)["locks"] if r["name"] == name)


def remove(butler_id: str, name: str, by: str = "butler") -> bool:
    """Forget a lock. Same as unlimited for who waits: they all go."""
    name = clean(name)
    with _tx() as (c, after):
        if not c.execute("DELETE FROM butler_locks WHERE butler=? AND name=?", (butler_id, name)).rowcount:
            return False
        _event(c, after, butler_id, name, "removed", by=by)
        _promote(c, after, butler_id, name)
    return True


def view(butler_id: str, events: int = 50) -> dict:
    """Everything a board needs: {locks: [{name, limit, note, by, updated, used, over, held, waiting}], events,
    unenforced}. Newest event first. Each change publishes the Butler's board topic (butler._publish)."""
    from bridge import butler, butler_locks_node
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("BEGIN")      # one moment: a slot is never in both lists or neither
        conf = [dict(r) for r in c.execute("SELECT * FROM butler_locks WHERE butler=? ORDER BY name", (butler_id,))]
        slots = [dict(r) for r in c.execute("SELECT * FROM butler_lock_slots WHERE butler=? ORDER BY id", (butler_id,))]
        evs = [dict(r) for r in c.execute("SELECT * FROM butler_lock_events WHERE butler=? ORDER BY id DESC LIMIT ?",
                                          (butler_id, max(0, int(events))))]
        gone = [dict(r) for r in c.execute("SELECT * FROM butler_lock_events WHERE butler=? AND event='lost' AND at>? "
                                           "ORDER BY id DESC LIMIT 20", (butler_id, time.time() - LOST_SHOWN_S))]
        c.execute("COMMIT")
    names = {t["id"]: t for t in butler.tasks(butler_id, history=True)} if slots or evs or gone else {}

    def who(d: dict) -> dict:
        t = names.get(d.get("task")) or {}
        node = d.get("node") or ""
        return {"session": d.get("session"), "task": d.get("task"), "seq": t.get("seq"), "title": t.get("title") or "",
                "kind": d.get("kind"), "key": d.get("key") or "", "label": d.get("label") or "", "node": node,
                "node_name": butler._node_name(node) if node else ""}  # noqa: SLF001
    out = {n["name"]: {"name": n["name"], "limit": n["cap"], "note": n["note"], "by": n["by"], "updated": n["updated"],
                       "held": [], "waiting": []} for n in conf}
    for r in slots:
        lk = out.setdefault(r["name"], {"name": r["name"], "limit": None, "note": "", "by": None, "updated": None,
                                        "held": [], "waiting": []})
        row = {"id": r["id"], **who(r), "state": r["state"], "since": r["since"], "granted": r["granted"]}
        if r["state"] == "waiting":
            row["asleep"] = bool(r["asleep"])       # it didn't take its slot: skipped until it asks again
            row["position"] = None if r["asleep"] else 1 + sum(not w["asleep"] for w in lk["waiting"])
            lk["waiting"].append(row)
        else:
            row["unconfirmed"] = bool(r["node"]) and not butler_locks_node.heard(r["node"])
            lk["held"].append(row)
    for e in gone:
        d = json.loads(e["detail"])
        # Until that machine speaks again nobody knows whether it still runs. Then it is counted, or it is over.
        if e["name"] in out and d.get("node") and butler_locks_node.last_heard(d["node"]) <= e["at"]:
            out[e["name"]].setdefault("lost", []).append({**who(d), "id": e["id"], "at": e["at"], "why": d.get("why") or ""})
    for lk in out.values():
        lk["used"] = len(lk["held"])
        lk["over"] = max(0, lk["used"] - lk["limit"]) if lk["limit"] is not None else 0
    return {"locks": sorted(out.values(), key=lambda r: r["name"]),
            "events": [{"id": e["id"], "name": e["name"], "event": e["event"], "at": e["at"],
                        **(d := json.loads(e["detail"])), **(who(d) if d.get("session") else {})} for e in evs],
            "unenforced": butler_locks_node.unenforced(butler_id)}


def _who(r: dict) -> str:
    out = f"#{r['seq']} {r['title']}" if r["seq"] else "the Butler" if not r["task"] else "a removed task"
    out += f" on {r['node_name']}" if r["node_name"] else ""
    out += f" ({r['label']})" if r["label"] else ""
    return out + (", offered" if r.get("state") == "offered" else "") + (", that machine isn't answering" if r.get("unconfirmed") else "")


def describe(v: dict) -> str:
    lines = []
    for lk in v["locks"]:
        n = lk["limit"]
        lines.append(f"{lk['name']}: " + ("no limit" if n is None else f"{lk['used']} of {n} in use")
                     + (f", {lk['over']} over since it was lowered, they finish first" if lk["over"] else "")
                     + (f". {lk['note']}" if lk["note"] else ""))
        lines += [f"  in use: {_who(r)}" for r in lk["held"]]
        lines += [f"  given up, may still run: {_who(r)}, {r['why']}" for r in lk.get("lost") or []]
        lines += [f"  {'not in line until it asks again' if r['asleep'] else 'waiting ' + str(r['position'])}: {_who(r)}"
                  for r in lk["waiting"]]
    lines = lines or ["No locks: nothing is limited."]
    for u in v["unenforced"]:
        lines.append(f"NOT enforced for {', '.join('#' + str(n) for n in u['tasks'])} on {u['name']}: {u['why']}")
    return "\n".join(lines)


_BOARD = ("id", "session", "task", "seq", "title", "kind", "label", "node_name", "state", "since", "granted", "unconfirmed",
          "position", "asleep", "at", "why")


def board(butler_id: str) -> "dict | None":
    """The limits in force for the Butler's board, or None with none set, which costs one indexed read:
    {locks: [{name, limit, note, used, over, held, waiting, lost}], unenforced}."""
    if not brief(butler_id):
        return None
    v = view(butler_id, events=0)
    return {"locks": [{**{k: lk[k] for k in ("name", "limit", "note", "used", "over")},
                       **{part: [{k: r[k] for k in _BOARD if k in r} for r in lk.get(part) or []]
                          for part in ("held", "waiting", "lost")}} for lk in v["locks"] if lk["limit"] is not None],
            "unenforced": v["unenforced"]}


def status(butler_id: str) -> str:
    """The same for butler_status. Empty with no limit set."""
    b = board(butler_id)
    return describe(b) if b else ""


def butler_tool(s: dict, a: dict) -> str:
    """butler_locks. The caller checked that `s` is a Butler."""
    act = str(a.get("action") or "list")
    if act == "list":
        return describe(view(s["id"]))
    if act == "set":
        if a.get("limit") is None:
            raise Refused("Give limit, a whole number. For no limit use action=unlimited.")
        lk = set_limit(s["id"], a.get("name"), _count(a["limit"]), a.get("note"))
    elif act == "unlimited":
        lk = set_limit(s["id"], a.get("name"), None, a.get("note"))
    elif act == "remove":
        gone = remove(s["id"], a.get("name"))
        return f"Removed {clean(a.get('name'))}: no limit now, whoever waited goes on." if gone else \
            f"No lock is called {clean(a.get('name'))}."
    else:
        raise Refused("action must be list, set, unlimited or remove.")
    v = view(s["id"])
    return describe({**v, "locks": [r for r in v["locks"] if r["name"] == lk["name"]]}) + (
        "\nTasks in a turn now were told, new ones are told when they start. " + (
            "run_checks keeps to it by itself. A test command an agent runs in its own shell is only limited when it asks."
            if lk["name"] == TESTS else "It holds for agents that ask: a name like api:… is an agreement between them, not a "
            "block on the network.") if lk["limit"] is not None else "")


def post(butler_id: str, body: dict) -> dict:
    """POST butler/locks, for the board: {name, limit: n | null, note} or {name, remove: true}. The new view."""
    if body.get("remove") is True:
        remove(butler_id, body.get("name"), by="you")
    elif "limit" in body:
        set_limit(butler_id, body.get("name"), body["limit"], body.get("note"), by="you")
    else:
        raise Refused("Give limit (null for none) or remove.")
    return view(butler_id)


# ------- an agent's side --------------------------------------------------------------------------

def _guests(butler_id: str) -> bool:
    """Whether names and notes on this Butler's limits may be a guest's words, which go to no other machine
    (butler._stays_here): nothing kept says which of them the owner wrote. A task there hears of `tests`,
    which is Mystical's own name, and of a lock it asked for itself."""
    from bridge import butler
    return bool(butler._stays_here({"id": butler_id}))  # noqa: SLF001


def brief(butler_id: str, away: bool = False) -> str:
    """The limits in force, for a new task's first prompt. Empty when there are none. `away`: it runs on
    another machine."""
    with closing(store._connect()) as c:  # noqa: SLF001
        rows = c.execute("SELECT name, cap, note FROM butler_locks WHERE butler=? AND cap IS NOT NULL ORDER BY name",
                         (butler_id,)).fetchall()
    if away and _guests(butler_id):
        rows = [{**dict(r), "note": ""} for r in rows if r["name"] == TESTS]
    return "\nLocks set now: " + "; ".join(f"{r['name']}, {r['cap']} at a time{' (' + r['note'] + ')' if r['note'] else ''}"
                                          for r in rows) + "." if rows else ""


def waiting_for(sid: str) -> "str | None":
    """The lock this chat ended its turn to wait for, for its Butler's board."""
    try:
        r = _rows("session=? AND kind='manual' AND state!='held' AND asleep=0", (sid,))
    except Exception:  # noqa: BLE001 — a DB from before locks
        return None
    return r[0]["name"] if r else None


def waiting() -> dict:
    """{chat id: lock} for every chat that waits for one: the same rule as waiting_for, for the status map."""
    try:
        return {r["session"]: r["name"] for r in reversed(_rows("kind='manual' AND state!='held' AND asleep=0"))}
    except Exception:  # noqa: BLE001 — a DB from before locks
        return {}


def _mine(s: dict) -> str:
    t = owner(s)
    if t is None:
        raise Refused("This chat isn't a Butler's task, so no Butler's lock applies to it.")
    from bridge import butler, runner
    fixed = butler._elsewhere(t, runner.live_job(s["id"])) and _guests(t["butler"])  # noqa: SLF001
    lines = []
    for lk in view(t["butler"], events=0)["locks"]:
        own = [f"you {'hold' if r['state'] == 'held' else 'are offered' if r['state'] == 'offered' else 'wait for'} it"
               + (f" (key {r['key']})" if r["key"] and r["kind"] == "manual" else " (run_checks)" if r["kind"] == "check" else "")
               for r in (*lk["held"], *lk["waiting"]) if r["session"] == s["id"]]
        if lk["limit"] is None and not own or fixed and not own and lk["name"] != TESTS:
            continue
        lines.append(f"{lk['name']}: " + ("no limit" if lk["limit"] is None else
                                         f"{lk['used']} of {lk['limit']} in use, {len(lk['waiting'])} waiting")
                     + (f". {lk['note']}" if lk["note"] and not fixed else "") + (f". Now {', '.join(own)}" if own else ""))
    return "\n".join(lines) or "Nothing is limited now. A limit can come later: look again before such an operation."


def tool(s: dict, a: dict) -> str:
    """use_lock, for a Butler's task. `s` is the caller's own session, from its token."""
    act = str(a.get("action") or "")
    if act == "list":
        return _mine(s)
    if act not in ("acquire", "release", "cancel"):
        raise Refused("action must be list, acquire, release or cancel.")
    name, key = clean(a.get("name")), str(a.get("key") or "")
    if act != "acquire":
        was = release(s, name, key, only_waiting=act == "cancel")
        if act == "cancel" and was == "held":
            raise Refused(f"You hold {name}, you don't wait for it. Use action=release once the operation is over.")
        return {None: f"You have no slot of {name}: nothing to give back.", "held": f"Released {name}.",
                "offered": f"Gave up the slot of {name} you were offered."}.get(was, f"You left the line for {name}.")
    try:
        wait = float(a["wait_seconds"]) if a.get("wait_seconds") is not None else WAIT_MAX_S
    except (TypeError, ValueError):
        raise Refused("wait_seconds must be a number.") from None
    r = acquire(s, name, key, a.get("what") or "", wait if wait == wait else 0)
    if r is None:
        return f"NOT acquired: your place in line for {name} was cancelled. Don't run the operation."
    if r["state"] == "held":
        return (f"You hold {name}. Run that one operation now, in this turn, and call release right after, also when it "
                "fails. Ending your turn gives it back.")
    ahead = len(_rows("butler=? AND name=? AND state='waiting' AND asleep=0 AND id<?", (r["butler"], name, r["id"])))
    others = [x["name"] for x in _rows("session=? AND kind='manual' AND state='held'", (s["id"],))]
    return (f"NOT acquired yet: {name} is full and you are number {ahead + 1} in line. Don't run the operation. Do other work "
            "and call acquire again later, or end your turn: you keep your place and a message wakes you when it's your "
            "turn. Use cancel if you don't need it any more."
            + (f" You still hold {', '.join(others)}: release what you aren't using, so nobody waits on you while you wait."
               if others else ""))
