"""A paired device's message for a chat it may not have changes nothing, on either route.

An admin device passes `_via_owns` for any chat of this machine, another owner's too, and `run` then
wrote its login and git level there and ran in the caller's own latest chat (2026-12-27).

On invented desktops: the requests go through the port's gate and the dashboard's own handlers, and
runner.start_streaming_job picks and checks the chat. Then nothing starts. The `desk` fixture stands
in for Thread.start, so a turn is written down and ended in the test's own thread, before a worker or
a child could be made; any other thread, child process or connection is refused and fails the test.
So `desk.ran` is what would have been started, and where. The worker's own last look before its child
(runner._stops_moved) is asked in the same place; the rest of the worker isn't covered here.
Run: python -m pytest tests/test_run_owner.py -q"""

import json
import os
import socket
import subprocess
import threading
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_locks_node, config, experimental, git, gitlevel, models, node_client, node_run,
                    node_trust, profiles, queue_manager, relevance, roots, runner, state, store, titler, toolsets)
from bridge.dashboard import server as dash
from tests.test_send_target import CHAT, FAR, HUB, PHONE, _ask, _sql, away, chat, phone, shown, uuid_mirror

pytestmark = pytest.mark.filterwarnings("error::pytest.PytestUnhandledThreadExceptionWarning")
OTHER = CHAT + 7001
PREFS = {"profile_id": "invented-login", "git_level": "push", "model": "opus", "effort": "low",
         "permission_mode": "plan", "butler_locks": True}
PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


