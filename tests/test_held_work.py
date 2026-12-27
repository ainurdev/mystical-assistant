"""What a paired device's held message leaves behind, when it comes through late (bridge/run_target.py).

On test_send_target's two invented desktops, with its rule: look at what the agents really got, not at
an answer. The agent here can stay in its turn, or answer and leave a background command running, and
writes down every message that reaches it. So these see a result that went into somebody else's turn,
and a command that was ended for a turn that was then refused.
Run: python -m pytest tests/test_held_work.py -q"""

import json
import os
import sys
import time

import pytest

from bridge import check_waits, experimental, goals, notices, queue_manager, runner, state, store, timed_waits, titler
from tests.test_send_target import (CHANGES, CHAT, _direct, _held, _reload, away, chat, move, parked, quiet,  # noqa: F401
                                    ran, send, shown, world)

ANNOUNCE, NOTIFY, RESUME = runner._announce_end, runner._notify, check_waits.resume  # noqa: SLF001 — the fixtures turn them off
AGENT = """
import json, os, select, sys, time
log, go = sys.argv[1], sys.argv[1] + ".go"
def note(**k):
    with open(log, "a") as f:
        f.write(json.dumps({"cwd": os.getcwd(), **k}) + "\\n")
def say(**k):
    print(json.dumps(k), flush=True)
def until_told(*ends):
    end = time.time() + 20
    while time.time() < end and not any(os.path.exists(x) for x in ends):
        if select.select([sys.stdin], [], [], 0.05)[0]:
            line = sys.stdin.readline()
            if not line:
                return
            d = json.loads(line)
            if d.get("type") == "user":
                note(steered=d["message"]["content"])
told = json.loads(sys.stdin.readline())["message"]["content"]
note(told=told)
if "STAY" in told:
    until_told(go, go + ".answer")
if "BUILD" in told:
    say(type="system", subtype="task_started", task_id="b1", task_type="local_bash", description="a build")
say(type="result", subtype="success", result="ok", num_turns=1, is_error=False)
if "BUILD" in told:
    until_told(go)
    note(built=True)
    say(type="system", subtype="task_notification", task_id="b1", status="completed", summary="built")
"""


@pytest.fixture
def desk(parked, monkeypatch, tmp_path):  # noqa: F811
    """`parked`, with that agent, and the checks' and waits' files in this test's folder."""
    w = parked
    monkeypatch.setattr(runner, "_base_cmd", lambda *a, **k: [sys.executable, "-c", AGENT, w.log])
    monkeypatch.setattr(check_waits, "_path", lambda: str(tmp_path / "checks.json"))
    monkeypatch.setattr(check_waits, "_d", check_waits._blank())  # noqa: SLF001
    monkeypatch.setattr(timed_waits, "_waits", {})
    monkeypatch.setattr(timed_waits, "_path", lambda: str(tmp_path / "waits.json"))
    monkeypatch.setattr(timed_waits, "_ensure_thread", lambda: None)
    monkeypatch.setattr(experimental, "enabled", lambda: True)
    q = queue_manager._instance  # noqa: SLF001 — wired as get() does it
    q._steer_fn, q._idle_job_fn = queue_manager._default_steer, queue_manager._default_idle_job  # noqa: SLF001
    w.titled = []
    monkeypatch.setattr(titler, "kick", lambda c, s, turn: w.titled.append(turn))
    yield w
    _go(w)


def _go(w, how=""):
    """Let every agent that stays end; "answer": only answer, a build goes on."""
    open(w.log + ".go" + (how and ".") + how, "w", encoding="utf-8").close()


def _lines(w):
    if not os.path.exists(w.log):
        return []
    with open(w.log, encoding="utf-8") as f:
        return [json.loads(x) for x in f]


def _until(what, secs=10):
    end = time.time() + secs
    while time.time() < end:
        if got := what():
            return got
        time.sleep(0.02)
    raise AssertionError("that didn't happen")


