"""Weekly per-project report: window math, aggregation, unknown-vs-zero tokens,
and the Monday-push due logic.
Run: python -m pytest tests/test_report.py -v"""

import itertools
import os
import sys
from contextlib import closing
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import report, store  # noqa: E402

# 2026-08-19 is a Wednesday; its week runs Mon Aug 17 00:00 → Mon Aug 24 00:00.
NOW = datetime(2026, 8, 19, 15, 0).timestamp()

_chat = itertools.count(910_000)


def _fresh_chat() -> int:
    store.init()
    return next(_chat)


def _turn(sid: str, tid: str, started: float, elapsed: int = 60,
          tokens: dict | None = None, model: str | None = None) -> None:
    store.start_turn(sid, tid, "p", None, model=model)
    store.finish_turn(tid, "done", None, elapsed)
    if tokens:
        store.set_turn_tokens(tid, tokens)
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET started=? WHERE id=?", (started, tid))


def _at(y, m, d, h=12) -> float:
    return datetime(y, m, d, h).timestamp()


# --- window math -------------------------------------------------------------

def test_week_bounds_are_monday_to_monday_local_and_back_one_is_the_completed_week():
    since, until = report.week_bounds(NOW)
    assert since == datetime(2026, 8, 17).timestamp()
    assert until == datetime(2026, 8, 24).timestamp()
    since, until = report.week_bounds(NOW, back=1)
    assert since == datetime(2026, 8, 10).timestamp()
    assert until == datetime(2026, 8, 17).timestamp()


# --- aggregation -------------------------------------------------------------

def test_weekly_groups_by_project_and_carries_tokens_models_days_hours_and_last_week():
    chat = _fresh_chat()
    a1 = store.create_session(chat, "/proj-a")["id"]
    a2 = store.create_session(chat, "/proj-a")["id"]
    b = store.create_session(chat, "/proj-b")["id"]
    _turn(a1, f"{a1}:1", _at(2026, 8, 17, 9), elapsed=100,
          tokens={"in": 10, "out": 20, "cache_w": 30, "cache_r": 40}, model="claude-opus-5")
    _turn(a2, f"{a2}:1", _at(2026, 8, 18), elapsed=50, tokens={"in": 1, "out": 2}, model=None)
    _turn(a2, f"{a2}:2", _at(2026, 8, 18, 22), elapsed=50)
    _turn(b, f"{b}:1", _at(2026, 8, 19), elapsed=30)
    _turn(a1, f"{a1}:prev", _at(2026, 8, 12), elapsed=70)      # last week: only the delta
    _turn(a1, f"{a1}:before", _at(2026, 8, 3))                 # outside both windows

    rep = report.weekly(chat, now=NOW)

    by_name = {p["project"]: p for p in rep["projects"]}
    assert by_name["/proj-a"]["sessions"] == 2
    assert by_name["/proj-a"]["turns"] == 3
    assert by_name["/proj-a"]["elapsed"] == 200
    assert by_name["/proj-b"]["turns"] == 1
    assert rep["totals"]["sessions"] == 3
    assert rep["totals"]["turns"] == 4
    assert rep["totals"]["elapsed"] == 230
    # Busiest project first — the report reads top-down.
    assert rep["projects"][0]["project"] == "/proj-a"
    # All four token counters sum; a project with no recorded tokens is unknown, not zero.
    assert by_name["/proj-a"]["tokens"] == 103
    assert by_name["/proj-b"]["tokens"] is None
    assert rep["totals"]["tokens"] == {"in": 11, "out": 22, "cache_w": 30, "cache_r": 40}
    assert by_name["/proj-a"]["models"] == ["claude-opus-5"]
    # Days bucket by local date.
    assert rep["days"] == [
        {"day": "2026-08-17", "turns": 1, "elapsed": 100},
        {"day": "2026-08-18", "turns": 2, "elapsed": 100},
        {"day": "2026-08-19", "turns": 1, "elapsed": 30},
    ]
    assert len(rep["hours"]) == 7 and all(len(r) == 24 for r in rep["hours"])
    assert rep["prev"]["turns"] == 1
    assert rep["prev"]["elapsed"] == 70


def test_weekly_folds_a_worktree_into_its_repo():
    chat = _fresh_chat()
    repo = store.create_session(chat, "/team/proj-a")["id"]
    wt = store.create_session(chat, "/.worktrees/proj-a/feat-x")["id"]
    _turn(repo, f"{repo}:1", _at(2026, 8, 17), elapsed=100, tokens={"in": 5}, model="claude-opus-5")
    _turn(wt, f"{wt}:1", _at(2026, 8, 18), elapsed=300, tokens={"in": 7}, model="claude-fable-5")

    rep = report.weekly(chat, now=NOW)

    assert [p["project"] for p in rep["projects"]] == ["/team/proj-a"]
    p = rep["projects"][0]
    assert (p["sessions"], p["turns"], p["elapsed"], p["tokens"]) == (2, 2, 400, 12)
    assert p["models"] == ["claude-fable-5", "claude-opus-5"]
    assert p["worktrees"] == [{"project": "/.worktrees/proj-a/feat-x", "branch": "feat-x",
                               "sessions": 1, "turns": 1, "elapsed": 300}]
    assert rep["totals"]["elapsed"] == 400


