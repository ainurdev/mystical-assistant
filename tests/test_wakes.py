"""A cancelled task stays cancelled, whatever it was waiting for (bridge/wakes.py). Its checks: test_check_cancel.py."""
import json
import os
import threading
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, channel, check_waits, council, goals, limits, node_client, node_run, queue_manager, recovery,
                    runner, sender, spinoff_follow, state, store, timed_waits, waits, wakes)
from bridge.dashboard import server as dash
from tests.test_butler import _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_check_cancel import Turn, _cancel, _say, pair, q  # noqa: F401 — fixtures
from tests.test_check_waits import _restart, c, fresh  # noqa: F401 — fixtures
from tests.test_spinoffs import CHAT, runs, world  # noqa: F401 — fixtures

REACH = channel._reach        # the c fixture stubs it
HOUR = 3600
TIMED = [{"kind": "time", "seconds": 60}, {"kind": "pr", "pr": "7"}, {"kind": "run", "run": "123"}, {"kind": "port", "port": 4000}]


@pytest.fixture(autouse=True)
def files(monkeypatch, tmp_path):
    """Every waiting list empty, on disk under tmp. No thread looks at them but the test."""
    for m, name in ((timed_waits, "timed"), (waits, "waits"), (limits, "limits")):
        monkeypatch.setattr(m, "_path", lambda name=name: str(tmp_path / f"{name}.json"))
    monkeypatch.setattr(timed_waits, "_waits", {})
    monkeypatch.setattr(timed_waits, "_loaded", True)
    monkeypatch.setattr(timed_waits, "_ensure_thread", lambda: None)
    monkeypatch.setattr(waits, "_waits", {})
    monkeypatch.setattr(waits, "_loaded", True)
    monkeypatch.setattr(limits, "_pending", {})
    monkeypatch.setattr(limits, "_last_tries", {})
    monkeypatch.setattr(limits, "_timer", None)
    monkeypatch.setattr(limits, "_fire_at", None)
    monkeypatch.setattr(limits, "_reset_epoch", lambda now, slot=None: None)
    monkeypatch.setattr(runner, "_auth_dead", {})
    monkeypatch.setattr(runner, "_agent_auth_dead", {})
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    monkeypatch.setattr(state, "is_running", lambda sid: False)


@pytest.fixture
def w(c, q, monkeypatch):  # noqa: F811
    """The task, its real queue, and a hand on each thing it can wait for."""
    monkeypatch.setattr(butler.threading.Timer, "cancel", lambda self: None, raising=False)
    monkeypatch.setattr(recovery.config, "AUTO_RESUME", True)
    monkeypatch.setattr(recovery.config, "is_owner", lambda chat: True)
    target = store.create_session(CHAT, "/shop", cwd=c.b.world.shop)["id"]
    p = SimpleNamespace(c=c, q=q, s=c.s, sid=c.sid, target=target, resumed=[], on_resume=None)

    def timed(s=c.s, kind=TIMED[0]):
        said = timed_waits.add(s, {**kind, "then": "carry on"})
        return said

    def happens():
        """What every timed wait waits for comes true, and the watcher looks."""
        monkeypatch.setattr(timed_waits, "_done", lambda x: "It happened.")
        timed_waits._tick()

    def session(sid=c.sid, on=target):
        monkeypatch.setattr(waits, "_busy", lambda chat: {on: {"state": "working"}})
        return waits.add(CHAT, sid, on, "merge")

    def target_ends(on=target):
        waits.target_ended(SimpleNamespace(store_session_id=on, status="done", result="ok", texts=[], error_msg=None,
                                           elapsed=1, ask_dismissed=False))

    def run(chat, prompt, imgs, session_id=None, **kw):
        with q.q._lock:             # one turn at a time in a chat, as the run slot has it
            if runner.live_job(session_id) is not None:
                return None
            p.resumed.append(session_id)
            t = q.turn(session_id, kw.get("sent_by"), prompt)
        if p.on_resume:
            p.on_resume()
        return t

    def resets():
        for e in limits._pending.values():
            e["at"] = 0
        limits._fire(run=run, notify=lambda *a, **k: None)
    p.timed, p.happens, p.session, p.target_ends, p.run, p.resets = timed, happens, session, target_ends, run, resets
    p.park = lambda sid=c.sid: limits.defer(sid, CHAT, None, reset_at=time.time() + HOUR)
    monkeypatch.setattr(runner, "start_streaming_job", run)
    return p


# --- what it waits for, when it is cancelled --------------------------------------------------

