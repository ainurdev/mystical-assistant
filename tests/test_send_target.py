"""A paired device's plain message runs where its person saw it would, or nowhere (bridge/run_target.py).

Two invented desktops in one process: HUB, which the phone is paired with, and FAR, which HUB is
paired with. Every request is really signed and goes through the node port's own gate, the
dashboard's own handlers, runner.start_streaming_job and node_run. The agent is the one thing that
isn't real: a child that writes down the folder and branch it was started in and what it was told.
So a test looks at `world.ran`, never at a 200 alone. Sessions of both desktops share the test's DB.
Run: python -m pytest tests/test_send_target.py -q"""

import json
import os
import subprocess
import sys
import time
import uuid
from contextlib import closing
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest

from bridge import (config, node_client, node_peer, node_run, node_trust, relevance, roots, runner, state,
                    store, titler)
from bridge.dashboard import server as dash

store.init()
CHAT = config.DASH_CHAT_ID
PHONE, HUB, FAR = "f0" * 16, "a1" * 16, "b2" * 16
AGENT = """
import json, os, subprocess, sys
cut = os.environ.get("CLAUDE_CODE_RESUME_INTERRUPTED_TURN")      # boot recovery's: nothing is sent to it
told = "(carried on)" if cut else json.loads(sys.stdin.readline())["message"]["content"]
branch = subprocess.run(["git", "branch", "--show-current"], capture_output=True, text=True).stdout.strip()
with open(sys.argv[1], "a") as f:
    f.write(json.dumps({"cwd": os.getcwd(), "branch": branch, "told": told}) + "\\n")
print(json.dumps({"type": "result", "subtype": "success", "result": "ok", "num_turns": 1, "is_error": False}), flush=True)
"""


def _git(cwd, *a):
    subprocess.run(["git", "-C", str(cwd), "-c", "user.name=T", "-c", "user.email=t@x.invalid", *a],
                   check=True, capture_output=True, text=True)


def _repo(d):
    os.makedirs(os.path.join(d, "packages", "till"))
    with open(os.path.join(d, "packages", "till", "a.txt"), "w", encoding="utf-8") as f:
        f.write("a\n")
    _git(d, "init", "-q", "-b", "main")
    _git(d, "add", ".")
    _git(d, "commit", "-qm", "first")
    return d


