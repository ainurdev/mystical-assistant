"""A Butler's named locks (bridge/butler_locks.py), through the gateway its agents really call."""
import os
import subprocess
import threading
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, butler_locks as locks, gateway, multi_api, queue_manager, recovery, runner, store
from tests.test_spinoffs import CHAT, world  # noqa: F401 — fixtures


class Turn:
    """A turn whose agent is up, as runner keeps it."""

    def __init__(self, sid):
        self.id, self.store_session_id, self.chat_id = f"j{os.urandom(5).hex()}", sid, CHAT
        self.status, self.exited, self.interrupted, self.pending = "running", threading.Event(), False, []
        self.started, self.steered, self.last_at, self.bg_tasks = time.time(), [], time.time(), {}
        runner._jobs[self.id] = self

    def end(self, status="done", resumed=False):
        self.status = status
        self.exited.set()
        butler.turn_ended(self, resumed)


@pytest.fixture
def w(world, monkeypatch):  # noqa: F811
    """Two Butlers on /shop. w.agent() is a task of the first, in a turn, with its own gateway token."""
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(runner, "bridge_status", lambda chat_id: {})
    monkeypatch.setattr(butler, "queue_follow", lambda *a: None)
    monkeypatch.setattr(locks, "_blocked", {})
    before, sent = set(threading.enumerate()), []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: sent.append((sid, kw["text"])) or "q")
    monkeypatch.setattr(runner, "steer", lambda sid, text, *a, **kw: runner.live_job(sid).steered.append(text) or True)

    def wipe():
        with closing(store._connect()) as c:
            for t in ("butler_tasks", "butler_attempts", "butler_locks", "butler_lock_slots", "butler_lock_events"):
                c.execute(f"DELETE FROM {t}")
    wipe()

    def boss():
        s = store.create_session(CHAT, "/shop", cwd=world.shop)
        butler.elevate(s)
        return store.get_session(s["id"])
    n = [0]

    def agent(of=None, turn=True, node=None):
        n[0] += 1
        s = store.create_session(CHAT, "/shop", cwd=world.shop, origin="butler")
        with closing(store._connect()) as c:
            c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,node,created,updated) "
                      "VALUES(?,?,?,?,'running',?,?,1,1)", (f"t{s['id']}", (of or out.b)["id"], n[0], f"Task {n[0]}", s["id"], node))
        a = SimpleNamespace(s=s, sid=s["id"], tid=f"t{s['id']}", seq=n[0], tok=gateway.issue(s["id"]),
                            job=Turn(s["id"]) if turn else None)
        a.use = lambda action, name=None, wait=0, **kw: use(a.tok, "use_lock", action=action, name=name, wait_seconds=wait, **kw)
        return a
    out = SimpleNamespace(b=boss(), boss=boss, agent=agent, sent=sent, world=world)
    out.tok = gateway.issue(out.b["id"])
    out.lock = lambda **kw: use(out.tok, "butler_locks", **kw)
    yield out
    wipe()
    locks._schedule()
    drain(before)
    # Only that no late thread took a slot after the wipe. What a check left is for `k` and `far` to ask, before it.
    assert locks._rows() == [], "a thread took a slot after the wipe"


def drain(before, secs=20):
    """Wait for every thread the test started. One that outlives it runs on without the test's patches, and on
    a database that is gone once the session ends. The journal's worker is the process's own and stays."""
    end = time.monotonic() + secs
    while left := [t for t in threading.enumerate() if t not in before and t is not runner._journal_thread]:
        assert time.monotonic() < end, f"still running after the test: {left}"
        for t in left:
            if isinstance(t, threading.Timer):
                t.cancel()                          # recovery.recover's, 30 s ahead
        left[0].join(0.2)


def use(tok, tool_name, /, **args):
    got, code = gateway.handle(tok, "tools/call", {"name": tool_name, "arguments": {k: v for k, v in args.items() if v is not None}})
    assert code == 200, got
    return ("ERROR " if got.get("isError") else "") + got["content"][0]["text"]


