"""bridge/codex_app.py against tests/fake_codex_app_server.py: the handshake, the model
catalogue, threads (new, resumed, unarchived, lost), the event mapping, cards and their
decisions, steer, Stop, usage and limits, the login, and what goes on the command line."""
import json
import os
import sys
import threading
import time

from bridge import askcmd, codex_app, codex_hooks, providers

FAKE = os.path.join(os.path.dirname(__file__), "fake_codex_app_server.py")


class FakeJob:
    def __init__(self):
        self.events, self.pending, self.texts, self.todos = [], [], [], []
        self.ctx_tokens = self.cost = self.result = self.error_msg = self.elapsed = self.tokens = None
        self.status, self.boot, self.model = "running", "starting", None
        self.started = self.last_at = time.time()
        self.interrupted = self.timed_out = False
        self.agent_session_id = self.conn = self.turn = self._interrupt_timer = None
        self.needs_login = False
        self.awaited = []
    def add(self, ev): self.events.append(ev); self.last_at = time.time()
    def add_pending(self, e): self.pending.append(e)
    def talking(self): self.boot = None
    def awaiting(self, kind): self.awaited.append(kind)
    def types(self): return [e["type"] for e in self.events]


def _run(tmp_path, script, *, sid=None, opts=None, job=None, background=False, env_extra=None, **extra):
    log = tmp_path / "log.jsonl"
    env = {**os.environ, "FAKE_CODEX": json.dumps(script), "FAKE_CODEX_LOG": str(log), **(env_extra or {})}
    job = job or FakeJob()
    kw = dict(argv=[sys.executable, FAKE], env=env, cwd=str(tmp_path), label="Codex",
              login_hint="run codex login", text="hello", agent_session_id=sid,
              opts=opts or {}, on_session=lambda s: job.__dict__.setdefault("saved", s), **extra)
    if background:
        t = threading.Thread(target=codex_app.run_turn, args=(job,), kwargs=kw, daemon=True)
        t.start()
        return job, log, t
    codex_app.run_turn(job, **kw)
    return job, log


def _sent(log):
    return [json.loads(line) for line in open(log)] if os.path.exists(log) else []


def _by(log, method):
    return [m for m in _sent(log) if m.get("method") == method]


def _answers(log):
    p = str(log) + ".answers"
    return [json.loads(line) for line in open(p)] if os.path.exists(p) else []


def _wait(cond, t=5):
    end = time.time() + t
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_a_turn_maps_text_thinking_tools_plans_and_usage(tmp_path):
    """Notes between tools and the closing message are all plain `text` rows, and
    the result carries the last one: every surface draws them as it draws Claude's
    (interim notes inline, the last as the Answer card). No provider-only kind."""
    job, log = _run(tmp_path, {"turn": [
        {"reason": "hmm"}, {"delta": "Hel"}, {"delta": "lo."},
        {"cmd": "ls -la", "out": "a\nb"}, {"file": "a.py"}, {"mcp": "chat_plan"},
        {"plan": [{"step": "Do it", "status": "inProgress"}]},
        {"usage": 5000}, {"other_thread": 1}, {"delta": "Done"}]})
    assert job.status == "done" and job.agent_session_id == job.saved == "thr-new"
    assert job.types() == ["thinking", "text", "tool", "tool_done", "tool", "tool_done", "tool", "tool_done",
                           "text", "result"]
    assert set(job.events[1]) == {"type", "text"}         # the same shape runner writes for Claude
    bash, edit, mcp = job.events[2], job.events[4], job.events[6]
    assert (bash["name"], bash["detail"], job.events[3]["output"]) == ("Bash", "ls -la", "a\nb")
    assert edit["name"] == "Edit" and "+b" in job.events[5]["patch"]
    assert mcp["name"] == "mcp__mystical__chat_plan" and job.events[7]["stat"] == "2 lines"
    assert job.texts == ["Hello.", "Done"] and job.result == "Done"     # another thread's words aren't this turn's
    assert job.events[-1]["result"] == "Done" and not job.events[-1]["is_error"]
    assert job.todos == [{"content": "Do it", "status": "in_progress", "activeForm": "Do it"}]
    assert job.ctx_tokens == 5010 and job.ctx_window == 400000
    init = _sent(log)[0]
    assert init["method"] == "initialize" and "experimentalApi" not in json.dumps(init)
    assert _by(log, "initialized")


