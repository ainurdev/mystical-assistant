"""The provider picker (docs/superpowers/specs/provider-picker.md): which profile a
provider pick binds (profiles.for_provider), the route both servers share, and a
chat moved Claude -> agent -> Claude through that pick, the handoff carrying it.
A turn runs on tests/fake_acp_agent.py, never a real provider."""

import json
import os
import sys
import threading
import time

import pytest

from bridge import (accounts, acp_agents, codex_hooks, config, experimental, handoff, learn,
                    models, profiles, project_config, pushgate, runner, store, titler)

store.init()
CHAT = config.DASH_CHAT_ID
FAKE = os.path.join(os.path.dirname(__file__), "fake_acp_agent.py")
FAKE_CODEX = os.path.join(os.path.dirname(__file__), "fake_codex_app_server.py")


def _preset(pid, label, tmp_path):
    return {"id": pid, "label": label, "cmd": [sys.executable, FAKE], "key_env": None,
            "home_env": None, "key_required": False, "login": "x login", "install": "n/a",
            "env": {"FAKE_ACP_LOG": str(tmp_path / "log.jsonl")}}


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    monkeypatch.setattr(project_config, "_PATH", str(tmp_path / "project_config.json"))
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    monkeypatch.setattr(accounts, "list_accounts", lambda: [
        {"slot": 1, "disabled": False}, {"slot": 2, "disabled": True}])
    monkeypatch.setattr(models, "model_ids", lambda: {"claude-opus-5-5"})
    codex = {**_preset("codex", "Codex", tmp_path), "cmd": [sys.executable, FAKE_CODEX],
             "key_env": "OPENAI_API_KEY", "home_env": "CODEX_HOME", "auth_method": None,
             "env": {"FAKE_CODEX_LOG": str(tmp_path / "codex.jsonl"), "FAKE_CODEX": "{}"}}
    monkeypatch.setattr(pushgate, "_DIR", str(tmp_path / "githooks"))
    monkeypatch.setattr(codex_hooks, "_trusted", set())
    monkeypatch.setattr(acp_agents, "PRESETS", (
        codex, _preset("kimi", "Kimi Code", tmp_path),
        _preset("gemini", "Gemini", tmp_path)))
    # gemini is "not installed": its launcher doesn't resolve.
    monkeypatch.setattr(acp_agents, "_resolve", lambda name: None if name == "gone" else name)
    monkeypatch.setattr(acp_agents, "ACCOUNTS_FILE", str(tmp_path / "agent-accounts.json"))
    monkeypatch.setattr(acp_agents, "OPTIONS_FILE", str(tmp_path / "acp-options.json"))
    monkeypatch.setattr(acp_agents, "HOMES", str(tmp_path / "agent-homes"))
    monkeypatch.setattr(acp_agents, "_options", {})
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(store, "default_disabled_tools", lambda: [])
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    for mod in (titler, learn):
        monkeypatch.setattr(mod, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    store.set_setting(profiles.DEFAULT_KEY, None)
    yield
    end = time.time() + 10
    while time.time() < end and any("_run_streaming" in t.name for t in threading.enumerate()):
        time.sleep(0.02)
    runner._drain_journal()


@pytest.fixture
def gemini_gone(monkeypatch):
    rows = list(acp_agents.PRESETS)
    rows[2] = {**rows[2], "cmd": ["gone"]}
    monkeypatch.setattr(acp_agents, "PRESETS", tuple(rows))


def _claude(name="Me", **kw):
    return profiles.create({"name": name, "agent": "claude", "account": "1", **kw})


# ---- what is offered ---------------------------------------------------------------


def test_offered_is_claude_then_the_installed_agents(gemini_gone):
    assert [p["id"] for p in profiles.offered_providers()] == ["claude", "codex", "kimi"]
    got = profiles.api_list()["providers"]
    assert {k: got[1][k] for k in ("id", "label")} == {"id": "codex", "label": "Codex"}
    # Codex's modes are Mystical's, so the Mini App's menu can offer them; Kimi's are its own.
    assert [m["value"] for m in got[1]["modes"]] == ["read-only", "ask", "auto", "full-access"]
    assert got[1]["default_mode"] == "auto" and "modes" not in got[2]


def test_a_provider_not_offered_is_refused(gemini_gone):
    for agent in ("gemini", "nope"):
        with pytest.raises(ValueError, match="machine can run"):
            profiles.for_provider(agent)
    out, code = profiles.api_provider({"agent": "gemini"}, None)
    assert code == 400 and "machine can run" in out["error"]
    assert profiles.all_profiles() == []


# ---- which profile a pick binds ----------------------------------------------------


def test_the_sessions_own_profile_when_it_already_runs_there():
    mine = profiles.create({"name": "My Codex", "agent": "codex"})
    profiles.create({"name": "Other Codex", "agent": "codex"})
    s = store.create_session(CHAT, "/pp-own", profile_id=mine["id"])
    assert profiles.for_provider("codex", None, s)["id"] == mine["id"]


def test_project_default_then_bridge_default_then_first(tmp_path):
    first = profiles.create({"name": "C1", "agent": "codex"})
    second = profiles.create({"name": "C2", "agent": "codex"})
    third = profiles.create({"name": "C3", "agent": "codex"})
    assert profiles.for_provider("codex", "proj")["id"] == first["id"]
    profiles.set_default_profile(third["id"])
    assert profiles.for_provider("codex", "proj")["id"] == third["id"]
    profiles.set_project_default("proj", second["id"])
    assert profiles.for_provider("codex", "proj")["id"] == second["id"]
    # A default on another provider is passed over, not bound.
    profiles.set_project_default("proj", _claude()["id"])
    assert profiles.for_provider("codex", "proj")["id"] == third["id"]


def test_claude_skips_a_profile_on_a_disabled_login():
    dead = profiles.create({"name": "Dead", "agent": "claude", "account": "1"})
    profiles.update(dead["id"], {})
    rows = json.load(open(profiles.PATH))
    rows[0]["account"] = "2"                       # slot 2 is disabled in the fixture
    json.dump(rows, open(profiles.PATH, "w"))
    profiles._cache = ((), [])
    live = _claude("Live")
    assert profiles.for_provider("claude")["id"] == live["id"]


def test_a_missing_provider_gets_one_profile_made_once():
    profiles.create({"name": "Kimi Code", "agent": "codex"})   # its name is taken
    made = profiles.for_provider("kimi")
    assert (made["agent"], made["account"], made["model"], made["name"]) == (
        "kimi", "", "", "Kimi Code 2")
    assert profiles.for_provider("kimi")["id"] == made["id"]
    assert sum(p["agent"] == "kimi" for p in profiles.all_profiles()) == 1


def test_the_route_answers_the_profile_and_reads_the_sessions_project():
    pc = profiles.create({"name": "C1", "agent": "codex"})
    pc2 = profiles.create({"name": "C2", "agent": "codex"})
    profiles.set_project_default("/pp-route", pc2["id"])
    s = store.create_session(CHAT, "/pp-route")
    out, code = profiles.api_provider({"agent": "codex"}, s)
    assert code == 200 and out["profile_id"] == pc2["id"] and out["profile"]["name"] == "C2"
    assert profiles.api_provider({"agent": "codex"}, None)[0]["profile_id"] == pc["id"]


# ---- the switch itself -------------------------------------------------------------


def _turn(sid, text, runtime=None):
    tid = f"{sid}-{time.time_ns()}"
    store.start_turn(sid, tid, text, [], runtime=runtime)
    store.finish_turn(tid, "done", None, 1)
    return tid


def test_an_empty_chat_switches_with_experimental_off():
    assert experimental.enabled() is False
    s = store.create_session(CHAT, "/pp-empty", profile_id=_claude()["id"])
    pid = profiles.for_provider("codex", None, s)["id"]
    assert profiles.bind(s, pid)[1] == 200
    assert profiles.effective(store.get_session(s["id"]))["agent"] == "codex"


def test_a_chat_with_history_needs_experimental_to_move():
    s = store.create_session(CHAT, "/pp-hist", profile_id=_claude()["id"])
    _turn(s["id"], "hello")
    out, code = profiles.bind(store.get_session(s["id"]), profiles.for_provider("codex")["id"])
    assert code == 409 and "another agent" in out["error"]


def test_a_running_turn_holds_the_switch(monkeypatch):
    experimental.set_enabled(True)
    s = store.create_session(CHAT, "/pp-live", profile_id=_claude()["id"])
    _turn(s["id"], "hello")
    monkeypatch.setattr(runner, "live_job", lambda sid: object())
    out, code = profiles.bind(store.get_session(s["id"]), profiles.for_provider("codex")["id"])
    assert code == 409 and "after it finishes" in out["error"]
    assert profiles.effective(store.get_session(s["id"]))["agent"] == "claude"


def test_claude_to_agent_and_back_carries_the_chat(tmp_path, monkeypatch):
    """The pick binds, the next turn really runs on the new provider with the chat
    as its history, and going back to Claude resumes Claude's own session."""
    experimental.set_enabled(True)
    claude = _claude()
    s = store.create_session(CHAT, "/pp-move", cwd=str(tmp_path), profile_id=claude["id"])
    t = _turn(s["id"], "build the parser")
    store.append_event(s["id"], t, {"type": "text", "text": "parser built"})
    store.set_claude_session_id(s["id"], "claude-1")

    to = profiles.for_provider("codex", None, store.get_session(s["id"]))
    prev = handoff.preview(store.get_session(s["id"]), to)
    assert prev["needs_dialog"] and (prev["from"], prev["to"]) == ("Claude", "Codex")
    out, code = profiles.bind(store.get_session(s["id"]), to["id"], "whole")
    assert code == 200, out

    monkeypatch.setattr(runner, "_base_cmd", lambda *a, **k: (_ for _ in ()).throw(
        AssertionError("the switched turn went to Claude")))
    job = runner.start_streaming_job(CHAT, "now the lexer", [], project=str(tmp_path),
                                     session_id=s["id"])
    assert job is not None and job.exited.wait(15)
    runner._drain_journal()
    assert store.turns_of(s["id"])[-1]["runtime"] == "acp:codex"
    sent = [json.loads(line) for line in open(tmp_path / "codex.jsonl")]
    turn = next(m["params"] for m in sent if m.get("method") == "turn/start")
    text = "".join(i.get("text", "") for i in turn["input"])
    assert "build the parser" in text and "parser built" in text
    assert text.rstrip().endswith("now the lexer")

    back = profiles.for_provider("claude", None, store.get_session(s["id"]))
    assert back["id"] == claude["id"]
    assert profiles.bind(store.get_session(s["id"]), back["id"])[1] == 200
    row = store.get_session(s["id"])
    assert row["claude_session_id"] == "claude-1"
    assert profiles.effective(row)["agent"] == "claude"
