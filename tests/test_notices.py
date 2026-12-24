"""bridge/notices.py — the feed every surface reads, its prefs, and the
Telegram routing (docs/superpowers/specs/notifications.md)."""

import time
from contextlib import closing
from datetime import datetime

import pytest

from bridge import config, notices, store


@pytest.fixture(autouse=True)
def _clean_feed(monkeypatch):
    store.init()
    with closing(store._connect()) as c:
        c.execute("DELETE FROM notices")
    store.set_setting("notify_prefs", None)
    monkeypatch.setattr(notices, "_last_seen", float("-inf"))
    monkeypatch.setattr(config, "NOTIFY_ENABLE", True)
    yield
    store.set_setting("notify_prefs", None)   # the next module on this worker starts from the defaults


# --- the feed ---------------------------------------------------------------

def test_emit_feed_newest_first_and_mark_read():
    a = notices.emit("done", "s1", title="First", body="ok", meta={"elapsed": 12})
    b = notices.emit("pr_failing", "pr:o/r:x", title="#9 · x", body="lint")
    rows = notices.feed()
    assert [r["id"] for r in rows] == [b, a]
    assert rows[1]["meta"] == {"elapsed": 12}
    assert rows[1]["group"] == "done" and rows[1]["tier"] == "news" and rows[1]["source"] == "session"
    assert rows[0]["verb"] == "CHECKS FAILING" and rows[0]["source"] == "pr"
    assert rows[0]["read"] is False
    assert notices.mark_read([a]) == 1
    assert {r["id"]: r["read"] for r in notices.feed()} == {a: True, b: False}
    assert notices.mark_read(None) == 1
    assert all(r["read"] for r in notices.feed())


def test_feed_fills_session_title_and_rivendell_verbs_follow_job_kind():
    s = store.create_session(555, "/repo", origin="dashboard")
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET title=? WHERE id=?", ("Fix the weather chip", s["id"]))
    notices.emit("failed", s["id"], body="Out of context")
    row = notices.feed()[0]
    assert row["title"] == "Fix the weather chip"
    assert row["meta"]["project"] == "/repo"
    notices.emit("rv_done", "rv:i:1", title="PR #212", meta={"job_kind": "review"})
    notices.emit("rv_done", "rv:i:2", title="Task 6", meta={"job_kind": "impl"})
    notices.emit("rv_done", "rv:i:3", title="Changelog", meta={"job_kind": "changelog"})
    notices.emit("rv_done", "rv:i:4", title="#87", meta={"job_kind": "conflict"})
    assert [r["verb"] for r in notices.feed()][:4] == ["RESOLVED", "DONE", "IMPLEMENTED", "REVIEWED"]


def test_emit_unknown_kind_is_refused_and_never_raises(monkeypatch):
    assert notices.emit("nonsense", "s1", title="x") is None
    assert notices.feed() == []

    def boom(*a, **k):
        raise RuntimeError("disk full")
    monkeypatch.setattr(store, "add_notice", boom)
    assert notices.emit("done", "s1", title="x") is None              # never raises


# --- prefs --------------------------------------------------------------------

def test_prefs_defaults_and_patch():
    p = notices.prefs()
    assert p["events"]["done"] == {"pop": True, "sound": "chime", "tg": "away"}
    assert p["events"]["account"]["tg"] == "always"
    assert p["quiet"] == {"on": False, "from": "22:00", "to": "09:00", "needs": True}
    assert p["away_min"] == 5
    p = notices.set_prefs({"events": {"done": {"tg": "always"}}, "quiet": {"on": True}})
    assert p["events"]["done"]["tg"] == "always" and p["quiet"]["on"] is True
    assert notices.prefs()["events"]["done"]["tg"] == "always"
    # A value outside the allowed set, an unknown group and a bad time are ignored.
    p = notices.set_prefs({"events": {"done": {"tg": "loud", "sound": "gong"}, "nope": {"pop": True}},
                           "quiet": {"from": "25:99"}, "away_min": -3})
    assert p["events"]["done"]["tg"] == "always" and p["events"]["done"]["sound"] == "chime"
    assert "nope" not in p["events"] and p["quiet"]["from"] == "22:00" and p["away_min"] == 5