@pytest.fixture
def desk(monkeypatch, tmp_path):
    """HUB, which the phone is paired with, and FAR, which HUB is paired with, sharing the test's DB.
    `ran`: the turns handed over, `prefs`: {chat: {login, git}} as it would be saved, `did`: every write
    and start asked for, `sent`: HUB's requests to FAR, `waiting`/`last`/`guard`: what happens during
    the relevance check, right before the start, and before the worker's last look."""
    base = os.path.realpath(tmp_path / "work")
    w = SimpleNamespace(base=base, ran=[], prefs={}, did=[], sent=[], refused=[], waiting=None, last=None, leaving=None, guard=None)
    w.shop, w.tidy, w.far = (f"{base}/{x}" for x in ("shop", ".worktrees/shop/tidy", "far"))
    for d in (w.shop, w.tidy, w.far):
        os.makedirs(d)
    before = set(threading.enumerate())

    def no(what):
        def f(self, *a, **k):
            w.refused.append(f"{what} {getattr(self, 'name', '')} {a[:1]}")
            raise AssertionError(f"{what} in a test that starts nothing")
        return f

    def over(job, status="done"):
        job.status = status
        store.finish_turn(job.id, status, None, 0)
        state.release_run(job.store_session_id)
        job.placed.set()
        job.exited.set()

    def handed(self):                   # Thread.start: here, now, and never as a thread
        target, args = self._target, self._args
        if target is runner._run_streaming:  # noqa: SLF001
            job, prompt, _images, cwd, model, _effort, mode = args[:7]
            job.cwd = cwd
            once("guard")
            if runner._stops_moved(job):  # noqa: SLF001
                return over(job, "error")
            w.ran.append({"chat": job.store_session_id, "cwd": cwd, "told": prompt, "model": model, "mode": mode})
            over(job)
        elif target is node_run._run:  # noqa: SLF001
            target(*args)               # what HUB asks of FAR, up to the turn there
        else:
            no("thread")(self, target)
    monkeypatch.setattr(threading.Thread, "start", handed)
    monkeypatch.setattr(subprocess.Popen, "__init__", no("child"))
    monkeypatch.setattr(socket.socket, "connect", no("connection"))
    monkeypatch.setattr(os, "system", no("child"))
    monkeypatch.setattr(git, "_run", lambda cwd, *a, **k: (128, "", "not a git repository"))
    monkeypatch.setattr(experimental, "enabled", lambda: False)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(titler, "kick", lambda *a, **k: None)
    monkeypatch.setattr(toolsets, "servers", lambda refresh=False: [])      # else it asks `claude mcp list`
    monkeypatch.setattr(models, "_refreshing", True)                        # else it fetches the list
    monkeypatch.setattr(node_run, "_follow", lambda job, cursor=0: setattr(job, "status", "done"))
    monkeypatch.setattr(node_run, "_finish", lambda job, r: over(job, job.status))

    peer = {"kind": "mine", "level": "admin", "network": "both", "paired": 1.0}
    w.phone = {"id": PHONE, "name": "Phone", "secret": "s1" * 16, **peer}
    w.hub = {"id": HUB, "name": "Hub", "secret": "s2" * 16, **peer}
    w.trust = trust = {"id": HUB, "name": "Hub", "peers": [w.phone, w.hub], "access": {"port": 8792}, "remotes": [
        {"id": FAR, "name": "Far", "secret": w.hub["secret"], "fingerprint": "00", "level": "admin", "paired": 1.0}]}
    monkeypatch.setattr(config, "BASE_PATH", base)
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "up"))
    monkeypatch.setattr(roots, "_file", lambda: str(tmp_path / "roots.json"))
    monkeypatch.setattr(node_trust, "read", lambda: json.loads(json.dumps(trust)))
    monkeypatch.setattr(node_trust, "_load", lambda: json.loads(json.dumps(trust)))
    monkeypatch.setattr(node_trust, "touch_peer", lambda *a, **k: None)

    def call(node, method, path, body=None, timeout=0, query="", at=None, reach=None):
        w.sent.append((method, path.removeprefix("/node/api/"), body))
        code, out = _ask(w, w.hub, method, path + (f"?{query}" if query else ""), body)
        return code, json.dumps(out).encode(), "application/json"
    monkeypatch.setattr(node_client, "call", call)

    def once(name):
        do = getattr(w, name)
        setattr(w, name, None)
        if do:
            do()
    monkeypatch.setattr(relevance, "should_check", lambda s, p, force=False: bool(s and w.waiting and not force))
    monkeypatch.setattr(relevance, "check_relevance", lambda *a, **k: once("waiting") or
                        {"related": True, "reason": "", "suggested_title": None})
    start, carry = runner.start_streaming_job, node_run.carry_images
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: once("last") or start(*a, **k))
    monkeypatch.setattr(node_run, "carry_images", lambda *a: once("leaving") or carry(*a))

    def save(name, what, sid, value=None):
        w.did.append((name, sid))
        if what:
            w.prefs.setdefault(sid, {})[what] = value
        return {}, 200
    make = store.create_session
    monkeypatch.setattr(profiles, "bind", lambda s, pid, scope="whole": save("bind", "login", s["id"], pid))
    monkeypatch.setattr(profiles, "save_pick", lambda s, field, value: save("pick", value and field, s["id"], value))
    monkeypatch.setattr(gitlevel, "load", lambda: {"chats": {s: p["git"] for s, p in w.prefs.items() if "git" in p}})
    monkeypatch.setattr(gitlevel, "put", lambda scope, key, level: save("put", "git", key, level))
    monkeypatch.setattr(butler, "sync_levels", lambda sid: save("levels", None, sid))
    monkeypatch.setattr(butler_locks_node, "mark", lambda sid, *a: save("mark", None, sid))
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **k: save("queue", None, sid))
    monkeypatch.setattr(store, "create_session", lambda *a, **k: save("new chat", None, a[1]) and make(*a, **k))
    yield w
    runner._drain_journal()  # noqa: SLF001
    assert w.refused == [] and set(threading.enumerate()) <= before


def _all():
    runner._drain_journal()  # noqa: SLF001
    with closing(store._connect()) as c:  # noqa: SLF001
        return list(c.iterdump())


def _give(sid):
    _sql("UPDATE sessions SET chat_id=? WHERE id=?", OTHER, sid)


def _saved():
    return [f for _d, _s, files in os.walk(config.UPLOAD_DIR) for f in files]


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
def test_a_chat_it_may_not_have_changes_nothing(desk, what, route):
    w = desk
    chat(w)                                 # the caller's own, which `run` fell back to
    sid, target = _denied(w, what)
    had, w.did[:] = _all(), []
    body = {"session_id": sid, "prompt": "go on", "images": [PIXEL], "force": True}
    body.update({**PREFS, "project": "/shop"} if route == "run" else {"target": target, "effort": "low"})
    code, got = phone(w, "POST", route, body)
    assert (w.ran, w.prefs, w.did, _saved(), runner._jobs) == ([], {}, [], [], {})  # noqa: SLF001
    assert _all() == had and 400 <= code < 500 and got["error"]


