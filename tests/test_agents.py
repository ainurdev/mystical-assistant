"""Unit tests for the read-only subagent activity view (bridge/agents.py)."""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import agents, machine, transcript_jsonl  # noqa: E402


def _register(sid, alive=True):
    """Write a Claude session-registry entry for `sid` (conftest points
    machine.SESSIONS_DIR at an empty temp dir). Agents only count as running while
    their parent process does, so a live pid is part of the fixture. Fresh dir per
    fixture so one test's live entry can't leak into the next test's dead one."""
    machine.SESSIONS_DIR = tempfile.mkdtemp()
    pid = os.getpid() if alive else 2 ** 22   # >/proc/sys/kernel/pid_max → dead
    with open(os.path.join(machine.SESSIONS_DIR, f"{pid}.json"), "w") as f:
        json.dump({"pid": pid, "sessionId": sid, "cwd": "/tmp/proj",
                   "entrypoint": "sdk-cli"}, f)


def _fixture(alive=True):
    """Build ~/.claude/projects-style tree: main transcript + 2 subagents.
    agent a1's Task (T1) has a tool_result in main → done; a2 (T2) → running."""
    root = tempfile.mkdtemp()
    sid = "11111111-2222-3333-4444-555555555555"
    _register(sid, alive)
    proj = os.path.join(root, "-tmp-proj")
    sub = os.path.join(proj, sid, "subagents")
    os.makedirs(sub, exist_ok=True)
    # main transcript with one completed Task tool_result (T1)
    with open(os.path.join(proj, sid + ".jsonl"), "w") as f:
        f.write(json.dumps({"type": "assistant", "message": {"role": "assistant",
                "content": [{"type": "tool_use", "id": "T1", "name": "Task",
                             "input": {"description": "d1"}}]}}) + "\n")
        f.write(json.dumps({"type": "user", "message": {"role": "user",
                "content": [{"type": "tool_result", "tool_use_id": "T1",
                             "content": "ok"}]}}) + "\n")
    # agent a1 (done): meta + jsonl with one assistant text + one tool_use
    with open(os.path.join(sub, "agent-a1.meta.json"), "w") as f:
        json.dump({"agentType": "general-purpose", "description": "first agent",
                   "toolUseId": "T1", "spawnDepth": 1}, f)
    with open(os.path.join(sub, "agent-a1.jsonl"), "w") as f:
        f.write(json.dumps({"type": "user", "isSidechain": True,
                "message": {"role": "user", "content": "do first thing"}}) + "\n")
        f.write(json.dumps({"type": "assistant", "isSidechain": True,
                "message": {"role": "assistant", "content": [
                    {"type": "text", "text": "working on it"},
                    {"type": "tool_use", "name": "Bash",
                     "input": {"command": "ls -la"}}]}}) + "\n")
    # agent a2 (running): meta + jsonl, T2 has no tool_result in main
    with open(os.path.join(sub, "agent-a2.meta.json"), "w") as f:
        json.dump({"agentType": "Explore", "description": "second agent",
                   "toolUseId": "T2", "spawnDepth": 2}, f)
    with open(os.path.join(sub, "agent-a2.jsonl"), "w") as f:
        f.write(json.dumps({"type": "assistant", "isSidechain": True,
                "message": {"role": "assistant", "content": [
                    {"type": "text", "text": "still going"}]}}) + "\n")
    return root, sid


def test_session_agents_roster_status_and_activity_with_its_cursor():
    out = agents.session_agents({"claude_session_id": "nope-no-such-uuid"})
    assert out == {"running": 0, "total": 0, "agents": [], "workflows": []}
    assert agents.session_agents({"claude_session_id": None})["total"] == 0
    root, sid = _fixture()
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        out = agents.session_agents({"claude_session_id": sid})
        assert out["total"] == 2
        assert out["running"] == 1                      # a2 running, a1 done
        by_id = {a["agent_id"]: a for a in out["agents"]}
        assert by_id["agent-a1"]["status"] == "done"
        assert by_id["agent-a1"]["description"] == "first agent"
        assert by_id["agent-a1"]["agent_type"] == "general-purpose"
        assert by_id["agent-a2"]["status"] == "running"
        assert by_id["agent-a2"]["spawn_depth"] == 2
        act = agents.agent_activity({"claude_session_id": sid}, "agent-a1")
        kinds = [(e["type"], e.get("name") or e.get("text")) for e in act["events"]]
        assert ("text", "working on it") in kinds
        assert ("tool", "Bash") in kinds
        assert act["status"] == "done"
        assert act["agent_type"] == "general-purpose"
        assert act["next_cursor"] == 2                  # two events (seq)
        # cursor skips already-seen events
        act2 = agents.agent_activity({"claude_session_id": sid}, "agent-a1",
                                     cursor=act["next_cursor"])
        assert act2["events"] == []
        act = agents.agent_activity({"claude_session_id": sid}, "../../etc/passwd")
        assert act["events"] == []                      # no traversal
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def _agent(root, sid, aid, meta, records):
    """One more sub-agent in the fixture tree: its meta and its own transcript."""
    sub = os.path.join(root, "-tmp-proj", sid, "subagents")
    with open(os.path.join(sub, aid + ".meta.json"), "w") as f:
        json.dump(meta, f)
    with open(os.path.join(sub, aid + ".jsonl"), "w") as f:
        for r in records:
            f.write(json.dumps({"isSidechain": True, **r}) + "\n")