# --- routing --------------------------------------------------------------------

def test_telegram_ok_matrix(monkeypatch):
    notices.set_prefs({"events": {"done": {"tg": "off"}, "failed": {"tg": "always"},
                                  "parked": {"tg": "away"}}})
    assert notices.telegram_ok("done") is False
    assert notices.telegram_ok("failed") is True
    notices.seen(time.time())                      # someone is at a dashboard
    assert notices.telegram_ok("parked") is False
    notices.seen(time.time() - 6 * 60)             # an older report never moves it back
    assert notices.telegram_ok("parked") is False
    monkeypatch.setattr(notices, "_last_seen", time.time() - 6 * 60)
    assert notices.telegram_ok("parked") is True   # nobody clicked for 6 min > 5
    # Quiet hours hold everything but NEEDS YOU, unless that is turned off too.
    monkeypatch.setattr(notices, "quiet", lambda now=None, p=None: True)
    notices.set_prefs({"events": {"ask": {"tg": "always"}}})
    assert notices.telegram_ok("approve") is True and notices.telegram_ok("failed") is False
    notices.set_prefs({"quiet": {"needs": False}})
    assert notices.telegram_ok("approve") is False
    monkeypatch.setattr(config, "NOTIFY_ENABLE", False)
    assert notices.telegram_ok("failed") is False
    assert notices.telegram_ok("nonsense") is False


def test_quiet_spans_midnight():
    notices.set_prefs({"quiet": {"on": True, "from": "22:00", "to": "09:00"}})
    at = lambda h, m: datetime(2026, 10, 16, h, m)  # noqa: E731
    assert notices.quiet(at(23, 30)) is True
    assert notices.quiet(at(8, 59)) is True
    assert notices.quiet(at(9, 0)) is False
    assert notices.quiet(at(14, 0)) is False
    notices.set_prefs({"quiet": {"from": "13:00", "to": "15:00"}})
    assert notices.quiet(at(14, 0)) is True and notices.quiet(at(23, 30)) is False
    notices.set_prefs({"quiet": {"on": False}})
    assert notices.quiet(at(14, 0)) is False


# --- NEEDS YOU ----------------------------------------------------------------------

def test_needs_from_status_offers_and_login(monkeypatch):
    from bridge import rivendell, runner
    monkeypatch.setattr(runner, "_auth_dead", {2: {"sid": "s3"}})
    monkeypatch.setattr(rivendell, "queue", lambda: {"prod": [
        {"key": "impl:r1", "request_id": "r1", "kind": "impl", "offered": True,
         "label": "Sentry critical", "slug": "o/r", "created_at": 100.0, "link": "https://rv/x"},
        {"key": "review:r2", "request_id": "r2", "kind": "review", "offered": False,
         "label": "PR #9", "slug": "o/r", "created_at": 101.0, "link": None}]})
    notices.emit("approve", "s1", body="Bash: rm -rf old", meta={"job_id": "j1"})
    notices.emit("login", "s3", body="Account 2", meta={"slot": 2})
    notices.emit("login", "s4", body="Account 2", meta={"slot": 2})
    notices.emit("resumed", "s4", body="Signed in")          # superseded: no longer needs you
    status = {"s1": {"state": "awaiting", "kind": "permission", "label": "Bash"},
              "s2": {"state": "awaiting", "kind": "question", "label": "pick a name?"},
              "s5": {"state": "working", "kind": None, "label": None}}
    got = {n["subject"]: n for n in notices.needs(status)}
    assert set(got) == {"s1", "s2", "s3", "rv:prod:r1"}
    assert got["s1"]["kind"] == "approve" and got["s1"]["body"] == "Bash: rm -rf old"
    assert got["s1"]["meta"]["job_id"] == "j1" and got["s1"]["verb"] == "APPROVE"
    assert got["s2"]["kind"] == "question" and got["s2"]["body"] == "pick a name?"
    assert got["s3"]["kind"] == "login" and got["s3"]["verb"] == "SIGN IN"
    rv = got["rv:prod:r1"]
    assert rv["kind"] == "rv_offer" and rv["session_id"] is None
    assert rv["meta"] == {"instance_id": "prod", "instance": "prod", "key": "impl:r1",
                          "link": "https://rv/x", "job_kind": "impl"}

    def boom():
        raise RuntimeError("worker gone")
    monkeypatch.setattr(rivendell, "queue", boom)                      # a dead worker costs only its rows
    assert {n["subject"] for n in notices.needs(status)} == {"s1", "s2", "s3"}


