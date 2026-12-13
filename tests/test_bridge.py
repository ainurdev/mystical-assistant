"""Unit tests for the trickiest backend logic: Mini App initData auth and the
Claude stream-json event parsing. Run directly: `python tests/test_bridge.py`
(or with pytest). Env is set before importing the package so config picks it up.
"""

import hashlib
import hmac
import io
import json
import os
import signal
import sys
import tempfile
import threading
import time
import urllib.parse

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import config, machine, pubsub, runner, state, store, usage   # noqa: E402
from bridge.miniapp.server import (                       # noqa: E402
    validate_init_data, normalize_model_effort)

store.init()


def test_lists_exclude_sessions_idle_past_window():
    """Lists (sidebar/history) drop sessions idle past LIST_MAX_AGE_SECS,
    but the session stays resumable (latest_session) and viewable (get_session)."""
    from contextlib import closing
    chat = 7733
    stale = store.LIST_MAX_AGE_SECS + 86400   # one day past the window
    fresh = store.create_session(chat, "/stale_proj")
    old = store.create_session(chat, "/stale_proj")
    with closing(store._connect()) as c:  # backdate `old` past the window
        c.execute("UPDATE sessions SET updated=? WHERE id=?",
                  (time.time() - stale, old["id"]))
        c.commit()

    all_ids = {r["id"] for r in store.list_sessions_all(chat)}
    assert fresh["id"] in all_ids
    assert old["id"] not in all_ids                                  # hidden from sidebar
    assert old["id"] not in {r["id"] for r in store.list_sessions(chat, "/stale_proj")}
    assert old["id"] not in {r["id"] for r in store.history(chat)}   # hidden from history

    # …but complete history is preserved: still resumable + viewable by id.
    only_old = store.create_session(chat, "/ghost_proj")
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET updated=? WHERE id=?",
                  (time.time() - stale, only_old["id"]))
        c.commit()
    assert store.latest_session(chat, "/ghost_proj")["id"] == only_old["id"]
    assert store.get_session(old["id"]) is not None


def make_init_data(token, user_id, auth_date=None, tamper=False):
    auth_date = auth_date if auth_date is not None else int(time.time())
    user = json.dumps({"id": user_id, "first_name": "T"}, separators=(",", ":"))
    params = {"auth_date": str(auth_date), "query_id": "abc", "user": user}
    check = "\n".join(f"{k}={params[k]}" for k in sorted(params))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    h = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if tamper:
        h = "0" * len(h)
    parts = {**params, "hash": h}
    return "&".join(f"{k}={urllib.parse.quote(v, safe='')}" for k, v in parts.items())


# --- initData auth ----------------------------------------------------------

def test_valid_init_data():
    assert validate_init_data(make_init_data(config.TOKEN, 555)) == 555


def test_tampered_hash_rejected():
    assert validate_init_data(make_init_data(config.TOKEN, 555, tamper=True)) is None


def test_wrong_token_rejected():
    assert validate_init_data(make_init_data("99999:WRONG", 555)) is None


def test_disallowed_user_rejected():
    assert validate_init_data(make_init_data(config.TOKEN, 999)) is None


def test_stale_auth_date_rejected():
    old = int(time.time()) - 200000
    assert validate_init_data(make_init_data(config.TOKEN, 555, auth_date=old)) is None


def test_empty_init_data_rejected():
    assert validate_init_data("") is None


def test_empty_allowlist_fails_closed(monkeypatch):
    """An empty ALLOWED_CHAT_IDS must reject everyone — this server is reachable
    over the public tunnel, so empty must never mean 'allow anyone'."""
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", set())
    assert validate_init_data(make_init_data(config.TOKEN, 555)) is None


# --- stream-json parsing ----------------------------------------------------

def test_stream_event_parsing():
    job = runner.Job("j1", 555)
    runner._handle_event(job, {"type": "system", "subtype": "init", "session_id": "sess-1"})
    runner._handle_event(job, {"type": "assistant", "message": {"content": [
        {"type": "text", "text": "working"},
        {"type": "tool_use", "name": "Bash", "input": {"command": "ls -la"}},
    ]}})
    runner._handle_event(job, {"type": "user", "message": {"content": [
        {"type": "tool_result", "content": "ok"},
    ]}})
    runner._handle_event(job, {"type": "result", "result": "done",
                               "total_cost_usd": 0.0123, "is_error": False,
                               "session_id": "sess-1"})
    types = [e["type"] for e in job.events]
    assert types == ["text", "tool", "tool_done", "result"], types
    assert job.session_id == "sess-1"
    assert job.status == "done"
    assert job.result == "done"
    assert job.cost == 0.0123
    assert any(e.get("summary") == "ls -la" for e in job.events)


def test_result_is_error_sets_error_status():
    job = runner.Job("j2", 555)
    runner._handle_event(job, {"type": "result", "result": "boom", "is_error": True})
    assert job.status == "error"


def test_steer_writes_user_message_to_the_live_turn():
    """A steer must reach the RUNNING job's stdin as a stream-json user message
    (that's what the CLI folds into the in-flight turn), and must refuse when the
    session has no live job — the caller queues it instead."""
    class FakeStdin:
        closed = False
        def __init__(self): self.lines = []
        def write(self, s): self.lines.append(s)
        def flush(self): pass

    class FakeProc:
        def __init__(self): self.stdin = FakeStdin()

    saved = dict(runner._jobs)
    runner._jobs.clear()
    try:
        job = runner.Job("j-steer", 555, "sess-steer")
        job.proc = FakeProc()
        runner._register(job)

        assert runner.steer("sess-steer", "actually, use tabs") is True
        sent = json.loads(job.proc.stdin.lines[-1])
        assert sent == {"type": "user",
                        "message": {"role": "user", "content": "actually, use tabs"}}
        assert job.events[-1] == {"type": "steer", "text": "actually, use tabs",
                                  "images": []}

        # A screenshot steers too: the live child is pointed at the file, and the
        # transcript keeps the path so the thumbnail survives a reload.
        assert runner.steer("sess-steer", "like this", ["/up/j/shot1.png"]) is True
        content = json.loads(job.proc.stdin.lines[-1])["message"]["content"]
        assert "/up/j/shot1.png" in content and content.endswith("like this")
        assert job.events[-1] == {"type": "steer", "text": "like this",
                                  "images": ["/up/j/shot1.png"]}

        assert runner.steer("other-session", "hi") is False   # no such job
        job.status = "done"
        assert runner.steer("sess-steer", "hi") is False       # turn already over
    finally:
        runner._jobs.clear()
        runner._jobs.update(saved)


def test_steer_the_child_never_took_is_reported():
    """The turn can end between the lookup and the write (stdin closes at its
    `result`): that steer was never delivered, so it returns False and leaves no
    steer row — a queued prompt steered in would otherwise leave the queue and vanish."""
    class ClosedStdin:
        closed = True
        def write(self, s): raise ValueError("I/O operation on closed file")
        def flush(self): pass

    class FakeProc:
        stdin = ClosedStdin()

    saved = dict(runner._jobs)
    runner._jobs.clear()
    try:
        job = runner.Job("j-late", 555, "sess-late")
        job.proc = FakeProc()
        runner._register(job)
        assert runner.steer("sess-late", "too late") is False
        assert not any(e.get("type") == "steer" for e in job.events)
    finally:
        runner._jobs.clear()
        runner._jobs.update(saved)


def test_dashboard_steer_sends_a_queued_prompt():
    """STEER on a queued row names the item, not text: the queue sends it into
    the running turn. Nothing took it -> 409, and the queue keeps it."""
    from bridge.dashboard import server as dash
    from bridge import queue_manager
    calls, took = [], [True]
    real = queue_manager.steer
    queue_manager.steer = lambda sid, item_id: (calls.append((sid, item_id)), took[0])[1]
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    try:
        h._queue("steer", 555, {"session_id": "s1", "item_id": "q1"})
        assert box["code"] == 200 and calls == [("s1", "q1")]
        took[0] = False
        h._queue("steer", 555, {"session_id": "s1", "item_id": "q1"})
        assert box["code"] == 409
    finally:
        queue_manager.steer = real


def test_dashboard_steer_saves_and_forwards_a_screenshot():
    """STEER with an attachment: the data URL lands in the upload dir and its
    path goes into the live turn. Nothing running -> 409, and the files it just
    wrote don't linger."""
    from bridge.dashboard import server as dash
    png = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR"
           "42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
    calls, live = [], [True]          # live[0]: is a turn still running?
    real = runner.steer
    runner.steer = lambda sid, text, paths=None: (calls.append((sid, text, paths)),
                                                  live[0])[1]
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    try:
        h._queue("steer", 555, {"session_id": "s1", "text": "this bit", "images": [png]})
        assert box["code"] == 200
        sid, text, paths = calls[0]
        assert (sid, text) == ("s1", "this bit")
        assert len(paths) == 1 and os.path.isfile(paths[0])
        assert paths[0].startswith(os.path.realpath(config.UPLOAD_DIR) + os.sep)

        # Nothing running: the 409 path takes its uploads back down with it.
        calls.clear()
        live[0] = False
        h._queue("steer", 555, {"session_id": "s1", "text": "too late", "images": [png]})
        assert box["code"] == 409
        assert not os.path.exists(os.path.dirname(calls[0][2][0]))
    finally:
        runner.steer = real


def test_summarize_tool():
    assert runner._summarize_tool("Bash", {"command": "npm test"}) == "npm test"
    assert runner._summarize_tool("Edit", {"file_path": "a.ts"}) == "a.ts"
    assert runner._summarize_tool("Read", {"file_path": "/x/y.py"}) == "/x/y.py"
    assert runner._summarize_tool("Weird", {}) == ""


def test_an_mcp_call_is_shown_whole_on_its_card():
    d = runner._mcp_detail({"object": {"type": "tasks", "id": 4512}, "content_type": "TEXT",
                            "body": "Fixed the loop.\n\nPR: https://x/1"})
    assert d == ('object: {"type": "tasks", "id": 4512}\ncontent_type: TEXT\n'
                 'body:\nFixed the loop.\n\nPR: https://x/1')


def test_job_snapshot_cursor():
    job = runner.Job("j3", 555)
    job.add({"type": "text", "text": "a"})
    job.add({"type": "text", "text": "b"})
    snap = job.snapshot(1)
    assert snap["events"] == [{"type": "text", "text": "b"}]
    assert snap["next_cursor"] == 2
    assert snap["status"] == "running"
    assert snap["pending"] == []
    assert "result" not in snap


def test_work_after_result_reopens_the_turn():
    """claude -p emits `result` when the model ends its turn while a background
    task is still pending, then stays alive and wakes the model with the task's
    notification — same process, same turn. That later work must put the job
    back to running, or a watchdog kill / crash after it reads as a clean finish
    (no error row, no timeout notice, no auto-resume)."""
    job = runner.Job("j-bg", 555)
    runner._handle_event(job, {"type": "result", "result": "waiting for the build",
                               "total_cost_usd": 0.5})
    assert job.status == "done" and job.elapsed is not None
    runner._handle_event(job, {"type": "assistant", "message": {"content": [
        {"type": "thinking", "thinking": "build finished, carrying on"}]}})
    assert job.status == "running"
    assert job.elapsed is None          # the real duration is measured at exit
    runner._handle_event(job, {"type": "result", "result": "all done",
                               "total_cost_usd": 0.9})
    assert job.status == "done" and job.cost == 0.9


# --- interactive control protocol (permissions + questions) -----------------

class _FakeStdin:
    def __init__(self):
        self.data: list[str] = []
        self.closed = False

    def write(self, s):
        self.data.append(s)

    def flush(self):
        pass

    def close(self):
        self.closed = True


class _FakeProc:
    def __init__(self):
        self.stdin = _FakeStdin()
        self.terminated = False
        self.killed = False
        self._returncode = None

    def poll(self):
        return self._returncode

    def terminate(self):
        self.terminated = True

    def kill(self):
        self.killed = True
        self._returncode = -9


