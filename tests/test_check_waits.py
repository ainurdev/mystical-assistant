"""A task that only waits for its run_checks: who is told, how often, in what order (bridge/check_waits.py)."""
import json
import subprocess
import threading
import time
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_updates, channel, check_waits, gateway_tools as gt, goals, node_client, node_mirror,
                    node_run, node_trust, queue_manager, runner, state, store, timed_waits, waits)
from tests.test_butler import _end, _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_spinoffs import CHAT, runs, world  # noqa: F401 — fixtures


@pytest.fixture(autouse=True)
def fresh(monkeypatch, tmp_path):
    monkeypatch.setattr(check_waits, "_path", lambda: str(tmp_path / "check_waits.json"))
    monkeypatch.setattr(check_waits, "_d", check_waits._blank())
    monkeypatch.setattr(check_waits, "_loaded", True)
    monkeypatch.setattr(check_waits, "_timer", None)
    for d in (butler._looking, butler._wrote):
        d.clear()


@pytest.fixture
def c(b, monkeypatch):  # noqa: F811
    """One running task, its session, and a hand on its turns: say() is a turn's life as the runner reports it."""
    t, = butler.add(b.s, [{"title": "Fix the voucher", "brief": "x"}])

    def fire():     # b.fire drops a timer started by the one it fires; here those stay for the next call
        due, b.timers[:] = list(b.timers), []
        for tm in due:
            tm.fn(*tm.args)
    b.fire = fire
    b.fire()
    b.sent.clear()
    box = SimpleNamespace(b=b, t=t, sid=t["session"], s=store.get_session(t["session"]), job=None, steers=[])
    monkeypatch.setattr(runner, "live_job", lambda sid: box.job if sid == box.sid else None)
    monkeypatch.setattr(channel, "_reach", lambda chat, target, text, sent_by: box.steers.append(text) or True)

    def begin(prompt="go", sent_by=butler.SENT_BY):
        box.job = SimpleNamespace(id="", store_session_id=box.sid, status="running", pending=[], events=[],
                                  interrupted=False, last_at=time.time(), bg_tasks={}, result="", sent_by=sent_by)
        butler.turn_began(box.sid, prompt, sent_by)

    def end(status="done", result="Running the suite.", events=(), interrupted=False, prompt="go"):
        job, box.job = box.job, None
        tid = f"t-{time.time_ns()}"
        store.start_turn(box.sid, tid, prompt, None, sent_by=job.sent_by)
        for e in (*events, {"type": "result", "result": result}):
            store.append_event(box.sid, tid, e)
            job.events.append(e)
        store.finish_turn(tid, status, 0, 1)
        job.id, job.status, job.interrupted = tid, status, interrupted
        butler.turn_ended(job, False)
        return job

    def check(cmd="pytest"):
        cid = check_waits.start(box.s, cmd)
        assert check_waits.began(cid)
        check_waits.defer(cid)
        return cid

    def wait(*ids):
        return check_waits.add(box.s, {"checks": list(ids), "then": "report"})
    box.begin, box.end, box.check, box.wait = begin, end, check, wait
    box.told = lambda: [m for m in b.sent if m["sid"] == b.s["id"]]
    box.heard = lambda: [m for m in b.sent if m["sid"] == box.sid]
    box.live = lambda: butler.view_task(butler.task(t["id"]))
    return box


def _yield(c, *ids, **end):
    """A turn that starts checks, says it only waits for them, and ends."""
    c.begin()
    ids = ids or (c.check(),)
    assert "Waiting for" in c.wait(*ids)
    c.end(**end)
    return ids


# --- the good path -------------------------------------------------------------------

def test_a_waiting_task_wakes_its_butler_once_for_the_outcome(c):
    cid, = _yield(c)
    row = c.live()
    assert (row["live"], row["label"]) == ("waiting", "Waiting for checks")
    assert row["wait"]["checks"][0] == {"id": cid, "command": "pytest", "since": row["wait"]["checks"][0]["since"]}
    c.b.fire()
    assert c.told() == [] and check_waits.held(c.sid)
    assert "still running: `pytest`" in butler.status_text(c.b.s)
    assert butler.status_text(c.b.s, "attention") == "No task matches “attention”."
    assert check_waits.finish(cid, "passed", "⧖ Your checks finished. 9 passed.")
    assert [m["prompt"] for m in c.heard()] == ["⧖ Your checks finished. 9 passed."]     # the child, as ever
    c.begin(c.heard()[0]["prompt"], c.heard()[0]["sent_by"])
    c.b.fire()
    assert c.told() == []                       # at work on the verdict: not yet
    c.end(result="All green, pushed.")
    c.b.fire()
    assert len(c.told()) == 1 and "All green, pushed." in c.told()[0]["prompt"]
    assert [m["sid"] for m in c.b.sent] == [c.sid, c.b.s["id"]]        # the child first, then the Butler
    assert not check_waits.held(c.sid)
    c.b.fire()
    assert len(c.told()) == 1


