"""Unit tests for bridge/attribution.py — where a session's wall clock went.
Run: python -m pytest tests/test_attribution.py -v"""

import json
import os
import sys
import time
from contextlib import closing

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402

from bridge import attribution, config, store  # noqa: E402


# --- fixtures ----------------------------------------------------------------
# append_event() stamps ts with time.time(), so a test that wants two calls to
# overlap has to place them itself. These write the same rows by hand.

def _session(chat_id: int = 555) -> str:
    store.init()
    s = store.create_session(chat_id, "/proj")
    return s["id"] if isinstance(s, dict) else s


def _turn(session_id: str, turn_id: str, *, status: str = "done",
          elapsed: int | None = 10) -> str:
    """turns.id is unique suite-wide and the test DB is shared, so scope the
    caller's short name to its session."""
    tid = f"{session_id}:{turn_id}"
    store.start_turn(session_id, tid, "p", None)
    store.finish_turn(tid, status, None, elapsed)
    return tid


def _event(session_id: str, turn_id: str, ev: dict, ts: float) -> None:
    """append_event with a caller-chosen ts."""
    with closing(store._connect()) as c:
        c.execute("BEGIN IMMEDIATE")
        seq = c.execute("SELECT COALESCE(MAX(seq),-1)+1 AS n FROM events "
                        "WHERE session_id=?", (session_id,)).fetchone()["n"]
        c.execute("INSERT INTO events(session_id,turn_id,seq,type,payload,ts) "
                  "VALUES(?,?,?,?,?,?)",
                  (session_id, turn_id, seq, ev.get("type", ""),
                   json.dumps(ev), ts))
        c.execute("COMMIT")


def _tool(session_id: str, turn_id: str, name: str, tid: str,
          start: float, dur_s: float) -> None:
    """A completed tool call occupying [start, start+dur_s]."""
    _event(session_id, turn_id, {"type": "tool", "name": name, "id": tid,
                                 "summary": name}, start)
    _event(session_id, turn_id, {"type": "tool_done", "id": tid,
                                 "ms": int(dur_s * 1000), "output": "",
                                 "is_error": False}, start + dur_s)


# --- union math (pure) -------------------------------------------------------

def test_merge_intervals_counts_covered_span_once():
    assert attribution.merge_intervals([(0, 10), (5, 15)]) == pytest.approx(15)    # overlap: once
    assert attribution.merge_intervals([(0, 10), (20, 25)]) == pytest.approx(15)   # disjoint: summed
    assert attribution.merge_intervals([(0, 100), (10, 20)]) == pytest.approx(100)  # contained: nothing
    assert attribution.merge_intervals([]) == 0


# --- per-tool attribution ----------------------------------------------------

def test_per_tool_naive_and_union():
    """The A1 finding: 26 subagents that never overlapped. naive == union is the
    signal that parallelising them is still available as a fix; concurrent calls
    report union below naive."""
    sid = _session()
    tid = _turn(sid, "t1", elapsed=100)
    _tool(sid, tid, "Agent", "a1", 1000.0, 30)
    _tool(sid, tid, "Agent", "a2", 1030.0, 30)
    _tool(sid, tid, "Bash", "b1", 1000.0, 10)
    _tool(sid, tid, "Bash", "b2", 1005.0, 10)

    tools = attribution.breakdown(sid)["tools"]

    assert tools["Agent"]["calls"] == 2
    assert tools["Agent"]["union_s"] == pytest.approx(60)
    assert tools["Agent"]["naive_s"] == pytest.approx(60)
    assert tools["Bash"]["naive_s"] == pytest.approx(20)
    assert tools["Bash"]["union_s"] == pytest.approx(15)