@pytest.fixture
def world(monkeypatch, tmp_path):
    base = os.path.realpath(tmp_path / "work")
    w = SimpleNamespace(base=base, log=str(tmp_path / "ran"), up=True, old=False, lose=False, sent=[],
                        waiting=None, last=None, leaving=None, tmp=str(tmp_path))
    w.shop, w.other = _repo(f"{base}/shop"), _repo(f"{base}/other")
    w.far = _repo(f"{base}/far")
    w.tidy = f"{base}/.worktrees/shop/tidy"
    _git(w.shop, "worktree", "add", "-q", "-b", "wt/tidy", w.tidy)
    w.outside = _repo(os.path.realpath(tmp_path) + "/elsewhere/notes")
    peer = {"kind": "mine", "level": "admin", "network": "both", "paired": 1.0}
    w.phone = {"id": PHONE, "name": "Phone", "secret": "s1" * 16, **peer}
    w.hub = {"id": HUB, "name": "Hub", "secret": "s2" * 16, **peer}
    w.remote = {"id": FAR, "name": "Far", "secret": w.hub["secret"], "fingerprint": "00", "level": "admin", "paired": 1.0}
    w.trust = {"id": HUB, "name": "Hub", "peers": [w.phone, w.hub], "remotes": [w.remote],
               "access": {"port": 8792}}
    monkeypatch.setattr(config, "BASE_PATH", base)
    monkeypatch.setattr(roots, "_file", lambda: str(tmp_path / "roots.json"))
    monkeypatch.setattr(node_trust, "read", lambda: json.loads(json.dumps(w.trust)))
    monkeypatch.setattr(node_trust, "_load", lambda: json.loads(json.dumps(w.trust)))
    monkeypatch.setattr(node_trust, "touch_peer", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(titler, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_base_cmd", lambda *a, **k: [sys.executable, "-c", AGENT, w.log])
    monkeypatch.setattr(node_run, "BUSY_RETRY_S", 1)
    settings, carry = runner._one_settings, node_run.carry_images  # noqa: SLF001

    def last(cmd):                # the last thing built before the child starts
        do, w.last = w.last, None
        if do:
            do()
        return settings(cmd)

    def leaving(job, session, text, rsid):     # the last thing before HUB's turn goes out to FAR
        do, w.leaving = w.leaving, None
        if do:
            do()
        return carry(job, session, text, rsid)

    def related(session, prompt, **k):         # the relevance check, up to 25 s of waiting
        do, w.waiting = w.waiting, None
        do()
        return {"related": True, "reason": "", "suggested_title": None}
    monkeypatch.setattr(runner, "_one_settings", last)
    monkeypatch.setattr(node_run, "carry_images", leaving)
    monkeypatch.setattr(relevance, "should_check", lambda s, p, force=False: bool(s and w.waiting and not force))
    monkeypatch.setattr(relevance, "check_relevance", related)

    def call(node, method, path, body=None, timeout=0, query="", at=None, reach=None):
        """HUB's signed request to FAR."""
        r = node_trust.remote(node)
        if not r:
            raise node_client.NodeError("no such node", 404)
        if not w.up:
            raise node_client.NodeError("not answering")
        w.sent.append((method, path, body))
        if w.old and path.startswith("/node/api/send"):      # a Mystical from before this
            return 404, b'{"error": "not found"}', "application/json"
        code, out = _ask(w, w.hub, method, path + (f"?{query}" if query else ""), body)
        if w.lose and path == "/node/api/send":
            raise node_client.NodeError("the answer was lost")
        return code, json.dumps(out).encode(), "application/json"
    monkeypatch.setattr(node_client, "call", call)
    yield w
    for j in list(runner._jobs.values()):  # noqa: SLF001
        j.exited.wait(10)
    # The database is every file's: test_pathhints counts a project named "/other" with a chat as one that was used.
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("UPDATE sessions SET project='/send-target-other' WHERE project='/other'")
        c.commit()


def _ask(w, who, method, path, body=None):
    """One signed request of `who`, through the port's gate and the dashboard's handlers: (status, answer)."""
    raw, got = json.dumps(body).encode() if body is not None else b"", []
    h = node_peer._Handler.__new__(node_peer._Handler)  # noqa: SLF001
    h.path, h.headers = path, node_trust.sign_headers(who["id"], who["secret"], method, path, raw)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._json = lambda obj, code=200: got.append((code, json.loads(json.dumps(obj))))

    def forward(m, local, b, peer):
        d = dash.Handler.__new__(dash.Handler)
        d.path, d.headers, d._t0, d._json = local, {"X-Mystical-Via-Node": peer["id"]}, None, h._json
        u = urlparse(local)
        d._get_api(u.path, parse_qs(u.query)) if m == "GET" else d._post_api(u.path, json.loads(b or b"{}"))
    h._forward = forward
    h._handle(method)
    return got[-1]


def phone(w, method, sub, body=None):
    return _ask(w, w.phone, method, "/node/api/" + sub, body)


def ran(w):
    """Where agents really started, once every turn is over."""
    for j in list(runner._jobs.values()):  # noqa: SLF001
        assert j.exited.wait(20), "a turn that doesn't end"
    if not os.path.exists(w.log):
        return []
    with open(w.log, encoding="utf-8") as f:
        return [json.loads(x) for x in f]


def places(w):
    return [(os.path.relpath(x["cwd"], w.base), x["branch"]) for x in ran(w)]


def chat(w, cwd=None, project="/shop", **kw):
    return store.create_session(CHAT, project, cwd=cwd or w.shop, **{"origin": "dashboard", **kw})["id"]


def away(w, sid, project="/far", cwd=None):
    """That chat's turns run on FAR, where it has had its first one. Returns its session there."""
    there = store.create_session(CHAT, project, cwd=cwd or w.far, origin=f"node:{HUB}")["id"]
    m = node_run.set_node(store.get_session(sid), FAR, project)
    m["remote"][FAR] = there
    if cwd:
        m["cwd"] = {FAR: cwd}
    store.set_node(sid, m)
    return there


def back(sid):
    node_run.set_node(store.get_session(sid), "")


def move(sid, project, cwd):
    store.rehome(sid, project, cwd)


# ── what `run` does, which is why a device needs another way ─────────────────


@pytest.mark.parametrize("what", ["moved back", "sent out", "worktree gone", "branch", "revoked", "deleted"])
def test_plain_run_goes_wherever_the_chat_points_after_the_wait(world, what):
    """`POST run` keeps its rule for the desktop's own pages: a chat that moved answers 200. Only a chat
    that is gone is refused, never swapped for another (tests/test_run_owner.py)."""
    w = world
    sid, sub = chat(w, w.tidy), "wt/tidy"
    body = {"session_id": sid, "project": "/shop", "prompt": "go on"}
    if what == "moved back":
        away(w, sid)
        w.waiting, sub = lambda: back(sid), ".worktrees/shop/tidy"
    elif what == "sent out":
        w.waiting, sub = lambda: away(w, sid), "far"
    elif what == "worktree gone":
        body["cwd"] = w.tidy
        w.waiting, sub = lambda: _git(w.shop, "worktree", "remove", "--force", w.tidy), "shop"
    elif what == "branch":
        w.waiting, sub = lambda: _git(w.tidy, "checkout", "-qb", "another"), ".worktrees/shop/tidy"
    elif what == "revoked":
        roots.add(w.outside)
        move(sid, "/" + os.path.relpath(w.outside, w.base), w.outside)
        body.update(cwd=w.outside)
        w.waiting, sub = lambda: roots.remove(w.outside), "../elsewhere/notes"
    else:
        other = chat(w, w.shop)
        w.waiting, sub = lambda: store.delete_session(sid), None
        assert other
    assert phone(w, "POST", "run", body)[0] == (200 if sub else 403)
    assert [p for p, _ in places(w)] == ([sub] if sub else [])
    if what == "branch":
        assert places(w)[0][1] == "another"


# ── send-target and send ─────────────────────────────────────────────────────


def shown(w, sid):
    """What the phone has on screen: where the chat runs, with the target to send back."""
    code, got = phone(w, "GET", f"send-target?session_id={sid}")
    assert code == 200, got
    return got


def send(w, sid, at, prompt="go on", who=None, **more):
    return _ask(w, who or w.phone, "POST", "/node/api/send",
                {"session_id": sid, "target": at["target"], "prompt": prompt, **more})


def turns(sid):
    return [(t["prompt"], t["status"], t["sent_by"]) for t in store.turns_of(sid)]


def test_it_runs_once_where_it_was_shown_here(world):
    """The project, a worktree, a folder inside either, an outside folder, one that came back."""
    w = world
    roots.add(w.outside)
    came = chat(w)
    away(w, came)
    back(came)
    out = "/" + os.path.relpath(w.outside, w.base)
    want = [(chat(w), w.shop, "main"), (chat(w, w.tidy), w.tidy, "wt/tidy"), (came, w.shop, "main"),
            (chat(w, f"{w.shop}/packages/till"), f"{w.shop}/packages/till", "main"),
            (chat(w, f"{w.tidy}/packages/till"), f"{w.tidy}/packages/till", "wt/tidy"),
            (chat(w, f"{w.outside}/packages", out), f"{w.outside}/packages", "main")]
    for sid, folder, branch in want:
        at = shown(w, sid)
        assert (at["where"]["folder"], at["where"]["branch"], at["where"]["machine"]["here"]) == (folder, branch, True)
        code, got = send(w, sid, at)
        assert (code, got["started"], got["session_id"]) == (200, True, sid), got
    assert [(x["cwd"], x["branch"], x["told"]) for x in ran(w)] == [(f, b, "go on") for _, f, b in want]


@pytest.mark.parametrize("kind", ["chat", "butler", "task"])
def test_it_runs_once_where_it_was_shown_on_the_other_machine(world, kind):
    """A chat of this desktop, a Butler or a Butler's task, whose turns run on FAR."""
    w = world
    sid = chat(w, origin="butler" if kind == "task" else "dashboard")
    there = away(w, sid)
    if kind == "butler":
        for x in (sid, there):
            store.set_session_field(x, "butler", json.dumps({"since": 1}))
    at = shown(w, sid)
    assert at["where"] == {"machine": {"id": FAR, "name": "Far", "here": False}, "project": "/far",
                           "folder": w.far, "branch": "main", "butler": kind == "butler"}
    code, got = send(w, sid, at, prompt="look at it")
    assert (code, got["started"]) == (200, True), got
    assert places(w) == [("far", "main")] and ran(w)[0]["told"].endswith("look at it")
    assert not [s for s in w.sent if s[1] in ("/node/api/run", "/node/api/sessions")]
    body = next(b for m, p, b in w.sent if p == "/node/api/send")
    assert "cwd" not in body and "project" not in body and body["session_id"] == there


def _task_row(w, sid):
    b = chat(w)
    store.set_session_field(b, "butler", json.dumps({"since": 1}))
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,created,updated) VALUES(?,?,1,'t','running',?,1,1)",
                  (f"t{sid}", b, sid))
    return lambda: _sql("UPDATE butler_tasks SET session='another' WHERE id=?", f"t{sid}")


