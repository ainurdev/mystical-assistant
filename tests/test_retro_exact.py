"""Submitting or dismissing the exact Retro a paired device was shown (bridge/retro_replies.py), and
that no submit answers another card than the item's own. The devices, chats and cards are invented;
handlers, jobs and the DB are the real ones, with a job's write to its agent and the queue as spies."""

import json
import threading
import time
from contextlib import closing

import pytest

from bridge import (butler, cmdexplain, multi_api, node_client, node_peer, profiles, queue_manager, retro, retro_review,
                    store)
from tests.test_butler_reply_access import (CHAT, FAR, LIMITED, PEERS, ask, away, board, call, card, job_for,  # noqa: F401
                                            on_far, put, w)

REVIEW = retro_review.review
PROSE = "Harmless words a model wrote."
NEWS = [{"section": "dec", "kind": "choice", "title": "v1 or v2?", "presets": [{"label": "v1"}, {"label": "v2"}]},
        {"section": "q", "kind": "text", "title": "Which name?"},
        {"section": "q", "kind": "text", "title": "Which day?"}]


@pytest.fixture(autouse=True)
def told(w, monkeypatch):  # noqa: F811
    out = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: out.append({"sid": sid, **kw}) or "q")
    monkeypatch.setattr(retro_review, "review", lambda *a: [dict(i) for i in NEWS])
    monkeypatch.setattr(retro, "_ping", lambda *a: None)
    monkeypatch.setattr(retro, "_publish", lambda b: None)
    yield out
    _idle()
    with closing(store._connect()) as c:
        for t in ("retros", "retro_items", "retro_decisions"):
            c.execute(f"DELETE FROM {t}")


def _idle():
    end = time.monotonic() + 5
    while retro._workers and time.monotonic() < end:
        time.sleep(0.01)
    assert not retro._workers


def started(b):
    retro.start(b.s)
    _idle()
    return b


def seen(b, via="owner-phone"):
    got, code = call("GET", f"/local/butler/retro?session={b.s['id']}", via=via)
    assert code == 200
    return got


def draft(b, n, **kw):
    got, code = call("POST", "/local/butler/retro/item", {"session_id": b.s["id"], "item": seen(b)["items"][n]["id"], **kw})
    assert code == 200, got


def named(b, via="owner-phone", **kw):
    r = seen(b, via)["retro"]
    return {"session_id": b.s["id"], "butler": r["butler"], "retro": r["id"], "exact": r.get("exact") or "x", **kw}


def send(body, via="owner-phone", what="send"):
    return call("POST", f"/local/butler/retro/{what}", body, via)


def ready(*cards, origin="dashboard"):
    """An open retro whose first item is the task's card, allowed in the draft."""
    b = started(board(origin, *(cards or [card()])))
    draft(b, 0, picks=[0], state="answered")
    return b


def state(b):
    return retro.latest(b.s["id"])["state"]


def untouched(b, told):
    assert state(b) == "ready" and not b.job.wrote and not told and not retro.decisions(b.s["id"])


# ── the one submit ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("via", [None, "owner-phone"])
def test_it_sends_what_was_shown_once_and_a_second_tap_gets_the_receipt(via, told):
    b = ready()
    draft(b, 1, picks=[1], state="answered")
    draft(b, 2, reply="half a thought")
    draft(b, 3, later_until="next")
    v = seen(b, via)
    assert v["items"][0]["answerable"] and "reply" not in v["items"][0]["ref"]
    body = named(b, via)
    got, code = send(body, via)
    assert code == 200 and got["ok"] and got["told"] and not got["missed"] and "again" not in got
    assert got["cards"] == {v["items"][0]["id"]: "allowed"}
    assert [x["response"]["response"]["behavior"] for x in b.job.wrote] == ["allow"]
    assert [d["text"] for d in retro.decisions(b.s["id"])] == ["v2"]
    assert "half a thought" in told[0]["text"] and "LATER\n- Which day?" in told[0]["text"]
    assert [i["state"] for i in retro.items(body["retro"])] == ["answered", "answered", "open", "later"]
    # The answer was lost, and the phone comes back: also once a newer retro is open.
    assert send(body, via) == ({**got, "again": True}, 200)
    started(b)
    assert send(body, via) == ({**got, "again": True}, 200) and state(b) == "ready"
    assert len(b.job.wrote) == len(told) == len(retro.decisions(b.s["id"])) == 1
    result = json.loads(butler.tool(b.s, "butler_retro_result", {"retro": body["retro"]}))
    assert "receipt" not in result and "reply" not in result["items"][0]["ref"]