@pytest.mark.parametrize("kind", TIMED, ids=lambda k: k["kind"])
def test_a_timed_wait_ends_with_its_task(w, kind):
    assert "Waiting for" in w.timed(kind=kind)
    _cancel(w.c)
    assert timed_waits.pending(w.sid) is None
    w.happens()
    assert w.q.ran == [] and w.q.waiting(w.sid) == []


def test_a_wait_on_another_session_ends_and_that_session_is_left_alone(w):
    assert "Waiting on" in w.session()
    theirs = w.q.turn(w.target)
    other = store.create_session(CHAT, "/shop", cwd=w.c.b.world.shop)["id"]
    w.session(other)                       # somebody else waits on it too
    _cancel(w.c)
    assert not waits.waiting(w.sid) and waits.waiting(other) and not theirs.stopped
    w.target_ends()
    assert [i.session_id for i in w.q.ran] == [other]


def test_a_chat_that_waits_on_the_cancelled_one_keeps_waiting(w):
    w.session(w.target, on=w.sid)
    w.timed({**store.get_session(w.target)})
    _cancel(w.c)
    assert waits.waiting(w.target) and timed_waits.pending(w.target)


@pytest.mark.parametrize("server", [False, True])
def test_a_reset_doesnt_bring_it_back_and_brings_back_the_others(w, server):
    w.park()
    if server:
        limits._pending.clear()
        limits.defer_server(w.sid, CHAT, None)
    w.park(w.target)
    _cancel(w.c)
    assert w.sid not in limits._pending and w.target in limits._pending
    w.resets()
    assert w.resumed == [w.target]


def test_a_queued_wake_leaves_the_queue_and_is_kept_as_evidence(w):
    w.timed()
    w.q.q.pause(w.sid)
    w.happens()
    w.session()
    w.target_ends()
    _say(w.q, w.sid, "also rename it")
    assert len(w.q.waiting(w.sid)) == 3
    _cancel(w.c)
    assert w.q.waiting(w.sid) == ["also rename it"]
    kept = check_waits._d["cuts"][w.sid]["waits"]
    assert any("It happened." in k["what"] for k in kept)
    w.q.q.resume(w.sid)
    assert [i.prompt for i in w.q.ran] == ["also rename it"]


def test_the_turn_a_wake_just_started_is_stopped_but_not_one_you_wrote_into(w):
    w.timed()
    w.happens()
    t, = w.q.live.values()
    assert not t.stopped
    _cancel(w.c)
    assert t.stopped


# --- races ----------------------------------------------------------------------------------

def test_a_cancel_between_the_look_and_the_wake(w, monkeypatch):
    """The watcher took the wait off its list, and the cancel comes before it is on the queue."""
    w.timed()
    real = queue_manager.enqueue
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: (_cancel(w.c), real(*a, **k))[1])
    w.happens()
    assert w.q.waiting(w.sid) == [] and all(t.stopped for t in w.q.live.values())


def test_a_cancel_or_a_prompt_while_the_watcher_looks(w, monkeypatch):
    """gh takes seconds: the wait it looks for may be gone, or be another one, when it answers."""
    w.timed()
    monkeypatch.setattr(timed_waits, "_done", lambda x: (_cancel(w.c), "It happened.")[1])
    timed_waits._tick()
    assert w.q.ran == []
    s = store.get_session(w.target)
    w.timed(s)

    def look(x):
        timed_waits.drop(s["id"])
        timed_waits.add(s, {"kind": "time", "seconds": 900, "then": "the new one"})
        return "It happened."
    monkeypatch.setattr(timed_waits, "_done", look)
    timed_waits._tick()
    assert w.q.ran == [] and timed_waits.pending(s["id"])["then"] == "the new one"


def test_a_cancel_while_the_target_ends(w, monkeypatch):
    w.session()
    real, pings = queue_manager.enqueue, []
    monkeypatch.setattr(runner, "notify_woken", lambda *a: pings.append(a))
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: (_cancel(w.c), real(*a, **k))[1])
    w.target_ends()
    assert w.q.waiting(w.sid) == [] and all(t.stopped for t in w.q.live.values()) and pings == []


def test_a_cancel_while_the_reset_resumes_it(w):
    w.park()
    w.on_resume = lambda: _cancel(w.c)
    w.resets()
    assert all(t.stopped for t in w.q.live.values())