def test_a_running_check_alone_is_not_waiting(c):
    c.begin()
    c.check()
    c.end(result="Waiting for checks. The full checks are still running.")     # its prose is not read
    assert c.live()["live"] == "stopped"
    c.b.fire()
    assert len(c.told()) == 1


def test_a_verdict_inside_the_debounce_is_still_one_follow_up(c):
    cid, = _yield(c)
    check_waits.finish(cid, "passed", "ok")
    c.begin("ok", "mystical:checks-passed")
    c.end(result="Done.")
    c.b.fire()
    assert len(c.told()) == 1


# --- several checks, races, duplicates ------------------------------------------------

def test_two_checks_are_two_verdicts_for_the_child_and_one_follow_up(c):
    one, two = c.check("pytest"), c.check("npm run check")
    _yield(c, one, two)
    c.b.fire()
    check_waits.finish(one, "passed", "one")
    said = c.heard()[0]["prompt"]
    assert f"You still wait for {two} (`npm run check`)" in said and "don't call wait_for again" in said
    c.begin("one", "mystical:checks-passed")
    assert [x["id"] for x in check_waits.pending(c.sid)["checks"]] == [two]
    c.end(result="The first is green.")                 # not a word about waiting: it said so before
    assert c.live()["label"] == "Waiting for checks" and [x["id"] for x in c.live()["wait"]["checks"]] == [two]
    c.b.fire()
    assert c.told() == []
    check_waits.finish(two, "passed", "two")
    assert c.heard()[1]["prompt"] == "two"
    c.begin("two", "mystical:checks-passed")
    c.end(result="Both green.")
    c.b.fire()
    assert len(c.heard()) == 2 and len(c.told()) == 1 and "Both green." in c.told()[0]["prompt"]


@pytest.mark.parametrize("outcome,why", [("failed", "Its checks failed"), ("lost", "gave no verdict")])
def test_the_first_of_two_going_wrong_ends_the_whole_wait_at_once(c, outcome, why):
    one, two = c.check(), c.check("npm run check")
    _yield(c, one, two)
    c.b.fire()
    check_waits.finish(one, outcome, "bad")
    assert f"Still running: {two}" in c.heard()[0]["prompt"] and "You still wait" not in c.heard()[0]["prompt"]
    c.begin("bad", f"mystical:checks-{outcome}")
    assert check_waits.pending(c.sid) is None
    c.b.fire()
    assert len(c.told()) == 1 and why in c.told()[0]["prompt"]


def test_the_second_failing_after_a_good_first_is_told_at_once(c):
    one, two = c.check(), c.check("npm run check")
    _yield(c, one, two)
    check_waits.finish(one, "passed", "one")
    c.begin("one", "mystical:checks-passed")
    c.end()
    c.b.fire()
    assert c.told() == []
    check_waits.finish(two, "failed", "2 failed")
    c.begin("2 failed", "mystical:checks-failed")
    c.b.fire()
    assert len(c.told()) == 1 and "Its checks failed" in c.told()[0]["prompt"]


@pytest.mark.parametrize("kw,said", [
    ({"result": "Finding: the cache is cold."}, "cache is cold"),
    ({"events": [{"type": "report", "path": "r.md", "title": "Audit"}]}, ""),
    ({"interrupted": True}, "was stopped"),
    ({"status": "error", "result": ""}, "its turn failed"),
])
def test_news_in_the_turn_of_a_good_first_check_is_not_held(c, kw, said):
    one, two = c.check(), c.check("npm run check")
    _yield(c, one, two)
    c.b.fire()
    check_waits.finish(one, "passed", "one")
    c.begin("one", "mystical:checks-passed")
    c.end(**kw)
    c.b.fire()
    assert len(c.told()) == 1 and said in c.told()[0]["prompt"]