def test_roster_times_an_agent_by_its_records_and_activity_is_the_run_as_a_turn():
    """started_at/updated_at were st_ctime/st_mtime, and ctime is the inode-change
    time, i.e. mtime: every finished agent spanned 0 s and the roster sorted by
    last write. The records carry their own timestamps, and the model and the
    number of tool calls come off the same pass."""
    root, sid = _fixture()
    _agent(root, sid, "agent-a4", {"agentType": "Explore", "description": "timed", "toolUseId": "T4"}, [
        {"type": "user", "timestamp": "2026-01-01T10:00:00Z",
         "message": {"role": "user", "content": "go"}},
        {"type": "assistant", "timestamp": "2026-01-01T10:01:00Z", "message": {
            "role": "assistant", "model": "claude-opus-5-5", "content": [
                {"type": "tool_use", "id": "x1", "name": "Bash", "input": {"command": "ls"}},
                {"type": "tool_use", "id": "x2", "name": "Read", "input": {"file_path": "/a"}}]}},
        {"type": "assistant", "timestamp": "2026-01-01T10:09:30Z", "message": {
            "role": "assistant", "content": [{"type": "text", "text": "done"}]}},
    ])
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        roster = agents.session_agents({"claude_session_id": sid})["agents"]
        a4 = {a["agent_id"]: a for a in roster}["agent-a4"]
        assert a4["started_at"] == transcript_jsonl._ts({"timestamp": "2026-01-01T10:00:00Z"})
        assert a4["updated_at"] - a4["started_at"] == 570
        assert a4["model"] == "opus"
        assert a4["tools"] == 2
    finally:
        transcript_jsonl.PROJECTS_DIR = orig
    # The modal draws an agent's run the way the chat draws a turn, so activity
    # comes back in the transcript's shape: the brief as the turn's prompt, and
    # each result paired to its call for the WORK zone.
    _agent(root, sid, "agent-a5", {"agentType": "general-purpose", "toolUseId": "T5"}, [
        {"type": "user", "uuid": "u1", "message": {"role": "user", "content": "check the build"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "tool_use", "id": "b1", "name": "Bash", "input": {"command": "make"}}]}},
        {"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "b1", "content": "ok"}]}},
        {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "text", "text": "build is green"}]}},
    ])
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        act = agents.agent_activity({"claude_session_id": sid}, "agent-a5")
        assert [t["prompt"] for t in act["turns"]] == ["check the build"]
        assert [e["type"] for e in act["events"]] == ["tool", "tool_done", "text"]
        assert act["events"][1]["id"] == "b1"
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def _add_workflow(root, sid, run_id="wf_test1", status="completed", n_agents=1):
    """Add a Workflow run to the fixture tree: sub-agents under
    subagents/workflows/<run_id>/ + a run record under workflows/<run_id>.json."""
    proj = os.path.join(root, "-tmp-proj")
    run_dir = os.path.join(proj, sid, "subagents", "workflows", run_id)
    os.makedirs(run_dir, exist_ok=True)
    for i in range(n_agents):
        aid = f"agent-w{i + 1}"
        with open(os.path.join(run_dir, aid + ".meta.json"), "w") as f:
            json.dump({"agentType": "workflow-subagent"}, f)
        with open(os.path.join(run_dir, aid + ".jsonl"), "w") as f:
            f.write(json.dumps({"type": "assistant", "isSidechain": True,
                    "message": {"role": "assistant", "content": [
                        {"type": "text", "text": "wf agent working"},
                        {"type": "tool_use", "name": "Grep",
                         "input": {"pattern": "x"}}]}}) + "\n")
    recs = os.path.join(proj, sid, "workflows")
    os.makedirs(recs, exist_ok=True)
    rec = {"runId": run_id, "workflowName": "hunt", "agentCount": n_agents,
           "totalTokens": 1234, "totalToolCalls": 7, "durationMs": 5000,
           "summary": "find the bug"}
    if status is not None:
        rec["status"] = status
    with open(os.path.join(recs, run_id + ".json"), "w") as f:
        json.dump(rec, f)


