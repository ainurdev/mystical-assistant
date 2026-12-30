"""Unit tests for the unified session-status merge (runner._build_status).
Run: `python tests/test_running_status.py`
"""

import json
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import machine, runner, transcript_jsonl  # noqa: E402


def test_bridge_running_session_is_working_unless_awaiting():
    status = runner._build_status(
        bridge_running=["b1", "b2"],
        awaiting=[{"session_id": "b2", "kind": "question"}],
        jobs=[{"session_id": "b1", "activity": {"label": "Bash: ls"}}],
        external=[], native_snap={})
    assert status["b1"]["state"] == "working"
    assert status["b1"]["source"] == "bridge"
    assert status["b1"]["label"] == "Bash: ls"
    assert status["b2"]["state"] == "awaiting"     # awaiting takes precedence over running
    assert status["b2"]["kind"] == "question"


def _finished_job(sid: str, result: str, *, status: str = "done", ago: float = 0.0):
    """A finished job in the registry, as _build_status sees it. `ago` backdates
    when the turn ended, for the ASK time-out."""
    job = runner.Job.__new__(runner.Job)
    job.store_session_id, job.result, job.texts = sid, result, []
    job.status, job.started = status, time.time() - ago
    job.last_at, job.ask_dismissed = time.time() - ago, False
    runner._jobs[sid + "-job"] = job


def test_a_turn_that_ended_on_a_question_is_asking_for_a_while():
    runner._jobs.clear()
    _finished_job("q1", "Wired the importer.\nWant me to add the two screens too?")
    _finished_job("q2", "Done. Want the docs too?")
    _finished_job("q3", "Which branch should this land on?")
    # An unanswered question you walked away from stops counting as WAITING.
    _finished_job("q7", "Written and tested. Commit it now?", ago=runner._ASK_TTL + 60)
    _finished_job("q4", "Shipped it. Tests pass.")
    _finished_job("q5", "Crashed. Retry?", status="error")
    # A paragraph that happens to end in "?" is rhetoric, not an ask.
    _finished_job("q6", "x" * 300 + "?")
    # A card only counts while its turn runs, so q3 is running and holding one.
    status = runner._build_status(bridge_running=["q2", "q3"],
                                  awaiting=[{"session_id": "q3", "kind": "question"}],
                                  jobs=[], external=[], native_snap={})
    assert status["q1"]["state"] == "asking"
    assert status["q1"]["label"] == "Want me to add the two screens too?"
    assert status["q2"]["state"] == "working"     # asking never outranks a new turn already going
    assert status["q3"]["state"] == "awaiting"    # ...or a card
    assert not [s for s in ("q4", "q5", "q6", "q7") if s in status]
    runner._jobs.clear()


def test_native_sessions_are_working_live_or_idle_and_annotate_external():
    recent, stale = time.time() - 5, time.time() - runner._LIVE_WINDOW - 30
    external = [{"session_id": "n1", "source": "vscode"},
                {"session_id": "n2", "source": "vscode"},
                {"session_id": "n3", "source": "vscode"},                          # unknown
                {"session_id": "n4", "source": "vscode", "last_active": recent},
                {"session_id": "n5", "source": "vscode", "last_active": recent},
                {"session_id": "n6", "source": "vscode", "last_active": stale}]
    status = runner._build_status(
        bridge_running=[], awaiting=[], jobs=[],
        external=external,
        native_snap={"n1": {"state": "working", "label": "thinking…", "last_write": 1.0},
                     "n2": {"state": "idle", "label": None, "last_write": 1.0},
                     "n5": {"state": "working", "label": "Bash", "last_write": 1.0}})
    assert status["n1"]["state"] == "working" and status["n1"]["source"] == "native"
    # Alive and touched a few seconds ago but not writing right now: LIVE (the
    # current session, briefly paused) instead of flat IDLE. Working beats it.
    assert status["n4"]["state"] == "live" and status["n4"]["source"] == "native"
    assert status["n5"]["state"] == "working"
    assert not {"n2", "n3", "n6"} & set(status)
    # Each external row is annotated in place.
    assert [r["state"] for r in external] == ["working", "idle", "idle", "live", "working", "idle"]


