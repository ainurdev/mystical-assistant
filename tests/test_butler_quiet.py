"""The Butler's quiet marker never reaches a reader, and nothing else goes with it."""
import json
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_quiet, chat_search, message_pins, runner, share,
                    store, transcript_page, waits)
from bridge.dashboard import server as dash
from tests.test_butler import CHAT, _no_tasks_left, b  # noqa: F401
from tests.test_butler_dismiss import _dash, gone  # noqa: F401
from tests.test_butler_follow import _say
from tests.test_spinoffs import runs, world  # noqa: F401

Q, FOLLOW = butler.QUIET, butler.FOLLOW_SENT_BY
NOTE = "I'll verify the cleanup report."


def _text(t):
    return {"type": "text", "text": t}


def _result(t):
    return {"type": "result", "result": t}


def _job(sid, result, *events, by=FOLLOW, id=None):
    return SimpleNamespace(id=id, chat_id=CHAT, store_session_id=sid, status="done", tg_live=False, sent_by=by,
                           result=result, events=list(events), texts=[e["text"] for e in events if e["type"] == "text"],
                           error_msg=None, elapsed=1)


@pytest.fixture
def pings(monkeypatch):
    from bridge import channel, goals
    told = []
    monkeypatch.setattr(channel, "quiet_ping", lambda sid: False)
    monkeypatch.setattr(goals, "verdict", lambda job: None)
    monkeypatch.setattr(waits, "get", lambda sid: None)
    monkeypatch.setattr(waits, "target_ended", lambda job: None)
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **k: told.append((text, k["body"])))
    return told


@pytest.mark.parametrize("said, left", [
    (Q, ""), (f"  {Q}\n", ""), (f"Plan saved.\n\n{Q}", "Plan saved."), (f"{Q}\nPlan saved.", "Plan saved."),
    (f"It ends in {Q}", f"It ends in {Q}"), (f"> {Q}", f"> {Q}"), (f"```\n{Q}\n```", f"```\n{Q}\n```"), (None, "")])
def test_only_a_marker_on_its_own_line_goes(said, left):
    assert butler_quiet.strip(said) == left


@pytest.mark.parametrize("result, events", [
    (Q, [_text(NOTE), _text(Q)]),                       # Claude, Codex: its last words again as the result
    (Q, [_text(NOTE)]),                                 # the result alone
    ("", [_text(NOTE), _text(Q), {"type": "tool"}]),    # Codex: a tool after the last words
    (f"{NOTE}\n\n{Q}", [])])
def test_a_ping_says_the_progress_and_never_the_marker(b, pings, result, events):  # noqa: F811
    runner._announce_end(_job(b.s["id"], result, *events))
    (text, body), = pings
    assert body == NOTE and Q not in text


def test_a_ping_for_a_card_names_the_card(b, pings):  # noqa: F811
    runner._announce_end(_job(b.s["id"], Q, {"type": "report", "title": "Migration report"}, _text(Q)))
    runner._announce_end(_job(b.s["id"], Q, {"type": "offer", "title": "Review"}, _text(Q)))
    assert [p[1] for p in pings] == ["Migration report", "Review"]


@pytest.mark.parametrize("result, events", [(Q, [_text(Q)]), (Q, []), ("", [_text(Q), {"type": "tool"}])])
def test_a_marker_only_check_in_pings_nobody(b, pings, result, events):  # noqa: F811
    runner._announce_end(_job(b.s["id"], result, *events))
    assert not pings


def test_a_resumed_or_refollowed_check_in_is_still_one(b, pings):  # noqa: F811
    sid = b.s["id"]
    first = _say(sid, "[mystical] A task of yours moved", FOLLOW)
    then = _say(sid, "⏮ Claude Code carried on the turn a bridge restart cut.", None)
    for tid, by in ((first, None), (then, None), (then, "mystical:resume")):
        runner._announce_end(_job(sid, Q, _text(Q), by=by, id=tid))
    assert not pings
    mine = _say(sid, "say it back", None)
    runner._announce_end(_job(sid, Q, _text(Q), by=None, id=mine))
    assert pings[0][1] == Q


def test_whoever_waited_on_the_butler_reads_its_words(b, monkeypatch):  # noqa: F811
    said = []
    monkeypatch.setattr(waits, "_wake", lambda w, v, text, why: said.append(text))
    for result, events in ((Q, [_text(NOTE), _text(Q)]), (Q, [_text(Q)])):
        monkeypatch.setattr(waits, "_waits", {"w": {"on": b.s["id"], "title": "Butler", "then": "go on", "chat_id": CHAT}})
        monkeypatch.setattr(waits, "_load_locked", lambda: None)
        monkeypatch.setattr(waits, "_save_locked", lambda: None)
        waits.target_ended(_job(b.s["id"], result, *events))
    assert NOTE in said[0] and Q not in said[0] + said[1] and "ended with" not in said[1]


