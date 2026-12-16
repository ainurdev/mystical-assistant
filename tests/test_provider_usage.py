"""Every provider's account in one meter shape (bridge/provider_usage.py).

Claude's Max login stopped reporting a 5-hour window (get_usage five_hour null,
read 2026-12-16): its meter shows the week and the model's own cap, nothing
invented. Codex's account/rateLimits was only kept during a turn, where nothing
drew it, and a sparse update wiped its windows: now it is read with no turn and
updates merge. A refusal on credits reads as words with the reset, not a raw error.
"""
import time
from types import SimpleNamespace

import pytest

from bridge import acp, accounts, provider_usage as pu, providers, usage

# What `codex app-server` answered account/rateLimits/read on 2026-12-16 (ids trimmed).
CODEX = {
    "ordinaryUsageAllowed": False,
    "rateLimits": {"limitId": "codex", "primary": {"usedPercent": 100, "windowDurationMins": 300, "resetsAt": 4102444800},
                   "secondary": {"usedPercent": 16, "windowDurationMins": 10080, "resetsAt": 4103049600},
                   "credits": {"hasCredits": False, "unlimited": False, "balance": None},
                   "planType": "team", "rateLimitReachedType": "workspace_member_credits_depleted"},
    "rateLimitsByLimitId": None,
    "rateLimitResetCredits": {"availableCount": 1, "credits": None},
}


@pytest.fixture(autouse=True)
def fresh_cache(monkeypatch, tmp_path):
    monkeypatch.setattr(pu, "_cache", {})
    monkeypatch.setattr(pu, "_behind", set())
    monkeypatch.setattr(pu, "_loaded", True)
    monkeypatch.setattr(pu, "_file", lambda: str(tmp_path / "agent_meters.json"))


def test_codex_reads_every_window_its_credits_and_why_it_is_out():
    m = pu.from_codex(CODEX)
    assert [(w["tag"], w["percent"], w["severity"]) for w in m["windows"]] == [("5H", 100, "exceeded"), ("WK", 16, "normal")]
    assert m["windows"][0]["resets_at"].startswith("2100-01-01")
    assert m["credits"] == {"has": False, "unlimited": False, "balance": None, "currency": None}
    assert m["blocked"] and "out of credits" in m["reason"]
    assert (m["resets_free"], m["plan"]) == (1, "team")


def test_a_codex_account_with_room_is_not_blocked():
    raw = {"rateLimits": {"primary": {"usedPercent": 12, "windowDurationMins": 300},
                          "credits": {"hasCredits": True, "unlimited": False, "balance": "40"}}}
    m = pu.from_codex(raw)
    assert not m["blocked"] and m["credits"]["balance"] == "40" and m["windows"][0]["name"] == "5-hour window"


def test_a_sparse_turn_update_keeps_the_windows_it_does_not_name():
    """The bug: a turn's update with only rateLimitReachedType replaced the meter."""
    pu.note("codex", "", CODEX["rateLimits"])
    pu.note("codex", "", {"primary": None, "secondary": None, "credits": None,
                          "rateLimitReachedType": "workspace_member_credits_depleted"})
    m = pu.cached("codex", "")
    assert [w["tag"] for w in m["windows"]] == ["5H", "WK"] and m["blocked"] and m["live"]
    pu.note("codex", "", {"primary": {"usedPercent": 3, "windowDurationMins": 300}, "rateLimitReachedType": None})
    m = pu.cached("codex", "")
    assert m["windows"][0]["percent"] == 3 and not m["blocked"]


def test_meter_serves_the_cache_and_reads_an_old_one_behind_once(monkeypatch):
    calls = []
    monkeypatch.setattr(pu, "_codex_read", lambda acct: calls.append(acct) or {"ok": True, "limits": CODEX})
    monkeypatch.setitem(pu._READ, "codex", pu._codex_read)
    first = pu.meter("codex", "")
    assert not first["available"] and first["reading"]
    for _ in range(50):
        if pu.cached("codex", ""):
            break
        time.sleep(0.02)
    again = pu.meter("codex", "")
    assert again["available"] and again["blocked"] and calls == [""]   # fresh: no second read


