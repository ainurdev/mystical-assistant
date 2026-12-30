"""What is still owed on a Butler's board (bridge/butler_followups.py): only explicit records become a
follow-up, the same step is one, and only a result settles it. No model runs in any of this."""
import json
import subprocess
import threading
import time
from contextlib import closing
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_archive, butler_continuity, butler_followups as fu, butler_updates, config,
                    gateway, message_pins, multi_api, node_peer, node_trust, retro, retro_review, runner, store)
from bridge.dashboard import server as dash
from tests.test_butler import CHAT, FakeJob, _no_tasks_left, b  # noqa: F401
from tests.test_butler_follow import _call, _say
from tests.test_retro import _no_retros_left, _ready  # noqa: F401
from tests.test_retro_node import hub  # noqa: F401
from tests.test_sender import FAILED, PASSED, report
from tests.test_spinoffs import runs, world  # noqa: F401

RELOAD = "It keeps its old code until you press reload."


def _post(b, what, code=200, sid=None, **body):
    got, status = multi_api.post("butler/followup/" + what, {"session_id": sid or b.s["id"], **body}, CHAT)
    assert status == code, got
    return got


def _view(b, sid=None, skip="0"):
    got, status = multi_api.get("butler/followups", {"session": [sid or b.s["id"]], "skip": [skip]}, CHAT)
    assert status == 200, got
    return got


def _open(b):
    return [i for i in _view(b)["items"] if i["state"] == "open"]


def _last_seq(sid):
    with closing(store._connect()) as c:
        return c.execute("SELECT max(seq) FROM events WHERE session_id=?", (sid,)).fetchone()[0]


def _task(b, title, text=RELOAD):
    """A task that said `text`: (task, the source of it)."""
    t = butler.add(b.s, [{"title": title}])[0]
    turn = _say(t["session"], "Do it", butler.SENT_BY, [{"type": "text", "text": text}])
    return t, f"{turn}:{_last_seq(t['session'])}"


def _handoff(b, source, **kw):
    return _call(b, "checkpoint", kind="handoff", source=source, quote=RELOAD,
                 **{"topic": "Press reload and test", "consequence": "Nothing new is live.", **kw})


def test_only_explicit_records_owe_anything(b):
    t, source = _task(b, "Ship")
    _say(b.s["id"], "Thanks, I saw it", events=[{"type": "text", "text": "Please test it. I recommend a cleanup."}])
    butler.update(b.s, "1", "done")
    turn, seq = source.split(":")
    assert message_pins.set_pinned(store.get_session(t["session"]), turn, int(seq), True)
    _call(b, "checkpoint", kind="finding", source=source, quote=RELOAD)
    said = _say(b.s["id"], "Use Dublin")
    _call(b, "remember", topic="region", kind="decision", source=said, quote="Use Dublin")
    assert _view(b) == {"items": [], "resolved": 0, "skip": 0}
    assert butler.view(b.s)["followups"] == {"yours": 0, "agents": 0, "later": 0}


def test_every_source_says_who_owes_it_and_links_its_passage(b):
    sid = b.s["id"]
    t, source = _task(b, "Ship")
    said = _say(sid, "I will test on Friday. Decide the logo later.", events=[{"type": "text", "text": "I will report back."}])
    _call(b, "remember", topic="Phone test", kind="commitment", source=said, quote="I will test on Friday",
          consequence="The release waits.")
    _call(b, "remember", topic="Logo", kind="deferred", source=said, quote="Decide the logo later")
    promise = next(i for i in _call(b, "history")["items"] if i["body"] == "I will report back.")
    _call(b, "checkpoint", kind="promise", source=promise["source"], quote="I will report back.")
    _handoff(b, source)
    _post(b, "save", source=source, title="Test on the laptop", why="It may break there", owes="agent")
    items = {i["kind"]: i for i in _view(b)["items"]}
    assert {k: i["owes"] for k, i in items.items()} == {
        "commitment": "you", "deferred": "you", "promise": "agent", "handoff": "you", "saved": "agent"}
    assert items["commitment"]["why"] == "The release waits." and items["deferred"]["why"] == ""
    ask, = items["handoff"]["asks"]
    assert (f"{ask['turn']}:{ask['seq']}", ask["session"], ask["task"]) == (source, t["session"], 1)
    assert items["commitment"]["asks"][0]["session"] == sid
    assert butler.view(b.s)["followups"]["yours"] == 3 and butler.view(b.s)["followups"]["agents"] == 2
    assert len(b.runs) == 1 and not b.sent, "nothing was started or told"


