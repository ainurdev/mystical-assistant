"""What a paired device may do on a Butler's board besides answering cards (dashboard/server.py
_via_may_act, butler._for_device). Invented devices, chats and tasks on the real handlers; nothing
starts, reaches another machine or runs an agent: those ends are spies."""

import json
from contextlib import closing

import pytest

from bridge import butler, butler_locks, butler_recs, butler_updates, multi_api, node_client, node_peer, retro, store
from tests.test_butler_reply_access import (CHAT, FAR, LIMITED, PEERS, away, board, call, on_far, put,  # noqa: F401
                                            w)

NOW = {"since": 1, "by": "you"}
ACTS = {
    "elevate": {}, "step-down": {}, "task": {"task": "1", "state": "cancelled"},
    "add": {"tasks": [{"title": "New", "brief": "b"}]}, "clear": {}, "pin": {"on": True, "name": "AP"},
    "dismiss": {"on": True}, "read": {"ids": [1]}, "locks": {"name": "tests", "limit": 1},
    "recs/start": {"ids": ["r1"]}, "recs/dismiss": {"id": "r1"}, "recs/note": {"id": "r1", "text": "x", "rev": 0},
    "retro/start": {}, "retro/stop": {"retro": "x"}, "retro/item": {"item": "x"},
}
NEEDS_ROLE = [a for a in ACTS if a not in ("elevate", "step-down", "task")]


@pytest.fixture(autouse=True)
def did(monkeypatch):
    """What took effect, for the actions whose own code isn't what is tested here."""
    out = []

    def spy(mod, name, says):
        monkeypatch.setattr(mod, name, lambda *a, **k: out.append(name) or says)
    spy(retro, "post", ({}, 200))
    spy(butler_locks, "post", {})
    spy(butler_updates, "read", {"ok": True})
    spy(butler, "_stop_work", None)
    yield out
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_recs")
        c.commit()


def act(b, what, via, **kw):
    return call("POST", f"/local/butler/{what}", {"session_id": b.s["id"], **ACTS[what], **kw}, via)


def rec(b, rid="r1", node=None):
    with closing(store._connect()) as c:
        c.execute("INSERT INTO butler_recs(id,butler,turn,n,key,title,brief,why,project,node,sources,state,created,updated) "
                  "VALUES(?,?,'t',1,?,'Rec','b','w','/shop',?,'[]','open',1,1)", (rid, b.s["id"], rid, node))
        c.commit()


def kept(b):
    """Everything here an action could have changed."""
    s = store.get_session(b.s["id"])
    return (s["butler"], [(t["title"], t["state"], t["session"], t["cleared"]) for t in butler.tasks(s["id"], history=True)],
            [(r["state"], r["note"]) for r in butler_recs.rows(s["id"])])


@pytest.mark.parametrize("via", LIMITED)
@pytest.mark.parametrize("what", ACTS)
def test_a_device_that_cant_run_the_chat_changes_nothing_on_its_board(what, via, did):
    b = board()
    rec(b)
    if what == "clear":
        butler._set(b.t["id"], state="done")
    was = kept(b)
    assert act(b, what, via)[1] == 404
    assert kept(b) == was and not did


@pytest.mark.parametrize("via,origin", [(None, "dashboard"), ("owner-phone", "dashboard"), ("run-phone", "node:run-phone")])
def test_who_may_run_it_still_does_all_of_it(via, origin, did):
    b = board(origin)
    rec(b)
    for what in ("read", "locks", "retro/start", "retro/stop", "retro/item", "recs/note", "recs/start", "add"):
        assert act(b, what, via)[1] == 200, what
    assert did == ["read", "post", "post", "post", "post"]
    assert [t["title"] for t in butler.tasks(b.s["id"])] == ["Check it", "Rec", "New"]
    assert butler_recs.rows(b.s["id"])[0]["note"] == "x"
    assert act(b, "pin", via)[1] == act(b, "task", via)[1] == act(b, "clear", via)[1] == 200
    m = butler.meta(store.get_session(b.s["id"]))
    assert m["pin"] and m["name"] == "AP" and len(butler.tasks(b.s["id"])) == 2
    assert act(b, "step-down", via)[1] == 200 and not butler.is_butler(store.get_session(b.s["id"]))
    assert act(b, "elevate", via)[1] == 200 and butler.is_butler(store.get_session(b.s["id"]))