def test_many_races_never_leave_a_wake(w, monkeypatch):
    monkeypatch.setattr(timed_waits, "_done", lambda x: "It happened.")
    for n in range(40):
        w.timed()
        w.session()
        w.park()
        gate = threading.Barrier(4)
        go = [threading.Thread(target=lambda f=f: (gate.wait(), f())) for f in
              (timed_waits._tick, w.target_ends, w.resets, lambda: _cancel(w.c))]
        [t.start() for t in go]
        [t.join(5) for t in go]
        assert w.q.waiting(w.sid) == []
        for t in list(w.q.live.values()):
            assert t.stopped, f"round {n}: a wake's turn runs on in a cancelled task"
            w.q.end(t)
        w.q.live.clear()


def test_the_stopping_turn_can_register_no_new_wait(w):
    t = w.q.turn(w.sid, butler.SENT_BY)
    _cancel(w.c)
    assert t.stopped
    assert "cancelled" in w.timed() and timed_waits.pending(w.sid) is None
    assert "cancelled" in w.session() and not waits.waiting(w.sid)


def _ended(w, t, **kw):
    """The runner's view of a turn that ended by itself just as the cancel came."""
    j = SimpleNamespace(id=t.id, store_session_id=w.sid, chat_id=CHAT, started=t.last_at, status="error", interrupted=False,
                        refusal=None, runtime=None, result="", error_msg="API Error: 529 overloaded", rate_limit=None,
                        account_slot=None, tg_live=False, skip_pack=False, locked=False, timed_out=False, bg_ended=[],
                        exited=threading.Event(), style=None, hang_timeout=None, told=False, texts=[], needs_login=False,
                        model=None)
    j.__dict__.update(kw)
    j.exited.set()
    return j


def test_a_turn_that_died_as_the_cancel_came_is_not_parked_or_carried_on(w, monkeypatch):
    store.set_claude_session_id(w.sid, "claude-1")
    monkeypatch.setattr(runner, "_resumable", lambda job, s: True)
    t = w.q.turn(w.sid, butler.SENT_BY)
    t.status = "error"                      # over, but its teardown isn't
    _cancel(w.c)
    assert runner._after_turn(_ended(w, t), None, None) is False
    assert w.sid not in limits._pending and w.resumed == []
    # The cancel that comes while it is being parked finds it too.
    t = w.q.turn(w.sid, None, "carry on after all")
    t.status = "error"
    real = limits.defer_server
    monkeypatch.setattr(limits, "defer_server", lambda *a, **k: (_cancel(w.c), real(*a, **k))[1])
    runner._after_turn(_ended(w, t), None, None)
    assert w.sid not in limits._pending


def test_a_goal_doesnt_carry_a_cancelled_task_on(w, monkeypatch):
    t = w.q.turn(w.sid, butler.SENT_BY)
    t.status = "done"
    monkeypatch.setattr(goals, "get", lambda sid: {"state": goals.ACTIVE, "objective": "x", "iter": 0})
    monkeypatch.setattr(store, "set_goal", lambda *a: None)
    _cancel(w.c)
    done = dict(status="done", error_msg=None, result="ok")
    assert not runner._after_turn(_ended(w, t, **done), None, None) and w.q.ran == []
    # An ordinary turn of a later attempt still does.
    later = w.q.turn(w.sid, None, "carry on after all")
    later.status = "done"
    assert runner._after_turn(_ended(w, later, **done), None, None) and len(w.q.ran) == 1


def test_a_background_wait_that_runs_out_says_nothing_to_it(w):
    t = w.q.turn(w.sid, butler.SENT_BY)
    _cancel(w.c)
    before = set(threading.enumerate())
    runner._bg_expired_prompt(_ended(w, t, bg_cap=None), [{"notify": True, "text": "tests", "command": "pytest"}])
    [x.join(5) for x in set(threading.enumerate()) - before]
    assert w.q.ran == [] and w.q.waiting(w.sid) == []


def test_an_answered_turn_whose_process_would_wake_it_is_stopped(w, monkeypatch):
    t = Turn(w.sid, "answered", butler.SENT_BY)
    t.status = "done"
    monkeypatch.setattr(runner, "stays_up", lambda sid: t if sid == w.sid else None, raising=False)
    _cancel(w.c)
    assert t.stopped


@pytest.mark.parametrize("agent", [False, True])
def test_signing_in_again_doesnt_bring_it_back(w, agent):
    store.set_claude_session_id(w.sid, "claude-1")
    job = _ended(w, w.q.turn(w.sid), runtime="acp:kimi", acp_account="")
    for sid in (w.sid, w.target):
        store.set_claude_session_id(sid, "claude-" + sid)
        if agent:
            job.store_session_id = sid
            runner._agent_auth_stop(job, None, None, None)
        else:
            runner._auth_stop(CHAT, sid, None)
        if sid == w.sid:
            _cancel(w.c)
        again = runner.resume_after_agent_login("kimi", "") if agent else runner.resume_after_login(None)
        assert again is (sid == w.target)
    assert w.resumed == [w.target]