def test_a_card_in_the_turn_of_a_good_first_check_is_told(c):
    one, two = c.check(), c.check("npm run check")
    _yield(c, one, two)
    c.b.fire()
    check_waits.finish(one, "passed", "one")
    c.begin("one", "mystical:checks-passed")
    c.job.pending = [{"request_id": "q1", "kind": "question", "questions": [{"question": "Deploy?"}]}]
    butler.asked(c.sid, "question", "Deploy?")
    c.b.fire()
    assert len(c.told()) == 1 and "Deploy?" in c.told()[0]["prompt"]


def test_a_person_writing_between_two_checks_ends_the_wait(c):
    one, two = c.check(), c.check("npm run check")
    _yield(c, one, two)
    check_waits.finish(one, "passed", "one")
    c.begin("one", "mystical:checks-passed")
    c.end()
    c.begin("also rename it", "dashboard")
    assert check_waits.pending(c.sid) is None
    c.b.fire()
    assert len(c.told()) == 1 and "The user wrote to it" in c.told()[0]["prompt"]


def test_a_steer_of_yours_ends_the_wait_and_a_verdicts_does_not(c, monkeypatch):
    # the real runner.steer, on a child that takes everything
    job = runner.Job("steer-" + c.sid[:6], CHAT, c.sid)
    job.proc, job._write_stdin = object(), lambda o: True
    monkeypatch.setitem(runner._jobs, job.id, job)
    monkeypatch.setattr(check_waits, "_d", {**check_waits._blank(), "waits": {c.sid: {"ids": [], "then": "x", "since": 0}}})
    monkeypatch.setattr(check_waits, "_loaded", True)
    monkeypatch.setattr(check_waits, "_save", lambda: None)
    assert runner.steer(c.sid, "⧖ Your checks finished.", sent_by="mystical:checks-passed") and check_waits.pending(c.sid)
    assert runner.steer(c.sid, "⧖ Your checks finished.") and check_waits.pending(c.sid)
    assert runner.steer(c.sid, "use the other branch") and check_waits.pending(c.sid) is None