def test_repeats_join_by_identity_and_never_by_title(b):
    _, s1 = _task(b, "Ship")
    _, s2 = _task(b, "Pins")
    _, s3 = _task(b, "Docs")
    first = _handoff(b, s1)
    assert _handoff(b, s1, topic="Other words") == {"follow_up": first["follow_up"], "state": "open", "added": False}
    _handoff(b, s2, follow_up=first["follow_up"])
    _handoff(b, s3)                                     # the same title, not said to be the same step
    assert sorted(len(i["asks"]) for i in _open(b)) == [1, 2]
    _post(b, "save", source=s3, follow_up=first["follow_up"])
    one = next(i for i in _open(b) if i["id"] == first["follow_up"])
    assert [a["task"] for a in one["asks"]] == [1, 2, 3]
    # Your own commitment to that step joins it, and closing it there closes the one.
    said = _say(b.s["id"], "I will press reload")
    c = _call(b, "remember", topic="reload", kind="commitment", source=said, quote="I will press reload",
              follow_up=first["follow_up"])
    assert len(_open(b)) == 2 and not [i for i in _open(b) if i["kind"] == "commitment"]
    done = _say(b.s["id"], "Reloaded, it works")
    _call(b, "remember", topic="reload", kind="completed", source=done, quote="Reloaded, it works", replaces=c["id"])
    one = next(i for i in _view(b)["items"] if i["id"] == first["follow_up"])
    assert one["state"] == "resolved" and one["result"] == "Reloaded, it works" and len(one["asks"]) == 4


def test_a_double_save_is_one_and_two_steps_from_one_message_are_two(b):
    _, source = _task(b, "Ship")
    a = _post(b, "save", source=source, title="Test it")
    assert _post(b, "save", source=source, title="test it") == {"ok": True, "id": a["id"], "added": False}
    _post(b, "save", source=source, title="Tell support")
    assert len(_open(b)) == 2
    _post(b, "save", 400, source=source, title=" ")
    _post(b, "save", 400, source=source, title="x", owes="nobody")
    _post(b, "save", 400, source="nope:1", title="x")


def test_reading_and_acknowledging_settle_nothing(b):
    _, source = _task(b, "Ship")
    said = _say(b.s["id"], "I will test on Friday")
    c = _call(b, "remember", topic="test", kind="commitment", source=said, quote="I will test on Friday")
    h = _handoff(b, source)["follow_up"]
    butler_updates.read(b.s, [i["id"] for i in butler_updates.page(b.s)["items"]])
    seen = _say(b.s["id"], "OK, seen")
    for old in (c["id"], h):
        with pytest.raises(butler.Refused):
            _call(b, "remember", topic="ack", kind="acknowledged", source=seen, quote="OK, seen", replaces=old, task=None)
    assert len(_open(b)) == 2


def test_only_the_owners_words_close_a_handoff(b):
    _, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    child = butler.tasks(b.s["id"])[0]["session"]
    later = _say(child, "Go on", butler.SENT_BY, [{"type": "result", "result": "All tested"}])
    src = f"{later}:{_last_seq(child)}"
    for kind in ("resolved", "handoff"):
        with pytest.raises(butler.Refused):
            _call(b, "checkpoint", kind=kind, source=src, quote="All tested", replaces=h)
    assert _open(b)[0]["changed"][0]["last"]["quote"] == "All tested"
    said = _say(b.s["id"], "Pressed it, fine")
    _call(b, "remember", topic="reload", kind="completed", source=said, quote="Pressed it, fine", replaces=h, task="1")
    assert not _open(b) and _view(b)["items"][0]["result"] == "Pressed it, fine"