def _last_sent(job):
    return json.loads(job.proc.stdin.data[-1])


def test_permission_request_and_allow():
    job = runner.Job("p1", 555)
    job.proc = _FakeProc()
    runner._handle_control_request(job, {
        "type": "control_request", "request_id": "r1",
        "request": {"subtype": "can_use_tool", "tool_name": "Write",
                    "input": {"file_path": "a.ts", "content": "x"}}})
    assert len(job.pending) == 1 and job.pending[0]["kind"] == "permission"
    ev = [e for e in job.events if e["type"] == "permission"][0]
    assert ev["request_id"] == "r1" and ev["tool_name"] == "Write"

    assert job.respond("r1", behavior="allow") is True
    assert job.pending == []
    sent = _last_sent(job)
    assert sent["type"] == "control_response"
    assert sent["response"]["request_id"] == "r1"
    assert sent["response"]["response"] == {
        "behavior": "allow", "updatedInput": {"file_path": "a.ts", "content": "x"}}
    assert any(e["type"] == "permission_resolved" and e["behavior"] == "allow"
               for e in job.events)


def test_permission_deny():
    job = runner.Job("p2", 555)
    job.proc = _FakeProc()
    runner._handle_control_request(job, {
        "request_id": "r", "request": {"subtype": "can_use_tool", "tool_name": "Bash",
                                        "input": {"command": "rm -rf /"}}})
    assert job.respond("r", behavior="deny") is True
    resp = _last_sent(job)["response"]["response"]
    assert resp["behavior"] == "deny" and resp["message"]


def test_question_request_and_answer():
    job = runner.Job("q1", 555)
    job.proc = _FakeProc()
    runner._handle_control_request(job, {
        "request_id": "r2", "request": {
            "subtype": "can_use_tool", "tool_name": "AskUserQuestion",
            "input": {"questions": [{
                "question": "Fav color?", "header": "Color", "multiSelect": False,
                "options": [{"label": "Red", "description": ""},
                            {"label": "Blue", "description": ""}]}]}}})
    assert job.pending[0]["kind"] == "question"
    qev = [e for e in job.events if e["type"] == "question"][0]
    assert qev["questions"][0]["header"] == "Color"

    assert job.respond("r2", answers=[{"header": "Color", "labels": ["Blue"]}]) is True
    resp = _last_sent(job)["response"]["response"]
    assert resp["behavior"] == "deny" and "Blue" in resp["message"]
    assert any(e["type"] == "question_answered" for e in job.events)


def test_respond_unknown_request_returns_false():
    job = runner.Job("u1", 555)
    job.proc = _FakeProc()
    assert job.respond("nope", behavior="allow") is False


def test_snapshot_includes_pending():
    job = runner.Job("s1", 555)
    job.proc = _FakeProc()
    runner._handle_control_request(job, {
        "request_id": "r", "request": {"subtype": "can_use_tool", "tool_name": "Edit",
                                        "input": {"file_path": "x"}}})
    snap = job.snapshot(0)
    assert len(snap["pending"]) == 1 and snap["pending"][0]["request_id"] == "r"


def test_format_answers_multiselect():
    msg = runner._format_answers(
        [{"header": "Features", "question": "Which?"}],
        [{"header": "Features", "labels": ["Auth", "Billing"]}])
    assert "Features" in msg and "Auth, Billing" in msg


def test_format_answers_free_text():
    qs = [{"header": "Approach", "question": "Which?"}]
    both = runner._format_answers(qs, [{"header": "Approach", "labels": ["A"], "notes": "but cache it"}])
    assert "A" in both and "but cache it" in both
    only = runner._format_answers(qs, [{"header": "Approach", "labels": [], "notes": "do C instead"}])
    assert "do C instead" in only and "did not select" not in only


def test_format_answers_repeated_header():
    # One "Task" question per repo in a single card: each takes its own answer, in order.
    qs = [{"header": "Task", "question": "app?"}, {"header": "Task", "question": "report?"}]
    msg = runner._format_answers(qs, [{"header": "Task", "labels": ["Create A"]},
                                      {"header": "Task", "labels": ["Not a task"]}])
    assert msg == 'The user answered. For "Task": Create A; For "Task": Not a task'


def test_interactive_base_cmd():
    cmd = runner._base_cmd("hello-prompt", 555, stream=True, interactive=True)
    assert "--input-format" in cmd and "stream-json" in cmd
    assert "--permission-prompt-tool" in cmd and "stdio" in cmd
    assert "--permission-mode" in cmd
    assert "hello-prompt" not in cmd          # prompt goes via stdin, not argv
    assert "acceptEdits" not in cmd            # EXTRA_CLAUDE_ARGS skipped


def test_blocking_base_cmd_unchanged():
    # conftest pins config.CLAUDE_BIN to a path that can't resolve (a backstop
    # against spawning the real CLI); override it here, like test_claude_bin.py
    # does, so this test can still check the resolved basename.
    prev_cfg, prev_cache = config.CLAUDE_BIN, runner._claude_bin
    config.CLAUDE_BIN, runner._claude_bin = "claude", None
    try:
        cmd = runner._base_cmd("hi", 555, stream=False)
    finally:
        config.CLAUDE_BIN, runner._claude_bin = prev_cfg, prev_cache
    # cmd[0] is the resolved claude launcher (may be an absolute path), not the
    # literal "claude"; the contract is that -p and the prompt come next.
    assert os.path.basename(cmd[0]) == "claude"
    assert cmd[1:3] == ["-p", "hi"]
    assert "--input-format" not in cmd
    assert "--permission-prompt-tool" not in cmd


# --- model / effort flags ---------------------------------------------------

def test_base_cmd_model_and_effort():
    cmd = runner._base_cmd("p", 555, stream=True, interactive=True,
                           model="opus", effort="high")
    assert cmd[cmd.index("--model") + 1] == "opus"
    assert cmd[cmd.index("--effort") + 1] == "high"


def test_base_cmd_omits_model_effort_by_default():
    cmd = runner._base_cmd("p", 555, stream=True, interactive=True)
    assert "--model" not in cmd
    assert "--effort" not in cmd


def test_base_cmd_resumes_when_session_id():
    cmd = runner._base_cmd("p", 555, stream=True, interactive=True,
                           claude_session_id="abc123")
    assert cmd[cmd.index("--resume") + 1] == "abc123"


def test_state_project_key_is_canonical_rel():
    from bridge import state
    assert state.project_key(424242).startswith("/")   # base or /rel


def test_runner_journals_to_store():
    s = store.create_session(555, "p5")
    job = runner.Job("jx", 555, s["id"])
    runner._handle_event(job, {"type": "assistant", "message": {"content": [
        {"type": "text", "text": "hey"}]}})
    runner._handle_event(job, {"type": "result", "result": "ok",
                               "total_cost_usd": 0.02, "session_id": "c1"})
    runner._drain_journal()
    # The journal thread may be up already (another test ran a turn): it can hold an
    # event the drain didn't see, so wait for it rather than read once.
    deadline = time.time() + 3
    while True:
        evs = [e["type"] for e in store.transcript(s["id"])["events"]]
        if ("text" in evs and "result" in evs) or time.time() > deadline:
            break
        time.sleep(0.02)
    assert "text" in evs and "result" in evs


def test_runner_job_without_session_does_not_journal():
    job = runner.Job("nojournal", 555)            # no store session
    runner._handle_event(job, {"type": "assistant", "message": {"content": [
        {"type": "text", "text": "hi"}]}})
    runner._drain_journal()
    assert job.events and job.store_session_id is None   # in-memory only, no error


def test_session_brief_shape(monkeypatch):
    from bridge import toolsets
    from bridge.miniapp.server import _session_brief
    # Don't shell out to `claude mcp list` for the never-configured default.
    monkeypatch.setattr(toolsets, "servers",
                        lambda *a, **k: [{"rule": "mcp__github", "name": "github"}])
    s = store.create_session(555, "p6")
    b = _session_brief(s)
    assert set(b) == {"id", "title", "project", "missing", "node", "created", "updated", "asked", "archived",
                      "origin", "cwd", "branch", "fallback_policy", "goal", "job", "device", "team",
                      "spun_from", "lifecycle", "ended", "disabled_tools", "butler",
                      "ctx_tokens", "ctx_window", "autocompact", "work_cwd",
                      "worktree", "model", "permission_mode",
                      "profile_id", "agent", "account", "effort", "style", "takes_style", "overrides", "slot"}
    assert b["id"] == s["id"] and b["project"] == "p6"
    assert b["slot"] == 1                 # no profile, no turn: the default login
    assert b["ctx_tokens"] is None        # nothing measured until a turn runs
    assert b["autocompact"] is None       # claude's own default until chosen
    assert b["disabled_tools"] == ["mcp__github"]   # servers off until switched on
    assert isinstance(b["branch"], str)   # "" when cwd has no repo
    assert b["goal"] is None              # parsed from the column, not the raw JSON
    assert b["lifecycle"] is None         # a fresh session is active
    assert b["device"] is None            # not a teammate's device run
    assert b["team"] is None              # nor a session a teammate sent
    assert b["spun_from"] is None         # nor a spin-off of another chat
    assert b["ended"] is None             # and no turn yet, so no ending to mark


def test_store_list_sessions_all():
    a = store.create_session(900, "a")
    store.create_session(900, "b")
    projs = {s["project"] for s in store.list_sessions_all(900)}
    assert {"a", "b"} <= projs
    # `asked` is the newest prompt's start, None before the first — the
    # sidebar's RECENT sorts by it, not by `updated` (which a turn's end bumps).
    assert a["asked"] is None
    before = time.time()
    store.start_turn(a["id"], "t-asked", "hi", None)
    rows = {s["id"]: s for s in store.list_sessions_all(900)}
    assert before <= rows[a["id"]]["asked"] <= time.time()
    assert store.get_session(a["id"])["asked"] == rows[a["id"]]["asked"]


# --- dashboard security ------------------------------------------------------

def test_dashboard_security_helpers():
    from bridge.dashboard import server as dash
    assert dash._tok_ok(config.DASH_TOKEN) is True
    assert dash._tok_ok("nope") is False
    assert dash._tok_ok("") is False
    assert f"127.0.0.1:{config.DASH_PORT}" in dash._HOSTS
    assert f"http://localhost:{config.DASH_PORT}" in dash._ORIGINS


def test_dashboard_token_gate_disabled_when_empty(monkeypatch):
    """DASH_TOKEN="" disables the gate so the dashboard opens with no ?token=;
    _tok_ok then accepts any token (localhost-only convenience)."""
    from bridge.dashboard import server as dash
    monkeypatch.setattr(config, "DASH_TOKEN", "")
    assert dash._tok_ok("") is True
    assert dash._tok_ok("anything") is True


def test_dashboard_server_starts_in_requested_project_dir():
    """Regression: the Design tab passes the project it is showing, and the dev
    server must start in THAT project's dir — not the globally-active project,
    which (when unset) falls back to BASE_PATH and runs `pnpm install` in the
    wrong place (ERR_PNPM_NO_PKG_MANIFEST)."""
    from bridge.dashboard import server as dash
    from bridge import devserver, state

    proj = "ibgroup_designrun"
    proj_dir = os.path.join(config.BASE_PATH, proj)   # BASE_PATH=/tmp in tests
    os.makedirs(proj_dir, exist_ok=True)
    chat = 909
    state.active.pop(chat, None)                       # no active project set

    captured = {}
    orig = devserver.start
    devserver.start = (lambda cwd, cmd, project="", branch="":
                       captured.update(cmd=cmd, cwd=cwd) or "ok")
    try:
        h = dash.Handler.__new__(dash.Handler)
        h._json = lambda obj, code=200: None           # swallow the HTTP response
        h._server(chat, {"action": "start", "cmd": "pnpm install",
                         "project": proj})
    finally:
        devserver.start = orig
        try:
            os.rmdir(proj_dir)
        except OSError:
            pass

    assert captured["cwd"] == os.path.realpath(proj_dir)   # named project…
    assert captured["cwd"] != config.BASE_PATH             # …not the BASE_PATH fallback