def test_a_failed_read_waits_before_the_next(monkeypatch):
    calls = []
    monkeypatch.setitem(pu._READ, "codex", lambda acct: calls.append(1) or {"ok": False, "error": "boom"})
    m = pu.read_now("codex", "")
    assert not m["available"] and m["error"] == "boom"
    pu.meter("codex", "")
    time.sleep(0.05)
    assert calls == [1]                     # within RETRY: no new read


def test_claude_shows_only_the_windows_the_source_reports():
    """A Max login with five_hour null: the week and Fable's own cap, no 5-hour row."""
    meter = {"available": True, "five_hour": None,
             "seven_day": {"percent": 8, "resets_at": "2026-12-20T11:00:00+00:00", "severity": "normal"},
             "limits": [{"kind": "weekly_all", "percent": 8},
                        {"kind": "weekly_scoped", "percent": 0, "resets_at": "2026-12-20T11:00:00+00:00",
                         "scope": {"model": {"display_name": "Fable"}}}],
             "read_at": 1.0, "live": False, "logged_in": True}
    m = pu.from_claude(meter, 1, "a@x.com")
    assert [(w["id"], w["tag"]) for w in m["windows"]] == [("seven_day", "WK"), ("week_fable", "FABLE")]
    assert not m["blocked"] and m["account"] == "1"


def test_a_spent_model_cap_does_not_block_the_claude_login():
    meter = {"seven_day": {"percent": 30, "resets_at": None, "severity": "normal"},
             "limits": [{"kind": "weekly_scoped", "percent": 100, "scope": {"model": {"display_name": "Fable"}}}]}
    assert not pu.from_claude(meter, 1)["blocked"]
    meter["five_hour"] = {"percent": 100, "resets_at": None, "severity": "exceeded"}
    assert pu.from_claude(meter, 1)["blocked"]


def test_claude_extra_usage_shows_as_credits_when_it_is_on():
    n = usage._normalize({"five_hour": None, "seven_day": {"utilization": 3},
                          "extra_usage": {"is_enabled": True, "used_credits": 120, "monthly_limit": 5000,
                                          "currency": "USD"}})
    m = pu.from_claude({**n, "available": True}, 1)
    assert m["credits"]["used"] == 120 and m["credits"]["limit"] == 5000
    assert usage._normalize({"extra_usage": {"is_enabled": False}})["extra"] is None


def test_kimi_quota_reads_its_windows_and_wallet():
    q = {"usages": {"limit5h": {"usedRatio": 0.25, "resetAt": "2026-12-16T05:00:00Z"},
                    "limit7d": {"usedRatio": 1.0}, "monthTotal": None},
         "extraUsage": {"balanceCents": 0, "totalCents": 1000, "monthlyChargeLimitEnabled": False,
                        "monthlyChargeLimitCents": 0, "monthlyUsedCents": 0, "currency": "USD"}}
    m = pu.from_kimi(q)
    assert [(w["tag"], w["percent"]) for w in m["windows"]] == [("5H", 25), ("WK", 100)]
    assert m["credits"] == {"has": False, "unlimited": False, "balance": "0.00", "currency": "USD"}
    assert m["blocked"] and m["reason"] == "its week is used up"


def test_kimi_without_a_login_starts_nothing(monkeypatch, tmp_path):
    monkeypatch.setenv("KIMI_CODE_HOME", str(tmp_path))
    monkeypatch.setattr(pu.subprocess, "Popen", lambda *a, **k: pytest.fail("spawned kimi"))
    assert pu._kimi_read("") == {"ok": False, "signed_out": True, "error": "not signed in"}
    (tmp_path / "credentials").mkdir()
    (tmp_path / "credentials" / "kimi-code.json").write_text("{}")
    assert pu.kimi_signed_in("")