# --- what its own helpers and spin-offs say -------------------------------------------------------

def test_a_helpers_report_is_kept_and_wakes_nobody(w, monkeypatch):
    chat = store.get_session(w.sid)
    said = []
    monkeypatch.setattr(channel, "_target", lambda ch, name: chat)
    monkeypatch.setattr(channel, "_reach", lambda ch, t, text, *a: said.append(text) or True)
    w.q.end(w.q.turn(w.sid, butler.SENT_BY))
    _cancel(w.c)
    m = channel.post(chat, "scout", channel.MAIN, "result", "Found three callers.")
    assert said == []
    row, = store.channel_messages(w.sid, limit=5)
    assert (row["id"], row["body"], row["state"]) == (m["id"], "Found three callers.", "dropped")
    channel.post(chat, channel.USER, channel.MAIN, "human", "carry on after all")
    assert len(said) == 1                   # yours goes through
    w.q.end(w.q.turn(w.sid, None, "carry on after all"))
    channel.post(chat, "scout", channel.MAIN, "result", "And a fourth.")
    assert len(said) == 2                   # and a later attempt hears its helpers


def test_a_spin_off_that_stops_doesnt_wake_it(w, monkeypatch):
    kid = store.create_session(CHAT, "/shop", cwd=w.c.b.world.shop)["id"]
    monkeypatch.setattr(spinoff_follow, "facts", lambda child, wait=False: {
        "state": "stopped", "turn": "x", "title": "Kid", "session": child})
    monkeypatch.setattr(spinoff_follow, "prompt", lambda rows: "[mystical] A spin-off stopped")
    w.q.end(w.q.turn(w.sid, butler.SENT_BY))
    _cancel(w.c)
    spinoff_follow._pending[w.sid] = {kid}
    spinoff_follow._fire(w.sid)
    assert w.q.ran == []
    w.q.end(w.q.turn(w.sid, None, "carry on after all"))
    spinoff_follow._pending[w.sid] = {kid}
    spinoff_follow._fire(w.sid)
    assert len(w.q.ran) == 1


# --- later attempts --------------------------------------------------------------------------

def test_your_later_message_waits_for_things_as_in_any_chat(w):
    w.timed()
    _cancel(w.c)
    _say(w.q, w.sid, "carry on after all")
    t, = w.q.live.values()
    assert not t.stopped
    assert "Waiting for" in w.timed() and "Waiting on" in w.session()
    w.park()
    w.q.end(t)
    w.happens()
    assert "It happened." in w.q.ran[-1].prompt
    w.q.end(list(w.q.live.values())[-1])
    w.target_ends()
    assert "merge" in w.q.ran[-1].prompt
    w.q.end(list(w.q.live.values())[-1])
    w.resets()
    assert w.resumed == [w.sid] and not any(t.stopped for t in w.q.live.values())
    recovery.recover(run=lambda *a, **k: None, notify=lambda *a, **k: None)      # a boot leaves them alone too
    assert not any(t.stopped for t in w.q.live.values())


def test_cancelling_again_covers_the_turn_you_had_carried_on(w):
    t = w.q.turn(w.sid, butler.SENT_BY)
    _cancel(w.c)
    check_waits.carried_on(w.sid, t.id)         # you wrote into it before it was gone
    assert "Waiting for" in w.timed()
    _cancel(w.c)
    assert timed_waits.pending(w.sid) is None and "cancelled" in w.timed()


def test_a_wait_added_just_before_the_cancel_is_written_down_ends_too(w, monkeypatch):
    load, once = check_waits._load, []

    def first():
        if not once:
            once.append(1)
            assert "Waiting for" in w.timed()
        load()
    monkeypatch.setattr(check_waits, "_load", first)
    check_waits._cut(w.sid, time.time(), [], None)
    assert once and timed_waits.pending(w.sid) is None


def test_a_task_started_again_keeps_its_own_waits_and_cancelling_it_ends_both_attempts(w):
    w.timed()
    butler.update(w.c.b.s, "#1", "failed")          # not a cancel: its wait goes on
    assert timed_waits.pending(w.sid)
    butler.update(w.c.b.s, "#1", "queued")
    again = store.get_session(butler.task(w.c.t["id"])["session"])
    assert again["id"] != w.sid
    w.timed(again)
    _cancel(w.c)
    assert timed_waits.pending(again["id"]) is None and timed_waits.pending(w.sid) is None
    w.happens()
    assert w.q.ran == []
    # Started once more: the new session's wait is its own.
    butler.update(w.c.b.s, "#1", "queued")
    third = store.get_session(butler.task(w.c.t["id"])["session"])
    w.timed(third)
    w.q.end(runner.live_job(third["id"]))
    w.happens()
    assert [i.session_id for i in w.q.ran] == [third["id"]]