# --- interrupt --------------------------------------------------------------

def test_interrupt_writes_control_request_and_marks_job():
    job = runner.Job("i1", 555)
    job.proc = _FakeProc()
    assert job.interrupt() is True
    assert job.interrupted is True
    if job._interrupt_timer:
        job._interrupt_timer.cancel()
    sent = _last_sent(job)
    assert sent["type"] == "control_request"
    assert sent["request"]["subtype"] == "interrupt"


def test_interrupt_already_exited_returns_false():
    """status alone no longer gates this: a "done" turn whose process is still
    alive (a background agent pending) must still be interruptible — only an
    already-exited child makes interrupt() a no-op."""
    job = runner.Job("i2", 555)
    job.proc = _FakeProc()
    job.proc._returncode = 0   # already exited
    job.status = "done"
    assert job.interrupt() is False


def test_interrupt_no_proc_returns_false():
    job = runner.Job("i3", 555)
    assert job.interrupt() is False


def test_interrupted_result_is_not_error():
    job = runner.Job("i4", 555)
    job.interrupted = True
    runner._handle_event(job, {"type": "result", "result": "partial", "is_error": True})
    assert job.status == "done"


# --- model/effort request validation ----------------------------------------

def test_normalize_model_effort_valid():
    assert normalize_model_effort("opus", "high") == (True, "opus", "high")


def test_normalize_model_effort_fable_accepted():
    assert normalize_model_effort("fable", "high") == (True, "fable", "high")


def test_normalize_model_effort_blank_dropped():
    assert normalize_model_effort("", "") == (True, None, None)


def test_normalize_model_effort_unknown_model_rejected():
    assert normalize_model_effort("gpt-5", "high") == (False, None, None)


def test_normalize_model_effort_unknown_effort_dropped():
    assert normalize_model_effort("opus", "ultra") == (True, "opus", None)


# --- session store ----------------------------------------------------------

def test_store_create_and_get_session():
    s = store.create_session(555, "org/repo")
    assert s["chat_id"] == 555 and s["project"] == "org/repo" and s["archived"] == 0
    got = store.get_session(s["id"])
    assert got["id"] == s["id"] and got["claude_session_id"] is None


def test_store_latest_and_ensure():
    a = store.create_session(555, "p1")
    b = store.create_session(555, "p1")
    assert store.latest_session(555, "p1")["id"] == b["id"]
    assert store.ensure_session(555, "p1", a["id"])["id"] == a["id"]
    assert store.ensure_session(555, "p2")["project"] == "p2"   # creates one


def test_store_archive_and_resume_id():
    s = store.create_session(555, "p3")
    store.set_claude_session_id(s["id"], "claude-xyz")
    store.archive(s["id"])
    assert store.get_session(s["id"])["claude_session_id"] == "claude-xyz"
    assert store.get_session(s["id"])["archived"] == 1
    assert all(x["id"] != s["id"] for x in store.list_sessions(555, "p3"))


def test_store_turns_events_transcript():
    s = store.create_session(555, "p4")
    store.start_turn(s["id"], "job1", "hello world", [])
    assert store.get_session(s["id"])["title"]              # auto-titled
    seq0 = store.append_event(s["id"], "job1", {"type": "text", "text": "hi"})
    seq1 = store.append_event(s["id"], "job1", {"type": "result", "result": "done"})
    assert (seq0, seq1) == (0, 1)
    store.finish_turn("job1", "done", 0.01, 3)
    t = store.transcript(s["id"], cursor=0)
    assert [e["type"] for e in t["events"]] == ["text", "result"]
    assert t["next_cursor"] == 2 and t["turns"][0]["status"] == "done"
    assert t["turns"][0]["attachments"] == []
    assert store.transcript(s["id"], cursor=1)["events"][0]["type"] == "result"


# --- machine: running external sessions -------------------------------------

def test_machine_row_vscode_presence_only():
    row = machine._row({"sessionId": "s1", "pid": 4242, "cwd": "/proj/foo",
                        "startedAt": 1782065470782, "entrypoint": "claude-vscode"})
    assert row["source"] == "vscode" and row["project"] == "foo"
    assert row["status"] is None and row["waiting_for"] is None
    assert abs(row["started"] - 1782065470.782) < 1          # ms -> s


def test_machine_row_cli_status_and_home_shortened():
    home = os.path.expanduser("~")
    row = machine._row({"sessionId": "s", "pid": 1, "cwd": home + "/code/x",
                        "startedAt": 1782065470782, "entrypoint": "cli",
                        "status": "waiting", "waitingFor": "dialog open"})
    assert row["cwd"] == "~/code/x" and row["source"] == "cli"
    assert row["status"] == "waiting" and row["waiting_for"] == "dialog open"


def test_machine_row_skips_incomplete():
    assert machine._row({"pid": 1}) is None                  # no sessionId
    assert machine._row({"sessionId": "s"}) is None          # no pid


def test_machine_alive():
    assert machine._alive(os.getpid()) is True
    assert machine._alive(2_000_000_000) is False
    assert machine._alive("nope") is False


def test_machine_transcript_mtime():
    with tempfile.TemporaryDirectory() as d:
        old = machine.PROJECTS_DIR
        machine.PROJECTS_DIR = d
        try:
            cwd = "/home/u/projects/my_app.v2"  # '/', '_', '.' all collapse to '-'
            enc = "-home-u-projects-my-app-v2"
            os.makedirs(os.path.join(d, enc))
            tx = os.path.join(d, enc, "sid123.jsonl")
            open(tx, "w").close()
            os.utime(tx, (1000.0, 12345.0))
            assert machine._transcript_mtime("sid123", cwd) == 12345.0
            assert machine._transcript_mtime("missing", cwd) is None
            assert machine._transcript_mtime("", cwd) is None
        finally:
            machine.PROJECTS_DIR = old


def test_machine_last_active_prefers_transcript_over_frozen_registry():
    # The bug: VS Code freezes its registry file at start, so its mtime is stale.
    # last_active must come from the transcript (appended to on every turn).
    with tempfile.TemporaryDirectory() as sd, tempfile.TemporaryDirectory() as pd:
        old_s, old_p = machine.SESSIONS_DIR, machine.PROJECTS_DIR
        machine.SESSIONS_DIR, machine.PROJECTS_DIR = sd, pd
        try:
            cwd, sid = "/home/u/proj/app", "abc"
            reg = os.path.join(sd, f"{os.getpid()}.json")  # this pid is alive
            with open(reg, "w") as f:
                json.dump({"pid": os.getpid(), "sessionId": sid, "cwd": cwd,
                           "startedAt": 1782000000000, "entrypoint": "claude-vscode"}, f)
            os.utime(reg, (1000.0, 1000.0))                # registry "frozen at start"
            enc = "-home-u-proj-app"
            os.makedirs(os.path.join(pd, enc))
            tx = os.path.join(pd, enc, f"{sid}.jsonl")
            open(tx, "w").close()
            os.utime(tx, (5000.0, 5000.0))                 # transcript is newer
            rows = machine.list_running()
            assert len(rows) == 1
            assert rows[0]["last_active"] == 5000.0        # transcript wins, not 1000
        finally:
            machine.SESSIONS_DIR, machine.PROJECTS_DIR = old_s, old_p


def test_machine_skips_sdk_children():
    # The bug: newer CLIs register the bridge's own `claude -p` children, so every
    # running chat showed twice — once as a bridge job, once as an external row.
    with tempfile.TemporaryDirectory() as sd:
        old = machine.SESSIONS_DIR
        machine.SESSIONS_DIR = sd
        try:
            for name, entry in (("1.json", "sdk-cli"), ("2.json", "claude-vscode")):
                with open(os.path.join(sd, name), "w") as f:
                    json.dump({"pid": os.getpid(), "sessionId": name[0],
                               "cwd": "/home/u/proj/app", "entrypoint": entry}, f)
            rows = machine.list_running()
            assert [r["source"] for r in rows] == ["vscode"]
        finally:
            machine.SESSIONS_DIR = old


# --- usage normalization ----------------------------------------------------

_USAGE_SAMPLE = {
    "five_hour": {"utilization": 28.0, "resets_at": "2026-06-23T01:49:59+00:00"},
    "seven_day": {"utilization": 51.4, "resets_at": "2026-06-24T11:59:59+00:00"},
    "limits": [
        {"kind": "session", "group": "session", "percent": 28, "severity": "normal",
         "resets_at": "2026-06-23T01:49:59+00:00", "is_active": False, "scope": None},
        {"kind": "weekly_all", "group": "weekly", "percent": 51, "severity": "warning",
         "resets_at": "2026-06-24T11:59:59+00:00", "is_active": True, "scope": None},
    ],
}


def test_usage_normalize():
    u = usage._normalize(_USAGE_SAMPLE)
    assert u["available"] is True
    assert u["five_hour"] == {"percent": 28, "resets_at": "2026-06-23T01:49:59+00:00",
                              "severity": "normal"}
    assert u["seven_day"]["percent"] == 51 and u["seven_day"]["severity"] == "warning"
    assert all(set(l) == {"kind", "group", "percent", "severity", "resets_at",
                          "is_active", "scope"} for l in u["limits"])   # scope names a scoped limit's model


def test_usage_normalize_missing_buckets():
    u = usage._normalize({"limits": []})
    assert u["available"] is True
    assert u["five_hour"] is None and u["seven_day"] is None


# --- store: running session ids (badge) -------------------------------------

def test_store_running_session_ids():
    s = store.create_session(556, "rp")
    other = store.create_session(556, "rp")
    store.start_turn(s["id"], "rt1", "go", [])               # leaves status 'running'
    store.start_turn(other["id"], "rt2", "go", [])
    store.finish_turn("rt2", "done", 0.0, 1)
    ids = store.running_session_ids(556)
    assert s["id"] in ids and other["id"] not in ids
    assert store.running_session_ids(424243) == []           # scoped by chat


# --- per-repo history + model capture ---------------------------------------

def test_store_history_aggregates():
    s = store.create_session(557, "hrepo")
    store.start_turn(s["id"], "h1", "first", [], model="opus")
    store.finish_turn("h1", "done", 0.02, 5)
    store.start_turn(s["id"], "h2", "second", [], model="sonnet")
    store.finish_turn("h2", "done", 0.03, 7)
    row = next(r for r in store.history(557) if r["id"] == s["id"])
    assert row["turn_count"] == 2
    assert row["total_elapsed"] == 12                     # time, not a list-price guess
    assert row["models"] == ["opus", "sonnet"]            # sorted, distinct
    assert row["project"] == "hrepo"
    assert row["last_activity"] >= row["created"]


def test_store_history_excludes_archived_by_default():
    s = store.create_session(558, "arepo")
    store.start_turn(s["id"], "a1", "x", [])
    store.archive(s["id"])
    assert all(r["id"] != s["id"] for r in store.history(558))
    assert any(r["id"] == s["id"] for r in store.history(558, include_archived=True))


def test_store_history_session_with_no_turns():
    s = store.create_session(560, "empty")
    row = next(r for r in store.history(560) if r["id"] == s["id"])
    assert row["turn_count"] == 0 and row["total_elapsed"] == 0 and row["models"] == []
    assert row["last_activity"] == s["updated"]            # falls back to session.updated


def test_store_init_idempotent_and_model_persisted():
    store.init()                                           # second call must not raise
    s = store.create_session(559, "mrepo")
    store.start_turn(s["id"], "m1", "x", [], model="haiku")
    row = next(r for r in store.history(559) if r["id"] == s["id"])
    assert row["models"] == ["haiku"]                      # migration applied, model stored


# --- pubsub -----------------------------------------------------------------

