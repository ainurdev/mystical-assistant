"""A Butler's message that waited in the queue is asked about again right before it goes (butler.may_go,
queue_manager): the attempt, the place and the sender it was for, also after a restart. The board's handlers, the
queue with its file and its own way to start a turn are the real ones, up to runner.start_streaming_job and the
queue's steer, which only take note. Everything is invented."""

import json
import uuid
from types import SimpleNamespace

import pytest

from bridge import butler, butler_activity, cardbind, node_run, node_trust, queue_manager, runner, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import ADMIN, LATER, ROW, bare, went  # noqa: F401
from tests.test_butler_one_hop import _peers  # noqa: F401
from tests.test_butler_reply_access import FAR, call, job_for, w  # noqa: F401
from tests.test_butler_tell import HERE, WHO, started, tell

WAYS = ["a turn", "a follow-up", "sent now", "sent now as a turn"]


@pytest.fixture
def p(went, monkeypatch, tmp_path):  # noqa: F811
    p = SimpleNamespace(busy=False, idle=None, took=False, out=[], cards=[], file=tmp_path / "queue.json", during=None)

    def start(chat_id, prompt, *a, session_id=None, job_id=None, sent_by=None, origin=None, **k):
        if p.busy:
            return None
        if origin == "preview-queue":
            p.out.append((session_id, prompt.rsplit("] ", 1)[-1]))
        jid = job_id or uuid.uuid4().hex
        store.start_turn(session_id, jid, prompt, None, sent_by=sent_by)
        return SimpleNamespace(id=jid, refusal=None)

    def steer(sid, text, *a, **k):
        if p.during:
            p.during()
        if p.took is True:
            p.out.append((sid, text.rsplit("] ", 1)[-1]))
        return p.took

    def make():
        """The queue as it comes up after a restart, from its file."""
        p.q = queue_manager.PreviewQueue(queue_manager._default_run_fn, publish_fn=lambda *a: None, persist_path=str(p.file),
                                         steer_fn=steer, idle_job_fn=lambda sid: p.idle)
        monkeypatch.setattr(queue_manager, "enqueue", p.q.enqueue)
        monkeypatch.setattr(queue_manager, "get", lambda: p.q)
    p.make = make
    make()
    monkeypatch.setattr(runner, "start_streaming_job", start)
    monkeypatch.setattr(runner, "steer", lambda *a, **k: False)
    monkeypatch.setattr(runner, "get_job", lambda jid: None)
    monkeypatch.setattr(butler, "queue_follow", lambda *a: None)
    monkeypatch.setattr(butler_activity, "note", lambda b, action, t, said="", **k: p.cards.append((action, said, k.get("error"))))
    return p


def mine(p, sid, text="mine"):
    return p.q.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None, width=None,
                       sel=[], surface="dashboard", chat_id=1, project="", sent_by="dashboard", run_job_id=f"r-{sid}-{text}")


def waits(p, b, t, who=None, text="NEW"):
    """Told while its chat is busy."""
    p.busy = True
    assert tell(b, t, who, text)
    p.busy = False
    return next(i["id"] for i in items(p, t) if i["text"].endswith(text))


def items(p, t):
    return p.q.snapshot(t["session"])["items"]


def go(p, t, way, qid):
    """The queue gets to it."""
    sid = t["session"]
    p.idle, p.took = None, way in ("a follow-up", "sent now")
    if way == "a follow-up":
        p.busy, p.idle = True, "child"
        p.q.kick_session(sid)
    elif way == "a turn":
        p.q.kick()
    else:
        return p.q.steer(sid, qid)


def held_back(p, t, qid, why=""):
    row = next(i for i in items(p, t) if i["id"] == qid)
    failed = [c for c in p.cards if c[0] == "failed"]
    return (row["status"] == "failed" and why in row["error"] and [(c[1], c[2]) for c in failed] == [("NEW", row["error"])]
            and (t["session"], "NEW") not in p.out)