def test_a_turn_records_its_token_spend_for_the_answer_footer(tmp_path):
    """job.tokens in runner's four counters: this turn's share of the thread's total
    (total less what came before it), cached input split out of OpenAI's inputTokens,
    and an update repeated with the same total counts once."""
    before = {"inputTokens": 9000, "cachedInputTokens": 8000, "outputTokens": 500}
    r1 = {"inputTokens": 1000, "cachedInputTokens": 600, "outputTokens": 40}
    r2 = {"inputTokens": 1200, "cachedInputTokens": 900, "outputTokens": 60}
    t1 = {k: before[k] + r1[k] for k in before}
    t2 = {k: t1[k] + r2[k] for k in t1}
    job, _ = _run(tmp_path, {"turn": [
        {"usage": 0, "total": t1, "last": r1}, {"delta": "Hi"},
        {"usage": 0, "total": t2, "last": r2}, {"usage": 0, "total": t2, "last": r2}]})
    assert job.tokens == {"in": 400 + 300, "out": 100, "cache_w": 0, "cache_r": 1500}
    assert job.ctx_tokens == 1260


def test_thread_and_turn_carry_the_mode_model_effort_mcp_instructions_roots_and_images(tmp_path):
    relay = {"name": "mystical", "command": "py", "args": ["-I", "relay.py"],
             "env": [{"name": "MYSTICAL_GATEWAY_TOKEN", "value": "tok"}]}
    png = tmp_path / "shot.png"
    png.write_bytes(b"\x89PNG")
    (tmp_path / "notes.csv").write_text("a,b")
    job, log = _run(tmp_path, {}, opts={"model": "gpt-6.3-astra", "effort": "ultra", "permission_mode": "ask"},
                    mcp_servers=[relay], instructions="Be Mystical.", writable=["/r/.git"],
                    images=[str(png), str(tmp_path / "notes.csv")])
    start = _by(log, "thread/start")[0]["params"]
    assert (start["model"], start["approvalPolicy"], start["sandbox"]) == ("gpt-6.3-astra", "untrusted", "workspace-write")
    assert start["developerInstructions"] == "Be Mystical."
    cfg = start["config"]
    assert cfg["mcp_servers"]["mystical"] == {"command": "py", "args": ["-I", "relay.py"],
                                              "env": {"MYSTICAL_GATEWAY_TOKEN": "tok"},
                                              "tool_timeout_sec": codex_app.MCP_TOOL_TIMEOUT, "startup_timeout_sec": 30}
    assert cfg["model_reasoning_effort"] == "ultra"
    assert cfg["sandbox_workspace_write"] == {"network_access": True, "writable_roots": ["/r/.git"]}
    turn = _by(log, "turn/start")[0]["params"]
    assert (turn["model"], turn["effort"], turn["approvalPolicy"]) == ("gpt-6.3-astra", "ultra", "untrusted")
    assert turn["sandboxPolicy"] == {"type": "workspaceWrite", "networkAccess": True, "writableRoots": ["/r/.git"]}
    assert turn["input"][0]["text"] == "hello"
    assert turn["input"][1:] == [{"type": "localImage", "path": str(png)}]     # images go as images, only images
    assert not _by(log, "model/list")         # a picked model skips the catalogue when nothing caches it


def test_no_model_picked_runs_model_lists_default_not_config_tomls(tmp_path):
    """A chat switched to Codex with no model set: config.toml's model can be one the
    catalogue dropped (gpt-5.5, live 2026-12-15), so the turn names model/list's default."""
    job, log = _run(tmp_path, {"models": [
        {"id": "a", "model": "gpt-a", "displayName": "A", "hidden": False, "isDefault": False,
         "supportedReasoningEfforts": [], "defaultReasoningEffort": "medium"},
        {"id": "b", "model": "gpt-b", "displayName": "B", "hidden": False, "isDefault": True,
         "supportedReasoningEfforts": [], "defaultReasoningEffort": "medium"}]})
    assert job.status == "done"
    assert _by(log, "thread/start")[0]["params"]["model"] == "gpt-b"
    assert _by(log, "turn/start")[0]["params"]["model"] == "gpt-b"