def test_pubsub_basic_and_overflow():
    q = pubsub.subscribe("t1")
    pubsub.publish("t1", {"n": 1})
    assert q.get_nowait() == {"n": 1}
    for i in range(600):
        pubsub.publish("t1", {"n": i})
    assert q.get_nowait() is pubsub.RESYNC      # backlog collapsed to a resync
    pubsub.unsubscribe("t1", q)
    pubsub.publish("t1", {"n": 2})              # no subscribers -> no error


# --- cross-surface continuity: store extensions -----------------------------

def test_store_migration_adds_origin_cwd_permission_columns():
    import sqlite3
    store.init()                                            # idempotent
    con = sqlite3.connect(config.BRIDGE_DB)
    cols = {r[1] for r in con.execute("PRAGMA table_info(sessions)").fetchall()}
    con.close()
    assert {"origin", "cwd", "permission_mode"} <= cols


def test_store_create_session_records_origin_cwd_permission():
    s = store.create_session(561, "proj", origin="dashboard", cwd="/tmp/proj",
                             permission_mode="bypassPermissions")
    assert s["origin"] == "dashboard"
    assert s["cwd"] == "/tmp/proj"
    assert s["permission_mode"] == "bypassPermissions"


def test_store_create_session_defaults_new_columns_to_none():
    s = store.create_session(561, "proj2")
    assert s["origin"] is None and s["cwd"] is None and s["permission_mode"] is None


def test_store_upsert_native_session_creates_row_keyed_by_uuid():
    uid = "11111111-2222-3333-4444-555555555555"
    s = store.upsert_native_session(uid, 562, "/np", "/tmp/np", title="hi there")
    assert s["id"] == uid and s["claude_session_id"] == uid
    assert s["origin"] == "vscode" and s["cwd"] == "/tmp/np"
    assert s["project"] == "/np" and s["title"] == "hi there"
    assert store.get_by_claude_session_id(uid)["id"] == uid


def test_store_upsert_native_session_dedups_and_refreshes():
    uid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    store.upsert_native_session(uid, 563, "/np", "/tmp/np", title="first", updated=100.0)
    store.upsert_native_session(uid, 563, "/np", "/tmp/np", title="ignored", updated=200.0)
    # read unfiltered: these rows use epoch-y timestamps to exercise mtime refresh,
    # which would otherwise be hidden by the 3-day recency cutoff.
    rows = [r for r in store.list_sessions_all(563, max_age_secs=None)
            if r["claude_session_id"] == uid]
    assert len(rows) == 1                                   # no duplicate row
    assert rows[0]["updated"] == 200.0                      # mtime refreshed
    assert rows[0]["title"] == "first"                      # user/first-msg title preserved


def test_store_upsert_native_refreshes_noise_title():
    uid = "noise-uuid-1"
    store.upsert_native_session(uid, 565, "/p", "/tmp",
                                title="<ide_opened_file>x</ide_opened_file>")
    store.upsert_native_session(uid, 565, "/p", "/tmp", title="clean prompt")
    rows = [r for r in store.list_sessions_all(565, max_age_secs=None)
            if r["claude_session_id"] == uid]
    assert rows[0]["title"] == "clean prompt"      # tag-noise title healed on rescan


def test_store_set_permission_mode_and_cwd():
    s = store.create_session(564, "pp")
    store.set_permission_mode(s["id"], "bypassPermissions")
    store.set_cwd(s["id"], "/tmp/pp")
    g = store.get_session(s["id"])
    assert g["permission_mode"] == "bypassPermissions" and g["cwd"] == "/tmp/pp"


def test_ensure_session_create_passes_origin_cwd_permission():
    s = store.ensure_session(570, "/newproj", None, origin="dashboard",
                             cwd="/tmp/newproj", permission_mode="bypassPermissions")
    assert s["origin"] == "dashboard" and s["cwd"] == "/tmp/newproj"
    assert s["permission_mode"] == "bypassPermissions"


def test_ensure_session_existing_ignores_create_args():
    a = store.create_session(571, "/p")
    s = store.ensure_session(571, "/p", a["id"], origin="miniapp", permission_mode="plan")
    assert s["id"] == a["id"] and s["origin"] is None        # existing row untouched


# --- runner: cross-surface run context (cwd + permission per session) --------

def test_resolve_context_new_session_gets_surface_default_permission():
    os.makedirs("/tmp/ctxnew", exist_ok=True)    # a session's run cwd must exist on disk
    sess, cwd, perm = runner._resolve_run_context(
        572, "/tmp/ctxnew", session_id=None, permission_mode=None, origin="dashboard")
    assert sess["permission_mode"] == config.NEW_SESSION_PERMISSION_MODE
    assert perm == config.NEW_SESSION_PERMISSION_MODE
    assert cwd == "/tmp/ctxnew" and sess["cwd"] == "/tmp/ctxnew"
    assert sess["origin"] == "dashboard"


def test_resolve_context_resumes_session_with_its_own_cwd_and_permission():
    os.makedirs("/tmp/realdir", exist_ok=True)   # a session's run cwd must exist on disk
    s = store.create_session(573, "/proj", origin="vscode", cwd="/tmp/realdir",
                             permission_mode="plan")
    sess, cwd, perm = runner._resolve_run_context(
        573, "/tmp/other", session_id=s["id"], permission_mode=None, origin="miniapp")
    assert sess["id"] == s["id"]
    assert cwd == "/tmp/realdir"               # the session's own cwd, not the chat's
    assert perm == "plan"                      # the session's stored permission


def test_resolve_context_explicit_permission_overrides_session():
    s = store.create_session(574, "/proj", cwd="/tmp/d", permission_mode="plan")
    _, _, perm = runner._resolve_run_context(
        574, "/tmp/d", session_id=s["id"], permission_mode="acceptEdits", origin="miniapp")
    assert perm == "acceptEdits"


# --- adopt-on-continue (native session -> store) ----------------------------

def test_store_set_origin():
    s = store.create_session(580, "/p", origin="vscode")
    store.set_origin(s["id"], "bridge")
    assert store.get_session(s["id"])["origin"] == "bridge"


def test_store_import_transcript_loads_turns_events_idempotent():
    s = store.create_session(581, "/p")
    turns = [{"id": "u1", "seq": 0, "prompt": "hi", "attachments": [], "status": "done",
              "cost": None, "elapsed": None, "started": 1.0, "model": "opus"}]
    events = [{"type": "text", "text": "yo", "seq": 0, "turn_id": "u1"}]
    assert store.import_transcript(s["id"], turns, events) is True
    t = store.transcript(s["id"])
    assert [x["id"] for x in t["turns"]] == ["u1"]
    assert t["turns"][0]["prompt"] == "hi" and t["turns"][0]["model"] == "opus"
    assert [e["type"] for e in t["events"]] == ["text"]
    assert store.import_transcript(s["id"], turns, events) is False   # idempotent no-op
    assert len(store.transcript(s["id"])["turns"]) == 1


def test_transcript_for_bridge_falls_back_to_jsonl_when_store_empty(monkeypatch):
    import tempfile
    from bridge import transcript_jsonl as _T
    from bridge.miniapp.server import transcript_for
    root = tempfile.mkdtemp()
    monkeypatch.setattr(_T, "PROJECTS_DIR", root)   # auto-restored (was leaking)
    uid = "fallback-uuid-1"
    sub = os.path.join(root, "p")
    os.makedirs(sub)
    with open(os.path.join(sub, uid + ".jsonl"), "w") as f:
        f.write(json.dumps({"type": "user", "uuid": "x1", "cwd": "/tmp",
                            "message": {"role": "user", "content": "jsonl only"}}) + "\n")
    s = store.create_session(590, "/p")                 # origin None, empty store turns
    store.set_claude_session_id(s["id"], uid)
    t = transcript_for(store.get_session(s["id"]))
    assert any(x["prompt"] == "jsonl only" for x in t["turns"])   # fell back to JSONL


def test_transcript_for_tail_outlines_turns_whose_events_it_cut():
    from bridge.miniapp.server import transcript_for
    s = store.create_session(591, "/p")
    turns = [{"id": f"o{i}", "seq": i, "prompt": f"p{i}", "attachments": [], "status": "done",
              "cost": None, "elapsed": 5.0, "started": float(i), "model": "opus"} for i in range(2)]
    events = [{"type": "result", "result": "first answer", "seq": 0, "turn_id": "o0"},
              {"type": "result", "result": "second answer", "seq": 1, "turn_id": "o1"}]
    store.import_transcript(s["id"], turns, events)
    t = transcript_for(store.get_session(s["id"]), 0, tail=1)
    assert [e["turn_id"] for e in t["events"]] == ["o1"]          # o0's events stay behind the cut
    assert [x["sum"]["answer"] for x in t["turns"]] == ["first answer", "second answer"]
    assert "sum" not in transcript_for(store.get_session(s["id"]), 0)["turns"][0]   # polls stay lean


def test_resolve_context_adopts_native_session_into_store(monkeypatch):
    import tempfile
    from bridge import transcript_jsonl as _T
    root = tempfile.mkdtemp()
    monkeypatch.setattr(_T, "PROJECTS_DIR", root)   # auto-restored (was leaking)
    uid = "adopt-uuid-1"
    sub = os.path.join(root, "p")
    os.makedirs(sub)
    with open(os.path.join(sub, uid + ".jsonl"), "w") as f:
        f.write(json.dumps({"type": "user", "uuid": "j1", "cwd": "/tmp/realcwd",
                            "message": {"role": "user", "content": "orig vscode msg"}}) + "\n")
        f.write(json.dumps({"type": "assistant", "uuid": "j2", "message": {
            "role": "assistant", "content": [{"type": "text", "text": "vscode reply"}]}}) + "\n")
    os.makedirs("/tmp/realcwd", exist_ok=True)   # a session's run cwd must exist on disk
    s = store.create_session(582, "/p", origin="vscode", cwd="/tmp/realcwd")
    store.set_claude_session_id(s["id"], uid)
    sess, cwd, perm = runner._resolve_run_context(
        582, "/tmp/other", session_id=s["id"], permission_mode=None, origin="miniapp")
    assert sess["origin"] == "bridge"                          # adopted into the store
    assert cwd == "/tmp/realcwd"                               # native cwd preserved
    assert perm == config.NEW_SESSION_PERMISSION_MODE          # continued from miniapp -> full
    tr = store.transcript(s["id"])
    assert any(t["prompt"] == "orig vscode msg" for t in tr["turns"])   # history imported


def test_run_context_falls_back_when_session_cwd_removed():
    """A session's stored cwd can be a git worktree that was later removed. The run
    must fall back to the project dir, not pass the dead path to subprocess (which
    raises FileNotFoundError, misreported as '`claude` not found on PATH')."""
    from bridge import runner
    chat = 8123
    os.makedirs(os.path.join(config.BASE_PATH, "wt_proj"), exist_ok=True)
    s = store.create_session(chat, "/wt_proj", origin="dashboard",
                             cwd="/tmp/removed-worktree-zzz")   # does not exist
    sess, cwd, perm = runner._finalize_run_context(
        s, "/tmp", permission_mode=None, origin="dashboard")    # the caller's folder: another project's
    assert cwd == os.path.realpath(os.path.join(config.BASE_PATH, "wt_proj"))   # its own project's folder


def test_run_context_resumes_in_the_tree_it_moved_into(tmp_path):
    """With its cwd removed, a session that moved into a still-existing worktree
    resumes there, not in the project dir (which may be the removed tree)."""
    from bridge import runner
    s = store.create_session(8123, "/wt_proj", origin="dashboard",
                             cwd="/tmp/removed-worktree-zzz")   # does not exist
    store.set_work_cwd(s["id"], str(tmp_path))
    _, cwd, _ = runner._finalize_run_context(
        store.get_session(s["id"]), "/tmp", permission_mode=None, origin="dashboard")
    assert cwd == str(tmp_path)