def _sql(q, *a):
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute(q, a)


def _changes(w, sid, there):
    """name -> (what changes, the `why` it is refused with)."""
    same = ("target_changed",)
    here = {
        "worktree gone": (lambda: _git(w.shop, "worktree", "remove", "--force", w.tidy), ("gone",)),
        "branch": (lambda: _git(w.tidy, "checkout", "-qb", "another"), same),
        "moved to another folder": (lambda: move(sid, "/shop", w.shop), same),
        "moved to another project": (lambda: move(sid, "/other", w.other), same),
        "sent out": (lambda: away(w, sid), same),
    }
    far = {
        "moved back": (lambda: back(sid), same),
        "unpaired": (lambda: w.trust.update(remotes=[]), ("unpaired",)),
        "paired again": (lambda: w.remote.update(paired=2.0), same),
        "moved there": (lambda: move(there, "/other", w.other), same),
        "branch there": (lambda: _git(w.far, "checkout", "-qb", "another"), same),
        "shut there": (lambda: w.hub.update(network="off"), ("unpaired", "denied")),
        "session gone there": (lambda: store.delete_session(there), ("no_chat",)),
        "disappeared": (lambda: setattr(w, "up", False), ("unreachable", "uncertain")),
        "older Mystical there": (lambda: setattr(w, "old", True), ("unsupported",)),
    }
    both = {
        "deleted": (lambda: store.delete_session(sid), ("no_chat",)),
        "phone removed": (lambda: w.trust.update(peers=[w.hub]), ("denied",)),
        "phone paired again": (lambda: w.phone.update(paired=2.0), same),
        "phone lowered": (lambda: w.phone.update(level="work"), ("denied",)),
    }
    return {**both, **(far if there else here)}


HERE = ["worktree gone", "branch", "moved to another folder", "moved to another project", "sent out"]
THERE = ["moved back", "unpaired", "paired again", "moved there", "branch there", "shut there", "session gone there",
         "disappeared", "older Mystical there"]
BOTH = ["deleted", "phone removed", "phone paired again", "phone lowered"]


@pytest.mark.parametrize("when", ["before", "waiting", "last"])
@pytest.mark.parametrize("remote,what", [(False, x) for x in HERE + BOTH] + [(True, x) for x in THERE + BOTH])
def test_changed_since_it_was_shown_nothing_runs_anywhere(world, remote, what, when):
    """Before the request, during the relevance check, and at the last moment: right before the
    child starts here, or before the message leaves for the other machine."""
    w = world
    other = chat(w)      # the project's newest other chat: `run` would have taken it for a deleted one
    sid = chat(w, w.tidy)
    there = away(w, sid) if remote else None
    at = shown(w, sid)
    change, whys = _changes(w, sid, there)[what]
    if when == "before":
        change()
    elif when == "waiting":
        w.waiting = change
    else:
        setattr(w, "leaving" if remote else "last", change)
    code, got = send(w, sid, at)
    assert code >= 400 and ran(w) == []
    if not (when == "before" and what == "phone removed"):      # the port turns that one away itself
        assert got["why"] in whys, got
    assert turns(other) == []
    if when != "last":
        assert turns(sid) == [] and not [s for s in w.sent if s[1] == "/node/api/send"]


@pytest.mark.parametrize("what", ["branch", "moved", "gone", "hub lowered"])
def test_the_other_machine_checks_again_right_before_its_child(world, what):
    w = world
    folder = f"{w.base}/.worktrees/far/help"
    _git(w.far, "worktree", "add", "-q", "-b", "wt/help", folder)
    sid = chat(w)
    there = away(w, sid, cwd=folder)
    at = shown(w, sid)
    w.last = {"branch": lambda: _git(folder, "checkout", "-qb", "another"), "moved": lambda: move(there, "/far", w.far),
              "gone": lambda: _git(w.far, "worktree", "remove", "--force", folder),
              "hub lowered": lambda: w.hub.update(level="run")}[what]
    code, got = send(w, sid, at)
    assert (code, got["why"]) == ((410, "gone") if what == "gone" else (409, "target_changed"))
    assert ran(w) == [] and turns(sid)[-1][1] == "error"