@pytest.mark.parametrize("by,text", [("dashboard", "I'll finish it here"), (None, "⧖ PR 7's checks finished. I'll finish it here")])
def test_an_earlier_attempt_you_took_over_is_yours(w, by, text):
    butler.update(w.c.b.s, "#1", "failed")
    butler.update(w.c.b.s, "#1", "queued")
    w.q.end(w.q.turn(w.sid, by, text))
    w.timed()
    _cancel(w.c)
    assert timed_waits.pending(w.sid)


def test_a_wake_you_retry_runs(w):
    w.timed()
    w.happens()
    t, = w.q.live.values()
    _cancel(w.c)
    w.q.end(t, "error")
    item = w.q.q.snapshot(w.sid)["items"][-1]
    assert item["status"] == "failed"
    w.q.q.retry(w.sid, item["id"])
    assert w.q.q.snapshot(w.sid)["items"][-1]["status"] == "running"
    again = [x for x in w.q.live.values() if x is not t][-1]
    check_waits.settle()
    assert w.q.q.snapshot(w.sid)["items"][-1]["status"] == "running" and not again.stopped


# --- your words, whatever they start with -----------------------------------------------------

PASTED = ["⧖ PR 7's checks finished: all passed. Fix this", "[goal 2/9] is what I see, why?", "[council] what does this mean?",
          "⏮ Your previous turn was cut off", "⇄ builder reports back. Is that right?", "[from the Butler “x”] odd, look at it"]
PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def _dash(monkeypatch, tmp_path, via=None):
    """The dashboard's own handler, answering into .said."""
    monkeypatch.setattr(dash, "_via", lambda handler: via)
    monkeypatch.setattr(dash.config, "UPLOAD_DIR", str(tmp_path / "uploads"), raising=False)
    h = dash.Handler.__new__(dash.Handler)
    h._json = lambda obj, code=200: setattr(h, "said", (code, obj))
    return h


def _type(h, sid, text, images=()):
    h._queue("enqueue", CHAT, {"session_id": sid, "text": text, "prompt": text, "surface": "dashboard", "images": list(images)})
    assert h.said[0] == 200, h.said


def _queued(w):
    with w.q.q._lock:
        return [i for i in w.q.q._q[w.sid]["items"] if i.status == "queued"]


def _wake_all(w):
    """One of each the bridge queues by itself, those without a sender's name too."""
    w.timed()
    w.happens()
    goals._nudge(w.sid, {"objective": "ship", "iter": 0}, CHAT)
    council._enqueue(w.sid, "[council] fix these")
    chat = store.get_session(w.sid)
    REACH(chat, chat, channel._frame("builder", "result", "done"), sender.AGENT_BY)


@pytest.mark.parametrize("restored", [False, True])
@pytest.mark.parametrize("path", ["cancel", "clear"])
def test_a_prompt_you_pasted_a_wake_into_stays_with_its_picture_and_the_wakes_go(w, monkeypatch, tmp_path, restored, path):
    h = _dash(monkeypatch, tmp_path)
    w.q.q.pause(w.sid)
    for text in PASTED:
        _type(h, w.sid, text, [PNG])
    _wake_all(w)
    chat = store.get_session(w.sid)
    REACH(chat, chat, channel._frame(channel.USER, "message", "to you directly"), channel.USER)
    assert all(i.sent_by == "dashboard" for i in _queued(w)[:len(PASTED)]) and len(_queued(w)) == len(PASTED) + 5
    if restored:
        w.q.make()
    if path == "clear":
        wakes.clear(w.sid)
    else:
        _cancel(w.c)
    left = _queued(w)
    assert [i.prompt for i in left[:-1]] == PASTED and "to you directly" in left[-1].prompt and len(left) == len(PASTED) + 1
    assert all(len(i.images) == 1 and os.path.isfile(i.images[0]) for i in left[:-1])


@pytest.mark.parametrize("text", PASTED)
def test_a_turn_you_started_with_a_pasted_wake_runs_on_and_is_a_later_attempt(w, monkeypatch, tmp_path, text):
    h = _dash(monkeypatch, tmp_path)
    _type(h, w.sid, text)
    t, = w.q.live.values()
    wakes.clear(w.sid)
    assert not t.stopped            # the cancel itself stops what runs in its task, whoever started it
    _cancel(w.c)
    w.q.end(t)
    assert wakes.still(w.sid)
    _type(h, w.sid, text)
    assert not wakes.still(w.sid)


