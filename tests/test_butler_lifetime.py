"""Reproduce the scale and failure modes of a long-lived Butler without live data or agents."""
import json
import time
from contextlib import closing

import pytest

from bridge import (butler, butler_archive, butler_continuity, butler_journal,
                    butler_updates, gateway, multi_api, runner, store)
from tests.test_butler import CHAT, _no_tasks_left, b  # noqa: F401
from tests.test_butler_follow import _call, _say
from tests.test_spinoffs import runs, world  # noqa: F401


def test_new_tools_only_belong_to_a_butler(b):
    names = {"butler_" + n for n in ("briefing", "checkpoint", "changes", "history", "health", "search_tasks", "reopen")}
    assert names <= gateway.tool_names(b.s)
    assert not names & gateway.tool_names(b.world.s)
    for name in names:
        with pytest.raises(butler.Refused):
            butler.tool(b.world.s, name, {})
    assert "butler_changes" in butler.NOTE and "butler_checkpoint" in butler.NOTE


def test_changes_page_late_events_replays_and_new_attempts_never_acknowledge_reports(b):
    t, = butler.add(b.s, [{"title": "Orders"}])
    sid = t["session"]
    turn = _say(sid, "Investigate", events=[
        {"type": "thinking", "text": "PRIVATE"},
        {"type": "tool", "input": "PRIVATE"},
        *[{"type": "text", "text": f"Reading {i}"} for i in range(14)],
        {"type": "report", "title": "Migration", "snapshot": "x" * 8300 + "rollback steps"},
        {"type": "result", "result": "Staging checked"}])
    initial = _call(b, "changes", task=1)
    assert initial["more"] and len(initial["items"]) == butler_journal.PAGE
    store.init()
    rest = _call(b, "changes", task="#1")
    assert not rest["more"] and rest["from"] == initial["next"]
    assert rest["items"][-1]["body"] == "Staging checked"
    assert rest["turn"] == turn and rest["status"] == "done"
    assert "PRIVATE" not in str([initial, rest, _call(b, "history")])
    assert _call(b, "changes", task=1, after="start") == initial
    assert _call(b, "changes", task=1)["items"] == []
    report = rest["items"][-2]
    body = report["body"]
    while "offset" in report:
        report = _call(b, "history", source=report["source"], offset=report["offset"])
        body += report["body"]
    assert body == "x" * 8300 + "rollback steps"
    _say(sid, "New instructions")
    store.append_event(sid, turn, {"type": "text", "text": "Late finding"})
    rows = _call(b, "changes", task="#1")["items"]
    assert [r["body"] for r in rows] == ["New instructions", "Late finding"]
    assert butler_updates.summary(b.s["id"])["unread"] == 1
    butler.update(b.s, "1", "failed")
    butler.update(b.s, "1", "queued")
    new = butler.task(t["id"])["session"]
    assert new != sid
    _say(new, "Retry")
    with pytest.raises(butler.Refused):
        _call(b, "changes", task=1, after=rest["next"])
    assert [r["body"] for r in _call(b, "changes", task=1)["items"]] == ["Retry"]
    assert _call(b, "search_tasks", query="rollback steps")["items"][0]["task"] == 1
    assert _call(b, "history", query="rollback steps")["items"][0]["session"] == sid