def test_the_mini_app_keeps_its_own_users_board():
    b = board()
    assert multi_api.post("butler/add", {"session_id": b.s["id"], **ACTS["add"]}, CHAT + 1)[1] == 404
    assert multi_api.post("butler/add", {"session_id": b.s["id"], **ACTS["add"]}, CHAT)[1] == 200


def test_a_level_without_the_action_and_a_grant_taken_back(w):  # noqa: F811
    b, own = board(), board("node:owner-phone")
    was = kept(b), kept(own)
    for now in ({"level": "work"}, {"level": "none"}, {"network": "off"}, {"kind": "guest"}, None):
        w.peers([{**PEERS[0], **now}] if now else [])
        assert act(b, "add", "owner-phone")[1] == act(b, "step-down", "owner-phone")[1] == 404, now
    for what in ACTS:       # removed: a Butler it made doesn't outlive the pairing
        assert act(own, what, "owner-phone")[1] == 404, what
    assert (kept(b), kept(own)) == was
    assert not node_peer.allowed("run", "POST", "butler/dismiss")


# ── as it stands when it counts ──────────────────────────────────────────────

@pytest.mark.parametrize("what", ["add", "recs/start"])
@pytest.mark.parametrize("lost,code", [("grant", 404), ("role", 400)])
def test_a_grant_or_role_lost_while_a_start_is_prepared_files_nothing(what, lost, code, w, monkeypatch):  # noqa: F811
    b = board()
    rec(b)
    real = butler._project

    def late(*a):
        w.peers([]) if lost == "grant" else store.set_session_field(b.s["id"], "butler", None)
        return real(*a)
    monkeypatch.setattr(butler, "_project", late)
    monkeypatch.setattr(butler, "pump", lambda bid: pytest.fail("started"))
    assert act(b, what, "owner-phone")[1] == code
    assert len(butler.tasks(b.s["id"])) == 1 and butler_recs.rows(b.s["id"])[0]["state"] == "open"


@pytest.mark.parametrize("former", [False, True])
@pytest.mark.parametrize("what", NEEDS_ROLE)
def test_an_ordinary_chat_and_a_former_butler_take_no_butler_action(what, former, did):
    b = board()
    rec(b)
    if former:
        butler.set_pin(b.s, True, "Old")
        butler.step_down(b.s)
    put(b.s["id"], "butler", None)
    was = kept(b)
    assert act(b, what, "owner-phone")[1] == 400
    assert kept(b) == was and was[0] is None and not did


def test_a_former_butlers_running_task_can_be_ended_and_not_started_again(did):
    b = board()
    butler.step_down(b.s)
    assert act(b, "task", "owner-phone")[1] == 200 and butler.task(b.t["id"])["state"] == "cancelled"
    assert act(b, "task", "owner-phone", state="queued")[1] == 400 and butler.task(b.t["id"])["state"] == "cancelled"


@pytest.mark.parametrize("what", ["pin", "dismiss"])
def test_a_role_lost_between_the_read_and_the_pin_isnt_called_kept(what, monkeypatch):
    b, real = board(), store.edit_butler

    def late(sid, change):
        put(sid, "butler", None)
        return real(sid, change)
    monkeypatch.setattr(store, "edit_butler", late)
    assert act(b, what, None)[1] == 400 and store.get_session(b.s["id"])["butler"] is None


def test_a_task_names_one_of_this_board_and_its_own_chat_is_asked(did):
    a, other = board("node:run-phone"), board()
    assert act(a, "task", "run-phone", task=other.t["id"])[1] == 400
    butler.add(a.s, [{"title": "Check it again", "brief": "b"}])
    assert act(a, "task", "run-phone", task="check")[1] == 400      # two match
    put(a.kid, "origin", "dashboard")                               # the owner's chat, not one it started
    assert act(a, "task", "run-phone")[1] == 404
    assert not did and butler.task(a.t["id"])["state"] == butler.task(other.t["id"])["state"] == "running"


