"""A paired device's Retro folded into a running Codex turn goes once at most (bridge/retro_hold.py).
codex_app.steer answers False for a refusal, for a turn that is over and for no answer at all, and the last
one may have been taken. The queue, runner.steer, codex_app.steer and acp.Conn's request and dispatch are the
real ones; only what would go down the pipe is kept in a list, and a missing answer is waited for 50 ms."""

import threading
from itertools import count
from types import SimpleNamespace

import pytest

from bridge import acp, codex_app, runner, state, store
from tests.test_butler_reply_access import CHAT, board, call, card, w  # noqa: F401
from tests.test_retro_dispatch import PHONE, again
from tests.test_retro_exact import named, seen, send, told as _told  # noqa: F401
from tests.test_retro_folded import butler, once, turn, unknown
from tests.test_retro_retry import q, retry, row, sealed  # noqa: F401 — fixtures too


class Codex(acp.Conn):
    """`does` is what the app-server does with a turn/steer; `took` is what it has."""

    def __init__(self, does):
        self.does, self.took, self.asked, self.meanwhile = does, [], 0, lambda: None
        self._plock, self._pending, self._ids, self._closed, self._hide = threading.Lock(), {}, count(1), False, ()

    def request(self, method, params, timeout):
        return super().request(method, params, 0.05)

    def _send(self, msg):
        if msg["method"] != "turn/steer":
            return
        self.asked += 1
        if self.does in ("takes it", "takes it, no answer", "takes it, dies"):
            self.took.append(msg["params"]["input"][0]["text"])
        self.meanwhile()
        if self.does == "takes it":
            self._dispatch({"id": msg["id"], "result": {"turnId": "u"}})
        elif self.does == "refuses":
            self._dispatch({"id": msg["id"], "error": {"code": -32600, "message": "no active turn to steer"}})
        elif self.does == "takes it, dies":
            self._closed = True
            self._pending[msg["id"]][0].set()

    def kill(self):
        self._closed = True


LOST = ["takes it, no answer", "takes it, dies", "never sees it"]


def codex(b, q, monkeypatch, does):
    job = turn(b, q, monkeypatch, "codex")
    job.conn = Codex(does)
    job.turn = SimpleNamespace(sid="t", turn_id="u", _lock=threading.RLock(), done=False, closing=False,
                               finished=threading.Event())
    return job


def sent(q, monkeypatch, does, pictures=0, before=lambda job: None, **kw):
    b = butler(pictures)
    b.turn = codex(b, q, monkeypatch, does)
    before(b.turn)
    b.body, b.via = named(b, **kw), PHONE
    b.got, code = send(b.body)
    assert code == 200, b.got
    return b


def nothing_more(b, q):
    """Neither the end of the turn, nor the queue, nor a restart sends it again."""
    asked = b.turn.conn.asked
    q.end("done")
    q.q.kick()
    q.boot()
    q.q.kick()
    once(b, q)
    assert b.turn.conn.asked == asked


def test_the_butler_never_has_it_twice(q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, "takes it, no answer")
    q.end("done")
    q.q.kick()
    threading.Event().wait(0.2)
    had = ["folded in" for t in b.turn.conn.took if b.got["sent"] in t] + ["its own turn" for s in q.starts if s[1] == b.got["sent"]]
    assert had == ["folded in"], had


@pytest.mark.parametrize("pictures", [0, 1], ids=["text", "picture"])
@pytest.mark.parametrize("does", LOST)
def test_without_an_answer_it_is_unsure_and_never_goes_again(does, pictures, q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, does, pictures)
    assert b.turn.conn.asked == 1 and len(b.turn.conn.took) == (does != "never sees it")
    unknown(b.got, "unsure")
    nothing_more(b, q)
    unknown(again(b), "unsure")
    assert seen(b)["retro"]["delivery"] == again(b)["delivery"] == b.got["delivery"]
    it = row(q, b)
    assert it["status"] == "failed" and "isn't known" in it["error"] and "Not sent" not in it["error"]


@pytest.mark.parametrize("via", [None, PHONE], ids=["here", "device"])
@pytest.mark.parametrize("pictures", [0, 1], ids=["text", "picture"])
def test_retry_of_one_that_may_have_arrived_sends_nothing(pictures, via, q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, LOST[0], pictures)
    b.item = row(q, b)["id"]
    q.end("done")
    got, code = retry(b, via)
    assert code == 409 and "isn't known" in got["error"] and "already had it" not in got["error"]
    nothing_more(b, q)
    unknown(again(b), "unsure")


def test_taken_and_answered_it_is_delivered_once(q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, "takes it", 1)
    assert b.got["delivery"]["state"] == "delivered" and b.got["told"] and len(b.turn.conn.took) == 1
    b.item = row(q, b)["id"]
    assert "the Butler already had it" in retry(b)[0]["error"]
    nothing_more(b, q)
    assert again(b)["delivery"]["state"] == "delivered"


def test_a_refusal_looks_the_same_from_here_and_is_not_sent_again(q, monkeypatch):  # noqa: F811
    """codex_app.steer keeps the reason to itself, so this one can't be told from a lost answer."""
    b = sent(q, monkeypatch, "refuses")
    unknown(b.got, "unsure")
    nothing_more(b, q)


def _stopped(job):
    assert codex_app.cancel(job, 60)
    job._interrupt_timer.cancel()


