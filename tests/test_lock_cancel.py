"""A lock's wake (bridge/butler_locks._wake) races the cancel of the task it is for."""
import threading
import time

import pytest

from bridge import butler, butler_locks as locks, check_waits, queue_manager, recovery, runner, store, wakes
from tests.test_butler_locks import Turn, w, world  # noqa: F401 — fixtures
from tests.test_spinoffs import CHAT


@pytest.fixture
def r(w, monkeypatch, tmp_path):  # noqa: F811
    """a holds the lock; b waits for it between turns; c waits behind b. The queue is the real one, and its turns are
    recorded. r.late holds each wake back until the test calls it."""
    ran, late = [], []

    def run(item):
        if runner.live_job(item.session_id):
            return None
        store.start_turn(item.session_id, f"j{time.time_ns()}", item.prompt, None, sent_by=item.sent_by)
        t = Turn(item.session_id)
        t.events = []
        t.interrupt = lambda: setattr(t, "interrupted", True) or True
        ran.append((item, t))
        return t.id

    def make():
        w.q = queue_manager.PreviewQueue(run_fn=run, interrupt_fn=lambda j: None, persist_path=str(tmp_path / "q.json"))
        monkeypatch.setattr(queue_manager, "_instance", w.q)
    make()
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: w.q.enqueue(sid, **kw))
    monkeypatch.setattr(butler, "pump", lambda b: 0)
    for name, empty in (("checks", {}), ("waits", {}), ("cuts", {}), ("held", {}), ("far", {})):
        monkeypatch.setitem(check_waits._d, name, empty)
    monkeypatch.setattr(check_waits, "_loaded", True, raising=False)
    monkeypatch.setattr(check_waits, "_save", lambda: None)
    real = locks._spawn
    monkeypatch.setattr(locks, "_spawn", lambda fn, *a: late.append((fn, a)) if fn is locks._wake else real(fn, *a))
    w.ran, w.late, w.make = ran, late, make
    w.a, w.t, w.c = w.agent(), w.agent(), w.agent()
    w.lock(action="set", name="tests", limit=1)
    for x in (w.a, w.t, w.c):
        x.use("acquire", "tests")
    w.t.job.end()
    w.c.job.end()

    def go():
        while late:
            fn, a = late.pop(0)
            fn(*a)
    w.go = go
    w.queued = lambda sid: [i["text"] for i in w.q.snapshot(sid)["items"] if i["status"] == "queued"]
    w.cancel = lambda: butler.update(w.b, str(w.t.seq), "cancelled")
    w.events = lambda x: [e["event"] for e in locks.view(w.b["id"])["events"] if e.get("session") == x.sid]

    def next_served():
        go()
        assert [i.session_id for i, _ in ran if i.session_id != w.t.sid] == [w.c.sid]
        assert w.c.use("acquire", "tests").startswith("You hold")
        assert not [x for x in locks._rows() if x["session"] == w.t.sid]
    w.next_served = next_served
    return w


def test_a_fresh_offer_wakes_once_and_is_taken(r):
    r.a.job.end()
    r.go()
    assert [i.session_id for i, _ in r.ran] == [r.t.sid] and r.ran[0][0].sent_by == "mystical:wait"
    assert r.t.use("acquire", "tests").startswith("You hold")


@pytest.mark.parametrize("how", ["cancelled", "failed", "retried"])
def test_a_wake_that_comes_after_its_task_was_closed_says_nothing(r, how):
    r.a.job.end()                       # offered, and the wake is on its way
    if how == "cancelled":
        r.cancel()
    else:
        butler.update(r.b, str(r.t.seq), "failed")
    if how == "retried":
        butler.update(r.b, str(r.t.seq), "queued")
    r.next_served()
    assert "acquired" not in r.events(r.t)


@pytest.mark.parametrize("paused", [True, False])
@pytest.mark.parametrize("how", ["cancelled", "retried"])
def test_a_close_between_the_look_and_the_queue(r, monkeypatch, paused, how):
    """The look said yes, then the task was closed, then the message went in."""
    r.a.job.end()
    if paused:
        r.q.pause(r.t.sid)
    put, once = r.q.enqueue, []

    def enqueue(sid, **kw):
        if sid == r.t.sid and not once:
            once.append(1)
            butler.update(r.b, str(r.t.seq), "cancelled" if how == "cancelled" else "failed")
            if how == "retried":
                butler.update(r.b, str(r.t.seq), "queued")
        return put(sid, **kw)
    monkeypatch.setattr(queue_manager, "enqueue", enqueue)
    r.go()
    assert once and r.queued(r.t.sid) == []
    assert all(t.interrupted for i, t in r.ran if i.session_id == r.t.sid)
    r.next_served()


@pytest.mark.parametrize("restored", [False, True])
def test_a_queued_wake_goes_with_its_task_and_your_prompt_stays(r, restored):
    r.q.pause(r.t.sid)
    r.a.job.end()
    r.go()
    r.q.enqueue(r.t.sid, text="⧖ [mystical] It's your turn for the lock `tests`? Why?", prompt="⧖ [mystical] It's your turn "
                "for the lock `tests`? Why?", images=["/x.png"], model=None, effort=None, permission_mode=None, width=None,
                sel=[], surface="dashboard", chat_id=CHAT, project="/shop")
    assert len(r.queued(r.t.sid)) == 2
    if restored:
        r.make()
    r.cancel()
    left = r.q._q[r.t.sid]["items"]
    assert [i.surface for i in left] == ["dashboard"] and left[0].images == ["/x.png"]
    r.next_served()