def test_duplicate_completions_and_racing_ones_deliver_once(c):
    cid, = _yield(c)
    gate, won = threading.Barrier(8), []

    def go():
        gate.wait()
        won.append(check_waits.finish(cid, "passed", "ok"))
    ts = [threading.Thread(target=go) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sorted(won) == [False] * 7 + [True] and len(c.heard()) == 1
    assert not check_waits.finish(cid, "failed", "no") and len(c.heard()) == 1
    check_waits.resume()
    assert len(c.heard()) == 1


def test_a_check_that_ends_before_the_wait_or_before_the_turn_ends(c):
    c.begin()
    cid = c.check()
    check_waits.finish(cid, "passed", "ok")             # into the running turn
    assert c.steers == ["ok"] and c.heard() == []
    assert c.wait(cid).startswith("Not waiting") and check_waits.pending(c.sid) is None
    other = c.check()
    c.wait(other)
    check_waits.finish(other, "passed", "ok")           # said it waits, turn not over yet
    assert check_waits.pending(c.sid) is None
    c.end()
    c.b.fire()
    assert len(c.told()) == 1                           # nothing left to wait for: told as any stop


def test_a_turn_that_ends_under_the_verdict_gets_it_queued(c, monkeypatch):
    c.begin()
    cid = c.check()
    monkeypatch.setattr(channel, "_reach", lambda *a: False)        # live a moment ago, stdin closed now
    check_waits.finish(cid, "passed", "ok")
    assert [m["prompt"] for m in c.heard()] == ["ok"]


def test_the_ids_must_be_this_chats_own(c, world):  # noqa: F811
    other = check_waits.start(store.create_session(CHAT, "/shop", cwd=world.shop), "x")
    assert "No check of this chat" in c.wait(other) and "No check" in c.wait("chk-nope")
    assert "must be the ids" in c.wait() and "`then` is required" in check_waits.add(c.s, {"checks": [other]})
    assert check_waits.pending(c.sid) is None


# --- told at once ---------------------------------------------------------------------

@pytest.mark.parametrize("held_first", [True, False])
@pytest.mark.parametrize("outcome,why", [("failed", "Its checks failed"), ("lost", "gave no verdict")])
def test_a_failed_or_lost_check_is_told_while_the_task_works_on_it(c, outcome, why, held_first):
    cid, = _yield(c)
    if held_first:
        c.b.fire()
    check_waits.finish(cid, outcome, "2 failed")
    c.begin("2 failed", c.heard()[0]["sent_by"])
    c.b.fire()
    assert len(c.told()) == 1 and why in c.told()[0]["prompt"] and "It is working now" in c.told()[0]["prompt"]
    c.end(result="Fixed both.")
    c.b.fire()
    assert len(c.told()) == 2 and "Fixed both." in c.told()[1]["prompt"]


def test_your_message_ends_the_wait_and_is_told_once(c):
    cid, = _yield(c)
    c.b.fire()
    c.begin("also rename it", "dashboard")
    assert check_waits.pending(c.sid) is None
    c.b.fire()
    assert len(c.told()) == 1 and "The user wrote to it" in c.told()[0]["prompt"]
    c.wait(cid)
    c.end(prompt="also rename it")
    c.b.fire()
    assert len(c.told()) == 1                           # back to waiting, and you were told of
    check_waits.finish(cid, "passed", "ok")
    c.begin("ok", "mystical:checks-passed")
    c.end(result="Renamed, green.")
    c.b.fire()
    assert len(c.told()) == 2


@pytest.mark.parametrize("event", [
    {"type": "report", "path": ".mystical/docs/r.md", "title": "Audit"},
    {"type": "text", "text": "**Finding:** the index is missing."},
    {"type": "text", "text": "Rollback: drop the column."},
    {"type": "steer", "text": "use the other branch", "images": []},
    {"type": "question", "request_id": "q", "questions": []},
])
def test_news_in_the_turn_is_told_though_it_waits_and_kept(c, event):
    cid, = _yield(c, events=[event])
    c.b.fire()
    assert len(c.told()) == 1 and c.live()["live"] == "waiting"
    if event["type"] in ("report", "text"):
        kinds = [i["kind"] for i in butler_updates.page(c.b.s)["items"]]
        assert event["type"] in kinds
    check_waits.finish(cid, "passed", "ok")
    c.begin("ok", "mystical:checks-passed")
    c.end(result="Green.")
    c.b.fire()
    assert len(c.told()) == 2


def test_bridge_words_in_the_turn_are_not_yours(c):
    _yield(c, events=[{"type": "steer", "text": "⧖ Your checks finished."}, {"type": "text", "text": "I'll report back."},
                      {"type": "steer", "text": "[from the Butler “B”] go on"}, {"type": "permission", "request_id": "p"}])
    c.b.fire()
    assert c.told() == []


def test_a_card_in_the_verdicts_turn_is_told(c):
    cid, = _yield(c)
    c.b.fire()
    check_waits.finish(cid, "passed", "ok")
    c.begin("ok", "mystical:checks-passed")
    c.job.pending = [{"request_id": "q1", "kind": "question", "questions": [{"question": "Deploy?"}]}]
    butler.asked(c.sid, "question", "Deploy?")
    c.b.fire()
    assert len(c.told()) == 1 and "Deploy?" in c.told()[0]["prompt"]


def test_a_stop_and_an_error_end_the_wait_and_are_told(c):
    cid, = _yield(c, interrupted=True)
    assert check_waits.pending(c.sid) is None
    c.b.fire()
    assert len(c.told()) == 1 and "was stopped" in c.told()[0]["prompt"]
    _yield(c, cid, status="error", result="")
    assert check_waits.pending(c.sid) is None and c.live()["label"] == "its turn failed"
    c.b.fire()
    assert len(c.told()) == 2


def test_stopping_the_verdicts_turn_is_told_and_an_ordinary_stop_is_not(c):
    cid, = _yield(c)
    c.b.fire()
    check_waits.finish(cid, "passed", "ok")
    c.b.fire()                                          # the paused-queue look: says it once if no turn starts
    told = len(c.told())
    assert told == 1
    _yield(c, c.check())
    c.b.fire()
    c.begin("ok", "mystical:checks-passed")
    c.end(interrupted=True)
    c.b.fire()
    assert len(c.told()) == told + 1
    c.begin("hi", "mystical:wait")
    c.end(interrupted=True)
    c.b.fire()
    assert len(c.told()) == told + 1


def test_cancelling_the_task_silences_its_checks(c):
    cid, = _yield(c)
    c.b.fire()
    queued = check_waits.start(c.s, "later")
    butler.update(c.b.s, "#1", "cancelled")
    assert check_waits.pending(c.sid) is None and not check_waits.held(c.sid)
    assert not check_waits.began(queued)                # never started: its process mustn't
    assert not check_waits.finish(cid, "passed", "ok")
    c.b.fire()
    assert c.b.sent == []


# --- restart ---------------------------------------------------------------------------

def _restart(monkeypatch):
    monkeypatch.setattr(check_waits, "_d", check_waits._blank())
    monkeypatch.setattr(check_waits, "_loaded", False)


def test_a_restart_loses_the_check_and_says_so_to_both(c, monkeypatch):
    cid, = _yield(c)
    c.b.fire()
    queued = check_waits.start(c.s, "npm test")
    _restart(monkeypatch)
    check_waits.resume()
    assert [m["sent_by"] for m in c.heard()] == ["mystical:checks-lost"] * 2
    assert "restarted while `pytest` ran" in c.heard()[0]["prompt"] and "before `npm test` could start" in c.heard()[1]["prompt"]
    c.begin(c.heard()[0]["prompt"], c.heard()[0]["sent_by"])
    butler.boot()
    c.b.fire()
    assert len(c.told()) == 1 and "gave no verdict" in c.told()[0]["prompt"]
    _restart(monkeypatch)
    check_waits.resume()
    assert len(c.heard()) == 2 and {check_waits._d["checks"][i]["state"] for i in (cid, queued)} == {"lost"}


def test_a_verdict_that_never_went_out_goes_out_at_boot(c, monkeypatch):
    cid, = _yield(c)
    real = queue_manager.enqueue
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: 1 / 0)
    assert check_waits.finish(cid, "passed", "9 passed")
    monkeypatch.setattr(queue_manager, "enqueue", real)
    _restart(monkeypatch)
    check_waits.resume()
    assert [m["prompt"] for m in c.heard()] == ["9 passed"]


