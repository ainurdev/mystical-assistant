"""Whose chat a paired device may start a turn in, or read and change the queue of, at the routes themselves
(dashboard/server.py _run, _queue, _via_queues), and that a device taken off while its send is on its way starts
nothing (runner.start_streaming_job's `may`). Devices and chats are invented; CHAT + 1 is another person this
machine's bot lets in. The handlers, the store and the job starter are the real ones. No agent runs."""

import json
from types import SimpleNamespace

import pytest

from bridge import (butler, config, gitlevel, node_run, node_trust, profiles, queue_manager, relevance, runner, state,
                    store, titler)
from bridge.dashboard import server as dash
from tests.test_butler_reply_access import CHAT, FAR, PEERS, call, w  # noqa: F401 — w is the fixture

OTHER = CHAT + 1
OWNER = PEERS[0]
WORDS = "theirs-private"
PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
OPS = {"enqueue": {"text": "go"}, "steer": {"text": "go"}, "steer item": {"item_id": "i1"}, "remove": {"item_id": "i1"},
       "rewrite": {"item_id": "i1", "text": "go"}, "reorder": {"from": "i1", "to": "i2"}, "bump": {"item_id": "i1"},
       "pause": {}, "resume": {}, "cancel": {"item_id": "i1"}, "retry": {"item_id": "i1"}, "clear-done": {}}
SPIED = {"enqueue": "i9", "steer": (True, "turn"), "remove": None, "edit_request": ({}, 200), "reorder": None, "bump": None,
         "move": None, "pause": None, "resume": None, "cancel": None, "retry": None, "clear_done": None}
MAY = [(None, "dashboard"), ("owner-phone", "dashboard"), ("owner-phone", "node:run-phone")]
LIMITED = [("work-phone", "dashboard"), ("run-phone", "dashboard"), ("guest-admin", "dashboard"), ("never-paired", "dashboard"),
           ("owner-phone", "mirror:" + FAR)]
GONE = {"removed": [], "turned off": [{**OWNER, "network": "off"}], "lowered": [{**OWNER, "level": "run"}],
        "paired again": [{**OWNER, "paired": 2.0}]}


@pytest.fixture
def did(monkeypatch, tmp_path):
    """Every effect a send or a queue change has, by name."""
    got = []

    def spy(mod, name, says=None):
        monkeypatch.setattr(mod, name, lambda *a, **k: got.append(name) or says)
    for name, says in SPIED.items():
        spy(queue_manager, name, says)
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"session_id": sid, "items": [WORDS]})
    monkeypatch.setattr(runner, "steer", lambda *a, **k: got.append("steer") or True)
    spy(gitlevel, "put")
    spy(profiles, "bind", ({}, 200))
    spy(butler, "sync_levels")
    spy(butler, "user_spoke")
    monkeypatch.setattr(relevance, "gate", lambda *a, **k: None)
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    return got


def chat(owner=CHAT, origin="dashboard"):
    return store.create_session(owner, "/shop", origin=origin, cwd=config.BASE_PATH + "/shop")["id"]


def queue(op, sid, via, **more):
    return call("POST", "/local/queue/" + op.split()[0], {"session_id": sid, "project": "/shop", **OPS.get(op, {}), **more}, via)


# ── the queue ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("via,origin", MAY)
@pytest.mark.parametrize("op", OPS)
def test_a_queue_it_may_touch(op, via, origin, did):
    assert queue(op, chat(origin=origin), via)[1] == 200
    assert len([x for x in did if x != "user_spoke"]) == 1


@pytest.mark.parametrize("op", OPS)
def test_another_persons_queue_isnt_there(op, did):
    assert queue(op, chat(OTHER, "telegram"), "owner-phone") == ({"error": "not found"}, 404) and not did


@pytest.mark.parametrize("via,origin", LIMITED)
@pytest.mark.parametrize("op", OPS)
def test_nor_one_for_a_device_with_less(op, via, origin, did):
    assert queue(op, chat(origin=origin), via)[1] == 404 and not did


def test_a_prompt_moves_only_between_chats_it_may_touch(did):
    mine, also, theirs = chat(), chat(), chat(OTHER, "telegram")
    for a, b in ((mine, theirs), (theirs, mine), (mine, "")):
        assert queue("move", a, "owner-phone", item_id="i1", to=b)[1] == 404 and not did
    for via in ("owner-phone", None):
        assert queue("move", mine, via, item_id="i1", to=also)[1] == 200
    assert did == ["move", "move"]


def test_whose_queue_is_read(did):
    def read(sid, via):
        return call("GET", f"/local/queue?session={sid}", via=via)
    for via, origin in MAY:
        got = read(chat(origin=origin), via)
        assert got[1] == 200 and got[0]["items"] == [WORDS]
    for via, sid in [("owner-phone", chat(OTHER, "telegram")), *((v, chat(origin=o)) for v, o in LIMITED)]:
        assert read(sid, via) == ({"error": "not found"}, 404)
    assert call("GET", "/local/queue", via="owner-phone")[0]["items"] == []