def test_a_mode_it_lacks_fails_a_must_and_falls_back_otherwise(tmp_path):
    job, log = _run(tmp_path, {}, opts={"permission_mode": "yolo", "must": ("permission_mode",)})
    assert job.status == "error" and "no mode 'yolo'" in job.error_msg and not _sent(log)
    seen = []
    job, log = _run(tmp_path, {}, opts={"permission_mode": "yolo"}, cache=lambda o, m, mm, extra=None: seen.append((o, extra)))
    assert job.status == "done" and _by(log, "thread/start")[0]["params"]["approvalPolicy"] == "on-request"
    # The catalogue becomes picker options.
    opts, extra = seen[0]
    by = {o["category"]: o for o in opts}
    assert [x["value"] for x in by["model"]["options"]] == ["gpt-6.3-astra", "gpt-6.2-sol"]   # hidden ones left out
    assert by["model"]["currentValue"] == "gpt-6.2-sol"
    assert [x["value"] for x in by["mode"]["options"]] == ["read-only", "ask", "auto", "full-access"]
    assert [x["value"] for x in by["thought_level"]["options"]] == ["low", "medium", "high", "xhigh", "max", "ultra"]
    assert extra["efforts"]["gpt-6.2-sol"] == ["low", "medium", "high"]
    assert extra["effort_default"]["gpt-6.3-astra"] == "low"


def test_a_resumed_thread_keeps_its_instructions_and_an_archived_one_is_unarchived(tmp_path):
    job, log = _run(tmp_path, {}, sid="thr-old", instructions="pack")
    assert job.agent_session_id == "thr-old" and not hasattr(job, "saved")
    resume = _by(log, "thread/resume")[0]["params"]
    assert resume["threadId"] == "thr-old" and resume["excludeTurns"] is True
    assert "developerInstructions" not in resume and not _by(log, "thread/start")
    job, log = _run(tmp_path, {"resume_error": "thread thr-old is archived", "unarchive_ok": True}, sid="thr-old")
    assert job.status == "done" and job.agent_session_id == "thr-old" and _by(log, "thread/unarchive")


def test_a_thread_that_wont_resume_starts_fresh_and_says_so(tmp_path):
    seen = []
    job, log = _run(tmp_path, {"resume_error": "no rollout found"}, sid="thr-gone",
                    instructions="pack", on_fresh=lambda t: seen.append(t) or "RECAP " + t)
    assert job.status == "done" and job.agent_session_id == job.saved == "thr-new"
    assert any("couldn't reopen" in e.get("text", "") for e in job.events if e["type"] == "log")
    assert _by(log, "thread/start")[0]["params"]["developerInstructions"] == "pack"
    assert _by(log, "turn/start")[0]["params"]["input"][0]["text"] == "RECAP hello" and seen == ["hello"]


def test_card_round_trips_and_decisions_by_kind(tmp_path):
    job, log, t = _run(tmp_path, {"turn": [{"approve": "command"}, {"delta": "ok"}]}, background=True)
    assert _wait(lambda: job.pending)
    card = job.pending[0]
    assert card["tool_name"] == "Bash" and card["summary"] == "git push" and job.awaited == ["permission"]
    ev = next(e for e in job.events if e["type"] == "permission")
    assert ev["scopes"] == ["turn"]
    assert codex_app.answer(job, card["request_id"], True)
    t.join(10)
    assert _answers(log) == [{"decision": "accept"}] and job.status == "done"
    assert next(e for e in job.events if e["type"] == "permission_resolved")["behavior"] == "allow"
    for kind, allow, scope, want in (
            ("command", True, "turn", {"decision": "acceptForSession"}),
            ("file", False, "", {"decision": "decline"}),
            ("permissions", True, "", {"permissions": {"network": {"enabled": True}}, "scope": "turn"}),
            ("permissions", False, "", {"permissions": {}, "scope": "turn"})):
        d = tmp_path / kind / str(allow)
        d.mkdir(parents=True)
        job, log, t = _run(d, {"turn": [{"approve": kind}]}, background=True)
        assert _wait(lambda: job.pending)
        codex_app.answer(job, job.pending[0]["request_id"], allow, scope=scope)
        t.join(10)
        assert _answers(log) == [want], kind


