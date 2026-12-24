"""The Butler's activity cards: each says what was done, when it was, in the words that were sent."""
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, butler_activity, butler_archive, node_mirror, queue_manager, runner, store, team, transcript_page
from bridge.miniapp.server import transcript_for
from tests.test_butler import CHAT, FakeJob, _end, _no_tasks_left, b  # noqa: F401
from tests.test_butler_follow import _say
from tests.test_spinoffs import runs, world  # noqa: F401

LONG = "Read the log first.\n\n1. Fix the count.\n2. Test it.\n\n" + "It drops the filter. " * 400 + "\nEnd of brief."


@pytest.fixture
def cards(b):  # noqa: F811
    """The Butler's cards as its chat reads them back from the store."""
    _say(b.s["id"], "do the work", None, events=[{"type": "text", "text": "On it."}])

    def read():
        runner._drain_journal()
        return [e for e in transcript_for(store.get_session(b.s["id"]))["events"] if e["type"] == butler_activity.TYPE]
    return read


def did(got):
    return [(c["action"], c["n"]) for c in got]


@pytest.fixture
def queue(b, monkeypatch, tmp_path):  # noqa: F811
    """The real prompt queue, with a runner that says whether the agent is free."""
    free = SimpleNamespace(yes=True, sent=[], refusal=None)

    def run(it):
        if not free.yes:
            return None
        free.sent.append(it.prompt)
        return f"j{len(free.sent)}"
    q = queue_manager.PreviewQueue(run, steer_fn=lambda *a, **k: False)
    monkeypatch.setattr(queue_manager, "enqueue", q.enqueue)
    monkeypatch.setattr(runner, "get_job", lambda jid: SimpleNamespace(refusal=free.refusal))
    monkeypatch.setattr(runner, "steer", lambda sid, text, imgs=None, sent_by=None, **k: False)
    free.q = q
    return free


def test_a_started_task_shows_its_whole_brief_and_nothing_the_bridge_added(b, cards):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "Fix the count", "brief": LONG, "flow": "fix"}])
    (c,) = cards()
    assert (c["action"], c["n"], c["title"], c["session"]) == ("started", t["seq"], "Fix the count", t["session"])
    assert c["said"] == LONG.strip() and c["said"] in b.runs[0]["prompt"]
    assert "[mystical]" not in c["said"] and "worktree" not in c["said"] and "retry" not in c
    assert cards() == [c], "a reload reads the same card"


def test_no_brief_makes_no_message(b, cards):  # noqa: F811
    butler.add(b.s, [{"title": "Release 2.4"}])
    assert [c["said"] for c in cards()] == [""]


def test_a_waiting_task_is_queued_and_starts_when_the_other_is_done(b, cards):  # noqa: F811
    one, two = butler.add(b.s, [{"title": "One", "brief": "first"}, {"title": "Two", "brief": "second", "after": 1}])
    assert did(cards()) == [("started", one["seq"]), ("queued", two["seq"])]
    assert cards()[1]["after"] == one["seq"] and not cards()[1]["session"]
    butler.tell(b.s, str(two["seq"]), "Use the new link.")
    assert did(cards())[-1] == ("added", two["seq"]) and cards()[-1]["said"] == "Use the new link."
    butler.update(b.s, str(one["seq"]), "done")
    last = cards()[-1]
    assert did([last]) == [("started", two["seq"])] and last["after"] == one["seq"]
    assert last["said"].startswith("second") and "Use the new link." in last["said"]
    assert len(cards()) == 4


def test_a_full_board_queues_without_naming_a_task(b, cards, monkeypatch):  # noqa: F811
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    butler.add(b.s, [{"title": "One", "brief": "x"}, {"title": "Two", "brief": "y"}])
    assert [c["action"] for c in cards()] == ["started", "queued"] and "after" not in cards()[1]


