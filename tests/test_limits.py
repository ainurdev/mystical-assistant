"""Unit tests for usage-limit deferred auto-resume (bridge/limits.py).
Run: `python -m pytest tests/test_limits.py`. Env is set before
importing the package so config picks it up.
"""

import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import accounts, config, limits, runner, state, store  # noqa: E402

store.init()

CHAT = 555


def _reset_limits():
    """Blank limits' module state (pending, timer, episode memory, file)."""
    with limits._lock:
        if limits._timer is not None:
            limits._timer.cancel()
        limits._timer = None
        limits._fire_at = None
        limits._pending.clear()
    limits._last_tries.clear()
    try:
        os.remove(limits._path())
    except OSError:
        pass


def _usage(percent=100, resets_at=None):
    """Patch usage.get_usage seen by limits; returns the restore closure."""
    saved = limits.usage.get_usage
    data = {"available": True,
            "five_hour": {"percent": percent, "resets_at": resets_at,
                          "severity": "normal"},
            "seven_day": None, "limits": []}
    limits.usage.get_usage = lambda _path=None: data
    return lambda: setattr(limits.usage, "get_usage", saved)


class _Rec:
    def __init__(self, job="JOB"):
        self.calls = []
        self._job = job

    def __call__(self, *a, **kw):
        self.calls.append((a, kw))
        return self._job


def _due():
    """Every park's wait is over."""
    for e in limits._pending.values():
        e["at"] = time.time()


def _check(fn, yes, no):
    for t in yes:
        assert fn(t), f"{fn.__name__} should match: {t!r}"
    for t in no:
        assert not fn(t), f"{fn.__name__} should NOT match: {t!r}"


def test_is_limit_error_and_limit_model_match_real_shapes():
    _check(limits.is_limit_error, [
        "Claude AI usage limit reached|1751234567",
        "API Error: 429 usage limit reached — try again later",
        "You've hit your usage limit · resets 3pm",
        "You've reached your usage limit",
        "You've hit your weekly limit · resets Thu 09:00",
        "You've hit your session limit · resets 9:30pm",
        "You've hit your Fable 5 limit · resets 6pm",
    ], [
        "API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited",
        "You've hit your monthly spend limit.",
        "You're out of usage credits. /model to switch models.",
        "claude exited 1",
        None,
    ])
    # Other logins can be out of a model's own cap too; never out of yours.
    assert limits.limit_model("You've hit your Fable limit · resets Nov 27 at 6am (Asia/Yerevan). "
                              "Switch to another model, or …") == "fable"
    assert limits.limit_model("You've hit your Fable 5 limit · resets 6pm") == "fable"
    assert limits.limit_model("You've hit your Opus limit · resets 6pm") == "opus"
    for shared in ("You've hit your session limit · resets 9:30pm", "You've hit your weekly limit",
                   "Claude AI usage limit reached|1751234567", None):
        assert limits.limit_model(shared) is None, shared


# 2026-09-22, verbatim: a model newer than the installed CLI. The 400 came back
# on the auto-compaction call, so it also reads as a context error.
OUTDATED = ("Prompt is too long · automatic compaction failed: API Error: 400 "
            "Claude Code 2.1.263 does not support this model; version 2.1.280 or "
            "newer is required. Run 'claude update', or update the Claude desktop "
            "app, then try again.")


