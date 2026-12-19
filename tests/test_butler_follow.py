"""Large-board regressions. Use real journal rows and task routes with no provider or live node."""
import json
import threading
import time
import uuid
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_updates, gateway, gateway_tools, multi_api,
                    retro_review, runner, store)
from tests.test_butler import CHAT, FakeJob, _end, _no_tasks_left, b  # noqa: F401
from tests.test_retro_node import hub  # noqa: F401
from tests.test_spinoffs import runs, world  # noqa: F401


def _say(sid, text, by="dashboard", events=()):
    tid = uuid.uuid4().hex
    store.start_turn(sid, tid, text, None, sent_by=by)
    for e in events:
        store.append_event(sid, tid, e)
    store.finish_turn(tid, "done", None, None)
    return tid


def _call(b, tool, **kw):
    return json.loads(butler.tool(b.s, "butler_" + tool, kw))


def test_clearing_does_not_release_failed_work_or_erase_history(b, monkeypatch):
    monkeypatch.setattr(butler, "MAX_TASKS", 2)
    a, d = butler.add(b.s, [{"title": "migration"}, {"title": "deploy", "after": "1"}])
    _end(a["session"], "error", "Restore from backup first")
    butler.update(b.s, "1", "failed")
    assert butler.remove_finished(b.s) == 1
    assert butler.remove_finished(b.s) == 0
    butler.pump(b.s["id"])
    assert butler.tasks(b.s["id"])[0]["state"] == "waiting"
    assert "Restore from backup first" in str(retro_review._history(b.s, 0, time.time()))
    assert _call(b, "inspect", task="#1")["result"] == "Restore from backup first"
    butler.update(b.s, "#1", "queued")
    assert butler.task(a["id"])["session"] != a["session"]
    assert "Restore from backup first" in str(retro_review._history(b.s, 0, time.time()))
    assert "Restore from backup first" in str(butler_updates.page(b.s))
    butler.update(b.s, "#1", "done")
    assert butler.task(d["id"])["state"] == "running"
    butler.remove_finished(b.s)
    assert butler.add(b.s, [{"title": "follow-up"}])[0]["seq"] == 3


def test_missing_dependency_stays_blocked(b):
    a, d = butler.add(b.s, [{"title": "check"}, {"title": "deploy", "after": 1}])
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_tasks WHERE id=?", (a["id"],))
    butler.pump(b.s["id"])
    assert butler.task(d["id"])["state"] == "waiting"
    assert "Missing prerequisite" in butler.status_text(b.s, "attention")


def test_outcome_uses_goal_and_evidence_and_rejects_stale_completion(b):
    t, = butler.add(b.s, [{"title": "Release", "brief": "Build and deploy to Dublin"}])
    sid = t["session"]
    job = _end(sid, result="The release failed.\n" + "x" * 2500 + "\nBuild tests passed.")
    butler.turn_ended(job, resumed=False)
    b.fire()
    prompt = b.sent[0]["prompt"]
    assert "deploy to Dublin" in prompt and "release failed" in prompt and butler.QUIET in prompt
    first = _call(b, "inspect", task="#1")
    assert first["result"].startswith("The release failed") and first["brief"].endswith("Dublin")
    done = {"task": "#1", "state": "done", "note": "Dublin is live"}
    with pytest.raises(butler.Refused):
        butler.tool(b.s, "butler_task", done)
    _end(sid, "error", "No access")
    for result in (first, _call(b, "inspect", task="#1")):
        with pytest.raises(butler.Refused):
            butler.tool(b.s, "butler_task", dict(done, turn=result["turn"]))
    _end(sid, result="Release live on Dublin. Probe returned 200.")
    current = _call(b, "inspect", task="#1")
    with pytest.raises(butler.Refused):
        butler.tool(b.s, "butler_task", dict(done, turn=current["turn"], evidence="Unverified claim"))
    assert "done" in butler.tool(b.s, "butler_task", dict(done, turn=current["turn"], evidence="Probe returned 200"))
    assert "Probe returned 200" in butler.task(t["id"])["note"]


def test_attention_and_changes_filter_before_enriching(b, monkeypatch):
    a, c = butler.add(b.s, [{"title": "First"}, {"title": "Other"}])
    butler.update(b.s, "1", "done")
    since = time.time()
    _end(c["session"])
    calls = []
    monkeypatch.setattr(butler, "_plan", lambda t, s: calls.append(t["id"]))
    for kw in (dict(which="attention"), dict(which="#2"), dict(since=since)):
        assert "Other" in butler.tool(b.s, "butler_status", kw)
        assert calls == [c["id"]]
        calls.clear()
    assert "First" in butler.tool(b.s, "butler_status", {})
    assert set(calls) == {a["id"], c["id"]}