def _agents_fixture(sid: str, *, finished: bool) -> str:
    """~/.claude/projects-style tree: main transcript spawning one Task, plus that
    subagent's files. finished=True writes the Task's tool_result (agent done)."""
    root = tempfile.mkdtemp()
    proj = os.path.join(root, "-tmp-proj")
    sub = os.path.join(proj, sid, "subagents")
    os.makedirs(sub, exist_ok=True)
    # A session listed by machine.list_running() is alive by construction; these
    # rows are injected straight into _build_status, so register the pid the
    # agent liveness check looks for.
    machine.SESSIONS_DIR = tempfile.mkdtemp()
    with open(os.path.join(machine.SESSIONS_DIR, f"{os.getpid()}.json"), "w") as f:
        json.dump({"pid": os.getpid(), "sessionId": sid, "cwd": "/tmp/proj"}, f)
    with open(os.path.join(proj, sid + ".jsonl"), "w") as f:
        f.write(json.dumps({"type": "assistant", "message": {"role": "assistant",
                "content": [{"type": "tool_use", "id": "T1", "name": "Task",
                             "input": {"description": "d"}}]}}) + "\n")
        if finished:
            f.write(json.dumps({"type": "user", "message": {"role": "user",
                    "content": [{"type": "tool_result", "tool_use_id": "T1",
                                 "content": "ok"}]}}) + "\n")
    with open(os.path.join(sub, "agent-a1.meta.json"), "w") as f:
        json.dump({"agentType": "Explore", "description": "d", "toolUseId": "T1"}, f)
    open(os.path.join(sub, "agent-a1.jsonl"), "w").close()
    return root


def _status_for(sid: str, root: str) -> dict:
    """_build_status for one long-quiet native session, agents read from `root`."""
    external = [{"session_id": sid, "source": "vscode",
                 "last_active": time.time() - runner._LIVE_WINDOW - 30}]
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        status = runner._build_status(bridge_running=[], awaiting=[], jobs=[],
                                     external=external, native_snap={})
    finally:
        transcript_jsonl.PROJECTS_DIR = orig
    return {"status": status, "row": external[0]}


def test_quiet_native_session_is_working_while_its_agents_run():
    # The parent writes nothing while a subagent runs: without the agent check
    # this session would age out of LIVE into IDLE mid-fan-out.
    sid = "aaaaaaaa-1111-2222-3333-444444444444"
    out = _status_for(sid, _agents_fixture(sid, finished=False))
    assert out["status"][sid]["state"] == "working"
    assert out["status"][sid]["label"] == "1 agent working"
    assert out["row"]["state"] == "working"
    sid = "bbbbbbbb-1111-2222-3333-444444444444"
    out = _status_for(sid, _agents_fixture(sid, finished=True))
    assert sid not in out["status"]
    assert out["row"]["state"] == "idle"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


def test_a_parked_session_says_when_it_resumes():
    """The chat's paused card counts down to `at` from `since`, names `slot`'s
    login, and asks with `offer` when the ladder offered another one, saying
    `why` when Auto-switch could have moved it."""
    from bridge import limits
    saved = limits.parked
    offer = [{"slot": 2, "label": "Account 2 (85% left)"}]
    why = "No account in Auto-switch has room, and Account 2 (85% left) is kept out of it."
    parked = {"kind": "limit", "at": 2000.0, "since": 1000.0, "slot": 1, "offer": offer, "why": why, "offline": False}
    limits.parked = lambda: {"p1": parked, "p2": {**parked, "kind": "server"},
                             "p3": {**parked, "kind": "server", "offline": True}}
    try:
        got = runner._build_status(bridge_running=[], awaiting=[], jobs=[],
                                   external=[], native_snap={})
        st = got["p1"]
        assert (st["state"], st["kind"], st["at"], st["since"], st["slot"]) == (
            "parked", "limit", 2000.0, 1000.0, 1)
        assert (st["offer"], st["why"]) == (offer, why)
        assert st["label"].startswith("usage limit — resuming ~")
        assert got["p2"]["label"] == "API error — retrying now"
        # With no network its time comes and goes: a retry waits for the network.
        assert got["p3"]["label"] == "no network — goes on when it's back" and got["p3"]["offline"]
    finally:
        limits.parked = saved