def test_two_taps_at_once_are_one_submit(told):
    b = ready()
    body, take, inside, go, first = named(b), b.job.respond, threading.Event(), threading.Event(), []

    def slow(rid, **kw):
        inside.set()
        go.wait(5)
        return take(rid, **kw)
    b.job.respond = slow
    th = threading.Thread(target=lambda: first.append(send(body)))
    th.start()
    assert inside.wait(5)
    second = send(body)
    older = call("POST", "/local/butler/retro/submit", {"session_id": b.s["id"]})
    go.set()
    th.join(5)
    assert first[0][1] == 200 and (second[1], second[0]["code"]) == (409, "sending") and older[1] == 400
    assert send(body)[0]["again"] and len(b.job.wrote) == len(told) == 1


def test_a_submit_cut_by_a_restart_is_said_and_never_sent_again(told, monkeypatch):
    b = ready()
    body = named(b)
    real = retro._send
    monkeypatch.setattr(retro, "_send", lambda *a: (_ for _ in ()).throw(SystemExit()))
    with pytest.raises(SystemExit):
        send(body)
    monkeypatch.setattr(retro, "_send", real)
    got, code = send(body)
    assert (code, got["code"]) == (409, "unfinished") and not b.job.wrote and not told
    with pytest.raises(retro.Refused):
        retro.result(b.s, {})


def test_a_message_the_butler_didnt_get_is_said_and_not_repeated(monkeypatch):
    b, tries = ready(), []
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: tries.append(1) or 1 / 0)
    body = named(b)
    assert send(body)[0]["told"] is False and send(body)[0]["again"]
    assert len(tries) == len(b.job.wrote) == 1


# ── not that retro any more ──────────────────────────────────────────────────

@pytest.mark.parametrize("what", ["send", "drop"])
def test_any_part_that_doesnt_fit_or_is_left_out_refuses_it(what, told):
    a, b = ready(), ready()
    good = named(b)
    for wrong in ({"butler": a.s["id"]}, {"retro": named(a)["retro"]}, {"exact": named(a)["exact"]}, {"retro": "none"},
                  {k: named(a)[k] for k in ("retro", "exact")}):
        assert send({**good, **wrong}, what=what)[1] == 409, wrong
    for k in ("butler", "retro", "exact"):
        for bad in (None, "", 1, [good[k]]):
            got, code = send({**good, k: bad}, what=what)
            assert (code, got["code"]) == (400, "invalid")
    untouched(a, told)
    untouched(b, told)
    store.set_session_field(b.s["id"], "butler", None)
    assert send(good, what=what)[1] == 409 and not told


@pytest.mark.parametrize("what", ["send", "drop"])
def test_a_draft_changed_elsewhere_or_a_newer_retro_refuses_it(what, told):
    b = ready()
    old = named(b)
    draft(b, 0, picks=[1])
    got, code = send(old, what=what)
    assert (code, got["code"]) == (409, "changed")
    untouched(b, told)
    old = named(b)
    retro.dismiss(b.s)
    started(b)
    got, code = send(old, what=what)
    assert (code, got.get("code")) == ((409, "dismissed") if what == "send" else (200, None))
    untouched(b, told)


def test_a_review_that_finished_meanwhile_is_another_retro(told, monkeypatch):
    b, go = board(), threading.Event()
    monkeypatch.setattr(retro_review, "review", lambda *a: go.wait(5) and [dict(i) for i in NEWS])
    retro.start(b.s)
    draft(b, 0, picks=[0], state="answered")
    old = named(b)
    with closing(store._connect()) as c:       # its progress line isn't a change
        c.execute("UPDATE retros SET note='Reading 3 of 9' WHERE id=?", (old["retro"],))
    assert named(b) == old
    go.set()
    _idle()
    assert send(old)[0]["code"] == "changed"
    untouched(b, told)


def test_a_submit_with_other_answers_than_the_one_that_went_is_refused(told):
    b = ready()
    old = named(b)
    draft(b, 0, picks=[1])
    assert call("POST", "/local/butler/retro/submit", {"session_id": b.s["id"]})[1] == 200
    got, code = send(old)
    assert (code, got["code"]) == (409, "submitted") and send(old, what="drop")[0]["code"] == "submitted"
    assert len(b.job.wrote) == len(told) == 1 and b.job.wrote[0]["response"]["response"]["behavior"] == "deny"