def test_automatic_briefing_after_compaction_uses_latest_decisions_and_public_evidence(b):
    sid = b.s["id"]
    t, = butler.add(b.s, [{"title": "Ship to EU"}])
    old = _say(sid, "Use Dublin")
    choice = _call(b, "remember", topic="region", kind="decision", source=old, quote="Use Dublin")
    assert "Dublin" in butler_continuity.prefix(b.s, "Continue")
    assert not butler_continuity.prefix(b.s, "Next")
    new = _say(sid, "Use Frankfurt instead")
    _call(b, "remember", topic="region", kind="decision", source=new, quote="Use Frankfurt", replaces=choice["id"])
    _say(t["session"], "Plan", events=[{"type": "report", "snapshot": "Rollback takes 45 seconds."}])
    source = _call(b, "changes", task=1)["items"][-1]["source"]
    args = dict(kind="finding", source=source, quote="Rollback takes 45 seconds.")
    note = _call(b, "checkpoint", **args)
    assert note == _call(b, "checkpoint", **args)
    assert note["task"] == t["id"]
    with pytest.raises(butler.Refused):
        _call(b, "checkpoint", source=source, quote="All safe", kind="finding")
    with pytest.raises(butler.Refused):
        _call(b, "remember", topic="policy", kind="decision", source=source, quote=args["quote"])
    butler_continuity.observed(sid, True, True)
    store.init()
    assert not butler_continuity.prefix(b.s, "/compact")
    prompt = butler_continuity.prefix(b.s, "Continue")
    assert "Use Frankfurt" in prompt and "Dublin" not in prompt
    assert args["quote"] in prompt and source in prompt and "Ship to EU" in prompt
    assert not butler_continuity.prefix(b.s, "Again")
    assert all("briefing" not in m["text"] for m in _call(b, "recall")["human_messages"])
    assert _call(b, "health")["compactions_observed"] == 1
    butler_continuity.observed(sid, False, False)
    assert butler_continuity.prefix(b.s, "Retry")


def test_checkpoint_cannot_cross_boards_or_turn_an_agent_promise_into_consent(b):
    _say(b.s["id"], "Status", events=[{"type": "text", "text": "I will check later"}])
    item = _call(b, "history")["items"][0]
    promise = _call(b, "checkpoint", kind="promise", source=item["source"], quote=item["body"])
    assert _call(b, "health")["agent_promises"] == 1
    with pytest.raises(butler.Refused):
        butler.add(b.s, [{"title": "Abuse", "decisions": [promise["id"]]}])
    private = b.world.s["id"]
    turn = _say(private, "Private")
    seq = store.append_event(private, turn, {"type": "text", "text": "Other project"})
    for tool in ("history", "checkpoint"):
        with pytest.raises(butler.Refused):
            _call(b, tool, source=f"{turn}:{seq}", quote="Other project", kind="finding")
    _say(b.s["id"], "Proof?", events=[{"type": "result", "result": "Checked"}])
    answer = _call(b, "history")["items"][0]
    _call(b, "checkpoint", kind="resolved", source=answer["source"], quote="Checked", replaces=promise["id"])
    assert _call(b, "health")["agent_promises"] == 0
    assert not _call(b, "briefing")["agent_promises"]


def test_archiving_protects_unread_reports_promises_failures_and_dependencies(b, monkeypatch):
    monkeypatch.setattr(butler_archive, "WORKING_SET", 5)
    monkeypatch.setattr(butler_archive, "RECENT", 0)
    jobs = butler.add(b.s, [{"title": f"Job {i}"} for i in range(5)])
    _say(jobs[0]["session"], "run", events=[{"type": "report", "title": "Invoice totals", "snapshot": "45 rows"}])
    human = _say(jobs[1]["session"], "I'll test it on my phone.")
    promise = _call(b, "remember", kind="commitment", topic="phone", quote="I'll test it", source=human)
    for k in range(1, 6):
        butler.update(b.s, str(k), "failed" if k == 3 else "done")
    free = jobs[4]
    new, = butler.add(b.s, [{"title": "New", "after": "#4"}])
    assert new["seq"] == 6 and new["state"] == "running"
    assert [t["seq"] for t in butler.tasks(b.s["id"])] == [1, 2, 3, 4, 6]
    assert _call(b, "search_tasks", archived=True)["items"][0]["task"] == 5
    assert _call(b, "health")["archived"] == 1
    assert _call(b, "briefing")["owner_followups"][0]["id"] == promise["id"]
    assert _call(b, "briefing")["failed"][0]["task"] == 3
    before = len(b.runs)
    restored = _call(b, "reopen", task="#5")
    assert restored["session"] == free["session"] and not restored["started_work"]
    assert not butler.task(free["id"])["cleared"] and len(b.runs) == before
    butler.tell(b.s, "#5", "Continue this work")
    assert b.sent[-1]["sid"] == free["session"]
    assert butler_updates.summary(b.s["id"])["unread"] == 1
    assert _call(b, "search_tasks", query="Invoice totals")["items"][0]["source"]