def test_defer_resolve_reopen_keep_results_and_a_later_ask_brings_it_back(b, monkeypatch):
    t, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    for until in (time.time() - 5, time.time() + 9e8, "soon", True, float("nan")):
        _post(b, "defer", 400, id=h, until=until)
    until = time.time() + 3600
    _post(b, "defer", id=h, until=until)
    assert butler.view(b.s)["followups"] == {"yours": 0, "agents": 0, "later": 1}
    now = time.time()
    with monkeypatch.context() as m:
        m.setattr(fu.time, "time", lambda: now + 7200)
        assert _open(b)[0]["back"]
    _post(b, "resolve", 400, id=h, result="  ")
    _post(b, "resolve", id=h, result="Works on both")
    _post(b, "resolve", 400, id=h, result="Again")
    _post(b, "defer", 400, id=h, until=None)
    assert _view(b)["items"][0]["result"] == "Works on both"
    assert _call(b, "health")["owner_followups"] == 0 and not _call(b, "briefing")["owner_followups"]
    assert _call(b, "recall", query="works on both")["follow_ups"][0]["state"] == "resolved"
    # Asked again, in a later message: open, and it says why. The old result is in its history.
    turn = _say(t["session"], "More", butler.SENT_BY, [{"type": "text", "text": RELOAD}])
    seq = _last_seq(t["session"])
    _handoff(b, f"{turn}:{seq}", follow_up=h)
    one, = _open(b)
    assert one["again"] and [x["text"] for x in one["log"] if x["act"] == "resolved"] == ["Works on both"]
    _post(b, "reopen", 400, id=h)
    _post(b, "resolve", id=h, result="Still fine")
    _post(b, "reopen", id=h)
    assert _open(b) and [x["act"] for x in _open(b)[0]["log"]] == ["deferred", "resolved", "resolved", "reopened"]


def test_it_outlives_the_archive_and_collects_later_evidence(b, monkeypatch):
    t, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    butler.update(b.s, "1", "done", "Merged")
    monkeypatch.setattr(butler_archive, "WORKING_SET", 1)
    monkeypatch.setattr(butler_archive, "RECENT", 0)
    butler_updates.read(b.s, [i["id"] for i in butler_updates.page(b.s)["items"]])
    butler.add(b.s, [{"title": "Next"}])
    assert not butler.task(t["id"])["cleared"], "an open follow-up keeps its task in sight"
    butler.remove_finished(b.s)
    _say(t["session"], "One more", butler.SENT_BY, [{"type": "text", "text": "Rolled out to the laptop"}])
    one, = _open(b)
    assert one["id"] == h and one["task"]["archived"]
    c, = one["changed"]
    assert c["moved"] and c["state"] == "done" and c["updates"] == 1 and c["last"]["quote"] == "Rolled out to the laptop"
    _post(b, "resolve", id=h, result="Done")
    assert None not in (butler_continuity.protected(store._connect(), b.s["id"]) or {1})
    store.delete_session(t["session"])
    gone = _view(b)["items"][0]["asks"][0]
    assert gone["quote"] == RELOAD and gone["session"] is None


def test_a_retro_item_you_set_aside_is_one_follow_up_across_retros(b, monkeypatch):
    _say(b.s["id"], "Plan", events=[{"type": "text", "text": "v1 or v2?"}])
    retro.start(b.s)
    item, = _ready(b)["items"]
    assert not _open(b), "an open question of a Retro is not owed yet"
    retro.save(b.s, {"item": item["id"], "later_until": "next"})
    retro.submit(b.s)
    one, = _open(b)
    assert one["kind"] == "retro" and one["owes"] == "you" and one["why"] == "The release depends on it."
    retro.start(b.s)
    back = next(i for i in _ready(b)["items"] if i["section"] == "back")
    assert [i["id"] for i in _open(b)] == [one["id"]] and _open(b)[0]["in_retro"]
    retro.save(b.s, {"item": back["id"], "later_until": time.time() + 3600})
    retro.submit(b.s)
    assert _view(b)["items"][0]["state"] == "later" and _view(b)["items"][0]["id"] == one["id"]
    # Settled on the board: no Retro brings it back, due or not.
    _post(b, "resolve", id=one["id"], result="v2")
    now = time.time()
    monkeypatch.setattr(retro.time, "time", lambda: now + 7200)
    assert not retro.due_later(b.s["id"])
    with closing(store._connect()) as c:
        back, pending, blocked = retro._prior(c, b.s["id"], now + 7200)
    assert not back and not pending and [x["context"] for x in blocked] == ["resolved v2"]