def test_history_outline_pins_search_and_share_leave_it_out_and_the_journal_keeps_it(b):  # noqa: F811
    sid = b.s["id"]
    mixed = _say(sid, "[mystical] moved", FOLLOW, [_text(NOTE), {"type": "tool", "name": "Read"}, _text(Q), _result(Q)])
    mine = _say(sid, f"what is {Q}?", "dashboard", [_text(Q), _result(Q)])
    data = store.transcript(sid)
    sums = {t["id"]: t["sum"]["answer"] for t in transcript_page.summarize(data)["turns"]}
    assert sums[mixed] == NOTE and sums[mine] == Q
    seqs = {t: [e["seq"] for e in data["events"] if e["turn_id"] == t and e["type"] in ("text", "result")] for t in (mixed, mine)}
    s = store.get_session(sid)
    assert message_pins.set_pinned(s, mixed, seqs[mixed][0], True)
    assert not message_pins.set_pinned(s, mixed, seqs[mixed][-1], True)
    assert message_pins.set_pinned(s, mine, seqs[mine][-1], True)
    assert {p["text"] for p in message_pins.read(s)} == {NOTE, Q}
    assert {h["turn"] for h in chat_search.in_chat(sid, "butler:quiet")} == {mine}
    assert chat_search.in_chat(sid, "cleanup report")
    page = share.render(store.create_share(sid)["token"])

    assert page.count(Q) == 3 and "verify the cleanup report" in page    # the prompt, its text and its result
    raw = [json.dumps(e) for e in store.events_of_turn(sid, mixed)]
    assert sum(Q in r for r in raw) == 2


def test_only_a_paired_machine_may_call_a_turn_a_check_in(gone, monkeypatch):  # noqa: F811
    """The sending half is tests/test_node_mirror.py's."""
    sent, real = [], runner.start_streaming_job
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: sent.append(k.get("sent_by")) or real(*a, **k))
    body = {"prompt": "moved", "session_id": gone.s["id"], "auto": True, "butler_follow": True}
    assert _dash("_run", CHAT, body, via="gondor") == 200
    assert _dash("_run", CHAT, body) == 200
    assert sent == [FOLLOW, "dashboard"]


# --- a finish whose Butler is busy (2026-12-27: one waited 19 minutes behind a grill) ---------

@pytest.fixture
def ended(b, pings, monkeypatch):  # noqa: F811
    """A task of a Butler ends its turn. `busy`: the Butler is in a turn, so its queue can't move."""
    from bridge import queue_manager
    w = SimpleNamespace(busy=True, pings=pings, fire=b.fire)
    q = queue_manager.PreviewQueue(run_fn=lambda item: None if w.busy else "job1", publish_fn=lambda sid, snap: None)
    monkeypatch.setattr(queue_manager, "enqueue", q.enqueue)
    monkeypatch.setattr(queue_manager, "snapshot", q.snapshot)
    w.t, = butler.add(b.s, [{"title": "Fix login"}])
    w.sid = w.t["session"]
    b.timers.clear()

    def end():
        job = _job(w.sid, "Pushed it.", _text("Pushed it."), by=butler.SENT_BY,
                   id=_say(w.sid, "go", butler.SENT_BY, [_result("Pushed it.")]))
        butler.turn_ended(job, resumed=False)
        runner._announce_end(job)
    w.end, w.free = end, lambda: (setattr(w, "busy", False), q.kick_session(b.s["id"]))
    w.follow, w.late = (lambda: b.timers[0].fn(*b.timers[0].args)), (lambda: b.timers[-1].fn(*b.timers[-1].args))
    end()
    return w


def test_a_finish_still_waiting_behind_a_busy_butler_pings_you_itself(ended):
    assert not ended.pings                     # not at once: most waits are seconds
    ended.fire()
    (text, body), = ended.pings
    assert "finished" in text and "task #1 of" in text and body == "Pushed it."


def test_a_butler_that_took_the_finish_in_time_leaves_no_second_ping(ended):
    ended.follow()
    ended.free()
    ended.late()
    assert not ended.pings


def test_a_task_sent_back_to_work_meanwhile_pings_nothing(ended):
    ended.follow()
    _say(ended.sid, "one more thing", butler.SENT_BY)       # a newer turn: its own end tells
    ended.late()
    assert not ended.pings


def test_a_task_marked_done_meanwhile_pings_nothing(ended, b):  # noqa: F811
    ended.follow()
    butler.update(b.s, "1", "done")
    ended.late()
    assert not ended.pings


def test_a_task_that_only_waits_is_not_called_finished(ended, monkeypatch):
    ended.follow()
    monkeypatch.setattr(butler, "_live", lambda *a: ("waiting", "waiting on a timer"))
    ended.late()
    assert not ended.pings