# --- run_checks itself, with real processes ----------------------------------------------

def _until(what, s=8):
    end = time.time() + s
    while time.time() < end and not what():
        time.sleep(0.02)
    assert what()


def test_run_checks_end_to_end_keeps_the_card_and_the_verdict(c, monkeypatch):
    monkeypatch.setattr(gt, "_MCP_S", 0.1)
    monkeypatch.setattr(gt, "_files_now", lambda cwd: None)      # git may take longer than that 0.1 s
    c.begin()
    job = c.job
    job.add = job.events.append
    said = gt.call(c.s, job, "run_checks", {"command": "sleep 0.7; echo 3 passed"})["content"][0]["text"]
    cid = next(iter(check_waits._d["checks"]))
    assert f"still running as {cid}" in said and "wait_for" in said and check_waits.pending(c.sid) is None
    args = json.loads(said[said.index("{"):said.index("}") + 1])
    assert "End your turn" in gt.call(c.s, job, "wait_for", args)["content"][0]["text"]
    c.end()
    c.b.fire()
    assert c.told() == []
    _until(lambda: c.heard())
    assert c.heard()[0]["prompt"].startswith("⧖ Your checks finished.") and "3 passed" in c.heard()[0]["prompt"]
    assert c.heard()[0]["sent_by"] == "mystical:checks-passed"
    turn = store.latest_turn_id(c.sid)
    assert any(e["type"] == "checks" and e["passed"] == 3 for e in store.events_of_turn(c.sid, turn))


def test_a_verdict_that_comes_later_names_what_changed_while_it_ran(c, monkeypatch, tmp_path):
    monkeypatch.setattr(gt, "_MCP_S", 0.1)
    repo = tmp_path / "shop"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    (repo / "cart.py").write_text("")
    monkeypatch.setattr(gt, "_cwd", lambda s: str(repo))
    c.begin()
    c.job.add = c.job.events.append
    # It ends once the edit is there, however slow this machine is, or after a minute without one.
    cmd = "touch began; for i in $(seq 1200); do [ -s cart.py ] && break; sleep 0.05; done; echo 3 passed"
    said = gt.call(c.s, c.job, "run_checks", {"command": cmd})["content"][0]["text"]
    assert "The result arrives as a message" in said
    _until(lambda: (repo / "began").exists(), 60)
    (repo / "cart.py").write_text("half an edit")
    _until(lambda: c.steers, 60)
    assert "3 passed" in c.steers[0] and "2 files changed while it ran: began, cart.py." in c.steers[0]


