"""A cancelled task whose checks still run: none of them wakes it, here or on the machine it ran on (bridge/check_waits.py)."""
import threading
import time
from types import SimpleNamespace

import pytest

from bridge import (butler, check_waits, gateway_tools as gt, node_client, node_peer, node_run, node_trust,
                    queue_manager, recovery, runner, state, store)
from bridge.dashboard import server as dash
from tests.test_butler import _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_check_waits import _restart, _until, _yield, c, fresh  # noqa: F401 — fixtures
from tests.test_spinoffs import CHAT, runs, world  # noqa: F401 — fixtures

GOOD = check_waits.SENT_BY + "passed"


class Turn:
    """A live turn: what runner._jobs holds, minus the child."""
    def __init__(self, sid, tid, sent_by=None, up=True):
        self.id, self.store_session_id, self.sent_by, self.up = tid, sid, sent_by, up
        self.status, self.events, self.pending, self.stopped = "running", [], [], 0
        self.interrupted, self.last_at, self.bg_tasks, self.result = False, time.time(), {}, ""

    def interrupt(self):
        if not self.up:
            return False                    # runner.Job before its child exists
        self.stopped += 1
        self.interrupted = True
        return True


@pytest.fixture
def q(c, monkeypatch, tmp_path):  # noqa: F811
    """The real queue under the task, starting turns that stay live until end()."""
    live = {}
    p = SimpleNamespace(live=live, ran=[], up=True, path=str(tmp_path / "queue.json"), on_run=None)

    def run(item):
        if any(t.store_session_id == item.session_id and t.status == "running" for t in live.values()):
            return None
        if p.on_run:
            p.on_run()
        tid = f"t{time.time_ns()}"
        store.start_turn(item.session_id, tid, item.prompt, None, sent_by=item.sent_by)
        live[tid] = Turn(item.session_id, tid, item.sent_by, p.up)
        p.ran.append(item)
        return tid

    def make():
        p.q = queue_manager.PreviewQueue(run_fn=run, interrupt_fn=lambda j: None, persist_path=p.path)
        monkeypatch.setattr(queue_manager, "_instance", p.q)

    def turn(sid, sent_by=None, prompt="go"):
        tid = f"t{time.time_ns()}"
        store.start_turn(sid, tid, prompt, None, sent_by=sent_by)
        live[tid] = Turn(sid, tid, sent_by)
        return live[tid]

    def end(t, status="done"):
        t.status = status
        store.finish_turn(t.id, status, 0, 1)
        p.q.notify_job_done(t.store_session_id, t.id, status, "", 0, 1)

    def waiting(sid):
        return [i["text"] for i in p.q.snapshot(sid)["items"] if i["status"] == "queued"]
    make()
    p.make, p.turn, p.end, p.waiting = make, turn, end, waiting
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: p.q.enqueue(sid, **kw))
    monkeypatch.setattr(runner, "get_job", live.get)
    monkeypatch.setattr(runner, "live_job", lambda sid: next(
        (t for t in live.values() if t.store_session_id == sid and t.status == "running"), None))
    return p


def _say(p, sid, text, by=None):
    return p.q.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None, width=None,
                       sel=[], surface="dashboard", chat_id=CHAT, project="/shop", sent_by=by)


def _cancel(c):  # noqa: F811
    butler.update(c.b.s, "#1", "cancelled")


# --- here ------------------------------------------------------------------------------

def test_a_late_verdict_is_kept_and_wakes_nobody(c, q):  # noqa: F811
    cid, = _yield(c)
    _cancel(c)
    assert not check_waits.finish(cid, "failed", "2 failed") and not check_waits.finish(cid, "passed", "again")
    r = check_waits._d["checks"][cid]
    assert (r["state"], r["verdict"], r["text"]) == ("cancelled", "failed", "2 failed")
    check_waits.resume()
    assert q.ran == [] and q.waiting(c.sid) == [] and not check_waits.held(c.sid)


def test_a_queued_verdict_leaves_the_queue_and_your_message_stays(c, q):  # noqa: F811
    cid = c.check()
    other = store.create_session(CHAT, "/shop", cwd=c.b.world.shop)
    theirs = check_waits.start(other, "x")
    q.q.pause(c.sid)
    check_waits.finish(cid, "passed", "9 passed")
    _say(q, c.sid, "also rename it")
    assert q.waiting(c.sid) == ["9 passed", "also rename it"]
    _cancel(c)
    assert q.waiting(c.sid) == ["also rename it"]
    assert check_waits._d["checks"][cid]["state"] == "passed" and check_waits._d["checks"][cid]["text"] == "9 passed"
    q.q.resume(c.sid)
    assert [i.prompt for i in q.ran] == ["also rename it"]
    check_waits.finish(theirs, "passed", "theirs")      # another chat's check is nobody's business here
    assert [i.prompt for i in q.ran] == ["also rename it", "theirs"]