def test_a_start_that_fails_never_says_started(b, cards, monkeypatch):  # noqa: F811
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: SimpleNamespace(refusal="That login is gone."))
    butler.add(b.s, [{"title": "One", "brief": "x"}])
    (c,) = cards()
    assert (c["action"], c["what"], c["error"]) == ("failed", "start", "That login is gone.")


def test_a_retry_says_so(b, cards):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    butler.update(b.s, str(t["seq"]), "failed")
    t2 = butler.update(b.s, str(t["seq"]), "queued")
    first, again = cards()
    assert again["action"] == "started" and again["retry"] and "retry" not in first
    assert again["session"] == t2["session"] != first["session"]


def test_words_into_a_running_turn_are_sent_and_into_a_finished_one_resume_it(b, cards, monkeypatch):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    monkeypatch.setattr(runner, "steer", lambda sid, text, imgs=None, sent_by=None, **k: True)
    live = [FakeJob(t["session"])]
    monkeypatch.setattr(runner, "live_job", lambda sid: live[0] if live and sid == t["session"] else None)
    butler.tell(b.s, "1", "Use semicolons.\nNot commas.")
    live.clear()
    butler.tell(b.s, "1", "And add a test.")
    assert [(c["action"], c["said"]) for c in cards()[1:]] == [
        ("sent", "Use semicolons.\nNot commas."), ("resumed", "And add a test.")]
    assert cards()[-1]["was"] == "stopped"


def test_a_finished_task_told_more_is_one_resumed_card(b, cards, queue):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    butler.update(b.s, "1", "done")
    butler.tell(b.s, "1", "The count is wrong.")
    assert did(cards()[1:]) == [("resumed", t["seq"])]
    assert cards()[-1]["was"] == "done" and cards()[-1]["said"] == "The count is wrong."
    assert queue.sent[0].endswith("] The count is wrong."), "the agent still gets the lead"


def test_a_message_that_waits_is_held_then_delivered_once(b, cards, queue):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    queue.yes = False
    butler.tell(b.s, "1", "Later, please.")
    assert did(cards()[1:]) == [("held", t["seq"])]
    queue.yes = True
    queue.q.kick_session(t["session"])
    queue.q.kick_session(t["session"])
    assert [c["action"] for c in cards()[1:]] == ["held", "delivered"] and cards()[-1]["said"] == "Later, please."


def test_a_removed_message_is_never_delivered_and_the_others_words_cant_be_edited(b, cards, queue):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    queue.yes = False
    butler.tell(b.s, "1", "First.")
    butler.tell(b.s, "1", "Second.")
    first, second = queue.q.snapshot(t["session"])["items"]
    queue.q.remove(t["session"], first["id"])
    assert queue.q.edit(t["session"], second["id"], "Second, better.") == "system"
    queue.yes = True
    queue.q.kick_session(t["session"])
    assert [(c["action"], c["said"]) for c in cards()[1:]] == [
        ("held", "First."), ("held", "Second."), ("delivered", "Second.")]


def test_a_refused_message_says_failed(b, cards, queue):  # noqa: F811
    butler.add(b.s, [{"title": "One", "brief": "x"}])
    queue.refusal = "That login is gone."
    butler.tell(b.s, "1", "Go on.")
    assert [(c["action"], c.get("what")) for c in cards()[1:]] == [("failed", "message")]


def test_refused_calls_leave_no_card(b, cards):  # noqa: F811
    butler.add(b.s, [{"title": "One", "brief": "x"}])
    for call in (lambda: butler.tell(b.s, "1", " "), lambda: butler.tell(b.s, "9", "hi"),
                 lambda: butler.answer(b.s, "1", [], "q1")):
        with pytest.raises(butler.Refused):
            call()
    assert len(cards()) == 1


QS = [{"header": "Date", "question": "Which date?", "options": [{"label": "Closed on"}]}]