def _stays(w, sid, start):
    """`start` begins a turn that stays in it. Its job, once the agent has the prompt."""
    n = len(_lines(w))
    start()
    _until(lambda: len(_lines(w)) > n)
    return _until(lambda: runner.live_job(sid))


def _building(sid):
    return _until(lambda: next((j for j in runner._jobs.values()  # noqa: SLF001
                                if j.store_session_id == sid and j.bg_waiting()), None))


def _queue(sid, text):
    return queue_manager.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                                 width=None, sel=[], surface="dashboard", chat_id=CHAT, project="/shop", sent_by="dashboard")


def _check(sid, turn=None):
    """A check that outlasted its tool call in that turn (gateway_tools). Its id."""
    cid = check_waits.start(store.get_session(sid), "pytest", turn or store.latest_turn_id(sid))
    check_waits.began(cid)
    check_waits.defer(cid)
    return cid


def _verdict(cid, outcome="passed"):
    return check_waits.finish(cid, outcome, "⧖ Your checks finished. `pytest`: 3 passed.")


def _record(cid):
    return check_waits._d["checks"][cid]  # noqa: SLF001


def _over(sid):
    """The queue's rows, once none is on its way."""
    _until(lambda: not any(i["status"] in ("queued", "running") for i in queue_manager.snapshot(sid)["items"]))
    return queue_manager.snapshot(sid)["items"]


def _told(w, key="told"):
    return [x[key] for x in _lines(w) if key in x]


# ── before anything else happens ─────────────────────────────────────────────


@pytest.mark.parametrize("change", [None, "moved", "branch", "phone removed", "sent out"])
def test_a_refused_result_ends_no_background_command(desk, change):
    """A phone's turn left a check. A desktop turn answered since, and waits on a command. Only a result that
    may start ends that wait, as any new turn does."""
    w = desk
    sid = _held(w)
    cid = _check(sid)
    _direct(sid, "BUILD it", sent_by="dashboard")
    job = _building(sid)
    if change:
        CHANGES[change](w, sid)
    _verdict(cid)
    if not change:
        assert job.exited.wait(10)
        assert _over(sid)[-1]["status"] == "done"
        assert len(_told(w)) == 3 and _told(w, "built") == []
        return
    item = _over(sid)[-1]
    assert item["status"] == "failed" and "send a message to go on" in item["error"]
    assert not job.exited.is_set() and job.bg_waiting() and state.is_running(sid)
    assert any("send a message to go on" in str(e.get("text")) for e in job.events)
    assert not any(e["type"] == "error" for e in job.events)       # that turn itself is fine
    assert store.latest_turn_id(sid) == job.id                     # nothing looks sent to the agent
    _go(w)
    assert job.exited.wait(10)
    assert _told(w, "built") == [True] and len(_told(w)) == 2


def test_the_other_machines_no_comes_before_a_wait_there_ends(desk):
    """Here nothing changed, there the folder did: the command there runs on. Also for the phone's own message."""
    w = desk
    sid = chat(w)
    there = away(w, sid)
    assert send(w, sid, shown(w, sid))[0] == 200
    ran(w)
    cid = _check(sid)
    at = shown(w, sid)
    _direct(sid, "BUILD it", sent_by="dashboard")
    _building(sid)
    job = _building(there)
    move(there, "/other", w.other)
    assert send(w, sid, at)[1]["why"] == "target_changed"
    _verdict(cid)
    assert _over(sid)[-1]["status"] == "failed"
    assert not job.exited.is_set() and job.bg_waiting()
    _go(w)
    ran(w)
    assert _told(w, "built") == [True] and len(_told(w)) == 2