@pytest.mark.parametrize("up", [True, False])
def test_the_turn_a_verdict_just_started_is_stopped_also_before_its_child_is_up(c, q, up):  # noqa: F811
    q.up = up
    cid = c.check()
    check_waits.finish(cid, "passed", "ok")
    t, = q.live.values()
    _cancel(c)
    if not up:
        assert not t.stopped
        t.up = True
        for tm in list(c.b.timers):
            if tm.fn.__qualname__.startswith("stop."):
                tm.fn(*tm.args)
    assert t.stopped and t.id in check_waits._d["cuts"][c.sid]["turns"]


def test_a_cancel_in_the_middle_of_a_delivery_waits_it_out(c, q):  # noqa: F811
    """finish() has the queue starting the verdict's turn when the cancel comes in."""
    cid = c.check()
    here, go = threading.Event(), threading.Event()
    q.on_run = lambda: (here.set(), go.wait(5))
    a = threading.Thread(target=check_waits.finish, args=(cid, "passed", "ok"))
    a.start()
    assert here.wait(5)
    z = threading.Thread(target=check_waits.cancel, args=(c.sid,))
    z.start()
    _until(lambda: check_waits._d["checks"][cid].get("silent"))
    go.set()
    a.join(5)
    z.join(5)
    t, = q.live.values()
    assert t.stopped and not a.is_alive() and not z.is_alive()


def test_a_verdict_past_its_last_look_when_the_cancel_comes_is_found_on_the_queue(c, q, monkeypatch):  # noqa: F811
    cid = c.check()
    q.q.pause(c.sid)
    here, go = threading.Event(), threading.Event()
    monkeypatch.setattr(check_waits, "_others", lambda *a: here.set() or go.wait(5) and "")
    a = threading.Thread(target=check_waits.finish, args=(cid, "passed", "ok"))
    a.start()
    assert here.wait(5)
    z = threading.Thread(target=check_waits.cancel, args=(c.sid,))
    z.start()
    time.sleep(0.3)
    go.set()
    a.join(5)
    z.join(5)
    assert q.waiting(c.sid) == [] and not z.is_alive()


def test_many_races_never_leave_a_verdict_to_wake_it(c, q):  # noqa: F811
    for _ in range(40):
        cid = c.check()
        gate = threading.Barrier(2)
        a = threading.Thread(target=lambda: (gate.wait(), check_waits.finish(cid, "passed", "ok")))
        z = threading.Thread(target=lambda: (gate.wait(), check_waits.cancel(c.sid)))
        [t.start() for t in (a, z)]
        [t.join(5) for t in (a, z)]
        assert q.waiting(c.sid) == []
        for t in list(q.live.values()):
            assert t.stopped, "a verdict's turn runs on in a cancelled task"
            q.end(t)
        q.live.clear()


def test_a_check_the_dying_turn_starts_never_runs(c, q):  # noqa: F811
    t = q.turn(c.sid, butler.SENT_BY)
    _cancel(c)
    assert t.stopped
    ran = []
    job = SimpleNamespace(id=t.id, add=lambda ev: None)
    old, gt._run_checks_now = gt._run_checks_now, lambda *a: ran.append(a)
    try:
        assert "no verdict" in gt.call(c.s, job, "run_checks", {"command": "echo 1 passed"})["content"][0]["text"]
    finally:
        gt._run_checks_now = old
    assert ran == [] and [r["state"] for r in check_waits._d["checks"].values()] == ["cancelled"]


def test_a_later_attempt_in_the_same_chat_works_as_any(c, q):  # noqa: F811
    old = c.check("old")
    _cancel(c)
    _say(q, c.sid, "carry on after all")
    t, = q.live.values()
    new = check_waits.start(c.s, "new", t.id)
    assert check_waits.began(new)
    check_waits.defer(new)
    assert "Waiting for" in c.wait(new)
    q.end(t)
    check_waits.finish(old, "passed", "old")
    assert len(q.ran) == 1
    check_waits.finish(new, "passed", "new")
    assert q.ran[-1].prompt == "new"
    kept = SimpleNamespace(id="kept")
    check_waits._d["cuts"][c.sid]["turns"].append(kept.id)      # a stopped turn whose process lives on takes your message
    check_waits.carried_on(c.sid, kept.id)
    assert check_waits.began(check_waits.start(c.s, "third", kept.id))