def test_nothing_is_decided_for_you(told):
    b = started(board())
    assert send(named(b))[0]["code"] == "nothing"
    draft(b, 0, state="answered")
    got, code = send(named(b))
    assert (code, got["code"], got["items"]) == (409, "undecided", [seen(b)["items"][0]["id"]])
    draft(b, 0, picks=[0], state="open")        # picked and not confirmed: a draft
    draft(b, 2, reply="Ada", state="answered")
    assert send(named(b))[1] == 200 and not b.job.wrote and len(told) == 1
    assert "LEFT OPEN (3" in told[0]["text"]


def test_a_draft_saved_as_the_submit_takes_the_retro_is_refused_not_lost(monkeypatch):
    b = ready()
    it, real = retro.items(retro.latest(b.s["id"])["id"])[2], retro.get_retro

    def late(rid):
        r = real(rid)
        retro.dismiss(b.s)
        return r
    monkeypatch.setattr(retro, "get_retro", late)
    with pytest.raises(retro.Refused, match="just closed"):
        retro.save(b.s, {"item": it["id"], "reply": "too late"})
    assert retro._item(it["id"])["reply"] == ""


# ── the cards in it ──────────────────────────────────────────────────────────

def _other_input(b):
    b.job.pending = [card(input={"command": "make deploy"})]


def _other_kind(b):
    b.job.pending = [ask("cx-1")]


def _gone(b):
    b.job.pending = [card("cx-2")]


def _next_turn(b):
    b.job.status = "done"
    b.job = job_for(b.kid, card())


def _next_attempt(b):
    butler._set(b.t["id"], session=store.create_session(CHAT, "/shop", origin="butler")["id"])


def _cancelled(b):
    butler._set(b.t["id"], state="cancelled")


def _other_butler(b):
    butler._set(b.t["id"], butler=board().s["id"])


def _stopping(b):
    b.job.interrupted = True


@pytest.mark.parametrize("path", ["send", "submit"])
@pytest.mark.parametrize("move", [_other_input, _other_kind, _gone, _next_turn, _next_attempt, _cancelled, _other_butler,
                                  _stopping])
def test_a_card_that_isnt_the_items_own_is_never_answered(move, path, told):
    b = ready()
    body = named(b)
    move(b)
    got, code = send(body, what=path)
    assert not b.job.wrote
    if path == "send":      # the same review still: refused whole, with the item named
        assert (code, got["code"]) == (409, "cards") and got["items"] == [seen(b)["items"][0]["id"]]
        assert not seen(b)["items"][0]["answerable"]
        untouched(b, told)
        draft(b, 0, state="open", picks=[])
        draft(b, 2, reply="Ada", state="answered")
        assert send(named(b))[1] == 200 and not b.job.wrote
    else:
        assert code == 200 and "gone before you sent this" in told[0]["text"]


def test_a_card_swapped_as_it_is_taken_is_missed_and_the_rest_still_goes(told):
    b = ready()
    take = b.job.respond

    def late(rid, **kw):
        _other_input(b)
        return take(rid, **kw)
    b.job.respond = late
    body = named(b)
    got, code = send(body)
    assert code == 200 and got["missed"] == list(got["cards"]) and not b.job.wrote and len(b.job.pending) == 1
    assert send(body)[0]["missed"] == got["missed"] and len(told) == 1


def test_a_question_gets_the_picked_answer_and_other_cards_stay(told):
    b = ready(ask(), card("cx-9"))
    draft(b, 0, picks=[1], reply="and log it", state="answered")
    assert send(named(b))[1] == 200
    assert len(b.job.wrote) == 1 and "two" in json.dumps(b.job.wrote) and [p["request_id"] for p in b.job.pending] == ["cx-9"]


def test_a_card_without_a_name_goes_by_what_it_says_and_only_the_older_way(told):
    b = on_far(board(), card())
    b.job.respond = lambda rid, **kw: b.job.wrote.append(kw) or True
    b = started(b)
    draft(b, 0, picks=[0], state="answered")
    assert not seen(b)["items"][0]["answerable"] and send(named(b))[0]["code"] == "cards"
    _other_input(b)
    assert not retro._card_now(b.s, retro.items(named(b)["retro"])[0])
    b.job.pending = [card(at=5.0)]
    assert call("POST", "/local/butler/retro/submit", {"session_id": b.s["id"]})[1] == 200
    assert [k["behavior"] for k in b.job.wrote] == ["allow"] and "expect" not in b.job.wrote[0]