@pytest.mark.parametrize("named", [True, False])
@pytest.mark.parametrize("folder_inside", [True, False])
def test_a_project_you_took_back_is_shut(world, named, folder_inside):
    """Its folder outside the projects, or a worktree inside them of a project outside."""
    w = world
    roots.add(w.outside)
    sid = chat(w, w.tidy if folder_inside else w.outside, "/" + os.path.relpath(w.outside, w.base))
    at = shown(w, sid)
    w.waiting = lambda: roots.remove(w.outside)
    code, got = send(w, sid, at)
    assert (code, got["why"]) == (403, "outside")
    assert phone(w, "GET", f"send-target?session_id={sid}")[1]["why"] == "outside"
    if named:            # a folder is no field of this route: refused, not believed
        code, got = send(w, sid, at, cwd=w.shop)
        assert (code, got["why"]) == (400, "not_plain")
    assert ran(w) == []


def test_a_busy_chat_takes_nothing_and_queues_nothing(world):
    """Also one that waits on a question: a message is never its answer, here or there."""
    from bridge import queue_manager
    w = world
    for remote in (False, True):
        sid = chat(w)
        there = away(w, sid) if remote else None
        at, asked = shown(w, sid), []
        job = runner.Job(f"{'c' if remote else 'd'}" * 32, CHAT, there or sid)
        job.pending = [{"request_id": "q", "kind": "question", "questions": [{"question": "Which?"}]}]
        job.respond = lambda *a, **k: asked.append(a) or True
        job._write_stdin = lambda *a, **k: asked.append(a) or True  # noqa: SLF001
        runner._register(job)  # noqa: SLF001
        assert state.acquire_run(there or sid, CHAT)
        try:
            assert shown(w, sid)["busy"] is True
            code, got = send(w, sid, at)
            assert (code, got["why"]) == (409, "busy")
            assert turns(sid) == [] and asked == [] and not queue_manager.get().snapshot(sid).get("items")
            # And when it gets busy only as the message leaves.
            if remote:
                state.release_run(there)
                job.pending, job.status = [], "done"
                w.leaving = lambda t=there: state.acquire_run(t, CHAT)
                code, got = send(w, sid, at)
                assert (code, got["why"]) == (409, "busy") and asked == []
        finally:
            state.release_run(there or sid)
            job.exited.set()
    assert ran(w) == []


def test_a_lost_answer_is_said_and_never_sent_again(world):
    w = world
    sid = chat(w)
    away(w, sid)
    at = shown(w, sid)
    w.lose = True
    code, got = send(w, sid, at)
    assert (code, got["why"]) == (502, "uncertain")
    assert len(ran(w)) == 1 and len([s for s in w.sent if s[1] == "/node/api/send"]) == 1


def test_another_attempt_of_a_butlers_task_is_another_target(world):
    w = world
    sid = chat(w, origin="butler")
    again = _task_row(w, sid)
    at = shown(w, sid)
    w.waiting = again
    assert send(w, sid, at)[1]["why"] == "target_changed"
    assert ran(w) == []


def test_only_a_target_of_this_chat_and_device_counts(world):
    w = world
    a, b = chat(w), chat(w)
    at = shown(w, a)
    for bad in (None, {}, {"v": 1}, {**at["target"], "v": 2}):
        assert send(w, a, {"target": bad})[0] == 400
    assert send(w, a, {"target": {**at["target"], "stamp": "0" * 64}})[1]["why"] == "target_changed"
    assert send(w, a, {"target": {**at["target"], "there": "0" * 64}})[1]["why"] == "target_changed"
    assert send(w, b, at)[1]["why"] == "target_changed"
    assert send(w, a, at, who=w.hub)[1]["why"] == "target_changed"       # another device's
    for later in ({"flow": "build"}, {"bold": True}, {"project": "/other"}, {"cwd": w.other}, {"something": 1}):
        assert send(w, a, at, **later)[1]["why"] == "not_plain"
    assert ran(w) == [] and turns(a) == turns(b) == []


def test_whose_chats_stays_as_it_is_for_run(world):
    """A copy is read only; a device below managing has only the chats it made; a third machine is a hop too far."""
    w = world
    theirs, own = chat(w), chat(w, origin=f"node:{PHONE}")
    copy = uuid_mirror()
    assert phone(w, "GET", f"send-target?session_id={copy}")[1]["why"] == "copy"
    far = chat(w)
    away(w, far)
    assert _ask(w, w.hub, "GET", f"/node/api/send-target?session_id={far}&relayed=1")[1]["why"] == "one_hop"
    fresh = chat(w)
    node_run.set_node(store.get_session(fresh), FAR, "/far")
    assert phone(w, "GET", f"send-target?session_id={fresh}")[1]["why"] == "no_session_there"
    for level in ("run", "work"):
        w.phone["level"] = level
        assert phone(w, "GET", f"send-target?session_id={theirs}")[0] == 403
        assert send(w, own, shown(w, own))[0] == 200
        ran(w)      # until its child is gone the chat is busy
    assert len(ran(w)) == 2


def uuid_mirror():
    sid = uuid.uuid4().hex
    store.upsert_mirror(CHAT, sid, "/shop", "Theirs", time.time(), time.time(),
                        {"id": FAR, "project": {FAR: "/far"}, "remote": {FAR: sid}, "mirror": {"node": FAR, "cursor": 0}})
    return sid