def ended(state):
    """The row says so and the queue wasn't cleaned: Mystical stopped in between."""
    return lambda b, t, w, mp: butler._set(t["id"], **state)


def moved(b, t, w, mp):  # noqa: F811
    s = store.get_session(t["session"])
    node_run.set_node(s, "" if node_run.current(s) else FAR, "/shop")


def repaired(b, t, w, mp):  # noqa: F811
    real = node_trust.remote
    mp.setattr(node_trust, "remote", lambda n: {**real(n), "paired": 9.0})


def bind(**kw):
    def change(b, t, w, mp):  # noqa: F811
        it, = (i for i in queue_manager.get()._q[t["session"]]["items"] if i.task)
        it.task = {**it.task, **kw} if kw else None
    return change


CHANGES = {"cancelled": ended({"state": "cancelled"}), "started again": ended({"state": "queued", "session": None}),
           "on its next attempt": ended({"session": "another"}), "cleared": ended({"cleared": 1}), "moved": moved,
           "no binding": bind(), "a binding that says nothing": bind(who=None), "for another chat": bind(session="x")}


# ── what may not go any more ─────────────────────────────────────────────────

@pytest.mark.parametrize("again", [False, True], ids=["", "after a restart"])
@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("change", CHANGES)
@pytest.mark.parametrize("row", [HERE, ROW], ids=["here", "there"])
def test_what_changed_while_it_waited_stops_it(row, change, way, again, p, w, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, row)
    qid = waits(p, b, t)
    CHANGES[change](b, t, w, monkeypatch)
    now = butler.task(t["id"])
    if again:
        p.q._save()
        p.make()
    assert go(p, t, way, qid) in (None, (False, "gone"))
    assert held_back(p, t, qid) and not p.out and butler.task(t["id"]) == now
    p.busy, p.idle = False, None
    p.q.kick()
    assert p.q.retry(t["session"], qid) is None          # by hand it is asked again
    assert not p.out and items(p, t)[0]["status"] == "failed"


@pytest.mark.parametrize("again", [False, True], ids=["", "after a restart"])
@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("later", LATER)
@pytest.mark.parametrize("row", [HERE, ROW], ids=["here", "there"])
def test_a_device_that_lost_its_access_meanwhile_sends_nothing(row, later, way, again, p, w):  # noqa: F811
    b = bare()
    t = started(b, row)
    qid = waits(p, b, t, "admin")
    w.peers([x for x in [LATER[later]] if x])
    if again:
        p.make()
    go(p, t, way, qid)
    assert held_back(p, t, qid, "The device it came from")
    w.peers([ADMIN])                                        # the same pairing, allowed again: by hand
    p.idle, p.busy = None, False
    p.q.kick()
    assert not p.out
    p.q.retry(t["session"], qid)
    assert p.out == [(t["session"], "NEW")]


@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("later", LATER)
def test_nor_does_the_agent_of_that_devices_butler_there(later, way, p, w):  # noqa: F811
    b = bare("node:admin")
    far, near = started(b, ROW), started(b, HERE)
    qid, ok = waits(p, b, far, "agent"), waits(p, b, near, "agent")
    w.peers([x for x in [LATER[later]] if x])
    go(p, far, way, qid)
    assert held_back(p, far, qid)
    p.busy = False
    go(p, near, way, ok)
    assert (near["session"], "NEW") in p.out                # its own machine's still


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("way", WAYS)
def test_a_machine_paired_again_is_another_one(way, who, p, w, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, ROW)
    qid = waits(p, b, t, who)
    repaired(b, t, w, monkeypatch)
    go(p, t, way, qid)
    assert held_back(p, t, qid, "just changed")


