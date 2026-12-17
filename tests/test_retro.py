"""Retro reads the journal outside the Butler's turn. Model responses here are fixtures."""
import json
import sys
import threading
import time
import uuid
from contextlib import closing

import pytest

from bridge import butler, council, gateway, multi_api, profiles, retro, retro_review, runner, store
from tests.test_butler import CHAT, FakeJob, _end, b  # noqa: F401 — fixtures
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures


def _wait():
    end = time.monotonic() + 5
    while retro._workers and time.monotonic() < end:
        time.sleep(0.01)
    assert not retro._workers


def _ready(b):
    _wait()
    v = retro.view(b.s)
    assert v["retro"]["state"] == "ready" and not v["retro"]["note"], v["retro"]
    return v


def _item(key, title, kind="choice", **extra):
    return {"id": key, "title": title, "kind": kind, "why": "The release depends on it.", "state": "unanswered",
            "presets": ["Keep v1", {"label": "Move to v2", "recommended": True}], **extra}


@pytest.fixture(autouse=True)
def _no_retros_left(monkeypatch):
    def model(chat_id, prompt, **kw):
        rows = json.loads(prompt.split("\nRECORDS\n", 1)[1])
        if retro_review._READ in prompt:
            reply = {"evidence": [{"id": x["id"], "quote": "v1 or v2?", "type": "decision"}
                                  for x in rows if "v1 or v2?" in x["text"]]}
        else:
            reply = {"items": [_item(x["id"], "v1 or v2?") for x in rows if x["type"] == "decision"]}
        return json.dumps(reply), None, None, False

    monkeypatch.setattr(runner, "run_blocking", model)
    monkeypatch.setattr(profiles, "effective", lambda s: {"agent": profiles.CLAUDE, "account": "", "model": None,
                                                           "permission_mode": None, "effort": None, "style": None,
                                                           "disabled_tools": None, "profile_id": None, "overrides": []})
    monkeypatch.setattr(retro, "_ping", lambda *a: None)
    yield
    for event in list(retro._workers.values()):
        event.set()
    _wait()
    store.init()
    with closing(store._connect()) as c:
        for t in ("retros", "retro_items", "retro_decisions", "butler_tasks"):
            c.execute(f"DELETE FROM {t}")