def test_server_context_outdated_and_auth_errors_match_real_shapes():
    _check(limits.is_server_error, [
        "API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\"}}",
        "API Error: 529 Overloaded. This is a server-side issue, usually temporary",
        "API Error: Server error mid-response. The response above may be incomplete.",
        "Internal server error",
        "API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited",
    ], [
        "API Error: 429 usage limit reached — try again later",
        "You've hit your weekly limit · resets Thu 09:00",
        "API Error: 401 Invalid authentication credentials",
        "API Error: 400 Prompt is too long",
        None,
    ])
    _check(limits.is_connection_error, [
        # verbatim, from turns of 2026-10 to 12
        "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)",
        "API Error: Connection dropped (ECONNRESET). A VPN, firewall, or security software can cause this. "
        "Check those or switch networks, then try again.",
        "API Error: No response from API (waited 3m, then 10m on the retry). If a proxy or gateway on your network "
        "holds responses until they complete, raise API_TIMEOUT_MS or CLAUDE_STREAM_FIRST_BYTE_TIMEOUT_MS to wait longer.",
        "API Error: Your computer went to sleep mid-response. The response above may be incomplete.",
        "API Error: The response stopped arriving. The response above may be incomplete.",
        "API Error: Connection lost while your computer was asleep",
        # the rest of what the CLI can say (2.1.340)
        "API Error: No internet route — check your connection or VPN (ENETUNREACH)",
        "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)",
        "API Error: Unable to connect to API. Check your internet connection",
        "API Error: Connection error.",
        "API Error: Request timed out. Check your internet connection and proxy settings",
    ], [
        # Someone has to fix these: a retry meets the same certificate.
        "API Error: Unable to connect to API: SSL certificate has expired",
        "API Error: 529 Overloaded",
        "I fixed the connection error in the login page.",
        "claude exited 143",
        None,
    ])
    _check(limits.is_context_error, [
        "Prompt is too long",
        "API Error: 400 {\"type\":\"error\",\"error\":{\"message\":\"prompt is too long\"}}",
        "input length and `max_tokens` exceed context limit",
        "Context window exceeded",
    ], ["You've hit your weekly limit · resets Thu 09:00", "API Error: 529 Overloaded", None])
    _check(limits.is_outdated_error, [OUTDATED], [
        "Prompt is too long",
        # Only a warning: on 2026-09-02 it was the whole stderr of a turn that
        # died of something else.
        '[claude-code:unrecognized_model] {"model":"claude-fable-5-1"}',
        None,
    ])
    _check(limits.is_auth_error, [
        "Failed to authenticate: OAuth session expired and could not be refreshed",
        "API Error: 401 {\"type\":\"error\",\"error\":{\"type\":\"authentication_error\"}}",
        "Invalid API key · Please run /login",
        "OAuth token revoked",
    ], ["You've hit your weekly limit · resets Thu 09:00", "prompt is too long", "claude exited 1", None])


def _job(name, result=None, error_msg=None):
    """An error job of a fresh session `name`, as the runner hands it to _maybe_auto_resume."""
    s = store.create_session(CHAT, name, cwd="/tmp/" + name)
    store.set_claude_session_id(s["id"], "c-" + name)
    job = runner.Job("j-" + name, CHAT, s["id"])
    job.status = "error"
    if result is not None:
        job.result = result
    if error_msg is not None:
        job.error_msg = error_msg
    return s, job


def test_runner_outdated_cli_says_update_not_compact(monkeypatch):
    """Compacting is the very call the API rejected, so the context advice
    ("run /compact") fails the same way. No resume either: the same CLI would
    be rejected again. And no ping of its own: the turn's FAILED carries the
    advice (outcomes.py), so Telegram doesn't hear it twice."""
    from bridge import outcomes
    _s, job = _job("old", result=OUTDATED)
    notes = []
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: notes.append(text))
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    assert runner._maybe_auto_resume(job, "/tmp/old", "opus", None) is False
    assert notes == []
    out = outcomes.outcome({"status": "error", "elapsed": 9}, {
        "errors": [], "has_text": False, "stopped": False, "has_result": True,
        "result_empty": False, "result_text": OUTDATED})
    assert out["code"] == "outdated" and "Update Claude Code" in out["detail"]
    assert "compact" not in out["detail"]


def test_defer_server_walks_the_backoff_ladder():
    """First retry is instant, then 1/5/10/15/30 min; a 7th gives up, and a
    completed turn (note_ok) starts the next episode back at instant."""
    _reset_limits()
    run = _Rec()
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {CHAT}
    try:
        for i, wait in enumerate(limits.SERVER_BACKOFF, start=1):
            d = limits.defer_server("s-b", CHAT, "/tmp/b", model="opus")
            assert d is not None, f"attempt {i} should be allowed"
            when, attempt = d
            assert attempt == i
            assert abs(when - (time.time() + wait)) < 5, f"attempt {i} wait"
            assert limits._pending["s-b"]["kind"] == "server"
            _due()
            limits._fire(run=run, notify=_Rec())         # resume → 500 again → re-defer
        assert len(run.calls) == len(limits.SERVER_BACKOFF)
        assert limits.defer_server("s-b", CHAT, "/tmp/b") is None   # ladder exhausted
        limits.note_ok("s-b")                            # a completed turn ends the episode
        assert limits.defer_server("s-b", CHAT, "/tmp/b")[1] == 1
    finally:
        config.ALLOWED_CHAT_IDS = saved
        _reset_limits()