def test_a_device_doesnt_reach_a_turn_on_a_machine_the_chat_was_moved_from(p, w):  # noqa: F811
    """The chat runs here next, which that device may write to; the turn that is still up is elsewhere."""
    b = bare("node:work")
    t = started(b, HERE)
    job_for(t["session"], cls=node_run._job_class(), node=FAR).pending = []
    assert not tell(b, t, "work") and tell(b, t, "admin") is False and not p.out
    assert tell(b, t)                                       # you, at this machine


# ── what still goes, once ────────────────────────────────────────────────────

@pytest.mark.parametrize("again", [False, True], ids=["", "after a restart"])
@pytest.mark.parametrize("way", WAYS)
@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("row", [HERE, ROW], ids=["here", "there"])
def test_it_goes_once_when_nothing_changed(row, who, way, again, p):
    b = bare()
    t = started(b, row)
    qid = waits(p, b, t, who)
    butler._set(t["id"], state="done", note="ready")        # its turn ended: the same attempt
    if again:
        p.make()
    go(p, t, way, qid)
    p.busy, p.idle = False, None
    p.q.kick()
    assert p.out == [(t["session"], "NEW")] and not [c for c in p.cards if c[0] in ("failed", "unsure")]


@pytest.mark.parametrize("way", ["a turn", "sent now as a turn"])
def test_started_and_not_written_down_isnt_sent_again(way, p):
    b = bare()
    t = started(b, HERE)
    qid = waits(p, b, t)
    disk = p.file.read_text()
    go(p, t, way, qid)
    assert p.out == [(t["session"], "NEW")]
    p.out.clear()
    p.file.write_text(disk)                                 # Mystical stopped before the queue was saved
    p.make()
    p.q.kick()
    assert not p.out and held_back(p, t, qid, butler.STARTED)
    p.cards.clear()
    p.q.retry(t["session"], qid)                            # by hand, once more
    assert p.out == [(t["session"], "NEW")]


@pytest.mark.parametrize("way", ["a follow-up", "sent now"])
def test_nor_one_that_was_on_its_way_into_a_turn(way, p):
    b = bare()
    t = started(b, HERE)
    qid, disk = waits(p, b, t), []
    p.during = lambda: disk.append(p.file.read_text())
    go(p, t, way, qid)
    assert p.out == [(t["session"], "NEW")]
    p.out.clear()
    p.during, p.busy, p.idle = None, False, None
    p.file.write_text(disk[0])
    p.make()
    p.q._save()                                             # something else is queued, and a second restart
    p.make()
    p.q.kick()
    assert not p.out and held_back(p, t, qid, butler.STARTED)


def test_a_cut_turn_that_is_carried_on_takes_it_along(p):
    b = bare()
    t = started(b, HERE)
    qid = waits(p, b, t)
    go(p, t, "a turn", qid)
    p.make()
    assert p.q.adopt(t["session"], items_run(p, t, qid), "carried") and items(p, t)[0]["status"] == "running"
    p.q.kick()
    assert p.out == [(t["session"], "NEW")]


def items_run(p, t, qid):
    return next(i.run_job_id for i in p.q._q[t["session"]]["items"] if i.id == qid)


@pytest.mark.parametrize("way", ["a follow-up", "sent now"])
def test_one_nobody_can_say_arrived_isnt_sent_again(way, p):
    b = bare()
    t = started(b, ROW)
    qid = waits(p, b, t)
    p.took = cardbind.UNKNOWN
    p.busy, p.idle = way == "a follow-up", "child" if way == "a follow-up" else None
    got = p.q.kick_session(t["session"]) if p.idle else p.q.steer(t["session"], qid)
    assert got in (None, (False, "gone"))
    row, = items(p, t)
    assert (row["status"], row["error"]) == ("failed", butler.UNSURE) and p.cards[-1] == ("unsure", "NEW", butler.UNSURE)
    p.took, p.busy, p.idle = False, False, None
    p.q.kick()
    p.make()
    p.q.kick()
    assert not p.out


# ── nobody else's messages ───────────────────────────────────────────────────