# --- a restart -----------------------------------------------------------------------------

def test_a_restart_brings_no_verdict_back(c, q, monkeypatch):  # noqa: F811
    """The bridge dies right after the cancel was noted, before the queue gave the verdicts up."""
    queued, running, open_ = c.check("queued"), c.check("running"), c.check("open")
    check_waits.finish(running, "passed", "running")
    t, = q.live.values()
    check_waits.finish(queued, "passed", "queued")
    _say(q, c.sid, "yours")
    with monkeypatch.context() as m, pytest.raises(ZeroDivisionError):
        m.setattr(check_waits, "_withdraw", lambda sid: 1 / 0)
        check_waits.cancel(c.sid)
    # --- boot, with what is on disk
    again = []
    monkeypatch.setattr(queue_manager, "_instance", queue_manager.PreviewQueue(
        run_fn=lambda it: again.append(it.prompt) or "j", interrupt_fn=lambda j: None, persist_path=q.path))
    _restart(monkeypatch)
    row = {"turn_id": t.id, "session_id": c.sid, "sent_by": GOOD, "started": store.turns_of(c.sid)[-1]["started"]}
    assert check_waits.cut_turn(row)
    monkeypatch.setattr(recovery.config, "AUTO_RESUME", True)
    recovery.recover(run=lambda *a, **k: again.append("resumed") if k["session_id"] == c.sid else None,     # the DB
                     notify=lambda *a, **k: None)                                    # is shared: others' turns are in it
    queue_manager.get().kick()
    assert again == ["yours"]
    assert check_waits._d["checks"][open_]["state"] == "cancelled"


def test_boot_resumes_your_turn_and_not_the_cancelled_ones(c, q, monkeypatch):  # noqa: F811
    monkeypatch.setattr(recovery.config, "AUTO_RESUME", True)
    monkeypatch.setattr(recovery.config, "is_owner", lambda chat: True)
    store.set_claude_session_id(c.sid, "claude-1")
    t = q.turn(c.sid, butler.SENT_BY)
    _cancel(c)
    got = []

    def boot():
        got.clear()
        recovery.recover(run=lambda chat, prompt, *a, **k: got.append(k["session_id"]), notify=lambda *a, **k: None)
        return c.sid in got
    assert not boot() and t.stopped
    q.live.clear()
    q.turn(c.sid, "dashboard", "carry on")
    assert boot()


# --- the machine that owns the checks -------------------------------------------------------

@pytest.fixture
def pair(c, q, monkeypatch):  # noqa: F811
    """The task's chat runs on homelab as `there`. Its calls go through that machine's own access rules and
    route; both sides share this process's store, under two chats."""
    there = store.create_session(CHAT, "/shop", origin="node:hub", cwd=c.b.world.shop)
    store.set_node(c.sid, {"id": "homelab", "project": {"homelab": "/shop"}, "remote": {"homelab": there["id"]}})
    butler._set(c.t["id"], node="homelab")
    p = SimpleNamespace(q=q, there=there, sid=there["id"], up=True, old=False, level="run", via="hub", calls=[])

    def api(node, method, path, body=None, timeout=15, query=""):
        if not p.up:
            raise node_client.NodeError("can't reach homelab", 0)
        sub = path[len("/local/"):]
        if p.old and sub == "checks/cancel":
            raise node_client.NodeError(*(("not found", 404) if p.level == "admin" else
                                          ("this device's access (run) doesn't include that", 403)))
        assert node_peer.allowed(p.level, method, sub)
        h = dash.Handler.__new__(dash.Handler)
        h.headers, h._t0, box = {"X-Mystical-Via-Node": p.via}, None, {}
        h._json = lambda obj, code=200: box.update(obj=obj, code=code)
        h._post_api(path, body)
        p.calls.append(body)
        if box["code"] >= 400:
            raise node_client.NodeError(box["obj"]["error"], box["code"])
        return box["obj"]
    monkeypatch.setattr(node_client, "api", api)

    ask_one = check_waits._ask_one

    def at_once(key):
        """An ask that takes no time. The other side counts `ago` back from when it reads it, so the trip moves
        the cancel later by as long as it took. These tests start turns milliseconds after a cancel, and on a
        busy machine one of those then counted as older than it."""
        now = time.time()
        with monkeypatch.context() as m:
            m.setattr(check_waits, "time", SimpleNamespace(time=lambda: now, sleep=time.sleep))
            ask_one(key)
    monkeypatch.setattr(check_waits, "_ask_one", at_once)
    monkeypatch.setattr(node_trust, "read", lambda: {"remotes": [{"id": "homelab", "name": "homelab"}], "peers": []})
    monkeypatch.setattr(check_waits.threading.Timer, "cancel", lambda self: None, raising=False)     # test_butler's fake has none
    monkeypatch.setattr(check_waits.threading, "Thread", _Now)

    def check(cmd="pytest", turn=None):
        cid = check_waits.start(there, cmd, turn)
        assert check_waits.began(cid)
        check_waits.defer(cid)
        return cid

    def later():
        """Its next round of asking, when it is due."""
        for r in check_waits._d["far"].values():
            r["next"] = 0
        check_waits._round()
    p.check, p.later = check, later
    p.row = lambda: butler.view_task(butler.task(c.t["id"]))
    return p


