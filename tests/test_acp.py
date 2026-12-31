"""acp.py against tests/fake_acp_agent.py: mapping, cards, Stop, resume vs
load, -32601, -32000, junk stdout, crashes (Review Focus 3 and 4)."""
import json
import os
import sys
import threading
import time
import types

import pytest

from bridge import askcmd, acp

FAKE = os.path.join(os.path.dirname(__file__), "fake_acp_agent.py")


class FakeJob:
    def __init__(self):
        self.events, self.pending, self.texts, self.todos = [], [], [], []
        self.ctx_tokens = self.cost = self.result = self.error_msg = self.elapsed = None
        self.status, self.boot, self.model = "running", "starting", None
        self.started = self.last_at = time.time()
        self.interrupted = self.timed_out = False
        self.agent_session_id = self.conn = self.turn = self._interrupt_timer = None
        self.awaited = []
    def add(self, ev): self.events.append(ev); self.last_at = time.time()
    def add_pending(self, e): self.pending.append(e)
    def clear_pending(self): self.pending = []
    def talking(self): self.boot = None
    def awaiting(self, kind): self.awaited.append(kind)
    def types(self): return [e["type"] for e in self.events]


def _run(tmp_path, script, *, sid=None, opts=None, job=None, background=False, **extra):
    log = tmp_path / "log.jsonl"
    env = {**os.environ, "FAKE_ACP": json.dumps(script), "FAKE_ACP_LOG": str(log)}
    job = job or FakeJob()
    kw = dict(argv=[sys.executable, FAKE], env=env, cwd=str(tmp_path), label="Fake",
              login_hint="run fake login", text="hello", agent_session_id=sid,
              opts=opts or {}, on_session=lambda s: job.__dict__.setdefault("saved", s), **extra)
    if background:
        t = threading.Thread(target=acp.run_turn, args=(job,), kwargs=kw, daemon=True)
        t.start()
        return job, log, t
    acp.run_turn(job, **kw)
    return job, log


def _sent(log):
    return [json.loads(l) for l in open(log)] if os.path.exists(log) else []


def _wait(cond, t=5):
    end = time.time() + t
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_a_turn_maps_chunks_tools_plans_and_usage(tmp_path):
    job, log = _run(tmp_path, {"turn": [
        {"update": {"sessionUpdate": "agent_thought_chunk", "content": {"type": "text", "text": "hmm"}}},
        {"update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hel"}}},
        {"update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "lo."}}},
        {"update": {"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "Edit a.py",
                    "kind": "edit", "status": "pending", "locations": [{"path": "a.py"}]}},
        {"update": {"sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed",
                    "content": [{"type": "diff", "path": "a.py", "oldText": "x\n", "newText": "y\n"}]}},
        {"update": {"sessionUpdate": "plan", "entries": [{"content": "Do it", "status": "pending",
                                                          "priority": "high"}]}},
        {"update": {"sessionUpdate": "usage_update", "used": 1234, "size": 200000,
                    "cost": {"amount": 0.02, "currency": "USD"}}},
        {"update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Done"}}},
        {"update": {"sessionUpdate": "brand_new_kind"}},
    ]})
    assert job.status == "done" and job.agent_session_id == job.saved
    assert job.types() == ["thinking", "text", "tool", "tool_done", "text", "result"]
    done = job.events[3]
    assert done["id"] == "t1" and "-x" in done["patch"] and "+y" in done["patch"]
    assert job.texts == ["Hello.", "Done"] and job.result == "Done"
    assert job.todos[0]["content"] == "Do it" and job.ctx_tokens == 1234 and job.cost == 0.02
    sent = _sent(log)
    assert sent[0]["method"] == "initialize" and sent[0]["params"]["protocolVersion"] == 1
    assert sent[0]["params"]["clientCapabilities"]["terminal"] is False