def test_the_answer_doesnt_tell_another_owners_chat_from_none(desk):
    w = desk
    sid, target = _denied(w, "another owner's")
    for method, sub, body in (("POST", "run", {"prompt": "x", **PREFS}), ("POST", "send", {"prompt": "x", "target": target}),
                              ("GET", "send-target", None)):
        a, b = (phone(w, method, sub + ("" if body else f"?session_id={s}"), body and {**body, "session_id": s})
                for s in (sid, "0" * 32))
        assert a == b and a[0] in (403, 404)
    assert w.ran == [] and w.prefs == {}


def test_passed_on_to_the_machine_it_runs_on_its_owner_counts_there_too(desk):
    """HUB's own chat, its session on FAR given to another owner: FAR refuses HUB's message."""
    w = desk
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
    assert (w.ran, w.prefs, w.did) == ([], {}, []) and _all() == had


@pytest.mark.parametrize("what", ["another owner's", "deleted"])
@pytest.mark.parametrize("when", ["during the check", "right before the start"])
def test_lost_after_it_was_let_in_it_starts_nowhere_else(desk, what, when):
    """The login and git level are written in the step that lets the start in, so neither is on it."""
    w = desk
    chat(w)
    sid = chat(w, w.tidy)
    w.did[:] = []
    setattr(w, "waiting" if when == "during the check" else "last",
            lambda: _give(sid) if what == "another owner's" else store.delete_session(sid))
    code, _got = phone(w, "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "go on", "images": [PIXEL], **PREFS})
    assert (w.ran, _saved(), runner._jobs) == ([], [], {}) and code == 403  # noqa: SLF001
    assert (w.prefs, w.did) == ({}, [])


GRANTS = {"removed": lambda w: w.trust["peers"].remove(w.phone), "paired again": lambda w: w.phone.update(paired=2.0),
          "lowered": lambda w: w.phone.update(level="run"), "shut": lambda w: w.phone.update(network="off")}


@pytest.mark.parametrize("whose", ["the owner's chat", "its own chat"])
@pytest.mark.parametrize("what", list(GRANTS))
def test_access_changed_right_before_the_start(desk, what, whose):
    w = desk
    sid = chat(w, origin="dashboard" if whose == "the owner's chat" else f"node:{PHONE}")
    had, w.did[:] = _all(), []
    w.last = lambda: GRANTS[what](w)
    code, got = phone(w, "POST", "run", {"session_id": sid, "prompt": "go on", "images": [PIXEL], "force": True, **PREFS})
    if (what, whose) == ("lowered", "its own chat"):        # a device keeps the chats it made, at every level
        assert code == 200 and [r["chat"] for r in w.ran] == [sid], got
        return
    assert (w.ran, w.prefs, w.did, _saved(), runner._jobs) == ([], {}, [], [], {}) and code == 403, got  # noqa: SLF001
    assert _all() == had


@pytest.mark.parametrize("then", ["refused", "let in"])
def test_a_newer_pick_made_meanwhile_stays(desk, then):
    """Somebody picks another login and level while the request waits: neither taken back nor written over."""
    w = desk
    sid = chat(w, w.tidy)
    w.did[:] = []

    def newer():
        _sql("UPDATE sessions SET profile_id='newer-login' WHERE id=?", sid)
        w.prefs[sid] = {"git": "off"}
        if then == "refused":
            _give(sid)
    w.last = newer
    code, _got = phone(w, "POST", "run", {"session_id": sid, "prompt": "go on", "force": True, "profile_id": "invented-login",
                                          "git_level": "push"})
    assert (code, len(w.ran)) == ((403, 0) if then == "refused" else (200, 1))
    assert store.get_session(sid)["profile_id"] == "newer-login" and w.prefs[sid]["git"] == "off"
    assert [d for d in w.did if d[0] in ("bind", "put", "levels")] == []


def test_a_login_it_cant_have_starts_nothing_and_leaves_the_level(desk, monkeypatch):
    w = desk
    sid = chat(w)
    w.did[:] = []
    monkeypatch.setattr(profiles, "bind", lambda s, pid, scope="whole": ({"error": "no such profile"}, 404))
    code, got = phone(w, "POST", "run", {"session_id": sid, "prompt": "go on", "force": True, **PREFS})
    assert (code, got["error"]) == (404, "no such profile")
    assert (w.ran, w.prefs, w.did, runner._jobs) == ([], {}, [], {})  # noqa: SLF001


def test_a_busy_chat_keeps_what_came_with_the_message(desk):
    """As ever: the turn at work takes that message next (node_run._join), on the level it brought."""
    w = desk
    sid = chat(w)
    assert state.acquire_run(sid, CHAT)
    try:
        code, _got = phone(w, "POST", "run", {"session_id": sid, "prompt": "go on", "force": True, **PREFS})
    finally:
        state.release_run(sid)
    assert code == 409 and w.ran == [] and w.prefs == {sid: {"login": "invented-login", "git": "push"}}


@pytest.mark.parametrize("what", ["another owner's", "deleted", *GRANTS])
@pytest.mark.parametrize("where", ["here", "on FAR"])
def test_the_workers_last_look_stops_a_send(desk, where, what):
    """`send` is asked about once more by the worker, before its child. `settle` comes after that."""
    w = desk
    sid = chat(w, w.tidy)
    there = away(w, sid) if where == "on FAR" else sid
    at = shown(w, sid)["target"]
    w.did[:] = []
    if what in GRANTS:
        who = w.hub if where == "on FAR" else w.phone
        w.guard = lambda: ({"removed": lambda: w.trust["peers"].remove(who), "paired again": lambda: who.update(paired=2.0),
                            "lowered": lambda: who.update(level="run"), "shut": lambda: who.update(network="off")}[what])()
        if where == "on FAR" and what == "lowered":     # HUB made that session, so it may still run in it
            _sql("UPDATE sessions SET origin='dashboard' WHERE id=?", there)
            at = shown(w, sid)["target"]
    else:
        w.guard = lambda: _give(there) if what == "another owner's" else store.delete_session(there)
    code, got = phone(w, "POST", "send", {"session_id": sid, "target": at, "prompt": "go on", "effort": "low"})
    assert 400 <= code < 500 and got["why"], got
    assert (w.ran, w.prefs) == ([], {}) and [d for d in w.did if d[0] in ("mark", "pick", "bind", "put")] == []


@pytest.mark.parametrize("where", ["here", "on FAR"])
def test_a_send_let_in_to_the_end_runs_once(desk, where):
    w = desk
    sid = chat(w, w.tidy)
    there = away(w, sid) if where == "on FAR" else sid
    at = shown(w, sid)["target"]
    w.did[:] = []
    assert phone(w, "POST", "send", {"session_id": sid, "target": at, "prompt": "go on", "effort": "low"})[0] == 200
    assert [r["chat"] for r in w.ran] == [there]
    assert w.prefs[sid] == {"effort": "low"} and w.did.count(("mark", there)) == (where == "on FAR")


@pytest.mark.parametrize("level", ["admin", "run"])
def test_its_own_chat_runs_with_the_picks_it_brought(desk, level):
    """The login and git level go to that very chat, before its turn; a new one is made by asking for it."""
    w = desk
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
    assert w.ran == [{"chat": sid, "cwd": w.tidy if level == "admin" else w.shop, "told": "go on", "model": "opus", "mode": "plan"}]
    assert w.did[:4] == [("bind", sid), ("put", sid), ("levels", sid), ("mark", sid)]
    assert w.prefs == {sid: {"login": "invented-login", "git": "push", "model": "opus", "permission_mode": "plan", "effort": "low"}}


@pytest.mark.parametrize("what", ["nothing to say", "the guard holds it"])
def test_a_message_that_starts_no_turn_keeps_none_of_its_picks(desk, monkeypatch, what):
    """They go with a turn. The Git switch has a route of its own; a hub sends them with each turn again."""
    w = desk
    sid = chat(w)
    w.did[:] = []
    if what != "nothing to say":
        monkeypatch.setattr(relevance, "gate", lambda *a: {"suggest_new": True, "reason": "", "suggested_title": None})
    code, got = phone(w, "POST", "run", {"session_id": sid, "prompt": "" if what == "nothing to say" else "go on", **PREFS})
    assert (code, got.get("suggest_new")) == ((400, None) if what == "nothing to say" else (200, True))
    assert (w.ran, w.prefs, w.did, _saved()) == ([], {}, [], [])


# ── a chat whose turns run on FAR ────────────────────────────────────────────


def _on_far(w):
    """HUB's chat, with words in it from before, and its session on FAR."""
    sid = chat(w)
    there = away(w, sid)
    store.start_turn(sid, f"old{sid}", "words from before", [])
    store.finish_turn(f"old{sid}", "done", None, 1)
    w.did[:] = []
    return sid, there


GONE = {"deleted there": lambda w, there: store.delete_session(there),
        "another owner's there": lambda w, there: _give(there),
        "HUB may not have it": lambda w, there: (w.hub.update(level="run"), _sql("UPDATE sessions SET origin='dashboard' WHERE id=?", there))}


@pytest.mark.parametrize("when", ["before", "on its way"])
@pytest.mark.parametrize("what", list(GONE))
def test_the_other_machine_refuses_its_session_and_gets_no_other(desk, what, when):
    w = desk
    sid, there = _on_far(w)
    if when == "before":
        GONE[what](w, there)
    else:
        w.leaving = lambda: GONE[what](w, there)        # HUB looked, and it was still there
    code, got = phone(w, "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "go on", "force": True})
    assert w.ran == [] and [d for d in w.did if d[0] == "new chat"] == []
    posts = [(p, b) for m, p, b in w.sent if m == "POST"]
    assert [p for p, _ in posts if p != "run"] == [] and len(posts) <= 1
    assert all(b["session_id"] == there for _, b in posts)
    assert node_run.meta(store.get_session(sid))["remote"] == {FAR: there}
    runner._drain_journal()  # noqa: SLF001
    assert code == 200 and runner.get_job(got["job_id"]).status == "error"
    assert "Nothing ran there" in runner.get_job(got["job_id"]).error_msg


@pytest.mark.parametrize("who", ["phone", "desktop"])
def test_a_session_that_is_there_takes_the_message_once(desk, who):
    w = desk
    sid, there = _on_far(w)
    _from(w, who, {"session_id": sid, "project": "/shop", "prompt": "go on", "force": True})
    assert [(r["chat"], r["cwd"]) for r in w.ran] == [(there, w.far)] and w.ran[0]["told"].endswith("go on")
    assert [d for d in w.did if d[0] == "new chat"] == []


@pytest.mark.parametrize("who", ["phone", "desktop"])
def test_a_chats_first_turn_there_still_makes_its_session(desk, who):
    """Picked for that machine and never there: that is setting it up, not replacing one."""
    w = desk
    sid = chat(w)
    node_run.set_node(store.get_session(sid), FAR, "/far")
    w.did[:] = []
    _from(w, who, {"session_id": sid, "project": "/shop", "prompt": "go on", "force": True})
    there = node_run.meta(store.get_session(sid))["remote"][FAR]
    assert [(r["chat"], r["told"]) for r in w.ran] == [(there, "go on")]
    assert [d for d in w.did if d[0] == "new chat"] == [("new chat", "/far")]


@pytest.mark.parametrize("what", list(GONE))
def test_the_desktops_own_page_still_gets_a_new_session_there(desk, what):
    w = desk
    sid, there = _on_far(w)
    GONE[what](w, there)
    _from(w, "desktop", {"session_id": sid, "project": "/shop", "prompt": "go on", "force": True})
    assert len(w.ran) == 1 and w.ran[0]["chat"] != there
    assert "words from before" in w.ran[0]["told"]


def _from(w, who, body):
    if who == "phone":
        assert phone(w, "POST", "run", body)[0] == 200
        return
    d, got = dash.Handler.__new__(dash.Handler), []
    d.path, d.headers, d._t0, d._json = "/local/run", {}, None, lambda obj, code=200: got.append(code)
    d._post_api("/local/run", body)
    assert got == [200]