@pytest.mark.parametrize("start", [lambda w: goals._nudge(w.sid, {"objective": "ship", "iter": 0}, CHAT),
                                   lambda w: council._enqueue(w.sid, "[council] fix these")], ids=["goal", "council"])
@pytest.mark.parametrize("named", [True, False])
def test_a_running_wake_is_known_by_its_sender_or_from_before_that_by_its_queue_item(w, start, named):
    start(w)
    t, = w.q.live.values()
    assert t.sent_by in ("mystical:goal", "mystical:council")
    if not named:
        t.sent_by = None
        w.q.ran[-1].sent_by = None
        with closing(store._connect()) as c:
            c.execute("UPDATE turns SET sent_by=NULL WHERE id=?", (t.id,))
            c.commit()
    _cancel(w.c)
    assert t.stopped


def _child(w, monkeypatch, status="running"):
    """A turn in this chat as runner holds it, its child reading what is written to it."""
    job = runner.Job(f"j{time.time_ns()}", CHAT, w.sid)
    job.status, job.proc, job._write_stdin = status, object(), lambda m: True
    store.start_turn(w.sid, job.id, "go", None, sent_by=butler.SENT_BY)
    monkeypatch.setattr(runner, "_jobs", {job.id: job})
    monkeypatch.setattr(runner, "_kept", lambda j: True)
    w.q.live[job.id] = job
    monkeypatch.setattr(job, "interrupt", lambda: True)
    return job


@pytest.mark.parametrize("text", PASTED)
def test_a_pasted_wake_you_send_into_a_stopped_turn_carries_it_on(w, monkeypatch, tmp_path, text):
    job = _child(w, monkeypatch)
    _cancel(w.c)
    assert wakes.over(job) and wakes.stopping(w.sid)
    h = _dash(monkeypatch, tmp_path)
    h._queue("steer", CHAT, {"session_id": w.sid, "text": text})
    assert h.said[0] == 200 and not wakes.over(job) and check_waits._person_in(job.events)


@pytest.mark.parametrize("by", ["mystical:wait", "mystical:agent"])
def test_a_wake_sent_into_a_stopped_turn_carries_nothing_on(w, monkeypatch, by):
    job = _child(w, monkeypatch)
    _cancel(w.c)
    assert runner.steer(w.sid, "⧖ It happened.", sent_by=by)
    assert wakes.over(job) and not check_waits._person_in(job.events) and job.events[-1]["sent_by"] == by


def test_a_helpers_report_and_the_butlers_words_name_themselves_in_a_running_turn(w, monkeypatch):
    job = _child(w, monkeypatch)
    chat = store.get_session(w.sid)
    REACH(chat, chat, channel._frame("builder", "result", "done"), sender.AGENT_BY)
    REACH(chat, chat, channel._frame(channel.USER, "message", "hi"), channel.USER)
    assert "Told task" in butler.tell(w.c.b.s, "#1", "also rename it")
    assert [e.get("sent_by") for e in job.events] == ["mystical:agent", "you", butler.SENT_BY]


def test_a_queued_wake_cant_be_rewritten_into_your_message(w):
    w.timed()
    w.q.q.pause(w.sid)
    w.happens()
    it, = _queued(w)
    was = it.text
    assert w.q.q.edit(w.sid, it.id, "⧖ do this instead", was)          # read only: a reason, not a change
    assert (it.text, it.sent_by) == (was, "mystical:wait")
    mine = _say(w.q, w.sid, "a draft", "dashboard")
    assert w.q.q.edit(w.sid, mine, "⧖ do this instead", "a draft") is None      # yours, whatever it starts with
    _cancel(w.c)
    assert w.q.waiting(w.sid) == ["⧖ do this instead"]


def test_a_verdict_you_retry_after_the_cancel_stays_through_a_restart(w):
    cid = w.c.check()
    check_waits.finish(cid, "passed", "9 passed")
    t, = w.q.live.values()
    _cancel(w.c)
    w.q.end(t, "error")
    w.q.q.pause(w.sid)
    w.q.q.retry(w.sid, w.q.q.snapshot(w.sid)["items"][-1]["id"])
    w.q.make()
    check_waits.settle()
    assert w.q.waiting(w.sid) == ["9 passed"]


@pytest.mark.parametrize("body,by", [
    ({"sent_by": "dashboard", "auto": True}, "dashboard"), ({"sent_by": "mystical:wait", "auto": True}, "mystical:wait"),
    ({"auto": True}, "mystical:auto"), ({}, None), ({"sent_by": "root; rm"}, None), ({"sent_by": 7, "auto": True}, "mystical:auto")])