def test_one_stale_card_and_one_valid_choice(told):
    """Known before it goes: nothing is sent, and the item is named. Only as it goes: the choice is
    recorded, the card is said to be missed, and the same request again sends neither."""
    b = ready()
    draft(b, 1, picks=[1], state="answered")
    body, wait = named(b), seen(b)["items"][0]["id"]
    _other_input(b)
    for _ in range(2):
        got, code = send(body)
        assert (code, got["code"], got["items"]) == (409, "cards", [wait])
    untouched(b, told)

    b.job.pending, take = [card()], b.job.respond

    def late(rid, **kw):
        _other_input(b)
        return take(rid, **kw)
    b.job.respond = late
    assert send(body)[1] == 200         # that answer is lost on its way
    got, code = send(body)
    assert code == 200 and got["again"] and got["missed"] == [wait] and "before you sent this" in got["cards"][wait]
    assert [d["text"] for d in retro.decisions(b.s["id"])] == ["v2"] and len(told) == 1
    assert not b.job.wrote and b.job.pending == [card(input={"command": "make deploy"})]
    assert "v1 or v2? → v2" in got["sent"] and got["cards"][wait] in got["sent"]


def test_an_old_screen_never_reaches_the_successor(told):
    b = ready()
    old = named(b)
    retro.dismiss(b.s)
    started(b)
    draft(b, 0, picks=[0], state="answered")
    now = named(b)
    for what in ("send", "drop"):
        for body in (old, {**old, "exact": now["exact"]}, {**now, "exact": old["exact"]}):
            send(body, what=what)
            untouched(b, told)
            assert named(b) == now
    assert send(now)[1] == 200 and len(b.job.wrote) == 1


def _explained(monkeypatch, text=PROSE, state="ready"):
    """The explanation as the model has it so far. For any command: the worst it could say."""
    monkeypatch.setattr(cmdexplain, "view", lambda *a: {"state": state, "text": text, "by": "m"})


@pytest.mark.parametrize("path", ["send", "submit"])
@pytest.mark.parametrize("nameless", [False, True])
def test_a_late_explanation_is_the_same_card_and_never_covers_for_another_command(path, nameless, told, monkeypatch):
    def fresh():
        _explained(monkeypatch, "", "loading")
        b = board()
        if nameless:                    # an older machine's card, which goes by what it says
            on_far(b, card())
            b.job.respond = lambda rid, **kw: b.job.wrote.append(kw) or True
        started(b)
        draft(b, 0, picks=[0], state="answered")
        assert cards_of(b)[0]["explain"]["state"] == "loading"
        return b, named(b)

    def cards_of(b):
        return butler._cards(butler.task(b.t["id"]), b.job)
    b, body = fresh()
    _explained(monkeypatch)             # it arrives: the same card, the same Retro
    b.job.pending = [card(explain={"state": "ready", "text": PROSE})]
    assert cards_of(b)[0]["explain"]["text"] == PROSE and named(b) == body
    if nameless and path == "send":
        assert send(body)[0]["code"] == "cards"
    else:
        assert send(body, what=path)[1] == 200 and len(b.job.wrote) == 1 and PROSE not in json.dumps(told[-1])
    b, body = fresh()
    _explained(monkeypatch)             # another command, with the same words about it
    b.job.pending = [card(input={"command": "make deploy"}, explain={"state": "ready", "text": PROSE})]
    assert cards_of(b)[0]["explain"]["text"] == PROSE
    assert send(body, what=path)[1] == (409 if path == "send" else 200) and not b.job.wrote


