"""Whose words a message holds (bridge/sender.py), from delivery to what a Butler treats as yours.

2026-12-24: ten of the twelve newest human messages on a board were run_checks reports."""
import time
import uuid
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_continuity, butler_memory, channel, gateway_tools as gt, handoff, node_mirror, node_run,
                    node_client, queue_manager, retro_review, runner, sender, store)
from tests.test_butler import CHAT, FakeJob, _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_butler_dismiss import _dash
from tests.test_butler_follow import _call, _say
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures

FAILED = {"type": "checks", "command": "npm test", "ok": False, "code": 1, "ms": 5, "passed": 3, "failed": 1,
          "skipped": None, "new": ["a.py::one"], "known": [], "log": "/p/.mystical/checks-last.log",
          "tail": "E  assert region == 'Paris'\n1 failed, 3 passed"}
PASSED = {**FAILED, "ok": True, "code": 0, "failed": None, "new": [], "tail": ""}


def report(ev):
    return sender.CHECKS + gt._describe_checks(ev)


def steer(sid, tid, text, by=None, **kw):
    """As runner.steer writes one; without a sender, as it did before it named them (nor the time)."""
    return store.append_event(sid, tid, {"type": "steer", "text": text, "images": [],
                                         **({"sent_by": by, "said_at": time.time()} if by else {})}, **kw)


def said(b, **kw):
    return [m["text"] for m in _call(b, "recall", **kw)["human_messages"]]


@pytest.fixture
def asked(b, monkeypatch):  # noqa: F811
    """A task whose card asks for a region. `answer(source)` is the Butler using a message to answer it."""
    t, = butler.add(b.s, [{"title": "Region"}])
    card = {"request_id": "q", "kind": "question",
            "questions": [{"header": "Region", "options": [{"label": "Dublin"}, {"label": "Paris"}]}]}
    monkeypatch.setattr(butler, "_job_of", lambda t: FakeJob(t["session"], [card]))
    b.sid = t["session"]

    def answer(source, label="Dublin"):
        butler_memory.validate_answer(b.s, butler.task(t["id"]), card, [{"header": "Region", "labels": [label]}], source)
    b.answer = answer
    return b


# --- the rule -------------------------------------------------------------------------

@pytest.mark.parametrize("by, text, events, want", [
    ("mystical:checks", "anything", [], sender.MACHINE),
    ("node:arda", "anything", [], sender.MACHINE),
    ("dashboard", report(FAILED) + "\nuse Paris", [], sender.OWNER),       # a name beats the words
    (None, "use Paris", [], sender.OWNER),
    (None, "why?\n" + report(FAILED), [], sender.OWNER),                   # a pasted log under your words
    (None, "FAILED a.py::one\n1 failed, 3 passed", [], sender.OWNER),
    (None, report(FAILED), [FAILED], sender.MACHINE),                      # its own chat ran that check
    (None, report(FAILED), [], sender.UNSURE),
    (None, report(FAILED), [PASSED, {"type": "checks"}], sender.UNSURE),
    (None, report(FAILED) + "\nuse Paris", [FAILED], sender.UNSURE),       # words added under one
    (None, report(PASSED), [], sender.MACHINE),                            # nothing in it is free text
    (None, report(PASSED) + " use Paris", [PASSED], sender.UNSURE),
    (None, "[goal 2/10] Ship it", [], sender.UNSURE),
    (None, "[goals] are listed here", [], sender.OWNER),
    (None, "⇄ reviewer says. It comes from another agent", [], sender.UNSURE),
    (None, "⇄ From the user, sent to you directly:\n\nuse Paris", [], sender.OWNER),
    (None, "[from the Butler “x”] use Paris", [], sender.MACHINE),
])
def test_who_wrote_it(by, text, events, want):
    assert sender.who(by, text, lambda: events) == want


# --- delivery ----------------------------------------------------------------------------

def _live(monkeypatch, sid):
    job = runner.Job(uuid.uuid4().hex, CHAT, sid)
    job.proc, job.status = SimpleNamespace(), "running"
    monkeypatch.setattr(job, "_write_stdin", lambda obj: True)
    monkeypatch.setattr(runner, "_jobs", {job.id: job})
    return job