def test_a_machine_that_takes_a_steer_for_another_keeps_who_sent_it(w, monkeypatch, tmp_path, body, by):
    job, got = _child(w, monkeypatch), []
    monkeypatch.setattr(runner, "steer", lambda sid, text, paths=None, sent_by=None, said_at=None: got.append(sent_by) or True)
    monkeypatch.setattr(dash, "_via_owns", lambda via, sid: True)
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    monkeypatch.setattr(job, "snapshot", lambda cursor: {})
    h = _dash(monkeypatch, tmp_path, "hub")
    h._steer_job(job.id, {"text": "⧖ x", **body})
    assert got == [by]


@pytest.mark.parametrize("by,named", [(None, None), ("dashboard", "dashboard"), ("mystical:wait", "mystical:wait"), (butler.SENT_BY, butler.SENT_BY)])
def test_a_steer_to_another_machine_names_its_sender(w, monkeypatch, by, named):
    sent = []
    monkeypatch.setattr(node_client, "api", lambda n, m, path, body=None, **k: sent.append(body) or {})
    job = node_run._job_class()(f"r{time.time_ns()}", CHAT, w.sid, node="homelab")
    job.remote_job = "there"
    assert job.steer("⧖ x", sent_by=by) and sent[0].get("sent_by") == named
    # An older machine echoes the message without a name: this one knows who it sent.
    assert node_run._mirror(job, {"type": "steer", "text": "⧖ x"}).get("sent_by") == by
    assert "sent_by" not in node_run._mirror(job, {"type": "steer", "text": "⧖ x"})      # the next one was typed there


# --- a restart ----------------------------------------------------------------------------------

def _boot(w, monkeypatch):
    """The bridge comes back with what is on disk."""
    monkeypatch.setattr(timed_waits, "_waits", {})
    monkeypatch.setattr(timed_waits, "_loaded", False)
    monkeypatch.setattr(waits, "_waits", {})
    monkeypatch.setattr(waits, "_loaded", False)
    limits._pending.clear()
    _restart(monkeypatch)
    w.q.live.clear()
    w.q.make()
    w.q.ran.clear()
    recovery.recover(run=lambda *a, **k: w.resumed.append(k["session_id"]) if k["session_id"] == w.sid else None,
                     notify=lambda *a, **k: None)
    limits.boot()
    w.q.q.kick()


@pytest.mark.parametrize("cut_short", [False, True])
def test_a_restart_brings_nothing_back(w, monkeypatch, cut_short):
    """`cut_short`: the bridge dies with the cancel noted and nothing cleaned up."""
    store.set_claude_session_id(w.sid, "claude-1")
    w.q.q.pause(w.sid)
    w.timed()
    w.happens()                             # one wake waits on the queue
    _say(w.q, w.sid, "yours")
    w.timed()
    w.session()
    w.park()
    if cut_short:
        with monkeypatch.context() as m, pytest.raises(ZeroDivisionError):
            m.setattr(check_waits, "_sweep", lambda *a: 1 / 0, raising=False)
            _cancel(w.c)
        assert timed_waits.pending(w.sid)
    else:
        _cancel(w.c)
    _boot(w, monkeypatch)
    assert timed_waits.pending(w.sid) is None and not waits.waiting(w.sid) and w.sid not in limits._pending
    w.q.q.resume(w.sid)
    w.happens()
    w.target_ends()
    w.resets()
    assert [i.prompt for i in w.q.ran] == ["yours"] and w.resumed == []


def test_a_wakes_turn_a_restart_cut_is_not_carried_on(w, monkeypatch):
    store.set_claude_session_id(w.sid, "claude-1")
    w.timed()
    w.happens()
    _cancel(w.c)
    _boot(w, monkeypatch)
    assert w.resumed == [] and w.q.ran == []


# --- the task's own start --------------------------------------------------------------------------

def test_a_waiting_task_cancelled_as_its_prerequisite_ends_doesnt_start(w, monkeypatch):
    t, = butler.add(w.c.b.s, [{"title": "Then this", "brief": "x", "after": "#1"}])
    real = butler.tasks
    n = len(w.resumed)

    def rows(bid, **kw):
        got = real(bid, **kw)
        butler._set(t["id"], state="cancelled")      # right after pump read the board
        return got
    butler._set(w.c.t["id"], state="done")
    monkeypatch.setattr(butler, "tasks", rows)
    butler.pump(w.c.b.s["id"])
    assert butler.task(t["id"])["state"] == "cancelled" and len(w.resumed) == n


