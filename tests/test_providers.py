"""bridge/providers.py: one table for what each provider is and can do.

The golden rows are what Claude and Kimi had before the table existed (agent_caps'
literals, channel's _MODE_AT, council's seat modes), copied by hand: moving them
here must not change a value. Codex's row is the new one.
"""
from bridge import agent_caps, providers

# agent_caps._CLAUDE / AGENT / _OVERRIDES["kimi"] as they were at 32e09e87.
OLD_CLAUDE = {"steer": "native", "ask": "native", "block": True, "system_prompt": True,
              "subagents": "detailed", "usage": True, "compact": True, "tools_switch": True,
              "goals": True, "duplicate": True, "skills_prefix": "/"}
OLD_AGENT = {"steer": "soft", "ask": "gateway", "block": False, "system_prompt": False,
             "subagents": "opaque", "usage": False, "compact": False, "tools_switch": False,
             "goals": True, "duplicate": False, "skills_prefix": "/"}
OLD_LADDERS = {"claude": {0: "plan", 1: "default", 2: "acceptEdits", 3: "auto", 4: "bypassPermissions"},
               "kimi": {0: "plan", 1: "default", 2: "default", 3: "auto", 4: "yolo"},
               "gemini": {0: "plan", 1: "default", 2: "default", 3: "default", 4: "default"}}


def _old_keys(row):
    return {k: row[k] for k in OLD_CLAUDE}


def test_claude_and_kimi_rows_are_unchanged():
    assert _old_keys(agent_caps.caps("claude")) == OLD_CLAUDE
    assert _old_keys(agent_caps.caps(None)) == OLD_CLAUDE
    assert _old_keys(agent_caps.caps("kimi")) == {**OLD_AGENT, "skills_prefix": "/skill:"}
    for a in ("opencode", "gemini", "someone-new"):
        assert _old_keys(agent_caps.caps(a)) == OLD_AGENT


def test_the_split_keys_say_what_system_prompt_used_to_mean():
    assert agent_caps.caps("claude")["native_ask"] and agent_caps.caps("claude")["bg_tasks"]
    for a in ("kimi", "codex", "gemini", "opencode"):
        assert not agent_caps.caps(a)["native_ask"] and not agent_caps.caps(a)["bg_tasks"]


def test_codex_row():
    c = agent_caps.caps("codex")
    assert (c["steer"], c["block"], c["system_prompt"], c["usage"], c["compact"], c["skills_prefix"]) == \
        ("native", True, True, True, True, "$")
    assert c["ask"] == "gateway" and not c["tools_switch"] and not c["duplicate"]


def test_caps_are_copies():
    agent_caps.caps("kimi")["steer"] = "x"
    assert agent_caps.caps("kimi")["steer"] == "soft"


def test_ladders():
    for agent, old in OLD_LADDERS.items():
        assert providers.ladder(agent) == old
    assert providers.ladder("codex") == {0: "read-only", 1: "ask", 2: "ask", 3: "auto", 4: "full-access"}


def test_codex_modes_are_real_policy_pairs():
    ids = [m["value"] for m in providers.get("codex").modes]
    assert ids == ["read-only", "ask", "auto", "full-access"]
    assert providers.mode("codex", "full-access")["sandbox"] == "danger-full-access"
    assert providers.mode("codex", "read-only")["sandbox"] == "read-only"
    assert providers.mode("kimi", "default") is None


def test_drivers():
    from bridge import acp, codex_app
    assert providers.driver("claude") is None
    assert providers.driver("kimi") is acp and providers.driver("gemini") is acp
    assert providers.driver("codex") is codex_app
    for mod in (acp, codex_app):
        for fn in providers.DRIVER_API:
            assert callable(getattr(mod, fn)), (mod.__name__, fn)


def test_families():
    assert [providers.family(a) for a in ("claude", "codex", "gemini", "kimi")] == \
        ["Anthropic", "OpenAI", "Google", "Moonshot"]


def test_mode_rows_name_mystical_modes_only():
    rows = providers.mode_rows("codex")
    assert [m["value"] for m in rows["modes"]] == ["read-only", "ask", "auto", "full-access"]
    assert rows["default_mode"] == "auto" and "approval" not in rows["modes"][0]
    assert providers.mode_rows("claude") == {} and providers.mode_rows("kimi") == {}


def test_a_kimi_chat_keeps_no_invented_mode(monkeypatch, tmp_path):
    # Kimi advertises its own modes: its brief names none, and any id it gives passes.
    from bridge import profiles
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    p = profiles.create({"name": "K", "agent": "kimi"})
    assert profiles.brief({"id": "x", "profile_id": p["id"]})["permission_mode"] is None
    assert profiles.run_values(None, "yolo", None, "kimi")[0] is None
    assert profiles.run_values(None, "yolo", None, "codex")[0]