def test_a_check_that_answers_in_its_call_sends_nothing(c):
    c.begin()
    c.job.add = c.job.events.append
    assert "3 passed" in gt.call(c.s, c.job, "run_checks", {"command": "echo 3 passed"})["content"][0]["text"]
    assert [r["state"] for r in check_waits._d["checks"].values()] == ["passed"]
    check_waits.resume()
    assert c.steers == [] and c.heard() == []


def test_a_check_that_breaks_is_lost_not_silent(c, monkeypatch):
    monkeypatch.setattr(gt, "_MCP_S", 0.05)

    def boom(*a):
        time.sleep(0.3)
        raise OSError("disk full")
    monkeypatch.setattr(gt, "_run_checks_now", boom)
    c.begin()
    gt.call(c.s, c.job, "run_checks", {"command": "x"})
    _until(lambda: c.steers)
    assert "no verdict" in c.steers[0] and "disk full" in c.steers[0]


def test_the_bridges_own_stop_is_no_failure(c, monkeypatch):
    monkeypatch.setattr(gt, "_MCP_S", 0.05)
    monkeypatch.setattr(state, "shutting_down", True)
    c.begin()
    c.job.add = c.job.events.append
    gt.call(c.s, c.job, "run_checks", {"command": "sleep 0.3; exit 143"})
    time.sleep(0.8)
    assert [r["state"] for r in check_waits._d["checks"].values()] == ["running"]      # boot calls it lost
    assert c.steers == [] and c.job.events == []


# --- the other readers of a wait ----------------------------------------------------------

def test_the_status_map_goals_and_waiters_see_it(c, monkeypatch, capsys):
    _yield(c)
    st = runner._build_status([], [], [], [], {})[c.sid]
    assert (st["state"], st["kind"], st["label"], st["then"]) == ("waiting", "checks", "Waiting for checks", "report")
    job = SimpleNamespace(store_session_id=c.sid, status="done", interrupted=False, runtime="", chat_id=CHAT)
    monkeypatch.setattr(goals, "get", lambda sid: 1 / 0)
    assert goals.continue_after_turn(job) is False       # before it even reads the goal
    assert "continue failed" not in capsys.readouterr().err
    monkeypatch.setattr(waits, "_waits", {"w": {"on": c.sid, "title": "x", "then": "y", "since": 0, "chat_id": CHAT}})
    monkeypatch.setattr(waits, "_loaded", True)
    waits.target_ended(job)
    assert "w" in waits._waits                          # it isn't finished: whoever waits on it waits on


def test_a_real_start_ends_the_wait(world, monkeypatch):  # noqa: F811
    monkeypatch.setattr(runner, "_run_streaming", lambda *a, **k: None)
    s = store.create_session(CHAT, "/shop", cwd=world.shop)
    cid = check_waits.start(s, "x")
    check_waits.add(s, {"checks": [cid], "then": "y"})
    try:
        assert runner.start_streaming_job(CHAT, "hi", [], session_id=s["id"], project=world.shop)
        assert check_waits.pending(s["id"]) is None and check_waits._d["checks"][cid]["state"] == "queued"
    finally:
        state.release_run(s["id"])


_REAL_START = runner.start_streaming_job     # the b fixture swaps it for a recorder


@pytest.fixture
def timer(monkeypatch, tmp_path):
    """wait_for's timed waits on tmp, looked at only when a test ticks them."""
    monkeypatch.setattr(timed_waits, "_path", lambda: str(tmp_path / "timed_waits.json"))
    monkeypatch.setattr(timed_waits, "_waits", {})
    monkeypatch.setattr(timed_waits, "_loaded", True)
    monkeypatch.setattr(timed_waits, "_ensure_thread", lambda: None)


def _queue_runs(c, monkeypatch, sent):  # noqa: F811
    """The queue starts what was sent to the task, through its real glue to the real runner, and the turn ends
    without a new wait_for: it fixed what it was told and said it still waits."""
    monkeypatch.setattr(runner, "start_streaming_job", _REAL_START)
    monkeypatch.setattr(runner, "_run_streaming", lambda *a, **k: None)
    item = SimpleNamespace(agent="", chat_id=CHAT, prompt=sent["prompt"], images=[], project=sent["project"],
                           run_job_id=None, model=None, effort=None, permission_mode=None, session_id=c.sid, flow=None,
                           flow_by=None, bold=False, surface=sent.get("surface"), sent_by=sent["sent_by"], sent_why=sent["sent_why"], style=None,
                           created=time.time(), cause="")
    try:
        jid = queue_manager._default_run_fn(item)
        assert jid
        store.finish_turn(jid, "done", None, 1)
    finally:
        state.release_run(c.sid)
        runner._jobs.pop(jid, None)