def test_an_answer_shows_the_question_and_only_when_it_was_taken(b, cards, monkeypatch):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    job = FakeJob(t["session"], [{"kind": "question", "request_id": "q1", "questions": QS}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    from bridge import butler_memory
    monkeypatch.setattr(butler_memory, "validate_answer", lambda *a: None)
    given = [{"header": "Date", "labels": ["Closed on"], "notes": "In local time."}]
    respond, job.respond = job.respond, lambda *a, **k: False
    with pytest.raises(butler.Refused):
        butler.answer(b.s, "1", given, "q1", "u1")
    assert len(cards()) == 1
    job.respond = respond
    butler.answer(b.s, "1", given, "q1", "u1")
    c = cards()[-1]
    assert (c["action"], c["by"], c["qa"]) == ("answered", "butler", [{"q": "Which date?", "a": "Closed on\nIn local time."}])
    # Your own answer in the Butler's chat, passed on by the bridge.
    job.pending = [{"kind": "question", "request_id": "q2", "questions": QS}]
    assert butler.forward(b.s["id"], given, QS)
    assert cards()[-1]["by"] == "you" and len(cards()) == 3


def test_reopen_shows_once_and_claims_no_message(b, cards):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    butler.update(b.s, "1", "done")
    butler_archive.reopen(b.s, {"task": "1"})            # on the board already: nothing happened
    butler.remove_finished(b.s)
    butler_archive.reopen(b.s, {"task": "1"})
    assert did(cards()[1:]) == [("reopened", t["seq"])] and cards()[-1]["said"] == ""


def test_secrets_are_cut(b, cards):  # noqa: F811
    key = "ghp_" + "a1B2" * 10
    assert key not in team.redact(key)[0]
    butler.add(b.s, [{"title": "One", "brief": f"Use {key} for the call."}])
    assert key not in str(cards()) and "for the call." in cards()[0]["said"]


def test_a_running_butler_turn_carries_its_card_live(b, cards, monkeypatch):  # noqa: F811
    job = SimpleNamespace(events=[], add=lambda ev: job.events.append(ev))
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == b.s["id"] else None)
    butler.add(b.s, [{"title": "One", "brief": "x"}, {"title": "Two", "brief": "y"}])
    assert did(job.events) == [("started", 1), ("started", 2)] and not cards()


def test_a_turn_another_machine_never_took_says_it_did_not_arrive(b, cards):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "x"}])
    job = SimpleNamespace(store_session_id=t["session"], interrupted=False, sent_by=butler.SENT_BY, node="n1",
                          status="error", remote_job=None, error_msg="homelab didn't answer")
    butler.turn_ended(job, False)
    assert (cards()[-1]["action"], cards()[-1]["what"]) == ("failed", "reach")
    job.remote_job = "r1"
    butler.turn_ended(job, False)
    assert len(cards()) == 2


def test_a_late_card_does_not_stretch_the_turn_it_joins(b, cards):  # noqa: F811
    before = transcript_page.summarize(store.transcript(b.s["id"]))["turns"][-1]["sum"]["ended"]
    time.sleep(0.02)
    butler.add(b.s, [{"title": "One", "brief": "x"}])
    assert cards()
    assert transcript_page.summarize(store.transcript(b.s["id"]))["turns"][-1]["sum"]["ended"] == before


# --- chats from before the cards ---------------------------------------------------

def _at(table, where, col, at):
    with closing(store._connect()) as c:
        c.execute(f"UPDATE {table} SET {col}=? WHERE {where[0]}=?", (at, where[1]))
        c.commit()