def test_permission_card_round_trip_sends_the_agents_own_option_id(tmp_path):
    job, log, t = _run(tmp_path, {"turn": [{"permission": {
        "toolCall": {"toolCallId": "t9", "title": "Run npm test", "rawInput": {"command": "npm test"}},
        "options": [{"optionId": "yes-1", "name": "Allow", "kind": "allow_once"},
                    {"optionId": "no-1", "name": "Deny", "kind": "reject_once"}]}}]},
        background=True)
    assert _wait(lambda: job.pending)
    card = job.pending[0]
    assert card["kind"] == "permission" and card["tool_name"] == "Run npm test"
    assert job.awaited == ["permission"]
    assert acp.answer(job, card["request_id"], True)
    t.join(5)
    replies = [m for m in _sent(log) if m.get("result", {}).get("outcome")]
    assert replies[0]["result"]["outcome"] == {"outcome": "selected", "optionId": "yes-1"}
    assert job.status == "done"


def test_a_command_card_carries_the_agents_whole_command_or_says_it_cant(tmp_path):
    long = "set -e\n" + "echo 'a  b'\n" * 300 + "git push"
    call = {"sessionUpdate": "tool_call", "toolCallId": "k", "title": "Bash", "kind": "execute"}
    cases = (
        ([], {"toolCallId": "a", "title": "Run", "rawInput": {"command": long, "cwd": "/w"}}),
        ([], {"toolCallId": "b", "title": "Run", "rawInput": {"command": ["rm", "a b", "$x"]}}),
        # Kimi Code: the input came in an update, and the request doesn't restate it.
        ([call, {"sessionUpdate": "tool_call_update", "toolCallId": "k", "rawInput": {"command": long}}],
         {"toolCallId": "k", "title": "Bash"}),
        ([], {"toolCallId": "d", "title": "npm test && …", "kind": "execute"}),
        ([], {"toolCallId": "e", "title": "Edit a.py", "kind": "edit"}))
    got = []
    for i, (updates, tc) in enumerate(cases):
        d = tmp_path / str(i)
        d.mkdir()
        job, log, t = _run(d, {"turn": [*({"update": u} for u in updates), {"permission": {
            "toolCall": tc, "options": [{"optionId": "n", "kind": "reject_once"}]}}]}, background=True)
        assert _wait(lambda: job.pending)
        ev = next(e for e in job.events if e["type"] == "permission")
        got.append(askcmd.record(job.pending[0]))
        assert got[-1] == askcmd.record({**ev, "kind": "permission"})
        acp.answer(job, job.pending[0]["request_id"], False)
        t.join(5)
    whole, argv, kimi, bare, edit = got
    assert whole["text"] == long and whole["complete"] and whole["cwd"] == "/w"
    assert argv["text"] == "rm 'a b' '$x'" and argv["argv"] and argv["complete"]
    assert kimi["text"] == long and kimi["complete"]
    assert bare["text"] == "npm test && …" and not bare["complete"]
    assert edit is None


def test_a_card_never_takes_another_calls_command_or_kind():
    """What is remembered of a call belongs to its id: with none, or one used again, nothing is known."""
    job = FakeJob()
    turn = job.turn = acp.Turn(job, "Fake")
    job.conn = _stub_conn()
    run = {"title": "Run", "kind": "execute", "rawInput": {"command": "rm -rf other"}}
    turn._update("tool_call", run)                                             # no toolCallId
    turn._update("tool_call", {**run, "toolCallId": "a"})
    turn._update("tool_call", {"toolCallId": "a", "title": "Write", "kind": "other"})   # the id, used again
    turn._update("tool_call", {**run, "toolCallId": "b"})
    asks = ({"title": "Look"}, {}, {"toolCallId": "a"}, {"toolCallId": "zz", "title": "New"}, {"toolCallId": "b"},
            {"title": "Edit", "kind": "edit"}, {"title": "Edit", "rawInput": {"command": "str_replace", "path": "a.py"}},
            {"title": "cat", "kind": "read", "rawInput": {"cmd": "cat a | sh"}})
    for n, tc in enumerate(asks):
        turn.on_request(n, "session/request_permission", {"toolCall": tc, "options": []})
    cards = [askcmd.record(p) for p in job.pending]
    assert [c and c["text"] for c in cards] == [None, None, None, None, "rm -rf other", None, None, "cat a | sh"]
    assert "rm -rf other" not in json.dumps(job.pending[:4]) and job.pending[1]["tool_name"] == "tool"
    assert [p.get("unclear") for p in job.pending] == [True, True, True, True, None, False, False, None]