def _send(c, by):  # noqa: F811
    """A message for the task from `by`, as it is queued: its Butler's through butler_tell."""
    if by == butler.SENT_BY:
        butler.tell(c.b.s, "#1", "Round 6: fix the description, then finish as planned.")
    else:
        queue_manager.enqueue(c.sid, text="how is it going?", prompt="how is it going?", project=c.s["cwd"],
                              sent_by=by, sent_why=None)
    sent, = [m for m in c.b.sent if m["sid"] == c.sid]
    assert sent["sent_by"] == by
    return sent


KEEPS = [(butler.SENT_BY, True), (check_waits.SENT_BY + "passed", True), ("dashboard", False), ("mystical:step", False)]


@pytest.mark.parametrize("by, kept", KEEPS)
def test_its_butler_or_a_verdict_leaves_the_timer_a_task_waits_on(c, timer, monkeypatch, by, kept):  # noqa: F811
    """wait_for told the task "If the user sends a prompt first, the wait ends". Its Butler passing something on is not
    that, nor a check's verdict: the task ends that turn still meaning to report when the time comes, and nothing woke
    it (Ranker #65, 2026-12-27). Yours ends it, as a flow's next step does: something new to do."""
    assert "Waiting for 660 s" in timed_waits.add(c.s, {"kind": "time", "seconds": 660,
                                                         "then": "check both pipelines, then report"})
    sent = _send(c, by)
    assert timed_waits.pending(c.sid)                   # queued: nothing has ended it yet
    _queue_runs(c, monkeypatch, sent)
    if w := timed_waits._waits.get(c.sid):
        w["at"] = time.time() - 1                       # its 660 s are up
    timed_waits._tick()
    woke = [m for m in c.b.sent if m["sid"] == c.sid and m["sent_by"] == "mystical:wait"]
    assert bool(woke) == kept
    if kept:
        assert "You were waiting to: check both pipelines, then report." in woke[0]["prompt"]


@pytest.mark.parametrize("by, kept", KEEPS)
def test_its_butler_or_a_verdict_leaves_its_wait_on_another_session(c, monkeypatch, tmp_path, by, kept):  # noqa: F811
    """WaitForSession said the same of a prompt of yours (bridge/waits.py)."""
    monkeypatch.setattr(waits, "_path", lambda: str(tmp_path / "waits.json"))
    monkeypatch.setattr(waits, "_loaded", True)
    deploy = store.create_session(CHAT, "/shop", cwd=c.b.world.shop)["id"]
    monkeypatch.setattr(waits, "_waits", {c.sid: {"on": deploy, "title": "Deploy", "then": "merge once it lands",
                                                  "since": time.time(), "chat_id": CHAT}})
    assert waits.waiting(c.sid)
    _queue_runs(c, monkeypatch, _send(c, by))
    assert waits.waiting(c.sid) == kept


def test_the_board_reads_working_while_its_butlers_message_runs_then_the_timer(c, timer):  # noqa: F811
    """A wait its Butler's message left on is the task's between turns, not while one runs, and it is what the
    Butler hears when that turn ends: not "stopped", which read as done to it."""
    timed_waits.add(c.s, {"kind": "time", "seconds": 660, "then": "check both pipelines, then report"})
    c.begin("[from the Butler “Ranker”] Round 6: fix the description.", butler.SENT_BY)
    assert (c.live()["live"], c.live()["label"]) == ("working", "working…")
    c.end(result="Fixed. Both pipelines are still running, and I'll send the final report when they finish.")
    assert (c.live()["live"], c.live()["label"]) == ("waiting", timed_waits.label(timed_waits.pending(c.sid)))
    c.b.fire()
    told, = c.told()
    assert "[waiting]\n   waiting on a timer" in told["prompt"]


# --- a task on another machine --------------------------------------------------------------