def _child(r, answered, monkeypatch):
    """The task's own turn is still up, as the offer comes."""
    job = runner.Job(f"k{time.time_ns()}", CHAT, r.t.sid)
    job.proc, job._write_stdin, job.stops = object(), lambda m: True, []
    job.status = "done" if answered else "running"
    monkeypatch.setattr(job, "interrupt", lambda: job.stops.append(1) or True)
    monkeypatch.setattr(runner, "_kept", lambda j: j is job)
    monkeypatch.setattr(runner, "steer", STEER)
    runner._jobs.pop(r.t.job.id)
    runner._jobs[job.id] = job
    if answered:
        monkeypatch.setattr(runner, "live_job", lambda sid: next(
            (j for j in runner._jobs.values() if j.store_session_id == sid and (j is job or j.status == "running")), None))
    store.start_turn(r.t.sid, job.id, "go", None, sent_by=butler.SENT_BY)
    return job


STEER = runner.steer


@pytest.mark.parametrize("answered", [False, True])
def test_a_steered_wake_that_races_the_cancel_carries_nothing_on(r, monkeypatch, answered):
    job = _child(r, answered, monkeypatch)
    r.a.job.end()
    real, once = runner.steer, []

    def steer(*a, **kw):
        if not once:
            once.append(1)
            r.cancel()
            job.stops.clear()           # what the cancel itself stopped
        return real(*a, **kw)
    monkeypatch.setattr(runner, "steer", steer)
    r.go()
    assert job.events[-1]["type"] == "steer" and job.events[-1]["sent_by"] == "mystical:wait"
    assert job.id not in check_waits.cut(r.t.sid)["kept"] and wakes.over(job) and wakes.still(r.t.sid)
    assert bool(job.stops) is answered              # the follow-up it started in an answered turn is stopped
    assert not [x for x in locks._rows() if x["session"] == r.t.sid]


def test_an_announcement_carries_a_cancelled_attempt_on_no_more_than_a_wake(r, monkeypatch):
    job = _child(r, False, monkeypatch)
    locks._announce(r.b["id"], "api:x", 1, "")
    assert job.events[-1]["sent_by"] == "mystical:lock" and "limited `api:x` to 1" in job.events[-1]["text"]
    real = runner.steer

    def steer(*a, **kw):
        r.cancel()
        return real(*a, **kw)
    monkeypatch.setattr(runner, "steer", steer)
    locks._announce(r.b["id"], "api:y", 1, "")
    assert wakes.over(job) and wakes.still(r.t.sid) and job.id not in check_waits.cut(r.t.sid)["kept"]


def test_the_stopping_turn_gets_no_new_place_and_your_later_turn_does(r):
    r.t.job = Turn(r.t.sid)
    r.t.job.interrupt = lambda: True
    r.t.job.events = []
    r.cancel()
    assert "cancelled" in r.t.use("acquire", "tests") and "cancelled" in r.t.use("acquire", "other")
    assert not [x for x in locks._rows() if x["session"] == r.t.sid]
    r.t.job.end()
    store.start_turn(r.t.sid, f"y{time.time_ns()}", "⧖ carry on after all", None)       # typed at the dashboard: no sender
    r.t.job = Turn(r.t.sid)
    assert r.t.use("acquire", "other").startswith("You hold")
    assert r.t.use("acquire", "tests").startswith("NOT acquired yet")
    r.t.job.end()
    r.a.job.end()
    r.c.job = Turn(r.c.sid)
    r.c.use("cancel", "tests")
    r.go()
    assert r.ran[-1][0].session_id == r.t.sid and not r.ran[-1][1].interrupted      # its new offer is good


@pytest.mark.parametrize("how", ["cancelled", "retried"])
@pytest.mark.parametrize("offered", [False, True])
def test_a_restart_between_the_close_and_the_line_brings_no_old_slot_back(r, monkeypatch, how, offered):
    """The bridge died after the task was closed and before task_over ran."""
    r.q.pause(r.t.sid)
    if offered:
        r.a.job.end()
        r.go()
    with monkeypatch.context() as m:
        m.setattr(locks, "task_over", lambda task: None)
        if how == "cancelled":
            r.cancel()
        else:
            butler.update(r.b, str(r.t.seq), "failed")
            butler.update(r.b, str(r.t.seq), "queued")
    assert [x for x in locks._rows() if x["session"] == r.t.sid]
    monkeypatch.setattr(locks, "_BOOT", "next-process")
    runner._jobs.clear()
    r.late.clear()
    r.make()
    monkeypatch.setattr(recovery.store, "claim_orphaned_turns", lambda: [])
    recovery.recover(run=lambda *a, **k: None, notify=lambda *a, **k: None)
    r.q.resume(r.t.sid)
    r.go()
    assert not [x for x in locks._rows() if x["session"] == r.t.sid] and r.queued(r.t.sid) == []
    assert {i.session_id for i, _ in r.ran} == {r.c.sid}


def test_many_races_leave_neither_a_wake_nor_a_slot(r):
    for n in range(25):
        t = r.agent()
        hold = r.agent()
        r.lock(action="set", name=f"n{n}", limit=1)
        hold.use("acquire", f"n{n}")
        t.use("acquire", f"n{n}")
        t.job.end()
        hold.job.end()
        go = threading.Barrier(2)
        fns = [(lambda: r.go()), (lambda t=t: butler.update(r.b, str(t.seq), "cancelled"))]
        ths = [threading.Thread(target=lambda f=f: (go.wait(), f())) for f in fns]
        [x.start() for x in ths]
        [x.join(10) for x in ths]
        assert not [x for x in locks._rows() if x["session"] == t.sid] and r.queued(t.sid) == []
        assert all(j.interrupted for i, j in r.ran if i.session_id == t.sid)