# --- websocket framing (terminal transport) ---------------------------------

def test_ws_accept_key_rfc_example():
    from bridge import wsutil
    # RFC 6455 §1.3 canonical handshake example.
    assert wsutil.accept_key("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="


def test_ws_encode_frame_small_unmasked():
    from bridge import wsutil
    # FIN + binary opcode (0x82), no mask bit, len=2, payload — server frames unmasked.
    assert wsutil.encode_frame(b"hi", wsutil.OP_BINARY) == b"\x82\x02hi"


def test_ws_encode_frame_126_extended_length():
    import struct
    from bridge import wsutil
    payload = b"x" * 200
    f = wsutil.encode_frame(payload, wsutil.OP_BINARY)
    assert f[0] == 0x82 and f[1] == 126
    assert struct.unpack(">H", f[2:4])[0] == 200
    assert f[4:] == payload


def test_ws_encode_frame_64bit_length():
    import struct
    from bridge import wsutil
    payload = b"y" * 70000
    f = wsutil.encode_frame(payload, wsutil.OP_BINARY)
    assert f[1] == 127
    assert struct.unpack(">Q", f[2:10])[0] == 70000
    assert f[10:] == payload


def test_ws_decode_masked_client_text_frame():
    import io
    from bridge import wsutil
    mask, payload = b"\x01\x02\x03\x04", b"ping"
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    frame = bytes([0x81, 0x80 | len(payload)]) + mask + masked
    assert wsutil.decode_frame(io.BytesIO(frame)) == (wsutil.OP_TEXT, b"ping")


def test_ws_decode_close_frame():
    import io
    from bridge import wsutil
    frame = bytes([0x88, 0x80]) + b"\x00\x00\x00\x00"   # close, masked, zero-length
    op, _ = wsutil.decode_frame(io.BytesIO(frame))
    assert op == wsutil.OP_CLOSE


def test_ws_decode_eof_returns_none():
    import io
    from bridge import wsutil
    assert wsutil.decode_frame(io.BytesIO(b"")) is None


# --- terminals (PTY registry) ------------------------------------------------

def _wait_for(pred, secs=3.0):
    import time as _t
    end = _t.time() + secs
    while _t.time() < end:
        if pred():
            return True
        _t.sleep(0.05)
    return pred()


def test_terminal_cap_enforced():
    from bridge import terminals
    orig = terminals.MAX_TERMS
    terminals.MAX_TERMS = 2
    made = []
    try:
        made.append(terminals.create("/tmp")["id"])
        made.append(terminals.create("/tmp")["id"])
        r = terminals.create("/tmp")
        assert "id" not in r and r.get("error")
    finally:
        terminals.MAX_TERMS = orig
        for t in made:
            terminals.close(t)


def test_terminal_create_info_close_lifecycle():
    from bridge import terminals
    tid = terminals.create("/tmp", project="projL")["id"]
    info = {t["id"]: t for t in terminals.info(None)}
    assert tid in info and info[tid]["alive"] is True
    assert terminals.close(tid)["ok"] is True
    assert all(t["id"] != tid for t in terminals.info(None))   # dropped synchronously


def test_terminal_info_filters_by_project():
    from bridge import terminals
    a = terminals.create("/tmp", project="projA")["id"]
    b = terminals.create("/tmp", project="projB")["id"]
    try:
        ids_a = {t["id"] for t in terminals.info("projA")}
        assert a in ids_a and b not in ids_a
        assert {t["id"] for t in terminals.info(None)} >= {a, b}
    finally:
        terminals.close(a)
        terminals.close(b)


def test_terminal_resize_reflected_in_info():
    from bridge import terminals
    tid = terminals.create("/tmp", cols=80, rows=24)["id"]
    try:
        terminals.resize(tid, 120, 40)
        info = {t["id"]: t for t in terminals.info(None)}[tid]
        assert info["cols"] == 120 and info["rows"] == 40
    finally:
        terminals.close(tid)


def test_terminal_write_echoes_through_attached_socket(monkeypatch):
    from bridge import terminals
    monkeypatch.setenv("SHELL", "/bin/sh")          # fast, deterministic (no heavy rc)
    monkeypatch.setattr(terminals, "session_env", lambda: {})
    got = bytearray()
    tid = terminals.create("/tmp")["id"]
    try:
        terminals.attach(tid, lambda b: got.extend(b))
        terminals.write(tid, b"echo READY_MARK\n")
        assert _wait_for(lambda: b"READY_MARK" in bytes(got))
    finally:
        terminals.close(tid)


def test_terminal_shell_gets_a_256_colour_term(monkeypatch):
    # The bridge runs as a systemd unit with no TERM; a shell that inherits that
    # writes malformed colour escapes and the prompt renders black on black.
    from bridge import terminals
    monkeypatch.setenv("SHELL", "/bin/sh")
    monkeypatch.setattr(terminals, "session_env", lambda: {})
    got = bytearray()
    tid = terminals.create("/tmp")["id"]
    try:
        terminals.attach(tid, lambda b: got.extend(b))
        terminals.write(tid, b"echo TERM_IS_$TERM\n")
        assert _wait_for(lambda: b"TERM_IS_xterm-256color" in bytes(got))
    finally:
        terminals.close(tid)


def test_dashboard_ws_authorization():
    from bridge.dashboard import server as dash
    host = f"127.0.0.1:{config.DASH_PORT}"
    origin = f"http://{host}"
    assert dash._ws_authorized(host, origin, config.DASH_TOKEN) is True
    assert dash._ws_authorized("evil.example", origin, config.DASH_TOKEN) is False
    assert dash._ws_authorized(host, "http://evil.example", config.DASH_TOKEN) is False
    assert dash._ws_authorized(host, origin, "badtoken") is False


def test_current_branch_cached_dedupes_within_ttl():
    from bridge import git
    calls = []
    real = git.current_branch
    git.current_branch = lambda cwd: (calls.append(cwd), "feat/x")[1]
    git._branch_cache.clear()
    try:
        assert git.current_branch_cached("/wt") == "feat/x"
        assert git.current_branch_cached("/wt") == "feat/x"
        assert len(calls) == 1            # second call served from cache
        assert git.current_branch_cached("") == ""   # empty cwd short-circuits
    finally:
        git.current_branch = real
        git._branch_cache.clear()


def test_project_config_prod_url_roundtrip():
    from bridge import project_config
    project_config.set_prod_url("proj/pu", "https://app.example.com/")
    assert project_config.prod_url("proj/pu") == "https://app.example.com/"
    project_config.set_prod_url("proj/pu", "")     # blank clears
    assert project_config.prod_url("proj/pu") is None


# --- auto-resume: only the user may stop a turn ------------------------------

def test_restart_killed_only_for_shutdown_errors(monkeypatch):
    from bridge import state
    job = runner.Job("rk1", 555, "s-rk")
    job.status = "error"
    monkeypatch.setattr(state, "shutting_down", True)
    assert runner._restart_killed(job)
    job.interrupted = True                        # user Stop → not a restart kill
    assert not runner._restart_killed(job)
    job.interrupted, job.timed_out = False, True  # watchdog brake → keep the error
    assert not runner._restart_killed(job)
    job.timed_out, job.status = False, "done"     # finished fine → record it
    assert not runner._restart_killed(job)
    job.status = "error"
    monkeypatch.setattr(state, "shutting_down", False)
    assert not runner._restart_killed(job)        # bridge alive → real error


def _queued_turn(monkeypatch, project):
    """A real queue whose one item runs as job "j1" in a fresh session, and a
    spawn that fails at once, so _run_streaming goes straight to its finally."""
    from bridge import queue_manager, toolsets
    q = queue_manager.PreviewQueue(run_fn=lambda item: "j1", persist_path=None)
    monkeypatch.setattr(queue_manager, "_instance", q)
    sid = store.create_session(555, project)["id"]
    q.enqueue(sid, text="step", prompt="p", images=[], model=None, effort=None,
              permission_mode=None, width=0, sel=[], surface="rivendell",
              chat_id=555, project=config.BASE_PATH)

    class Popen:
        def __init__(self, cmd, **kw):
            raise FileNotFoundError
    monkeypatch.setattr(runner.subprocess, "Popen", Popen)
    monkeypatch.setattr(toolsets, "ready", lambda: True)
    return q, sid


def test_a_restart_killed_turn_stays_running_in_the_queue(monkeypatch):
    """Its item must reach preview_queue.json still "running", which the reload
    re-queues: a "failed" one would sink a queue-mode batch on re-attach."""
    from bridge import state
    q, sid = _queued_turn(monkeypatch, "p-rk-queue")
    monkeypatch.setattr(state, "shutting_down", True)
    runner._run_streaming(runner.Job("j1", 555, sid), "p", [], config.BASE_PATH)
    assert q.snapshot(sid)["items"][0]["status"] == "running"


def test_a_failed_turn_hands_the_queue_its_error(monkeypatch):
    q, sid = _queued_turn(monkeypatch, "p-err-queue")
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)   # no ping thread
    job = runner.Job("j1", 555, sid)
    job.error_msg = "tests red"            # what a child that died without a result leaves
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    it = q.snapshot(sid)["items"][0]
    assert (it["status"], it["error"]) == ("failed", "tests red")


def test_a_turn_ends_its_flow_step_before_the_queue_starts_the_next(monkeypatch):
    """The prompt queued behind it may start another flow (paths.end_turn_step)."""
    from bridge import paths
    q, sid = _queued_turn(monkeypatch, "p-step-queue")
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)   # no ping thread
    seen = []
    monkeypatch.setattr(paths, "end_turn_step", lambda job: seen.append("step"))
    done = q.notify_job_done
    monkeypatch.setattr(q, "notify_job_done", lambda *a, **kw: (seen.append("queue"), done(*a, **kw)))
    runner._run_streaming(runner.Job("j1", 555, sid), "p", [], config.BASE_PATH)
    assert seen == ["step", "queue"]


# --- restart-safe runs: a stop signal is the restart, not a crash -------------

def _child(rc, stderr=""):
    """A claude that prints nothing on stdout and exits `rc`."""
    class Child:
        def __init__(self, cmd, **kw):
            self.stdin, self.stdout = io.StringIO(), io.StringIO("")
            self.stderr = io.StringIO(stderr)
            self.returncode = rc

        def poll(self):
            return self.returncode

        def wait(self, timeout=None):
            return self.returncode

        def kill(self):
            pass
    return Child


def _dying_turn(monkeypatch, project, rc, stderr=""):
    """A started turn whose child exits `rc` the moment it spawns. Every tool
    switched on, so the run never asks toolsets (or `claude mcp list`) for a
    default deny list."""
    from bridge import toolsets
    sid = store.create_session(555, project)["id"]
    store.set_disabled_tools(sid, [])
    job = runner.Job(f"j-{project}", 555, sid)
    store.start_turn(sid, job.id, "p", [])
    monkeypatch.setattr(runner.subprocess, "Popen", _child(rc, stderr))
    monkeypatch.setattr(toolsets, "ready", lambda: True)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    return sid, job


def _row(sid):
    return store.transcript(sid)["turns"][0]


def _errors(job):
    return [e for e in job.events if e["type"] == "error"]


def test_a_child_the_stop_killed_is_left_for_recovery_without_an_error(monkeypatch):
    """Flag already up: the turn stays 'running' for boot recovery and journals no
    error. The error event is what made restart casualties read CRASHED."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-stop-flag", 143)
    monkeypatch.setattr(state, "shutting_down", True)
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert _errors(job) == []
    assert _row(sid)["status"] == "running"


def test_a_child_that_dies_before_the_flag_rises_is_still_the_restart(monkeypatch):
    """The stop signal can reach the bridge and its child together, and the child
    can die a beat before the main thread raises shutting_down."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-stop-race", 143)
    monkeypatch.setattr(state, "shutting_down", False)
    flag = threading.Timer(0.3, setattr, (state, "shutting_down", True))
    flag.start()
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    flag.join()   # never let the flag rise after monkeypatch has put it back
    assert _errors(job) == []
    assert _row(sid)["status"] == "running"


