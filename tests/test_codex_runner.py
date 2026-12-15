"""A Codex profile's turn through the runner (runner.AcpJob, driver bridge/codex_app.py),
against tests/fake_codex_app_server.py: it ends done and journaled, resumes its thread,
and carries what makes Codex first-class: Mystical's instructions apart from the prompt,
the gateway as an MCP server, the git level's hook (trusted once) and its env, steer."""
import json
import os
import sys
import threading
import time

import pytest

from bridge import (acp_agents, codex_hooks, config, experimental, learn, profiles, project_config, pushgate,
                    runner, store, titler)

store.init()
CHAT = config.DASH_CHAT_ID
FAKE = os.path.join(os.path.dirname(__file__), "fake_codex_app_server.py")


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    monkeypatch.setattr(project_config, "_PATH", str(tmp_path / "project_config.json"))
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    monkeypatch.setattr(pushgate, "_DIR", str(tmp_path / "githooks"))
    monkeypatch.setattr(acp_agents, "PRESETS", (
        {"id": "codex", "label": "Codex", "cmd": [sys.executable, FAKE], "key_env": "OPENAI_API_KEY",
         "home_env": "CODEX_HOME", "key_required": False, "login": "codex login", "install": "n/a",
         "auth_method": None, "env": {"FAKE_CODEX_LOG": str(tmp_path / "log.jsonl")}},))
    monkeypatch.setattr(acp_agents, "_resolve", lambda name: name)
    monkeypatch.setattr(acp_agents, "ACCOUNTS_FILE", str(tmp_path / "agent-accounts.json"))
    monkeypatch.setattr(acp_agents, "OPTIONS_FILE", str(tmp_path / "acp-options.json"))
    monkeypatch.setattr(acp_agents, "HOMES", str(tmp_path / "agent-homes"))
    monkeypatch.setattr(acp_agents, "_options", {})
    monkeypatch.setattr(codex_hooks, "_trusted", set())
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(store, "default_disabled_tools", lambda: [])
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    for mod in (titler, learn):
        monkeypatch.setattr(mod, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    monkeypatch.setattr(runner, "_base_cmd", _no_claude)
    yield
    end = time.time() + 10
    while time.time() < end and any("_run_streaming" in t.name for t in threading.enumerate()):
        time.sleep(0.02)
    runner._drain_journal()


def _no_claude(*a, **k):
    raise AssertionError("built a claude argv in a Codex test")


def _session(**fields):
    p = profiles.create({"name": "C", "agent": "codex", **fields})
    return store.create_session(CHAT, "/codex-run", cwd=config.BASE_PATH, profile_id=p["id"])["id"]


def _start(monkeypatch, sid, script, prompt="hi"):
    monkeypatch.setitem(acp_agents.PRESETS[0]["env"], "FAKE_CODEX", json.dumps(script))
    return runner.start_streaming_job(CHAT, prompt, [], project=config.BASE_PATH, session_id=sid)


def _sent(tmp_path):
    p = tmp_path / "log.jsonl"
    return [json.loads(line) for line in p.read_text().splitlines()] if p.exists() else []


def _by(tmp_path, method):
    return [m["params"] for m in _sent(tmp_path) if m.get("method") == method]


def _wait(cond, t=10):
    end = time.time() + t
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_a_codex_turn_runs_end_to_end_on_app_server(monkeypatch, tmp_path):
    sid = _session(model="gpt-6.3-astra", mode="full-access", effort="ultra")
    job = _start(monkeypatch, sid, {"turn": [{"delta": "hello"}]})
    assert job.exited.wait(15)
    assert isinstance(job, runner.AcpJob) and job.runtime == "acp:codex" and job.status == "done"
    start = _by(tmp_path, "thread/start")[0]
    assert (start["model"], start["approvalPolicy"], start["sandbox"]) == ("gpt-6.3-astra", "never", "danger-full-access")
    assert "Mystical sets a git level" in start["developerInstructions"]        # outside the chat
    turn = _by(tmp_path, "turn/start")[0]
    assert turn["effort"] == "ultra" and turn["input"][0]["text"].endswith("hi")
    assert "git level" not in turn["input"][0]["text"]
    row = store.get_session(sid)
    assert row["agent_session_id"] == "thr-new" and row["claude_session_id"] is None
    # The git level holds without EXPERIMENTAL too: its env reached the process.
    env = json.loads((tmp_path / "log.jsonl.env").read_text())
    assert env["MYSTICAL_GIT_SESSION"] == sid and "TELEGRAM_BOT_TOKEN" not in env
    assert env["MYSTICAL_GIT_ASK"] == "card"          # its hooks cannot ask: ASK is a card
    # The catalogue reached the pickers' cache.
    opts = acp_agents.options_for("codex", "")
    assert [m["value"] for m in opts["model"]] == ["gpt-6.3-astra", "gpt-6.2-sol"] and opts["efforts"]


def test_a_second_turn_resumes_the_thread(monkeypatch, tmp_path):
    sid = _session()
    assert _start(monkeypatch, sid, {}).exited.wait(15)
    assert _start(monkeypatch, sid, {}).exited.wait(15)
    assert _by(tmp_path, "thread/resume")[0]["threadId"] == "thr-new"
    assert len(_by(tmp_path, "thread/start")) == 1


def test_with_experimental_on_it_gets_the_gateway_hooks_and_trust(monkeypatch, tmp_path):
    experimental.set_enabled(True)
    sid = _session()
    job = _start(monkeypatch, sid, {"turn": [{"delta": "ok"}]})
    assert job.exited.wait(15) and job.status == "done", job.error_msg
    start = _by(tmp_path, "thread/start")[0]
    relay = start["config"]["mcp_servers"]["mystical"]
    assert relay["args"][-1].endswith("gateway_relay.py") and relay["tool_timeout_sec"] == 3600
    assert "MYSTICAL_GATEWAY_TOKEN" in relay["env"]
    argv = json.loads((tmp_path / "log.jsonl.argv").read_text())
    assert any(a.startswith("hooks.PreToolUse=") and "--hook-env" in a for a in argv)
    # Trusted once, through Codex's own writer, only for our hooks.
    writes = _by(tmp_path, "config/value/write")
    assert writes and all(w["keyPath"].startswith('hooks.state."/<session-flags>/') for w in writes)
    assert job.gateway_token is not None


def test_steer_reaches_a_running_codex_turn_without_experimental(monkeypatch, tmp_path):
    sid = _session()
    job = _start(monkeypatch, sid, {"turn": [{"wait_steer": 8}]})
    assert _wait(lambda: job.turn is not None and job.turn.turn_id)
    assert runner.steer(sid, "also this")
    assert job.exited.wait(15)
    assert _by(tmp_path, "turn/steer")[0]["input"][0]["text"].endswith("also this")
    assert "steered:" in job.result


def test_stop_interrupts_a_codex_turn(monkeypatch, tmp_path):
    sid = _session()
    job = _start(monkeypatch, sid, {"turn": [{"wait_interrupt": 8}]})
    assert _wait(lambda: job.turn is not None and job.turn.turn_id)
    assert job.interrupt()
    assert job.exited.wait(15)
    assert _by(tmp_path, "turn/interrupt")


def test_a_signed_out_codex_parks_for_a_sign_in(monkeypatch, tmp_path):
    sid = _session()
    job = _start(monkeypatch, sid, {"signed_out": True})
    assert job.exited.wait(15)
    assert job.needs_login and job.status == "error"


def test_the_repos_git_dirs_are_writable_only_when_the_level_lets_a_commit_be(monkeypatch, tmp_path):
    # Codex's workspace-write keeps .git read-only: a commit the user allowed on an ASK
    # card still failed ("index.lock: Read-only file system", live). OFF keeps it shut.
    import subprocess
    from bridge import gitlevel
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    sid = _session()
    monkeypatch.setattr(runner, "_git_level_of", lambda s: (s, "/proj") if s else None)
    gitlevel.put("chat", sid, "off")
    assert runner._git_roots(sid, str(repo)) == []
    gitlevel.put("chat", sid, "ask")
    assert runner._git_roots(sid, str(repo)) == [str(repo / ".git")]
    assert runner._git_roots(sid, str(tmp_path)) == []          # not a repo
    assert runner._git_roots(None, str(repo)) == []             # not a chat


# --- the chat's settings: a mode pick and the git level, as Claude's chats have them ----------

@pytest.mark.parametrize("mode, approval, sandbox", [
    ("read-only", "on-request", {"type": "readOnly", "networkAccess": False}),
    ("ask", "untrusted", {"type": "workspaceWrite", "networkAccess": True}),
    ("auto", "on-request", {"type": "workspaceWrite", "networkAccess": True}),
    ("full-access", "never", {"type": "dangerFullAccess"}),
])
def test_a_mode_picked_in_the_chat_is_the_next_turns_approval_and_sandbox(monkeypatch, tmp_path, mode, approval,
                                                                         sandbox):
    # The composer's MODE row saves the chat's pick (save_run_settings), over its profile's none.
    from bridge.miniapp import server as mini
    monkeypatch.setattr(runner, "_git_roots", lambda *a: [])        # the policy alone, no repo roots
    sid = _session()
    got, code = mini.save_run_settings(store.get_session(sid), {"permission_mode": mode, "pick": "permission_mode"})
    assert code == 200 and got["permission_mode"] == mode
    assert _start(monkeypatch, sid, {}).exited.wait(15)
    start, turn = _by(tmp_path, "thread/start")[0], _by(tmp_path, "turn/start")[0]
    assert (start["approvalPolicy"], turn["approvalPolicy"]) == (approval, approval)
    assert turn["sandboxPolicy"] == sandbox


def test_a_codex_chat_with_no_pick_reads_and_runs_its_default_mode(monkeypatch, tmp_path):
    sid = _session()
    assert profiles.brief(store.get_session(sid))["permission_mode"] == "auto", "the picker shows a real mode"
    assert _start(monkeypatch, sid, {}).exited.wait(15)
    assert _by(tmp_path, "turn/start")[0]["approvalPolicy"] == "on-request"


def test_a_mode_codex_doesnt_have_is_refused_at_the_pick():
    from bridge.miniapp import server as mini
    sid = _session()
    got, code = mini.save_run_settings(store.get_session(sid), {"permission_mode": "bypassPermissions",
                                                                 "pick": "permission_mode"})
    assert code == 400 and "no mode" in got["error"]
    assert store.get_session(sid)["permission_mode"] is None


def test_a_codex_chat_reads_and_enforces_its_projects_git_level(monkeypatch, tmp_path):
    # The GIT row and the turn's hooks resolve the same level: the project's, as for Claude.
    from bridge import gitlevel
    from bridge.dashboard import server as dash
    sid = _session()
    gitlevel.put("project", "/codex-run", "push")
    try:
        h = dash.Handler.__new__(dash.Handler)
        h.headers, h._t0, box = {}, None, {}
        h._json = lambda obj, code=200: box.update(obj=obj, code=code)
        h._get_api("/local/git-level", {"session": [sid]})
        assert (box["obj"]["level"], box["obj"]["source"], box["obj"]["project_key"]) == ("push", "project", "/codex-run")
        assert _start(monkeypatch, sid, {}).exited.wait(15)
        env = json.loads((tmp_path / "log.jsonl.env").read_text())
        assert (env["MYSTICAL_GIT_SESSION"], env["MYSTICAL_GIT_PROJECT"]) == (sid, "/codex-run")
        assert gitlevel.resolve(env["MYSTICAL_GIT_SESSION"], env["MYSTICAL_GIT_PROJECT"]) == ("push", "project")
    finally:
        gitlevel.put("project", "/codex-run", None)