@pytest.mark.parametrize("before", [
    _stopped, lambda job: job.turn.finished.set(), lambda job: setattr(job.turn, "done", True),
    lambda job: setattr(job.turn, "turn_id", None), lambda job: setattr(job.conn, "_closed", True),
    lambda job: setattr(job, "conn", None)], ids=["stopped", "finished", "done", "starting", "closed", "no process"])
def test_when_it_was_never_asked_it_waits_and_starts_once(before, q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, "takes it", 0, before)
    assert b.got["delivery"]["state"] == "waiting" and b.got["told"] is False and row(q, b)["status"] == "queued"
    assert not b.turn.conn or not b.turn.conn.asked
    q.end("done")
    assert q.wait(2)[1] == b.got["sent"]
    assert again(b)["delivery"]["state"] == "starting" and len(b.job.wrote) == 1


def test_a_stop_while_it_is_asked_changes_nothing(q, monkeypatch):  # noqa: F811
    for does, state_ in (("takes it", "delivered"), (LOST[0], "unsure")):
        b = sent(q, monkeypatch, does, 0, lambda job: setattr(job.conn, "meanwhile", lambda: _stopped(job)))
        assert b.got["delivery"]["state"] == state_
        nothing_more(b, q)
        q.starts.clear()


def test_one_another_machine_passed_on_is_unsure_too(q, monkeypatch):  # noqa: F811
    b = sent(q, monkeypatch, LOST[0], last=True)
    unknown(b.got, "unsure")
    nothing_more(b, q)


def test_sent_in_from_the_queue(q, monkeypatch):  # noqa: F811
    """The row's own button, pressed while it waits behind a turn that didn't take it at first."""
    b = sent(q, monkeypatch, LOST[0], 0, lambda job: setattr(job.turn, "turn_id", None))
    assert b.got["delivery"]["state"] == "waiting"
    b.turn.turn.turn_id = "u"
    got, code = call("POST", "/local/queue/steer", {"session_id": b.s["id"], "item_id": row(q, b)["id"]})
    assert code == 409 and got["why"] == "unsure" and "wasn't sent" not in got["error"]
    unknown(again(b), "unsure")
    nothing_more(b, q)


def test_a_restart_while_it_is_asked(q, monkeypatch):  # noqa: F811
    """The queue on disk has it waiting still, and the bridge dies before an answer."""
    b = sent(q, monkeypatch, LOST[0], 0, lambda job: setattr(job.turn, "turn_id", None))
    b.turn.turn.turn_id = "u"
    with open(q.q._path, encoding="utf-8") as f:
        disk = f.read()

    class Died(BaseException):
        pass

    def dies():
        raise Died
    b.turn.conn.meanwhile = dies
    with pytest.raises(Died):
        q.q.steer(b.s["id"], row(q, b)["id"])
    assert len(b.turn.conn.took) == 1
    with open(q.q._path, "w", encoding="utf-8") as f:
        f.write(disk)
    job = q.starts[0][0]
    state.release_run(b.s["id"]), runner._jobs.pop(job.id)
    store.finish_turn(job.id, "interrupted", None, 1)
    q.boot()
    q.q._cut.clear()
    q.q._q[b.s["id"]]["items"] = [it for it in q.q._q[b.s["id"]]["items"] if it.surface == "retro"]
    q.q.kick()
    q.wait(1)
    assert row(q, b)["status"] == "failed"
    unknown(again(b), "unsure")


def test_a_break_after_it_was_given_is_unsure(q, monkeypatch):  # noqa: F811
    b = butler(0)
    b.turn = codex(b, q, monkeypatch, "takes it")
    add = b.turn.add
    b.turn.add = lambda ev: (_ for _ in ()).throw(OSError("disk")) if ev["type"] == "steer" else add(ev)
    b.body, b.via = named(b), PHONE
    b.got, _ = send(b.body)
    assert len(b.turn.conn.took) == 1
    unknown(b.got, "unsure")
    nothing_more(b, q)


def test_other_prompts_keep_their_rules(q, monkeypatch):  # noqa: F811
    """Only a held Retro: an ordinary message Codex refused still waits for its turn."""
    b = butler(0)
    codex(b, q, monkeypatch, "refuses")
    q.q.enqueue(b.s["id"], text="hello", prompt="hello", images=[], model=None, effort=None, permission_mode=None,
                width=0, sel=[], surface="dashboard", chat_id=CHAT, project=b.dir)
    assert row(q, b)["status"] == "queued"
    q.end("done")
    assert q.wait(2)[1] == "hello"


def test_retry_of_a_folded_one_says_what_is_known(q, monkeypatch):  # noqa: F811
    """An ACP agent's, still in memory (test_retro_folded)."""
    b = butler(1)
    job = turn(b, q, monkeypatch, "kimi")
    job.conn = SimpleNamespace(_closed=False, notify=lambda *a: None)
    job.turn = acp.Turn(job, "Kimi")
    job.turn.sid, job.turn.tools["t"] = "s", ("Bash", 0.0, "execute")
    b.body, b.via = named(b), PHONE
    b.got, _ = send(b.body)
    unknown(b.got, "starting")
    b.item = row(q, b)["id"]
    for _ in range(2):          # while it waits there, and after the turn ended without it
        got, code = retry(b)
        assert code == 409 and "isn't known" in got["error"] and "already had it" not in got["error"]
        q.end("error")
    once(b, q)