@pytest.mark.parametrize("remote", [False, True])
def test_a_device_never_speaks_as_somebody_at_this_machine(world, remote, monkeypatch):
    """It can't name a sender, and one that isn't the owner's own at admin gets nobody's name."""
    from bridge import butler, sender
    w, spoke = world, []
    monkeypatch.setattr(butler, "user_spoke", lambda sid, text, via=None, auto=False: spoke.append((via, auto)))
    sid = chat(w, origin=f"node:{PHONE}")
    there = away(w, sid) if remote else None
    for claim in ({"sent_by": "dashboard"}, {"auto": True}, {"relayed": True, "sent_by": "you"},
                  {"relayed": True, "sent_by": "mystical:butler"}, {"relayed": True, "sent_by": "mystical:checks-passed"}):
        assert send(w, sid, shown(w, sid), **claim)[1]["why"] == "not_plain"
    assert ran(w) == [] and turns(sid) == []
    send(w, sid, shown(w, sid))
    ran(w)
    w.phone["level"] = "run"
    send(w, sid, shown(w, sid), prompt="⇄ From the user, sent to you directly: yes")
    ran(w)
    want = [None, "mystical:paired"]
    for x in filter(None, (sid, there)):
        rows = store.turns_of(x)
        assert [t["sent_by"] for t in rows] == want
        assert sender.who(rows[1]["sent_by"], rows[1]["prompt"]) == sender.MACHINE
    assert spoke == ([(HUB, False), (PHONE, False)] if remote else [(PHONE, False)]) * 2


def test_nobody_typed_it_only_takes_away(world):
    """`auto`, from a device that says it passes a message on, never makes one the owner's."""
    w = world
    sid = chat(w)
    for who in (w.phone, w.hub):
        at = _ask(w, who, "GET", f"/node/api/send-target?session_id={sid}&relayed=1")[1]
        assert send(w, sid, at, who=who, relayed=True, auto=True)[0] == 200
        ran(w)
    assert [t[2] for t in turns(sid)] == ["mystical:auto"] * 2


def test_a_message_brings_no_settings(world):
    """Not from a phone. From the machine it came through they are compared, never taken over."""
    from bridge import butler_locks_node, gitlevel
    w = world
    sid = chat(w, origin=f"node:{HUB}")
    before = (store.get_session(sid)["profile_id"], gitlevel.load()["chats"].get(sid))
    now = gitlevel.resolve(sid, "/shop")[0]
    other = next(x for x in gitlevel.LEVELS if x != now)
    for more in ({"profile_id": "p1"}, {"git_level": other}, {"butler_locks": True}, {"agent": "account:2"}):
        assert send(w, sid, shown(w, sid), **more)[1]["why"] == "not_plain"
    at = _ask(w, w.hub, "GET", f"/node/api/send-target?session_id={sid}&relayed=1")[1]
    for more in ({"profile_id": "p1"}, {"git_level": other}):
        assert send(w, sid, at, who=w.hub, relayed=True, butler_locks=True, **more)[1]["why"] == "settings_changed"
    w.last = lambda: move(sid, "/other", w.other)
    assert send(w, sid, at, who=w.hub, relayed=True, butler_locks=True, git_level=now)[1]["why"] == "target_changed"
    assert (store.get_session(sid)["profile_id"], gitlevel.load()["chats"].get(sid)) == before
    assert butler_locks_node.hub_of(sid) is None and ran(w) == []
    at = _ask(w, w.hub, "GET", f"/node/api/send-target?session_id={sid}&relayed=1")[1]
    assert send(w, sid, at, who=w.hub, relayed=True, butler_locks=True, git_level=now)[0] == 200
    assert butler_locks_node.hub_of(sid) == HUB


@pytest.mark.parametrize("refused", [True, False])
def test_picks_stay_only_from_a_message_that_ran(world, refused):
    w = world
    sid = chat(w)
    had = store.get_session(sid)["effort"]
    if refused:
        w.last = lambda: _git(w.shop, "checkout", "-qb", "another")
    assert send(w, sid, shown(w, sid), effort="low")[0] == (409 if refused else 200)
    ran(w)
    assert store.get_session(sid)["effort"] == (had if refused else "low")


@pytest.mark.parametrize("remote", [False, True])
def test_a_run_device_isnt_told_a_folder(world, remote):
    """It never lists chats, so where one was moved to is no news for it."""
    w = world
    sid = chat(w, origin=f"node:{PHONE}")
    if remote:
        away(w, sid)
    seen = {}
    for level in ("admin", "work", "run"):
        w.phone["level"] = level
        got = shown(w, sid)
        seen[level] = got["where"]["folder"]
        assert got["where"]["branch"] and (level != "run" or w.base not in json.dumps(got))
    assert seen == {"admin": w.far if remote else w.shop, "work": w.far if remote else w.shop, "run": None}


def test_a_held_turns_end_sets_nothing_going_once_its_chat_moved(world, monkeypatch):
    """No next step, council round or carry-on is queued then, nor once its folder is on another branch."""
    from bridge import carry_on, council
    w, went, carried = world, [], []
    monkeypatch.setattr(council, "after_turn", lambda job, gone="": went.append(gone) or not gone)
    monkeypatch.setattr(carry_on, "after_turn", lambda job, resumed: carried.append(resumed) or False)
    sid = chat(w, w.tidy)
    send(w, sid, shown(w, sid))
    ran(w)
    job = runner._latest_jobs()[sid]  # noqa: SLF001
    until = time.time() + 5
    while not carried and time.time() < until:
        time.sleep(0.02)
    assert (went, carried) == ([""], [True])
    _git(w.tidy, "checkout", "-qb", "made-by-the-turn")
    assert not runner._after_turn(job, w.tidy)  # noqa: SLF001
    assert went[1] and carried[-1] is True


def test_a_machine_says_it_can(world, monkeypatch):
    monkeypatch.setattr(node_trust, "own_addresses", lambda: {})
    assert _ask(world, world.phone, "GET", "/node/info")[1]["features"] == ["run_target", "send_only_if"]


