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


def test_the_newest_turn_decides_the_ending():
    sid = _session()
    assert _ending(sid) is None                                     # no turn
    _turn(sid, 0, "done", [{"type": "text", "text": "hi"}, {"type": "result", "result": "hi"}])
    assert _ending(sid) is None                                     # answered
    _turn(sid, 1, "done", [{"type": "text", "text": "reading…"}, {"type": "stopped"}])
    assert _ending(sid) == "interrupted"                            # a stop
    _turn(sid, 2, "error", [{"type": "text", "text": "x"}, {"type": "error", "message": "boom: exit 1"}])
    assert _ending(sid) == "failed"                                 # a crash
    # No elapsed and no result: the boot-time orphan flip (outcomes: interrupted).
    _turn(sid, 3, "error", [{"type": "text", "text": "x"}], elapsed=None)
    assert _ending(sid) == "interrupted"
    rows = {r["id"]: r for r in store.list_sessions_all(555, max_age_secs=None)}
    assert store.ending(rows[sid]) == "interrupted"                 # the session list carries it
    _turn(sid, 4, "running", [{"type": "text", "text": "again"}])
    assert _ending(sid) is None                                     # the next turn clears it
    store.finish_turn(f"{sid}:t4", "done", None, 3)
    assert _ending(sid) is None