def test_a_live_card_stays_on_its_task(b, monkeypatch):
    t, _ = _task(b, "Ship")
    job = FakeJob(t["session"], [{"request_id": "q1", "kind": "question", "questions": [{"question": "Region?", "header": "Region"}]},
                                 {"request_id": "p1", "kind": "permission", "tool_name": "Bash", "input": {"command": "secret"}}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    assert len(butler.view(b.s)["tasks"][0]["cards"]) == 2 and not _view(b)["items"]
    seq = store.append_event(t["session"], store.last_turn(t["session"])["id"],
                             {"type": "permission", "request_id": "p1", "input": {"command": "secret"}})
    _post(b, "save", 400, source=f"{store.last_turn(t['session'])['id']}:{seq}", title="Allow it")
    assert not job.answered


def test_a_pinned_prompt_or_steer_can_be_saved_but_only_from_this_board(b):
    said = _say(b.s["id"], "Remember the laptop")
    _post(b, "save", source="prompt:" + said, title="Laptop")
    ask = _open(b)[0]["asks"][0]
    assert ask["quote"] == "Remember the laptop" and ask["turn"] == said and ask["seq"] is None
    other = _say(b.world.s["id"], "Private")
    _post(b, "save", 400, source="prompt:" + other, title="Not mine")
    _post(b, "resolve", 400, id="f000", result="x")
    got, code = multi_api.post("butler/followup/save", {"session_id": b.world.s["id"], "source": "prompt:" + other, "title": "x"}, CHAT)
    assert code == 400 and "Butler" in got["error"]
    assert multi_api.get("butler/followups", {"session": [b.s["id"]]}, CHAT + 1)[1] == 404


def test_a_butler_on_a_paired_machine_keeps_them_there(b, hub):  # noqa: F811
    sid, node = hub
    _, source = _task(b, "Ship")
    said = _say(b.s["id"], "I will test")
    _call(b, "remember", topic="test", kind="commitment", source=said, quote="I will test")
    made = _post(b, "save", sid=sid, source=source, title="Test after updating")
    items = _view(b, sid)["items"]
    assert {i["title"] for i in items} == {"test", "Test after updating"}
    assert next(i for i in items if i["kind"] == "commitment")["asks"][0]["session"] == sid, "its chat's id here"
    _post(b, "resolve", sid=sid, id=made["id"], result="Works there")
    assert len(_open(b)) == 1
    assert multi_api.get("butler", {"session": [sid]}, CHAT)[0]["followups"]["yours"] == 1


def _ask(method, path, via, qs=None, body=None):
    out = []
    h = SimpleNamespace(headers={"X-Mystical-Via-Node": via} if via else {}, _json=lambda d, code=200: out.append((d, code)))
    if method == "GET":
        dash.Handler._get_api(h, path, {k: [v] for k, v in qs.items()})
    else:
        dash.Handler._post_api(h, path, body)
    return out[0]


def test_a_paired_device_reads_them_only_where_it_may_read_the_chat(b, monkeypatch):
    peers = {"guest": {"kind": "guest", "level": "run"}, "mine": {"kind": "mine", "level": "admin"}}
    monkeypatch.setattr(node_trust, "peer", peers.get)
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    _, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    sid = b.s["id"]
    for via, code in (("guest", 404), ("mine", 200), (None, 200)):
        got, status = _ask("GET", "/local/butler/followups", via, {"session": sid})
        assert status == code and (RELOAD in str(got)) == (code == 200)
        board, _ = _ask("GET", "/local/butler", via, {"session": sid})
        assert ("followups" in board) == (code == 200)
    for what in ("save", "defer", "resolve", "reopen"):
        assert _ask("POST", "/local/butler/followup/" + what, "guest", body={
            "session_id": sid, "id": h, "result": "x", "source": source, "title": "x"})[1] == 404
        assert node_peer.allowed("run", "POST", "butler/followup/" + what)
    assert not node_peer.allowed("run", "POST", "butler/followup/other")
    assert len(_open(b)) == 1


def test_a_long_board_reads_fast_and_pages_what_is_resolved(b):
    sid, now = b.s["id"], time.time()
    with closing(store._connect()) as c:
        c.execute("BEGIN")
        for n in range(1, 401):
            c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,cleared,created,updated) VALUES(?,?,?,?,?,?,1,1,?)",
                      (f"{sid}t{n}", sid, n, f"Task {n}", "done", f"{sid}s{n}", now))
            c.execute("INSERT INTO turns(id,session_id,seq,prompt,status,started) VALUES(?,?,0,'x','done',1)", (f"{sid}u{n}", f"{sid}s{n}"))
            c.executemany("INSERT INTO events(session_id,turn_id,seq,type,payload,ts) VALUES(?,?,?,'text',?,?)", [
                (f"{sid}s{n}", f"{sid}u{n}", k, '{"type":"text","text":"Line %d"}' % k, 10 + k) for k in range(60)])
            if n <= 120:
                fid = f"f{n}"
                c.execute("INSERT INTO butler_followups(butler,id,kind,task,title,created,state,result,acted) "
                          "VALUES(?,?,'saved',?,?,10,?,?,?)", (sid, fid, f"{sid}t{n}", f"Owed {n}",
                                                               *(("resolved", "ok", 1000 + n) if n > 60 else (None, None, None))))
                c.execute("INSERT INTO butler_followup_sources(butler,followup,source,task,quote,at,by) VALUES(?,?,?,?,'Line 5',15,'you')",
                          (sid, fid, f"{sid}u{n}:5", f"{sid}t{n}"))
        c.execute("COMMIT")
    t0 = time.perf_counter()
    v = _view(b)
    full = time.perf_counter() - t0
    t0 = time.perf_counter()
    assert fu.summary(sid)["yours"] == 60
    poll = time.perf_counter() - t0
    assert full < 3 and poll < .5, (full, poll)
    assert len(v["items"]) == 80 and v["resolved"] == 60 and v["more"] == 20
    assert v["items"][0]["changed"][0]["updates"] == 54
    last = _view(b, skip="40")
    assert "more" not in last and last["items"][-1]["title"] == "Owed 61"
    assert multi_api.get("butler/followups", {"session": [sid], "skip": ["-1"]}, CHAT)[1] == 400


