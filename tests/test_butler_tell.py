"""A message to a Butler's task goes to the attempt it was written for, or nowhere: not into a chat that was
cancelled or replaced since, on a machine it moved to since, or for a device that may not any more (butler.tell).
The board's real handlers, the Butler's real tools, the real queue, pump and start run here, up to
runner.start_streaming_job, runner.steer and the queue's own start, which only take note. Everything is invented."""

import json
import sys
import threading
from types import SimpleNamespace

import pytest

from bridge import butler, butler_activity, node_run, node_trust, queue_manager, runner, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import ADMIN, LATER, ROW, bare, column, pump, went  # noqa: F401
from tests.test_butler_one_hop import PEERS, _peers  # noqa: F401
from tests.test_butler_reply_access import FAR, ask, call, job_for, put, w  # noqa: F401

WORK = PEERS[1]
HERE = {"title": "Here", "brief": "b"}
LEFT = "The task was cancelled or started again before this went out."


@pytest.fixture
def q(went, monkeypatch):  # noqa: F811
    """The real prompt queue. `busy`: a turn it can't join runs. `took`: what steers do. `cards`: what the Butler's chat shows."""
    p = SimpleNamespace(busy=False, ran=[], steered=[], stopped=[], cards=[], took=lambda: False, went=went)

    def live(sid):
        j = job_for(sid)
        j.pending = []
        j.interrupt = lambda: p.stopped.append(sid) or setattr(j, "status", "done") or True
        return j

    def run(it):
        if p.busy:
            return None
        p.ran.append((it.session_id, it.prompt))
        return live(it.session_id).id

    def steer(sid, text, *a, **k):
        took = p.took()
        if took:
            p.steered.append((sid, text))
        return took
    p.live = live
    p.q = queue_manager.PreviewQueue(run, publish_fn=lambda *a: None, steer_fn=lambda *a, **k: False)
    monkeypatch.setattr(queue_manager, "enqueue", p.q.enqueue)
    monkeypatch.setattr(queue_manager, "get", lambda: p.q)
    monkeypatch.setattr(runner, "steer", steer)
    monkeypatch.setattr(butler, "queue_follow", lambda *a: None)        # a timer of its own
    monkeypatch.setattr(butler_activity, "note", lambda b, action, t, said="", **k: p.cards.append((action, said, k)))
    return p


def filed(b, row):
    assert call("POST", "/local/butler/add", {"session_id": b.s["id"], "tasks": [row]})[1] == 200
    return butler.tasks(b.s["id"])[-1]


def started(b, row, state=None):
    t = filed(b, row)
    pump(b)
    if state:
        butler._set(t["id"], state=state)
    t = butler.task(t["id"])
    assert t["session"] and t["state"] == (state or "running") and not t["note"]
    return t


def tell(b, t, who=None, text="NEW"):
    """By a person here, a paired device, or the Butler's agent. Whether it was taken."""
    if who == "agent":
        try:
            butler.tool(b.s, "butler_tell", {"task": t["id"], "text": text})
            return True
        except butler.Refused:
            return False
    return call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": t["id"], "text": text}, who)[1] == 200


def state(b, t, to):
    assert call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": t["id"], "state": to})[1] == 200


def cancel(b, t):
    state(b, t, "cancelled")


def again(b, t):
    state(b, t, "cancelled")
    state(b, t, "queued")


def again_and_started(b, t):
    again(b, t)
    pump(b)


def between(monkeypatch, do):
    """`do` happens right after the message's task was looked up."""
    real, todo = butler.find, [do]

    def find(*a, **k):
        t = real(*a, **k)
        if todo and sys._getframe(1).f_code.co_name == "tell":
            todo.pop()()
        return t
    monkeypatch.setattr(butler, "find", find)


def free(q, *sids):
    """The turn that was in the way is over."""
    q.busy = False
    for sid in sids:
        q.q.kick_session(sid)
        q.q.notify_job_done(sid, "gone", "done", "", None, None)


WHO = [None, "admin", "agent"]
ROWS = [HERE, ROW]
MOVES = [cancel, again, again_and_started]


# ── a task that hasn't started ───────────────────────────────────────────────

