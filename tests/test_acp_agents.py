"""acp_agents: vetted presets, 0600 masked accounts, the scrubbed env (spec
safety rules 1-4, 6)."""
import os
import stat

import pytest

from bridge import acp_agents, config


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(acp_agents, "ACCOUNTS_FILE", str(tmp_path / "agent-accounts.json"))
    monkeypatch.setattr(acp_agents, "OPTIONS_FILE", str(tmp_path / "acp-options.json"))
    monkeypatch.setattr(acp_agents, "HOMES", str(tmp_path / "agent-homes"))
    monkeypatch.setattr(acp_agents, "_options", {})


def test_only_vetted_presets_exist():
    assert {p["id"] for p in acp_agents.PRESETS} == {"codex", "opencode", "gemini", "kimi"}
    banned = ("copilot", "antigravity", "agy", "amp", "droid")
    assert not any(b in " ".join(p["cmd"]).lower() for p in acp_agents.PRESETS for b in banned)


def test_keys_are_stored_0600_and_never_returned_whole():
    a = acp_agents.add_account("codex", "work", "key", key="sk-abcdefghijklmnop")
    assert "sk-abcdefghijklmnop" not in str(a) and a["key"].endswith("mnop")
    assert stat.S_IMODE(os.stat(acp_agents.ACCOUNTS_FILE).st_mode) == 0o600
    assert "sk-abcdefghijklmnop" not in str(acp_agents.accounts())
    assert acp_agents.account(a["id"])["key"] == "sk-abcdefghijklmnop"


def test_save_ignores_a_stale_loose_tmp_file():
    tmp = acp_agents.ACCOUNTS_FILE + ".tmp"
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        f.write("stale, world-readable leftover from a crashed write")
    os.chmod(tmp, 0o644)
    acp_agents.add_account("codex", "work", "key", key="sk-abcdefghijklmnop")
    assert stat.S_IMODE(os.stat(acp_agents.ACCOUNTS_FILE).st_mode) == 0o600
    assert not os.path.exists(tmp)


def test_add_account_validates(monkeypatch):
    with pytest.raises(ValueError):
        acp_agents.add_account("nope", "x", "key", key="k")
    with pytest.raises(ValueError):
        acp_agents.add_account("codex", "x", "key", key="")
    with pytest.raises(ValueError):
        acp_agents.add_account("gemini", "x", "home")    # gemini: API key only


def test_env_is_scrubbed_to_the_allow_list_plus_the_account(monkeypatch):
    for k, v in {"DASH_TOKEN": "d", "TELEGRAM_BOT_TOKEN": "t", "ANTHROPIC_API_KEY": "a",
                 "CLAUDE_CONFIG_DIR": "c", "GITHUB_TOKEN": "g", "OPENAI_API_KEY": "stray",
                 "PATH": "/usr/bin", "LC_ALL": "C.UTF-8", "XDG_CONFIG_HOME": "/x"}.items():
        monkeypatch.setenv(k, v)
    codex = acp_agents.preset("codex")
    a = acp_agents.add_account("codex", "work", "key", key="sk-mine")
    env = acp_agents.env_for(codex, a["id"])
    assert env["OPENAI_API_KEY"] == "sk-mine"
    for k in ("DASH_TOKEN", "TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR",
              "GITHUB_TOKEN"):
        assert k not in env
    assert env["LC_ALL"] == "C.UTF-8" and env["XDG_CONFIG_HOME"] == "/x"
    assert "OPENAI_API_KEY" not in acp_agents.env_for(codex, "")    # machine login: no stray key


def test_a_separate_login_gets_its_own_0700_home():
    a = acp_agents.add_account("codex", "personal", "home")
    env = acp_agents.env_for(acp_agents.preset("codex"), a["id"])
    assert env["CODEX_HOME"] == acp_agents.home_dir(a["id"])
    assert stat.S_IMODE(os.stat(env["CODEX_HOME"]).st_mode) == 0o700
    assert env["CODEX_HOME"] in acp_agents.login_hint(acp_agents.preset("codex"), a["id"])