# --- which of the ledger's words still count, and which came last (bridge/sender.py) ---------------

def _raw(b, name, source, kind, quote, replaces=None, at=None, topic="Phone test", task=None):
    """A ledger row as an older bridge left it, with none of today's checks. Its id is per board."""
    ident = b.s["id"][:12] + name
    with closing(store._connect()) as c:
        c.execute("INSERT INTO butler_memory VALUES(?,?,?,?,?,?,?,?,?)",
                  (ident, b.s["id"], task, topic, kind, source, quote, at or time.time(), replaces))
        c.commit()
    return ident


def _forget_when(turn, started=None):
    """A turn from before its time was kept: only its start is known."""
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET said_at=NULL,started=COALESCE(?,started) WHERE id=?", (started, turn))
        c.commit()


def _queued(b, text, said_ago, started_ago=0):
    """A prompt that waited: said first, run later."""
    turn = _say(b.s["id"], text)
    with closing(store._connect()) as c:
        now = time.time()
        c.execute("UPDATE turns SET said_at=?,started=? WHERE id=?", (now - said_ago, now - started_ago, turn))
        c.commit()
    return turn


def _promise_to_test(b, text="I will test the phone", **kw):
    return _call(b, "remember", topic="Phone test", kind="commitment", source=_say(b.s["id"], text), quote=text, **kw)["id"]


AMBIGUOUS = report(FAILED) + "\nplease retry"


@pytest.mark.parametrize("text", [report(FAILED), AMBIGUOUS], ids=["a report", "ambiguous"])
def test_words_that_are_not_provably_yours_owe_nothing_and_settle_nothing(b, text):
    mine = _promise_to_test(b)
    bad = _say(b.s["id"], text, by=None, events=[FAILED])
    _raw(b, "owes", bad, "commitment", "1 failed", topic="Fix the test")
    _raw(b, "settles", bad, "completed", "1 failed", replaces=mine)
    assert [(i["id"], i["state"]) for i in _view(b)["items"]] == [(mine, "open")]
    assert butler.view(b.s)["followups"] == {"yours": 1, "agents": 0, "later": 0, "first": "Phone test"}
    assert [r["id"] for r in _call(b, "recall")["records"]] == [mine]
    assert [(r["id"], r["follow_up"]) for r in _call(b, "briefing")["owner_followups"]] == [(mine, mine)]
    assert _call(b, "health")["owner_followups"] == 1


