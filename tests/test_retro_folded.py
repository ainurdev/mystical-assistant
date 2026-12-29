"""What a paired device is told of a Retro folded into a turn that already runs (bridge/retro_hold.py). An
ACP agent takes no message in the middle of a turn: acp.soft_steer keeps it in this process's memory until the
turn there is cancelled, and it is gone when the agent or the bridge ends first. The queue, runner.steer and
acp.run_turn are the real ones; the agent is a stand-in object, so no process starts."""

import queue
import threading
import time
from types import SimpleNamespace

import pytest

from bridge import acp, retro, runner, store
from tests.test_butler_reply_access import board, card, put, w  # noqa: F401
from tests.test_retro_dispatch import PHONE, again, folder, other_turn
from tests.test_retro_exact import draft, named, seen, send, started, told as _told  # noqa: F401
from tests.test_retro_pictures import add
from tests.test_retro_retry import q, row, sealed  # noqa: F401 — fixtures too


class Agent:
    """acp.Conn's place: what it was given, and an answer to each prompt when the test says so."""

    def __init__(self, *a, **k):
        self._closed, self.prompts, self.sent, self.says = False, [], [], queue.Queue()

    def request(self, method, params, timeout):
        self.sent.append(method)
        if self._closed:
            raise acp.AcpClosed(method)
        if method != "session/prompt":
            return {"sessionId": "there"}
        self.prompts.append(params["prompt"][0]["text"])
        say = self.says.get(timeout=10)
        self._closed = self._closed or say in ("exit", "answer, exit")
        if say == "exit":
            raise acp.AcpClosed(method)
        return {"stopReason": "cancelled" if say == "cancelled" else "end_turn"}

    def notify(self, method, params):
        self.sent.append(method)

    def kill(self, *a):
        self._closed = True
    close = kill

    def tail(self, n=5):
        return ""


def turn(b, q, monkeypatch, agent):
    """The Butler's own turn, on this agent, in its folder."""
    other_turn(q, b.s["id"])
    job = q.starts[0][0]
    job.__class__, job.runtime, job.acp_account, job.needs_login = runner.AcpJob, "acp:" + agent, "", False
    job.conn = job.turn = None
    job.cwd, job.work_cwd = b.dir, None
    monkeypatch.setattr(runner.experimental, "enabled", lambda: True)
    return job


def until(what):
    end = time.monotonic() + 5
    while not what() and time.monotonic() < end:
        time.sleep(0.01)
    assert what()


def butler(pictures):
    b = board("dashboard", card())
    b.dir = folder()
    put(b.s["id"], "cwd", b.dir)
    b.s = store.get_session(b.s["id"])
    started(b)
    draft(b, 0, picks=[0], state="answered")
    draft(b, 1, picks=[1], state="answered")
    if pictures:
        add(b, 1)
    return b


@pytest.fixture(params=[0, 1], ids=["text", "picture"])
def f(request, q, monkeypatch):  # noqa: F811
    b = butler(request.param)
    b.turn = turn(b, q, monkeypatch, "kimi")
    monkeypatch.setattr(acp, "Conn", Agent)
    b.runs = threading.Thread(target=acp.run_turn, args=(b.turn,), daemon=True, kwargs=dict(
        argv=[], env={}, cwd=b.dir, label="Kimi", login_hint="", text="first", agent_session_id=None, opts={}))
    b.runs.start()
    until(lambda: b.turn.conn and b.turn.conn.prompts)
    b.agent = b.turn.conn
    b.turn.turn.tools["t1"] = ("Bash", 0.0, "execute")        # a tool runs: the message waits for it
    b.body, b.via = named(b), PHONE
    b.got, code = send(b.body)
    assert code == 200 and b.turn.turn.steers and b.agent.prompts == ["first"], "in memory only"

    def end():
        """What runner._run_streaming does once its agent's turn is over."""
        b.runs.join(5)
        store.finish_turn(b.turn.id, b.turn.status, None, 1)
        q.q.notify_job_done(b.s["id"], b.turn.id, b.turn.status, None, None, 1)
    b.end = end
    yield b
    b.agent.says.put("exit")
    b.runs.join(5)


def unknown(got, state):
    """Not said to have been passed on, in the words a phone has for that already."""
    assert got["delivery"]["state"] == state and got["told"] is False and got["outcome"] == "uncertain"
    assert got["pictures"]["sent"] is None