def test_a_channel_delivery_names_its_sender_steered_or_queued(b, monkeypatch):  # noqa: F811
    chat = b.s
    job = _live(monkeypatch, chat["id"])
    assert channel._reach(chat, chat, report(PASSED), sender.CHECKS_BY)
    assert job.events[-1]["type"] == "steer" and job.events[-1]["sent_by"] == "mystical:checks"
    monkeypatch.setattr(runner, "_jobs", {})
    queued = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: queued.append(kw))
    channel._reach(chat, chat, report(PASSED), sender.CHECKS_BY)
    for who in (channel.USER, "reviewer"):
        channel.deliver_message(chat, {"id": "m", "sender": who, "recipient": "main", "kind": "message", "body": "use Paris",
                                       "at": time.time()})
    assert [q["sent_by"] for q in queued] == ["mystical:checks", "you", "mystical:agent"]


def test_the_dashboard_names_you_and_a_paired_machine_names_its_sender(b, monkeypatch):  # noqa: F811
    from bridge.dashboard import server as dash
    sid, got = b.s["id"], []
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    monkeypatch.setattr(runner, "steer", lambda sid, text, paths=None, sent_by=None, **k: got.append(sent_by) or True)
    monkeypatch.setattr(runner, "get_job", lambda jid: SimpleNamespace(
        id="j", store_session_id=sid, status="running", pending=[], snapshot=lambda cursor=0: {}, takes_notes=False,
        respond=lambda rid, sent_by=None, **k: got.append(sent_by) or True))
    _dash("_queue", "steer", CHAT, {"text": "hi", "session_id": sid})
    # Your own browser can't be told to say something else.
    _dash("_steer_job", "j", {"text": "hi", "sent_by": "mystical:checks"})
    for body in ({"sent_by": "mystical:checks", "auto": True}, {"auto": True}, {"sent_by": "telegram"},
                 {"sent_by": "node:evil"}, {}):
        _dash("_steer_job", "j", {"text": "hi", **body}, via="gondor")
    _dash("_steer_job", "j", {"text": "⏮ carry on", "auto": True}, via="gondor")
    assert got == ["dashboard", "dashboard", "mystical:checks", "mystical:auto", "telegram", None, None, "mystical:resume"]
    got.clear()
    for body, via in (({}, None), ({"sent_by": "mystical:checks", "auto": True}, "gondor"), ({"sent_by": "you"}, "gondor")):
        _dash("_respond", "j", {"request_id": "q", "answers": [{"notes": "x"}], **body}, via=via)
    assert got == [None, "mystical:checks", None], "a card's answer is named only when it isn't yours"


def test_a_queue_saved_before_senders_were_named_gets_them_on_load(tmp_path):
    kw = dict(images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], chat_id=CHAT, project="/x")
    path = str(tmp_path / "q.json")
    q = queue_manager.PreviewQueue(lambda it: None, persist_path=path)
    for surface, text in (("channel", report(FAILED)), ("channel", channel._frame("you", "human", "use Paris")),
                          ("channel", channel._frame("reviewer", "message", "hi")), ("goal", "[goal 1/10] x"),
                          ("dashboard", report(FAILED))):
        q.enqueue("s", text=text, prompt=text, surface=surface, **kw)
    again = queue_manager.PreviewQueue(lambda it: None, persist_path=path)
    assert [it.sent_by for it in again._q["s"]["items"]] == [
        "mystical:checks", "you", "mystical:agent", "mystical:goal", None]


# --- what a Butler takes for yours ------------------------------------------------------------

def test_reports_leave_recall_and_the_briefing_to_your_words_and_stay_in_history(asked):
    b, sid = asked, asked.sid
    _say(b.s["id"], "Only staging has a budget")
    tid = _say(sid, "Build it", by=butler.SENT_BY, events=[FAILED])
    steer(sid, tid, "Log below, use Paris:\n" + FAILED["tail"], "dashboard")
    for _ in range(14):
        _say(sid, report(FAILED), by=sender.CHECKS_BY)
        n = steer(sid, tid, report(FAILED), sender.CHECKS_BY)
        _say(sid, report(FAILED), by=None)          # from before deliveries were named
        old = steer(sid, tid, report(PASSED))
    assert said(b) == [butler_memory.clean("Log below, use Paris:\n" + FAILED["tail"]), "Only staging has a budget"]
    assert said(b, query="checks finished") == []
    brief = butler_continuity.briefing(b.s, {})
    assert [m["excerpt"][:9] for m in brief["recent_owner_messages"]] == ["Log below", "Only stag"]
    for source, by in ((n, sender.CHECKS_BY), (old, "automatic or unverified")):
        item = _call(b, "history", source=f"{tid}:{source}")
        assert item["body"].startswith("⧖ Your checks") and item["sender"] == by
        with pytest.raises(butler.Refused):
            _call(b, "remember", source=f"{tid}:{source}", topic="t", kind="decision", quote="Your checks")
    from bridge import butler_updates
    told = butler_updates.inspect(b.s, {"task": "1"})["instructions_latest_first"]
    assert len(told) == 2 and told[0].startswith("Log below"), "reports don't push the instructions out"