def _card_world(b, monkeypatch):  # noqa: F811
    t, d = butler.add(b.s, [{"title": "Pick a region", "brief": "y"}, {"title": "Ship the docs", "brief": "z"}])
    butler.update(b.s, str(d["seq"]), "done", "Merged #12.")
    job = FakeJob(t["session"], [{"request_id": "q1", "kind": "question", "questions": [
        {"question": "Which region?", "header": "Region", "options": [
            {"label": "eu-west", "description": "close to users"},
            {"label": "us-east (Recommended)", "description": "cheapest"}]}]}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    _end(b.s["id"], result="The code shipped.\n\nShould we use v1 or v2?")
    return t, d, job


def test_live_card_and_cited_decision_no_done_list_or_butler_turn(b, monkeypatch):
    _card_world(b, monkeypatch)
    rid = retro.start(b.s)["retro"]["id"]
    assert retro.start(b.s)["retro"]["id"] == rid
    v = _ready(b)
    wait, dec = v["items"]
    assert wait["section"] == "wait" and wait["kind"] == "choice" and wait["title"] == "Which region?"
    assert wait["presets"][0]["label"] == "us-east (Recommended)" and wait["presets"][0]["recommended"]
    assert dec["section"] == "dec" and dec["ref"]["turn"] == store.last_turn(b.s["id"])["id"]
    assert [p["label"] for p in dec["presets"]] == ["Move to v2", "Keep v1"]
    assert dec["embed"]["md"] == "v1 or v2?" and dec["embed"]["session"] == b.s["id"]
    assert butler.view(b.s)["retro"]["total"] == 2 and not b.sent


def test_submit_answers_the_card_records_the_decision_and_tells_the_butler(b, monkeypatch):
    _, _, job = _card_world(b, monkeypatch)
    retro.start(b.s)
    wait, dec = _ready(b)["items"]
    sid = b.s["id"]
    with pytest.raises(retro.Refused, match="Nothing to send"):
        retro.submit(b.s)
    for body in ({"item": wait["id"], "picks": [0], "reply": "and log it", "state": "answered"},
                 {"item": dec["id"], "picks": [1], "state": "answered"}):
        got, code = multi_api.post("butler/retro/item", {"session_id": sid, **body}, CHAT)
        assert code == 200, got
    got, code = multi_api.get("butler/retro", {"session": [sid]}, CHAT)
    assert code == 200 and got["handled"] == 2
    got, code = multi_api.post("butler/retro/submit", {"session_id": sid}, CHAT)
    assert code == 200, got
    assert job.answered == [("q1", "allow", [{"header": "Region", "labels": ["us-east (Recommended)"],
                                              "notes": "and log it"}], None)]
    msg, = b.sent
    assert msg["sid"] == sid and msg.get("sent_by") is None
    assert "DECISIONS (recorded)" in msg["text"] and "v1 or v2? → Keep v1" in msg["text"]
    assert [d["text"] for d in retro.decisions(sid)] == ["Keep v1"]
    result = json.loads(butler.tool(b.s, "butler_retro_result", {}))
    assert result["reviewed"] and result["items"][0]["section"] == "wait"
    assert retro._since(b.s, "since-last") == retro.latest(sid)["created"]
    # Even a reviewer that repeats the exact ask in All open cannot reopen it.
    retro.start(b.s, "open")
    assert _ready(b)["items"] == []


def test_a_later_decision_returns_once_when_due_and_stays_a_decision(b):
    _end(b.s["id"], result="v1 or v2?")
    retro.start(b.s)
    dec, = _ready(b)["items"]
    retro.save(b.s, {"item": dec["id"], "later_until": time.time() + 86400})
    retro.submit(b.s)
    retro.start(b.s, "open")
    assert _ready(b)["items"] == []
    retro.dismiss(b.s)
    retro.save(b.s, {"item": dec["id"], "later_until": time.time() - 1})
    assert [x["title"] for x in retro.summary(b.s["id"])["due"]] == ["v1 or v2?"]
    retro.start(b.s)
    back, = _ready(b)["items"]
    assert back["section"] == "back" and "due" not in retro.summary(b.s["id"])
    retro.save(b.s, {"item": back["id"], "picks": [0], "state": "answered"})
    retro.submit(b.s)
    assert retro.decisions(b.s["id"])[0]["text"] == "Move to v2"


def test_legacy_recap_does_not_fill_next_review(b):
    _end(b.s["id"], result="v1 or v2?")
    with closing(store._connect()) as c:
        now = time.time()
        c.execute("INSERT INTO retros(id,butler,seq,scope,state,created,updated) VALUES ('old',?,1,'open','dismissed',?,?)",
                  (b.s["id"], now, now))
        for n in range(60):
            retro._insert(c, "old", n, {"title": f"Shipped {n}", "kind": "ack", "section": "miss"}, "fact")
    retro.start(b.s)
    assert [x["title"] for x in _ready(b)["items"]] == ["v1 or v2?"]


def test_large_board_includes_all_messages_across_windows_and_reconciles_later_answers(b, monkeypatch):
    sid = b.s["id"]
    _end(sid, result="Earlier work\nWhich region should host the service?")
    tasks = []
    with closing(store._connect()) as c:
        c.execute("BEGIN")
        for n in range(130):
            child = uuid.uuid4().hex
            tasks.append(child)
            c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,created,updated) "
                      "VALUES (?,?,?,?,'done',?,?,?)",
                      (f"task{n}", sid, n + 1, f"Shipped {n}", child, time.time(), time.time()))
            for k in range(3):
                tid = uuid.uuid4().hex
                c.execute("INSERT INTO turns(id,session_id,seq,prompt,status,started) VALUES (?,?,?,?,'done',?)",
                          (tid, child, k, f"Request {n}.{k}", time.time()))
                reply = f"Reply {n}.{k} " + "x" * 280
                if n == 129 and k == 1:
                    reply += "\nTest the reader on a physical phone."
                c.execute("INSERT INTO events VALUES (?,?,?,'result',?,?)",
                          (child, tid, k, json.dumps({"type": "result", "result": reply}), time.time()))
        c.commit()
    tid = uuid.uuid4().hex
    store.start_turn(sid, tid, "Use Dublin.", None, sent_by="miniapp")
    for event in [{"type": "text", "text": "Using Dublin."},
                  {"type": "steer", "text": "I will test on Friday."},
                  {"type": "question", "request_id": "q", "questions": [{"question": "Theme?"}]},
                  {"type": "question_answered", "request_id": "q", "answers": [{"labels": ["sky"]}]},
                  {"type": "tool_done", "output": "private tool output"},
                  {"type": "thinking", "text": "private thought"}]:
        store.append_event(sid, tid, event)
    _end(b.world.s["id"], result="unrelated session")
    seen, audit = [], []

    def model(chat_id, prompt, **kw):
        assert len(prompt.encode()) < 128 * 1024
        assert kw["skip_pack"] and "permission_mode" not in kw and kw["cancel"]
        records = json.loads(prompt.split("\nRECORDS\n", 1)[1])
        if retro_review._READ in prompt:
            seen.append(records)
            finds = [{"id": m["id"], "type": typ, "quote": quote, "meaning": "evidence"}
                     for m in records for quote, typ in [("Which region", "decision"),
                                                         ("Test the reader", "action"), ("I will test", "resolution")]
                     if quote in m["text"]]
            answer = {"evidence": finds}
        else:
            audit.extend(records)
            act = next(e["id"] for e in records if e["type"] == "action")
            answer = {"items": [_item(act, "Did the phone test pass?", "text", state="promised")]}
        return json.dumps(answer), None, None, False

    monkeypatch.setattr(runner, "run_blocking", model)
    retro.start(b.s)
    item, = _ready(b)["items"]
    assert len(seen) >= 3 and not b.sent
    texts = [m["text"] for batch in seen for m in batch]
    assert sum(t.startswith("Request ") for t in texts) == sum(t.startswith("Reply ") for t in texts) == 390
    assert "Using Dublin." in texts and "Use Dublin." in texts and "I will test on Friday." in texts
    assert "sky" in str(texts) and "Theme?" in str(texts)
    assert "private" not in str(texts) and "unrelated session" not in texts
    assert [e["quote"] for e in audit if e["type"] != "reply"] == ["Which region", "Test the reader", "I will test"]
    assert any(e["type"] == "reply" and e["quote"] == "Use Dublin." for e in audit)
    assert any(e["role"] == "question_answered" and "sky" in e["quote"] for e in audit)
    assert item["ref"]["session"] == tasks[-1] and item["ref"]["seq"] == 130
    assert item["embed"]["md"] == "Test the reader" and item["title"] == "Did the phone test pass?"