def test_homes_dir_itself_is_0700_not_just_the_leaf():
    acp_agents.add_account("codex", "personal", "home")
    assert stat.S_IMODE(os.stat(acp_agents.HOMES).st_mode) == 0o700


@pytest.mark.parametrize("m, hit", [
    ("claude-opus-5-5", True), ("anthropic/claude-sonnet-5", True), ("openrouter/anthropic/x", True),
    ("Opus", True), ("gpt-5.5-codex", False), ("gemini-3-flash", False), ("", False),
    ("qwen3-coder-plus", False)])
def test_claude_models_are_recognised(m, hit):
    assert acp_agents.is_claude_model(m) is hit


def test_run_problem_owner_install_account_and_model(monkeypatch):
    codex = acp_agents.preset("codex")
    monkeypatch.setattr(acp_agents, "_resolve", lambda name: "/bin/true")
    assert "owner" in acp_agents.run_problem(codex, "", config.DASH_CHAT_ID + 1, None)
    assert acp_agents.run_problem(codex, "", config.DASH_CHAT_ID, None) is None
    assert "Claude" in acp_agents.run_problem(codex, "", config.DASH_CHAT_ID, "claude-opus-5-5")
    assert "account" in acp_agents.run_problem(codex, "a_gone", config.DASH_CHAT_ID, None)
    monkeypatch.setattr(acp_agents, "_resolve", lambda name: None)
    assert "install" in acp_agents.run_problem(codex, "", config.DASH_CHAT_ID, None).lower()


def test_options_are_flattened_by_category_and_cached():
    opts = [{"id": "m", "category": "model", "type": "select", "currentValue": "a",
             "options": [{"group": "g", "name": "G", "options": [{"value": "a", "name": "A"}]},
                         {"value": "b", "name": "B"}]},
            {"id": "t", "category": "thought_level", "type": "select", "options": [
                {"value": "high", "name": "High"}]},
            {"id": "x", "category": "mode", "type": "boolean"}]
    modes = {"currentModeId": "ask", "availableModes": [{"id": "ask", "name": "Ask"}]}
    acp_agents.remember_options("codex", "", opts, modes)
    got = acp_agents.options_for("codex", "")
    assert got["model"] == [{"value": "a", "name": "A"}, {"value": "b", "name": "B"}]
    assert got["effort"] == [{"value": "high", "name": "High"}]
    assert got["mode"] == [{"value": "ask", "name": "Ask"}]       # legacy modes fill in


def test_a_key_account_gets_its_own_home_and_loses_it_on_delete():
    for agent, var in (("codex", "CODEX_HOME"), ("gemini", "GEMINI_CLI_HOME")):
        a = acp_agents.add_account(agent, "k", "key", key="sk-abcdefghijklmnop")
        home = acp_agents.env_for(acp_agents.preset(agent), a["id"])[var]
        assert home == acp_agents.home_dir(a["id"]) and os.path.isdir(home)
        # Gemini signs a key in over ACP's authenticate; Codex over app-server's own
        # account/login/start, with the key in its env (bridge/codex_app.py _hello).
        assert acp_agents.auth_method(acp_agents.preset(agent), a["id"]) == (None if agent == "codex" else "gemini-api-key")
        assert agent != "codex" or acp_agents.env_for(acp_agents.preset(agent), a["id"])["OPENAI_API_KEY"] == "sk-abcdefghijklmnop"
        acp_agents.remove_account(a["id"])
        assert not os.path.exists(home)
    h = acp_agents.add_account("codex", "alt", "home")
    assert acp_agents.auth_method(acp_agents.preset("codex"), h["id"]) is None
    assert acp_agents.auth_method(acp_agents.preset("codex"), "") is None
    assert "CODEX_HOME" not in acp_agents.env_for(acp_agents.preset("codex"), "")


