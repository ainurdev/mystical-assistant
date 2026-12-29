"""A Retro's card whose task runs on a paired machine, when that machine's answer is lost: said to be
unsure, never as answered before you or as sent, and nothing goes twice. The handlers, the jobs and the
DB are the real ones; the other machine is a function that takes the answer, or not, and then fails."""

import socket
import subprocess
from types import SimpleNamespace

import pytest

from bridge import cardbind, node_client, retro, runner
from tests.test_butler_reply_access import LIMITED, ask, board, call, card, on_far, w  # noqa: F401 — w is the fixture
from tests.test_retro_exact import draft, named, seen, send, started, state, told  # noqa: F401 — told too

UNSURE = "its card may not have been answered: look at the task"
STALE = "its card was answered before you sent this"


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
    f = SimpleNamespace(fails=None, status=0, took=[], posts=[], lost=False)

    def api(node, method, path, body=None, timeout=0, query=""):
        if method != "POST":
            return {}
        f.posts.append((path, body))
        if f.fails != "before":
            f.took.append(body)
        if f.fails:
            f.lost = not f.status or f.status >= 500
            raise node_client.NodeError("timed out", f.status)
        return {}
    monkeypatch.setattr(node_client, "api", api)
    return f


class _Neither:
    def __bool__(self):
        return False


def waiting(far, c, allow=True):
    """An open retro: its first item is the card there, answered in the draft, and its second a choice."""
    b = on_far(board(), {**c, "reply": "its-own"})
    if not hasattr(cardbind, "UNKNOWN"):
        # Until the node job tells a lost answer from a refused one itself, that one word is put in here.
        take = b.job.respond

        def respond(rid, **kw):
            far.lost = False
            return take(rid, **kw) or (_Neither() if far.lost else False)
        b.job.respond = respond
    started(b)
    draft(b, 0, picks=[0 if allow else 1], state="answered")
    draft(b, 1, picks=[1], state="answered")
    return b


@pytest.mark.parametrize("via", [None, "owner-phone"], ids=["desktop", "phone"])
@pytest.mark.parametrize("c", [ask(), card()], ids=["question", "permission"])
@pytest.mark.parametrize("status", [0, 502, 504])
@pytest.mark.parametrize("fails", ["before", "after"])
def test_a_lost_answer_is_unsure_and_nothing_goes_twice(fails, status, c, via, far, told):  # noqa: F811
    b = waiting(far, c)
    far.fails, far.status = fails, status
    body, it = named(b, via), seen(b, via)["items"][0]["id"]
    got, code = send(body, via)
    assert code == 200 and got["cards"] == {it: UNSURE} and got["missed"] == got["unsure"] == [it]
    assert got["told"] and got["outcome"] == "incomplete"
    assert UNSURE in told[0]["text"] and STALE not in told[0]["text"]
    assert len(far.posts) == 1 and len(far.took) == (fails == "after")
    # Again, also with that machine back: what was said then, and nothing sent or recorded again.
    far.fails = None
    assert send(body, via) == ({**got, "again": True}, 200)
    assert len(far.posts) == len(told) == 1 and len(far.took) == (fails == "after")
    assert [d["text"] for d in retro.decisions(b.s["id"])] == ["v2"] and len(b.job.pending) == 1


@pytest.mark.parametrize("status", [401, 403, 404, 409])
def test_a_refusal_there_is_not_unsure(status, far, told):  # noqa: F811
    b = waiting(far, card())
    far.fails, far.status = "before", status
    got, code = send(named(b))
    assert code == 200 and list(got["cards"].values()) == [STALE] and got["unsure"] == [] and len(got["missed"]) == 1
    assert len(far.posts) == len(told) == 1 and not far.took


@pytest.mark.parametrize("allow,said", [(True, "allowed"), (False, "denied")])
def test_an_answer_it_took_is_neither_missed_nor_unsure(allow, said, far, told):  # noqa: F811
    b = waiting(far, card(), allow)
    got, code = send(named(b))
    assert code == 200 and list(got["cards"].values()) == [said] and got["missed"] == got["unsure"] == []
    assert got["outcome"] == "sent" and [x["behavior"] for x in far.took] == ["allow" if allow else "deny"]


def test_a_stale_card_or_a_device_that_may_not_sends_nothing(far, told):  # noqa: F811
    b = waiting(far, card())
    body = named(b)
    for via in LIMITED:
        assert send(body, via)[1] == 404
    b.job.pending = [card(input={"command": "make deploy"}, reply="another")]
    assert send(body)[0]["code"] == "cards"
    assert state(b) == "ready" and not far.posts and not told


def test_the_older_submit_says_the_same(far, told):  # noqa: F811
    b = waiting(far, card())
    far.fails = "after"
    got, code = call("POST", "/local/butler/retro/submit", {"session_id": b.s["id"]})
    assert code == 200 and list(got["cards"].values()) == [UNSURE] and len(got["unsure"]) == len(far.posts) == 1