def test_a_command_card_carries_codexs_whole_command_and_never_its_raw_params(tmp_path, monkeypatch):
    key = "sk-test-0123456789abcdef"
    monkeypatch.setenv("OPENAI_API_KEY", key)
    cmd = "cat <<'EOF' > notes.txt\n" + "  it's \"quoted\"\n" * 400 + "EOF\n&& git push origin HEAD\n"
    cases = ({"command": cmd}, {"command": f"curl -H 'k: {key}' x.test"},
             {"command": None, "reason": "wants api.test", "networkApprovalContext": {"host": "api.test", "protocol": "https"}})
    got = []
    for i, params in enumerate(cases):
        d = tmp_path / str(i)
        d.mkdir()
        job, log, t = _run(d, {"turn": [{"approve": "command", "params": params}]}, background=True)
        assert _wait(lambda: job.pending)
        ev = next(e for e in job.events if e["type"] == "permission")
        rec = askcmd.record(job.pending[0])
        assert rec == askcmd.record({**ev, "kind": "permission"}), "the event and the waiting card agree"
        assert key not in json.dumps([ev, askcmd.public(job.pending[0])])
        assert job.pending[0]["codex_params"]["itemId"] and "codex_params" not in askcmd.public(job.pending[0])
        got.append(rec)
        codex_app.answer(job, job.pending[0]["request_id"], False)
        t.join(10)
    whole, masked, bare = got
    assert whole["text"] == cmd and whole["complete"] and (whole["cwd"], whole["reason"]) == ("/w", "needs ok")
    assert masked["masked"] and masked["text"] == "curl -H 'k: ***' x.test"
    assert not bare["complete"] and bare["text"] == "wants api.test" and bare["ask"] == "Let this command reach api.test?"


def test_a_click_reaches_codex_once_over_http_and_leaves_the_other_cards(tmp_path, monkeypatch):
    """The dashboard's own route, on the job a Codex turn really has: an AcpJob, whose
    runtime is what picks this driver (without one it falls to OpenCode's)."""
    import http.client
    from http.server import ThreadingHTTPServer
    from bridge import config, runner, state
    from bridge.dashboard import server as dash
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    monkeypatch.setattr(state, "shutting_down", False)
    job = runner.AcpJob("cx-http", config.DASH_CHAT_ID)
    job.runtime, job.store_session_id = "acp:codex", "s-cx-http"
    assert job.driver is codex_app
    srv = ThreadingHTTPServer(("127.0.0.1", 0), dash.Handler)
    host = f"127.0.0.1:{srv.server_address[1]}"
    monkeypatch.setattr(config, "DASH_PORT", srv.server_address[1])
    monkeypatch.setattr(dash, "_HOSTS", {host})
    monkeypatch.setattr(dash, "_ORIGINS", {f"http://{host}"})
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def http_(method, path, body=None):
        c = http.client.HTTPConnection(host, timeout=10)
        c.request(method, path, json.dumps(body) if body else None,
                  {"Origin": f"http://{host}", "X-Dash-Token": config.DASH_TOKEN, "Content-Type": "application/json"})
        r = c.getresponse()
        return r.status, r.read().decode()

    runner._register(job)
    try:
        _, log, t = _run(tmp_path, {"turn": [{"approve": "command", "params": {"command": "echo one", "marker": "RAW-PARAM"}},
                                             {"approve": "command", "params": {"command": "echo two"}}]},
                         job=job, background=True)
        assert _wait(lambda: job.pending)
        first = job.pending[0]["request_id"]
        job.turn.on_request(900, "item/commandExecution/requestApproval", {"itemId": "z", "command": "echo other"})
        status, seen = http_("GET", "/local/run/cx-http?cursor=0")
        assert status == 200 and "echo one" in seen and "echo other" in seen
        status, said = http_("POST", "/local/run/cx-http/respond", {"request_id": first, "behavior": "deny"})
        assert status == 200, said
        assert not any(k in seen + said for k in ("RAW-PARAM", "codex_params", "codex_rpc_id"))
        assert _wait(lambda: len(job.pending) == 2), "Codex went on to its next ask"
        assert _answers(log) == [{"decision": "decline"}]
        assert http_("POST", "/local/run/cx-http/respond", {"request_id": first, "behavior": "allow"})[0] == 409
        assert _answers(log) == [{"decision": "decline"}], "a second click says nothing"
        assert "cx-900" in [p["request_id"] for p in job.pending]
        codex_app.cancel(job, 5)
        t.join(10)
    finally:
        srv.shutdown()
        srv.server_close()
        runner._jobs.pop("cx-http", None)