def test_only_unanswered_inactive_question_cards_can_seed_new_decisions(b, monkeypatch):
    sid, tid = b.s["id"], uuid.uuid4().hex
    store.start_turn(sid, tid, "Prepare a release", None)
    for rid in ("answered", "inactive", "live"):
        store.append_event(sid, tid, {"type": "question", "request_id": rid,
                                      "questions": [{"question": f"Choose {rid} region?"}]})
    store.append_event(sid, tid, {"type": "question_answered", "request_id": "answered",
                                  "answers": [{"labels": ["Dublin"]}]})
    job = FakeJob(sid, [{"request_id": "live", "kind": "question"}])
    monkeypatch.setattr(runner, "live_job", lambda s: job if s == sid else None)

    def read(b, profile, cancel, instructions, records):
        if instructions == retro_review._READ:
            return {"evidence": [{"id": x["id"], "quote": json.loads(x["text"])["questions"][0]["question"],
                                  "type": "decision"} for x in records if "Choose " in x["text"]]}
        return {"items": [_item(x["id"], x["quote"]) for x in records if x["type"] == "decision"]}

    monkeypatch.setattr(retro_review, "_call", read)
    retro.start(b.s)
    item, = _ready(b)["items"]
    assert item["title"] == "Choose inactive region?" and item["ref"]["turn"] == tid
    assert "request_id" not in item["ref"] and not job.answered


def test_empty_history_and_oversize_unicode_with_turn_crossing_the_cutoff(b, monkeypatch):
    seen = []
    monkeypatch.setattr(retro_review, "_call", lambda *a: seen.extend(a[-1]) or {"evidence": []})
    retro.start(b.s)
    assert not _ready(b)["items"] and not seen
    retro.dismiss(b.s)
    tid = uuid.uuid4().hex
    store.start_turn(b.s["id"], tid, "before cutoff", None)
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET started=? WHERE id=?", (time.time() - 90000, tid))
    long = "سلام🌙" * 30000
    store.append_event(b.s["id"], tid, {"type": "text", "text": long})
    store.append_event(b.s["id"], tid, {"type": "result", "result": long})
    retro.start(b.s, "24h")
    assert not _ready(b)["items"]
    assert "".join(m["text"] for m in seen) == long