def test_hard_limit_rolls_back_partial_archive_then_reading_frees_the_slot(b, monkeypatch):
    monkeypatch.setattr(butler, "MAX_TASKS", 2)
    a, d = butler.add(b.s, [{"title": "One"}, {"title": "Two"}])
    _say(d["session"], "Report", events=[{"type": "text", "text": "Migration analysis"}])
    for n in ("1", "2"):
        butler.update(b.s, n, "done")
    with pytest.raises(butler.Refused):
        butler.add(b.s, [{"title": "Three"}, {"title": "Four"}])
    assert not butler.task(a["id"])["cleared"]
    butler_updates.read(b.s, [butler_updates.page(b.s)["items"][0]["id"]])
    assert [t["seq"] for t in butler.add(b.s, [{"title": "Three"}, {"title": "Four"}])] == [3, 4]


def test_apex_size_board_keeps_monotonic_numbers_and_small_pages(b):
    now = time.time()
    with closing(store._connect()) as c:
        c.execute("BEGIN")
        c.executemany("INSERT INTO butler_tasks(id,butler,seq,title,state,created,updated) VALUES(?,?,?,?,'done',?,?)",
                      [(f"fixture-{i}", b.s["id"], i, f"File {i}.py", now, now) for i in range(1, 201)])
        c.executemany("INSERT INTO turns(id,session_id,seq,prompt,status,started,sent_by) VALUES(?,?,?,'','done',?,?)",
                      [(f"{b.s['id']}-{i}", b.s["id"], i, now, butler.FOLLOW_SENT_BY if i < 336 else None)
                       for i in range(526)])
        c.commit()
    assert butler.add(b.s, [{"title": "One more"}])[0]["seq"] == 201
    health = _call(b, "health")
    assert health["turns"] == 526 and health["automatic_followups"] == 336
    assert health["visible"] == 60 and health["archived"] == 141
    page = _call(b, "search_tasks", archived=True)
    again = _call(b, "search_tasks", archived=True, before=page["before"])
    assert min(x["task"] for x in page["items"]) > max(x["task"] for x in again["items"])
    assert len(json.dumps(_call(b, "briefing"))) < 4000
    response, code = multi_api.get("butler", {"session": [b.s["id"]]}, CHAT)
    assert code == 200 and response["health"]["archived"] == 141


def test_runner_detects_context_shrink_in_the_middle_of_a_turn(b):
    job = runner.Job("test", CHAT)
    job.butler_context = True
    for tokens in (350000, 50000, 300000):
        runner._handle_event(job, {"type": "assistant", "message": {"usage": {"input_tokens": tokens}, "content": []}})
    assert job.context_shrank and not job.compacted
    runner._handle_event(job, {"type": "system", "subtype": "compact_boundary"})
    assert job.compacted


def test_unrecorded_corrections_survive_refresh_without_becoming_decisions(b):
    sid = b.s["id"]
    _say(sid, "This budget applies to staging only.")
    _say(sid, "A machine message", by=butler.FOLLOW_SENT_BY)
    current = _say(sid, "Deploy when ready")
    first = butler_continuity.prefix(b.s, "Deploy when ready", current_turn=current)
    assert "staging only" in first and "machine message" not in first and "Deploy when" not in first
    assert not _call(b, "briefing")["owner_choices"]
    assert not butler_continuity.prefix(b.s, "hello")
    butler_continuity.observed(sid, False, True, shrank=True)
    assert "staging only" in butler_continuity.prefix(b.s, "continue")
    assert _call(b, "health")["compactions_observed"] == 0
    for _ in range(butler_continuity.REFRESH_TURNS):
        _say(sid, "routine", by=butler.FOLLOW_SENT_BY)
    assert "staging only" in butler_continuity.prefix(b.s, "continue")