@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
@pytest.mark.parametrize("move", [*MOVES, lambda b, t: pump(b)], ids=["cancelled", "again", "again and started", "started"])
def test_words_for_a_brief_dont_reach_another_attempt(move, row, who, q, monkeypatch):
    b = bare()
    t = filed(b, row)
    seen = []
    between(monkeypatch, lambda: (move(b, t), seen.append((butler.task(t["id"]), column(t)))))
    assert not tell(b, t, who)
    assert [(butler.task(t["id"]), column(t))] == seen and "NEW" not in seen[0][0]["brief"]
    assert not q.ran and not any("NEW" in x for x in q.went) and "added" not in [c[0] for c in q.cards]


@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
def test_two_messages_at_once_lose_neither_silently(row, q, monkeypatch):
    b = bare()
    t = filed(b, row)
    between(monkeypatch, lambda: butler.tell(b.s, t["id"], "FIRST"))
    assert not tell(b, t, text="SECOND")
    assert tell(b, t, text="THIRD")
    pump(b)
    said, = q.went
    assert "FIRST" in said and "THIRD" in said and "SECOND" not in said


# ── a task that runs, or ran ─────────────────────────────────────────────────

@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
@pytest.mark.parametrize("was", ["running", "done", "failed"])
@pytest.mark.parametrize("when", ["looked", "steered"])
@pytest.mark.parametrize("move", MOVES)
def test_words_dont_follow_a_task_into_its_next_attempt_or_the_old_chat(move, when, was, row, who, q, monkeypatch):
    b = bare()
    t = started(b, row, was)
    seen = []

    def do():
        move(b, t)
        seen.append(butler.task(t["id"]))
    if when == "looked":
        between(monkeypatch, do)
    else:
        q.took = lambda: do() or False
    assert not tell(b, t, who)
    assert not q.ran and not q.steered and [butler.task(t["id"])] == seen
    free(q, t["session"])
    n = len(q.went)
    pump(b)                                     # the replacement starts by itself, once
    assert not q.ran and len(q.went) == n + (move is again) and not any("NEW" in x for x in q.went)
    now = butler.task(t["id"])
    assert now["state"] == ("cancelled" if move is cancel else "running")
    assert move is cancel or now["session"] not in (None, t["session"])


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
@pytest.mark.parametrize("move", MOVES)
def test_words_that_waited_in_the_queue_go_with_their_attempt(move, row, who, q):
    b = bare()
    t = started(b, row)
    q.busy = True
    assert tell(b, t, who)
    assert not q.ran
    q.q.enqueue(t["session"], text="mine", prompt="mine", images=[], model=None, effort=None, permission_mode=None,
                width=None, sel=[], surface="carry-on", chat_id=1, project="", sent_by="dashboard")
    move(b, t)
    now = butler.task(t["id"])
    free(q, t["session"])
    assert q.ran == [(t["session"], "mine")]                # what you typed into that chat is yours
    assert butler.task(t["id"]) == now
    assert [c for c in q.cards if c[0] == "failed"] == [("failed", "NEW", {"what": "message", "error": LEFT})]


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
def test_a_cancelled_task_takes_no_words(row, who, q):
    b = bare()
    t = started(b, row)
    cancel(b, t)
    now = butler.task(t["id"])
    q.took = lambda: True
    assert not tell(b, t, who) and not q.ran and not q.steered and butler.task(t["id"]) == now
    state(b, t, "queued")
    pump(b)
    t = butler.task(t["id"])
    assert tell(b, t, who) and [x[0] for x in q.steered] == [t["session"]]


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
def test_words_while_it_starts_dont_go_first(row, who, q, monkeypatch):
    b = bare()
    t = filed(b, row)
    got = []
    monkeypatch.setattr(butler, "_inherit", lambda *a: got.append(tell(b, t, who)))
    pump(b)
    assert got == [False] and not q.ran and len(q.went) == 1 and butler.task(t["id"])["state"] == "running"
    assert tell(b, t, who) and len(q.ran) == 1


# ── who may, and where to ────────────────────────────────────────────────────

@pytest.mark.parametrize("later", LATER)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
@pytest.mark.parametrize("kind", ["pending", "looked", "steered"])
def test_a_device_that_may_no_longer_sends_nothing(kind, row, later, q, w, monkeypatch):  # noqa: F811
    b = bare()
    t = filed(b, row) if kind == "pending" else started(b, row, "done")
    was = butler.task(t["id"])

    def lost():
        w.peers([p for p in [LATER[later]] if p])
    if kind == "steered":
        q.took = lambda: lost() or False
    else:
        between(monkeypatch, lost)
    assert not tell(b, t, "admin")
    assert not q.ran and not q.steered and butler.task(t["id"]) == was