class _Now(threading.Thread):
    """The round of asking is over when the call that started it returns."""
    def start(self):
        super().start()
        if self.name == "checks-cancel":
            self.join(5)


def test_the_cancel_reaches_the_machine_with_no_turn_running(c, pair):  # noqa: F811
    cid = pair.check()
    check_waits.add(pair.there, {"checks": [cid], "then": "report"})
    assert runner.live_job(pair.sid) is None and runner.live_job(c.sid) is None
    _cancel(c)
    assert check_waits.pending(pair.sid) is None
    assert not check_waits.finish(cid, "passed", "9 passed") and pair.q.ran == []
    assert check_waits._d["checks"][cid]["verdict"] == "passed"
    row = pair.row()
    assert row["cancel"]["state"] == "confirmed" and row["label"] == "cancelled" and row["cancel"]["line"] == ""
    assert row["cancel"]["machines"][0]["checks"] == [{"id": cid, "command": "pytest", "state": "cancelled", "verdict": None}]


def test_a_verdict_queued_or_running_there_goes_too(c, pair):  # noqa: F811
    one, two = pair.check("one"), pair.check("two")
    check_waits.finish(one, "passed", "one")
    check_waits.finish(two, "passed", "two")
    t, = pair.q.live.values()
    _cancel(c)
    assert t.stopped and pair.q.waiting(pair.sid) == []


def test_an_offline_machine_is_asked_until_it_confirms_and_what_woke_there_meanwhile_stops(c, pair, monkeypatch):  # noqa: F811
    pair.up = False
    cid = pair.check()
    said = butler.tool(c.b.s, "butler_task", {"task": "#1", "state": "cancelled"})
    assert "Not confirmed everywhere" in said and "homelab doesn't answer" in said
    row = pair.row()
    assert row["cancel"]["state"] == "unreachable" and "may still wake it" in row["label"]
    # It doesn't know yet: the verdict wakes its agent, which starts another check.
    check_waits.finish(cid, "passed", "ok")
    t, = pair.q.live.values()
    more = pair.check("more", t.id)
    pair.later()
    assert pair.row()["cancel"]["state"] == "unreachable" and not t.stopped
    _restart(monkeypatch)                                       # and the bridge restarts before it is back
    pair.up = True
    for r in check_waits.far(c.sid):
        assert r["state"] == "unreachable"
    for r in check_waits._d["far"].values():
        r["next"] = 0
    check_waits.resume()
    assert pair.row()["cancel"]["state"] == "confirmed" and pair.row()["label"] == "cancelled"
    assert t.stopped and check_waits._d["checks"][more].get("silent")
    pair.q.end(t)
    n = len(pair.calls)
    pair.later()
    assert len(pair.calls) == n                                 # confirmed: not asked again


def test_a_late_cancel_leaves_a_later_attempt_there_alone(c, pair):  # noqa: F811
    pair.up = False
    old = pair.check("old")
    _cancel(c)
    check_waits.finish(old, "passed", "old")
    first, = pair.q.live.values()
    pair.q.end(first)
    mine = pair.q.turn(pair.sid, None, "carry on after all")
    kept = pair.check("kept", mine.id)
    pair.up = True
    pair.later()
    assert pair.row()["cancel"]["state"] == "confirmed"
    assert not mine.stopped and not check_waits._d["checks"][kept].get("silent")
    pair.q.end(mine)
    assert check_waits.finish(kept, "passed", "kept") and pair.q.ran[-1].prompt == "kept"