def test_unfinished_and_unmeasured_tool_calls_still_count():
    """A turn killed at the cap leaves a `tool` with no `tool_done`. Ten of those
    in the motivating session — dropping them silently under-reports. A
    tool_done with no ms contributes nothing but still counts."""
    sid = _session()
    tid = _turn(sid, "t1", status="error", elapsed=config.RUN_TIMEOUT)
    _event(sid, tid, {"type": "tool", "name": "Agent", "id": "orphan",
                      "summary": "Agent"}, 1000.0)
    _event(sid, tid, {"type": "tool", "name": "Read", "id": "r1",
                      "summary": "Read"}, 1000.0)
    _event(sid, tid, {"type": "tool_done", "id": "r1", "output": "",
                      "is_error": False}, 1000.0)

    tools = attribution.breakdown(sid)["tools"]

    assert tools["Agent"]["unfinished"] == 1 and tools["Agent"]["union_s"] == 0
    assert tools["Read"]["calls"] == 1 and tools["Read"]["union_s"] == 0


# --- waiting on a human, and the remainder -----------------------------------

def test_model_time_is_wall_clock_minus_everything_attributed():
    """31.6 minutes of AskUserQuestion is the human thinking, not the session
    being slow: it gets its own line and must not appear under tools. Thinking
    inside a tool call is not subtracted twice (one merge pass across every
    interval), and model time clamps at zero when attribution overshoots."""
    sid = _session()
    tid = _turn(sid, "t1", elapsed=100)
    _tool(sid, tid, "Bash", "b1", 1000.0, 30)
    _event(sid, tid, {"type": "thinking", "ms": 20000}, 1050.0)
    b = attribution.breakdown(sid)
    assert b["wall"] == pytest.approx(100)
    assert b["thinking_s"] == pytest.approx(20)
    assert b["model_s"] == pytest.approx(50)

    sid = _session()
    tid = _turn(sid, "t1", elapsed=100)
    _tool(sid, tid, "AskUserQuestion", "q1", 1000.0, 40)
    b = attribution.breakdown(sid)
    assert b["waiting_s"] == pytest.approx(40)
    assert "AskUserQuestion" not in b["tools"]

    sid = _session()
    tid = _turn(sid, "t1", elapsed=100)
    _tool(sid, tid, "Bash", "b1", 1000.0, 30)
    _event(sid, tid, {"type": "thinking", "ms": 20000}, 1030.0)   # 1010-1030, inside the Bash call
    assert attribution.breakdown(sid)["model_s"] == pytest.approx(70)

    sid = _session()
    tid = _turn(sid, "t1", elapsed=5)
    _tool(sid, tid, "Bash", "b1", 1000.0, 60)
    assert attribution.breakdown(sid)["model_s"] == 0


# --- capped turns ------------------------------------------------------------

def test_capped_means_errored_at_the_cap():
    """Turn 13 of the motivating session finished `done` at 3126s after an
    internal resume. Elapsed alone would misread it as killed."""
    sid = _session()
    _turn(sid, "t1", status="error", elapsed=config.RUN_TIMEOUT)
    assert attribution.breakdown(sid)["capped"] == 1
    sid = _session()
    _turn(sid, "t1", status="done", elapsed=config.RUN_TIMEOUT + 1326)
    _turn(sid, "t2", status="error", elapsed=3)
    assert attribution.breakdown(sid)["capped"] == 0


# --- tokens ------------------------------------------------------------------

def test_tokens_sum_across_turns_and_unknown_is_not_zero():
    """A pre-deploy session must read as unknown, never as free; a recorded zero
    is not unknown. An adopted native session accounts the same way."""
    sid = _session()
    for n, (i, o) in enumerate([(100, 10), (200, 20)]):
        tid = _turn(sid, f"t{n}")
        store.set_turn_tokens(tid, {"in": i, "out": o, "cache_w": 1, "cache_r": 2})
    assert attribution.breakdown(sid)["tokens"] == {
        "in": 300, "out": 30, "cache_w": 2, "cache_r": 4}

    sid = _session()
    tid = _turn(sid, "t1")
    assert attribution.breakdown(sid)["tokens"] is None
    store.set_turn_tokens(tid, {"in": 0, "out": 0, "cache_w": 0, "cache_r": 0})
    assert attribution.breakdown(sid)["tokens"] == {
        "in": 0, "out": 0, "cache_w": 0, "cache_r": 0}

    sid = _session()
    store.import_transcript(sid, [{"id": f"{sid}:imported", "seq": 0,
                                   "prompt": "p", "status": "done", "elapsed": 5,
                                   "started": 1000.0,
                                   "tokens": {"in": 11, "out": 22,
                                              "cache_w": 33, "cache_r": 44}}], [])
    assert attribution.breakdown(sid)["tokens"] == {
        "in": 11, "out": 22, "cache_w": 33, "cache_r": 44}