def test_fire_resumes_only_due_entries_and_rearms():
    """A session still inside its backoff wait is left parked, and the timer is
    re-armed for it — one late 500 can't drag another session's retry forward."""
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() - 10)   # limit already reset
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {CHAT}
    try:
        limits.defer_server("s-now", CHAT, None)                # attempt 1 → instant
        limits._last_tries["s-late"] = 1
        limits.defer_server("s-late", CHAT, None)               # attempt 2 → +60s
        run, notify = _Rec(), _Rec()
        limits._fire(run=run, notify=notify)
        assert [kw["session_id"] for _a, kw in run.calls] == ["s-now"]
        assert run.calls[0][0][1] == limits.SERVER_NUDGE        # server nudge, not limit
        assert notify.calls == []                               # announced at defer time
        assert list(limits._pending) == ["s-late"]
        assert limits._timer is not None
        assert abs(limits._fire_at - limits._pending["s-late"]["at"]) < 1
    finally:
        config.ALLOWED_CHAT_IDS = saved
        restore()
        _reset_limits()


def test_with_no_network_every_park_waits_for_it_and_no_try_is_spent(monkeypatch):
    """2026-10-22: with the network down, four chats each died six times in under an hour, five
    resumes in a row, and then sat stopped until someone came back an hour later."""
    import socket
    _reset_limits()
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", {CHAT})
    restore = _usage(percent=42)
    lookups = []

    def down(host, *a, **k):
        lookups.append(host)
        raise socket.gaierror(8, "nodename nor servname provided, or not known")
    try:
        limits.defer_server("s-off", CHAT, None)
        limits.defer("s-limit", CHAT, None, reset_at=time.time() + 9000)   # its resume would die the same way
        run = _Rec()
        with monkeypatch.context() as m:
            m.setattr(socket, "getaddrinfo", down)
            for _ in range(30):                                            # half an hour of looking
                limits._fire(run=run, notify=_Rec())
                assert 50 < limits._fire_at - time.time() <= 61
            assert run.calls == [] and lookups == [limits.API_HOST] * 30
            assert limits._pending["s-off"]["tries"] == 1 and limits._pending["s-limit"]["tries"] == 1
            assert limits.parked()["s-off"]["offline"]
            m.setenv("HTTPS_PROXY", "http://127.0.0.1:3128")               # the proxy looks the name up, not this machine
            assert limits.online()
            assert not limits.parked()["s-limit"]["offline"]               # it goes on at its reset, not when the network is back
        limits._fire(run=run, notify=_Rec())                               # it is back
        # Never the one that waits for its limit: woken with every lost connection, a chat spent its
        # twelve tries and was given up two hours before its reset (2026-12-31).
        assert [kw["session_id"] for _a, kw in run.calls] == ["s-off"]
        assert limits.defer_server("s-off", CHAT, None)[1] == 2            # dies again: only that one was spent
        assert not limits.parked()["s-off"]["offline"]
    finally:
        restore()
        _reset_limits()


def test_a_reset_that_fires_while_the_bridge_stops_stays_parked(monkeypatch):
    """start_streaming_job refuses runs once the bridge is stopping, and _fire
    reads a refused run as "the user moved on" and drops the park. Left pending,
    and on disk, boot() re-arms it after the restart instead."""
    from bridge import state
    _reset_limits()
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {CHAT}
    try:
        limits.defer_server("s-stopping", CHAT, None)          # attempt 1 → due now
        # Told to stop while it looks for the network, which can take seconds.
        monkeypatch.setattr(limits, "online", lambda: monkeypatch.setattr(state, "shutting_down", True) or True)
        run = _Rec(job=None)
        limits._fire(run=run, notify=_Rec())
        assert run.calls == []
        assert "s-stopping" in limits._pending
        with open(limits._path()) as f:
            assert "s-stopping" in json.load(f)                # what boot() re-arms
    finally:
        config.ALLOWED_CHAT_IDS = saved
        _reset_limits()