def test_the_newest_card_still_waiting_speaks_for_its_session(monkeypatch):
    from bridge import runner
    job = runner.Job("j-two", 555)
    monkeypatch.setitem(runner._jobs, "j-two", job)
    for rid in ("r1", "r2"):
        job.add_pending({"request_id": rid, "kind": "permission", "tool_name": "Bash", "summary": rid, "input": {}})
        notices.emit("approve", "s-two", title="t", body=f"card {rid}", meta={"job_id": "j-two", "request_id": rid})
    status = {"s-two": {"state": "awaiting", "kind": "permission"}}
    row = lambda: [(n["body"], n["meta"]["request_id"]) for n in notices.needs(status) if n["subject"] == "s-two"]  # noqa: E731
    assert row() == [("card r2", "r2")]
    job.pending = [p for p in job.pending if p["request_id"] != "r2"]
    assert row() == [("card r1", "r1")]        # r2 was answered first: r1 is what waits
    job.pending = []
    assert row() == [("card r2", "r2")]        # nothing to go by: the newest, as before


# --- emitters: sessions, limits, logins, MOVE -----------------------------------

@pytest.fixture
def sent(monkeypatch):
    from bridge import runner
    box = []
    monkeypatch.setattr(runner, "send", lambda chat, text, kb=None, **k: box.append(text))
    notices.set_prefs({"events": {g: {"tg": "always"} for g in notices.DEFAULTS}})
    return box


def _sess(origin="dashboard"):
    s = store.create_session(555, "/repo", origin=origin)
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET title=? WHERE id=?", ("Invoices", s["id"]))
    return s["id"]


def test_turn_error_emits_failed_with_outcome(monkeypatch, sent):
    from bridge import runner
    sid = _sess()
    monkeypatch.setattr(store, "last_turn", lambda s: {"status": "error", "elapsed": 760, "outcome": {
        "code": "context", "label": "OUT OF CONTEXT",
        "detail": "The conversation outgrew the window. Start a fresh session."}})
    runner.notify_turn_done(555, sid, True)
    row = notices.feed()[0]
    assert (row["kind"], row["subject"], row["title"]) == ("failed", sid, "Invoices")
    assert row["body"] == "Out of context: The conversation outgrew the window. Start a fresh session."
    assert row["meta"]["elapsed"] == 760
    assert sent and "hit an error" in sent[0] and sent[0].endswith(row["body"])   # Telegram hears why too