@pytest.mark.parametrize("how", ["steer", "queued", "legacy steer", "legacy queued"])
def test_a_report_leaves_an_answer_standing_and_a_correction_does_not(asked, how):
    b, sid = asked, asked.sid
    tid = _say(sid, "Build it", by=butler.SENT_BY, events=[FAILED])
    source = _say(sid, "Dublin")

    def arrives(text, by):
        by = None if how.startswith("legacy") else by
        steer(sid, tid, text, by) if "steer" in how else _say(sid, text, by=by)
    arrives(report(FAILED), sender.CHECKS_BY)
    b.answer(source)
    arrives("Paris", "dashboard")
    arrives(report(FAILED), sender.CHECKS_BY)
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(source)
    paris = _call(b, "recall")["human_messages"][0]["source"]
    if how == "legacy steer":       # it may have waited in the queue before it was sent in: nobody can say
        with pytest.raises(butler.Refused, match="Nobody recorded"):
            b.answer(paris, "Paris")
    else:
        b.answer(paris, "Paris")


def test_a_message_nobody_can_place_is_no_answer_and_still_holds_an_older_one(asked):
    b, sid = asked, asked.sid
    source = _say(sid, "Dublin")
    tid = _say(sid, "Build it", by=butler.SENT_BY, events=[FAILED])
    n = steer(sid, tid, report(FAILED) + "\nno, Paris")
    assert said(b) == ["Dublin"]
    with pytest.raises(butler.Refused, match="Ask the user"):
        b.answer(source)
    with pytest.raises(butler.Refused, match="not a human reply"):
        b.answer(f"{tid}:{n}", "Paris")
    b.answer(_say(sid, "Paris"), "Paris")       # said again, it settles it


def test_words_sent_through_the_channel_answer_without_their_envelope(asked):
    b, sid = asked, asked.sid
    for by in ("you", None):
        b.answer(_say(sid, channel._frame("you", "human", "Dublin"), by=by))


def test_an_automatic_answer_to_the_butlers_own_card_is_no_choice(b):  # noqa: F811
    tid = _say(b.s["id"], "go")
    for by, notes in (("mystical:checks", "carry on"), (None, report(FAILED)), (None, "Dublin")):
        store.append_event(b.s["id"], tid, {"type": "question_answered", "request_id": "q",
                                            "answers": [{"header": "x", "labels": [], "notes": notes}],
                                            **({"sent_by": by} if by else {})})
    assert said(b) == ["Dublin", "go"]


def test_a_fact_recorded_from_a_report_stops_counting_and_gives_back_what_it_replaced(b):  # noqa: F811
    sid = b.s["id"]
    mine = _call(b, "remember", source=_say(sid, "I will test the phone"), topic="phone", kind="commitment",
                 quote="I will test the phone")
    bad = _say(sid, report(FAILED), by=None, events=[FAILED])
    with closing(store._connect()) as c:
        c.execute("INSERT INTO butler_memory VALUES(?,?,?,?,?,?,?,?,?)",
                  ("bad", sid, None, "phone", "completed", bad, "1 failed", time.time(), mine["id"]))
        c.commit()
    assert [r["id"] for r in _call(b, "recall")["records"]] == [mine["id"]]
    assert [r["id"] for r in _call(b, "briefing")["owner_followups"]] == [mine["id"]]


def test_the_retro_reads_reports_as_context_and_you_as_human(b):  # noqa: F811
    sid = b.s["id"]
    tid = _say(sid, "Use Dublin", events=[FAILED])
    steer(sid, tid, report(FAILED), sender.CHECKS_BY)
    steer(sid, tid, report(FAILED))
    steer(sid, tid, report(FAILED) + "\nno, Paris")
    steer(sid, tid, "Paris\n" + FAILED["tail"], "dashboard")
    _say(sid, report(FAILED), by=sender.CHECKS_BY)
    rows = [(role, text[:5]) for _, _, role, text in retro_review._history(b.s, 0, time.time() + 1)]
    assert rows == [("human", "Use D"), *[("context", "⧖ You")] * 3, ("human", "Paris"), ("context", "⧖ You")]