def test_a_board_poll_reads_no_chats_whole_history(b, monkeypatch):
    """A fact from an answered card names a turn and an event. Looked up by those two alone, SQLite read
    every event of every chat, once per fact: four facts in a 900 MB store took 1.5 to 4.7 s (Sentry:
    GET /local/butler)."""
    turn = _say(b.s["id"], "Which one?", events=[
        {"type": "question_answered", "sent_by": "dashboard", "answers": [{"labels": ["Paris"]}]}])
    _raw(b, "card", f"{turn}:{_last_seq(b.s['id'])}", "commitment", "Paris")
    asked, real = [], store._connect

    def connect():
        c = real()
        c.set_trace_callback(asked.append)
        return c
    with monkeypatch.context() as m:
        m.setattr(store, "_connect", connect)
        assert butler.view(b.s)["followups"]["yours"] == 1
    reads = [q for q in asked if q.startswith(("SELECT", "WITH")) and "events" in q]
    with closing(store._connect()) as c:
        plans = {q: [r["detail"] for r in c.execute("EXPLAIN QUERY PLAN " + q)] for q in reads}
    assert plans and not [q for q, plan in plans.items() if {"SCAN e", "SCAN events"} & {" ".join(p.split()[:2]) for p in plan}]


def test_a_report_closes_no_handoff_and_a_report_you_pasted_does(b):
    _, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    task = butler.tasks(b.s["id"])[0]["id"]
    _raw(b, "bad", _say(b.s["id"], report(PASSED), by=None), "completed", "3 passed", replaces=h, task=task)
    assert [i["id"] for i in _open(b)] == [h]
    pasted = _say(b.s["id"], report(PASSED), by="dashboard")
    _raw(b, "good", pasted, "completed", "3 passed", replaces=h, task=task)
    one, = _view(b)["items"]
    assert (one["state"], one["result"]) == ("resolved", "3 passed")


def test_a_report_you_save_yourself_stays_yours(b):
    turn = _say(b.s["id"], report(FAILED), by="mystical:checks")
    _post(b, "save", source="prompt:" + turn, title="Look at this failure")
    assert [i["title"] for i in _open(b)] == ["Look at this failure"]


def test_what_you_pressed_outlives_the_report_the_follow_up_began_with(b):
    """It began with a report, you restated it, then settled it here. Dropping the report keeps your press."""
    for first in (None, _promise_to_test(b)):
        n = "a" if first else "b"
        bad = _raw(b, "bad" + n, _say(b.s["id"], report(FAILED), by=None, events=[FAILED]), "commitment", "1 failed", replaces=first)
        _raw(b, "own" + n, _say(b.s["id"], "I will test it"), "commitment", "I will test it", replaces=bad)
        with closing(store._connect()) as c:
            fu._act(c, b.s["id"], first or bad, "resolved", "resolved", result="Works")
            c.commit()
    assert not _open(b) and {i["result"] for i in _view(b)["items"]} == {"Works"} and len(_view(b)["items"]) == 2


def test_an_acknowledgement_an_older_board_kept_reopens_nothing(b):
    mine = _promise_to_test(b)
    seen = _say(b.s["id"], "OK, seen")
    ack = _raw(b, "ack", seen, "acknowledged", "OK, seen", replaces=mine)
    assert [i["state"] for i in _view(b)["items"]] == ["open"]
    _post(b, "resolve", id=mine, result="Tested")
    _raw(b, "ack2", _say(b.s["id"], "Seen again"), "acknowledged", "Seen again", replaces=ack)
    assert [(i["state"], i["result"]) for i in _view(b)["items"]] == [("resolved", "Tested")]


def test_a_queued_message_said_before_the_result_does_not_reopen_it_and_a_later_steer_does(b):
    _, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    waited = _queued(b, "I will press reload", said_ago=60, started_ago=-60)
    _post(b, "resolve", id=h, result="Reloaded")
    _call(b, "remember", topic="reload", kind="commitment", source=waited, quote="I will press reload", follow_up=h)
    one, = _view(b)["items"]
    assert one["state"] == "resolved" and len(one["asks"]) == 2
    seq = store.append_event(b.s["id"], waited, {"type": "steer", "text": "I will reload again", "sent_by": "dashboard",
                                                 "said_at": time.time()})
    _call(b, "remember", topic="reload again", kind="commitment", source=f"{waited}:{seq}", quote="I will reload again", follow_up=h)
    one, = _view(b)["items"]
    assert one["state"] == "open" and one["again"]