def test_turn_done_emits_done_with_closing_line(monkeypatch, sent):
    from bridge import runner
    sid = _sess()
    monkeypatch.setattr(store, "last_turn", lambda s: {"status": "done", "elapsed": 252, "outcome": None})
    runner.notify_turn_done(555, sid, False, body="\n  All green — both shots attached.\nMore detail")
    row = notices.feed()[0]
    assert (row["kind"], row["body"], row["meta"]["elapsed"]) == ("done", "All green — both shots attached.", 252)
    runner.notify_turn_done(555, sid, False, body="> [!IMPORTANT]\n> - Press ⟳ on the right rail.\n\nThe box is built.\nMore")
    assert notices.feed()[0]["body"] == "The box is built."           # the answer under the to-do box
    sent.clear()
    notices.set_prefs({"events": {"done": {"tg": "off"}}})
    runner.notify_turn_done(555, sid, False, body="ok")
    assert sent == [] and notices.feed()[0]["body"] == "ok"           # tg off: the row, no send
    notices.set_prefs({"events": {"done": {"tg": "always"}}})
    n = len(notices.feed())
    runner.notify_turn_done(555, _sess(origin="rivendell:prod"), False, body="step 3 done")
    assert len(notices.feed()) == n and sent == []                    # a plugin session emits nothing


def test_a_ticket_turn_line_is_its_to_do(monkeypatch, sent):
    from bridge import runner
    sid = _sess(origin="ticket")                     # nobody reads a ticket session: its to-do is the news
    monkeypatch.setattr(store, "last_turn", lambda s: {"status": "done", "elapsed": 9, "outcome": None})
    runner.notify_turn_done(555, sid, False, body="> [!IMPORTANT]\n> - Decide the sign-in rule.\n> - Say go.\n\nTicket 13 is done.")
    assert notices.feed()[0]["body"] == "To do: Decide the sign-in rule. (+1 more)"
    assert sent and sent[0].endswith("\nTo do: Decide the sign-in rule. (+1 more)")   # Telegram hears it too
    runner.notify_turn_done(555, sid, False, body="Ticket 14 is done.")
    assert notices.feed()[0]["body"] == "Ticket 14 is done." and "\n" not in sent[-1]


def test_awaiting_emits_approve_with_summary(sent):
    from bridge import runner
    sid = _sess()
    runner.notify_awaiting(555, sid, "permission", body="Bash: rm -rf old", job_id="j1", request_id="r1")
    runner.notify_awaiting(555, sid, "question", body="Keep 344px?", job_id="j1", request_id="r2")
    q, a = notices.feed()
    assert (a["kind"], a["body"], a["meta"]) == ("approve", "Bash: rm -rf old", {"job_id": "j1", "request_id": "r1", "project": "/repo", "session_id": sid})
    assert q["meta"]["request_id"] == "r2"
    assert (q["kind"], q["body"]) == ("question", "Keep 344px?")


def test_move_finish_emits():
    from bridge import movejob
    j = movejob.Job("export", "→ ~/out.move")
    j.finish("done")
    k = movejob.Job("import", "← ~/in.move")
    k.finish("failed", "bad archive")
    c = movejob.Job("export", "→ ~/x.move")
    c.finish("cancelled")
    rows = notices.feed()
    assert [(r["kind"], r["title"], r["body"]) for r in rows] == [
        ("move_failed", "← ~/in.move", "bad archive"), ("move_done", "→ ~/out.move", "")]


def test_group_default_routes():
    """What the bridge got past itself, a device run's end (bridge/device_side.py) and
    Mystical's own updates stay in the bell; a meeting brief and a teammate's share are
    wanted at once, so they reach Telegram even with a dashboard open."""
    ev = notices.prefs()["events"]
    assert ev["resumed"] == {"pop": False, "sound": "none", "tg": "off"}
    assert ev["updates"]["tg"] == "off" and notices.CATALOG["updated"] == notices.CATALOG["coming"]
    assert notices.CATALOG["rv_ended"] == notices.CATALOG["rv_started"]
    notices.emit("rv_ended", "rv:prod:r1", title="run ended", meta={"job_kind": "device-run"})
    assert notices.feed()[0]["verb"] == "ENDED"
    notices.seen(time.time() - 3600)                                   # away for an hour
    for kind in ("resumed", "retrying", "waiting", "rv_link_back", "rv_ended", "updated"):
        assert notices.telegram_ok(kind) is False, kind
    assert notices.telegram_ok("parked") is True       # a usage-limit pause still reaches you
    notices.seen(time.time())                          # someone is at a dashboard right now
    assert notices.telegram_ok("rv_brief") is True and notices.telegram_ok("team_in") is True
    assert notices.telegram_ok("rv_done") is False and notices.telegram_ok("done") is False
    notices.set_prefs({"events": {"team": {"tg": "away"}, "rv_brief": {"tg": "off"}}})
    assert notices.telegram_ok("team_in") is False and notices.telegram_ok("rv_brief") is False