@pytest.fixture
def far(c, monkeypatch):
    """The task's turns run on "arda" as another session. `says` is that session's status there, `turn` its last turn."""
    rid = f"r{time.time_ns()}"      # its own: a chat is found by it, and the test DB keeps the earlier ones
    store.set_node(c.sid, {"id": "arda", "project": {"arda": "/shop"}, "remote": {"arda": rid}})
    butler._set(c.t["id"], node="arda")
    p = SimpleNamespace(says={}, turn=None, up=True, rid=rid)

    def api(node, method, path, body=None, timeout=15, query=""):
        if not p.up:
            raise node_client.NodeError("offline", 0)
        if path == "/local/running":
            return {"status": {rid: p.says} if p.says else {}, "jobs": []}
        if path == f"/local/sessions/{rid}":
            return {"turns": [p.turn] if p.turn else [],
                    "events": [{"seq": 5, "turn_id": rid + "t", "type": "result", "result": "Green on arda."}]}
        raise AssertionError(path)
    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_trust, "remote", lambda n: {"id": n, "name": n})
    monkeypatch.setattr(node_mirror, "_status", {})
    p.look = lambda: node_mirror._ask_status("arda")
    p.waiting = {"state": "waiting", "kind": "checks", "label": "Waiting for checks", "then": "report",
                        "checks": [{"id": "chk-1", "command": "pytest"}], "since": 1.0}
    c.begin()
    c.end()
    p.says = p.waiting
    p.look()
    return p


def test_a_wait_on_another_machine_is_held_and_its_verdict_told_once(c, far):
    row = c.live()
    assert row["live"] == "waiting" and row["wait"]["checks"][0]["command"] == "pytest"
    c.b.fire()
    assert c.told() == [] and check_waits.held(c.sid)
    c.b.fire()                                          # the look-again timer, then its debounce
    c.b.fire()
    assert c.told() == []
    far.says = {"state": "working"}
    far.look()
    assert c.live()["live"] == "working"                # started there, not followed here yet
    c.begin("⧖ ok", "mystical:checks-passed")           # node_run.adopt
    c.end(result="Green.")
    c.b.fire()
    assert c.told() == []                               # its last word there is still "working": looked at again
    far.says = {}
    far.look()
    c.b.fire()
    c.b.fire()
    assert len(c.told()) == 1 and "Green." in c.told()[0]["prompt"]
    for _ in range(4):
        c.b.fire()
    assert len(c.told()) == 1


def test_a_good_first_check_on_another_machine_is_held(c, far):
    c.b.fire()
    c.begin("⧖ one", "mystical:checks-passed")          # its turn, followed here; the wait goes on there
    c.end(result="The first is green.")
    far.look()
    for _ in range(3):
        c.b.fire()
    assert c.told() == [] and c.live()["live"] == "waiting"
    c.begin("⧖ two", "mystical:checks-passed")
    c.end(result="Both green.")
    far.says = {}
    far.look()
    c.b.fire()
    c.b.fire()
    assert len(c.told()) == 1 and "Both green." in c.told()[0]["prompt"]


def test_a_failure_on_another_machine_is_told_at_once(c, far):
    c.begin("⧖ 1 failed", "mystical:checks-failed")     # before the first look
    c.b.fire()
    assert len(c.told()) == 1 and "Its checks failed" in c.told()[0]["prompt"]


def test_a_verdict_turn_too_short_to_follow_is_copied_once(c, far):
    c.b.fire()
    far.says, far.turn = {}, {"id": far.rid + "t", "status": "done", "prompt": "⧖ ok", "sent_by": "mystical:checks-passed"}
    far.look()
    c.b.fire()
    c.b.fire()
    assert len(c.told()) == 1 and "Green on arda." in c.told()[0]["prompt"]
    assert store.last_turn(c.sid)["id"] == far.rid + "t" and not node_run.take_checks_turn(c.sid, "arda")


def test_a_machine_that_goes_quiet_is_a_lost_wait(c, far):
    c.b.fire()
    far.up = False
    when, st = node_mirror._status["arda"]
    node_mirror._status["arda"] = (when - 60, st)
    c.b.fire()
    c.b.fire()
    assert [m["prompt"][:400] for m in c.told()] == []      # a blip
    node_mirror._status["arda"] = (when - 500, st)
    c.b.fire()
    c.b.fire()
    assert len(c.told()) == 1 and "no longer answers" in c.told()[0]["prompt"]
    for _ in range(4):
        c.b.fire()
    assert len(c.told()) == 1


def test_an_older_machine_that_never_says_checks_reads_as_before(c, far):
    far.says = {}
    far.look()
    c.b.fire()
    assert len(c.told()) == 1