def test_memory_exact_quotes_scope_reversal_and_personal_follow_up(b, monkeypatch):
    assert {"butler_inspect", "butler_remember", "butler_recall"} <= gateway.tool_names(b.s)
    sid = b.s["id"]
    source = _say(sid, "Use Dublin for hosting.")
    fake = _say(sid, "Use staging", by=butler.FOLLOW_SENT_BY)
    _say(b.world.s["id"], "Unrelated hosting request")
    assert [r["source"] for r in _call(b, "recall", query="hosting")["human_messages"]] == [source]
    with pytest.raises(butler.Refused):
        _call(b, "remember", topic="region", source=fake, quote="Use staging", kind="decision")
    with pytest.raises(butler.Refused):
        _call(b, "remember", topic="region", source=source, quote="Frankfurt", kind="decision")
    old = _call(b, "remember", topic="region", source=source, quote="Use Dublin", kind="decision")
    new = _say(sid, "Move to Frankfurt.")
    choice = _call(b, "remember", topic="region", source=new, quote="Move to Frankfurt", kind="decision", replaces=old["id"])
    with pytest.raises(butler.Refused):
        butler.add(b.s, [{"title": "Site", "decisions": [old["id"]]}])
    t, = butler.add(b.s, [{"title": "Site", "decisions": [choice["id"]]}])
    assert "Frankfurt" in t["brief"] and "Dublin" not in t["brief"]
    local = _say(t["session"], "Keep this site in the EU", by="miniapp")
    scoped = _call(b, "remember", topic="region", source=local, quote="Keep this site in the EU", kind="decision")
    with pytest.raises(butler.Refused):
        butler.add(b.s, [{"title": "Unrelated", "decisions": [scoped["id"]]}])
    sid2 = _say(sid, "I will test on a phone")
    promise = _call(b, "remember", topic="phone test", kind="commitment", source=sid2, quote="I will test on a phone")
    seen = []
    monkeypatch.setattr(retro_review, "_call", lambda *a: seen.extend(a[-1]) or {"items": []})
    monkeypatch.setattr(retro_review.profiles, "refusal", lambda *a: None)
    now = time.time()
    retro_review.review(b.s, {"since": now, "created": now}, [], [], threading.Event(), lambda *_: None, 10)
    assert any(r["type"] == "promise" for r in seen)
    ack = _say(sid, "OK")
    with pytest.raises(butler.Refused):
        _call(b, "remember", topic="phone test", kind="acknowledged", source=ack, quote="OK", replaces=promise["id"])
    finished = _say(sid, "The phone test passed")
    _call(b, "remember", topic="phone test", kind="completed", source=finished, quote="test passed", replaces=promise["id"])
    assert [r["kind"] for r in _call(b, "recall", query="phone")["records"]] == ["completed"]


def test_exact_answer_bound_to_question_task_and_latest_choice(b, monkeypatch):
    t, = butler.add(b.s, [{"title": "Host"}])
    q = {"header": "Env", "question": "Target?", "options": [{"label": "staging"}, {"label": "production"}]}
    job = FakeJob(t["session"], [{"request_id": i, "kind": "question", "questions": [q]} for i in ("q1", "q2")])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    answers = [{"header": "Env", "labels": ["staging"]}]
    assert _call(b, "inspect", task="1")["cards"][0]["questions"][0]["options"] == q["options"]
    for words in ("yes", "staging", "#1 not staging", "#1 staging", "#2 Env: staging", "#1 Env: production"):
        key = _say(b.s["id"], words)
        with pytest.raises(butler.Refused):
            butler.answer(b.s, "1", answers, "q2", key)
    source = _say(b.s["id"], "#1 Env: staging")
    with pytest.raises(butler.Refused):
        butler.answer(b.s, "1", answers, "q2", source)
    job.pending[0]["questions"] = [dict(q, header="Backup")]
    for request, reply in [("", answers), ("closed", answers), ("q2", [{"header": "Env", "labels": ["unknown"]}])]:
        with pytest.raises(butler.Refused):
            butler.answer(b.s, "1", reply, request, source)
    assert not job.answered
    butler.answer(b.s, "1", answers, "q2", source)
    assert job.answered[0][0] == "q2"
    _say(b.s["id"], "#1 production")
    with pytest.raises(butler.Refused):
        butler.answer(b.s, "1", answers, "q1", source)