def test_an_asks_own_failed_and_parked_knock_once(monkeypatch, sent):
    from bridge import runner
    monkeypatch.setattr(runner, "_auth_dead", {})
    monkeypatch.setattr(store, "last_turn", lambda s: {"status": "error", "elapsed": 3, "outcome": {
        "code": "auth", "label": "COULD NOT START", "detail": "Check ACCOUNTS."}})
    sid = _sess()
    runner._auth_stop(555, sid, 2)                     # SIGN IN knocks
    runner.notify_turn_done(555, sid, True)             # the same dead turn ending
    assert len(sent) == 1 and "login has expired" in sent[0]
    assert (notices.feed()[0]["kind"], notices.feed()[0]["meta"]["quiet"]) == ("failed", True)
    parked = _sess()
    notices.emit("limit_choice", parked, body="Switch or wait")
    runner._notify(555, "⏳ paused", kind="parked", sid=parked, body="resumes 19:00")
    assert len(sent) == 1 and notices.feed()[0]["meta"]["quiet"] is True
    runner.notify_turn_done(555, _sess(), True)         # another session's failure still knocks
    assert len(sent) == 2 and "quiet" not in notices.feed()[0]["meta"]


def test_account_needs_outlive_their_own_failed_and_parked(monkeypatch):
    from bridge import runner
    monkeypatch.setattr(runner, "_auth_dead", {2: {"sid": "s1"}})
    notices.emit("login", "s1", body="Account 2", meta={"slot": 2})
    notices.emit("failed", "s1", body="Could not start")        # the same dead turn ending
    notices.emit("limit_choice", "s2", body="Switch or wait")
    notices.emit("parked", "s2", body="resumes 19:00")           # the park behind the card
    parked = {"s2": {"state": "parked", "kind": "limit"}}
    assert sorted(n["kind"] for n in notices.needs(parked)) == ["limit_choice", "login"]
    # Running again (a prompt sent by hand) answers it too.
    assert [n["kind"] for n in notices.needs({**parked, "s1": {"state": "working"}})] == ["limit_choice"]
    notices.emit("credits", "s3", body="Its login needs extra-usage credits.")
    assert "credits" in [n["kind"] for n in notices.needs({"s3": {"state": "credits"}})]
    assert "credits" not in [n["kind"] for n in notices.needs({})]   # a new turn, or left


# --- emitters: Rivendell and PRs ------------------------------------------------

def _rv(monkeypatch):
    from bridge import rivendell
    monkeypatch.setattr(rivendell.Worker, "_ack", lambda self, key, state: None)
    w = rivendell.Worker({"id": "prod", "name": "production", "enable": True,
                          "api_url": "http://api.example:3001", "token": "rvd_t", "ws_url": "",
                          "model": "opus", "workdir": "", "review_timeout": 3600,
                          "impl_timeout": 10800})
    monkeypatch.setattr(w, "_deliver_telegram", lambda *a: None)
    return w


