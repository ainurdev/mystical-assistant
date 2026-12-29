"""Whose turn a paired device may answer, stop or steer, and whose git level it may set, at the routes
themselves (dashboard/server.py _via_controls). Every effect is a spy: no turn, agent, level or machine is
reached. Devices and chats are invented; CHAT + 1 is another person this machine's bot lets in."""

import json
import uuid
from types import SimpleNamespace

import pytest

from bridge import butler, gitlevel, node_client, node_run, runner, store
from bridge.dashboard import server as dash
from tests.test_butler_reply_access import (  # noqa: F401 — w is the fixture
    CHAT, PEERS, ask, board, call, job_for, on_far, put, w)

OTHER = CHAT + 1
WAYS = ["respond", "interrupt", "steer"]
ONE = [{"header": "Env", "labels": ["one"]}]
SECRET = "/theirs-private"


@pytest.fixture(autouse=True, scope="module")
def spies():
    """Before any other fixture, and until the last one is gone."""
    got = SimpleNamespace(steered=[], stopped=[], levels=[], synced=[], pushed=[], cleaned=[], far=[])
    with pytest.MonkeyPatch.context() as m:
        m.setattr(runner, "steer", lambda sid, *a, **k: got.steered.append(sid) or True)
        m.setattr(runner.Job, "interrupt", lambda self: got.stopped.append(self.id) or True)
        m.setattr(node_run._job_class(), "interrupt", lambda self: got.stopped.append(self.id) or True)
        m.setattr(runner, "start_streaming_job", lambda *a, **k: pytest.fail("no turn starts here"))
        m.setattr(runner, "_cleanup_uploads", lambda j: got.cleaned.append(j))
        m.setattr(gitlevel, "put", lambda *a: got.levels.append(a))
        m.setattr(gitlevel, "state", lambda sid, project: {"level": "ask", "of": sid})
        m.setattr(butler, "sync_levels", lambda sid: got.synced.append(sid))
        m.setattr(node_run, "push_git_level", lambda *a: got.pushed.append(a))
        yield got


@pytest.fixture
def got(spies, monkeypatch):
    for v in vars(spies).values():
        v.clear()
    monkeypatch.setattr(node_client, "api", lambda node, method, path, *a, **k: spies.far.append((method, path)) or {})
    return spies


def turn(chat=CHAT, origin="dashboard"):
    s = store.create_session(chat, SECRET if chat == OTHER else "/shop", origin=origin)
    return job_for(s["id"], ask())


def act(job, way, via, **kw):
    body = {"respond": {"request_id": "q-1", "behavior": "allow", "answers": ONE}, "interrupt": {}, "steer": {"text": "go on"}}
    return call("POST", f"/local/run/{job.id}/{way}", {**body[way], **kw}, via)


def effects(job, got):
    return len(job.wrote) + len(got.steered) + len(got.stopped) + len(got.far)


def untouched(job, got, answer):
    (d, code) = answer
    assert (d, code) == ({"error": "not found"}, 404)
    assert not effects(job, got) and [p["request_id"] for p in job.pending] == ["q-1"] and not job.events


@pytest.mark.parametrize("via,origin", [("owner-phone", "dashboard"), ("owner-phone", "telegram"), ("owner-phone", "butler"),
                                        ("owner-phone", "node:guest-run"), ("guest-run", "node:guest-run"),
                                        ("run-phone", "node:run-phone"), (None, "dashboard")])
@pytest.mark.parametrize("way", WAYS)
def test_a_turn_of_this_owners_that_the_device_may_touch_is_controlled_once(way, via, origin, got):
    job = turn(origin=origin)
    assert act(job, way, via)[1] == 200
    assert effects(job, got) == 1


@pytest.mark.parametrize("via,origin", [("owner-phone", "dashboard"), ("owner-phone", "telegram"), ("owner-phone", "butler"),
                                        ("owner-phone", "node:owner-phone"), ("guest-run", "node:guest-run")])
@pytest.mark.parametrize("way", WAYS)
def test_another_owners_turn_isnt_there_for_a_device(way, via, origin, got):
    job = turn(OTHER, origin)
    untouched(job, got, act(job, way, via))


@pytest.mark.parametrize("way", WAYS)
def test_what_was_refused_still_is(way, got):
    for via, origin in [("guest-run", "dashboard"), ("guest-admin", "dashboard"), ("work-phone", "node:guest-run"),
                        ("owner-phone", "mirror:" + "b" * 32), ("never-paired", "dashboard")]:
        job = turn(origin=origin)
        untouched(job, got, act(job, way, via))
    gone = job_for(uuid.uuid4().hex, ask())          # its chat is no more
    untouched(gone, got, act(gone, way, "owner-phone"))
    assert call("POST", f"/local/run/{uuid.uuid4().hex}/{way}", {"request_id": "q-1", "text": "x"}, "owner-phone")[1] == 404


