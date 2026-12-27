"""bridge.relevance — the "start a new session?" guardrail: the should_check gate,
lenient JSON parsing, fail-open on every model-call failure, and the /local/run
hold (no job started) with its force bypass. The `claude` one-shot is stubbed.
Run: python -m pytest tests/test_relevance.py -v"""

import os
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, config, relevance, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()

LONG = "x" * (config.RELEVANCE_MIN_CHARS + 1)


@pytest.fixture(autouse=True)
def _guard_on(monkeypatch):
    """The guardrail ships OFF (bridge/aifeatures.py); switch it on for the module
    so these tests exercise it. Tests that need it off set the flag themselves."""
    monkeypatch.setattr(config, "RELEVANCE_CHECK", True)


def _session(chat=901, project="/relproj", turns=1, title="Fix The Login Form", origin=None):
    s = store.create_session(chat, project, origin=origin, cwd="/tmp")
    store.rename(s["id"], title)
    for i in range(turns):
        store.start_turn(s["id"], f"{s['id']}-t{i}", f"prior task {i}", None)
    return store.get_session(s["id"])


# --- should_check truth table -----------------------------------------------

def test_should_check_truth_table(monkeypatch):
    s = _session()
    assert relevance.should_check(s, LONG) is True                 # a long prompt on a session with history
    # Any multi-line prompt used to qualify: an 80-character follow-up waited ~4 s on it.
    assert relevance.should_check(s, "add a\nsecond line") is False
    assert relevance.should_check(s, LONG + "\nsecond line") is True
    assert relevance.should_check(s, "fix that") is False          # short, one line
    assert relevance.should_check(_session(turns=0), LONG) is False
    assert relevance.should_check(s, LONG, force=True) is False
    assert relevance.should_check(None, LONG) is False
    assert relevance.should_check(_session(origin="device-run:prod"), LONG) is False   # a teammate's device run
    monkeypatch.setattr(config, "RELEVANCE_CHECK", False)
    assert relevance.should_check(s, LONG) is False


def test_settings_toggle_overrides_the_env_default(monkeypatch):
    """The AI tab's NEW-SESSION GUARD switch wins over RELEVANCE_CHECK, both ways."""
    monkeypatch.setattr(config, "RELEVANCE_CHECK", True)
    try:
        aifeatures.set_enabled("relevance", False)
        assert relevance.should_check(_session(), LONG) is False
        monkeypatch.setattr(config, "RELEVANCE_CHECK", False)
        aifeatures.set_enabled("relevance", True)
        assert relevance.should_check(_session(), LONG) is True
    finally:
        aifeatures.set_enabled("relevance", None)   # back to "env decides"
    assert aifeatures.enabled("relevance") is False  # the patched env, again


# --- gate: what may reach the model -----------------------------------------------

def _spy_model(monkeypatch):
    """The model's two doors, recorded: check_relevance and the one-shot under it
    (runner.run_blocking). A raising fake wouldn't show: check_relevance fails open."""
    seen = []
    monkeypatch.setattr(runner, "run_blocking",
                        lambda *a, **k: seen.append("run_blocking") or ("", None, None, True))
    monkeypatch.setattr(relevance, "check_relevance", lambda *a, **k: seen.append("check_relevance") or {
        "related": False, "reason": "different feature", "suggested_title": None})
    return seen


def test_gate_never_sends_a_teammates_device_run_to_the_model(monkeypatch):
    """Its first turn is the teammate's request: the check would put that and the
    session's title into a one-shot on this device's Claude account. The prompt
    goes on, and the runner refuses it (device_view.REFUSAL)."""
    s = _session(chat=907, origin="device-run:prod")
    seen = _spy_model(monkeypatch)
    assert relevance.gate(907, None, s["id"], LONG) is None
    assert seen == []
    s = _session(chat=908)                       # an ordinary session with history is still checked
    assert relevance.gate(908, None, s["id"], LONG)["suggest_new"] is True
    assert seen == ["check_relevance"]


# --- parsing + fail-open -----------------------------------------------------

def test_parses_plain_and_code_fenced_json():
    s = _session()
    out = relevance.check_relevance(
        s, LONG,
        run=lambda _p: '{"related": false, "reason": "different feature",'
                       ' "suggested_title": "Add CSV Export"}')
    assert out == {"related": False, "reason": "different feature",
                   "suggested_title": "Add CSV Export"}
    out = relevance.check_relevance(
        s, LONG,
        run=lambda _p: '```json\n{"related": false, "reason": "new work",'
                       ' "suggested_title": null}\n```')
    assert out["related"] is False and out["suggested_title"] is None


