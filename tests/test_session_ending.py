"""store.ending — how a session's newest turn ended, for the sidebar row's
Failed / Stopped chip (dashboard lib/lanes, B · LOOKOUT). The client's
lib/ending.ts reads the same rule off a whole turn.
Run: python -m pytest tests/test_session_ending.py -v"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import store  # noqa: E402


def _session() -> str:
    store.init()
    return store.create_session(555, "/proj-ending")["id"]


def _turn(sid: str, n: int, status: str, events: list[dict], elapsed: "int | None" = 12) -> None:
    tid = f"{sid}:t{n}"
    store.start_turn(sid, tid, "p", None)
    for ev in events:
        store.append_event(sid, tid, ev)
    if status != "running":
        store.finish_turn(tid, status, None, elapsed)


def _ending(sid: str):
    return store.ending(store.get_session(sid))


def test_no_turn_and_answered_turn_have_no_ending():
    sid = _session()
    assert _ending(sid) is None
    _turn(sid, 0, "done", [{"type": "text", "text": "hi"}, {"type": "result", "result": "hi"}])
    assert _ending(sid) is None


def test_a_stop_reads_interrupted():
    sid = _session()
    _turn(sid, 0, "done", [{"type": "text", "text": "reading…"}, {"type": "stopped"}])
    assert _ending(sid) == "interrupted"


def test_a_crash_reads_failed():
    sid = _session()
    _turn(sid, 0, "error", [{"type": "text", "text": "x"}, {"type": "error", "message": "boom: exit 1"}])
    assert _ending(sid) == "failed"


def test_the_bridge_going_down_reads_interrupted():
    # No elapsed and no result: the boot-time orphan flip (outcomes: interrupted).
    sid = _session()
    _turn(sid, 0, "error", [{"type": "text", "text": "x"}], elapsed=None)
    assert _ending(sid) == "interrupted"


def test_the_next_turn_clears_the_ending():
    sid = _session()
    _turn(sid, 0, "done", [{"type": "stopped"}])
    _turn(sid, 1, "running", [{"type": "text", "text": "again"}])
    assert _ending(sid) is None
    store.finish_turn(f"{sid}:t1", "done", None, 3)
    assert _ending(sid) is None


def test_the_session_list_carries_it():
    sid = _session()
    _turn(sid, 0, "done", [{"type": "stopped"}])
    rows = {r["id"]: r for r in store.list_sessions_all(555, max_age_secs=None)}
    assert store.ending(rows[sid]) == "interrupted"