def test_bad_sources_recaps_repeats_and_resolutions_cannot_get_slots():
    batch = [{"id": 1, "role": "agent", "at": 1, "chat": "Butler", "text": "I need a date."}]
    assert not list(retro_review._evidence(batch, [{"id": 1, "type": "question", "quote": "not there"},
                                                  {"id": 99, "type": "question", "quote": "a date"}], {}))
    evidence = {n: {"type": "improvement" if n < 4 else "action", "quote": f"quote {n}", "ref": {"turn": str(n)},
                    "chat": "Butler", "role": "agent"} for n in range(1, 21)}
    evidence[20]["type"] = "resolution"
    noise = [_item(100, "Missing"), _item(20, "Answered"), _item(19, "Done", "ack"),
             _item(18, "Dismiss", state="resolved"), _item(17, "Allow?", "permission")]
    picks = [_item(n, f"Ask {n}?") for n in range(1, 17)]
    selected = retro_review._select(noise + picks + picks, evidence, [], 60)
    assert len(selected) == 10 and selected[0]["title"] == "Ask 4?"
    few = retro_review._select(noise + picks[:5] * 2, evidence, [], 60)
    assert [i["title"] for i in few] == ["Ask 4?", "Ask 5?", "Ask 1?", "Ask 2?"]
    assert len(retro_review._select(picks, evidence, [], 1)) == 1


@pytest.mark.parametrize("operation", ["stop", "dismiss", "submit"])
def test_stop_only_the_review_and_never_resurrect_a_draft(b, monkeypatch, operation):
    _, _, job = _card_world(b, monkeypatch)
    started, cancelled = threading.Event(), threading.Event()

    def hold(b, r, pending, blocked, cancel, progress, limit):
        started.set()
        if cancel.wait(4):
            cancelled.set()
        return [{"title": "Late item", "section": "q", "kind": "text"}]

    monkeypatch.setattr(retro_review, "review", hold)
    v = retro.start(b.s)
    rid = v["retro"]["id"]
    assert started.wait(2) and v["retro"]["can_stop"]
    assert retro.start(b.s)["retro"]["id"] == rid and not b.sent
    retro.save(b.s, {"item": v["items"][0]["id"], "reply": "draft"})
    got, code = multi_api.post(f"butler/retro/{operation}", {"session_id": b.s["id"], "retro": rid}, CHAT)
    assert code == 200, got
    assert cancelled.wait(2) and not job.interrupted
    _wait()
    assert not retro._finish(b.s, rid, [], "too late")
    assert [i["reply"] for i in retro.items(rid)] == ["draft"]
    assert retro._since(b.s, "since-last") is None
    assert retro.get_retro(rid)["state"] == {"submit": "submitted", "dismiss": "dismissed", "stop": "ready"}[operation]


def test_broken_review_and_restart_preserve_live_cards(b, monkeypatch):
    _card_world(b, monkeypatch)
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: ("private error", None, None, False))
    retro.start(b.s)
    _wait()
    v = retro.view(b.s)
    assert "unreadable" in v["retro"]["note"] and [i["section"] for i in v["items"]] == ["wait"]
    with closing(store._connect()) as c:
        c.execute("UPDATE retros SET state='building' WHERE id=?", (v["retro"]["id"],))
    retro.recover()
    assert "restarted" in retro.view(b.s)["retro"]["note"]


@pytest.mark.parametrize("stage", ["evidence", "items"])
def test_unusable_model_response_is_not_a_clean_review(b, monkeypatch, stage):
    _end(b.s["id"], result="v1 or v2?")

    def read(b, profile, cancel, instructions, records):
        if instructions == retro_review._READ:
            return {"evidence": [{"id": records[-1]["id"], "type": "decision",
                                  "quote": "made up" if stage == "evidence" else "v1 or v2?"}]}
        return {"items": [{"id": records[-1]["id"], "title": "Missing required fields"}]}

    monkeypatch.setattr(retro_review, "_call", read)
    retro.start(b.s)
    _wait()
    view = retro.view(b.s)
    assert "retry" in view["retro"]["note"] and not view["items"]


def test_cancellable_subprocess_stops_and_drains_output(tmp_path):
    stop = threading.Event()
    p = runner._cancellable_call([sys.executable, "-c", "print('x'*200000)"], tmp_path, None, 5, stop)
    assert p.returncode == 0 and len(p.stdout.strip()) == 200000
    timer = threading.Timer(0.2, stop.set)
    timer.start()
    p = runner._cancellable_call([sys.executable, "-c", "import time; time.sleep(20)"], tmp_path, None, 4, stop)
    assert p.returncode == -1 and stop.is_set()