def test_a_task_cancelled_while_it_starts_is_stopped(w):
    w.on_resume = lambda: butler._set(butler.tasks(w.c.b.s["id"])[-1]["id"], state="cancelled")
    t, = butler.add(w.c.b.s, [{"title": "Another", "brief": "x"}])
    t = butler.task(t["id"])
    assert t["state"] == "cancelled" and w.q.live[max(w.q.live)].stopped


# --- another machine ---------------------------------------------------------------------------------

@pytest.fixture
def far(w, pair):  # noqa: F811
    """The task's chat runs on homelab, and what it waits for is on that machine's lists."""
    w.pair, w.there = pair, pair.there
    return w


def test_what_it_waits_for_there_ends_too(far):
    far.timed(far.there)
    far.session(far.there["id"])
    assert "Waiting" in far.timed(store.get_session(far.target))
    _cancel(far.c)
    assert timed_waits.pending(far.there["id"]) is None and not waits.waiting(far.there["id"])
    row = far.pair.row()
    assert row["cancel"]["state"] == "confirmed" and row["cancel"]["line"] == ""
    far.happens()
    assert [i.session_id for i in far.q.ran] == [far.target]


def test_an_offline_machine_says_so_and_ends_it_when_it_is_back(far):
    far.pair.up = False
    far.timed(far.there)
    _cancel(far.c)
    row = far.pair.row()
    assert row["cancel"]["state"] == "unreachable" and "may still wake it" in row["label"]
    far.happens()                           # it doesn't know yet, so its agent wakes and waits again
    t, = far.q.live.values()
    far.timed(far.there)
    far.session(far.there["id"])
    far.pair.later()
    assert not t.stopped and far.pair.row()["cancel"]["state"] == "unreachable"
    far.pair.up = True
    far.pair.later()
    assert t.stopped and far.pair.row()["cancel"]["state"] == "confirmed"
    assert timed_waits.pending(far.there["id"]) is None and not waits.waiting(far.there["id"])


def test_a_late_cancel_leaves_a_later_attempts_wait_there(far):
    far.pair.up = False
    far.session(far.there["id"])
    _cancel(far.c)
    # You come back a minute after the cancel. It gets there as how long ago it was, so with no gap at all a slow
    # machine's delay on the way put it after your turn (load over 100, 2026-12-27).
    for r in check_waits._d["far"].values():
        r["at"] -= 60
    mine = far.q.turn(far.there["id"], None, "carry on after all")
    assert "Waiting for" in far.timed(far.there)
    far.pair.up = True
    far.pair.later()
    assert not mine.stopped and far.pair.row()["cancel"]["state"] == "confirmed"
    assert timed_waits.pending(far.there["id"]) and not waits.waiting(far.there["id"])
    far.q.end(mine)
    far.happens()
    assert "It happened." in far.q.ran[-1].prompt


def test_a_machine_that_only_stops_checks_is_not_confirmed(far, monkeypatch):
    """One that runs the version from before this: it says ok, and its timers run on."""
    monkeypatch.setattr(node_client, "api", lambda *a, **k: {"ok": True, "checks": []})
    _cancel(far.c)
    row = far.pair.row()
    assert row["cancel"]["state"] == "older" and "may still wake it" in row["label"]


@pytest.mark.parametrize("prompt,by,stopped", [
    ("⧖ The time you asked for has passed.", "mystical:wait", True),
    ("⧖ PR 7's checks finished: all passed.", "node:homelab", False),       # nobody is named: it may be yours
    ("⏮ Your previous turn was cut off", None, False),
    ("carry on after all", "node:homelab", False),
    ("⧖ pasted by you", "dashboard", False)])
def test_a_wake_there_is_stopped_from_here_while_unconfirmed(far, prompt, by, stopped):
    far.pair.old = True
    _cancel(far.c)
    assert check_waits.stops(far.sid, "homelab", prompt, by) is stopped


def test_an_earlier_attempts_machine_shows_on_the_board(far):
    far.pair.up = False
    with closing(store._connect()) as db:
        db.execute("INSERT INTO butler_attempts(session,task) VALUES(?,?)", (far.sid, far.c.t["id"]))
    now = store.create_session(CHAT, "/shop", cwd=far.c.b.world.shop)["id"]
    butler._set(far.c.t["id"], session=now, node=None)
    _cancel(far.c)
    assert far.pair.row()["cancel"]["state"] == "unreachable"
    assert json.dumps(far.pair.row()["cancel"]) and node_run.meta(store.get_session(now))["remote"] == {}