def test_an_explanation_never_reaches_the_reviewer_or_the_record(told, monkeypatch):
    b, read = board("dashboard", card(explain={"state": "ready", "text": PROSE})), []
    _explained(monkeypatch)
    store.start_turn(b.kid, "t-" + b.kid[:8], "Check it", None)
    store.append_event(b.kid, "t-" + b.kid[:8], {"type": "permission", **b.job.pending[0]})
    store.append_event(b.kid, "t-" + b.kid[:8], {"type": "text", "text": "v1 or v2?"})

    def model(b, profile, cancel, instructions, records):
        read.append(json.dumps(records))
        if instructions == retro_review._READ:
            return {"evidence": [{"id": x["id"], "quote": "v1 or v2?", "type": "decision"}
                                 for x in records if "v1 or v2?" in x["text"]]}
        return {"items": []}
    monkeypatch.setattr(retro_review, "review", REVIEW)
    monkeypatch.setattr(retro_review, "_call", model)
    monkeypatch.setattr(profiles, "effective", lambda s: {})
    monkeypatch.setattr(profiles, "refusal", lambda *a: "")
    started(b)
    draft(b, 0, picks=[0], state="answered")
    v = seen(b)
    assert len(read) == 2 and "make check" in "".join(read) and not v["retro"]["note"]
    assert send(named(b))[1] == 200
    kept = "".join(read) + json.dumps([v, told, retro.items(v["retro"]["id"]), retro.get_retro(v["retro"]["id"])])
    assert PROSE not in kept and "make check" in v["items"][0]["title"]


# ── who may ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("via", LIMITED)
@pytest.mark.parametrize("what", ["send", "drop", "submit", "dismiss"])
def test_a_device_that_may_not_neither_sends_nor_drops(via, what, told):
    b = ready()
    body = named(b)
    v = seen(b, via)
    assert "exact" not in v["retro"] and not v["items"][0]["answerable"]
    assert send(body, via, what)[1] == 404
    untouched(b, told)


def test_a_device_has_the_butler_it_made_here_but_not_a_task_of_the_owners(told):
    b = ready(origin="node:run-phone")
    assert send(named(b, "run-phone"), "run-phone")[1] == 200 and len(b.job.wrote) == 1
    b = ready(origin="node:run-phone")
    put(b.kid, "origin", "dashboard")
    v, body = seen(b, "run-phone"), named(b, "run-phone")
    assert v["retro"]["exact"] and not v["items"][0]["answerable"]
    assert send(body, "run-phone")[0]["code"] == "cards" and not b.job.wrote and state(b) == "ready"


@pytest.mark.parametrize("what", ["send", "drop", "submit", "dismiss"])
def test_a_grant_taken_back_after_the_retro_was_read(what, w, told):  # noqa: F811
    b = ready()
    body = named(b)
    for now in ({"level": "work"}, {"network": "off"}, {"kind": "guest"}, None):
        w.peers([{**PEERS[0], **now}] if now else [])
        assert send(body, what=what)[1] == 404, now
    untouched(b, told)


@pytest.mark.parametrize("what", ["send", "drop", "submit", "dismiss"])
def test_a_grant_taken_back_during_the_request_is_seen_before_the_retro_is_taken(what, w, told, monkeypatch):  # noqa: F811
    b = ready()
    body, real = named(b), retro.open_retro
    monkeypatch.setattr(retro, "open_retro", lambda bid: w.peers([]) or real(bid))
    assert send(body, what=what)[1] in (400, 404)
    monkeypatch.setattr(retro, "open_retro", real)
    untouched(b, told)


@pytest.mark.parametrize("what", ["send", "submit"])
def test_a_grant_taken_back_between_two_cards_stops_the_second(what, w, told):  # noqa: F811
    b = ready(card(), card("cx-2"))
    draft(b, 1, picks=[0], state="answered")
    take = b.job.respond
    b.job.respond = lambda rid, **kw: (take(rid, **kw), w.peers([]))[0]
    got, code = send(named(b), what=what)
    assert code == 200 and len(b.job.wrote) == 1 and len(got["missed"]) == 1
    assert "may not answer it any more" in told[0]["text"]


def test_the_receipt_is_only_for_who_may_still(w):  # noqa: F811
    b = ready()
    body = named(b)
    assert send(body)[1] == 200
    w.peers([])
    assert send(body)[1] == 404


def test_the_mini_app_has_its_own_users_retro_only(told):
    b = ready()
    assert multi_api.post("butler/retro/send", named(b), CHAT + 1)[1] == 404 and not told
    assert multi_api.post("butler/retro/send", named(b), CHAT)[1] == 200 and len(told) == 1


# ── drop, and the older way ──────────────────────────────────────────────────

def test_drop_closes_that_retro_once_and_keeps_its_drafts(told):
    b = ready()
    body = named(b)
    assert send(body, what="drop") == ({"ok": True, "retro": body["retro"]}, 200) and state(b) == "dismissed"
    assert retro.items(body["retro"])[0]["picks"] == [0]
    started(b)
    assert send(body, what="drop")[0]["again"] and state(b) == "ready"
    assert not b.job.wrote and not told