def test_mcp_tool_approval_own_server_runs_another_asks(tmp_path):
    # Codex asks before an MCP tool call (an elicitation tagged mcp_tool_call). Found
    # on a live turn: declined as a form, chat_plan never ran in auto mode.
    (tmp_path / "own").mkdir()
    job, log = _run(tmp_path / "own", {"turn": [{"mcp_approve": "mystical"}, {"delta": "ok"}]})
    assert _answers(log) == [{"action": "accept", "content": {}, "_meta": None}]
    assert not [e for e in job.events if e["type"] == "permission"]
    # In Ask first even our own tools card, as Claude's default mode does.
    (tmp_path / "own-ask").mkdir()
    job, log, t = _run(tmp_path / "own-ask", {"turn": [{"mcp_approve": "mystical"}]}, background=True,
                       opts={"permission_mode": "ask"})
    assert _wait(lambda: job.pending)
    codex_app.answer(job, job.pending[0]["request_id"], True)
    t.join(10)
    assert _answers(log) == [{"action": "accept", "content": {}, "_meta": None}]
    assert [codex_app.own_mcp_ok(codex_app.policy(m)) for m in ("read-only", "ask", "auto", "full-access")] == \
        [False, False, True, True]
    for allow, scope, want in ((True, "turn", {"action": "accept", "content": {}, "_meta": {"persist": "session"}}),
                               (False, "", {"action": "decline", "content": None, "_meta": None})):
        d = tmp_path / f"other-{allow}"
        d.mkdir()
        job, log, t = _run(d, {"turn": [{"mcp_approve": "github"}]}, background=True)
        assert _wait(lambda: job.pending)
        card = job.pending[0]
        assert card["tool_name"] == "mcp__github__chat_plan" and card["input"]["server"] == "github"
        codex_app.answer(job, card["request_id"], allow, scope=scope)
        t.join(10)
        assert _answers(log) == [want]


def test_stop_interrupts_and_cancels_cards(tmp_path):
    job, log, t = _run(tmp_path, {"turn": [{"approve": "command"}, {"wait_interrupt": 5}]}, background=True)
    assert _wait(lambda: job.pending)
    assert codex_app.cancel(job, 5)
    t.join(10)
    assert job.status == "done" and "stopped" in job.types() and not job.pending
    assert _answers(log) == [{"decision": "cancel"}]
    assert _by(log, "turn/interrupt")[0]["params"] == {"threadId": "thr-new", "turnId": "turn-1"}


def test_a_mid_turn_switch_waits_and_steer_joins_the_running_turn(tmp_path):
    job, log, t = _run(tmp_path, {"turn": [{"wait_steer": 5}]}, background=True)
    assert _wait(lambda: job.turn and job.turn.turn_id)
    assert codex_app.set_options(job, model="gpt-6-luna", mode="read-only") is False
    assert job.turn.next == {"model": "gpt-6-luna", "mode": "read-only"}
    assert any("next turn" in e.get("text", "") for e in job.events if e["type"] == "log")
    assert codex_app.steer(job, "look here", [])
    t.join(10)
    steer = _by(log, "turn/steer")[0]["params"]
    assert steer == {"threadId": "thr-new", "expectedTurnId": "turn-1",
                     "input": [{"type": "text", "text": "look here", "text_elements": []}]}
    assert "steered:look here" in job.result
    assert not codex_app.steer(job, "too late")


def test_a_failed_turn_and_a_crash_say_why(tmp_path):
    job, _ = _run(tmp_path, {"turn": [{"fail": "rate limited"}]})
    assert job.status == "error" and "rate limited" in job.error_msg
    job, _ = _run(tmp_path, {"turn": [{"exit": 3}]})
    assert job.status == "error"


def test_no_login_parks_for_a_sign_in_and_a_key_signs_in(tmp_path):
    job, log = _run(tmp_path, {"signed_out": True})
    assert job.status == "error" and job.needs_login and "run codex login" in job.error_msg
    assert not _by(log, "thread/start")
    job, log = _run(tmp_path, {"signed_out": True}, env_extra={"OPENAI_API_KEY": "sk-test-key-123456"})
    assert job.status == "done" and _by(log, "account/login/start")[0]["params"]["type"] == "apiKey"
    assert "sk-test-key-123456" not in json.dumps(job.events)


def test_questions_never_hang_and_limits_and_compaction_reach_their_callbacks(tmp_path):
    limits, compacted = [], []
    snap = {"primary": {"usedPercent": 42, "windowDurationMins": 300, "resetsAt": 1797350000}}
    job, log = _run(tmp_path, {"turn": [{"ask_input": 1}, {"limits": snap}, {"compacted": 1}, {"delta": "fine"}]},
                    on_limits=limits.append, on_compacted=lambda: compacted.append(1))
    assert job.status == "done" and _answers(log) == [{"answers": {}}]
    assert limits == [snap] and compacted == [1]