def test_a_stop_killed_child_that_spoke_on_stderr_is_still_the_restart(monkeypatch):
    """The call is the exit code's, not the message's: whatever a dying child
    prints must not turn the restart back into a crash."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-stop-noise", 143,
                           stderr="MCP server goals: connection closed\n")
    monkeypatch.setattr(state, "shutting_down", True)
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert _errors(job) == []
    assert _row(sid)["status"] == "running"


@pytest.mark.parametrize("rc", [130, -2])
def test_a_child_sigint_took_down_is_the_restart_too(monkeypatch, rc):
    """SIGINT (Ctrl-C under `mystical run`, `mystical stop`'s group signal) is a
    stop signal like SIGTERM: the death waits for the flag the same way."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, f"p-stop-int{rc}", rc)
    monkeypatch.setattr(state, "shutting_down", False)
    flag = threading.Timer(0.3, setattr, (state, "shutting_down", True))
    flag.start()
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    flag.join()   # never let the flag rise after monkeypatch has put it back
    assert _errors(job) == []
    assert _row(sid)["status"] == "running"


def test_a_watchdog_kill_during_shutdown_stays_killed_as_hung(monkeypatch):
    """The hang brake outranks the restart: a run the watchdog killed is still
    recorded as hung with the bridge going down, so it keeps reading KILLED AS
    HUNG instead of passing for a restart casualty."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-hung-stop", -9)
    job.timed_out = True                  # what _watchdog sets before proc.kill()
    monkeypatch.setattr(state, "shutting_down", True)
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert "killed as hung" in (job.error_msg or "")
    row = _row(sid)
    assert row["status"] == "error" and row["elapsed"] is not None


def test_a_sigterm_with_the_bridge_staying_up_is_an_honest_crash(monkeypatch):
    """Nobody is stopping: after the grace it is recorded and finished like any
    crash, with an elapsed, which is what keeps outcomes saying CRASHED."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-stop-real", 143)
    monkeypatch.setattr(state, "shutting_down", False)
    monkeypatch.setattr(runner, "STOP_GRACE", 0.2)
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert job.error_msg == "claude exited 143"
    row = _row(sid)
    assert row["status"] == "error" and row["elapsed"] is not None


def test_an_oom_kill_is_recorded_at_once(monkeypatch):
    """SIGKILL from the kernel is a crash with the bridge up: no wait for a flag
    that is not coming."""
    from bridge import state
    sid, job = _dying_turn(monkeypatch, "p-oom", -9)
    monkeypatch.setattr(state, "shutting_down", False)
    t0 = time.time()
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert time.time() - t0 < runner.STOP_GRACE
    assert job.error_msg == "claude exited -9"
    assert _row(sid)["status"] == "error"


def test_the_stop_grace_rides_out_a_wall_clock_step(monkeypatch):
    """The grace is a duration, so it runs on the monotonic clock: a wall clock
    stepped forward mid-wait (WSL resyncing after the host slept) must not cut
    it short and turn the restart back into a crash."""
    from bridge import state

    class Stepping:
        """The time module, its wall clock an hour further on at every read."""
        steps = 0

        def __getattr__(self, name):
            return getattr(time, name)

        def time(self):
            self.steps += 1
            return time.time() + 3600 * self.steps

    monkeypatch.setattr(runner, "time", Stepping())
    monkeypatch.setattr(state, "shutting_down", False)
    flag = threading.Timer(0.3, setattr, (state, "shutting_down", True))
    flag.start()
    try:
        assert runner._stopping(143)
    finally:
        flag.join()   # never let the flag rise after monkeypatch has put it back


def test_shutdown_stops_the_children_after_raising_the_flag(monkeypatch):
    """KillMode=mixed sends the stop signal to the bridge alone, and selfupdate's
    in-place re-exec sends none: either way the bridge takes its children down
    itself, after shutting_down is up, so each runner thread reads the death as
    the restart."""
    import claude_telegram_bridge as entry
    from bridge import devserver, landing, native_activity, pubsub, rivendell, state
    seen = []
    monkeypatch.setattr(state, "shutting_down", False)
    monkeypatch.setattr(runner, "stop_children", lambda: seen.append(state.shutting_down))
    for mod, name in ((rivendell, "stop"), (native_activity, "stop"),
                      (devserver, "stop_all"), (landing, "stop"), (pubsub, "shutdown")):
        monkeypatch.setattr(mod, name, lambda: None)
    for flag in ("RIVENDELL_ENABLE", "MINIAPP_ENABLE", "DASH_ENABLE"):
        monkeypatch.setattr(config, flag, False)
    monkeypatch.setattr(state, "miniapp_tunnel_proc", None)
    entry._shutdown()
    assert seen == [True]


def test_shutdown_stops_whatever_starts_runs_before_the_children(monkeypatch):
    """Rivendell and both servers go first: a run started after stop_children
    took its snapshot would outlive it, and the RESTART overlay would reload
    into a dashboard still answering from the dying process."""
    import claude_telegram_bridge as entry
    from bridge import devserver, landing, native_activity, rivendell, state
    from bridge.dashboard import server as dash
    from bridge.miniapp import server as miniapp
    calls = []
    monkeypatch.setattr(state, "shutting_down", False)
    for mod, name, label in ((rivendell, "stop", "rivendell"), (miniapp, "stop", "miniapp"),
                             (dash, "stop", "dash"), (runner, "stop_children", "children"),
                             (native_activity, "stop", "native"),
                             (devserver, "stop_all", "devserver"),
                             (landing, "stop", "landing"), (pubsub, "shutdown", "pubsub")):
        monkeypatch.setattr(mod, name, lambda label=label: calls.append(label))
    for flag in ("RIVENDELL_ENABLE", "MINIAPP_ENABLE", "DASH_ENABLE"):
        monkeypatch.setattr(config, flag, True)
    monkeypatch.setattr(state, "miniapp_tunnel_proc", None)
    entry._shutdown()
    assert calls.index("children") > max(calls.index(s)
                                         for s in ("rivendell", "miniapp", "dash"))


def test_shutdown_stops_rivendell_without_the_env_flag(monkeypatch):
    """Instances enabled in the PLUGINS tab run without RIVENDELL_ENABLE: start()
    reconciles from the instance store at every boot. A worker the stop skipped
    would keep claiming requests through the shutdown that it can't run."""
    import claude_telegram_bridge as entry
    from bridge import devserver, landing, native_activity, rivendell, state
    calls = []
    monkeypatch.setattr(state, "shutting_down", False)
    for mod, name, label in ((rivendell, "stop", "rivendell"),
                             (runner, "stop_children", "children"),
                             (native_activity, "stop", "native"),
                             (devserver, "stop_all", "devserver"),
                             (landing, "stop", "landing"), (pubsub, "shutdown", "pubsub")):
        monkeypatch.setattr(mod, name, lambda label=label: calls.append(label))
    for flag in ("RIVENDELL_ENABLE", "MINIAPP_ENABLE", "DASH_ENABLE"):
        monkeypatch.setattr(config, flag, False)
    monkeypatch.setattr(state, "miniapp_tunnel_proc", None)
    entry._shutdown()
    assert "rivendell" in calls and calls.index("rivendell") < calls.index("children")


def test_no_run_starts_once_the_bridge_is_stopping(monkeypatch):
    """Nothing may spawn a claude once _shutdown has begun: stop_children has
    taken its snapshot, and an in-place re-exec would leave that child running
    beside the session boot recovery resumes."""
    from bridge import state

    def no_session(*a, **k):
        raise AssertionError("a stopping bridge must not even resolve a session")

    monkeypatch.setattr(state, "shutting_down", True)
    monkeypatch.setattr(runner, "_resolve_session", no_session)
    assert runner.start_streaming_job(555, "p", [], project=config.BASE_PATH) is None


def test_a_second_stop_signal_cannot_abort_the_shutdown(monkeypatch):
    """Two RESTART clicks each schedule a SIGINT. The first unwinds into
    _shutdown; a second that raised there too would skip the rest of it and the
    re-exec, and systemd counts a death by SIGINT as clean, so
    Restart=on-failure would leave the bridge down."""
    import claude_telegram_bridge as entry
    from bridge import state
    monkeypatch.setattr(state, "shutting_down", False)
    with pytest.raises(KeyboardInterrupt):
        entry._on_stop_signal(signal.SIGINT, None)
    assert state.shutting_down
    try:
        entry._on_stop_signal(signal.SIGINT, None)      # mid-_shutdown: ignored
    except KeyboardInterrupt:
        raise AssertionError("a second stop signal aborted the shutdown") from None


def test_stop_children_gives_them_one_deadline_not_one_each(monkeypatch):
    """Three children that ignore SIGTERM cost STOP_WAIT in all, not three
    times it: stop_children is one step of a shutdown systemd times out."""
    monkeypatch.setattr(runner, "STOP_WAIT", 0.3)
    waited = []

    class Stuck:
        killed = False

        def poll(self):
            return None

        def terminate(self):
            pass

        def wait(self, timeout=None):
            waited.append(timeout)
            time.sleep(timeout)
            raise runner.subprocess.TimeoutExpired("claude", timeout)

        def kill(self):
            self.killed = True

    jobs = [runner.Job(f"j-stuck-{i}", 555) for i in range(3)]
    for j in jobs:
        j.proc = Stuck()
        monkeypatch.setitem(runner._jobs, j.id, j)
    runner.stop_children()
    assert sum(waited) <= runner.STOP_WAIT + 0.05
    assert all(j.proc.killed for j in jobs)


def test_midrun_crash_auto_resumes_capped(monkeypatch):
    s = store.create_session(555, "p-crash")
    store.set_claude_session_id(s["id"], "csid-crash")
    started = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **kw: (started.append((a, kw)), object())[1])
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)

    def crashed_turn():
        job = runner.Job(f"jc{len(started)}", 555, s["id"])
        job.status = "error"
        return runner._maybe_auto_resume(job, "/tmp", None, None)

    assert all(crashed_turn() for _ in range(runner.AUTO_RESUME_MAX))  # crashes resume…
    assert not crashed_turn()                     # …until AUTO_RESUME_MAX gives up
    assert len(started) == runner.AUTO_RESUME_MAX
    assert started[0][0][1] == runner.RESUME_NUDGE
    ok = runner.Job("jok", 555, s["id"])          # a healthy turn resets the cap
    ok.status = "done"
    runner._maybe_auto_resume(ok, "/tmp", None, None)
    assert crashed_turn()


def test_timeout_auto_resumes_capped(monkeypatch):
    s = store.create_session(555, "p-timeout")
    store.set_claude_session_id(s["id"], "csid-timeout")
    started, notes = [], []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **kw: (started.append((a, kw)), object())[1])
    monkeypatch.setattr(runner, "_notify", lambda cid, m, kb=None, **kw: notes.append(m))

    def timed_out_turn():
        job = runner.Job(f"jt{len(started)}", 555, s["id"])
        job.status, job.timed_out = "error", True
        job.error_msg = f"⏱️ No output for {config.RUN_TIMEOUT // 60} min — killed as hung."
        return runner._maybe_auto_resume(job, "/tmp", None, None)

    # the watchdog no longer ends the task…
    assert all(timed_out_turn() for _ in range(runner.AUTO_RESUME_MAX))
    assert not timed_out_turn()   # …but a turn that only ever times out eventually stops
    assert len(started) == runner.AUTO_RESUME_MAX
    assert started[0][0][1] == runner.TIMEOUT_NUDGE  # distinct from the crash nudge
    assert "hung" in notes[0]
    ok = runner.Job("jtok", 555, s["id"])          # a turn that finishes resets the cap
    ok.status = "done"
    runner._maybe_auto_resume(ok, "/tmp", None, None)
    assert timed_out_turn()