@pytest.mark.parametrize("change", [None, "branch", "phone removed"])
def test_a_refused_start_takes_nothing_of_another_turn(desk, change):
    """The wait a desktop turn asked for stands, and stays that turn's own when it comes; no title is made up."""
    w = desk
    sid = _held(w)
    cid = _check(sid)
    _stays(w, sid, lambda: _direct(sid, "STAY", sent_by="dashboard"))
    timed_waits.add(store.get_session(sid), {"kind": "time", "seconds": 60, "then": "look at the build"})
    _go(w)
    n = len(ran(w))
    if change:
        CHANGES[change](w, sid)
    _verdict(cid)
    items = _over(sid)
    assert len(ran(w)) == n + (not change) and (store.latest_turn_id(sid) in w.titled) == (not change)
    assert items[-1]["status"] == ("failed" if change else "done")
    assert bool(timed_waits.pending(sid)) == bool(change)
    if change:
        wait = timed_waits.pending(sid)
        timed_waits.drop(sid)
        timed_waits._wake(sid, wait, "The time you asked for has passed.")  # noqa: SLF001
        assert _over(sid)[-1]["status"] == "done" and len(ran(w)) == n + 1


# ── a result that comes while the chat is in a turn ──────────────────────────


@pytest.mark.parametrize("change", [None, "moved", "branch", "phone removed", "phone lowered", "paired again"])
@pytest.mark.parametrize("active", ["same", "desktop", "phone"])
def test_a_late_result_goes_only_into_its_own_turn(desk, active, change):
    """Into the turn that ran the check, while that device may still ask. Else it waits, and is compared then."""
    w = desk
    if active == "same":
        sid = chat(w, w.tidy)
        at = shown(w, sid)
        job = _stays(w, sid, lambda: send(w, sid, at, prompt="STAY"))
        cid = _check(sid)
    else:
        sid = _held(w)
        cid = _check(sid)
        at = shown(w, sid)
        job = _stays(w, sid, lambda: send(w, sid, at, prompt="STAY") if active == "phone"
                     else _direct(sid, "STAY", sent_by="dashboard"))
    n = len(_told(w))
    if change:
        CHANGES[change](w, sid)
    _verdict(cid)
    into = active == "same" and change in (None, "moved", "branch")     # neither stops a turn at work
    if into:
        _until(lambda: _told(w, "steered"))
    else:
        assert [i["status"] for i in queue_manager.snapshot(sid)["items"]] == ["queued"]
        time.sleep(0.2)
        assert _told(w, "steered") == [] and not any(e["type"] == "steer" for e in job.events)
    _go(w)
    assert job.exited.wait(10)
    items = _over(sid)
    assert len(_told(w)) == n + (not into and not change)
    if not into:
        assert items[-1]["status"] == ("failed" if change else "done")
    assert bool(_record(cid).get("unheard")) == (not into and bool(change))


def test_an_answered_turn_isnt_the_same_turn_any_more(desk):
    """The phone's turn answered and its process lives on, with a person's words in it now."""
    w = desk
    sid = chat(w, w.tidy)
    assert send(w, sid, shown(w, sid), prompt="BUILD it")[0] == 200
    job = _building(sid)
    cid = _check(sid)
    assert runner.steer(sid, "something else", sent_by="dashboard")
    _until(lambda: _told(w, "steered"))
    job.status = "running"                # as the process says when it starts on them
    _verdict(cid)
    time.sleep(0.2)
    assert _told(w, "steered") == ["something else"]
    job.status = "done"


@pytest.mark.parametrize("by", ["dashboard", "mystical:butler"])
def test_work_of_your_own_still_goes_into_any_turn(desk, by):
    w = desk
    sid = chat(w, w.tidy)
    _direct(sid, "mine", sent_by=by)
    ran(w)
    cid = _check(sid)
    at = shown(w, sid)
    _stays(w, sid, lambda: send(w, sid, at, prompt="STAY"))
    _verdict(cid)
    _until(lambda: _told(w, "steered"))
    assert not _record(cid).get("unheard") and _record(cid)["delivered"]