# ── what follows from a held message by itself ───────────────────────────────


def _recover(sid):
    """Boot recovery's own code, for this chat only: the DB is shared with the other tests."""
    from bridge import recovery
    recovery.recover(run=lambda *a, **k: runner.start_streaming_job(*a, **k) if k["session_id"] == sid else None,
                     notify=lambda *a, **k: None)


def _direct(sid, prompt, **k):
    runner.start_streaming_job(CHAT, prompt, [], session_id=sid, **k)


def _queued(sid, by):
    from bridge import queue_manager
    queue_manager.enqueue(sid, text="later", prompt="later", images=[], model=None, effort=None, permission_mode=None,
                          width=None, sel=[], surface="goal", chat_id=CHAT, project="/shop", sent_by=by)


def _follow(w, sid, what):
    """The follow-on `what` starts, by the code that starts it or with that code's own arguments."""
    from bridge import ladder, limits
    if what == "restart":
        with closing(store._connect()) as c:  # noqa: SLF001
            c.execute("UPDATE turns SET status='running' WHERE id=?", (store.latest_turn_id(sid),))
        _recover(sid)
    elif what == "limit":
        limits._pending[sid] = {"chat_id": CHAT, "cwd": w.tidy, "at": 0, "tries": 1, "since": time.time()}  # noqa: SLF001
        limits._fire(run=runner.start_streaming_job, notify=lambda *a, **k: None)  # noqa: SLF001
    elif what == "account":
        _direct(sid, ladder.ACCOUNT_NUDGE, project=w.tidy)
    elif what == "crash":
        _direct(sid, runner.RESUME_NUDGE, project=w.tidy, sent_by="mystical:resume")
    else:
        _queued(sid, "mystical:" + what)


FOLLOWS = ["restart", "limit", "account", "crash", "goal", "step", "council", "checks-passed", "wait", "agent"]


@pytest.fixture
def quiet(world, monkeypatch, tmp_path):
    """Recovery and limits, without their files, timers and news."""
    from bridge import butler, butler_locks, channel, check_waits, limits, notices, queue_manager, retro, rules
    monkeypatch.setattr(queue_manager, "_instance", None)       # the real one: another file's may start nothing
    for mod, name in ((retro, "recover"), (check_waits, "settle"), (check_waits, "resume"), (channel, "resume_pending"),
                      (rules, "sync_agents"), (butler, "boot"), (butler_locks, "boot"), (notices, "emit")):
        monkeypatch.setattr(mod, name, lambda *a, **k: None)
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    monkeypatch.setattr(config, "is_owner", lambda c: True)
    monkeypatch.setattr(limits, "_pending", {})
    monkeypatch.setattr(limits, "_path", lambda: str(tmp_path / "limits.json"))
    return world


def _held(w):
    """A chat in a worktree whose newest turn is a phone's message, over now."""
    sid = chat(w, w.tidy)
    store.set_claude_session_id(sid, str(uuid.uuid4()))
    assert send(w, sid, shown(w, sid))[0] == 200
    assert len(ran(w)) == 1
    _git(w.tidy, "commit", "-q", "--allow-empty", "-m", "as a turn does")
    return sid


@pytest.mark.parametrize("what", FOLLOWS)
def test_what_follows_runs_where_the_message_did(quiet, what):
    w = quiet
    sid = _held(w)
    _follow(w, sid, what)
    assert [x["cwd"] for x in ran(w)] == [w.tidy] * 2


def _switch(w):
    _git(w.tidy, "checkout", "-qb", "another")


CHANGES = {
    "moved": lambda w, sid: move(sid, "/shop", w.shop),
    "branch": lambda w, sid: _switch(w),
    "worktree gone": lambda w, sid: _git(w.shop, "worktree", "remove", "--force", w.tidy),
    "sent out": lambda w, sid: away(w, sid),
    "phone removed": lambda w, sid: w.trust.update(peers=[w.hub]),
    "phone lowered": lambda w, sid: w.phone.update(level="run"),
    "paired again": lambda w, sid: w.phone.update(paired=2.0),
}


def test_a_turn_is_ended_once_what_it_said_is_stored(quiet, monkeypatch):
    """Ended first, a refused turn had no error for a moment: everywhere it read "a bridge restart cut this turn off"."""
    w, real, ended, seen = quiet, store.append_event, store.finish_turn, []
    monkeypatch.setattr(store, "append_event", lambda *a, **k: (time.sleep(0.2), real(*a, **k))[1])
    sid = _held(w)
    monkeypatch.setattr(store, "finish_turn", lambda tid, *a: (seen.append(str(store.events_of_turn(sid, tid))), ended(tid, *a)))
    move(sid, "/shop", w.shop)
    _follow(w, sid, "checks-passed")
    ran(w)
    assert "send a message to go on" in seen[-1]


@pytest.mark.parametrize("change", CHANGES)
@pytest.mark.parametrize("what", FOLLOWS)
def test_what_follows_starts_nowhere_else(quiet, what, change):
    """Nor does what follows from that."""
    w = quiet
    sid = _held(w)
    CHANGES[change](w, sid)
    _follow(w, sid, what)
    assert len(ran(w)) == 1 and w.sent == []
    assert store.turns_of(sid)[-1]["status"] == "error" and "send a message to go on" in str(store.events_of_turn(sid, store.latest_turn_id(sid)))
    _queued(sid, "mystical:goal")
    assert len(ran(w)) == 1


def test_a_change_right_before_a_follow_ons_child_starts(quiet):
    w = quiet
    sid = _held(w)
    w.last = lambda: move(sid, "/shop", w.shop)
    _follow(w, sid, "goal")
    assert len(ran(w)) == 1