def test_turn_ending_on_an_echoed_silent_reminder_resumes_capped(monkeypatch):
    """Claude Code's silent-turn reminder, copied back as the whole answer, ends
    the turn mid-task: it reads 'done', but nobody stopped it."""
    s = store.create_session(555, "p-echo")
    store.set_claude_session_id(s["id"], "csid-echo")
    started = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **kw: (started.append((a, kw)), object())[1])
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)

    def turn(result, interrupted=False):
        job = runner.Job(f"je{len(started)}", 555, s["id"])
        job.status, job.result, job.interrupted = "done", result, interrupted
        return runner._maybe_auto_resume(job, "/tmp", None, None)

    echo = ("The user hasn't heard from you in a while — say in a few words "
            "what you're doing, then continue.")                      # the server's wording
    stock = ("The user hasn't heard from you in a while. As you continue, keep them "
             "updated when there's something to tell — a finding, a change of plan.")
    assert not turn("Done: the tests pass.")      # a real answer is left alone
    assert not turn(echo, interrupted=True)       # so is one the user stopped
    assert all(turn(echo) for _ in range(runner.AUTO_RESUME_MAX))
    assert not turn(echo)                         # a model that only echoes stops
    assert len(started) == runner.AUTO_RESUME_MAX
    assert started[0][0][1] == runner.ECHO_NUDGE
    assert not turn("Done.")                      # a real answer resets the cap
    assert turn(stock)                            # Claude Code's own wording too


def test_midrun_no_resume_for_user_stop_or_shutdown(monkeypatch):
    from bridge import state
    s = store.create_session(555, "p-noresume")
    store.set_claude_session_id(s["id"], "csid-noresume")

    def boom(*a, **kw):
        raise AssertionError("must not spawn a resume")
    monkeypatch.setattr(runner, "start_streaming_job", boom)

    job = runner.Job("jn", 555, s["id"])
    job.status, job.interrupted = "error", True
    assert not runner._maybe_auto_resume(job, "/tmp", None, None)   # user Stop
    job.interrupted, job.timed_out = False, True
    monkeypatch.setattr(state, "shutting_down", True)
    assert not runner._maybe_auto_resume(job, "/tmp", None, None)   # timed out mid-restart
    job.timed_out = False
    assert not runner._maybe_auto_resume(job, "/tmp", None, None)   # restarting
    monkeypatch.setattr(state, "shutting_down", False)
    fresh = store.create_session(555, "p-noinit")                   # never got an init event
    job2 = runner.Job("jn2", 555, fresh["id"])
    job2.status = "error"
    assert not runner._maybe_auto_resume(job2, "/tmp", None, None)  # no claude session id


def test_watchdog_kills_silence_not_work(monkeypatch):
    """The watchdog is a hang detector, not a work cap: a turn that keeps
    producing events runs past RUN_TIMEOUT untouched; one that stays quiet for
    RUN_TIMEOUT while nothing waits on the user is killed."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 1)

    def watch(job, proc):
        threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()

    # Busy well past RUN_TIMEOUT: events keep landing, so it is never killed.
    job, proc = runner.Job("wd-busy", 555), _FakeProc()
    watch(job, proc)
    for _ in range(6):
        time.sleep(0.4)
        job.add({"type": "thinking"})
    assert not proc.killed and not job.timed_out
    proc._returncode = 0                       # child exits on its own

    # Quiet because a card waits on the user: not a hang. Silence counts from
    # the answer, and a run that then stays silent is killed.
    job, proc = runner.Job("wd-quiet", 555), _FakeProc()
    job.add_pending({"request_id": "r1", "kind": "question"})
    watch(job, proc)
    time.sleep(2.5)
    assert not proc.killed
    job.clear_pending()
    assert not proc.killed
    time.sleep(2.5)
    assert proc.killed and job.timed_out


def test_watchdog_ends_a_done_turn_held_only_by_background_shells(monkeypatch):
    """claude -p stays alive after the turn's result while a background task
    runs, without limit (CEILING_MS=0 in _run_env): a background dev server held
    a finished turn RUNNING for hours. A background agent reports back into the
    process and the model carries on, so the watchdog waits for it; once no
    agent is working, it ends the child and the turn finishes as done."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 60)
    monkeypatch.setattr(runner, "BG_SHELL_GRACE", 0.5)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    working = {"agents": 1}
    monkeypatch.setattr(runner, "_running_agents", lambda sid: working["agents"])
    job, proc = runner.Job("wd-bg", 555), _FakeProc()
    job.session_id = "csid"
    job.add({"type": "result"})
    job.status = "done"
    job.bg = {"s1": {"type": "shell", "desc": "Run the suite", "since": 0},
              "a1": {"type": "agent", "desc": "Review the diff", "since": 0}}
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(1.5)
    assert not proc.terminated                 # an agent still works: wait for it
    working["agents"] = 0
    time.sleep(2.5)                            # the grace runs from the agent's end
    assert proc.terminated and proc.killed     # SIGTERM, then SIGKILL after INTERRUPT_KILL
    assert not job.timed_out                   # ended, not hung: no error row, no resume
    assert job.bg_ended == ["Run the suite"]   # what carry_on tells the session it lost


def test_a_helper_that_ends_after_the_turn_gets_its_grace_from_its_end(monkeypatch):
    """apex 2026-11-30: a Helper reported 17 min after its Turn's last event, and
    the process was killed the moment it ended, before the woken model said a
    word. A Helper ending adds no event, so the grace now counts from its end."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 60)
    monkeypatch.setattr(runner, "BG_SHELL_GRACE", 1.5)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    working = {"agents": 1}
    monkeypatch.setattr(runner, "_running_agents", lambda sid: working["agents"])
    job, proc = runner.Job("wd-late", 555), _FakeProc()
    job.session_id = "csid"
    job.add({"type": "result"})
    job.status = "done"
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(3.0)                            # the Turn's last event is long past the grace
    working["agents"] = 0                      # the Helper ends: no event lands
    time.sleep(1.2)
    assert not proc.terminated                 # the woken model has its grace
    time.sleep(2.0)
    assert proc.terminated and not job.timed_out   # nothing came: the turn ends as before


def test_a_turn_with_nothing_open_ends_after_the_grace(monkeypatch):
    monkeypatch.setattr(config, "RUN_TIMEOUT", 60)
    monkeypatch.setattr(runner, "BG_SHELL_GRACE", 1.0)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    monkeypatch.setattr(runner, "_running_agents", lambda sid: 0)
    job, proc = runner.Job("wd-none", 555), _FakeProc()
    job.session_id = "csid"
    job.add({"type": "result"})
    job.status = "done"
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(0.5)
    assert not proc.terminated
    time.sleep(1.8)
    assert proc.terminated and not job.timed_out


def test_every_session_is_told_a_background_command_keeps_its_turn_waiting():
    """The CLI's Bash tool promises a wake-up when a background command exits. The watchdog
    keeps the turn waiting for it, up to its cap, so the session prompt says so, with the
    watchdog's own number."""
    assert f"{int(runner.BG_WAIT_CAP // 3600)} hours" in runner._LOG_NOTE and "woken" in runner._LOG_NOTE


def _bg_started(tid="b1", use="toolu_bg", kind="local_bash"):
    return {"type": "system", "subtype": "task_started", "task_id": tid, "tool_use_id": use,
            "description": "Build and test", "task_type": kind, "is_backgrounded": True}


def test_a_background_command_gets_a_card_when_it_starts_and_when_it_ends():
    """The CLI's task events (seen on 2.1.323) become the transcript's card: what
    is running, then how it ended. A sub-agent's task and an agent are not this
    chat's commands, and a monitor's per-event notice does not close its card."""
    job = runner.Job("bg-card", 555)
    runner._handle_event(job, {"type": "assistant", "message": {"content": [
        {"type": "tool_use", "id": "toolu_bg", "name": "Bash",
         "input": {"command": "make test", "run_in_background": True}}]}})
    runner._handle_event(job, _bg_started())
    runner._handle_event(job, {**_bg_started("a1"), "task_type": "local_agent"})
    runner._handle_event(job, {**_bg_started("s1"), "owned_by_subagent": True})
    assert list(job.bg_tasks) == ["b1"]
    card = [e for e in job.events if e["type"] == "background"]
    assert len(card) == 1 and card[0]["state"] == "running" and card[0]["id"] == "b1"
    assert card[0]["command"] == "make test" and card[0]["text"] == "Build and test"
    assert card[0]["kind"] == "command"

    runner._handle_event(job, {"type": "system", "subtype": "task_notification",
                               "task_id": "b1", "status": "running", "summary": "an event"})
    assert "b1" in job.bg_tasks
    runner._handle_event(job, {"type": "system", "subtype": "task_notification", "task_id": "b1",
                               "status": "completed", "summary": "completed (exit code 0)"})
    assert not job.bg_tasks
    end = job.events[-1]
    assert end["type"] == "background_done" and end["state"] == "completed" and end["id"] == "b1" and "exit code 0" in end["text"]


def test_watchdog_waits_for_a_background_command_then_ends_the_turn(monkeypatch):
    """An agent that ends its turn to wait for a background command is woken by
    the CLI when it finishes, in the same process. The 15 s grace used to kill
    that process and the command with it, so the agent never continued. The
    turn now waits (BG_WAIT_CAP), reads as waiting, and is ended only once the
    command is done and nothing else can wake it."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 1)       # a wait is not a hang either
    monkeypatch.setattr(runner, "BG_SHELL_GRACE", 0.5)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    monkeypatch.setattr(runner, "_running_agents", lambda sid: 0)
    job, proc = runner.Job("wd-wait", 555), _FakeProc()
    job.session_id = "csid"
    runner._handle_event(job, _bg_started())
    runner._handle_event(job, {"type": "result", "result": "waiting", "num_turns": 2})
    assert job.bg_waiting() and job.activity()["label"] == "waiting on 1 background command"
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(2.5)
    assert not proc.terminated and not proc.killed and not job.timed_out
    runner._handle_event(job, {"type": "system", "subtype": "task_notification",
                               "task_id": "b1", "status": "completed", "summary": "done"})
    time.sleep(2.0)                            # nothing left to wake it: the old grace
    assert proc.terminated and not job.timed_out


def test_watchdog_gives_up_on_a_background_command_at_the_cap(monkeypatch):
    """A dev server started as a background command never ends: at the cap the
    child goes, the card closes as expired and the turn is done, not hung."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 60)
    monkeypatch.setattr(runner, "BG_WAIT_CAP", 1.0)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    monkeypatch.setattr(runner, "_running_agents", lambda sid: 0)
    job, proc = runner.Job("wd-cap", 555), _FakeProc()
    job.session_id = "csid"
    runner._handle_event(job, _bg_started())
    runner._handle_event(job, {"type": "result", "result": "started", "num_turns": 2})
    job.bg = {"b1": {"type": "shell", "desc": "dev server", "since": 0}}   # the same task, as the pill lists it
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(2.5)
    assert proc.terminated and not job.timed_out and not job.bg_tasks
    last = job.events[-1]
    assert (last["type"], last["id"], last["state"]) == ("background_done", "b1", "expired")
    assert job.bg_ended == []      # the card's checkbox tells the session here, never carry_on as well


def test_a_new_message_ends_the_wait_on_a_background_command(monkeypatch):
    """The waiting child holds the session's run slot. A new prompt does not
    queue behind it for hours: the wait ends, the slot comes free."""
    sid = "sess-bgwait"

    class _Proc(_FakeProc):
        def terminate(self):
            super().terminate()
            self._returncode = -15
            state.release_run(sid)             # what the turn's finally does once the child is gone

    job, proc = runner.Job("bg-pre", 555, sid), _Proc()
    job.proc = proc
    runner._register(job)
    assert state.acquire_run(sid, 555)
    try:
        assert not runner.end_bg_wait(sid)     # a turn at work is not a wait
        assert not proc.terminated
        runner._handle_event(job, _bg_started())
        runner._handle_event(job, {"type": "result", "result": "waiting", "num_turns": 2})
        assert runner.end_bg_wait(sid)
        assert proc.terminated and not state.is_running(sid)
        assert job.events[-1]["state"] == "replaced"
    finally:
        state.release_run(sid)