def test_a_free_lock_is_told_only_to_the_turn_that_waits_for_it(desk):
    from bridge import butler_locks
    w = desk
    sid = _held(w)
    turn = store.latest_turn_id(sid)
    _stays(w, sid, lambda: _direct(sid, "STAY", sent_by="dashboard"))
    butler_locks._tell(sid, "your turn", "a slot is free", True, butler_locks.WAKE_BY, turn)  # noqa: SLF001
    butler_locks._tell(sid, "a limit", "", False, "mystical:lock")  # noqa: SLF001 — no cause: to whoever works
    _until(lambda: _told(w, "steered"))
    _go(w)
    _over(sid)
    assert _told(w, "steered") == ["a limit"] and _told(w)[-1] == "your turn"


def test_a_persons_message_doesnt_wait_behind_a_held_result(desk):
    """A held result can't go into an answered turn. A person's message queued behind it can."""
    w = desk
    sid = _held(w)
    cid = _check(sid)
    job = _stays(w, sid, lambda: _queue(sid, "BUILD and STAY"))
    _verdict(cid)
    _queue(sid, "and this")
    _go(w, "answer")
    _until(lambda: "and this" in _told(w, "steered"))
    assert not any("Your checks" in x for x in _told(w, "steered"))
    _go(w)
    assert job.exited.wait(10)
    assert [i["status"] for i in _over(sid)] == ["done"] * 3
    assert "Your checks" in _told(w)[-1]


# ── restarts, and what counts as received ────────────────────────────────────


@pytest.mark.parametrize("was", ["running", "unsent"])
@pytest.mark.parametrize("change", [None, "moved", "branch", "phone removed"])
def test_a_restart_keeps_whose_the_check_was(desk, monkeypatch, change, was):
    """Cut while it ran, or over with its result not sent; with a desktop turn in between."""
    w = desk
    sid = _held(w)
    cid = _check(sid)
    _direct(sid, "something else", sent_by="dashboard")
    n = len(ran(w))
    if was == "unsent":
        enqueue = queue_manager.enqueue

        def full(*a, **k):
            raise OSError("no space")
        monkeypatch.setattr(queue_manager, "enqueue", full)
        _verdict(cid)
        monkeypatch.setattr(queue_manager, "enqueue", enqueue)
    monkeypatch.setattr(check_waits, "_d", check_waits._blank())  # noqa: SLF001 — what is on disk is all there is
    monkeypatch.setattr(check_waits, "_loaded", False)
    _reload()
    if change:
        CHANGES[change](w, sid)
    for _ in range(2):                    # the second restart sends nothing again
        RESUME()
        _over(sid)
        assert len(ran(w)) == n + (not change)
    assert _record(cid)["state"] == ("lost" if was == "running" else "passed")
    assert bool(_record(cid).get("unheard")) == bool(change)


def test_a_refused_result_isnt_called_received(desk):
    """The record says why, the agent is told so if it asks for that check, and a person's Retry can hand it over."""
    w = desk
    sid = _held(w)
    cid = _check(sid)
    w.trust["peers"] = [w.hub]
    _verdict(cid, "failed")
    item = _over(sid)[-1]
    assert _record(cid)["state"] == "failed" and not _record(cid)["delivered"]
    assert "send a message to go on" in _record(cid)["unheard"]
    said = check_waits.add(store.get_session(sid), {"checks": [cid], "then": "ship"})
    assert "wasn't passed on to you" in said and "in this chat" not in said
    assert len(ran(w)) == 1
    w.trust["peers"] = [w.phone, w.hub]
    queue_manager.retry(sid, item["id"])
    assert _over(sid)[-1]["status"] == "done" and len(ran(w)) == 2
    assert _record(cid)["delivered"] and not _record(cid).get("unheard")