def test_boot_rearms_persisted_pending_keeping_due_time_and_account():
    """Another login having room says nothing of the one a session waits for."""
    _reset_limits()
    due = time.time() + 900
    with open(limits._path(), "w") as f:
        json.dump({"s-b6": {"chat_id": CHAT, "cwd": None, "model": None,
                            "effort": None, "tries": 4, "since": time.time(),
                            "at": due, "kind": "server"},
                   "s-6": {"chat_id": CHAT, "cwd": None, "model": None, "at": due + 9000, "kind": "limit",
                           "effort": None, "tries": 1, "since": time.time(), "slot": 4},
                   "s-past": {"chat_id": CHAT, "cwd": None, "model": None, "at": time.time() - 60, "kind": "limit",
                              "effort": None, "tries": 1, "since": time.time()}}, f)
    restore = _usage(percent=42, resets_at=None)      # the default login has room
    try:
        limits.boot()
        assert abs(limits._pending["s-b6"]["at"] - due) < 1     # neither wait is pulled forward
        assert abs(limits._pending["s-6"]["at"] - due - 9000) < 1 and limits._pending["s-6"]["slot"] == 4
        assert limits._timer is not None
        assert limits._fire_at <= time.time() + 61    # the one that came due meanwhile goes shortly
    finally:
        restore()
        _reset_limits()


def test_defer_uses_reset_time_and_persists_or_probes_when_unknown():
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() + 3600)
    try:
        d = limits.defer("s-1", CHAT, "/tmp/proj", model="opus", effort="high")
        assert d is not None
        when, first = d
        assert first is True
        assert abs(when - (time.time() + 3600 + limits.RESET_BUFFER)) < 5
        assert limits._fire_at <= when and limits._timer is not None
        with open(limits._path()) as f:
            data = json.load(f)
        assert data["s-1"]["chat_id"] == CHAT and data["s-1"]["cwd"] == "/tmp/proj"
        assert data["s-1"]["model"] == "opus" and data["s-1"]["tries"] == 1
    finally:
        restore()
    restore = _usage(percent=42, resets_at=None)   # nothing reads exhausted
    try:
        when, _first = limits.defer("s-2", CHAT, None)
        assert abs(when - (time.time() + limits.RETRY_UNKNOWN)) < 5
    finally:
        restore()
        _reset_limits()


def test_fire_resumes_pending_and_clears():
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() + 3600)
    try:
        limits.defer("s-3", CHAT, "/tmp/rez", model="sonnet")
        run, notify = _Rec(), _Rec()
        saved = config.ALLOWED_CHAT_IDS
        config.ALLOWED_CHAT_IDS = {CHAT}
        _due()
        try:
            limits._fire(run=run, notify=notify)
        finally:
            config.ALLOWED_CHAT_IDS = saved
        assert len(run.calls) == 1
        a, kw = run.calls[0]
        assert a[0] == CHAT and a[1] == limits.NUDGE and a[2] == []
        assert kw == {"project": "/tmp/rez", "session_id": "s-3",
                      "model": "sonnet", "effort": None, "account_slot": None}
        assert notify.calls == []                     # bell only: the resumed turn's DONE is the news
        assert limits._pending == {} and limits._timer is None
        assert limits._last_tries.get("s-3") == 1     # episode memory survives the fire
    finally:
        restore()
        _reset_limits()


def test_redefer_counts_tries_and_gives_up():
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() + 60)
    run = _Rec()
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {CHAT}
    try:
        for i in range(1, limits.MAX_TRIES + 1):
            d = limits.defer("s-4", CHAT, None)
            assert d is not None
            assert d[1] == (i == 1)                   # only the first defer is 'first'
            _due()
            limits._fire(run=run, notify=_Rec())      # still limited → re-defer next loop
        assert limits.defer("s-4", CHAT, None) is None  # exhausted
        limits.note_ok("s-4")                          # a completed turn resets the episode
        assert limits.defer("s-4", CHAT, None)[1] is True
    finally:
        config.ALLOWED_CHAT_IDS = saved
        restore()
        _reset_limits()