def test_agent_profile_uses_a_fresh_read_only_reviewer_on_its_account(b, monkeypatch):
    seen = {}
    monkeypatch.setattr(council, "seat_agent", lambda *a, **kw: seen.update(args=a, kw=kw) or
                        {"ok": True, "text": '{"evidence":[]}'})
    profile = {"agent": "codex", "account": "mine", "model": "chosen"}
    stop = threading.Event()
    retro_review._call(b.s, profile, stop, retro_review._READ, [])
    assert seen["args"][:2] == ("codex", "mine") and seen["kw"]["model"] == "chosen"
    assert seen["kw"]["cancel"] is stop
    names = {t["name"] for t in gateway.BUTLER_TOOLS}
    assert "butler_retro_result" in names and "butler_retro" not in names


def test_assignments_are_context_but_a_promise_can_be_a_follow_up():
    batch = [{"id": n, "role": "human", "at": n, "chat": "Butler", "text": msg} for n, msg in enumerate(
        ["Build an exporter", "I will run it against our data"], 1)]
    refs = {1: {"turn": "a"}, 2: {"turn": "b"}}
    evidence = list(retro_review._evidence(batch, [
        {"id": 1, "type": "action", "quote": "Build an exporter"},
        {"id": 2, "type": "promise", "quote": "I will run it against our data"}], refs))
    assert [e["quote"] for e in evidence if retro_review._candidate(e)] == ["I will run it against our data"]


def test_a_skipped_ask_is_rechecked_against_a_later_reply(b, monkeypatch):
    _end(b.s["id"], result="v1 or v2?")
    retro.start(b.s)
    prior, = _ready(b)["items"]
    retro.dismiss(b.s)
    _end(b.s["id"], result="Your choice of v2 is now applied.")
    judge = []

    def read(b, profile, cancel, instructions, records):
        if instructions == retro_review._READ:
            return {"evidence": [{"id": x["id"], "quote": x["text"], "type": "resolution"}
                                 for x in records if "now applied" in x["text"]]}
        judge.extend(records)
        return {"items": []}

    monkeypatch.setattr(retro_review, "_call", read)
    retro.start(b.s)
    assert not _ready(b)["items"]
    assert [x["type"] for x in judge if x["type"] != "reply"] == ["decision", "resolution"]
    assert retro._item(prior["id"])["state"] == "carried"


def test_when_the_evidence_itself_is_large_final_ids_stay_bound_to_the_source(b, monkeypatch):
    tid = uuid.uuid4().hex
    store.start_turn(b.s["id"], tid, "Review the rollout", None)
    store.append_event(b.s["id"], tid, {"type": "text", "text": "Which region?"})
    for n in range(520):
        store.append_event(b.s["id"], tid, {"type": "text", "text": f"Report {n} " + "x" * 280})
    store.append_event(b.s["id"], tid, {"type": "steer", "text": "Dublin."})
    folds = []

    def read(b, profile, cancel, instructions, records):
        if instructions == retro_review._READ:
            return {"evidence": [{"id": x["id"], "type": "decision" if x["text"] == "Which region?" else "action",
                                  "quote": x["text"]}
                                 for x in records if x["role"] == "agent"]}
        region, = [x["id"] for x in records if x["quote"] == "Which region?"]
        if retro_review._FOLD in instructions:
            folds.append(len(records))
            return {"keep": [region]}
        assert records[-1]["quote"] == "Dublin."
        return {"items": [_item(records[-2]["id"], "Check the last report?", "action")]}

    monkeypatch.setattr(retro_review, "_call", read)
    retro.start(b.s)
    item, = _ready(b)["items"]
    assert len(folds) > 1 and item["embed"]["md"].startswith("Report 519 ") and item["ref"]["turn"] == tid
    retro.save(b.s, {"item": item["id"], "reply": "The check failed", "state": "answered"})
    msg = retro.submit(b.s)["sent"]
    assert msg.count("The check failed") == 1 and "LEFT OPEN" not in msg


def test_non_claude_stop_reaches_the_provider_without_a_session(monkeypatch, tmp_path):
    from bridge import acp_agents, codex_app
    cancel, interrupted = threading.Event(), threading.Event()
    seen = {}

    def run(job, **kw):
        seen.update(kw)
        cancel.set()
        interrupted.wait(2)

    monkeypatch.setattr(acp_agents, "argv", lambda p: ["fake"])
    monkeypatch.setattr(codex_app, "run_turn", run)
    monkeypatch.setattr(codex_app, "cancel", lambda job, grace: interrupted.set() or True)
    got = council.seat_agent("codex", "", "read", str(tmp_path), cancel=cancel, model="chosen")
    assert interrupted.is_set() and got["error"] == "stopped"
    assert seen["agent_session_id"] is None and seen["opts"]["model"] == "chosen"
    assert seen["opts"]["permission_mode"] == "read-only" and seen["opts"]["must"] == ("permission_mode",)