def held(w, name="tests"):
    return [r["session"] for r in next((k for k in locks.view(w.b["id"])["locks"] if k["name"] == name), {"held": []})["held"]
            if r["state"] == "held"]


def until(cond, secs=60):
    end = time.monotonic() + secs
    while not cond():
        assert time.monotonic() < end, "it never happened"
        time.sleep(0.01)


def later(fn, *a, **kw):
    """fn on a thread: .out once it returned."""
    r = SimpleNamespace(out=None)

    def run():
        try:
            r.out = fn(*a, **kw)
        except Exception as e:  # noqa: BLE001
            r.out = e
    r.t = threading.Thread(target=run, daemon=True)
    r.t.start()
    return r


# --- who sees what ---------------------------------------------------------------------

def test_only_a_butler_sets_limits_and_only_its_tasks_take_slots(w):
    a = w.agent()
    names = lambda tok: {t["name"] for t in gateway.handle(tok, "tools/list", {})[0]["tools"]}  # noqa: E731
    assert "butler_locks" in names(w.tok) and "use_lock" not in names(w.tok)
    assert "use_lock" in names(a.tok) and "butler_locks" not in names(a.tok)
    plain = store.create_session(CHAT, "/shop", cwd=w.world.shop)
    assert not {"use_lock", "butler_locks"} & names(gateway.issue(plain["id"]))
    # A task can't widen a policy, by the tool, by its Butler's id, or through call_tool.
    assert "isn't available" in use(a.tok, "butler_locks", action="set", name="tests", limit=99)
    assert "isn't available" in use(a.tok, "call_tool", server="mystical", tool="butler_locks", arguments={"action": "remove"})
    assert locks.view(w.b["id"])["locks"] == []
    # A helper of a task is under the task's Butler, as itself.
    h = store.create_session(CHAT, "/shop", cwd=w.world.shop)
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (a.sid, h["id"]))
    tok = gateway.issue(h["id"])
    assert "use_lock" in names(tok)
    Turn(h["id"])
    w.lock(action="set", name="tests", limit=1)
    assert use(tok, "use_lock", action="acquire", name="tests").startswith("You hold tests")
    assert held(w) == [h["id"]]