def test_a_message_another_machine_passed_on(desk):
    """On the machine that runs it: the turn at work gets its result, and after it nothing starts, as nobody
    there can ask about the phone."""
    w = desk
    sid = chat(w)
    there = away(w, sid)
    at = shown(w, sid)
    _stays(w, there, lambda: send(w, sid, at, prompt="STAY"))
    first, second = _check(there), _check(there)
    _verdict(first)
    _until(lambda: _told(w, "steered"))
    _go(w)
    ran(w)
    n = len(_told(w))
    _verdict(second)
    assert _over(there)[-1]["status"] == "failed" and len(_told(w)) == n
    assert not _record(first).get("unheard") and "came through another machine" in _record(second)["unheard"]


# ── a goal's last round, and what is said ────────────────────────────────────


@pytest.fixture
def bell(desk, monkeypatch):
    """The desktop's own notices, as (chat, kind, words)."""
    desk.bell = []
    monkeypatch.setattr(notices, "emit", lambda kind, sid, **k: desk.bell.append((sid, kind, k.get("body") or "")))
    monkeypatch.setattr(runner, "_notify", NOTIFY)
    monkeypatch.setattr(runner, "_announce_end", ANNOUNCE)
    return desk


def _rung(w, sid):
    return [(k, words) for s, k, words in w.bell if s == sid]


@pytest.mark.parametrize("between", [False, True])
@pytest.mark.parametrize("change", [None, "moved", "phone removed"])
def test_a_goals_last_round(bell, monkeypatch, change, between):
    """Refused, the goal waits for you and says why. Run, it is out of rounds as ever."""
    w = bell
    monkeypatch.setattr(goals, "MAX_ITER", 1)
    sid = chat(w, w.tidy)
    goals.create(sid, "ship it")
    goals.mark(sid, goals.BLOCKED, "which key?")
    queue_manager.pause(sid)
    assert send(w, sid, shown(w, sid), prompt="the staging key")[0] == 200
    _until(lambda: any(i["surface"] == "goal" for i in queue_manager.snapshot(sid)["items"]))
    if between:
        _direct(sid, "something else", sent_by="dashboard")
    n = len(ran(w))
    if change:
        CHANGES[change](w, sid)
    _until(lambda: len(_rung(w, sid)) >= between)
    w.bell.clear()
    queue_manager.resume(sid)
    _over(sid)
    assert len(ran(w)) == n + (not change)
    _until(lambda: _rung(w, sid))
    goal = goals.get(sid)
    if change:
        assert goal["state"] == goals.BLOCKED and "send a message to go on" in goal["note"]
        assert [k for k, _ in _rung(w, sid)] == ["goal_blocked"] and "Not carried on by itself" in _rung(w, sid)[0][1]
    else:
        assert (goal["state"], goal["iter"]) == (goals.ACTIVE, 1) and "goal_blocked" not in dict(_rung(w, sid))


@pytest.mark.parametrize("what", ["goal", "wait"])
def test_a_no_from_the_other_machine_is_said_here(bell, what):
    w = bell
    sid = chat(w)
    there = away(w, sid)
    queue_manager.pause(sid)
    goals.create(sid, "ship it")
    goals.mark(sid, goals.BLOCKED, "which key?")
    assert send(w, sid, shown(w, sid))[0] == 200
    n = len(ran(w))
    if what == "goal":
        goals.rearm(sid, store.latest_turn_id(sid))
        goals._nudge(sid, goals.get(sid), CHAT)  # noqa: SLF001
    else:
        timed_waits._wake(sid, {"chat_id": CHAT, "since": time.time(), "then": "look",  # noqa: SLF001
                                "turn": store.latest_turn_id(sid)}, "It is time.")
    move(there, "/other", w.other)
    _until(lambda: _rung(w, sid))
    w.bell.clear()
    queue_manager.resume(sid)
    _over(sid)
    assert len(ran(w)) == n
    kind, words = _until(lambda: _rung(w, sid))[0]
    assert kind == ("goal_blocked" if what == "goal" else "failed") and "Not carried on by itself" in words
    if what == "goal":
        assert goals.get(sid)["state"] == goals.BLOCKED