def test_a_handoff_tells_the_next_agent_which_words_were_yours(b):  # noqa: F811
    tid = _say(b.s["id"], report(PASSED) + " why so slow?", by="dashboard")
    steer(b.s["id"], tid, report(PASSED), sender.CHECKS_BY)
    steer(b.s["id"], tid, "use Paris", "dashboard")
    block = handoff._turn_block(b.s, store.turns_of(b.s["id"])[-1], tools=False)
    assert block.startswith("### User") and "(an automatic message: ⧖" in block and "(the user added: use Paris)" in block


# --- paired machines ---------------------------------------------------------------------------

def test_a_mirrored_chat_keeps_senders_repairs_old_copies_and_keeps_the_order(asked, monkeypatch):
    b, sid, now = asked, asked.sid, time.time()
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET origin='mirror:arda' WHERE id=?", (sid,))
    store.set_node(sid, {"node": "arda", "remote": {"arda": sid}, "mirror": {"node": "arda", "cursor": 0}})
    turn = lambda tid, prompt, at, by: {"id": sid[:8] + tid, "prompt": prompt, "status": "done", "started": at,  # noqa: E731
                                        "sent_by": by, "sent_why": None, "said_at": at}
    turns = [turn("1", "Dublin", now - 90, None), turn("2", "ran out of tests", now - 80, "mystical:auto"),
             turn("3", "Paris", now - 40, "dashboard")]
    store.mirror_turns(sid, "node:arda", [{**t, "sent_by": None, "said_at": None} for t in turns[:2]])     # copied before senders came along
    assert said(b)[0] == "ran out of tests"
    ev = lambda n, text, at, **k: {"seq": n, "turn_id": turns[0]["id"], "type": "steer", "text": text, "at": at, **k}  # noqa: E731
    events = [ev(0, "Dublin, I said", now - 85), {**FAILED, "seq": 1, "turn_id": turns[0]["id"], "at": now - 70},
              ev(2, report(FAILED), now - 60), ev(3, report(FAILED), now - 20, sent_by="mystical:checks")]
    monkeypatch.setattr(node_client, "api", lambda *a, **k: {"turns": turns, "events": events, "next_cursor": 4, "now": time.time()})
    assert node_mirror.sync(store.get_session(sid), force=True) == 4
    assert said(b) == ["Paris", "Dublin, I said", "Dublin"]
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(turns[0]["id"])
    b.answer(turns[2]["id"], "Paris")


def test_a_steer_to_a_machine_that_drops_the_sender_gets_it_back_on_the_echo(monkeypatch):
    sent = []
    monkeypatch.setattr(node_client, "api", lambda node, m, path, body=None, **k: sent.append(body) or {})
    job = node_run._job_class()("j" + uuid.uuid4().hex, CHAT, "s", node="arda")
    job.remote_job, job.status = "r1", "running"
    assert job.steer(report(FAILED), sent_by=sender.CHECKS_BY) and job.steer("use Paris", sent_by="dashboard")
    assert all(0 <= x.pop("said_ago") < 5 for x in sent)
    assert sent == [{"text": report(FAILED), "auto": True, "sent_by": "mystical:checks"},
                    {"text": "use Paris", "sent_by": "dashboard"}]
    back = [node_run._mirror(job, {"type": "steer", "text": t}).get("sent_by")
            for t in ("typed there", "use Paris", report(FAILED), report(FAILED))]
    assert back == [None, "dashboard", "mystical:checks", None]

    def down(*a, **k):
        raise node_client.NodeError("offline", 0)
    monkeypatch.setattr(node_client, "api", down)
    assert not job.steer("lost", sent_by="dashboard") and job.said == []


@pytest.mark.parametrize("kind, want", [("mine", "dashboard"), ("guest", "node:arda")])
def test_a_person_on_somebody_elses_machine_is_not_you(monkeypatch, kind, want):
    monkeypatch.setattr(node_run.node_trust, "remote", lambda n: {"name": "arda"})
    monkeypatch.setattr(node_run.node_trust, "peer", lambda n: {"kind": kind})
    monkeypatch.setattr(node_client, "api", lambda *a, **k: {"turns": [
        {"id": "r", "prompt": "hi", "sent_by": "dashboard"}, {"id": "m", "prompt": "x", "sent_by": "mystical:checks"}]})
    assert node_run._their_turn("arda", "s", "r")[1] == want
    assert node_run._their_turn("arda", "s", "m")[1] == "mystical:checks"