@pytest.mark.parametrize("now", [None, {"network": "off"}], ids=["removed", "turned-off"])
@pytest.mark.parametrize("way", WAYS)
def test_a_device_whose_access_went_controls_not_even_its_own_chat(way, now, w, got):  # noqa: F811
    job = turn(origin="node:guest-run")
    w.peers([{**PEERS[4], **now}] if now else [])
    untouched(job, got, act(job, way, "guest-run"))


@pytest.mark.parametrize("what", ["access", "owner", "origin"])
@pytest.mark.parametrize("way", ["respond", "steer"])
def test_a_change_while_its_pictures_are_saved_is_seen(way, what, w, got, monkeypatch):  # noqa: F811
    job = turn(origin="node:guest-run")

    def save(jid, images):
        if what == "access":
            w.peers([])
        elif what == "owner":
            put(job.store_session_id, "chat_id", OTHER)
        else:
            put(job.store_session_id, "origin", "dashboard")
        return ["/up/a.png"]
    monkeypatch.setattr(dash, "_save_images", save)
    untouched(job, got, act(job, way, "guest-run", images=["data:image/png;base64,"]))
    assert len(got.cleaned) == 1


@pytest.mark.parametrize("way", WAYS)
def test_another_owners_turn_on_a_third_machine_sends_nothing_there(way, got):
    b = on_far(board("dashboard", ask()), ask())
    put(b.kid, "chat_id", OTHER)
    untouched(b.job, got, act(b.job, way, "owner-phone"))


def test_a_butlers_task_is_answered_as_before_and_another_owners_isnt(got):
    b = board("dashboard", ask())
    assert act(b.job, "respond", "owner-phone")[1] == 200 and len(b.job.wrote) == 1
    b = board("dashboard", ask())
    put(b.kid, "chat_id", OTHER)
    untouched(b.job, got, act(b.job, "respond", "owner-phone"))


# ── reading a turn, which is no yes to any of the above ──────────────────────

def told(chat=CHAT, origin="dashboard"):
    """A turn with words, a card and a path in it."""
    job = turn(chat, origin)
    job.events.append({"type": "text", "text": "PRIVATE-WORDS in " + SECRET})
    return job


def read(tid, via, q=""):
    return call("GET", f"/local/run/{tid}{q}", None, via)


NONE = ({"error": "not found"}, 404)


@pytest.mark.parametrize("via,origin", [("owner-phone", "dashboard"), ("owner-phone", "telegram"), ("owner-phone", "butler"),
                                        ("owner-phone", "node:guest-run"), ("guest-run", "node:guest-run"),
                                        ("work-phone", "node:work-phone"), (None, "dashboard")])
def test_a_turn_it_may_read_is_read_as_before(via, origin, got):
    job = told(origin=origin)
    d, code = read(job.id, via)
    assert code == 200 and "PRIVATE-WORDS" in d["events"][0]["text"] and d["pending"][0]["request_id"] == "q-1"
    assert read(job.id, via, f"?cursor={d['next_cursor']}")[0]["events"] == []
    job.status, job.result = "done", "all of it"
    assert read(job.id, via)[0]["result"] == "all of it"
    assert not effects(job, got)


def test_this_machine_reads_any_turn_as_before(got):
    assert read(told(OTHER).id, None)[1] == 200


@pytest.mark.parametrize("over", [False, True])
@pytest.mark.parametrize("via,chat,origin", [
    ("owner-phone", OTHER, "dashboard"), ("owner-phone", OTHER, "telegram"), ("owner-phone", OTHER, "node:owner-phone"),
    ("owner-phone", CHAT, "mirror:" + "b" * 32), ("guest-run", OTHER, "dashboard"), ("guest-run", CHAT, "dashboard"),
    ("guest-run", OTHER, "node:guest-run"), ("guest-admin", CHAT, "dashboard"), ("work-phone", CHAT, "dashboard"),
    ("never-paired", CHAT, "node:never-paired")])