def test_a_message_nobody_timed_settles_and_reopens_nothing_against_what_you_pressed(b):
    _, source = _task(b, "Ship")
    h = _handoff(b, source)["follow_up"]
    _post(b, "resolve", id=h, result="Reloaded")
    old = _say(b.s["id"], "I will press reload")
    _forget_when(old, time.time() + 5)
    _call(b, "remember", topic="reload", kind="commitment", source=old, quote="I will press reload", follow_up=h)
    assert [i["state"] for i in _view(b)["items"]] == ["resolved"]
    _post(b, "reopen", id=h)
    done = _say(b.s["id"], "It works")
    _forget_when(done, time.time() + 9)
    with pytest.raises(butler.Refused, match="Nobody recorded when"):
        _call(b, "remember", topic="reload", kind="completed", source=done, quote="It works", replaces=h, task="1")
    # A replacement an older board did record still replaces what it names, as recall has it; not your press after it.
    mine = _promise_to_test(b)
    _raw(b, "old", done, "completed", "It works", replaces=mine, at=time.time() + 9)
    one = next(i for i in _view(b)["items"] if i["id"] == mine)
    assert one["state"] == "resolved" and one["at"] > 1e9, "a date you can read"
    _post(b, "reopen", id=mine)
    assert next(i for i in _view(b)["items"] if i["id"] == mine)["state"] == "open"


def test_words_said_before_you_reopened_it_do_not_pass_for_the_result(b):
    turn = _say(b.s["id"], "Look at the laptop")
    waited = _say(b.s["id"], "Done with the laptop")
    f = _post(b, "save", source="prompt:" + turn, title="Laptop")["id"]     # saved after both were said
    with pytest.raises(butler.Refused, match="later human message"):
        _call(b, "remember", topic="Laptop", kind="completed", source=waited, quote="Done with the laptop", replaces=f)
    _call(b, "remember", topic="Laptop", kind="completed", source=_say(b.s["id"], "Laptop is fine"), quote="Laptop is fine", replaces=f)
    assert [(i["state"], i["result"]) for i in _view(b)["items"]] == [("resolved", "Laptop is fine")]


def test_a_saved_prompt_goes_by_when_it_was_said(b):
    waited = _queued(b, "Check the laptop", said_ago=100, started_ago=5)
    _post(b, "save", source="prompt:" + waited, title="Laptop")
    assert time.time() - _open(b)[0]["asks"][0]["at"] > 90


def test_a_retro_review_hears_only_words_recall_counts(b, monkeypatch):
    mine = _promise_to_test(b)
    bad = _say(b.s["id"], report(FAILED), by=None, events=[FAILED])
    _raw(b, "owes", bad, "commitment", "1 failed", topic="Fix the test")
    _raw(b, "settles", bad, "completed", "1 failed", replaces=mine)
    asked = []

    def read(b, profile, cancel, instructions, records):
        if instructions == retro_review._READ:
            return {"evidence": []}
        asked.extend(records)
        return {"items": []}

    monkeypatch.setattr(retro_review, "_call", read)
    retro.start(b.s)
    _ready(b)
    assert [(r["type"], r["quote"]) for r in asked if r["type"] != "reply"] == [("promise", "I will test the phone")]
    assert "1 failed" not in str(asked)
    retro.dismiss(b.s)
    # Settled on the board, in no message: the Retro is told, so it doesn't ask again.
    _post(b, "resolve", id=mine, result="Tested")
    with closing(store._connect()) as c:
        assert [x["context"] for x in retro._prior(c, b.s["id"], time.time())[2]] == ["resolved Tested"]
    assert not _call(b, "briefing")["owner_followups"]