def test_providers_usage_is_the_one_entry_for_every_provider(monkeypatch):
    monkeypatch.setattr(accounts, "meter", lambda slot, *a: {
        "left": 91, "five_hour": {"percent": 9, "resets_at": None, "severity": "normal"},
        "seven_day": None, "limits": [], "logged_in": True})
    c = providers.usage("claude", "2")
    assert c["provider"] == "claude" and c["account"] == "2" and c["windows"][0]["tag"] == "5H"
    pu.note("codex", "", CODEX["rateLimits"])
    monkeypatch.setitem(pu._READ, "codex", lambda acct: {"ok": False, "error": "offline"})
    x = providers.usage("codex", "")
    assert x["provider"] == "codex" and x["blocked"]


def test_all_meters_lists_claude_logins_then_agents(monkeypatch):
    rows = [{"slot": 1, "email": "a@x.com", "alias": None, "disabled": False, "left": 92,
             "five_hour": None, "seven_day": {"percent": 8, "resets_at": None, "severity": "normal"}, "limits": []},
            {"slot": 2, "email": "b@x.com", "alias": None, "disabled": True, "left": 50,
             "five_hour": None, "seven_day": None, "limits": []}]
    monkeypatch.setattr(pu, "_installed", lambda agent: agent == "codex")
    monkeypatch.setattr(pu, "_agent_accounts", lambda agent: [("", "machine login")])
    pu.note("codex", "", CODEX["rateLimits"])
    monkeypatch.setitem(pu._READ, "codex", lambda acct: {"ok": True, "limits": CODEX})
    got = pu.all_meters(claude_rows=rows)
    assert [(m["provider"], m["who"]) for m in got] == [("claude", "a@x.com"), ("codex", "machine login")]


def test_a_codex_refusal_on_credits_reads_as_words_with_the_reset(monkeypatch):
    pu.note("codex", "", CODEX["rateLimits"])
    monkeypatch.setitem(pu._READ, "codex", lambda acct: {"ok": False, "error": "offline"})
    events = []
    job = SimpleNamespace(runtime="acp:codex", acp_account=None, add=events.append)
    acp._fail(job, "Codex: Your workspace is out of credits. Ask your workspace owner to refill in order to continue.")
    msg = events[-1]["message"]
    assert msg.startswith("⛽ Codex is out of usage on this account: the workspace is out of credits")
    assert "5-hour window resets at" in msg
    assert msg.endswith("Codex said: Your workspace is out of credits. Ask your workspace owner to refill in order to continue.")
    assert job.error_msg == msg and job.status == "error"


def test_other_failures_keep_their_own_words():
    events = []
    job = SimpleNamespace(runtime="acp:codex", acp_account=None, add=events.append)
    acp._fail(job, "Codex: the model crashed")
    assert events[-1]["message"] == "Codex: the model crashed"
    assert not pu.is_quota_error("429 Too Many Requests (not your usage limit)")


def test_the_dashboard_and_mini_app_answer_provider_usage(monkeypatch):
    from bridge.dashboard import server as dash
    from bridge.miniapp import server as mini
    monkeypatch.setattr(providers, "usage_all", lambda *a, **k: [{"provider": "codex"}])

    def handler(mod):
        h = mod.Handler.__new__(mod.Handler)
        box = {}
        h._json = lambda obj, code=200: box.update(obj=obj, code=code)
        return h, box
    h, box = handler(dash)
    h._get_api("/local/provider-usage", {})
    assert box == {"obj": {"providers": [{"provider": "codex"}]}, "code": 200}
    m, mbox = handler(mini)
    m._auth = lambda: 555
    m.path = "/api/provider-usage"
    m.do_GET()
    assert mbox["obj"] == {"providers": [{"provider": "codex"}]}