# --- degenerate input --------------------------------------------------------

def test_no_turns_or_an_unknown_session_is_a_zeroed_breakdown():
    b = attribution.breakdown(_session())
    assert (b["wall"], b["tools"], b["model_s"], b["capped"]) == (0, {}, 0, 0)
    assert attribution.breakdown("no-such-session")["wall"] == 0


# --- capture: the runner keeps what already flows past it --------------------
# runner._ctx_of reads `usage` on every assistant message and keeps only the
# window fill. These cover the other half: spend, which is the sum.

def test_runner_sums_usage_across_a_turns_messages():
    """The _ctx_of docstring draws the distinction: the last message's figure is
    window fill, the sum across messages is spend. This stores spend, output
    tokens included (the window gauge drops them). No usage seen stays None so
    the turn's columns stay NULL — unknown, not zero."""
    from bridge import runner
    job = runner.Job("j-tok", 555, "s-tok")

    for _ in range(2):
        runner._handle_event(job, {"type": "assistant", "message": {
            "usage": {"input_tokens": 100, "output_tokens": 10,
                      "cache_creation_input_tokens": 5,
                      "cache_read_input_tokens": 7},
            "content": []}})

    assert job.tokens == {"in": 200, "out": 20, "cache_w": 10, "cache_r": 14}
    job = runner.Job("j-tok3", 555, "s-tok3")
    runner._handle_event(job, {"type": "assistant",
                               "message": {"content": []}})
    assert job.tokens is None


# --- History rollup ----------------------------------------------------------

def test_history_row_reports_elapsed_and_tokens_instead_of_a_dollar_figure():
    """9f612a4 removed the dollar readout but left SUM(t.cost) being computed for
    nobody. The row now carries the two numbers that are real."""
    sid = _session(chat_id=556)
    tid = _turn(sid, "t1", elapsed=42)
    store.set_turn_tokens(tid, {"in": 5, "out": 6, "cache_w": 7, "cache_r": 8})
    unknown = _session(chat_id=556)
    _turn(unknown, "t1", elapsed=9)

    rows = {r["id"]: r for r in store.history(556)}

    assert rows[sid]["total_elapsed"] == 42
    assert rows[sid]["total_tokens"] == 26
    assert "total_cost" not in rows[sid]
    assert (rows[unknown]["total_elapsed"], rows[unknown]["total_tokens"]) == (9, None)


def test_a_running_turn_reaches_the_breakdown_before_it_finishes():
    """The panel polls while the turn runs, so tokens flushed only at turn end
    read as unknown for the whole run — the exact turn worth watching. Same for
    elapsed: it lands only at finish_turn, so a breakdown taken mid-turn claimed
    0s next to bars showing minutes."""
    from bridge import runner
    sid = _session()
    tid = f"{sid}:live"
    store.start_turn(sid, tid, "p", None)
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET started=? WHERE id=?", (time.time() - 30, tid))
    job = runner.Job(tid, 555, sid)

    runner._handle_event(job, {"type": "assistant", "message": {
        "usage": {"input_tokens": 3, "output_tokens": 4,
                  "cache_creation_input_tokens": 5,
                  "cache_read_input_tokens": 6},
        "content": []}})

    b = attribution.breakdown(sid)
    assert b["tokens"] == {"in": 3, "out": 4, "cache_w": 5, "cache_r": 6}
    assert b["wall"] == pytest.approx(30, abs=2)