def test_kimi_is_login_only_with_a_home_per_account(monkeypatch):
    p = acp_agents.preset("kimi")
    assert p["cmd"][-1] == "acp" and acp_agents.KIMI_PKG in p["cmd"] and p["login_cmd"]
    with pytest.raises(ValueError):
        acp_agents.add_account("kimi", "work", "key", key="sk-abcdefghijklmnop")
    a = acp_agents.add_account("kimi", "work", "home")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "secret")
    env = acp_agents.env_for(p, a["id"])
    assert env["KIMI_CODE_HOME"] == acp_agents.home_dir(a["id"])
    assert env["KIMI_CODE_NO_AUTO_UPDATE"] == "1" and "TELEGRAM_BOT_TOKEN" not in env
    assert acp_agents.auth_method(p, a["id"]) is None
    assert acp_agents.login_hint(p, a["id"]) == \
        "Press LOG IN on it under Settings ▸ Accounts ▸ Agents, or run once in a terminal: " \
        f"KIMI_CODE_HOME={acp_agents.home_dir(a['id'])} npx -y {acp_agents.KIMI_PKG} login"


def test_a_test_records_the_agents_defaults_and_a_turn_keeps_them():
    opts = [{"id": "model", "category": "model", "type": "select", "currentValue": "k3.1-pro",
             "options": [{"value": "k3", "name": "K3"}, {"value": "k3.1-pro", "name": "K3.1 Pro"}]},
            {"id": "mode", "category": "mode", "type": "select", "currentValue": "default",
             "options": [{"value": "default", "name": "Default"}, {"value": "yolo", "name": "YOLO"}]}]
    acp_agents.remember_options("kimi", "", opts, None, fresh=True)
    assert acp_agents.options_for("kimi", "")["defaults"] == {"model": "k3.1-pro", "mode": "default"}
    # A resumed session's current values are its own picks, not the defaults.
    opts[0]["currentValue"] = "k3"
    acp_agents.remember_options("kimi", "", opts, None)
    assert acp_agents.options_for("kimi", "")["defaults"]["model"] == "k3.1-pro"


def test_signed_in_follows_what_the_last_test_or_turn_saw():
    assert "signed_in" not in acp_agents.options_for("kimi", "a_1")      # never asked
    acp_agents.note_signed_out("kimi", "a_1")
    assert acp_agents.options_for("kimi", "a_1")["signed_in"] is False
    acp_agents.remember_options("kimi", "a_1", [], None)
    assert acp_agents.options_for("kimi", "a_1")["signed_in"] is True


def test_the_unstable_models_field_fills_the_model_list():
    got = acp_agents._shape([], None, {"availableModels": [{"modelId": "gpt-x", "name": "GPT X"}]})
    assert got["model"] == [{"value": "gpt-x", "name": "GPT X"}]


def test_an_agents_own_usage_reading_is_kept_beside_its_options():
    acp_agents.remember_options("codex", "", [], None)
    acp_agents.note_usage("codex", "", {"primary": {"usedPercent": 41.6, "windowDurationMins": 300, "resetsAt": 17},
                                        "secondary": {"usedPercent": 3, "windowDurationMins": 10080, "resetsAt": 99},
                                        "planType": "team"})
    u = acp_agents.usage_of("codex", "")
    assert u["five_hour"] == {"percent": 42, "resets_at": 17, "window_mins": 300}
    assert u["seven_day"]["percent"] == 3 and u["plan"] == "team"
    acp_agents.remember_options("codex", "", [], None)            # a later turn's options keep it
    assert acp_agents.usage_of("codex", "")["five_hour"]["percent"] == 42
    assert acp_agents.usage_of("kimi", "") is None


def test_codex_runs_the_installed_cli_and_refuses_one_too_old(monkeypatch):
    from bridge import codex_app, config
    p = acp_agents.preset("codex")
    assert p["cmd"] == ["codex", "app-server"] and p["login_cmd"] == ["codex", "login", "--device-auth"]
    monkeypatch.setattr(acp_agents, "_resolve", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(codex_app, "version_of", lambda exe: (0, 160, 1))
    assert "older than" in acp_agents.run_problem(p, None, config.DASH_CHAT_ID, None)
    monkeypatch.setattr(codex_app, "version_of", lambda exe: (0, 177, 4))
    assert acp_agents.run_problem(p, None, config.DASH_CHAT_ID, None) is None