def test_fire_resumes_dashboard_session_without_telegram_but_skips_an_unauthorized_owner():
    """A dashboard-only install has no ALLOWED_CHAT_IDS, so its sessions are owned
    by DASH_CHAT_ID (0 by default). _fire pops entries before the owner check, so
    gating on ALLOWED_CHAT_IDS alone didn't skip them — it silently DISCARDED
    them, and the headline resume-at-reset feature never fired at all. The gate
    still does its job: a chat id that is neither an allowed Telegram user nor
    the dashboard owner must not have turns resumed for it."""
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() + 3600)
    saved_allowed, saved_dash = config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID
    config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID = set(), 0
    try:
        limits.defer("s-dash", config.DASH_CHAT_ID, "/tmp/rez", model="opus")
        limits.defer("s-evil", 999999, None)
        _due()
        run, notify = _Rec(), _Rec()
        limits._fire(run=run, notify=notify)
        assert len(run.calls) == 1, "dashboard session was dropped, not resumed"
        assert run.calls[0][0][0] == config.DASH_CHAT_ID
        assert run.calls[0][1]["session_id"] == "s-dash"
        assert limits._pending == {}
    finally:
        config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID = saved_allowed, saved_dash
        restore()
        _reset_limits()


def test_fire_skips_busy_session_silently(monkeypatch):
    _reset_limits()
    restore = _usage(percent=100, resets_at=time.time() + 60)
    try:
        limits.defer("s-5", CHAT, None)
        run, notify = _Rec(job=None), _Rec()          # run slot busy → job None
        saved = config.ALLOWED_CHAT_IDS
        config.ALLOWED_CHAT_IDS = {CHAT}
        _due()
        try:
            limits._fire(run=run, notify=notify)
        finally:
            config.ALLOWED_CHAT_IDS = saved
        assert len(run.calls) == 1 and notify.calls == []
        assert "s-5" not in limits._last_tries        # episode closed — user moved on
        # The same while that turn only waits for its build, which another turn's start would end.
        limits.defer("s-5", CHAT, None)
        _due()
        state.acquire_run("s-5", CHAT)
        monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", {CHAT})
        limits._fire(run=run, notify=notify)
        assert len(run.calls) == 1 and "s-5" not in limits.parked()
    finally:
        state.release_run("s-5")
        restore()
        _reset_limits()


def _ladder_stub(monkeypatch, taken=None):
    """Patch runner's ladder hook; records the escalate calls it receives."""
    calls = []
    monkeypatch.setattr(runner.ladder, "escalate",
                        lambda session, chat_id, **kw: calls.append((session, chat_id, kw)) or taken)
    return calls


def test_runner_parks_a_limit_killed_turn_then_consults_the_ladder(monkeypatch):
    """The integration hook: an error job whose text is a limit message gets
    parked via limits.defer instead of the immediate crash-resume. Order matters:
    parking is the safety net, escalation is the bonus."""
    s, job = _job("lim", result="You've hit your usage limit · resets 3pm")
    deferred, notes = [], []
    calls = _ladder_stub(monkeypatch)
    monkeypatch.setattr(limits, "defer", lambda *a, **kw: deferred.append((a, kw)) or (time.time() + 60, True))
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: notes.append(text))
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    assert runner._maybe_auto_resume(job, "/tmp/lim", "opus", None) is True
    assert deferred == [((s["id"], CHAT, "/tmp/lim", "opus", None),
                         {"slot": None, "reset_at": None, "out_of": None, "default_model": None})]
    assert len(calls) == 1, "ladder was never consulted"
    assert calls[0][0]["id"] == s["id"] and calls[0][1] == CHAT and calls[0][2]["model"] == "opus"
    assert len(notes) == 1 and "usage limit" in notes[0]
    assert runner._resume_fails.get(s["id"]) is None   # cap untouched
    # No result event (CLI died printing to stderr): error_msg carries the text.
    # No model picked: the park has the one the CLI took, or a later look can't tell which login has room for it.
    _s2, job2 = _job("lim2", error_msg="Claude AI usage limit reached|1751234567")
    runner._handle_event(job2, {"type": "system", "subtype": "init", "model": "claude-fable-5-2"})
    assert runner._maybe_auto_resume(job2, "/tmp/lim2", None, None) is True
    assert len(deferred) == 2 and deferred[1][1]["default_model"] == "claude-fable-5-2"
    # A taken rung: the ladder announced the handover — saying 'paused until reset' too is a lie.
    _s3, job3 = _job("lad2", result="You've hit your usage limit · resets 3pm")
    _ladder_stub(monkeypatch, taken={"kind": "account", "slot": 2, "label": "Account 2"})
    notes.clear()
    assert runner._maybe_auto_resume(job3, "/tmp/lad2", None, None) is True
    assert notes == [], f"unexpected notification: {notes}"