def test_an_answer_without_its_source_says_what_to_pass_and_that_the_card_waits(b, monkeypatch):
    """A Butler that left out `source` was told only "cite a reply", believed it had passed
    the answer on, and the child sat on its card (2026-12-19)."""
    t, = butler.add(b.s, [{"title": "Prod"}])
    q = {"header": "Env", "question": "Target?", "options": [{"label": "staging"}]}
    job = FakeJob(t["session"], [{"request_id": "q1", "kind": "question", "questions": [q]}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    with pytest.raises(butler.Refused) as e:
        butler.answer(b.s, "1", [{"header": "Env", "labels": ["staging"]}], "q1", None)
    assert "`source`" in str(e.value) and "butler_recall" in str(e.value) and "still open" in str(e.value)
    assert not job.answered


def test_your_answer_in_the_butlers_chat_reaches_the_task_by_itself(b, monkeypatch):
    """Prod B sat on its card after you answered the Butler's copy of it, because only
    the Butler model could pass it on and its call was refused (2026-12-19)."""
    t1, t2 = butler.add(b.s, [{"title": "Prod B"}, {"title": "Prod C"}])
    merge = {"header": "Ranker !6", "question": "When?", "options": [{"label": "After launch"}, {"label": "Merge now"}]}
    other = {"header": "Region", "question": "Where?", "options": [{"label": "teh-1"}]}
    jobs = {t1["session"]: FakeJob(t1["session"], [{"request_id": "c1", "kind": "question", "questions": [merge]}]),
            t2["session"]: FakeJob(t2["session"], [{"request_id": "c2", "kind": "question", "questions": [other]}])}
    monkeypatch.setattr(runner, "live_job", lambda sid: jobs.get(sid))
    mine = [{"header": "Ranker !6", "labels": ["After launch"]}, {"header": "Refresh", "labels": ["Not yet"]}]
    assert butler.forward(t1["session"], mine) is None, "only an answer in the Butler's own chat"
    assert butler.forward(b.s["id"], [{"header": "Refresh", "labels": ["Not yet"]}]) is None, "no pick for its header"
    assert butler.forward(b.s["id"], mine) == "task #1"
    assert jobs[t1["session"]].answered == [("c1", "allow", [mine[0]], None)]
    assert jobs[t2["session"]].answered == [], "a card the answer doesn't fit stays"
    said = butler.answer(b.s, "1", mine[:1], "c1", None)
    assert said.startswith("Already done"), "the Butler's own try afterwards says so, not 'refused'"


def test_options_the_butler_reworded_still_reach_the_task_in_your_words(b, monkeypatch):
    """Prod C's card said "You prune, then I retry"; the Butler's copy said "Task
    prunes, then retries", and that was what you picked (2026-12-19)."""
    t, = butler.add(b.s, [{"title": "Prod C"}])
    q = {"header": "teh-1 image", "question": "How?", "options": [{"label": "You prune, then I retry"}]}
    job = FakeJob(t["session"], [{"request_id": "c9", "kind": "question", "questions": [q]}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    mine = [{"header": "teh-1 image", "labels": ["Task prunes, then retries"], "notes": "merge longstreet too"}]
    assert butler.forward(b.s["id"], mine) == "task #1"
    assert job.answered == [("c9", "allow", mine, None)]


def test_a_butler_card_with_reworded_headers_reaches_the_same_card_not_a_lookalike(b, monkeypatch):
    """Task #34's card asked "Read (a)"; the Butler's copy asked "Candidate read", so
    no header matched and the answer sat in the Butler's chat (2026-12-19)."""
    def q(header, text, *labels):
        return {"header": header, "question": text, "options": [{"label": x} for x in labels]}
    theirs = [q("Timeouts", "Re-ranker serial timeouts (b)/(c), today fetch 50 ms (60 on teh-2) and Findora's call 80 ms.",
                "fetch 300 / call 350 (Recommended)", "fetch 250 / call 300", "Keep 50–60 / 80"),
              q("Read (a)", "The candidate read (a): set it to 1,200 ms like favourite locations / frequent pins / history?",
                "1,200 ms like FL/FP/history (Recommended)", "Same as the fetch value")]
    lookalike = [q("Region", "Which cluster gets the canary first, given the quota?", "teh-1", "teh-2", "Both"),
                 q("Alerts", "Page on-call for the canary's errors?", "Yes", "No")]
    asked = [q("Timeouts", "Re-ranker timeouts that run after ES: today the re-ranker's DB read is 50 ms (60 on teh-2) "
               "and Findora's whole call is 80 ms.", "read 300 / call 350 (Recommended)", "read 250 / call 300", "Keep 50–60 / 80"),
             q("Candidate read", "Findora's candidate read (runs alongside ES): set it to 1,200 ms like the history, "
               "saved-places and frequent-places reads?", "1,200 ms like the others (Recommended)", "Same as the re-ranker read")]
    t1, t2 = butler.add(b.s, [{"title": "Timeouts"}, {"title": "Canary"}])
    jobs = {t1["session"]: FakeJob(t1["session"], [{"request_id": "r34", "kind": "question", "questions": theirs}]),
            t2["session"]: FakeJob(t2["session"], [{"request_id": "r35", "kind": "question", "questions": lookalike}])}
    monkeypatch.setattr(runner, "live_job", lambda sid: jobs.get(sid))
    mine = [{"header": "Timeouts", "labels": ["read 300 / call 350 (Recommended)"]},
            {"header": "Candidate read", "labels": ["1,200 ms like the others (Recommended)"]}]
    assert butler.forward(b.s["id"], mine, asked) == "task #1"
    assert jobs[t1["session"]].answered == [("r34", "allow", [
        {"header": "Timeouts", "labels": ["read 300 / call 350 (Recommended)"]},
        {"header": "Read (a)", "labels": ["1,200 ms like the others (Recommended)"]}], None)]
    assert jobs[t2["session"]].answered == []


def test_an_answer_two_cards_fit_is_left_to_the_butler(b, monkeypatch):
    t1, t2 = butler.add(b.s, [{"title": "A"}, {"title": "B"}])
    q = {"header": "Go", "question": "Ship?", "options": [{"label": "Yes"}]}
    jobs = {t["session"]: FakeJob(t["session"], [{"request_id": t["seq"], "kind": "question", "questions": [q]}])
            for t in (t1, t2)}
    monkeypatch.setattr(runner, "live_job", lambda sid: jobs.get(sid))
    assert butler.forward(b.s["id"], [{"header": "Go", "labels": ["Yes"]}]) is None
    assert not any(j.answered for j in jobs.values())


def test_public_work_in_progress_is_searchable_and_read_only_on_explicit_tap(b, hub, monkeypatch):
    proxy, _ = hub
    t, = butler.add(b.s, [{"title": "Orders"}])
    sid, tid = t["session"], uuid.uuid4().hex
    store.start_turn(sid, tid, "internal instruction", None)
    for event in [{"type": "thinking", "text": "hidden thought"}, {"type": "tool_done", "output": "private"},
                  {"type": "text", "text": "Finding: 14 orders have no owner. Backfill before migration."},
                  {"type": "report", "title": "Migration report", "snapshot": "Every row reconciles."},
                  {"type": "data", "title": "Records per region", "view": "chart"}]:
        store.append_event(sid, tid, event)
    monkeypatch.setattr(butler_updates, "PAGE", 2)

    def fetch(**kw):
        got, status = multi_api.get("butler/updates", {"session": [proxy], **kw}, CHAT)
        assert status == 200, got
        return got

    assert butler.view(b.s)["updates"] == {"unread": 1, "highlight": "#1 · Records per region"}
    page = fetch()
    assert [i["kind"] for i in page["items"]] == ["data", "report"]
    assert page["items"][1]["body"] == "Every row reconciles."
    tail = fetch(before=[str(page["before"])])
    assert len(tail["items"]) == 1 and "14 orders" in tail["items"][0]["body"]
    assert "private" not in str(tail) and "hidden" not in str(tail)
    assert fetch(query=["backfill"]) == tail
    ids = [i["id"] for i in page["items"]]
    assert multi_api.post("butler/read", {"session_id": proxy, "ids": ids}, CHAT)[1] == 200
    assert fetch(mode=["unread"]) == tail
    assert fetch(mode=["highlights"]) == tail
    assert multi_api.post("butler/read", {"session_id": proxy, "ids": [0]}, CHAT)[1] == 400
    assert multi_api.get("butler/updates", {"session": [proxy]}, CHAT + 1)[1] == 404
    for ev in ({"type": "text", "text": "Applied"}, {"type": "result", "result": "Applied"}):
        store.append_event(sid, tid, ev)
    assert len(fetch(query=["Applied"])["items"]) == 1
    butler.update(b.s, "1", "done")
    butler.remove_finished(b.s)
    assert len(fetch(query=["orders"])["items"]) == 2
    unread = fetch(mode=["unread"])
    butler_updates.read(b.s, [i["id"] for i in unread["items"]])
    assert butler_updates.summary(b.s["id"]) == {"unread": 0}


def test_a_report_is_readable_after_worktree_removal(b, tmp_path):
    t, = butler.add(b.s, [{"title": "Migrate"}])
    path = tmp_path / "report.md"
    path.write_text("# Migration\nBack up the orders table.")
    sid = t["session"]
    output = []
    gateway_tools._report(dict(id=sid, cwd=str(tmp_path)), SimpleNamespace(add=output.append),
                          {"path": "report.md", "title": "Orders"})
    path.unlink()
    _say(sid, "Run migration", events=output)
    report, = butler_updates.page(b.s, mode="reports")["items"]
    assert "orders table" in report["body"]


def test_quiet_ends_wake_waiters_and_never_hide_a_decision_or_error(b, monkeypatch):
    from bridge import channel, goals, waits
    woke, told = [], []
    monkeypatch.setattr(channel, "quiet_ping", lambda sid: False)
    monkeypatch.setattr(goals, "verdict", lambda job: None)
    monkeypatch.setattr(waits, "get", lambda sid: None)
    monkeypatch.setattr(waits, "target_ended", woke.append)
    monkeypatch.setattr(runner, "notify_turn_done", lambda *a, **k: told.append(k))
    job = SimpleNamespace(chat_id=CHAT, store_session_id=b.s["id"], status="done", tg_live=False,
                          sent_by=butler.FOLLOW_SENT_BY, result=butler.QUIET, events=[], error_msg="failed")
    runner._announce_end(job)
    assert len(woke) == 1 and not told
    for event in ("question", "permission", "steer", "report", "data"):
        job.events = [{"type": event}]
        runner._announce_end(job)
    job.events, job.status = [], "error"
    runner._announce_end(job)
    assert len(told) == 6 and len(woke) == 7


def test_important_child_messages_still_ping_and_survive_another_quiet_turn(b):
    t, = butler.add(b.s, [{"title": "Orders"}])
    job = FakeJob(t["session"])
    job.status, job.sent_by = "done", butler.SENT_BY
    job.events = [{"type": "result", "result": "Routine progress"}]
    assert butler.quiet_end(job)
    job.events.insert(0, {"type": "text", "text": "Migration analysis with a rollback plan"})
    assert not butler.quiet_end(job)
    job.events = [{"type": "report", "title": "Orders"}]
    assert not butler.quiet_end(job)
    _say(t["session"], "do work", events=job.events)
    _say(t["session"], "next", events=[{"type": "result", "result": "Routine progress"}])
    assert butler_updates.summary(b.s["id"])["highlight"] == "#1 · Orders"
    assert butler_updates.page(b.s, mode="highlights")["items"][0]["heading"] == "Orders"


def test_recall_includes_human_steering_but_not_automated_follow_ups(b):
    t, = butler.add(b.s, [{"title": "Orders"}])
    _say(t["session"], "Setup", by=butler.SENT_BY, events=[
        {"type": "steer", "text": "[from the Butler “Shop”] send the data"},
        {"type": "steer", "text": "Wait, keep the data local."}])
    reply, = _call(b, "recall", task="#1")["human_messages"]
    assert reply["text"] == "Wait, keep the data local."
    record = _call(b, "remember", topic="privacy", kind="decision", source=reply["source"], quote="keep the data local")
    assert record["task"] == t["id"]


def test_the_ledger_retains_the_decision_when_the_card_is_submitted(b):
    from bridge import retro
    with closing(store._connect()) as c:
        now = time.time()
        rid = uuid.uuid4().hex
        c.execute("INSERT INTO retros(id,butler,seq,state,scope,created,updated) VALUES(?,?,1,'ready','open',?,?)",
                  (rid, b.s["id"], now, now))
        item = retro._insert(c, rid, 0, dict(title="Which region?", section="dec", kind="choice",
                                            presets=[{"label": "Dublin"}]), "review")
    retro.save(b.s, {"item": item, "state": "answered", "picks": [0]})
    retro.submit(b.s)
    decision, = _call(b, "recall", query="region")["records"]
    assert decision["kind"] == "decision" and decision["quote"] == "Dublin"
    assert "Dublin" in butler.add(b.s, [{"title": "Provision", "decisions": [decision["id"]]}])[0]["brief"]