def test_session_agents_includes_workflows():
    root, sid = _fixture()
    _add_workflow(root, sid, n_agents=2)
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        out = agents.session_agents({"claude_session_id": sid})
        assert len(out["workflows"]) == 1
        wf = out["workflows"][0]
        assert wf["run_id"] == "wf_test1"
        assert wf["name"] == "hunt"
        assert wf["status"] == "done"                    # record status completed
        assert wf["agent_count"] == 2
        assert wf["total_tokens"] == 1234
        assert wf["total_tool_calls"] == 7
        assert wf["summary"] == "find the bug"
        assert sorted(a["agent_id"] for a in wf["agents"]) == ["agent-w1", "agent-w2"]
        assert wf["agents"][0]["run_id"] == "wf_test1"
        # regular agents untouched; total counts workflow sub-agents too (2 + 2)
        assert len(out["agents"]) == 2
        assert out["total"] == 4
        # A workflow's sub-agent reads like any other, under its run id only.
        act = agents.agent_activity({"claude_session_id": sid}, "agent-w1",
                                    workflow_id="wf_test1")
        kinds = [(e["type"], e.get("name") or e.get("text")) for e in act["events"]]
        assert ("text", "wf agent working") in kinds
        assert ("tool", "Grep") in kinds
        assert act["status"] == "done"                    # parent workflow completed
        act = agents.agent_activity({"claude_session_id": sid}, "agent-w1",
                                    workflow_id="../../etc")
        assert act["events"] == []
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def test_workflow_running_when_status_absent():
    root, sid = _fixture()
    _add_workflow(root, sid, run_id="wf_run1", status=None)
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        out = agents.session_agents({"claude_session_id": sid})
        wf = {w["run_id"]: w for w in out["workflows"]}["wf_run1"]
        assert wf["status"] == "running"
        assert wf["agents"][0]["status"] == "running"    # sub-agents mirror the run
        assert out["running"] == 2                        # a2 (regular) + 1 wf sub-agent
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"ok {name}")
    print("all passed")


def test_agents_are_done_when_the_session_process_is_gone():
    """The bug behind "N agents working" on a finished session: a killed parent
    never writes the tool_result that marks its agents done, so without a
    liveness check the pill claims work that stopped hours ago."""
    root, sid = _fixture(alive=False)
    _add_workflow(root, sid, run_id="wf_dead", status=None)
    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        out = agents.session_agents({"claude_session_id": sid})
        assert out["running"] == 0
        assert {a["status"] for a in out["agents"]} == {"done"}
        assert out["workflows"][0]["status"] == "done"   # no record status, dead host
        act = agents.agent_activity({"claude_session_id": sid}, "agent-a2")
        assert act["status"] == "done"
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def test_background_agent_runs_until_its_task_notification():
    """A background Agent call gets its tool_result at launch ("Async agent
    launched"), so the tool_result rule read every background agent as done the
    moment it started. The CLI appends a <task-notification> user message when
    the agent ends; a SendMessage resume ("resumedAgentId") starts it again."""
    root, sid = _fixture()
    proj = os.path.join(root, "-tmp-proj")
    main = os.path.join(proj, sid + ".jsonl")
    with open(os.path.join(proj, sid, "subagents", "agent-a3.meta.json"), "w") as f:
        json.dump({"agentType": "feature-dev:code-reviewer", "description": "review",
                   "toolUseId": "T3", "spawnDepth": 1, "requestShape": "background"}, f)
    with open(os.path.join(proj, sid, "subagents", "agent-a3.jsonl"), "w") as f:
        f.write(json.dumps({"type": "assistant", "isSidechain": True, "message": {
            "role": "assistant", "content": [{"type": "text", "text": "reviewing"}]}}) + "\n")

    def append(rec):
        with open(main, "a") as f:
            f.write(json.dumps(rec) + "\n")

    def status():
        roster = agents.session_agents({"claude_session_id": sid})
        by_id = {a["agent_id"]: a["status"] for a in roster["agents"]}
        act = agents.agent_activity({"claude_session_id": sid}, "agent-a3")
        assert act["status"] == by_id["agent-a3"]
        return by_id["agent-a3"], roster["running"]

    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        append({"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "tool_use", "id": "T3", "name": "Agent",
             "input": {"description": "review", "run_in_background": True}}]}})
        append({"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "T3",
             "content": "Async agent launched successfully.\nagentId: a3 (internal ID)"}]}})
        assert status() == ("running", 2)              # a2 + a3
        append({"type": "user", "message": {"role": "user", "content":
                "<task-notification>\n<task-id>a3</task-id>\n<status>completed</status>\n"
                "<summary>Agent \"review\" finished</summary>\n</task-notification>"}})
        assert status() == ("done", 1)
        append({"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "S1", "content": [{"type": "text",
             "text": '{"success":true,"message":"Resuming agent a3","resumedAgentId":"a3"}'}]}]}})
        assert status() == ("running", 2)
        append({"type": "user", "message": {"role": "user", "content": [{"type": "text",
                "text": "<task-notification>\n<task-id>a3</task-id>\n<status>stopped</status>\n"
                        "</task-notification>"}]}})
        assert status() == ("done", 1)
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def test_a_background_agent_ends_on_a_queued_task_notification():
    """Newer Claude Code (seen 2026-10) queues the <task-notification> instead of
    writing it as a user message: a queue-operation record carries it, then a
    queued_command attachment. Read as a user message only, a finished background
    agent stayed "working" as long as its chat was open (1578 h, 2026-12-10)."""
    root, sid = _fixture()
    proj = os.path.join(root, "-tmp-proj")
    main = os.path.join(proj, sid + ".jsonl")
    with open(os.path.join(proj, sid, "subagents", "agent-a4.meta.json"), "w") as f:
        json.dump({"agentType": "general-purpose", "description": "final review",
                   "toolUseId": "T4", "spawnDepth": 1, "requestShape": "background"}, f)
    with open(os.path.join(proj, sid, "subagents", "agent-a4.jsonl"), "w") as f:
        f.write(json.dumps({"type": "assistant", "isSidechain": True, "message": {
            "role": "assistant", "content": [{"type": "text", "text": "reviewing"}]}}) + "\n")
    note = ("<task-notification>\n<task-id>a4</task-id>\n<tool-use-id>T4</tool-use-id>\n"
            "<status>completed</status>\n</task-notification>")

    def append(rec):
        with open(main, "a") as f:
            f.write(json.dumps(rec) + "\n")

    def status(agent_id):
        roster = agents.session_agents({"claude_session_id": sid})
        return {a["agent_id"]: a["status"] for a in roster["agents"]}[agent_id]

    orig = transcript_jsonl.PROJECTS_DIR
    transcript_jsonl.PROJECTS_DIR = root
    try:
        append({"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": "T4", "content": "Async agent launched successfully."}]}})
        assert status("agent-a4") == "running"
        append({"type": "queue-operation", "operation": "enqueue", "content": note})
        append({"type": "queue-operation", "operation": "remove", "content": note})
        append({"type": "attachment", "attachment": {"type": "queued_command", "prompt": note}})
        assert status("agent-a4") == "done"
    finally:
        transcript_jsonl.PROJECTS_DIR = orig