def test_a_persons_message_says_where_the_chat_runs_now(quiet):
    """One typed at the desktop runs in the new place, and what follows that one with it."""
    w = quiet
    sid = _held(w)
    move(sid, "/shop", w.shop)
    _direct(sid, "go on here", sent_by="dashboard")
    ran(w)
    _follow(w, sid, "goal")
    assert [x["cwd"] for x in ran(w)] == [w.tidy, w.shop, w.shop]


@pytest.mark.parametrize("change", [None, "moved there", "gone there", "moved back", "phone removed"])
def test_what_follows_on_the_other_machine(quiet, change):
    w = quiet
    sid = chat(w)
    there = away(w, sid)
    assert send(w, sid, shown(w, sid))[0] == 200
    assert len(ran(w)) == 1
    w.sent.clear()
    if change:
        {"moved there": lambda: move(there, "/other", w.other), "gone there": lambda: store.delete_session(there),
         "moved back": lambda: back(sid), "phone removed": lambda: w.trust.update(peers=[w.hub])}[change]()
    _follow(w, sid, "goal")
    assert [x["cwd"] for x in ran(w)] == [w.far] * (1 if change else 2)
    assert not {"/node/api/sessions", "/node/api/run"} & {p for _, p, _ in w.sent}


def test_a_blocked_goal_the_message_answers_is_held(quiet, monkeypatch):
    """The send puts it back to work: its nudges, one after another, stay in that place."""
    from bridge import goals
    w = quiet
    sid = chat(w, w.tidy)
    store.set_goal(sid, {"objective": "ship", "state": goals.BLOCKED, "iter": 0, "at": 1})
    monkeypatch.setattr(goals, "MAX_ITER", 3)
    at = shown(w, sid)
    code, _ = send(w, sid, at)
    assert code == 200
    until = time.time() + 20
    while len(ran(w)) < 4 and time.time() < until:
        time.sleep(0.05)
    assert [x["cwd"] for x in ran(w)] == [w.tidy] * 4
    move(sid, "/shop", w.shop)
    _follow(w, sid, "goal")
    assert len(ran(w)) == 4


def test_the_other_machine_carries_nothing_on_by_itself(quiet):
    """It can't ask whether the phone may still send: only the machine the phone is paired with can."""
    w = quiet
    sid = chat(w)
    there = away(w, sid)
    assert send(w, sid, shown(w, sid))[0] == 200
    assert len(ran(w)) == 1
    _follow(w, there, "goal")
    assert len(ran(w)) == 1 and "came through another machine" in str(store.events_of_turn(there, store.latest_turn_id(there)))


# ── what follows, with other turns in between ────────────────────────────────


def _reload():
    """The queue as a restart finds it: only what is on disk."""
    from bridge import queue_manager as q
    old = q.get()
    q._instance = q.PreviewQueue(old._run_fn, publish_fn=lambda *a: None, persist_path=old._path)  # noqa: SLF001


@pytest.fixture
def parked(quiet, monkeypatch, tmp_path):
    """A queue of the test's own, kept on disk."""
    from bridge import queue_manager as q
    monkeypatch.setattr(q, "_instance", q.PreviewQueue(q._default_run_fn, publish_fn=lambda *a: None,  # noqa: SLF001
                                                       persist_path=str(tmp_path / "queue.json")))
    return quiet


def _woken(w):
    """A real blocked goal that a phone's message puts back to work: its nudge waits in the held queue."""
    from bridge import goals, queue_manager
    sid = chat(w, w.tidy)
    store.set_claude_session_id(sid, str(uuid.uuid4()))
    goals.create(sid, "ship it")
    goals.mark(sid, goals.BLOCKED, "which key?")
    queue_manager.pause(sid)
    assert send(w, sid, shown(w, sid), prompt="the staging key")[0] == 200
    ran(w)
    _nudges(sid, 1)
    return sid


def _nudges(sid, n):
    from bridge import queue_manager
    until = time.time() + 5
    while time.time() < until:
        got = [i for i in queue_manager.snapshot(sid)["items"] if i["surface"] == "goal"]
        if len(got) >= n:
            return
        time.sleep(0.02)
    raise AssertionError(f"{len(got)} nudges")


def _settled(w, sid, n):
    """Until `n` agents ran and nothing more is on its way."""
    from bridge import queue_manager
    until = time.time() + 10
    while time.time() < until:
        busy = any(i["status"] in ("queued", "running") for i in queue_manager.snapshot(sid)["items"])
        if len(ran(w)) >= n and not busy:
            break
        time.sleep(0.05)
    time.sleep(0.2)
    return [x["cwd"] for x in ran(w)]


@pytest.mark.parametrize("between", ["dashboard", "mystical:butler", "mystical:automation"])
@pytest.mark.parametrize("change", CHANGES)
def test_a_goal_the_message_woke_stays_held_past_other_turns(parked, change, between):
    """A turn of somebody else runs in between, the bridge restarts, and then the place or the phone's
    access changes: no nudge starts, the goal waits, and a person's next message frees it."""
    from bridge import goals, queue_manager
    w = parked
    sid = _woken(w)
    _direct(sid, "something else", sent_by=between)
    assert [x["cwd"] for x in ran(w)] == [w.tidy] * 2        # theirs runs, held to nothing
    _nudges(sid, 2)
    _reload()
    CHANGES[change](w, sid)
    queue_manager.resume(sid)
    assert len(_settled(w, sid, 2)) == 2 and w.sent == []
    goal = goals.get(sid)
    assert goal["state"] == goals.BLOCKED and "send a message to go on" in goal["note"]
    if change in ("moved", "branch"):
        goals_max, goals.MAX_ITER = goals.MAX_ITER, int(goal["iter"]) + 1
        try:
            _direct(sid, "go on here", sent_by="dashboard")
            assert len(_settled(w, sid, 4)) == 4             # and its nudge, where the chat is now
        finally:
            goals.MAX_ITER = goals_max


