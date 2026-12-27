"""A paired device's message for a chat it may not have changes nothing, on either route.

An admin device passes `_via_owns` for any chat of this machine, another owner's too, and `run` then
wrote its login and git level there and ran in the caller's own latest chat (2026-12-27). On
test_send_target's invented desktops: the requests go through the port's gate and the dashboard's own
handlers, what would write a preference only notes it, and the agent is an inert child.
Run: python -m pytest tests/test_run_owner.py -q"""

import os
from contextlib import closing

import pytest

from bridge import butler, butler_locks_node, config, gitlevel, profiles, queue_manager, run_target, runner, store
from tests.test_send_target import (CHAT, PHONE, _ask, _sql, away, chat, phone, ran, shown,  # noqa: F401
                                    uuid_mirror, world)

OTHER = CHAT + 7001
PREFS = {"profile_id": "invented-login", "git_level": "push", "model": "opus", "effort": "low",
         "permission_mode": "plan", "butler_locks": True}
PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


@pytest.fixture
def seen(world, monkeypatch, tmp_path):  # noqa: F811
    """`w.did`: every write and start that was asked for, in order."""
    w = world
    w.did = []

    def note(owner, name, answer=None, real=None):
        def f(*a, **k):
            w.did.append((name, a[0]["id"] if a and isinstance(a[0], dict) else a[1] if name == "put" else a[0]))
            return real(*a, **k) if real else answer
        monkeypatch.setattr(owner, name, f)
    note(profiles, "bind", ({}, 200))
    note(profiles, "save_pick")
    note(gitlevel, "put")
    note(butler, "sync_levels")
    note(butler, "user_spoke")
    note(butler_locks_node, "mark")
    note(queue_manager, "enqueue", "queued")
    note(store, "create_session", real=store.create_session)
    note(runner, "_base_cmd", real=runner._base_cmd)  # noqa: SLF001
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "up"))
    return w


def _all():
    with closing(store._connect()) as c:  # noqa: SLF001
        return list(c.iterdump())


def _give(sid):
    _sql("UPDATE sessions SET chat_id=? WHERE id=?", OTHER, sid)


DENIED = ["another owner's", "deleted", "never there", "none named", "a copy", "another device's", "a teammate's"]


def _denied(w, what):
    """That chat's id, and the target the phone got for it while it could."""
    if what in ("never there", "none named"):
        return ("0" * 32 if what == "never there" else ""), {"v": 1, "stamp": "0" * 64}
    if what == "a copy":
        return uuid_mirror(), {"v": 1, "stamp": "0" * 64}
    sid = chat(w, w.tidy)
    at = shown(w, sid)["target"]
    if what == "another owner's":
        _give(sid)
    elif what == "deleted":
        store.delete_session(sid)
    elif what == "another device's":
        w.phone["level"] = "run"
    else:
        _sql("UPDATE sessions SET origin='team:x' WHERE id=?", sid)
    return sid, at


@pytest.mark.parametrize("route", ["run", "send"])
@pytest.mark.parametrize("what", DENIED)
def test_a_chat_it_may_not_have_changes_nothing(seen, what, route):
    w = seen
    latest = chat(w)                        # the caller's own, which `run` fell back to
    sid, target = _denied(w, what)
    assert store.latest_session(CHAT, "/shop")["id"] in (latest, sid)
    had, w.did[:] = _all(), []
    body = {"session_id": sid, "prompt": "go on", "images": [PIXEL], "force": True}
    body.update({**PREFS, "project": "/shop"} if route == "run" else {"target": target, "effort": "low"})
    code, got = phone(w, "POST", route, body)
    assert 400 <= code < 500 and set(got) == {"error", "why"}, got
    assert w.did == [] and _all() == had
    assert ran(w) == [] and runner._jobs == {} and not os.path.exists(config.UPLOAD_DIR)  # noqa: SLF001


def test_the_answer_doesnt_tell_another_owners_chat_from_none(seen):
    w = seen
    sid, target = _denied(w, "another owner's")
    for method, sub, body in (("POST", "run", {"prompt": "x", **PREFS}), ("POST", "send", {"prompt": "x", "target": target}),
                              ("GET", "send-target", None)):
        a, b = (phone(w, method, sub + ("" if body else f"?session_id={s}"), body and {**body, "session_id": s})
                for s in (sid, "0" * 32))
        assert a == b and a[0] in (403, 404)


def test_passed_on_to_the_machine_it_runs_on_its_owner_counts_there_too(seen):
    """HUB's own chat, its session on FAR given to another owner: FAR refuses HUB's message."""
    w = seen
    sid = chat(w)
    there = away(w, sid)
    at = shown(w, sid)["target"]
    _give(there)
    had, w.did[:] = _all(), []
    assert phone(w, "POST", "send", {"session_id": sid, "target": at, "prompt": "go on"})[1]["why"] == "no_chat"
    code, got = _ask(w, w.hub, "POST", "/node/api/send", {
        "session_id": there, "target": {"v": 1, "stamp": at["there"]}, "prompt": "go on", "relayed": True, **
        {k: PREFS[k] for k in ("profile_id", "git_level", "butler_locks")}})
    assert (code, got["why"]) == (404, "no_chat")
    assert w.did == [] and _all() == had and ran(w) == []


@pytest.mark.parametrize("what", ["another owner's", "deleted"])
def test_lost_while_the_guard_was_asked_it_starts_nowhere_else(seen, what):
    w = seen
    chat(w)
    sid = chat(w, w.tidy)
    w.waiting = lambda: _give(sid) if what == "another owner's" else store.delete_session(sid)
    assert phone(w, "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "go on"})[0] == 403
    assert ran(w) == [] and [d for d in w.did if d[0] not in ("create_session", "mark")] == []
    with pytest.raises(run_target.Refused):         # and the start itself asks once more
        runner.start_streaming_job(CHAT, "go on", [], w.shop, session_id=sid, only_session=True)
    assert ran(w) == [] and runner._jobs == {}  # noqa: SLF001


@pytest.mark.parametrize("level", ["admin", "run"])
def test_its_own_chat_runs_with_the_picks_it_brought(seen, level):
    """The login and git level go to that very chat, before its turn; a new one is made by asking for it."""
    w = seen
    w.phone["level"] = level
    if level == "admin":
        sid = chat(w, w.tidy)
    else:
        code, got = phone(w, "POST", "sessions", {"project": "/shop"})
        sid = got["session"]["id"]
        assert code == 200 and store.get_session(sid)["origin"] == f"node:{PHONE}"
    chat(w)                                 # a later one, which it doesn't go to
    w.did[:] = []
    code, got = phone(w, "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "go on", "force": True, **PREFS})
    assert (code, got["session_id"]) == (200, sid), got
    assert len(ran(w)) == 1 and [t["prompt"] for t in store.turns_of(sid)] == ["go on"]
    assert w.did[:4] == [("bind", sid), ("put", sid), ("sync_levels", sid), ("mark", sid)]
    assert [d[0] for d in w.did].count("_base_cmd") == 1 and "create_session" not in [d[0] for d in w.did]