@pytest.mark.parametrize("again", [False, True], ids=["", "after a restart"])
def test_your_own_messages_go_past_it_and_are_never_asked(again, p, monkeypatch):
    b = bare()
    t = started(b, HERE)
    p.busy = True
    mine(p, t["session"], "one")
    assert tell(b, t)
    mine(p, t["session"], "two")
    p.busy = False
    butler._set(t["id"], state="cancelled")
    asked, real = [], butler.may_go
    monkeypatch.setattr(butler, "may_go", lambda it: asked.append(it.sent_by) or real(it))
    if again:
        p.make()
    p.q.kick()
    p.q.notify_job_done(t["session"], f"r-{t['session']}-one", "done", "", None, None)
    assert p.out == [(t["session"], "one"), (t["session"], "two")] and asked == [butler.SENT_BY]


def test_yours_in_an_unsure_steer_is_as_it_was(p):
    b = bare()
    t = started(b, HERE)
    p.busy = True
    qid = mine(p, t["session"])
    p.took = cardbind.UNKNOWN
    assert p.q.steer(t["session"], qid) == (False, "busy") and items(p, t)[0]["status"] == "queued"


def test_nobody_outside_says_or_sees_what_it_is_for(p, w):  # noqa: F811
    b = bare()
    t = started(b, HERE)
    qid = waits(p, b, t, "admin")
    assert "task" not in items(p, t)[0] and "paired" not in json.dumps(items(p, t))
    it, = p.q._q[t["session"]]["items"]
    assert it.task["who"] == {"by": "you", "dev": "admin", "paired": 1.0} and it.task["session"] == t["session"]
    other = started(b, HERE)["session"]
    assert "move" not in items(p, t)[0]["can"] and p.q.move(t["session"], qid, other) == "gone"
    # A device that names itself the Butler on the queue's own route gets no binding, so nothing goes.
    said = call("POST", "/local/queue/enqueue", {"session_id": other, "text": "NEW", "sent_by": butler.SENT_BY,
                                                 "task": {**it.task, "session": other}}, "admin")
    assert said[1] == 200 and [i.task for i in p.q._q[other]["items"]] == [None]
    assert not p.out and p.q.snapshot(other)["items"][0]["error"] == butler.UNBOUND


def test_a_message_for_a_chat_that_is_no_task_here_goes_as_before(p):
    """Another machine's Butler has its task here: that machine asks for it."""
    sid = store.create_session(1, "/shop", origin="node:work")["id"]
    p.q.enqueue(sid, text="x", prompt="x", images=[], model=None, effort=None, permission_mode=None, width=None, sel=[],
                surface="dashboard", chat_id=1, project="", sent_by=butler.SENT_BY, run_job_id=f"r-{sid}")
    assert p.out == [(sid, "x")]


def test_a_check_that_breaks_sends_nothing(p, monkeypatch):
    b = bare()
    t = started(b, HERE)
    qid = waits(p, b, t)
    monkeypatch.setattr(butler, "_aim", lambda sid: 1 / 0)
    go(p, t, "a turn", qid)
    assert held_back(p, t, qid, "couldn't check")


def test_access_that_ends_as_it_is_queued_leaves_the_task_as_it_was(p, w, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, HERE, "done")
    real = p.q.enqueue
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: w.peers([]) or real(*a, **k))
    assert not tell(b, t, "admin") and not p.out and butler.task(t["id"])["state"] == "done"
    assert [c[0] for c in p.cards if c[1] == "NEW"] == ["failed"]


def test_an_older_mystical_keeps_your_own_messages(p):
    """It drops a row with a field it doesn't know, so only a Butler's bound message has one."""
    b = bare()
    t = started(b, HERE)
    waits(p, b, t)
    p.busy = True
    mine(p, t["session"])
    rows = json.loads(p.file.read_text())[t["session"]]["items"]
    assert [(r["text"].endswith("NEW"), "task" in r) for r in rows] == [(True, True), (False, False)]