@pytest.mark.parametrize("what", ["submit", "dismiss"])
def test_the_older_routes_act_on_the_open_retro_unless_another_is_named(what, told):
    b = ready()
    assert send({"session_id": b.s["id"], "retro": "other"}, what=what)[1] == 400
    untouched(b, told)
    assert send({"session_id": b.s["id"]}, what=what)[1] == 200
    assert state(b) == ("submitted" if what == "submit" else "dismissed") and len(told) == (what == "submit")


# ── more than one machine ────────────────────────────────────────────────────

def test_a_retro_on_a_paired_machine_is_sent_there_by_the_id_it_has_there(monkeypatch):
    far = {"retro": {"id": "r1", "butler": "far-butler", "state": "ready", "exact": "e1"}, "items": [
        {"id": "i1", "ref": {"request_id": "x"}, "answerable": True, "away": False},
        {"id": "i2", "ref": {"request_id": "y"}, "answerable": True, "away": True}]}
    s, _, calls = away(monkeypatch, far)

    def got(via):
        v = call("GET", f"/local/butler/retro?session={s['id']}", via=via)[0]
        return "exact" in v["retro"], [i["answerable"] for i in v["items"]]
    assert got("owner-phone") == got(None) == (True, [True, False]) and got("work-phone") == (False, [False, False])
    assert len(calls) == 3
    calls.clear()
    # At run it isn't read at all: nothing of it comes back, and that machine isn't asked.
    said, code = call("GET", f"/local/butler/retro?session={s['id']}", via="run-phone")
    assert code == 404 and set(said) == {"error"} and "far-butler" not in json.dumps(said) and not calls
    body = {"session_id": s["id"], "butler": "far-butler", "retro": "r1", "exact": "e1"}
    for via in LIMITED:
        assert send(body, via)[1] == 404
    assert send({**body, "butler": s["id"]})[1] == send({**body, "last": True})[1] == 409 and not calls
    for what in ("send", "drop"):
        assert send(body, what=what)[1] == 200
        assert calls.pop() == (FAR, "POST", f"/local/butler/retro/{what}", {**body, "session_id": "far-butler", "last": True})


@pytest.mark.parametrize("status,why", [(403, "this device's access (admin) doesn't include that"), (404, "not found"),
                                        (404, "No such route."), (409, "changed"), (0, "offline")])
def test_that_machine_refusing_or_being_too_old_is_a_refusal_here(status, why, monkeypatch):
    s, _, calls = away(monkeypatch, node_client.NodeError(why, status))
    got, code = send({"session_id": s["id"], "butler": "far-butler", "retro": "r1", "exact": "e1"})
    if why == "No such route.":         # an admin's call reaches an older machine's routes: it has none of that name
        assert code == 409 and got["old_node"]
    else:
        assert code == (status or 503) and why in got["error"]
    assert [c[2] for c in calls] == ["/local/butler/retro/send"], "never the older route after it"


def test_a_machine_from_before_gives_nothing_to_send_with(monkeypatch):
    s, _, _ = away(monkeypatch, {"retro": {"id": "r1", "state": "ready"}, "items": [{"id": "i1", "ref": {"request_id": "x"}}]})
    v, code = call("GET", f"/local/butler/retro?session={s['id']}", via="owner-phone")
    assert code == 200 and "exact" not in v["retro"] and "answerable" not in v["items"][0]
    # And a name its retro.post doesn't know is no route, never submit.
    assert retro.post("resend", {}, s) == ({"error": "No such route."}, 404)


def test_a_card_on_a_third_machine_is_not_answered_for_another_one(told):
    b = on_far(board(), card(reply="its-own"))
    b.job.respond = lambda rid, **kw: b.job.wrote.append(kw) or True
    b = started(b)
    draft(b, 0, picks=[0], state="answered")
    v = seen(b)
    assert v["items"][0]["away"] and v["items"][0]["answerable"]
    assert send(named(b, last=True))[0]["code"] == "cards"
    untouched(b, told)
    assert send(named(b))[1] == 200 and b.job.wrote[0]["expect"]


def test_what_a_device_may_call_over_the_node_port():
    for sub in ("butler/retro/send", "butler/retro/drop"):
        assert node_peer.allowed("run", "POST", sub) and not node_peer.allowed("none", "POST", sub)
        assert not node_peer.allowed("run", "GET", sub)