def test_every_model_call_failure_fails_open(monkeypatch):
    s = _session()
    assert relevance.check_relevance(s, LONG, run=lambda _p: "garbage") \
        == {"related": True, "reason": "", "suggested_title": None}
    assert relevance.check_relevance(s, LONG, run=lambda _p: '{"reason": "hmm"}')["related"] is True   # no key
    assert relevance.check_relevance(s, LONG, run=lambda _p: "")["related"] is True

    def boom(_p):
        raise RuntimeError("subprocess died")
    assert relevance.check_relevance(s, LONG, run=boom)["related"] is True
    # run_blocking reports a timeout or a nonzero exit as data: (text, None, None, is_error=True).
    monkeypatch.setattr(runner, "run_blocking",
                        lambda *a, **k: ("⏱️ Timed out after 0 min.", None, None, True))
    assert relevance.check_relevance(s, LONG)["related"] is True


# --- the /local/run hold ------------------------------------------------------

def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def _no_jobs(monkeypatch):
    """start_streaming_job must not be reached for a held prompt."""
    started = []

    def fake(*a, **k):
        started.append(k)
        return type("J", (), {"id": "job1", "store_session_id": k.get("session_id")})()

    monkeypatch.setattr(runner, "start_streaming_job", fake)
    return started


def test_unrelated_prompt_is_held_and_starts_no_job(monkeypatch):
    s = _session(chat=902)
    started = _no_jobs(monkeypatch)
    monkeypatch.setattr(relevance, "check_relevance", lambda *a, **k: {
        "related": False, "reason": "different feature", "suggested_title": "Add CSV Export"})
    h, box = _handler()
    h._run(902, {"prompt": LONG, "session_id": s["id"]})
    assert box["obj"] == {"suggest_new": True, "reason": "different feature",
                          "suggested_title": "Add CSV Export"}
    assert started == []


def test_force_or_a_short_prompt_skips_the_check_and_a_related_prompt_runs(monkeypatch):
    s = _session(chat=903)
    started = _no_jobs(monkeypatch)
    monkeypatch.setattr(relevance, "check_relevance",
                        lambda *a, **k: (_ for _ in ()).throw(
                            AssertionError("force and short prompts must not call the model")))
    h, box = _handler()
    h._run(903, {"prompt": LONG, "session_id": s["id"], "force": True})
    assert box["obj"]["job_id"] == "job1" and len(started) == 1
    h._run(903, {"prompt": "fix that", "session_id": s["id"]})
    assert box["obj"]["job_id"] == "job1" and len(started) == 2
    monkeypatch.setattr(relevance, "check_relevance", lambda *a, **k: {
        "related": True, "reason": "", "suggested_title": None})
    h._run(903, {"prompt": LONG, "session_id": s["id"]})
    assert box["obj"]["job_id"] == "job1" and len(started) == 3


def test_the_check_is_left_out_of_the_run_calls_time(monkeypatch):
    """A check is a model call (4 s on 2026-11-24, Sentry MYSTICAL-P), long by design
    like the routes reports.UNTIMED skips: POST /local/run is timed without it."""
    s = _session(chat=907)
    _no_jobs(monkeypatch)
    monkeypatch.setattr(relevance, "check_relevance", lambda *a, **k: time.sleep(0.3) or {
        "related": True, "reason": "", "suggested_title": None})
    h, _box = _handler()
    h._t0 = t0 = time.monotonic()            # what parse_request sets, the request's start
    h._run(907, {"prompt": LONG, "session_id": s["id"]})
    assert 0.3 <= h._t0 - t0 <= time.monotonic() - t0       # the start moved on by the check, and no further than now


def test_session_shows_as_checking_while_the_check_runs(monkeypatch):
    """No job exists for the ~10s a check takes, so without the checking state the
    session drops out of every "active sessions" list until it's approved."""
    s = _session(chat=906)
    _no_jobs(monkeypatch)
    mid: dict = {}

    def fake_check(*a, **k):
        mid.update(runner._build_status(bridge_running=[], awaiting=[], jobs=[],
                                        external=[], native_snap={}))
        return {"related": True, "reason": "", "suggested_title": None}

    monkeypatch.setattr(relevance, "check_relevance", fake_check)
    h, _box = _handler()
    h._run(906, {"prompt": LONG, "session_id": s["id"]})
    assert mid[s["id"]]["state"] == "checking"
    assert s["id"] not in relevance.checking_ids()      # cleared once it's done


def test_pick_once_leaves_the_sessions_saved_picks_alone(monkeypatch):
    s = _session(chat=907)
    _no_jobs(monkeypatch)
    h, box = _handler()
    body = {"prompt": "fix that", "session_id": s["id"], "model": "opus",
            "permission_mode": "plan", "effort": "high"}
    h._run(907, {**body, "pick_once": True})
    got = store.get_session(s["id"])
    assert (got["model"], got["permission_mode"], got["effort"]) == (
        s["model"], s["permission_mode"], s["effort"])
    h._run(907, body)
    got = store.get_session(s["id"])
    assert got["permission_mode"] == "plan" and got["effort"] == "high" and got["model"]