def test_rivendell_offer_held_accept_and_reject(monkeypatch):
    w = _rv(monkeypatch)
    w._enqueue("impl", "r1", "acme/app", offered=True)
    w._notify_queued("impl:r1")
    row = notices.feed()[0]
    assert (row["kind"], row["subject"], row["title"]) == ("rv_offer", "rv:prod:r1", "acme/app")
    assert row["meta"]["key"] == "impl:r1" and row["meta"]["instance_id"] == "prod"
    assert row["meta"]["job_kind"] == "impl" and "teammate" in row["body"]
    monkeypatch.setattr(w, "_run_accepted", lambda item: None)
    monkeypatch.setattr(w, "_do_reject", lambda item: None)
    w._enqueue("review", "r2", "acme/app")
    w._notify_queued("review:r2")
    w.accept("review:r2")
    w._enqueue("review", "r3", "acme/app")
    w.reject("review:r3")
    assert [(r["kind"], r["subject"]) for r in notices.feed()][:3] == [
        ("rv_dismissed", "rv:prod:r3"), ("rv_started", "rv:prod:r2"), ("rv_held", "rv:prod:r2")]


def test_rivendell_link_break_and_back(monkeypatch):
    w = _rv(monkeypatch)
    w.status, w.status_detail, w.down_since = "auth_error", "4401", time.time() - 60
    w._alert_broken()
    w.alert_at = time.time()
    w._recovered()
    w._recovered()                           # proving itself again is not a second "back"
    rows = notices.feed()
    assert [(r["kind"], r["subject"]) for r in rows] == [
        ("rv_link_back", "rv-link:prod"), ("rv_link", "rv-link:prod")]
    assert rows[1]["title"] == "production" and "refused this bridge's token" in rows[1]["body"]


def test_rivendell_done_with_and_without_session(monkeypatch):
    from bridge import rivendell
    w = _rv(monkeypatch)
    s = store.create_session(555, "/repo", origin="rivendell:prod")
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET title=?, ref=? WHERE id=?", ("Review PR #212", "prod:r9", s["id"]))
    monkeypatch.setattr(rivendell, "_result_view", lambda sid, checks=True: {
        "pr": {"number": 212, "url": "https://gh/pr/212"}, "wall_s": 420})
    w._ping_done("r9", True, "Approved with 2 comments.\nDetails…", kind_path="review-requests")
    row = notices.feed()[0]
    assert (row["kind"], row["verb"], row["title"], row["body"]) == (
        "rv_done", "REVIEWED", "Review PR #212", "Approved with 2 comments.")
    assert row["meta"]["pr_url"] == "https://gh/pr/212" and row["meta"]["session_id"] == s["id"]
    w._ping_done("abcdef123456", False, "prompt fetch failed: 500\ntrace", kind_path="implementation-requests")
    row = notices.feed()[0]                                            # no session: still a row
    assert (row["kind"], row["subject"]) == ("rv_failed", "rv:prod:abcdef123456")
    assert (row["title"], row["body"]) == ("Rivendell job abcdef12", "prompt fetch failed: 500")
    # A question emits for its session.
    monkeypatch.setattr(rivendell, "_send_question", lambda *a: None)

    class Job:
        id, store_session_id, started = "j7", s["id"], time.time()
    assert rivendell.ping_question(Job, "req1", [{"question": "Ship it?", "options": []}]) is True
    row = notices.feed()[0]
    assert (row["kind"], row["subject"], row["body"], row["meta"]["job_id"], row["meta"]["request_id"]) == (
        "question", s["id"], "Ship it?", "j7", "req1")


def test_pr_fresh_ping_emits(monkeypatch):
    from bridge import prstatus
    monkeypatch.setattr(prstatus, "_spawn", lambda fn, *a: None)
    store.set_setting("pr_pinged:o/r:feat/x", None)
    pr = {"state": "OPEN", "sha": "abc", "number": 208, "title": "Device runs", "head": "feat/x",
          "url": "https://gh/pr/208", "review": None, "failed": 2, "running": 0,
          "checks": [{"name": "e2e", "state": "fail"}, {"name": "lint", "state": "fail"},
                     {"name": "unit", "state": "pass"}]}
    prstatus._pings("/repo", "o/r", "feat/x", pr, "s1")
    prstatus._pings("/repo", "o/r", "feat/x", pr, "s1")       # the same red commit: once
    rows = notices.feed()
    assert [(r["kind"], r["subject"], r["title"], r["body"]) for r in rows] == [
        ("pr_failing", "pr:o/r:feat/x", "#208 · Device runs", "2 of 3 failed: e2e, lint")]
    assert rows[0]["meta"] == {"url": "https://gh/pr/208", "number": 208}