def test_probe_lists_models_and_starts_no_thread(tmp_path):
    log = tmp_path / "probe.jsonl"
    env = {**os.environ, "FAKE_CODEX": "{}", "FAKE_CODEX_LOG": str(log)}
    res = codex_app.probe(argv=[sys.executable, FAKE], env=env, label="Codex", login_hint="x")
    assert res["ok"] and res["extra"]["efforts"]
    assert not _by(log, "thread/start")
    env["FAKE_CODEX"] = json.dumps({"signed_out": True})
    res = codex_app.probe(argv=[sys.executable, FAKE], env=env, label="Codex", login_hint="x")
    assert not res["ok"] and res["needs_login"]


def test_policies_the_driver_api_and_the_version_floor(monkeypatch):
    want = {"read-only": ("on-request", "read-only"), "ask": ("untrusted", "workspace-write"),
            "auto": ("on-request", "workspace-write"), "full-access": ("never", "danger-full-access"),
            None: ("on-request", "workspace-write")}
    for mode, (approval, sandbox) in want.items():
        assert codex_app.policy(mode) == {"approvalPolicy": approval, "sandbox": sandbox}
    assert codex_app.policy("bypassPermissions") is None
    assert codex_app.pause_for_card(None) is False and codex_app.card_answered(None, "x") is None
    for fn in providers.DRIVER_API:
        assert callable(getattr(codex_app, fn))
    monkeypatch.setattr(codex_app, "version_of", lambda exe: (0, 159, 1))
    assert "older than" in codex_app.version_problem("/x")
    monkeypatch.setattr(codex_app, "version_of", lambda exe: (0, 177, 4))
    assert codex_app.version_problem("/x") is None
    monkeypatch.setattr(codex_app, "version_of", lambda exe: None)
    assert codex_app.version_problem("/x") is None       # can't tell: let the turn say


# ------- hooks on the command line ---------------------------------------------------

def test_hooks_have_fixed_commands_and_places_and_go_as_toml(monkeypatch):
    every = codex_hooks.every_hook()
    assert every["PreToolUse"][0]["matcher"] == "Bash"
    assert every["PreToolUse"][0]["hooks"][0]["command"].endswith("gitlevel.py --hook-env")
    # The chat rides in the env, never the command: one command, one trust entry.
    assert "chat" not in json.dumps(every) and "session" not in every["PreToolUse"][0]["hooks"][0]["command"]
    from bridge import rules
    monkeypatch.setattr(rules, "events_on", lambda agent, project, s: ["Stop"])
    got = codex_hooks.hooks_for({"id": "s1", "project": "/p"})
    assert list(got) == ["PreToolUse", "Stop"] and len(got["PreToolUse"]) == 1
    monkeypatch.setattr(rules, "events_on", lambda agent, project, s: ["PreToolUse"])
    got = codex_hooks.hooks_for({"id": "s1", "project": "/p"})
    assert got["PreToolUse"] == every["PreToolUse"]       # same places as the trusted set
    assert codex_hooks.hooks_for(None) == {}
    import tomllib
    args = codex_hooks.cli_args({"PreToolUse": [{"matcher": "Bash", "hooks": [
        {"type": "command", "command": 'py -I "x y".py', "timeout": 30}]}]})
    assert args[0] == "-c"
    key, value = args[1].split("=", 1)
    assert key == "hooks.PreToolUse"
    assert tomllib.loads("v = " + value)["v"][0]["hooks"][0]["command"] == 'py -I "x y".py'




def test_slash_compact_is_codexs_own_compaction(tmp_path):
    compacted = []
    log = tmp_path / "log.jsonl"
    env = {**os.environ, "FAKE_CODEX": "{}", "FAKE_CODEX_LOG": str(log)}
    job = FakeJob()
    codex_app.run_turn(job, argv=[sys.executable, FAKE], env=env, cwd=str(tmp_path), label="Codex", login_hint="x",
                       text="/compact", agent_session_id="thr-old", opts={}, on_compacted=lambda: compacted.append(1))
    assert job.status == "done" and job.result == "Compacted." and compacted == [1]
    assert _by(log, "thread/compact/start")[0]["params"] == {"threadId": "thr-old"} and not _by(log, "turn/start")