def test_a_look_reads_only_what_a_transcript_gained(monkeypatch):
    """Each line a chat wrote had its whole transcript parsed again, for every open page every 5 s: 14 busy
    chats with helper agents, 850 MB together, took 2 s of processor time a round, and every other request
    waited on it (Sentry: GET /local/tree, 2026-12-30)."""
    root, sid = _fixture()
    main = os.path.join(root, "-tmp-proj", sid + ".jsonl")
    own = os.path.join(root, "-tmp-proj", sid, "subagents", "agent-a2.jsonl")
    monkeypatch.setattr(transcript_jsonl, "PROJECTS_DIR", root)
    parsed, loads = [], json.loads
    monkeypatch.setattr(json, "loads", lambda s, **k: (parsed.append(str(s)), loads(s, **k))[1])

    def look():
        parsed.clear()
        rows = agents.session_agents({"claude_session_id": sid})["agents"]
        return {a["agent_id"][-2:]: a for a in rows}, sum('"message"' in s for s in parsed)

    def write(path, text, mode="a"):
        with open(path, mode) as f:
            f.write(text)

    def result(tid):
        return json.dumps({"type": "user", "message": {"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": tid, "content": "ok"}]}})
    assert look()[1] == 5 and look()[1] == 0         # every line once, then none
    write(main, result("T2")[:60])
    assert look()[0]["a2"]["status"] == "running"    # half a line says nothing yet, and isn't lost
    write(main, result("T2")[60:] + "\n")
    rows, n = look()
    assert (rows["a2"]["status"], n) == ("done", 1)
    write(own, json.dumps({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Bash"}]}}) + "\n")
    rows, n = look()
    assert (rows["a2"]["tools"], n) == (1, 1)
    write(main, result("T1"), "w")                   # written anew, and with no line end: read from its start
    rows, _ = look()
    assert (rows["a1"]["status"], rows["a2"]["status"]) == ("done", "running")
    write(main, (result("T2") + "\n") * 2, "w")      # cut, and already longer than the last look read: from its start too
    rows, _ = look()
    assert (rows["a1"]["status"], rows["a2"]["status"]) == ("running", "done")