def test_needs_carry_project_and_instance_name(monkeypatch):
    from bridge import rivendell, rivendell_instances
    sid = _sess()
    monkeypatch.setattr(rivendell, "queue", lambda: {"prod": [
        {"key": "impl:r1", "request_id": "r1", "kind": "impl", "offered": True, "label": "x",
         "slug": "o/r", "created_at": 1.0, "link": None}]})
    monkeypatch.setattr(rivendell_instances, "instances", lambda: [{"id": "prod", "name": "production"}])
    got = {n["kind"]: n for n in notices.needs({sid: {"state": "awaiting", "kind": "permission", "label": "Bash"}})}
    assert got["approve"]["title"] == "Invoices" and got["approve"]["meta"]["project"] == "/repo"
    assert got["rv_offer"]["meta"]["instance"] == "production"


# --- review fixes: needs that answer themselves, the weekly report, limits ------

def test_sign_in_clears_every_login_need_on_that_slot(monkeypatch, sent):
    from bridge import runner
    monkeypatch.setattr(runner, "_auth_dead", {})
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: object())
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    a, b = _sess(), _sess()
    for sid in (a, b):
        store.set_claude_session_id(sid, "c-" + sid)
        runner._auth_stop(555, sid, 2)          # one dead login, two stopped sessions
    assert sorted(n["subject"] for n in notices.needs({})) == sorted([a, b])
    assert runner.resume_after_login(2) is True  # resumes b, the one it kept
    assert notices.needs({}) == []               # a's SIGN IN went with the slot's
    runner._auth_stop(555, _sess(), 3, reply=True)   # from a Telegram reply: still carries its slot
    assert (notices.feed()[0]["kind"], notices.feed()[0]["meta"]["slot"]) == ("login", 3)
    assert notices.needs({})[0]["meta"]["slot"] == 3


def test_wait_answers_the_limit_card(monkeypatch):
    notices.emit("limit_choice", "s1", body="Usage limit reached.", meta={"rungs": [{"slot": 2, "label": "account 2"}]})
    notices.emit("parked", "s1", body="resumes ~19:00")
    st = {"s1": {"state": "parked", "kind": "limit", "label": "usage limit"}}
    assert [n["kind"] for n in notices.needs(st)] == ["limit_choice"]
    notices.emit("waiting", "s1", body="You chose to wait for the usage limit to reset.")
    assert notices.needs(st) == []
    assert notices.feed()[0]["verb"] == "WAITING"
    notices.emit("limit_choice", "s2", body="Usage limit reached.")
    assert notices.needs({}) == [] and notices.needs({"s2": {"state": "working"}}) == []   # no longer parked
    # Telegram's wait tap writes the same row.
    from bridge import dispatch
    sid = _sess()
    monkeypatch.setattr(dispatch, "answer_cb", lambda *a, **k: None)
    monkeypatch.setattr(dispatch, "edit", lambda *a, **k: None)
    dispatch._fallback_callback({"id": "cb1"}, 555, 7, f"fb:w:{sid}")
    assert (notices.feed()[0]["kind"], notices.feed()[0]["subject"]) == ("waiting", sid)