def test_a_turn_it_may_not_read_is_answered_as_none(via, chat, origin, over, got):
    """The very answer of a turn that isn't there: no words, card, path, state or count."""
    job = told(chat, origin)
    if over:
        job.status, job.result, job.session_id = "done", "PRIVATE-WORDS", "PRIVATE-ID"
    assert read(uuid.uuid4().hex, via) == NONE
    for q in ("", "?cursor=0", "?cursor=1", "?cursor=x"):
        assert read(job.id, via, q) == NONE
    assert not effects(job, got) and len(job.pending) == 1


@pytest.mark.parametrize("what", ["removed", "turned off", "another owner's", "deleted", "not its own any more"])
def test_each_reading_asks_again(what, w, got):  # noqa: F811
    job = told(origin="node:guest-run")
    d, code = read(job.id, "guest-run")
    assert code == 200
    if what == "removed":
        w.peers([])
    elif what == "turned off":
        w.peers([{**PEERS[4], "network": "off"}])
    elif what == "deleted":
        store.delete_session(job.store_session_id)
    else:
        put(job.store_session_id, *(("chat_id", OTHER) if what == "another owner's" else ("origin", "dashboard")))
    job.events.append({"type": "text", "text": "PRIVATE-WORDS since"})
    assert read(job.id, "guest-run", f"?cursor={d['next_cursor']}") == read(job.id, "guest-run") == NONE


def test_a_turn_without_a_chat_is_nobodys(got):
    job = told()
    job.store_session_id = None
    assert read(job.id, "owner-phone") == NONE


def test_the_chats_own_page_says_the_same(got):
    """The rule this one follows."""
    mine, theirs = told(), told(OTHER)
    assert call("GET", f"/local/sessions/{mine.store_session_id}", None, "owner-phone")[1] == 200
    assert call("GET", f"/local/sessions/{theirs.store_session_id}", None, "owner-phone") == NONE


# ── the git level: only its boundary; the setter is a spy ────────────────────

def level(via, scope="chat", key=None, **kw):
    return call("POST", "/local/git-level", {"scope": scope, "key": key, "level": "ask", **kw}, via)


def nothing_set(got, answer):
    d, code = answer
    assert code == 403 and set(d) == {"error"} and SECRET not in json.dumps(d)
    assert not (got.levels or got.synced or got.pushed or got.far)


def chat(owner=CHAT, origin="dashboard"):
    return store.create_session(owner, SECRET if owner == OTHER else "/shop", origin=origin)["id"]


@pytest.mark.parametrize("via,origin", [("owner-phone", "dashboard"), ("guest-run", "node:guest-run"), (None, "dashboard")])
def test_a_level_for_a_chat_the_device_may_touch_is_set_once(via, origin, got):
    sid = chat(origin=origin)
    d, code = level(via, key=sid, session=sid)
    assert code == 200 and d["of"] == sid and got.levels == [("chat", sid, "ask")] and got.synced == [sid]


@pytest.mark.parametrize("scope,key", [("machine", None), ("project", "/shop")])
def test_the_wider_levels_stay_the_owners_admin_devices(scope, key, got):
    for via in ("guest-run", "guest-admin", "work-phone"):
        nothing_set(got, level(via, scope, key))
    assert level("owner-phone", scope, key)[1] == 200 and got.levels == [(scope, key, "ask")]


@pytest.mark.parametrize("which", ["another owner's", "another owner's, made by it", "gone", "none", "a mirror"])
def test_no_level_for_a_chat_that_isnt_this_owners(which, got):
    key = {"another owner's": lambda: chat(OTHER), "another owner's, made by it": lambda: chat(OTHER, "node:owner-phone"),
           "gone": lambda: uuid.uuid4().hex, "none": lambda: None, "a mirror": lambda: chat(origin="mirror:" + "b" * 32)}[which]()
    nothing_set(got, level("owner-phone", key=key))


@pytest.mark.parametrize("scope", ["chat", "project", "machine"])
def test_nor_does_the_answer_tell_of_another_owners_chat(scope, got):
    key = {"chat": chat(), "project": "/shop", "machine": None}[scope]
    nothing_set(got, level("owner-phone", scope, key, session=chat(OTHER)))
    mine = chat(origin="node:guest-run")
    nothing_set(got, level("guest-run", key=mine, session=chat()))


@pytest.mark.parametrize("scope", ["chat", "machine"])
def test_a_device_whose_access_went_sets_none(scope, w, got):  # noqa: F811
    key = chat(origin="node:owner-phone") if scope == "chat" else None
    w.peers([{**PEERS[0], "network": "off"}])
    nothing_set(got, level("owner-phone", scope, key))
    w.peers([])
    nothing_set(got, level("owner-phone", scope, key))