def test_runner_backs_off_a_server_error_turn_never_reaching_the_ladder(monkeypatch):
    """A 500-killed turn goes on the backoff ladder, not the instant crash-resume,
    and a transient 5xx is not a quota problem — it must not spend an account.
    Ladder exhausted → no resume, so the caller reports the error normally."""
    s, job = _job("srv", result="API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\"}}")
    deferred, notes = [], []
    calls = _ladder_stub(monkeypatch)
    monkeypatch.setattr(limits, "defer_server", lambda *a, **kw: deferred.append((a, kw)) or (time.time() + 300, 3))
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: notes.append((text, kw.get("kind"))))
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    assert runner._maybe_auto_resume(job, "/tmp/srv", "opus", None) is True
    assert deferred == [((s["id"], CHAT, "/tmp/srv", "opus", None), {"slot": None})]
    assert len(notes) == 1 and "in 5 min" in notes[0][0] and "attempt 3/6" in notes[0][0]
    assert notes[0][1] == "retrying"        # bell only: the bridge retries by itself
    assert runner._resume_fails.get(s["id"]) is None   # crash cap untouched
    assert calls == []
    # A lost connection too: five resumes at once only meet the same dead network.
    s3, job3 = _job("net", result="API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)")
    assert runner._maybe_auto_resume(job3, "/tmp/net", "opus", None) is True
    assert deferred[1] == ((s3["id"], CHAT, "/tmp/net", "opus", None), {"slot": None})
    assert "Lost the connection" in notes[1][0] and "API error" not in notes[1][0] and notes[1][1] == "retrying"
    assert runner._resume_fails.get(s3["id"]) is None
    # A prompt that waited behind it has the chat now, so no retry would come: the turn says it failed.
    with monkeypatch.context() as m:
        m.setattr(runner.state, "is_running", lambda sid: True)
        assert runner._maybe_auto_resume(job3, "/tmp/net", "opus", None) is False
        assert len(deferred) == len(notes) == 2
    _s2, job2 = _job("srv2", error_msg="API Error: 529 Overloaded")
    monkeypatch.setattr(limits, "defer_server", lambda *a, **kw: None)
    assert runner._maybe_auto_resume(job2, "/tmp/srv2", None, None) is False


# --- parking is per account ---------------------------------------------------

def _usage_by_path(by_path: dict):
    """Patch the usage lookup limits reads, keyed by credentials path."""
    saved = limits.usage.get_usage
    limits.usage.get_usage = lambda p=None: by_path.get(p, {"available": False})
    return lambda: setattr(limits.usage, "get_usage", saved)


def _spent(resets_at):
    return {"available": True,
            "five_hour": {"percent": 100, "resets_at": resets_at,
                          "severity": "normal"},
            "seven_day": None, "limits": []}


def test_a_slot_two_session_waits_for_slot_twos_reset_and_resumes_on_it():
    """Parking against the default account's clock would resume far too early."""
    _reset_limits()
    soon, late = time.time() + 600, time.time() + 7200
    restore = _usage_by_path({
        accounts.credentials_path(1): _spent(soon),
        accounts.credentials_path(2): _spent(late),
    })
    try:
        at, _ = limits.defer("s-slot2", CHAT, "/tmp/s2", slot=2)
        assert abs(at - (late + limits.RESET_BUFFER)) < 2, "used the wrong account"
        limits._pending["s-slot2"]["at"] = time.time()
        rec = _Rec()
        limits._fire(run=rec, notify=lambda *a: None)
        assert rec.calls, "session was never resumed"
        assert rec.calls[0][1]["account_slot"] == 2
    finally:
        _reset_limits()
        restore()


# --- cancel(): a rung of the fallback ladder took the work instead ----------

def test_cancel_drops_a_park_persists_and_keeps_the_timer_for_the_rest():
    _reset_limits()
    assert limits.cancel("never-parked") is False
    restore = _usage(100, time.time() + 3600)
    try:
        limits.defer("s-a", CHAT, "/tmp/a")
        limits.defer("s-b", CHAT, "/tmp/b")
        assert limits.cancel("s-a") is True
        assert "s-a" not in limits._pending
        with open(limits._path()) as f:
            assert set(json.load(f)) == {"s-b"}        # a restart doesn't resurrect it
        assert limits._timer is not None, "remaining session lost its resume"
        # Taking a rung is a success, so the next limit death starts a fresh count.
        assert limits.defer("s-a", CHAT, "/tmp/a")[1] is True
    finally:
        _reset_limits()
        restore()