def test_a_background_cards_stop_and_checkbox_answer_through_respond():
    """The card's Stop asks the CLI to end that one task (stop_task), and its
    checkbox is remembered on the task; both ride the respond route as
    `bg:<task id>`. A task that isn't running takes neither."""
    job = runner.Job("bg-act", 555)
    job.proc = _FakeProc()
    runner._handle_event(job, _bg_started())
    assert job.respond("bg:b1", answers=[{"header": "notify", "labels": ["on"]}])
    assert job.bg_tasks["b1"]["notify"] is True
    assert job.events[-1] == {**job.events[-1], "type": "background_set", "id": "b1", "notify": True}
    assert not job.proc.stdin.data              # a tick stops nothing
    assert job.respond("bg:b1", answers=[{"header": "notify", "labels": []}])
    assert job.bg_tasks["b1"]["notify"] is False
    assert job.respond("bg:b1", behavior="deny")
    sent = _last_sent(job)
    assert sent["type"] == "control_request"
    assert sent["request"] == {"subtype": "stop_task", "task_id": "b1"}
    assert not job.respond("bg:nope", behavior="deny")


def test_the_agent_sets_its_own_wait_never_past_the_cap(monkeypatch):
    job = runner.Job("bg-cap", 555)
    assert job.set_bg_cap(20 * 60) == 1200 and runner._bg_cap(job) == 1200
    assert job.events[-1]["type"] == "background_set" and job.events[-1]["cap"] == 1200
    assert job.set_bg_cap(9 * 3600) == int(runner.BG_WAIT_CAP)      # 2 hours at most
    assert job.set_bg_cap(1) == 60


def test_a_wait_that_runs_out_prompts_the_agent_only_when_its_card_says_so(monkeypatch):
    """At the cap the command is stopped. With the card's checkbox ticked the
    session is queued a turn saying so; without it nothing is sent."""
    from bridge import queue_manager
    monkeypatch.setattr(config, "RUN_TIMEOUT", 60)
    monkeypatch.setattr(runner, "BG_WAIT_CAP", 1.0)
    monkeypatch.setattr(runner, "INTERRUPT_KILL", 0.2)
    monkeypatch.setattr(runner, "_running_agents", lambda sid: 0)
    queued = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: queued.append((sid, kw)))
    for tick in (False, True):
        job, proc = runner.Job(f"wd-notify-{tick}", 555, "sess-bg-notify"), _FakeProc()
        job.session_id = "csid"
        job.proc = proc
        runner._handle_event(job, {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "toolu_bg", "name": "Bash",
             "input": {"command": "make deploy", "run_in_background": True}}]}})
        runner._handle_event(job, _bg_started())
        if tick:
            job.background("b1", notify=True)
        runner._handle_event(job, {"type": "result", "result": "waiting", "num_turns": 2})
        threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
        time.sleep(2.0)
        assert proc.terminated
        job.exited.set()                       # the turn's finally
        time.sleep(0.5)
        assert len(queued) == (1 if tick else 0)
    sid, kw = queued[0]
    assert sid == "sess-bg-notify" and "make deploy" in kw["prompt"] and "Build and test" in kw["prompt"]


def test_watchdog_does_not_count_sleep_as_silence(monkeypatch):
    """A closed lid sleeps the Mac: the wall clock jumps and nothing ran. All 20
    hung kills on the Mac 2026-10-13..20 were sleep, each auto-resume slept and
    was killed again. Silence counts awake time only; a real hang still dies."""
    monkeypatch.setattr(config, "RUN_TIMEOUT", 2)
    real, slept = time.time, {"s": 0.0}
    monkeypatch.setattr(time, "time", lambda: real() + slept["s"])
    job, proc = runner.Job("wd-sleep", 555), _FakeProc()
    threading.Thread(target=runner._watchdog, args=(job, proc), daemon=True).start()
    time.sleep(0.5)
    slept["s"] = 3600                          # an hour asleep: wall clock only
    time.sleep(1.2)
    assert not proc.killed and not job.timed_out
    time.sleep(1.8)                            # awake and silent past RUN_TIMEOUT
    assert proc.killed and job.timed_out


def test_a_replayed_notice_does_not_end_the_turn():
    """On --resume, claude -p first replays the notice of a background task the
    last process left behind: a no-op turn whose result ("", num_turns 0) lands
    before the prompt is read, then a fresh init and the real work (CLI 2.1.302).
    Read as the answer, the turn went DONE in 1 s and _watchdog's shell grace
    killed the child mid-thinking: 7 prompts lost 2026-10-16..20."""
    job = runner.Job("replay", 555)
    for d in ({"type": "system", "subtype": "init", "session_id": "c1"},
              {"type": "result", "subtype": "success", "result": "", "num_turns": 0,
               "session_id": "c1"},
              {"type": "system", "subtype": "init", "session_id": "c1"}):
        runner._handle_event(job, d)
    assert job.status == "running" and job.elapsed is None


def test_a_replayed_notice_leaves_stdin_open_for_the_real_turn(monkeypatch):
    """The no-op result is not the turn's end: our prompt runs after it, and its
    cards are answered over stdin (Job.respond). Closed there, the answer to a
    question the real turn raised went nowhere."""
    stream = [{"type": "system", "subtype": "init", "session_id": "c1"},
              {"type": "result", "subtype": "success", "result": "", "num_turns": 0},
              {"type": "system", "subtype": "init", "session_id": "c1"},
              {"type": "result", "subtype": "success", "result": "pineapple", "num_turns": 1}]
    open_for_real_turn = []

    class Child(_child(0)):
        def __init__(self, cmd, **kw):
            super().__init__(cmd, **kw)
            self.stdin = stdin = _FakeStdin()

            def out():
                for i, d in enumerate(stream):
                    if i == 2:
                        open_for_real_turn.append(not stdin.closed)
                    yield json.dumps(d) + "\n"
            self.stdout = out()

    sid, job = _dying_turn(monkeypatch, "p-replayed-notice", 0)
    monkeypatch.setattr(runner.subprocess, "Popen", Child)
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    assert open_for_real_turn == [True]
    assert (job.status, job.result, job.proc.stdin.closed) == ("done", "pineapple", True)


def _scripted(monkeypatch, project, script):
    """A started turn whose claude child plays script(job, stdin), a generator of
    stream events that can read what the bridge wrote, then exits. Returns the
    job and whether stdin was closed when the script ran out: the CLI exits on
    EOF, and not before."""
    exited = []

    class Child(_child(0)):
        def __init__(self, cmd, **kw):
            super().__init__(cmd, **kw)
            self.stdin = _FakeStdin()

            def out():
                for d in script(job, self.stdin):
                    yield json.dumps(d) + "\n"
                exited.append(self.stdin.closed)
            self.stdout = out()

    sid, job = _dying_turn(monkeypatch, project, 0)
    monkeypatch.setattr(runner.subprocess, "Popen", Child)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)   # a card's ping is a real sendMessage
    runner._run_streaming(job, "p", [], config.BASE_PATH)
    return job, exited


_ASK = {"questions": [{"question": "Which color?", "header": "Color", "multiSelect": False,
                       "options": [{"label": "Red"}, {"label": "Blue"}]}]}
_INIT = {"type": "system", "subtype": "init", "session_id": "c1"}
_BG = {"type": "system", "subtype": "background_tasks_changed",
       "tasks": [{"task_id": "b1", "task_type": "local_bash", "description": "sleep 6"}]}
_BG_DONE = [{"type": "system", "subtype": "task_notification", "task_id": "b1", "status": "completed"},
            {"type": "system", "subtype": "background_tasks_changed", "tasks": []}]


def _state(s):
    return {"type": "system", "subtype": "session_state_changed", "state": s}


def _said(text):
    return {"type": "assistant", "message": {"content": [{"type": "text", "text": text}], "usage": {}}}


def _result(text):
    return {"type": "result", "subtype": "success", "result": text, "num_turns": 2}


def _woken_ask(before):
    """The CLI plays `before`, then the woken model asks the color question."""
    def script(job, stdin):
        yield from before
        yield {"type": "assistant", "message": {"usage": {}, "content": [
            {"type": "tool_use", "id": "t1", "name": "AskUserQuestion", "input": _ASK}]}}
        yield _state("requires_action")
        if stdin.closed:   # the CLI's own answer when it has no stdin to ask over
            answer = "Tool permission request failed: AbortError: Stream closed"
        else:
            yield {"type": "control_request", "request_id": "q1", "request": {
                "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": _ASK}}
            job.respond("q1", answers=[{"header": "Color", "labels": ["Blue"]}])
            answer = json.loads(stdin.data[-1])["response"]["response"]["message"]
        yield from (_state("running"), _said(answer), _result(answer), _state("idle"))
    return script


@pytest.mark.parametrize("project, before", [
    # claude 2.1.319's order (haiku, 2026-11-06): the task still runs at the result...
    ("p-bg-running-at-result",
     [_state("running"), _INIT, _BG, _said("WAITING"), _result("WAITING"), _state("idle"),
      *_BG_DONE, _state("running"), _INIT]),
    # ...or it ends while the reply is being written, and the wake follows the
    # result with no idle in between.
    ("p-bg-done-mid-reply",
     [_state("running"), _INIT, _BG, *_BG_DONE, _said("one, two"), _result("one, two"), _INIT]),
])
def test_a_background_task_wake_can_still_ask(monkeypatch, project, before):
    """A turn that ends with a background task out (a survey agent, a
    run_in_background command) gets its result, and the CLI wakes the model in
    the same process when the task reports. Closed at that first result, stdin
    left the woken turn nothing to ask over: its AskUserQuestion failed at once
    with "Tool permission request failed: AbortError: Stream closed", no card
    opened, and the questions came back as prose (2026-11-06)."""
    job, exited = _scripted(monkeypatch, project, _woken_ask(before))
    assert job.result == 'The user answered. For "Color": Blue'
    assert exited == [True]          # and the turn's real end still lets the CLI go


def test_a_cli_without_state_events_exits_on_its_result(monkeypatch):
    """No session_state_changed (an older CLI): its result is the only end there
    is, and stdin closes on it as it always did."""
    job, exited = _scripted(monkeypatch, "p-no-state",
                            lambda job, stdin: iter([_INIT, _said("hi"), _result("hi")]))
    assert (job.result, exited) == ("hi", [True])


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"FAIL {fn.__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


def test_boot_phase_names_the_wait_and_clears_on_the_first_token():
    """The gap between spawn and first token used to be an empty stream, which
    reads as a hang. It's a live status, not an event: it must reach the poll,
    and it must vanish the moment the child speaks — without being journaled."""
    saved = dict(runner._jobs)
    runner._jobs.clear()
    try:
        job = runner.Job("j-boot", 555, "sess-boot")
        runner._register(job)

        assert runner.boot_phase("sess-boot") is None      # nothing to say yet
        job.boot = "starting Claude"
        assert runner.boot_phase("sess-boot") == "starting Claude"
        assert job.snapshot(0)["boot"] == "starting Claude"

        # The first streamed event means it's up — status clears, and nothing
        # about the wait is left in the transcript.
        runner._handle_event(job, {"type": "assistant",
                                   "message": {"content": [], "usage": {}}})
        assert job.boot is None
        assert runner.boot_phase("sess-boot") is None
        assert not [e for e in job.events if "starting Claude" in str(e)]

        # A finished turn is never "loading", even if it died before speaking.
        job.boot = "starting Claude"
        job.status = "done"
        assert runner.boot_phase("sess-boot") is None
    finally:
        runner._jobs.clear()
        runner._jobs.update(saved)