@pytest.mark.parametrize("when", ["looked", "steered"])
def test_nor_does_the_agent_of_a_butler_whose_device_may_not(when, q, w, monkeypatch):  # noqa: F811
    for later in ("removed", "paired again", "a guest's", "turned off"):
        w.peers(PEERS)
        b = bare("node:admin")
        t, near = started(b, ROW, "done"), started(b, HERE, "done")
        q.took = lambda: False
        q.ran.clear()

        def lost(x=later):
            w.peers([p for p in [LATER[x]] if p])
        with pytest.MonkeyPatch.context() as mp:
            if when == "looked":
                between(mp, lost)
            else:
                q.took = lambda: lost() or False
            assert not tell(b, t, "agent")
        assert not q.ran and butler.task(t["id"])["state"] == "done"
        assert tell(b, near, "agent") and [x[0] for x in q.ran] == [near["session"]]     # its own machine's still


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("change", ["moved there", "moved here", "paired again"])
def test_words_dont_go_to_a_machine_they_werent_for(change, who, q, monkeypatch):
    b = bare()
    t = started(b, HERE if change == "moved there" else ROW, "done")
    real = node_trust.remote

    def do():
        if change == "paired again":
            monkeypatch.setattr(node_trust, "remote", lambda n: {**real(n), "paired": 9.0})
        else:
            node_run.set_node(store.get_session(t["session"]), FAR if change == "moved there" else "", "/shop")
    q.took = lambda: do() or False
    assert not tell(b, t, who) and not q.ran and butler.task(t["id"])["state"] == "done"
    q.took = lambda: False
    assert tell(b, t, who) and len(q.ran) == 1              # looked at again, it goes


# ── first come ───────────────────────────────────────────────────────────────

def test_words_that_were_taken_first_are_stopped_with_the_task(q, monkeypatch):
    b = bare()
    t = started(b, HERE, "done")
    inside, go, order = threading.Event(), threading.Event(), []
    real = q.q._run_fn

    def slow(it):
        inside.set()
        assert go.wait(5)
        order.append("went")
        return real(it)
    monkeypatch.setattr(q.q, "_run_fn", slow)
    one = threading.Thread(target=lambda: order.append(butler.tell(b.s, t["id"], "NEW") and "told"))
    two = threading.Thread(target=lambda: butler.update(b.s, t["id"], "cancelled") and order.append("cancelled"))
    one.start()
    assert inside.wait(5)
    two.start()
    two.join(0.2)
    assert two.is_alive()                                   # it waits for the message that is going out
    go.set()
    one.join(5)
    two.join(5)
    assert order[0] == "went" and sorted(order[1:]) == ["cancelled", "told"]
    assert q.stopped == [t["session"]] and butler.task(t["id"])["state"] == "cancelled"


def test_a_slow_machine_doesnt_hold_up_a_cancel(q):
    b = bare()
    t = started(b, ROW)
    q.live(t["session"]).node = FAR
    inside, go, got = threading.Event(), threading.Event(), []

    def slow():
        inside.set()
        assert go.wait(5)
        return False
    q.took = slow
    one = threading.Thread(target=lambda: got.append(tell(b, t)))
    one.start()
    assert inside.wait(5)
    two = threading.Thread(target=lambda: butler.update(b.s, t["id"], "cancelled"))
    two.start()
    two.join(3)
    late = two.is_alive()
    go.set()
    one.join(5)
    assert not late and got == [False] and not q.ran


# ── what goes on as before ───────────────────────────────────────────────────

@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
def test_a_message_still_goes_where_it_went(row, who, q):
    b = bare()
    t = started(b, row, "done")
    assert tell(b, t, who, "one") and butler.task(t["id"])["state"] == "running"       # it wakes a finished task
    assert [x[0] for x in q.ran] == [t["session"]] and q.ran[0][1].endswith("] one")
    assert [(c[0], c[1], c[2].get("was")) for c in q.cards if c[0] == "resumed"] == [("resumed", "one", "done")]
    q.took = lambda: True
    assert tell(b, t, who, "two") and q.steered[0][1].endswith("] two") and len(q.ran) == 1
    q.took, q.busy = (lambda: False), True
    assert tell(b, t, who, "three") and tell(b, t, who, "four")
    for sid, it in [(t["session"], x) for x in list(runner._jobs.values())]:
        it.status = "done"
        q.busy = False
        q.q.notify_job_done(sid, it.id, "done", "", None, None)
    assert [p.rsplit("] ", 1)[1] for _, p in q.ran] == ["one", "three"]
    q.q.notify_job_done(t["session"], next(x.id for x in runner._jobs.values() if x.status == "running"), "done", "", None, None)
    assert [p.rsplit("] ", 1)[1] for _, p in q.ran] == ["one", "three", "four"]