def test_a_completed_turn_drops_the_park():
    """You typed "continue" into a limit-parked session (or it ran on another
    login) and that turn finished: the park is stale. Left in place, the status
    map read "hit limit" on a done session until the reset, when the timer
    nudged it into a turn nobody asked for (2026-10-18)."""
    _reset_limits()
    restore = _usage(100, time.time() + 3600)
    try:
        limits.defer("s-done", CHAT, "/tmp/done")
        limits.defer("s-other", CHAT, "/tmp/other")
        assert "s-done" in limits.parked()
        limits.note_ok("s-done")
        assert "s-done" not in limits.parked(), "a finished turn is the resume the park waited for"
        assert "s-other" in limits.parked(), "only that session's park goes"
        with open(limits._path()) as f:
            assert "s-done" not in json.load(f), "and it stays gone across a restart"
        assert limits.defer("s-done", CHAT, "/tmp/done")[1] is True   # a fresh episode
    finally:
        _reset_limits()
        restore()


def test_parked_says_when_since_and_which_login_and_carries_an_offer_until_answered():
    """The chat's paused card draws a clock, a countdown and a bar from these:
    the status label alone ("resuming ~00:31") has neither a date nor a start.
    ASK: the ladder offers other logins, and the chat asks what the bell asks.
    Waiting answers it: the card stops asking and the park stays."""
    _reset_limits()
    reset = time.time() + 3600
    restore = _usage(100, reset)
    try:
        assert limits.offer("never-parked", [{"slot": 2, "label": "x"}]) is False
        assert "never-parked" not in limits.parked()
        before = time.time()
        limits.defer("s-info", CHAT, "/tmp/info", slot=1)
        p = limits.parked()["s-info"]
        assert p["kind"] == "limit" and p["slot"] == 1 and p["offer"] is None
        assert p["at"] >= reset, "the reset, plus its buffer"
        assert before <= p["since"] <= time.time()
        rungs = [{"slot": 2, "label": "Account 2 (85% left)"}]
        why = "No account in Auto-switch has room, and Account 2 (85% left) is kept out of it."
        assert limits.offer("s-info", rungs, why) is True
        assert limits.parked()["s-info"]["offer"] == rungs and limits.parked()["s-info"]["why"] == why
        with open(limits._path()) as f:
            assert json.load(f)["s-info"]["offer"] == rungs, "a restart keeps the question"
        assert limits.offer("s-info", None) is True
        assert limits.parked()["s-info"]["offer"] is None and limits.parked()["s-info"]["why"] is None
        assert "s-info" in limits.parked(), "waiting is still parked"
    finally:
        _reset_limits()
        restore()


def test_runner_stops_a_dead_login_turn_and_signing_back_in_resumes_it(monkeypatch):
    """The point of the whole thing: an expired login must not be retried — five
    resumes would re-send the same prompt to the same dead token at full price."""
    s, job = _job("auth", result="Failed to authenticate: OAuth session expired and could not be refreshed")
    started, notes = [], []
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **kw: started.append((a, kw)) or "JOB")
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: notes.append((text, kb)))
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    try:
        assert runner._maybe_auto_resume(job, "/tmp/auth", "opus", None) is False
        assert started == []                               # nothing re-sent
        assert len(notes) == 1 and "login" in notes[0][0]
        assert (notes[0][1]["inline_keyboard"][0][0]["callback_data"]
                == f"re:{accounts.DEFAULT_SLOT}")          # the button to sign in
        assert runner._resume_fails.get(s["id"]) is None   # crash cap untouched
        assert runner._auth_dead[accounts.DEFAULT_SLOT]["sid"] == s["id"]
        assert runner.resume_after_login(accounts.DEFAULT_SLOT) is True
        assert started[0][0][1] == runner.AUTH_NUDGE
        assert started[0][1]["account_slot"] == accounts.DEFAULT_SLOT   # same login, now alive
        assert runner.resume_after_login(accounts.DEFAULT_SLOT) is False   # remembered once only
    finally:
        runner._auth_dead.clear()