def test_weekly_keeps_a_worktree_whose_repo_it_cannot_tell():
    chat = _fresh_chat()
    for rel in ("/x/app", "/y/app", "/.worktrees/app/b", "/.worktrees/gone/c"):
        sid = store.create_session(chat, rel)["id"]
        _turn(sid, f"{sid}:1", _at(2026, 8, 17))     # predates token recording

    rep = report.weekly(chat, now=NOW)

    # two repos called "app", and a repo with no turns this week: no guessing
    assert {p["project"] for p in rep["projects"]} == {"/x/app", "/y/app", "/.worktrees/app/b", "/.worktrees/gone/c"}
    assert all(p["worktrees"] == [] for p in rep["projects"])
    assert rep["totals"]["tokens"] is None            # unknown is None, not zero


def test_week_by_hour_counts_turns_per_weekday_and_hour():
    chat, other = _fresh_chat(), _fresh_chat()
    sid = store.create_session(chat, "/proj")["id"]
    osid = store.create_session(other, "/proj")["id"]
    _turn(sid, f"{sid}:1", datetime(2026, 8, 17, 0, 30).timestamp())
    _turn(sid, f"{sid}:2", datetime(2026, 8, 18, 14, 5).timestamp())
    _turn(sid, f"{sid}:3", datetime(2026, 8, 18, 14, 50).timestamp())
    _turn(sid, f"{sid}:4", datetime(2026, 8, 23, 23, 59).timestamp())
    _turn(osid, f"{osid}:1", datetime(2026, 8, 18, 14, 10).timestamp())

    since, until = report.week_bounds(NOW)
    grid = store.week_by_hour(chat, since, until)

    assert len(grid) == 7 and all(len(r) == 24 for r in grid)
    assert grid[0][0] == 1 and grid[1][14] == 2 and grid[6][23] == 1
    assert sum(map(sum, grid)) == 4


# --- rendering ---------------------------------------------------------------

def test_render_names_projects_bolds_through_telegrams_converter_and_never_prices():
    """render() emits markdown, not HTML: send() runs every message through
    _md_to_html, which escapes < and > — so a pre-baked <b> shipped as the
    literal text "<b>" (the first week's push did exactly that)."""
    from bridge.telegram import _md_to_html

    assert report.render(report.weekly(_fresh_chat(), now=NOW))   # an empty week says "nothing", never raises

    chat = _fresh_chat()
    sid = store.create_session(chat, "/proj-x")["id"]
    _turn(sid, f"{sid}:1", _at(2026, 8, 17), elapsed=3600,
          tokens={"in": 500, "out": 1500})

    text = report.render(report.weekly(chat, now=NOW))

    assert "proj-x" in text
    # Time and tokens, never dollars — the CLI prices subscription runs at API
    # list rate, so a dollar line here would be a made-up number (see 9f612a4).
    assert "$" not in text
    html = _md_to_html(text)
    assert "<b>proj-x</b>" in html
    assert "&lt;" not in html


# --- Monday-push due logic ---------------------------------------------------

def test_pending_week_fires_from_monday_nine_catches_up_and_never_double_sends():
    monday_0850 = datetime(2026, 8, 17, 8, 50).timestamp()
    assert report.pending_week(monday_0850, last_sent=None) is None
    monday_0910 = datetime(2026, 8, 17, 9, 10).timestamp()
    assert report.pending_week(monday_0910, last_sent=None) == \
        datetime(2026, 8, 10).timestamp()
    # Machine was off Monday morning; first boot Wednesday still owes the report.
    assert report.pending_week(NOW, last_sent=None) == \
        datetime(2026, 8, 10).timestamp()
    sent = datetime(2026, 8, 10).timestamp()
    assert report.pending_week(NOW, last_sent=sent) is None


# --- the /report command -----------------------------------------------------

def test_report_command_sends_the_weekly_report_and_is_in_help(monkeypatch):
    from bridge import dispatch
    store.init()
    sent = []
    monkeypatch.setattr(dispatch, "send",
                        lambda chat, text, kb=None: sent.append(text))
    dispatch.on_message({"chat": {"id": 555}, "text": "/report"})
    dispatch.on_message({"chat": {"id": 555}, "text": "/report last"})
    assert len(sent) == 2
    assert all("Week" in t for t in sent)
    assert "/report" in dispatch.HELP


# --- what it reads -----------------------------------------------------------

def test_a_weeks_numbers_read_that_weeks_turns_and_no_others(monkeypatch):
    """SQLite read every turn of every chat and then looked at its date: on a 900 MB
    store not in memory yet, 0.9 s a query and 5 s a report (Sentry MYSTICAL-2J)."""
    chat = _fresh_chat()
    _turn(s := store.create_session(chat, "/p")["id"], f"{s}:1", _at(2026, 8, 18))
    asked, real = [], store._connect

    def connect():
        c = real()
        c.set_trace_callback(asked.append)
        return c
    monkeypatch.setattr(store, "_connect", connect)
    report.weekly(chat, now=NOW)
    store.today(chat, NOW)
    store.day_turn_spans(chat, NOW, NOW + 86400)
    store.tool_images_since(chat, NOW)
    monkeypatch.undo()
    reads = [q for q in asked if "FROM turns t" in q]
    assert len(reads) >= 7
    with closing(store._connect()) as c:
        for q in reads:
            how = [r["detail"] for r in c.execute("EXPLAIN QUERY PLAN " + q)]
            assert any("t USING INDEX ix_turns_started" in h or "t USING INDEX ix_turns_status" in h for h in how), (how, q)
            assert not any("SCAN t" in h for h in how), (how, q)