def test_weekly_waits_out_quiet_hours(monkeypatch):
    from bridge import report
    import bridge.telegram as tg
    sent = []
    monkeypatch.setattr(tg, "send", lambda chat, text, *a, **k: sent.append(text))
    monkeypatch.setattr(report, "render", lambda w: "the report")
    monkeypatch.setattr(report, "weekly", lambda chat, back=1: {})
    monkeypatch.setattr(report, "pending_week", lambda now, last: None if last else 1_700_000_000.0)
    store.set_setting(report._SENT_KEY, None)
    monkeypatch.setattr(notices, "quiet", lambda now=None, p=None: True)
    report._push_due()
    assert sent == [] and store.get_setting(report._SENT_KEY) is None   # held, not dropped
    monkeypatch.setattr(notices, "quiet", lambda now=None, p=None: False)
    report._push_due()
    assert sent == ["the report"] and store.get_setting(report._SENT_KEY) == str(1_700_000_000.0)
    assert [r["kind"] for r in notices.feed()] == ["weekly"]
    # With its route off it is marked sent without sending.
    sent.clear()
    store.set_setting(report._SENT_KEY, None)
    notices.set_prefs({"events": {"weekly": {"tg": "off"}}})
    report._push_due()
    assert sent == [] and store.get_setting(report._SENT_KEY) == str(1_700_000_000.0)


def test_limit_reset_row_is_written_with_telegram_off(monkeypatch):
    from bridge import limits
    monkeypatch.setattr(config, "NOTIFY_ENABLE", False)
    monkeypatch.setattr(limits, "_save_locked", lambda: None)
    monkeypatch.setattr(limits, "_arm_locked", lambda at: None)
    monkeypatch.setattr(limits, "_pending", {"s9": {"chat_id": 555, "kind": "limit", "at": 0, "tries": 1}})
    pinged = []
    limits._fire(run=lambda *a, **k: object(), notify=lambda *a, **k: pinged.append(a))
    assert [(r["kind"], r["subject"]) for r in notices.feed()] == [("resumed", "s9")]
    assert pinged == []


def test_prefs_saved_before_teammates_went_always_move_to_always():
    """A save wrote every group, so "away" for From teammates in prefs saved before
    it defaulted to "always" is the old default, not a choice. "off" was one."""
    store.set_setting("notify_prefs", '{"events": {"team": {"pop": true, "sound": "blip", "tg": "away"},'
                                      ' "done": {"tg": "off"}}}')
    p = notices.prefs()
    assert p["events"]["team"]["tg"] == "always" and p["events"]["done"]["tg"] == "off"
    store.set_setting("notify_prefs", '{"events": {"team": {"tg": "off"}}}')
    assert notices.prefs()["events"]["team"]["tg"] == "off"
    store.set_setting("notify_prefs", "{nope")                         # bad JSON reads as defaults
    assert notices.prefs()["events"]["done"]["tg"] == "away"
    store.set_setting("notify_prefs", '{"events": {"done": "x"}, "quiet": 3, "away_min": "a"}')
    p = notices.prefs()
    assert p["events"]["done"]["pop"] is True and p["quiet"]["on"] is False and p["away_min"] == 5


def test_changelog_outlives_the_week_and_the_cap():
    """The rail's changelog reads updates however old, past the feed's 200 rows;
    the week's prune spares them and only them."""
    upd = notices.emit("updated", "update:abc", title="Changelog moves to the rail", body="x")
    old = notices.emit("done", "s-old", title="old")
    with closing(store._connect()) as c:
        c.execute("UPDATE notices SET at=? WHERE id IN (?,?)", (time.time() - 30 * 86400, upd, old))
    for i in range(205):
        store.add_notice("done", f"s{i}", "t", "", {})
    coming = notices.emit("coming", "coming", title="Hi")              # the emit prunes
    assert [r["id"] for r in notices.changelog()] == [coming, upd]
    assert len(notices.feed()) == 200                                  # the feed caps at 200
    assert notices.changelog()[1]["verb"] == "UPDATED" and notices.changelog()[1]["group"] == "updates"
    with closing(store._connect()) as c:                               # the week-old row is pruned
        assert c.execute("SELECT COUNT(*) FROM notices WHERE id=?", (old,)).fetchone()[0] == 0
