"""The command on a permission card (bridge/askcmd.py): whole from the request to every
surface, told apart from a summary, and found by its session, job and request together.
Codex's, ACP's, the git level's and Telegram's halves are in their own test files."""

import inspect
import types

from bridge import askcmd, butler, butler_updates, node_run, runner

LONG = ("cd /srv/app && \\\n  cat <<'EOF' > run.sh\n" + "\techo \"$HOME\"  'two  spaces'\n" * 900
        + "EOF\nchmod +x run.sh &&\ngit push origin HEAD\n")


def _claude(jid="ac1", rid="r1", cmd=LONG, tool="Bash", **req):
    job = runner.Job(jid, 555)
    job.store_session_id = "s-" + jid
    runner._handle_control_request(job, {"request_id": rid, "request": {
        "subtype": "can_use_tool", "tool_name": tool, "input": {"command": cmd}, **req}})
    return job


def test_claudes_command_reaches_the_event_the_card_and_the_board_whole():
    assert len(LONG) > 16000, "past every limit a card ever had"
    job = _claude(decision_reason="Bash(git push:*) asks")
    ev = next(e for e in job.events if e["type"] == "permission")
    board = butler._cards({}, job)[0]
    snap = job.snapshot(0)["pending"][0]
    for card in (ev, board, snap):
        assert card["detail"] == LONG
        assert card["cmd"] == {"complete": True, "digest": askcmd.digest(LONG), "reason": "Bash(git push:*) asks"}
    assert job.pending[0]["input"] == {"command": LONG}, "what runs is the request, untouched"


def test_only_a_command_gets_a_command_record():
    assert askcmd.of_claude("mcp__x__run", {"input": {"command": "ls"}}) == {}
    assert askcmd.of_claude("Read", {"input": {"file_path": "/a"}}) == {}
    assert askcmd.of_claude("Bash", {"input": None}) == {}
    assert askcmd.of_claude("Monitor", {"input": {"command": "tail -f x"}})["cmd"]["complete"]


def test_find_needs_the_session_the_job_and_the_request(monkeypatch):
    a, b = _claude("ac2", "cx-1", "ls a"), _claude("ac3", "cx-1", "ls b")
    monkeypatch.setattr(runner, "get_job", lambda jid: {"ac2": a, "ac3": b}.get(jid))
    got = askcmd.find("s-ac2", "ac2", "cx-1")
    assert (got["text"], got["session_id"], got["job_id"], got["request_id"]) == ("ls a", "s-ac2", "ac2", "cx-1")
    assert askcmd.find("s-ac3", "ac3", "cx-1")["text"] == "ls b"
    assert askcmd.find("s-ac3", "ac2", "cx-1") is None and askcmd.find("", "ac2", "cx-1") is None
    a.clear_pending()
    assert askcmd.find("s-ac2", "ac2", "cx-1") is None, "answered: a late result has nowhere to go"


def test_a_machine_on_older_code_still_gives_its_whole_command():
    """Its event is cut and has no record; its pending card holds the input whole."""
    entry = {"request_id": "r1", "kind": "permission", "tool_name": "Bash", "summary": LONG[:120],
             "input": {"command": LONG}}
    old = {"type": "permission", "request_id": "r1", "tool_name": "Bash", "summary": LONG[:120], "detail": LONG[:16000]}
    assert askcmd.record({**askcmd.backfill(old, [entry]), "kind": "permission"})["text"] == LONG
    assert askcmd.backfill(old, []) is old and "backfill" in inspect.getsource(node_run._follow)
    assert askcmd.wire({**entry, "tool_name": "Edit"}) == {}


def test_an_older_machines_summary_is_never_taken_for_the_command():
    """What bridges before `cmd` put on a card: Codex with no command (its summary is the
    reason), and a git level's ask, cut at 2,000 with its reason in `detail`."""
    bare = {"request_id": "cx-1", "kind": "permission", "tool_name": "Bash", "summary": "wants the network",
            "input": {"command": "", "cwd": "/w", "reason": "wants the network"}}
    for card in (bare, {**bare, "input": None}, {k: v for k, v in bare.items() if k != "input"}):
        rec = askcmd.record(card)
        assert rec["complete"] is False and rec["text"] == "wants the network"
    git = {"request_id": "gw-1", "kind": "permission", "tool_name": "Bash", "detail": "Level is ASK."}
    cut = askcmd.record({**git, "summary": "g" * 200, "input": {"command": "g" * 2000}})
    assert cut["complete"] is False and cut["reason"] == "Level is ASK."
    short = {**git, "summary": "git push", "input": {"command": "git push"}}
    ev = {"type": "permission", **{k: v for k, v in short.items() if k not in ("kind", "input")}}
    for rec in (askcmd.record(short), askcmd.record({**askcmd.backfill(ev, [short]), "kind": "permission"})):
        assert (rec["text"], rec["complete"], rec["reason"]) == ("git push", True, "Level is ASK.")
    # An ACP agent names its card by the call's title; a file card of its stays no command.
    acp = {"request_id": "acp-1", "kind": "permission", "tool_name": "make && …", "summary": "make && …"}
    assert askcmd.record({**acp, "input": {"command": "make && make push"}})["text"] == "make && make push"
    assert askcmd.record({**acp, "input": {"path": "a.txt"}}) is None


def test_a_snapshot_keeps_the_agents_raw_request_in_the_process():
    job = runner.Job("ac4", 555)
    job.add_pending({"request_id": "cx-1", "kind": "permission", "codex_params": {"command": "KEY=raw"},
                     "acp_rpc_id": 3, "options": [{"name": "Always KEY=raw"}]})
    assert "raw" not in str(job.snapshot(0)) and job.pending[0]["codex_params"]


def test_a_butler_reads_a_cards_summary_not_its_command(monkeypatch):
    """The board shows the user the command; the agent that manages the task never gets it."""
    job = _claude("ac5")
    task = {"id": "t", "seq": 1, "title": "T", "brief": "", "session": None}
    row = {"live": "needs", "cards": butler._cards({}, job), "branch": "", "pr": None}
    monkeypatch.setattr(butler, "find", lambda *a, **k: task)
    monkeypatch.setattr(butler, "view_task", lambda t: row)
    monkeypatch.setattr(butler_updates, "page", lambda *a, **k: {"items": []})
    name = next(n for n, f in vars(butler_updates).items() if isinstance(f, types.FunctionType)
                and "instructions_latest_first" in inspect.getsource(f))
    got = getattr(butler_updates, name)({"id": "b"}, {})
    assert got["cards"][0]["summary"] and "git push origin HEAD" not in str(got)
    assert not {"input", "detail", "cmd"} & set(got["cards"][0])