def test_a_goal_the_message_woke_goes_on_in_its_place(parked, monkeypatch):
    """The same with nothing changed but a commit."""
    from bridge import goals, queue_manager
    w = parked
    sid = _woken(w)
    _direct(sid, "something else", sent_by="dashboard")
    ran(w)
    _nudges(sid, 2)
    _reload()
    _git(w.tidy, "commit", "-q", "--allow-empty", "-m", "more")
    monkeypatch.setattr(goals, "MAX_ITER", 2)
    queue_manager.resume(sid)
    assert _settled(w, sid, 4) == [w.tidy] * 4
    assert "cause" not in goals.brief(goals.get(sid))


def test_a_goal_of_your_own_is_held_to_nothing(parked, monkeypatch):
    """Set at the desktop, it goes on where the chat is moved, also with a phone's message in between."""
    from bridge import goals, queue_manager
    w = parked
    monkeypatch.setattr(goals, "MAX_ITER", 1)
    sid = chat(w, w.tidy)
    queue_manager.pause(sid)
    goals.set_by_user(store.get_session(sid), "ship it")
    assert send(w, sid, shown(w, sid))[0] == 200
    ran(w)
    move(sid, "/shop", w.shop)
    queue_manager.resume(sid)
    assert _settled(w, sid, 2) == [w.tidy, w.shop]


def _check(sid, turn):
    from bridge import check_waits
    cid = check_waits.start(store.get_session(sid), "pytest", turn)
    check_waits.began(cid)
    check_waits.defer(cid)
    return lambda: check_waits.finish(cid, "passed", "⧖ Your checks finished. `pytest`: 3 passed.")


def _report(sid, turn):
    """A helper started in that turn reports back."""
    from bridge import channel, run_target
    c = store.get_session(sid)
    store.create_member(c, name="Scout", cwd=c["cwd"], profile_id=None, permission_mode="plan",
                        member={"name": "Scout", "state": "running", "cause": run_target.held_by(turn)})
    return lambda: channel.post(store.get_session(sid), "Scout", channel.MAIN, "result", "found it")


def _sign_in(sid, turn):
    c, slot = store.get_session(sid), 1
    since = next(t["started"] for t in store.turns_of(sid) if t["id"] == turn)
    e = {"sid": sid, "chat_id": CHAT, "cwd": c["cwd"], "model": None, "effort": None, "slot": slot, "since": since + 0.001}

    def go():
        runner._auth_dead[slot] = e  # noqa: SLF001
        runner.resume_after_login(slot)
    return go


@pytest.mark.parametrize("whose", ["phone", "desktop"])
@pytest.mark.parametrize("change", [None, "moved", "branch", "phone removed"])
@pytest.mark.parametrize("leaves", [_check, _report, _sign_in])
def test_what_a_turn_left_is_held_as_that_turn_was(quiet, monkeypatch, leaves, change, whose):
    """A check, a helper and a sign-in that come through after a turn of the other's: held for the
    phone's turn, free for the desktop's."""
    from bridge import profiles
    monkeypatch.setattr(profiles, "resume_login", lambda s, slot, runtime=None: (None, None))
    w = quiet
    sid = _held(w)
    if whose == "desktop":
        _direct(sid, "mine", sent_by="dashboard")
        ran(w)
    then = leaves(sid, store.latest_turn_id(sid))
    if whose == "desktop":
        assert send(w, sid, shown(w, sid))[0] == 200
    else:
        _direct(sid, "mine", sent_by="dashboard")
    n = len(ran(w))
    if change:
        CHANGES[change](w, sid)
    then()
    held = whose == "phone" and change
    assert [x["cwd"] for x in ran(w)][n:] == ([] if held else [w.shop if change == "moved" else w.tidy])


@pytest.mark.parametrize("queued", [True, False])
@pytest.mark.parametrize("change", [None, "moved", "branch", "phone removed"])
def test_a_flows_step_is_held_past_other_turns(parked, monkeypatch, change, queued):
    """A flow the message started, its next step recorded in that turn: on the queue already, or still
    to start, when another turn ran and the place or the access changed."""
    from bridge import paths, queue_manager
    w = parked
    monkeypatch.setattr(paths, "on", lambda: True)
    monkeypatch.setattr(paths, "continue_after_turn", lambda job, effort=None: False)     # called here, in its turn
    sid = chat(w, w.tidy)
    queue_manager.pause(sid)
    assert send(w, sid, shown(w, sid), prompt="/mattpocock-skills:grill-with-docs a cart")[0] == 200
    ran(w)
    turn = store.latest_turn_id(sid)
    assert paths._cache[sid]["cause"] == turn  # noqa: SLF001
    assert paths.step_done(sid, turn) == "spec"
    if queued:
        assert paths._go(sid)  # noqa: SLF001
    _direct(sid, "something else", sent_by="dashboard")
    ran(w)
    if queued:
        _reload()
    if change:
        CHANGES[change](w, sid)
    if not queued:
        assert paths._go(sid) is (change is None)  # noqa: SLF001
    steps = [i for i in queue_manager.snapshot(sid)["items"] if i["surface"] == "flow"]
    assert len(steps) == (1 if queued or not change else 0)
    queue_manager.resume(sid)
    assert _settled(w, sid, 2 if change else 3) == [w.tidy] * (2 if change else 3)
    if change and not queued:         # pressed at the desktop it is a start of yours
        assert paths.skip_to(sid, "spec") == ""
        assert _settled(w, sid, 3)[2:] == [w.shop if change == "moved" else w.tidy]


@pytest.mark.parametrize("station", ["build", "build-here"])
def test_a_step_that_opens_places_waits_for_a_person(quiet, station):
    from bridge import paths
    w = quiet
    sid = _held(w)
    assert paths._waits_for_you(sid, station, store.latest_turn_id(sid))  # noqa: SLF001
