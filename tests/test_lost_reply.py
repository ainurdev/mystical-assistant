"""A reply to a card whose turn runs on a paired machine, when no answer comes back: neither taken nor
refused, said as such on each desktop route, and sent once (cardbind.UNKNOWN). The routes, jobs and store
are the real ones; the other machine is a function that takes the answer, or not, and then fails."""

import json
import socket
import subprocess
import threading
from types import SimpleNamespace

import pytest

from bridge import butler, butler_memory, node_client, node_run, queue_manager, runner
from tests.test_butler_reply_access import (  # noqa: F401 — w is the fixture
    LIMITED, ask, away, board, call, card, exact, on_far, w)

ONE = [{"header": "Env", "labels": ["one"]}]
WAYS = ["board", "older-board", "chat"]


@pytest.fixture(autouse=True)
def nothing_leaves(monkeypatch):
    def no(*a, **k):
        raise AssertionError("nothing here may start a turn or open a connection")

    def none(cmd, *a, **k):
        assert cmd[0] == "git", cmd     # a board looks its folder up: as on a machine without git
        raise FileNotFoundError("git")
    monkeypatch.setattr(socket.socket, "connect", no)
    monkeypatch.setattr(socket, "create_connection", no)
    monkeypatch.setattr(subprocess, "Popen", none)
    monkeypatch.setattr(runner, "start_streaming_job", no)


@pytest.fixture
def far(monkeypatch):
    """The machine that runs the task. `fails`: before or after it took the answer, or None."""
    f = SimpleNamespace(fails="after", status=0, took=[], posts=[], crossed=None)

    def api(node, method, path, body=None, timeout=0, query=""):
        if method != "POST":
            return {}
        f.posts.append((path, body))
        if f.crossed:
            f.crossed()
        if f.fails == "before":
            raise node_client.NodeError("timed out", f.status)
        if f.took:
            raise node_client.NodeError("no such pending request", 409)
        f.took.append(body)
        if f.fails:
            raise node_client.NodeError("timed out", f.status)
        return {}
    monkeypatch.setattr(node_client, "api", api)
    return f


def waiting(c, old=False):
    """A task there that waits on `c`. `old`: that machine gives its cards no name of their own."""
    return on_far(board(), c if old else {**c, "reply": "its-own"})


def tap(b, way, via="owner-phone", **kw):
    c = b.job.pending[0]
    body = {"request_id": c["request_id"], "behavior": "allow",
            **({"answers": ONE} if c["kind"] == "question" else {}), **kw}
    if way == "board":
        return call("POST", "/local/butler/reply", exact(b, **kw), via)
    if way == "older-board":
        return call("POST", "/local/butler/respond", {"session_id": b.s["id"], "task": b.t["id"], **body}, via)
    return call("POST", f"/local/run/{b.job.id}/respond", body, via)


@pytest.mark.parametrize("via", [None, "owner-phone"], ids=["desktop", "phone"])
@pytest.mark.parametrize("c", [ask(), card()], ids=["question", "permission"])
@pytest.mark.parametrize("status", [0, 502, 504])
@pytest.mark.parametrize("fails", ["before", "after"])
@pytest.mark.parametrize("way", WAYS)
def test_a_lost_reply_is_neither_taken_nor_refused_and_goes_once(way, fails, status, c, via, far):
    b = waiting(c)
    far.fails, far.status = fails, status
    got, code = tap(b, way, via)
    assert code == 504 and got["unknown"] is True and "ok" not in got and "nobody can say" in got["error"]
    assert len(far.posts) == 1 and len(far.took) == (fails == "after")
    assert [p["request_id"] for p in b.job.pending] == [c["request_id"]] and not b.job.events
    assert not (butler.task(b.t["id"])["note"] or "")
    # Only a new press sends again, and that machine still takes one.
    far.fails = None
    assert tap(b, way, via)[1] == (200 if fails == "before" else 409)
    assert len(far.posts) == 2 and len(far.took) == 1 and far.took[0]["reply"] == "its-own"


@pytest.mark.parametrize("status", [401, 403, 404, 409, 495])
@pytest.mark.parametrize("way", WAYS)
def test_a_refusal_there_stays_a_refusal(way, status, far):
    b = waiting(ask())
    far.fails, far.status = "before", status
    got, code = tap(b, way)
    assert code == 409 and "unknown" not in got and len(b.job.pending) == 1 and not far.took