def test_a_verdicts_turn_you_wrote_into_is_yours(c, pair):  # noqa: F811
    pair.up = False
    old = pair.check("old")
    _cancel(c)
    check_waits.finish(old, "passed", "old")
    t, = pair.q.live.values()
    t.events.append({"type": "steer", "text": "use the other branch"})
    kept = pair.check("kept", t.id)
    pair.up = True
    pair.later()
    assert not t.stopped and not check_waits._d["checks"][kept].get("silent")


def test_the_turn_the_cancel_stopped_there_starts_no_check(c, pair):  # noqa: F811
    here, there = pair.q.turn(c.sid, butler.SENT_BY), pair.q.turn(pair.sid, butler.SENT_BY)
    here.remote_job = None                                      # still on its way there
    _cancel(c)
    assert pair.calls == [] and pair.row()["cancel"]["state"] == "asking"
    here.remote_job = there.id
    pair.later()
    assert pair.calls[-1]["turn"] == there.id and there.stopped
    assert not check_waits.began(check_waits.start(pair.there, "late", there.id))


@pytest.mark.parametrize("level", ["run", "admin"])
def test_an_older_machine_never_reads_as_confirmed_and_its_verdict_is_stopped_when_seen(c, pair, level):  # noqa: F811
    pair.old, pair.level = True, level
    _cancel(c)
    pair.later()
    row = pair.row()
    assert row["cancel"]["state"] == "older" and "older Mystical" in row["label"]
    old_words = "⧖ Your checks finished. `pytest -q`: 9 passed.\nFull output: /shop/.mystical/checks-last.log"
    assert not check_waits.stops(c.sid, "homelab", old_words + "\nWhy only 9?", "node:homelab")     # pasted, with a question
    assert not check_waits.stops(c.sid, "homelab", "⧖ Your checks finished. 9 passed.", "node:homelab")
    assert check_waits.stops(c.sid, "homelab", old_words, None) and check_waits.stops(c.sid, "homelab", "x", GOOD)
    assert check_waits.stops(c.sid, "homelab", old_words, "node:homelab")       # as node_run follows one
    assert not check_waits.stops(c.sid, "homelab", "carry on", None)
    assert not check_waits.stops(c.sid, "homelab", "carry on", "node:homelab")
    assert not check_waits.stops(c.sid, "homelab", old_words, "dashboard")
    store.start_turn(c.sid, f"y{time.time_ns()}", "carry on after all", None, sent_by="dashboard")
    assert not check_waits.stops(c.sid, "homelab", old_words, None)     # a later attempt's


def test_another_devices_chat_is_refused_and_says_so(c, pair):  # noqa: F811
    cid, pair.via = pair.check(), "guest"
    _cancel(c)
    assert pair.row()["cancel"]["state"] == "refused" and "refused" in pair.row()["label"]
    assert not check_waits._d["checks"][cid].get("silent")
    for bad in (None, "x", -1, True, float("nan")):
        pair.via = "hub"
        with pytest.raises(node_client.NodeError) as e:
            node_client.api("homelab", "POST", "/local/checks/cancel", {"session": pair.sid, "ago": bad})
        assert e.value.status == 400
    assert not check_waits._d["checks"][cid].get("silent")


def test_a_followed_verdict_of_an_unconfirmed_cancel_is_stopped(c, pair, monkeypatch):  # noqa: F811
    """node_run.adopt: the old machine's agent woke; this one can still press Stop."""
    pair.old = True
    _cancel(c)
    sent, job = [], {}
    monkeypatch.setattr(node_trust, "remote", lambda n: {"id": n, "name": n})
    monkeypatch.setattr(node_run, "_their_turn", lambda *a: (
        "⧖ Your checks finished. `make`: exit code 0.\nFull output: /shop/.mystical/checks-last.log", "node:homelab", "started on homelab", None, None))
    monkeypatch.setattr(node_run, "_resume", lambda j, cursor: job.update(j=j))
    monkeypatch.setattr(node_client, "api", lambda n, m, path, *a, **k: sent.append(path) or {})
    rjob = f"{time.time_ns():016x}"
    try:
        assert node_run.adopt(c.sid, "homelab", pair.sid, rjob)
        assert f"/local/run/{rjob}/interrupt" in sent
    finally:
        state.release_run(c.sid)
        runner._jobs.pop(rjob, None)