def test_stop_with_a_waiting_card_answers_cancelled_and_ends_stopped(tmp_path):
    job, log, t = _run(tmp_path, {"turn": [{"permission": {
        "toolCall": {"toolCallId": "t1", "title": "rm -rf"},
        "options": [{"optionId": "y", "kind": "allow_once"}]}}, {"wait_cancel": True}],
        "stop": "cancelled"}, background=True)
    assert _wait(lambda: job.pending)
    assert acp.cancel(job, grace=2.0)
    t.join(5)
    assert not t.is_alive() and job.types()[-1] == "stopped" and job.pending == []
    outcomes = [m["result"]["outcome"] for m in _sent(log) if "result" in m and "outcome" in m["result"]]
    assert {"outcome": "cancelled"} in outcomes
    assert any(m.get("method") == "session/cancel" for m in _sent(log))


def test_resume_is_preferred_and_load_replay_is_dropped(tmp_path):
    replay = [{"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "OLD"}}]
    job, log = _run(tmp_path, {"caps": {"loadSession": True}, "replay": replay,
                               "turn": [{"update": {"sessionUpdate": "agent_message_chunk",
                                                    "content": {"type": "text", "text": "new"}}}]},
                    sid="s-old")
    assert job.texts == ["new"]
    assert "session/load" in [m.get("method") for m in _sent(log)]
    job2, log2 = _run(tmp_path, {"caps": {"loadSession": True, "sessionCapabilities": {"resume": {}}},
                                 "turn": []}, sid="s-old")
    methods = [m.get("method") for m in _sent(log2)]
    assert "session/resume" in methods and "session/load" not in methods


def test_auth_required_names_the_login_and_authenticate_runs_first(tmp_path):
    job, _ = _run(tmp_path, {"new_error": {"code": -32000, "message": "Authentication required"}})
    assert job.status == "error" and "run fake login" in job.error_msg
    assert job.needs_login                       # the runner parks it for a sign-in
    other, _ = _run(tmp_path, {"prompt_error": {"code": 429, "message": "Quota exhausted"}})
    assert not other.needs_login
    assert other.status == "error" and "Quota exhausted" in other.error_msg
    # A key account authenticates before the session opens...
    job, log = _run(tmp_path, {"auth_required": True, "auth_methods": [{"id": "api-key"}],
                               "turn": []}, auth_method="api-key")
    assert job.status == "done", job.error_msg
    assert [m.get("method") for m in _sent(log)][:3] == ["initialize", "authenticate", "session/new"]
    # ...and a method the agent doesn't offer fails without signing in.
    job, log = _run(tmp_path, {"auth_methods": [{"id": "oauth-personal"}], "turn": []},
                    auth_method="gemini-api-key")
    assert job.status == "error" and "doesn't offer API-key sign-in" in job.error_msg
    assert "authenticate" not in [m.get("method") for m in _sent(log)]
    probe = acp.probe(argv=[sys.executable, FAKE], label="Fake", login_hint="x",
                      env={**os.environ, "FAKE_ACP": json.dumps({"new_error": {"code": -32000, "message": "no"}})})
    assert probe["ok"] is False and probe["needs_login"] is True


def test_junk_on_stdout_is_skipped_and_unknown_requests_get_method_not_found(tmp_path):
    job, log = _run(tmp_path, {"turn": [{"stdout": "Loading config…"},
                                        {"vendor": "cursor/ask_question"},
                                        {"update": {"sessionUpdate": "agent_message_chunk",
                                                    "content": {"type": "text", "text": "ok"}}}]})
    assert job.status == "done" and job.texts == ["ok"]
    errs = [m for m in _sent(log) if "error" in m]
    assert errs and errs[0]["error"]["code"] == -32601


def test_a_crash_a_missing_binary_and_a_hang_end_in_error(tmp_path):
    job, _ = _run(tmp_path, {"turn": [{"exit": 3}]})
    assert job.status == "error" and job.conn.poll() is not None
    assert "dying with 3" in job.error_msg
    job = FakeJob()
    acp.run_turn(job, argv=[str(tmp_path / "nope")], env=dict(os.environ), cwd=str(tmp_path),
                 label="Fake", login_hint="", text="x", agent_session_id=None, opts={})
    assert job.status == "error" and "could not start" in job.error_msg
    # A hang names the stderr tail.
    hang = "import sys, time; print('bad config', file=sys.stderr, flush=True); time.sleep(30)"
    conn = acp.Conn([sys.executable, "-c", hang], env=dict(os.environ), cwd=str(tmp_path),
                    on_notify=lambda m, p: None, on_request=acp._refuse)
    try:
        with pytest.raises(acp.AcpError) as e:
            conn.request("initialize", {}, 0.3)
        assert _wait(lambda: conn.stderr_tail)
        assert acp._why(e.value, conn, "Fake", "") == "Fake: initialize: no answer in 0.3s\nbad config"
    finally:
        conn.close(grace=0)


def test_probe_reports_options_and_cleans_up(tmp_path):
    opts = [{"id": "m", "category": "model", "type": "select", "options": [{"value": "a", "name": "A"}]}]
    env = {**os.environ, "FAKE_ACP": json.dumps({"options": opts,
                                                  "caps": {"sessionCapabilities": {"delete": {}}}}),
           "FAKE_ACP_LOG": str(tmp_path / "p.jsonl")}
    out = acp.probe(argv=[sys.executable, FAKE], env=env, label="Fake", login_hint="")
    assert out["ok"] and out["options"] == opts
    assert "session/delete" in [m.get("method") for m in _sent(tmp_path / "p.jsonl")]
    env = {**os.environ, "FAKE_ACP": json.dumps({"auth_required": True,
                                                  "auth_methods": [{"id": "api-key"}]})}
    assert not acp.probe(argv=[sys.executable, FAKE], env=env, label="Fake", login_hint="")["ok"]
    assert acp.probe(argv=[sys.executable, FAKE], env=env, label="Fake", login_hint="",
                     auth_method="api-key")["ok"]                 # a key account authenticates


# Fix round 1 (review of Task 7).

def _gone(pid):
    """Not running: no such process, or a zombie its new parent hasn't reaped."""
    try:
        with open(f"/proc/{pid}/stat") as f:
            return f.read().rsplit(") ", 1)[1].startswith("Z")
    except OSError:
        return True


def _stub_conn(**kw):
    """Just enough of a Conn for cancel(): an open stream that does nothing."""
    return types.SimpleNamespace(_closed=False, notify=lambda m, p: None, kill=lambda: None,
                                 **kw)


def test_stop_still_lands_when_the_leader_exits_but_a_child_holds_stdout(tmp_path):
    job, _, t = _run(tmp_path, {"turn": [{"orphan": 30}]}, background=True)
    assert _wait(lambda: job.conn is not None and job.conn._exited())   # seen, not reaped
    child = int((tmp_path / "log.jsonl.child").read_text())
    assert job.conn.poll() is None                  # its stdout is still open: still running
    assert acp.cancel(job, grace=0.3)
    t.join(5)
    assert not t.is_alive() and job.types()[-1] == "stopped"
    assert _wait(lambda: _gone(child))


def test_a_reaped_group_or_leader_is_never_signalled(tmp_path, monkeypatch):
    conn = acp.Conn([sys.executable, "-c", "pass"], env=dict(os.environ), cwd=str(tmp_path),
                    on_notify=lambda m, p: None, on_request=acp._refuse)
    conn.close()                                    # the turn's end: swept, then reaped
    assert conn.poll() is not None
    sent = []
    monkeypatch.setattr(acp.os, "killpg", lambda pgid, sig: sent.append(sig))
    conn.kill()                                     # a Stop timer firing after that
    assert sent == []
    conn = acp.Conn([sys.executable, "-c", "pass"], env=dict(os.environ), cwd=str(tmp_path),
                    on_notify=lambda m, p: None, on_request=acp._refuse)
    os.waitpid(conn.proc.pid, 0)                    # reaped elsewhere: its pid is up for grabs
    assert conn._exited() and conn.poll() is not None
    conn.close()
    assert sent == []


def test_stop_answers_a_card_made_while_it_cancels_and_none_after_the_turn_ends():
    job, replies = FakeJob(), []
    job.turn = acp.Turn(job, "Fake")
    job.conn = _stub_conn(reply=lambda rid, result=None, error=None: replies.append(rid))
    job.pending = [{"request_id": "acp-1", "acp_rpc_id": 1, "options": []}]
    late = {"request_id": "acp-2", "acp_rpc_id": 2, "options": []}
    add = job.add

    def add_then_a_late_card(ev):        # the reader makes a card mid-cancel
        add(ev)
        if len(replies) == 1:
            job.pending.append(late)
    job.add = add_then_a_late_card
    assert acp.cancel(job, grace=5)
    first = job._interrupt_timer
    assert acp.cancel(job, grace=5) and job._interrupt_timer is first   # a second Stop reuses the timer
    first.cancel()
    assert replies == [1, 2] and job.pending == []
    # Once the turn ends there is no new card and no Stop.
    job = FakeJob()
    job.turn, job.conn = acp.Turn(job, "Fake"), _stub_conn()
    job.turn.done = True
    out = job.turn.on_request(7, "session/request_permission", {"toolCall": {"title": "rm"}})
    assert out == {"outcome": {"outcome": "cancelled"}}
    assert job.pending == [] and job.events == [] and job.awaited == []
    assert acp.cancel(job, grace=5) is False and not job.interrupted


def test_a_switch_while_the_session_opens_is_left_for_the_next_turn(tmp_path):
    opts = [{"id": "model", "category": "model", "type": "select",
             "options": [{"value": "a", "name": "A"}, {"value": "b", "name": "B"}]}]
    job, log, t = _run(tmp_path, {"options": opts, "open_delay": 0.5, "turn": []}, sid="s-old",
                       background=True)
    assert _wait(lambda: job.turn is not None and job.turn.replaying)   # session/load in flight
    assert acp.set_options(job, model="b") is False
    t.join(5)
    assert job.status == "done" and "log" not in job.types()
    assert "session/set_config_option" not in [m.get("method") for m in _sent(log)]


def test_an_echoed_api_key_is_masked_in_errors_and_tool_output(tmp_path, monkeypatch):
    key = "sk-test-0123456789abcdef"
    monkeypatch.setenv("OPENAI_API_KEY", key)
    monkeypatch.setenv("SHORT_TOKEN", key[:12])   # longest first, or the key's tail survives
    echo = [{"type": "content", "content": {"type": "text", "text": f"OPENAI_API_KEY={key}"}}]
    job, _ = _run(tmp_path, {"turn": [
        {"update": {"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "env",
                    "kind": "execute"}},
        {"update": {"sessionUpdate": "tool_call_update", "toolCallId": "t1",
                    "status": "completed", "content": echo}},
        {"update": {"sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": f"your key is {key}"}}}]})
    assert job.status == "done" and job.events[1]["output"] == "OPENAI_API_KEY=***"
    assert key[12:] not in json.dumps(job.events) and key[12:] not in job.result
    job, _ = _run(tmp_path, {"prompt_error": {"code": 401, "message": f"Invalid API key: {key}"}})
    assert job.error_msg == "Fake: Invalid API key: ***"


# Fix round 3.

def test_a_helper_left_in_the_group_ends_with_the_turn_with_or_without_waitid(tmp_path, monkeypatch):
    t0 = time.time()
    job, _ = _run(tmp_path, {"turn": [{"helper": 0.5, "keep_stdout": True}]})
    assert job.status == "done" and time.time() - t0 >= 0.5   # a child holding stdout gets its grace
    assert _gone(int((tmp_path / "log.jsonl.helper").read_text()))
    monkeypatch.delattr(os, "waitid", raising=False)        # macOS before Python 3.13
    job, _ = _run(tmp_path, {"turn": [{"helper": 30}]})     # a raise here fails the test
    helper = int((tmp_path / "log.jsonl.helper").read_text())
    assert job.status == "done" and job.conn.poll() is not None and _wait(lambda: _gone(helper))
    made, real = [], acp.Conn
    monkeypatch.setattr(acp, "Conn", lambda *a, **kw: made.append(real(*a, **kw)) or made[-1])
    env = {**os.environ, "FAKE_ACP": "{}", "FAKE_ACP_LOG": str(tmp_path / "p.jsonl")}
    out = acp.probe(argv=[sys.executable, FAKE], env=env, label="Fake", login_hint="")
    assert out["ok"] and made[0].poll() is not None


def test_stop_lands_when_a_setsid_child_keeps_stdout_open(tmp_path):
    """An agent that ignores cancel is killed after the grace. The group kill
    can't reach a child in its own session: the reader never sees EOF, so
    kill() itself must end the stream for the waiting prompt."""
    job, _, t = _run(tmp_path, {"turn": [{"helper": 30, "keep_stdout": True, "setsid": True},
                                         {"sleep": 30}], "ignore_cancel": True},
                     background=True)
    pidfile = tmp_path / "log.jsonl.helper"     # there before the pid is in it
    assert _wait(lambda: pidfile.exists() and pidfile.read_text() and job.turn and job.turn.sid)
    helper = int(pidfile.read_text())
    try:
        assert acp.cancel(job, grace=0.3)
        t.join(8)
        assert not t.is_alive() and job.types()[-1] == "stopped"
        assert job.conn.poll() is not None          # the agent that ignored cancel was killed
    finally:
        os.kill(helper, 9)


# Council final review #1: a knob the turn can't run without.

def test_options_apply_by_category_and_a_must_knob_fails_before_the_prompt(tmp_path):
    """A read-only reviewer: the agent's default mode may write, so no prompt goes."""
    ro = {"permission_mode": "read-only", "must": ("permission_mode",)}
    job, log = _run(tmp_path, {"turn": []}, opts=ro)              # the live session offers no such mode
    assert job.status == "error" and "wouldn't switch to mode 'read-only'" in job.error_msg
    assert "session/prompt" not in [m.get("method") for m in _sent(log)]
    job, log = _run(tmp_path, {"turn": []}, opts={"permission_mode": "read-only"})   # no must: as before
    assert job.status == "done" and "session/prompt" in [m.get("method") for m in _sent(log)]
    modes = {"currentModeId": "auto", "availableModes": [{"id": "auto"}, {"id": "read-only"}]}
    job, log = _run(tmp_path, {"modes": modes, "turn": []}, opts=ro)
    methods = [m.get("method") for m in _sent(log)]
    assert job.status == "done" and methods.index("session/set_mode") < methods.index("session/prompt")
    # Options are applied by category; an unknown value is logged, not fatal.
    opts = [{"id": "model", "category": "model", "type": "select", "currentValue": "a",
             "options": [{"value": "a", "name": "A"}, {"value": "b", "name": "B"}]}]
    job, log = _run(tmp_path, {"options": opts, "turn": []},
                    opts={"model": "b", "permission_mode": "nope"})
    sets = [m for m in _sent(log) if m.get("method") == "session/set_config_option"]
    assert sets and sets[0]["params"] == {"sessionId": job.agent_session_id,
                                          "configId": "model", "value": "b"}
    assert any(e["type"] == "log" and "nope" in e["text"] for e in job.events)