def test_a_turn_that_ends_meanwhile_still_takes_the_words(q, monkeypatch):
    b = bare()
    t = started(b, HERE)
    between(monkeypatch, lambda: butler._set(t["id"], state="done", note="ready"))
    assert tell(b, t) and len(q.ran) == 1 and butler.task(t["id"])["state"] == "running"


def test_the_words_still_answer_a_card_and_a_card_that_moved_on_isnt_got_around(q, monkeypatch):
    b = bare()
    t = started(b, HERE)
    j = job_for(t["session"], ask())
    monkeypatch.setattr(j, "respond", lambda *a, **k: True)
    assert tell(b, t) and not q.ran and not q.steered
    monkeypatch.setattr(j, "interrupt", lambda: True)
    monkeypatch.setattr(j, "respond", lambda *a, **k: cancel(b, t) or False)
    q.took = lambda: True
    assert not tell(b, t) and not q.ran and not q.steered


def test_one_task_cancelled_leaves_the_words_for_another(q):
    b = bare()
    one, two = started(b, HERE), started(b, HERE)
    q.busy = True
    assert tell(b, one) and tell(b, two)
    cancel(b, one)
    free(q, one["session"], two["session"])
    assert [x[0] for x in q.ran] == [two["session"]] and json.dumps(q.cards).count("failed") == 1


def met(monkeypatch, meanwhile):
    """`meanwhile` happens right after a board action's task was looked up, the first time."""
    real, todo = butler.find, [meanwhile]

    def find(*a, **k):
        t = real(*a, **k)
        if todo:
            todo.pop()()
        return t
    monkeypatch.setattr(butler, "find", find)


def do(b, t, to, who):
    """Cancel, Mark done, or the agent's own. Whether it was taken."""
    if who == "agent":
        try:
            butler.tool(b.s, "butler_task", {"task": t["id"], "state": to, "note": "n"})
            return True
        except butler.Refused:
            return False
    return call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": t["id"], "state": to}, who)[1] == 200


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
@pytest.mark.parametrize("to", ["cancelled", "failed"])
@pytest.mark.parametrize("was", ["failed", "cancelled", "queued"])
def test_a_late_cancel_leaves_the_next_attempt_alone(was, to, row, who, q, monkeypatch):
    """Looked up, then run again and told more, then cancelled: that cancel was for the attempt before."""
    b = bare()
    t = filed(b, row) if was == "queued" else started(b, row, was)
    seen = []

    def meanwhile():
        if was == "queued":
            state(b, t, "cancelled")            # an attempt that never got a chat
        state(b, t, "queued")
        pump(b)
        new = butler.task(t["id"])
        q.live(new["session"])
        q.busy = True
        assert tell(b, t)
        seen.append(butler.task(t["id"]))
    met(monkeypatch, meanwhile)
    assert not do(b, t, to, who)
    now, = seen
    assert butler.task(t["id"]) == now and now["state"] == "running" and not q.stopped
    q.busy = False
    q.q.notify_job_done(now["session"], "gone", "done", "", None, None)
    assert [x[0] for x in q.ran] == [now["session"]]        # and its words still go
    assert do(b, t, "cancelled", who) and butler.task(t["id"])["state"] == "cancelled"       # one that sees it, ends it


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", ROWS, ids=["here", "there"])
def test_a_cancel_reaches_the_turn_its_own_attempt_got_meanwhile(row, who, q, monkeypatch):
    """Looked up while it was queued, started, then cancelled: one attempt, so its new turn stops."""
    b = bare()
    t = filed(b, row)

    def meanwhile():
        pump(b)
        q.live(butler.task(t["id"])["session"])
    met(monkeypatch, meanwhile)
    assert do(b, t, "cancelled", who)
    now = butler.task(t["id"])
    assert now["state"] == "cancelled" and now["session"] and q.stopped == [now["session"]]


def test_another_tasks_retry_or_its_own_earlier_one_is_no_reason(q, monkeypatch):
    b = bare()
    one, two = started(b, HERE, "failed"), started(b, HERE)
    state(b, one, "queued")
    pump(b)
    met(monkeypatch, lambda: again(b, one))
    assert do(b, two, "cancelled", None) and butler.task(two["id"])["state"] == "cancelled"
    assert do(b, one, "cancelled", None)