def test_long_instructions_and_steers_have_retrievable_ends_and_no_agent_authority(b):
    t, = butler.add(b.s, [{"title": "Orders"}])
    long = "x" * 800 + " do not publish"
    _say(t["session"], long, events=[{"type": "steer", "text": long}])
    for event in _call(b, "changes", task=1)["items"]:
        more = _call(b, "history", source=event["source"], offset=event["offset"])
        assert event["body"] + more["body"] == long
        with pytest.raises(butler.Refused):
            _call(b, "checkpoint", source=event["source"], quote="do not publish", kind="promise")
    with pytest.raises(butler.Refused):
        _call(b, "history", source="prompt:" + _say(b.world.s["id"], "Private"))
    with pytest.raises(butler.Refused):
        _call(b, "history", before=-1)


def test_real_turn_start_injects_evidence_only_into_the_butler_prefix(world, monkeypatch):
    from bridge import titler
    monkeypatch.setattr(titler, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_register", lambda job: None)
    monkeypatch.setattr(runner, "_run_streaming", lambda *a: None)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    monkeypatch.setattr(runner.state, "acquire_run", lambda *a: True)
    sid = world.s["id"]
    butler.elevate(world.s)
    _say(sid, "Keep these records local.")
    job = runner.start_streaming_job(CHAT, "Review work", [], project=world.shop, session_id=sid)
    assert job.butler_context and "Keep these records local" in job.prefix
    assert "Review work" not in job.prefix
    assert store.last_turn(sid)["prompt"] == "Review work"
    store.finish_turn(job.id, "done", None, 1)


def test_changes_link_the_result_even_when_it_duplicates_a_previous_page(b):
    t, = butler.add(b.s, [{"title": "Check release"}])
    sid = t["session"]
    turn = _say(sid, "Run", events=[{"type": "text", "text": "Release verified"}])
    _call(b, "changes", task=1)
    store.append_event(sid, turn, {"type": "result", "result": "Release verified"})
    changes = _call(b, "changes", task=1)
    assert not changes["items"]
    result = _call(b, "history", source=changes["result_source"])
    assert result["body"] == "Release verified"
    butler.tool(b.s, "butler_task", dict(task="1", turn=turn, state="done", note="Checked", evidence=result["body"]))
    assert butler.task(t["id"])["state"] == "done"


def test_an_old_unresolved_promise_is_reachable_beyond_the_first_briefing(b):
    for i in range(7):
        quote = f"I'll check service {i}."
        tid = _say(b.s["id"], quote)
        _call(b, "remember", topic=f"Check {i}", kind="commitment", source=tid, quote=quote)
    first = _call(b, "briefing")
    second = _call(b, "briefing", page=first["next_page"])
    assert len(first["owner_followups"]) == 4 and len(second["owner_followups"]) == 3
    assert "service 0" in second["owner_followups"][-1]["quote"]
    assert "next_page" not in second


def test_node_board_and_telegram_read_health_from_the_owning_machine(b, monkeypatch):
    from bridge import dispatch, node_client
    sid = b.s["id"]
    calls = []

    def node_get(node, method, path, **kw):
        calls.append((node, method, path, kw["query"]))
        if path.endswith("updates"):
            return {"items": [{"task": 12, "kind": "report", "title": "Orders",
                               "heading": "Migration", "body": "Recheck the IDs"}]}
        return {"butler": {"id": "there"}, "health": {"turns": 526, "archived": 140, "capacity": 200},
                "tasks": []}

    monkeypatch.setattr(dispatch.state, "project_key", lambda chat: "/shop")
    monkeypatch.setattr(store, "list_sessions", lambda *a, **k: [b.s])
    monkeypatch.setattr(butler, "_remote", lambda s: ("arda", "there"))
    monkeypatch.setattr(node_client, "api", node_get)
    text, target = dispatch.handle_butler_command(CHAT, "/butler")
    assert target == sid and "140 archived" in text and "526 turns" in text
    assert calls[-1] == ("arda", "GET", "/local/butler", "session=there")
    assert "Recheck the IDs" in dispatch.handle_butler_command(CHAT, "/butler updates")[0]
    assert not butler_continuity.prefix(b.s, "no local briefing")