def once(b, q):
    """Nothing went again, and what the card and the decision got stands."""
    q.q.kick()
    q.wait(1)
    assert len(b.job.wrote) == 1 and len(retro.decisions(b.s["id"])) == 1
    assert again(b)["cards"] == b.got["cards"] and again(b)["missed"] == again(b)["unsure"] == []


def test_kept_in_memory_it_is_not_said_to_be_delivered(f, q):  # noqa: F811
    unknown(f.got, "starting")
    assert again(f) == {**f.got, "again": True} and seen(f)["retro"]["delivery"] == f.got["delivery"]
    once(f, q)


@pytest.mark.parametrize("how", ["the agent dies", "it answers and leaves", "Stop", "the bridge dies", "it dies as it is given"])
def test_lost_before_the_agent_got_it_is_unsure(how, f, q):  # noqa: F811
    if how == "the bridge dies":
        store.finish_turn(f.turn.id, "interrupted", None, 1)       # boot's word for it; nobody saw the end
    else:
        if how == "Stop":
            assert f.turn.interrupt() is True
        if how == "it dies as it is given":
            def gone(method, *a):
                raise acp.AcpClosed(method)
            f.agent.request = gone          # the prompt that runs now is answered; the next one meets this
        f.agent.says.put({"the agent dies": "exit", "it answers and leaves": "answer, exit"}.get(how, "cancelled"))
        f.end()
    assert f.agent.prompts == ["first"]
    unknown(again(f), "unsure")
    assert "Look at its chat" in again(f)["delivery"]["why"]
    assert seen(f, None)["retro"]["delivery"] == again(f)["delivery"]
    once(f, q)


def test_given_to_the_agent_it_is_delivered_once_that_is_known(f, q):  # noqa: F811
    f.agent.says.put("cancelled")
    until(lambda: len(f.agent.prompts) == 2)
    assert f.got["sent"] in f.agent.prompts[1]
    unknown(again(f), "starting")       # nothing here has said so yet
    f.agent.says.put("end")
    f.end()
    got = again(f)
    assert got["delivery"] == {"state": "delivered", "why": ""} == seen(f)["retro"]["delivery"]
    assert got["told"] is True and got["outcome"] == "sent" and got["pictures"]["sent"] == got["pictures"]["saved"]
    once(f, q)


def test_an_older_review_is_still_asked_for_by_its_id(f):
    f.agent.says.put("answer, exit")
    f.end()
    first = f.body["retro"]
    f.s = store.get_session(f.s["id"])
    started(f)
    assert seen(f)["retro"]["id"] != first and "delivery" not in seen(f)["retro"]
    assert retro.view(f.s, first)["retro"]["delivery"]["state"] == again(f)["delivery"]["state"] == "unsure"


@pytest.mark.parametrize("took", [True, False], ids=["took it", "refused"])
@pytest.mark.parametrize("agent", ["claude", "codex"])
def test_one_that_takes_it_into_its_turn_has_it(agent, took, q, monkeypatch):  # noqa: F811
    b, got = butler(0), []

    def give(*a):
        got.append(a)
        if not took and agent == "codex":
            raise acp.AcpError(-32600, "no active turn")
        return took
    if agent == "claude":
        other_turn(q, b.s["id"])
        job = q.starts[0][0]
        job.proc, job.cwd, job.work_cwd, job._write_stdin = object(), b.dir, None, give
    else:
        job = turn(b, q, monkeypatch, "codex")
        job.conn = SimpleNamespace(_closed=False, request=give)
        job.turn = SimpleNamespace(sid="t", turn_id="u", _lock=threading.RLock(), done=False, closing=False,
                                   finished=threading.Event())
    b.body, b.via = named(b), PHONE
    said, code = send(b.body)
    assert code == 200 and len(got) >= 1
    # Codex's refusal can't be told from a lost answer (test_retro_codex); a write that failed gave nothing.
    no = ("waiting", "queued", "starting") if agent == "claude" else ("unsure", "failed", "unsure")
    now, item, then = ("delivered", "done", "delivered") if took else no
    assert said["delivery"]["state"] == now and said["told"] is took
    assert row(q, b)["status"] == item
    q.end("error")
    assert again(b)["delivery"]["state"] == then, "received, whatever became of the turn"


def test_a_turn_of_its_own_that_was_stopped_is_unsure(q):  # noqa: F811
    """An agent's own turn is recorded as done when it was stopped, also before it got the message."""
    b = butler(0)
    b.body, b.via = named(b), PHONE
    assert send(b.body)[1] == 200
    job = q.wait(1)[0]
    store.append_event(b.s["id"], job.id, {"type": "stopped"})
    q.end("done")
    unknown(again(b), "unsure")