def test_a_handoff_through_the_agents_own_tool_server(b, monkeypatch):
    """The relay an agent starts, over HTTP, on one turn's token: what a real Butler goes through."""
    _, source = _task(b, "Ship")
    srv = ThreadingHTTPServer(("127.0.0.1", 0), dash.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setattr(config, "DASH_PORT", srv.server_address[1])
    monkeypatch.setattr(dash, "_HOSTS", {f"127.0.0.1:{srv.server_address[1]}"}, raising=False)
    tok = gateway.issue(b.s["id"])
    d = gateway.server_def(tok)
    p = subprocess.Popen([d["command"], *d["args"]], env=d["env"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def ask(method, **params):
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}) + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())["result"]

    def tool(name, **a):
        got = ask("tools/call", name=name, arguments=a)
        text = got["content"][0]["text"]
        return text if got.get("isError") else json.loads(text)

    try:
        schema = next(t for t in ask("tools/list")["tools"] if t["name"] == "butler_checkpoint")["inputSchema"]
        assert "handoff" in schema["properties"]["kind"]["enum"] and {"topic", "consequence", "follow_up"} <= set(schema["properties"])
        hand = dict(kind="handoff", source=source, quote=RELOAD, topic="Press reload and test")
        assert "consequence" in tool("butler_checkpoint", **hand)
        assert "Quote" in tool("butler_checkpoint", **{**hand, "quote": "It never said this", "consequence": "x"})
        assert not _open(b), "a refused one leaves nothing"
        made = tool("butler_checkpoint", **hand, consequence="Nothing new is live.")
        one, = _open(b)
        assert (one["id"], one["why"], one["owes"]) == (made["follow_up"], "Nothing new is live.", "you")
        assert [r["follow_up"] for r in tool("butler_briefing")["owner_followups"]] == [one["id"]]
        seen, done = _say(b.s["id"], "OK, seen"), _say(b.s["id"], "Reloaded, it works")
        close = dict(topic="reload", replaces=one["id"], task="1")
        assert "leaves it open" in tool("butler_remember", kind="acknowledged", source=seen, quote="OK, seen", **close)
        assert len(_open(b)) == 1
        tool("butler_remember", kind="completed", source=done, quote="Reloaded, it works", **close)
        assert [(i["state"], i["result"]) for i in _view(b)["items"]] == [("resolved", "Reloaded, it works")]
        gateway.revoke(tok)
        assert "401" in ask("tools/call", name="butler_briefing", arguments={})["content"][0]["text"]
    finally:
        gateway.revoke(tok)
        p.kill()
        p.wait()
        srv.shutdown()
        srv.server_close()


def test_a_poll_looks_up_each_fact_and_reads_no_history(b, monkeypatch):
    """300 facts, most from old reports in a chat with a long run of checks: one lookup each."""
    sid, now = b.s["id"], time.time()
    turn = _say(sid, report(FAILED), by=None)
    with closing(store._connect()) as c:
        c.execute("BEGIN")
        c.executemany("INSERT INTO events(session_id,turn_id,seq,type,payload,ts) VALUES(?,?,?,'checks',?,?)",
                      [(sid, turn, 100 + n, json.dumps(FAILED), now) for n in range(5000)])
        for n in range(300):
            tid = f"{sid}p{n}"
            c.execute("INSERT INTO turns(id,session_id,seq,prompt,status,started,said_at,sent_by) VALUES(?,?,?,?,'done',?,?,?)",
                      (tid, sid, 10 + n, "I will do it" if n % 10 == 0 else report(FAILED), now, now, "dashboard" if n % 10 == 0 else None))
            c.execute("INSERT INTO butler_memory VALUES(?,?,NULL,?,'commitment',?,'q',?,NULL)", (f"{sid}m{n}", sid, f"T{n}", tid, now))
        c.execute("COMMIT")
        ran, work = [], []
        c.set_trace_callback(ran.append)
        c.set_progress_handler(lambda: work.append(1), 100)      # SQLite's own steps, in hundreds: the same on any machine
        rows = fu.items(c, sid)
        c.set_progress_handler(None, 0)
        c.set_trace_callback(None)
        plans = {str([r[3] for r in c.execute("EXPLAIN QUERY PLAN " + q)]) for q in set(ran) if " events " in q or " turns " in q}
    assert len(rows) == 30 and len(work) < 500, len(work)      # 111 now; reading the 5,000 checks per fact would be over 15,000
    assert not [q for q in ran if "'checks'" in q] and plans and "SCAN" not in str(plans), plans