def test_a_task_cant_name_or_free_another_holder(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    for extra in ({}, {"session": a.sid}, {"session_id": a.sid, "task": a.tid, "holder": a.sid}):
        assert b.use("release", "tests", **extra).startswith("You have no slot")
    assert held(w) == [a.sid]
    assert b.use("acquire", "tests", session=a.sid).startswith("NOT acquired yet")


def test_a_task_is_told_how_and_the_limits_in_force(w):
    assert "use_lock" in butler.CHILD_NOTE and "butler_locks" in butler.NOTE and locks.brief(w.b["id"]) == ""
    w.lock(action="set", name="API: Example.com", limit=3, note="any call to its API")
    assert locks.brief(w.b["id"]) == "\nLocks set now: api:example.com, 3 at a time (any call to its API)."


# --- counting ----------------------------------------------------------------------------

def test_no_limit_means_no_limit_and_names_and_slots_have_no_cap(w):
    agents = [w.agent() for _ in range(30)]
    assert all(a.use("acquire", "tests").startswith("You hold tests") for a in agents)
    assert len(held(w)) == 30
    for i in range(300):
        locks.set_limit(w.b["id"], f"name-{i}", 10_000 + i)
    v = locks.view(w.b["id"])
    assert len(v["locks"]) == 301 and butler.MAX_RUNNING == 6
    for bad in (0, -1, 1.5, "two", True, None, 2 ** 63):
        assert w.lock(action="set", name="tests", limit=bad).startswith("ERROR"), bad
    assert next(k for k in locks.view(w.b["id"])["locks"] if k["name"] == "tests")["limit"] is None


def test_contenders_never_pass_the_limit_and_all_get_through(w):
    """20 agents at once on real threads through the gateway, 3 slots: at most 3 inside, everyone once."""
    w.lock(action="set", name="tests", limit=3)
    agents, inside, peak, order, guard = [w.agent() for _ in range(20)], [0], [0], [], threading.Lock()

    def work(a):
        got = a.use("acquire", "tests", wait=30)
        assert got.startswith("You hold"), got
        with guard:
            inside[0] += 1
            peak[0] = max(peak[0], inside[0])
        time.sleep(0.01)
        with guard:
            inside[0] -= 1
            order.append(a.sid)
        a.use("release", "tests")
    ts = [later(work, a) for a in agents]
    for t in ts:
        t.t.join(30)
        assert not t.t.is_alive() and t.out is None, t.out
    assert 1 <= peak[0] <= 3 and len(set(order)) == 20 and held(w) == []


def test_two_locks_and_two_butlers_dont_touch_each_other(w):
    other = w.boss()
    a, b, c = w.agent(), w.agent(), w.agent(of=other)
    w.lock(action="set", name="tests", limit=1)
    w.lock(action="set", name="api:example.com", limit=1)
    locks.set_limit(other["id"], "tests", 1)
    assert a.use("acquire", "tests").startswith("You hold")
    assert b.use("acquire", "tests").startswith("NOT")
    assert b.use("acquire", "API:example.com ").startswith("You hold api:example.com")
    assert c.use("acquire", "tests").startswith("You hold")
    assert "tests: 1 of 1 in use, 1 waiting" in b.use("list") and "Now you hold it" in b.use("list")
    assert "still hold api:example.com" in b.use("acquire", "tests")


def test_asking_twice_is_one_slot_and_a_key_makes_another(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=2)
    for _ in range(3):
        assert a.use("acquire", "tests").startswith("You hold")
    assert held(w) == [a.sid]
    assert a.use("acquire", "tests", key="e2e").startswith("You hold")
    for _ in range(3):
        assert "number 1 in line" in b.use("acquire", "tests")
    assert a.use("release", "tests") == "Released tests."
    assert a.use("release", "tests").startswith("You have no slot")
    assert held(w) == [a.sid]          # the e2e one


# --- the line ------------------------------------------------------------------------------

def test_first_come_first_served_and_nobody_passes_a_waiter(w):
    a, *rest = [w.agent() for _ in range(4)]
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    calls = []
    for i, r in enumerate(rest):
        calls.append(later(r.use, "acquire", "tests", 20))
        until(lambda: len(locks._rows("state='waiting'")) == i + 1)
    a.use("release", "tests")
    assert a.use("acquire", "tests").startswith("NOT acquired yet")       # it can't barge back in
    for i, r in enumerate(rest):
        until(lambda: calls[i].out)
        assert calls[i].out.startswith("You hold") and held(w) == [r.sid]
        assert all(c.out is None for c in calls[i + 1:])
        r.use("release", "tests")


def test_a_waiter_can_cancel_also_from_a_second_call(w):
    a, b, c = w.agent(), w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    call = later(b.use, "acquire", "tests", 20)
    until(lambda: locks._rows("state='waiting'"))
    assert "number 2" in c.use("acquire", "tests")
    assert b.use("cancel", "tests").startswith("You left the line")
    until(lambda: call.out)
    assert call.out.startswith("NOT acquired: your place in line")
    assert "number 1" in c.use("acquire", "tests")
    assert a.use("cancel", "tests").startswith("ERROR You hold tests")     # holding isn't waiting
    assert held(w) == [a.sid]


def test_an_agent_that_ended_its_turn_is_woken_once_and_a_slot_it_doesnt_take_moves_on(w):
    a, b, c = w.agent(), w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    b.use("acquire", "tests")
    c.use("acquire", "tests")
    b.job.end()                        # it keeps its place
    t = butler.task(b.tid)
    assert butler._live(t, b.s, {}, None) == ("waiting", "waiting for the lock tests")
    a.job.end()                        # and this one's slot goes back by itself
    until(lambda: w.sent)
    assert [s for s, _ in w.sent] == [b.sid] and "action=acquire, name=tests" in w.sent[0][1]
    assert held(w) == [] and "number 1" in c.use("acquire", "tests")       # offered to b: it counts
    # b never comes. Its offer lapses, c gets its turn (told in its running turn), b keeps its place.
    locks.sweep(time.time() + locks.OFFER_S + 1)
    until(lambda: c.job.steered)
    assert c.use("acquire", "tests").startswith("You hold")
    d = w.agent()
    d.use("acquire", "tests")
    b.job = Turn(b.sid)
    assert "number 1" in b.use("acquire", "tests")       # ahead of d, who came later
    c.use("release", "tests")
    until(lambda: b.job.steered)
    assert b.use("acquire", "tests").startswith("You hold")
    assert [e["event"] for e in locks.view(w.b["id"])["events"]][:3] == ["acquired", "offered", "released"]


# --- changing a limit --------------------------------------------------------------------------

def test_lowering_drains_raising_and_removing_let_waiters_in(w):
    a, b, c, d, e = [w.agent() for _ in range(5)]
    w.lock(action="set", name="tests", limit=3)
    for x in (a, b, c):
        x.use("acquire", "tests")
    assert "2 over since it was lowered" in w.lock(action="set", name="tests", limit=1)
    assert len(held(w)) == 3
    call = later(d.use, "acquire", "tests", 20)
    until(lambda: locks._rows("state='waiting'"))
    a.use("release", "tests")
    b.use("release", "tests")
    time.sleep(0.05)
    assert held(w) == [c.sid] and call.out is None        # drained to 1, still full
    w.lock(action="set", name="tests", limit=2)
    until(lambda: call.out)
    assert sorted(held(w)) == sorted([c.sid, d.sid])
    call = later(e.use, "acquire", "tests", 20)
    until(lambda: locks._rows("state='waiting'"))
    assert w.lock(action="remove", name="tests").startswith("Removed tests")
    until(lambda: call.out)
    assert call.out.startswith("You hold")
    # Back to a limit: the three busy ones count at once. Unlimited lets the next in.
    w.lock(action="set", name="tests", limit=1)
    assert a.use("acquire", "tests").startswith("NOT")
    assert "no limit" in w.lock(action="unlimited", name="tests")
    assert a.use("acquire", "tests").startswith("You hold")


def test_a_limit_set_mid_task_reaches_the_turns_running_now(w):
    a, b, idle = w.agent(), w.agent(), w.agent(turn=False)
    a.use("acquire", "api:example.com")
    b.job.pending = [{"kind": "question"}]           # it can't read it: it waits on you
    w.lock(action="set", name="api:example.com", limit=1, note="GET /orders")
    until(lambda: a.job.steered)
    assert "limited `api:example.com` to 1" in a.job.steered[0] and "Only if your task does exactly that" in a.job.steered[0]
    assert b.use("acquire", "api:example.com").startswith("NOT")     # a was busy before there was a limit
    w.lock(action="set", name="api:example.com", limit=2)            # a resize isn't news to them
    time.sleep(0.05)
    assert len(a.job.steered) == 1 and b.job.steered[1:] == [] and not w.sent and idle.job is None


# --- holders that go away -----------------------------------------------------------------------

@pytest.mark.parametrize("how", ["done", "error", "interrupted"])
def test_a_turn_that_ends_gives_its_slot_back(w, how):
    a, b, c = w.agent(), w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    b.use("acquire", "tests")
    call = later(c.use, "acquire", "tests", 20)
    until(lambda: len(locks._rows("state='waiting'")) == 2)
    b.job.interrupted = how == "interrupted"
    b.job.end("error" if how == "error" else "done")
    a.job.interrupted = how == "interrupted"
    a.job.end("error" if how == "error" else "done")
    if how == "done":                  # b waits for its turn between turns, and is ahead
        until(lambda: w.sent)
        assert call.out is None
        b.job = Turn(b.sid)
        b.use("cancel", "tests")
    until(lambda: call.out)
    assert held(w) == [c.sid]
    # A late call of the turn that ended takes nothing.
    assert a.use("acquire", "tests").startswith("ERROR No turn is running")


def test_a_turn_carried_on_under_a_new_job_keeps_its_slot(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    first, a.job.status = a.job, "error"
    first.exited.set()
    nxt = Turn(a.sid)
    butler.turn_ended(first, True)
    assert held(w) == [a.sid]
    butler.turn_ended(first, False)              # a second word on the old turn takes nothing from the new one
    assert held(w) == [a.sid] and b.use("acquire", "tests").startswith("NOT")
    nxt.end()
    assert held(w) == []


def test_closing_or_retrying_a_task_takes_it_out_of_line(w, monkeypatch):
    monkeypatch.setattr(butler, "pump", lambda b: 0)
    a, b, c = w.agent(), w.agent(turn=True), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    b.use("acquire", "tests")
    c.use("acquire", "tests")
    b.job.end()
    butler.update(w.b, str(b.seq), "cancelled")
    assert "number 1" in c.use("acquire", "tests")
    # A retry gets a new session. The old one's turn, still up, is under the same limit.
    butler.update(w.b, str(a.seq), "failed")
    butler.update(w.b, str(a.seq), "queued")
    assert held(w) == [a.sid] and a.use("release", "tests") == "Released tests."


def test_a_restart_frees_what_died_and_keeps_what_was_carried_on(w, monkeypatch):
    a, b, c = w.agent(), w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=2)
    a.use("acquire", "tests")
    b.use("acquire", "tests")
    c.use("acquire", "tests")
    # The bridge died: no job of it is left, and a's turn is carried on.
    monkeypatch.setattr(locks, "_BOOT", "next-process")
    runner._jobs.clear()
    d = w.agent()
    d.use("acquire", "tests")
    assert len(held(w)) == 2           # until boot() looked, the old slots count: never over the limit
    a.job = Turn(a.sid)
    monkeypatch.setattr(recovery.store, "claim_orphaned_turns", lambda: [])
    recovery.recover(run=lambda *a, **k: None, notify=lambda *a, **k: None)
    assert held(w) == [a.sid]
    until(lambda: w.sent)
    assert w.sent[0][0] == c.sid       # it was waiting before the restart, ahead of d
    a.job.end()
    assert held(w) == []


def test_a_hook_that_never_ran_leaks_nothing(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    a.job.exited.set()
    a.job.status = "done"              # no turn_ended
    assert b.use("acquire", "tests").startswith("You hold")


# --- a check's slot -------------------------------------------------------------------------------

def _sleeper(secs="60"):
    return lambda: subprocess.Popen(["sleep", secs], start_new_session=True)


def test_a_check_holds_its_slot_for_its_process_whatever_the_turn_does(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    states = []
    slot = locks.check_slot(a.sid, "c1", label="pytest")
    with slot:
        p = slot.launch(_sleeper())
        a.job.end()
        assert slot.enforced and [r["pid"] for r in locks._rows("key='c1'")] == [p.pid]
        assert not locks.cancel_check("c1")       # it runs: end the process instead
        wait = later(locks.check_slot, b.sid, "c2", on_state=states.append)
        until(lambda: states)
        b.job.end()                               # the turn that asked ends: the check still waits
        assert wait.out is None
        p.kill()
        p.wait()
    until(lambda: wait.out)
    assert states == ["waiting"] and [r["key"] for r in locks._rows("state='held'")] == ["c2"]
    wait.out.release()
    wait.out.release()
    assert locks._rows() == []


def test_a_check_cancelled_before_launch_never_starts(w):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    one = locks.check_slot(a.sid, "c1")
    wait = later(locks.check_slot, b.sid, "c2")
    until(lambda: locks._rows("state='waiting'"))
    assert locks.cancel_check("c2")
    until(lambda: wait.out)
    assert isinstance(wait.out, locks.Cancelled)
    # Granted and not launched yet: still in time.
    started = []
    assert locks.cancel_check("c1")
    with pytest.raises(locks.Cancelled):
        one.launch(lambda: started.append(1))
    assert not started and locks._rows() == []
    # A launch that fails gives the slot back.
    with pytest.raises(FileNotFoundError):
        with locks.check_slot(a.sid, "c3") as s:
            s.launch(lambda: subprocess.Popen(["/no/such/binary"]))
    assert locks._rows() == []
    wait = later(locks.check_slot, b.sid, "c4")
    until(lambda: wait.out)
    butler.update(w.b, str(b.seq), "cancelled")          # in use: it ends with its process
    assert locks._rows()[0]["key"] == "c4"


def test_a_check_takes_over_the_slot_its_agent_took_for_it(w):
    a = w.agent()
    w.lock(action="set", name="tests", limit=1)
    a.use("acquire", "tests")
    with locks.check_slot(a.sid, "c1"):                  # not a wait on itself
        a.job.end()
        assert held(w) == [a.sid]
    assert held(w) == []


def test_a_chat_no_butler_owns_runs_its_checks_unlimited(w):
    locks.set_limit(w.b["id"], "tests", 1)
    plain = store.create_session(CHAT, "/shop", cwd=w.world.shop)
    with locks.check_slot(plain["id"], "p1") as slot:
        p = slot.launch(_sleeper("0"))
        assert not slot.enforced and p.wait() == 0
    with locks.check_slot(w.b["id"], "own"):             # a Butler's own check counts
        assert held(w) == [w.b["id"]]


def test_a_check_that_survived_a_restart_keeps_its_slot_until_it_ends(w, monkeypatch):
    a, b = w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=2)
    live, dead = locks.check_slot(a.sid, "live"), locks.check_slot(a.sid, "dead")
    p, q = live.launch(_sleeper()), dead.launch(_sleeper())
    q.kill()
    q.wait()
    gone = later(locks.check_slot, b.sid, "queued")
    until(lambda: locks._rows("state='waiting'"))
    monkeypatch.setattr(locks, "_BOOT", "next-process")
    monkeypatch.setattr(locks, "_blocked", {})
    locks.boot()
    assert [r["key"] for r in locks._rows()] == ["live"]          # whoever waited died with the bridge
    until(lambda: gone.out)
    with closing(store._connect()) as c:                           # a later process with its pid isn't it
        c.execute("UPDATE butler_lock_slots SET pid_start='another' WHERE key='live'")
    assert not locks._running(locks._rows()[0])
    with closing(store._connect()) as c:
        c.execute("UPDATE butler_lock_slots SET pid_start=? WHERE key='live'", (locks._born(p.pid),))
    locks.sweep()
    assert len(locks._rows()) == 1
    p.kill()
    p.wait()
    locks.sweep()
    assert locks._rows() == []


# --- the board ---------------------------------------------------------------------------------------

def test_the_board_reads_and_sets_locks(w, monkeypatch):
    seen = []
    monkeypatch.setattr(butler, "_publish", seen.append)
    a, b = w.agent(), w.agent()
    got, code = multi_api.post("butler/locks", {"session_id": w.b["id"], "name": "tests", "limit": 1}, CHAT)
    assert code == 200 and got["locks"][0]["by"] == "you"
    a.use("acquire", "tests", what="pytest -q")
    b.use("acquire", "tests")
    assert seen and set(seen) == {w.b["id"]}
    v, code = multi_api.get("butler/locks", {"session": [w.b["id"]]}, CHAT)
    (lk,) = v["locks"]
    assert code == 200 and (lk["limit"], lk["used"], lk["over"]) == (1, 1, 0) and v["unenforced"] == []
    assert (lk["held"][0]["seq"], lk["held"][0]["label"], lk["held"][0]["title"]) == (a.seq, "pytest -q", a.s["title"] or f"Task {a.seq}")
    assert lk["waiting"][0]["seq"] == b.seq and lk["waiting"][0]["position"] == 1
    assert [e["event"] for e in v["events"]] == ["queued", "acquired", "limit"] and v["events"][0]["seq"] == b.seq
    assert multi_api.post("butler/locks", {"session_id": w.b["id"], "name": "tests", "limit": 0}, CHAT)[1] == 400
    assert multi_api.post("butler/locks", {"session_id": a.sid, "name": "tests", "limit": 9}, CHAT)[1] == 400
    got, _ = multi_api.post("butler/locks", {"session_id": w.b["id"], "name": "tests", "remove": True}, CHAT)
    assert got["locks"][0]["limit"] is None and got["locks"][0]["waiting"] == []