@pytest.fixture
def old(b, monkeypatch):  # noqa: F811
    """A Butler whose task was started, told and woken before any card was recorded."""
    monkeypatch.setattr(butler_activity, "note", lambda *a, **k: None)
    now = time.time() - 10_000
    u1 = _say(b.s["id"], "fix the count", None, events=[{"type": "text", "text": "On it."}, {"type": "result", "result": "Started."}])
    u2 = _say(b.s["id"], "it is wrong", None, events=[{"type": "text", "text": "Sent it back."}])
    (t,) = butler.add(b.s, [{"title": "Fix the count", "brief": "Read it.\n\nThen fix it."}])
    c1 = _say(t["session"], b.runs[0]["prompt"], butler.SENT_BY,
              events=[{"type": "steer", "text": "[from the Butler “Shop”] use\nthis"}, {"type": "steer", "text": "typed by you"}])
    c2 = _say(t["session"], "[from the Butler “Shop”] The count is wrong.", butler.SENT_BY)
    _say(t["session"], "typed by you", None)
    store.finish_turn(c1, "done", None, 60)
    for tid, at in ((u1, now), (u2, now + 1000)):
        _at("turns", ("id", tid), "started", at)
        _at("events", ("turn_id", tid), "ts", at + 1)
    for tid, at in ((c1, now + 10), (c2, now + 1010)):
        _at("turns", ("id", tid), "started", at)
        _at("events", ("turn_id", tid), "ts", at + 1)
    return SimpleNamespace(t=t, u1=u1, u2=u2)


def test_an_old_chat_gets_the_cards_its_record_proves(b, old):  # noqa: F811
    sid = b.s["id"]
    page = transcript_for(store.get_session(sid), tail=20)
    got = [e for e in page["events"] if e["type"] == butler_activity.TYPE]
    assert [(c["action"], c["said"], c["turn_id"]) for c in got] == [
        ("started", "Read it.\n\nThen fix it.", old.u1), ("sent", "use\nthis", old.u1),
        ("resumed", "The count is wrong.", old.u2)]
    seqs = [e["seq"] for e in page["events"]]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)
    assert isinstance(page["oldest_seq"], int) and page["next_cursor"] == store.transcript(sid)["next_cursor"]
    assert transcript_for(store.get_session(sid), tail=20)["events"] == page["events"], "the same on every read"
    assert not any(e["type"] == butler_activity.TYPE for e in store.transcript(sid)["events"]), "and never stored"
    assert not [e for e in transcript_for(store.get_session(old.t["session"]))["events"] if e["type"] == butler_activity.TYPE]


def test_a_recorded_card_is_never_made_again_from_history(b, old):  # noqa: F811
    store.append_event(b.s["id"], old.u2, {"type": butler_activity.TYPE, "id": "a1", "action": "resumed", "n": 1, "title": "x"})
    with closing(store._connect()) as c:
        c.execute("UPDATE events SET ts=(SELECT started+15 FROM turns WHERE id=?) WHERE turn_id=? AND type=?",
                  (old.u2, old.u2, butler_activity.TYPE))
        c.commit()
    got = [e for e in transcript_for(store.get_session(b.s["id"]))["events"] if e["type"] == butler_activity.TYPE]
    assert [c["action"] for c in got] == ["started", "sent", "resumed"] and got[-1]["id"] == "a1"


# --- a Butler on another machine ---------------------------------------------------

def test_a_mirror_takes_a_late_card_into_its_own_turn_once(b, monkeypatch):  # noqa: F811
    s = store.create_session(CHAT, "/shop", origin="mirror:n1")
    mine = _say(s["id"], "do it", None, events=[{"type": "text", "text": "ok"}])
    store.set_node(s["id"], {"remote": {"n1": s["id"]}, "mirror": {"node": "n1", "linked": ["theirs"]}})
    ev = {"type": butler_activity.TYPE, "id": "a9", "action": "started", "n": 2, "title": "Two", "turn_id": "theirs", "at": time.time() + 5}
    page = {"turns": [{"id": "theirs", "status": "done"}], "next_cursor": 3,
            "events": [{"type": "text", "text": "ok", "turn_id": "theirs", "seq": 1}, {**ev, "seq": 2}]}
    monkeypatch.setattr(node_mirror.node_client, "api", lambda *a, **k: page)
    for _ in range(2):
        node_mirror._sync(store.get_session(s["id"]), "n1")
    got = store.transcript(s["id"])["events"]
    assert [(e["type"], e["turn_id"]) for e in got] == [("text", mine), (butler_activity.TYPE, mine)]
