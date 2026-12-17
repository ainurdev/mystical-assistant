"""A Butler's Retrospective (bridge/retro.py): facts from the DB, the Butler's view, your answers sent once."""
import json
import time
from contextlib import closing

import pytest

from bridge import butler, gateway, multi_api, retro, runner, store
from tests.test_butler import CHAT, FakeJob, _end, b  # noqa: F401 — fixtures
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures


@pytest.fixture(autouse=True)
def _no_retros_left():
    yield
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
    return t, d, job


def test_start_reads_the_facts_and_asks_the_butler_once(b, monkeypatch):  # noqa: F811
    t, d, _ = _card_world(b, monkeypatch)
    v = retro.start(b.s)
    assert v["retro"]["state"] == "building"
    by = {i["section"]: i for i in v["items"]}
    assert by["wait"]["kind"] == "choice" and by["wait"]["title"] == "Which region?"
    # The recommended answer is on top, as the question card has it.
    assert by["wait"]["presets"][0]["label"] == "us-east (Recommended)" and by["wait"]["presets"][0]["recommended"]
    assert by["done"]["title"] == "Ship the docs"
    assert [i["section"] for i in v["items"]] == sorted((i["section"] for i in v["items"]), key=retro.SECTIONS.index)
    asks = [x for x in b.sent if x.get("sent_by") == retro.SENT_BY]
    assert len(asks) == 1 and v["retro"]["id"] in asks[0]["prompt"] and "butler_retro" in asks[0]["prompt"]
    # One open retro at a time: asking again shows the same one.
    assert retro.start(b.s)["retro"]["id"] == v["retro"]["id"] and len(b.sent) == len(asks)
    assert butler.view(b.s)["retro"]["total"] == len(v["items"])


def test_the_butler_sharpens_adds_and_copies_a_turn_in(b, monkeypatch):  # noqa: F811
    _card_world(b, monkeypatch)
    end = _end(b.s["id"], result="## Two ways\n\nKeep v1, or move to v2 now?")
    tid = store.last_turn(end.store_session_id)["id"]
    v = retro.start(b.s)
    done = next(i for i in v["items"] if i["section"] == "done")
    said = butler.tool(b.s, "butler_retro", {"retro": v["retro"]["id"], "lede": "One decision waits.", "items": [
        {"fact": done["id"], "title": "The docs shipped", "why": "you can link them"},
        {"section": "dec", "kind": "choice", "title": "v1 or v2?", "ref": {"turn": tid}, "copy": "turn",
         "presets": [{"label": "Keep v1"}, {"label": "Move to v2", "recommended": True}]}]})
    assert "is ready" in said
    v = retro.view(b.s)
    assert v["retro"]["state"] == "ready" and v["retro"]["lede"] == "One decision waits."
    dec = next(i for i in v["items"] if i["section"] == "dec")
    assert [p["label"] for p in dec["presets"]] == ["Move to v2", "Keep v1"]
    assert "Keep v1, or move to v2" in dec["embed"]["md"]
    assert next(i for i in v["items"] if i["id"] == done["id"])["title"] == "The docs shipped"
    # A decision needs its source, and a turn that isn't in this chat is refused.
    with pytest.raises(butler.Refused, match="needs ref"):
        butler.tool(b.s, "butler_retro", {"retro": v["retro"]["id"], "items": [{"section": "q", "title": "?"}]})
    with pytest.raises(butler.Refused, match="No turn"):
        butler.tool(b.s, "butler_retro", {"retro": v["retro"]["id"], "items": [
            {"section": "q", "title": "?", "ref": {"turn": "nope"}}]})


def test_submit_answers_the_card_records_the_decision_and_tells_the_butler(b, monkeypatch):  # noqa: F811
    t, _, job = _card_world(b, monkeypatch)
    tid = store.last_turn(_end(b.s["id"], result="v1 or v2?").store_session_id)["id"]
    v = retro.start(b.s)
    butler.tool(b.s, "butler_retro", {"retro": v["retro"]["id"], "items": [
        {"section": "dec", "kind": "choice", "title": "v1 or v2?", "ref": {"turn": tid},
         "presets": [{"label": "Keep v1"}, {"label": "Move to v2"}]}]})
    items = {i["section"]: i for i in retro.view(b.s)["items"]}
    sid = b.s["id"]
    with pytest.raises(retro.Refused, match="Nothing to send"):
        retro.submit(b.s)
    for body in ({"item": items["wait"]["id"], "picks": [0], "reply": "and log it", "state": "answered"},
                 {"item": items["dec"]["id"], "picks": [1], "state": "answered"},
                 {"item": items["done"]["id"], "later_until": "next"}):
        got, code = multi_api.post("butler/retro/item", {"session_id": sid, **body}, CHAT)
        assert code == 200, got
    got, code = multi_api.get("butler/retro", {"session": [sid]}, CHAT)
    assert code == 200 and got["handled"] == 3
    got, code = multi_api.post("butler/retro/submit", {"session_id": sid}, CHAT)
    assert code == 200, got
    assert job.answered == [("q1", "allow", [{"header": "Region", "labels": ["us-east (Recommended)"],
                                              "notes": "and log it"}], None)]
    msg = b.sent[-1]
    assert msg["sid"] == sid and msg.get("sent_by") is None
    assert "DECISIONS (recorded)" in msg["text"] and "v1 or v2? → Move to v2" in msg["text"]
    assert "LATER" in msg["text"] and "us-east" in msg["text"]
    assert [d["text"] for d in retro.decisions(sid)] == ["Move to v2"]
    assert json.loads(butler.tool(b.s, "butler_retro_result", {}))["items"][0]["section"] == "wait"
    # What was set for the next retro comes back in it, under "Back from later".
    nxt = retro.start(b.s)
    assert any(i["section"] == "back" and i["title"] == "Ship the docs" for i in nxt["items"])


def test_a_retro_the_butler_didnt_compose_is_ready_with_the_facts(b, monkeypatch):  # noqa: F811
    _card_world(b, monkeypatch)
    v = retro.start(b.s)
    _end(b.s["id"])                                   # some other turn ended: still building
    retro.turn_ended(b.s["id"])
    assert retro.view(b.s)["retro"]["state"] == "building"
    tid = "t-retro"
    store.start_turn(b.s["id"], tid, "compose it", None, sent_by=retro.SENT_BY, sent_why=f"retro {v['retro']['id']}")
    store.finish_turn(tid, "done", 0, 1)
    retro.turn_ended(b.s["id"])
    r = retro.view(b.s)["retro"]
    assert r["state"] == "ready" and "facts" in r["note"]
    got, code = multi_api.post("butler/retro/dismiss", {"session_id": b.s["id"]}, CHAT)
    assert code == 200 and retro.open_retro(b.s["id"]) is None


def test_a_later_item_shows_on_the_board_when_due(b, monkeypatch):  # noqa: F811
    _card_world(b, monkeypatch)
    v = retro.start(b.s)
    done = next(i for i in v["items"] if i["section"] == "done")
    retro.save(b.s, {"item": done["id"], "later_until": time.time() - 1})
    retro.dismiss(b.s)
    assert [x["title"] for x in retro.summary(b.s["id"])["due"]] == ["Ship the docs"]


def test_the_retro_tools_are_the_butlers():
    names = {t["name"] for t in gateway.BUTLER_TOOLS}
    assert {"butler_retro", "butler_retro_result"} <= names