# ── more than one machine ────────────────────────────────────────────────────

def test_only_the_owners_device_at_admin_sends_work_on_to_a_third_machine(did):
    far = {"tasks": [{"title": "There", "brief": "b", "node": "arda"}]}
    for via, origin, code in (("run-phone", "node:run-phone", 404), ("owner-phone", "dashboard", 200)):
        b = board(origin)
        rec(b, "far-" + via, node=FAR)
        for what, kw in (("add", far), ("recs/start", {"ids": ["far-" + via]})):
            assert act(b, what, via, **kw)[1] == code, (what, via)
        assert len(butler.tasks(b.s["id"])) == (3 if code == 200 else 1)
        with closing(store._connect()) as c:    # one filed for it earlier, tried again
            c.execute("UPDATE butler_tasks SET node=?, state='failed', session=NULL WHERE id=?", (FAR, b.t["id"]))
            c.commit()
        assert act(b, "task", via, state="queued")[1] == code
    own = on_far(board("node:run-phone"))
    assert act(own, "task", "run-phone")[1] == 404 and butler.task(own.t["id"])["state"] == "running" and not did


def test_a_butler_that_runs_elsewhere_is_changed_there_by_the_owners_device_only(monkeypatch):
    s, _, calls = away(monkeypatch)
    b = type("B", (), {"s": s})
    for via in LIMITED:
        for what in ACTS:
            assert act(b, what, via)[1] == 404, (what, via)
    assert not calls and json.loads(store.get_session(s["id"])["butler"]) == NOW
    assert act(b, "add", "owner-phone")[1] == 200
    assert calls == [(FAR, "POST", "/local/butler/add", {**ACTS["add"], "session_id": "far-butler"})]


def test_a_copy_of_another_machines_butler_takes_only_what_stays_here(monkeypatch):
    s, _, calls = away(monkeypatch)
    put(s["id"], "origin", f"mirror:{FAR}")
    b = type("B", (), {"s": s})
    for what in ACTS:
        if what not in ("pin", "dismiss"):
            assert act(b, what, "owner-phone")[1] == 404, what
    assert not calls
    assert act(b, "pin", "work-phone")[1] == 404 and act(b, "pin", "owner-phone")[1] == 200
    assert butler.meta(store.get_session(s["id"]))["name"] == "AP" and not [c for c in calls if c[1] == "POST"]


def test_an_unstarted_butler_elsewhere_keeps_its_pin_and_an_ordinary_chat_doesnt(monkeypatch):
    """Before the first turn there, both read as the same empty board."""
    s, _, _ = away(monkeypatch)
    monkeypatch.setattr(node_client, "api", lambda *a, **k: pytest.fail("it has no session there yet"))
    put(s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {}}))
    b = type("B", (), {"s": s})
    got, code = act(b, "pin", "owner-phone")
    assert code == 200 and got["butler"]["pinned"] and butler.meta(store.get_session(s["id"]))["pin"]
    put(s["id"], "butler", None)
    board_ = call("GET", f"/local/butler?session={s['id']}", via="owner-phone")
    assert board_[1] == 200 and board_[0]["tasks"] == []
    assert act(b, "pin", "owner-phone")[1] == 400 and store.get_session(s["id"])["butler"] is None


# ── a message to a task (tell): the check is butler/respond's, from before ───

def test_a_devices_own_butler_reaches_its_own_tasks_and_no_one_elses(did):
    """The agent's butler_tell finds a task on its own board only, so a guest's Butler answers what the guest
    could answer itself; the message says it is the Butler's."""
    from tests.test_butler_reply_access import ask
    own, owners = board("node:guest-admin", ask()), board("dashboard", ask())
    with pytest.raises(butler.Refused):
        butler.tool(own.s, "butler_tell", {"task": owners.t["id"], "text": "one"})
    assert not owners.job.wrote
    butler.tool(own.s, "butler_tell", {"task": own.t["id"], "text": "one"})
    assert len(own.job.wrote) == 1 and "[from the Butler" in json.dumps(own.job.wrote[0], ensure_ascii=False)
    assert butler.task(own.t["id"])["note"].startswith("The Butler answered")