@pytest.mark.parametrize("now", ["removed", "turned off", "lowered"])
def test_a_device_taken_off_since_has_no_queue(now, w, did):  # noqa: F811
    sid = chat()
    w.peers(GONE[now])
    assert queue("enqueue", sid, "owner-phone")[1] == 404 and not did
    assert call("GET", f"/local/queue?session={sid}", via="owner-phone")[1] == 404


# ── a new turn ───────────────────────────────────────────────────────────────

@pytest.fixture
def turns(monkeypatch, did):
    """Turns that got as far as their agent: here, or on their way to another machine."""
    got = SimpleNamespace(here=[], far=[], cleaned=[], did=did)
    monkeypatch.setattr(runner, "_run_streaming", lambda job, *a: got.here.append(job.id))
    monkeypatch.setattr(node_run, "start", lambda *a, **k: got.far.append(a[1]["id"]))
    monkeypatch.setattr(titler, "kick", lambda *a: None)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    monkeypatch.setattr(runner, "end_bg_wait", lambda sid: False)
    real = runner._cleanup_uploads
    monkeypatch.setattr(runner, "_cleanup_uploads", lambda j: got.cleaned.append(j) or real(j))
    held = []
    acquire = state.acquire_run
    monkeypatch.setattr(state, "acquire_run", lambda sid, c: acquire(sid, c) and (held.append(sid) or True))
    yield got
    for sid in held:
        state.release_run(sid)


def send(sid, via, **more):
    return call("POST", "/local/run", {"session_id": sid, "project": "/shop", "prompt": "go", **more}, via)


def nothing(turns, sid):
    return not (turns.here or turns.far or store.turns_of(sid) or state.is_running(sid) or runner._jobs)


@pytest.mark.parametrize("via,origin", MAY + [("run-phone", "node:run-phone"), ("work-phone", "node:work-phone"),
                                              ("guest-admin", "node:guest-admin")])
def test_a_turn_starts_in_a_chat_it_may_run(via, origin, turns):
    sid = chat(origin=origin)
    got, code = send(sid, via, images=[PNG])
    assert code == 200 and got["session_id"] == sid and len(store.turns_of(sid)) == 1 and not turns.cleaned


@pytest.mark.parametrize("via,owner,origin", [("owner-phone", OTHER, "telegram"), ("run-phone", OTHER, "node:run-phone"),
                                              *((v, CHAT, o) for v, o in LIMITED)])
def test_a_refused_send_changes_nothing(via, owner, origin, turns):
    sid = chat(owner, origin)
    assert send(sid, via, git_level="off", profile_id="p_other")[1] == 403
    assert nothing(turns, sid) and not turns.did


def test_a_send_to_no_chat_or_one_that_went_is_refused(turns):
    for sid in ("", "no-such-chat"):
        assert send(sid, "owner-phone")[1] == 403
    assert not turns.here and not turns.did


# Each is a step of the send that can take long. The last is inside the job starter, with the chat's slot not yet held.
@pytest.mark.parametrize("now", GONE)
@pytest.mark.parametrize("step", [(relevance, "gate"), (dash, "_save_images"), (runner, "end_bg_wait")], ids=lambda s: s[1])
@pytest.mark.parametrize("far", [False, True], ids=["here", "on another machine"])
def test_a_device_taken_off_during_its_send_starts_nothing(far, step, now, w, turns, monkeypatch):  # noqa: F811
    sid = chat()
    if far:
        node_run.set_node(store.get_session(sid), FAR, "/shop")
        assert node_run.remote_of(store.get_session(sid))
    mod, name = step
    real = getattr(mod, name)
    monkeypatch.setattr(mod, name, lambda *a, **k: (real(*a, **k), w.peers(GONE[now]))[0])
    got, code = send(sid, "owner-phone", images=[PNG])
    assert code == 403 and "any more" in got["error"], got
    assert nothing(turns, sid) and len(turns.cleaned) == 1 and "user_spoke" not in turns.did
    if not far:
        assert send(sid, None)[1] == 200, "the chat is free for this machine's own send"


def test_one_lowered_during_its_send_keeps_the_chats_it_made(w, turns, monkeypatch):  # noqa: F811
    sid = chat(origin="node:owner-phone")
    monkeypatch.setattr(runner, "end_bg_wait", lambda s: w.peers(GONE["lowered"]))
    assert send(sid, "owner-phone")[1] == 200 and len(store.turns_of(sid)) == 1


def test_a_busy_chat_still_says_busy(turns):
    sid = chat()
    assert state.acquire_run(sid, CHAT)
    assert send(sid, "owner-phone") == ({"error": "busy"}, 409)


def test_this_machines_own_send_asks_no_device(turns, monkeypatch):
    monkeypatch.setattr(node_trust, "peer", lambda *a: pytest.fail("asked"))
    assert send(chat(), None)[1] == 200


def test_the_words_of_the_answers_name_no_one(did):
    assert WORDS not in json.dumps(queue("pause", chat(OTHER, "telegram"), "owner-phone")[0])