def test_a_stale_card_and_a_device_that_may_not_are_refused_before_anything_is_sent(far):
    b = waiting(ask())
    assert tap(b, "board", reply="stale")[1] == 409 and tap(b, "chat", reply="stale")[1] == 409
    for via in LIMITED:
        assert [tap(b, way, via)[1] for way in WAYS] == [404] * 3
    assert not far.posts and len(b.job.pending) == 1


@pytest.mark.parametrize("fails", ["before", "after"])
def test_an_older_machine_is_as_unknown_and_never_gets_an_exact_reply(fails, far):
    b = waiting(ask(), old=True)
    far.fails = fails
    assert tap(b, "board")[1] == 409 and not far.posts
    for way in WAYS[1:]:
        b, far.took[:], far.posts[:] = waiting(ask(), old=True), [], []
        got, code = tap(b, way)
        assert code == 504 and got["unknown"] and "reply" not in far.posts[0][1] and len(far.posts) == 1


@pytest.mark.parametrize("status,code", [(0, 504), (409, 409)], ids=["lost", "refused"])
def test_that_machines_own_record_of_an_answer_isnt_dropped_with_ours(status, code, far):
    """Its event can come by on a poll while ours is on its way. Ours failed: that one is the record."""
    b = waiting(ask())
    ev = {"type": "question_answered", "request_id": "q-1", "answers": ONE, "seq": 7}
    far.status, far.crossed = status, lambda: node_run._mirror(b.job, ev) and pytest.fail("ours is on its way")
    assert tap(b, "chat")[1] == code
    assert [(e["type"], e["answers"]) for e in b.job.events] == [("question_answered", ONE)]
    # Taken as it should be: one record, ours.
    b = waiting(ask())
    far.fails, far.took[:] = None, []
    assert tap(b, "chat")[1] == 200 and len(b.job.events) == 1


def test_a_message_that_answers_the_tasks_question_doesnt_go_to_its_turn_as_well(far, monkeypatch):
    b, more = waiting(ask()), []
    monkeypatch.setattr(runner, "steer", lambda *a, **k: more.append(a) or True)
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: more.append(a) or "q")
    got, code = call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": "1", "text": "one"})
    assert code == 504 and got["unknown"] and not more and len(far.posts) == 1
    far.status, far.took[:] = 409, []
    far.fails = "before"            # refused, so not there: it goes to the turn, as before
    assert call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": "1", "text": "one"})[1] == 200
    assert len(more) == 1


@pytest.mark.parametrize("status,says", [(0, "nobody can say"), (409, "answered already")])
def test_the_butlers_own_answer_says_which(status, says, far, monkeypatch):
    b = waiting(ask())
    far.status = status
    monkeypatch.setattr(butler_memory, "validate_answer", lambda *a: None)
    with pytest.raises(butler.Refused, match=says):
        butler.answer(b.s, "1", ONE, "q-1", "u")
    assert len(far.posts) == 1 and not (butler.task(b.t["id"])["note"] or "")


@pytest.mark.parametrize("status", [0, 502, 504])
@pytest.mark.parametrize("sub", ["reply", "respond"])
def test_a_butler_that_lives_elsewhere_keeps_its_no_answer(sub, status, monkeypatch):
    """Already a 5xx, with one request made: its own machine's 504 comes through as one too."""
    s, body, calls = away(monkeypatch, node_client.NodeError("timed out", status))
    got, code = call("POST", f"/local/butler/{sub}", body, "owner-phone")
    assert code == 503 and "ok" not in got and len(calls) == 1


@pytest.mark.parametrize("fails", ["before", "after"])
def test_two_presses_at_once_are_one_answer_whatever_comes_back(fails, far):
    b, out = waiting(ask()), []
    far.fails, go = fails, threading.Event()
    far.crossed = lambda: go.wait(5)
    first = threading.Thread(target=lambda: out.append(tap(b, "chat")[1]))
    first.start()
    while not far.posts:
        go.wait(0.01)
    assert tap(b, "chat")[1] == tap(b, "board")[1] == 409      # one is on its way
    go.set()
    first.join(5)
    assert out == [504] and len(far.posts) == 1
    assert json.dumps(b.job.snapshot(0)["pending"]).count("q-1") == 1
