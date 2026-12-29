"""A paired device's exact Retro that had to wait behind a busy turn starts where it was sent to and for
who sent it, or not at all, and says which (bridge/retro_hold.py). The routes, the queue, the store and the
start of a turn are the real ones; test_retro_retry's fixtures block everything with an effect and put a
stand-in where the agent would start. Checkouts are a hand-made `.git`: no git runs here."""

import json
import os
import shutil
import threading
from contextlib import closing

import pytest

from bridge import config, retro, runner, state, store, toolsets
from tests.test_butler_reply_access import CHAT, FAR, LIMITED, PEERS, board, call, card, put, w  # noqa: F401
from tests.test_retro_exact import draft, named, seen, send, started, told as _told  # noqa: F401
from tests.test_retro_pictures import A, B, add
from tests.test_retro_retry import q, retry, row, runs, sealed  # noqa: F401 — fixtures too

PHONE = "owner-phone"
REAL_RUN = runner._run_streaming      # before the fixtures put their stand-in there


def folder(name="tidy", branch="main"):
    d = os.path.join(config.BASE_PATH, name)
    while name == "tidy" and os.path.exists(d):
        d += "-2"
    os.makedirs(os.path.join(d, ".git"))
    head(d, branch)
    return d


def head(d, branch):
    with open(os.path.join(d, ".git", "HEAD"), "w", encoding="utf-8") as f:
        f.write(f"ref: refs/heads/{branch}\n")


def other_turn(q, sid):
    """A turn of the Butler's own that takes no message: what the Retro waits behind."""
    q.q.enqueue(sid, text="first", prompt="first", images=[], model=None, effort=None, permission_mode=None, width=0,
                sel=[], surface="dashboard", chat_id=CHAT, project=config.BASE_PATH + "/shop")
    q.wait(1)


def waiting(q, pictures=2, via=PHONE, busy=True, origin="dashboard", **kw):
    """A Butler in a checkout, in a turn, and its Retro (a card, a decision, words, two pictures) sent."""
    b = board(origin, card())
    b.dir = folder()
    put(b.s["id"], "cwd", b.dir)
    b.s = store.get_session(b.s["id"])
    started(b)
    if busy:
        other_turn(q, b.s["id"])
    draft(b, 0, picks=[0], state="answered")
    draft(b, 1, picks=[1], state="answered")
    draft(b, 2, reply="the blue one")
    if pictures:
        add(b, 1), add(b, 2, B)
    b.via, b.body = via, named(b, via, **kw)
    b.got, code = send(b.body, via)
    assert code == 200, b.got
    b.item = row(q, b)["id"]
    if busy:
        assert row(q, b)["status"] == "queued" and len(q.starts) == 1
    return b


def again(b):
    got, code = send(b.body, b.via)
    assert code == 200 and got["again"] is True
    return got


# ── what may happen to it while it waits ─────────────────────────────────────

def _folder(b, w):  # noqa: F811
    put(b.s["id"], "cwd", folder("other"))


def _machine(b, w):  # noqa: F811
    put(b.s["id"], "node", json.dumps({"id": FAR, "project": {FAR: "/shop"}, "remote": {FAR: "far-butler"}}))


def _gone(b, w):  # noqa: F811
    shutil.rmtree(b.dir)            # the project's own folder is still there: what a turn falls back to


def _made_again(b, w):  # noqa: F811
    os.rename(b.dir, b.dir + ".old")
    assert folder() == b.dir


def _branch(b, w):  # noqa: F811
    head(b.dir, "wt/other")


def _removed(b, w):  # noqa: F811
    w.peers(PEERS[1:])


def _paired_again(b, w):  # noqa: F811
    w.peers([{**PEERS[0], "paired": 2.0}, *PEERS[1:]])


def _to_run(b, w):  # noqa: F811
    w.peers([{**PEERS[0], "level": "run"}, *PEERS[1:]])


def _guest(b, w):  # noqa: F811
    w.peers([{**PEERS[0], "kind": "guest"}, *PEERS[1:]])


def _shut_out(b, w):  # noqa: F811
    w.peers([{**PEERS[0], "network": "off"}, *PEERS[1:]])


def _former(b, w):  # noqa: F811
    store.set_session_field(b.s["id"], "butler", None)


def _no_record(b, w):  # noqa: F811
    with closing(store._connect()) as c:
        c.execute("DELETE FROM retros WHERE id=?", (b.body["retro"],))


def _words(b, w):  # noqa: F811
    with closing(store._connect()) as c:
        got = json.loads(c.execute("SELECT result FROM retros WHERE id=?", (b.body["retro"],)).fetchone()["result"])
        got["receipt"]["sent"] += " and more"
        c.execute("UPDATE retros SET result=? WHERE id=?", (json.dumps(got), b.body["retro"]))


MOVES = [(_folder, "folder"), (_gone, "folder"), (_made_again, "folder"), (_machine, "another machine"), (_branch, "branch"),
         (_removed, "device"), (_paired_again, "device"), (_to_run, "device"), (_guest, "device"), (_shut_out, "device"),
         (_former, "Butler"), (_no_record, "record"), (_words, "text")]
IDS = [m.__name__[1:] for m, _ in MOVES]


@pytest.mark.parametrize("restart", [False, True], ids=["", "restart"])
@pytest.mark.parametrize("pictures", [0, 2], ids=["text", "pictures"])
@pytest.mark.parametrize("move,word", MOVES, ids=IDS)
def test_what_changed_while_it_waited_stops_it(move, word, pictures, restart, q, w):  # noqa: F811
    b = waiting(q, pictures)
    move(b, w)
    if restart:
        job = q.starts[0][0]
        state.release_run(b.s["id"]), runner._jobs.pop(job.id)
        store.finish_turn(job.id, "interrupted", None, 1)
        q.boot()
        q.q._q[b.s["id"]]["items"] = q.q._q[b.s["id"]]["items"][1:]      # the other prompt isn't what this is about
        q.q._cut.clear()
        q.q.kick()
    else:
        q.end("done")
    q.wait(1)                       # nothing more started
    it = row(q, b)
    assert it["status"] == "failed" and word in it["error"], it
    assert config.BASE_PATH not in it["error"]
    assert not state.is_running(b.s["id"])
    assert any(it["error"] == n["body"] for n in store.list_notices(0, 50) if n["subject"] == b.s["id"])
    # The review's own effects were done once and stay; the queue goes on.
    assert len(b.job.wrote) == 1 and len(retro.decisions(b.s["id"])) == 1
    if move not in (_machine, _gone):
        q.q.enqueue(b.s["id"], text="next", prompt="next", images=[], model=None, effort=None, permission_mode=None,
                    width=0, sel=[], surface="dashboard", chat_id=CHAT, project=config.BASE_PATH + "/shop")
        assert q.wait(2)[1] == "next"


def test_a_picture_changed_or_gone_stops_it_and_none_is_left_out(q):
    for off in (os.remove, lambda p: open(p, "wb").close()):
        b = waiting(q)
        n = len(q.starts)
        off(q.q._q[b.s["id"]]["items"][-1].images[0])
        q.end("done")
        assert row(q, b)["status"] == "failed" and "picture" in row(q, b)["error"]
        assert len(q.wait(n)) == 4 and again(b)["delivery"]["state"] == "failed"
        q.starts.clear()


# ── what may go ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize("change", ["nothing", "commit", "restart", "other device", "title"])
@pytest.mark.parametrize("pictures", [0, 2], ids=["text", "pictures"])
def test_it_starts_once_where_it_was_sent_to(pictures, change, q, w):  # noqa: F811
    b = waiting(q, pictures)
    if change == "commit":
        os.makedirs(os.path.join(b.dir, ".git", "refs", "heads"))
        for f in ("refs/heads/main", "index", "COMMIT_EDITMSG"):
            with open(os.path.join(b.dir, ".git", f), "w", encoding="utf-8") as fh:
                fh.write("c" * 40)
        head(b.dir, "main")
    elif change == "other device":
        w.peers([{**PEERS[0], "name": "renamed", "last": 9.0}])
    elif change == "title":
        put(b.s["id"], "title", "Another name")
    if change == "restart":
        job = q.starts[0][0]
        state.release_run(b.s["id"]), runner._jobs.pop(job.id)
        store.finish_turn(job.id, "done", None, 1)
        q.q._q[b.s["id"]]["items"][0].status = "done"
        q.q._save()
        q.boot()
        q.q.kick()
    else:
        q.end("done")
    job, prompt, got, _ = q.wait(2)
    assert got == ([A, B] if pictures else []) and prompt == b.got["sent"] and row(q, b)["status"] == "running"
    assert job.hold.folder == os.path.realpath(b.dir) and job.id.startswith(b.body["retro"])
    q.end("done")
    q.q.kick()
    q.wait(2)
    assert len(b.job.wrote) == 1 and len(retro.decisions(b.s["id"])) == 1


def test_a_device_with_a_butler_of_its_own_and_this_machines_own_screen(q, w):  # noqa: F811
    b = waiting(q, 0, "run-phone", origin="node:run-phone")
    q.end("done")
    assert q.wait(2)[1] == b.got["sent"]
    q.end("done")
    q.starts.clear()
    # Sent from this machine: held to nothing, as ever, also when it names the exact Retro.
    b = waiting(q, 2, None)
    assert "delivery" not in b.got and b.got["told"]
    _folder(b, w), w.peers([])
    q.end("done")
    assert q.wait(2)[2] == [A, B] and "delivery" not in again(b)


# ── how far it got, each time it is asked ────────────────────────────────────

def test_the_receipt_follows_it_from_waiting_to_the_end(q, w):  # noqa: F811
    b = waiting(q)
    assert b.got["delivery"]["state"] == "waiting" and b.got["told"] is False and b.got["outcome"] == "waiting"
    assert b.got["missed"] == b.got["unsure"] == [] and len(b.got["cards"]) == 1
    assert again(b) == {**b.got, "again": True} and seen(b)["retro"]["delivery"] == b.got["delivery"]
    for via in LIMITED:
        assert "delivery" not in (seen(b, via)["retro"] if call("GET", f"/local/butler/retro?session={b.s['id']}", via=via)[1] == 200
                                  else {})
    q.end("done")
    job = q.wait(2)[0]
    assert again(b)["delivery"]["state"] == "starting" and again(b)["told"]
    job.hold.mark("delivered")
    got = again(b)
    assert got["delivery"] == {"state": "delivered", "why": ""} and got["told"] and got["outcome"] == "sent"
    q.end("error")
    assert again(b)["delivery"]["state"] == "delivered", "what became of its turn is the chat's to say"


def test_a_refusal_after_the_receipt_is_on_the_next_one(q, w):  # noqa: F811
    b = waiting(q)
    _branch(b, w)
    q.end("done")
    q.wait(1)
    got = again(b)
    assert got["delivery"] == {"state": "failed", "why": row(q, b)["error"]} == seen(b)["retro"]["delivery"]
    assert got["told"] is False and got["outcome"] == "not_sent" and got["missed"] == got["unsure"] == []
    assert got["cards"] == b.got["cards"], "what the cards got stands"


def test_what_nobody_can_tell_is_unsure(q):
    b = waiting(q)
    q.end("done")
    job = q.wait(2)[0]
    store.finish_turn(job.id, "interrupted", None, 1)
    got = again(b)
    assert got["delivery"]["state"] == "unsure" and "Look at its chat" in got["delivery"]["why"]
    b = waiting(q, busy=False) if q.starts.clear() is None else None
    q.q._q.pop(b.s["id"])
    store.finish_turn(q.starts[0][0].id, "done", None, 1)
    assert again(b)["delivery"]["state"] == "delivered"


def test_taken_out_of_the_queue_is_not_sent_and_it_cant_be_moved(q):
    b = waiting(q)
    other = store.create_session(CHAT, "/shop", cwd=config.BASE_PATH + "/shop")["id"]
    assert "move" not in row(q, b)["can"]
    got, code = call("POST", "/local/queue/move", {"session_id": b.s["id"], "item_id": b.item, "to": other})
    assert (code, got["why"]) == (409, "held") and not q.q.snapshot(other)["items"]
    assert call("POST", "/local/queue/remove", {"session_id": b.s["id"], "item_id": b.item})[1] == 200
    assert again(b)["delivery"]["state"] == "failed" and "taken out" in again(b)["delivery"]["why"]


# ── accepting it, and the ways in beside the queue's own start ───────────────

@pytest.mark.parametrize("bad", ["gone", "unreadable"])
def test_a_place_that_cant_be_told_refuses_it_before_anything(bad, q):
    b = board("dashboard", card())
    b.dir = folder()
    put(b.s["id"], "cwd", b.dir)
    started(b)
    draft(b, 0, picks=[0], state="answered")
    body = named(b)
    shutil.rmtree(b.dir) if bad == "gone" else head(b.dir, ".invalid")
    got, code = send(body)
    assert (code, got["code"]) == (409, "place") and "Nothing was sent" in got["error"] and b.dir not in got["error"]
    assert not b.job.wrote and retro.latest(b.s["id"])["state"] == "ready"
    assert not q.starts and not q.q.snapshot(b.s["id"])["items"]


@pytest.mark.parametrize("busy", [False, True])
def test_one_another_machine_passed_on_goes_at_once_or_not_at_all(busy, q):
    b = waiting(q, busy=False, last=True) if not busy else None
    if not busy:
        return q.wait(1)
    b = board("dashboard", card())
    started(b)
    other_turn(q, b.s["id"])
    draft(b, 1, picks=[1], state="answered")
    b.body, b.via = named(b, last=True), PHONE
    got, code = send(b.body)
    assert code == 200 and got["told"] is False and got["delivery"]["state"] == "failed"
    assert "another machine" in got["delivery"]["why"] and row(q, b)["status"] == "failed"
    q.end("done")
    q.wait(1)


@pytest.mark.parametrize("where", ["here", "moved into a tree", "elsewhere"])
def test_it_joins_a_running_turn_only_in_its_own_folder(where, q):
    b = board("dashboard", card())
    b.dir = folder()
    put(b.s["id"], "cwd", b.dir)
    started(b)
    other_turn(q, b.s["id"])
    job, wrote = q.starts[0][0], []
    job.proc, job._write_stdin = object(), lambda o: wrote.append(o) or True
    job.cwd = b.dir if where != "elsewhere" else config.BASE_PATH + "/shop"
    job.work_cwd = config.BASE_PATH + "/shop" if where == "moved into a tree" else None
    draft(b, 1, picks=[1], state="answered")
    add(b, 1)
    b.body, b.via = named(b), PHONE
    got, code = send(b.body)
    assert code == 200 and len(wrote) == (where == "here")
    assert got["delivery"]["state"] == ("delivered" if where == "here" else "waiting")
    q.end("done")
    q.wait(1 if where == "here" else 2)


def test_retry_from_a_device_is_held_and_from_this_machine_is_its_own_say(q, w):  # noqa: F811
    b = waiting(q, 0)
    _branch(b, w)
    q.end("done")
    got, code = retry(b, PHONE)
    assert code == 409 and "branch" in got["error"]
    head(b.dir, "main")
    assert retry(b, PHONE)[1] == 200
    job = q.wait(2)[0]
    assert job.hold and again(b)["delivery"]["state"] == "starting"
    q.end("error")
    _branch(b, w), w.peers([])
    assert retry(b)[1] == 200 and q.wait(3)[0].hold is None
    w.peers(PEERS)
    assert again(b)["delivery"]["state"] == "unsure"


# ── right before the agent's process ─────────────────────────────────────────

@pytest.mark.parametrize("late", [None, _branch, _removed, _gone], ids=["same", "branch", "removed", "gone"])
def test_the_last_look_is_right_before_the_process_starts(late, q, w, monkeypatch):  # noqa: F811
    spawned, wrote = [], []

    class Pipe:
        closed = False

        def write(self, line):
            wrote.append(json.loads(line))

        def flush(self):
            pass

        def close(self):
            self.closed = True

    class Child:
        pid, returncode = 0, 0

        def __init__(self, cmd, cwd=None, **kw):
            if cmd[0] != "agent":
                raise FileNotFoundError(cmd[0])
            spawned.append(cwd)
            self.stdin, self.stderr = Pipe(), iter(())
            self.stdout = iter([json.dumps({"type": "result", "subtype": "success", "result": "ok", "num_turns": 1}) + "\n"])

        def poll(self):
            return 0

        def wait(self, timeout=None):
            return 0

        def kill(self):
            pass
        terminate = kill
    b = waiting(q)
    settings, over = runner._one_settings, threading.Event()

    def last(cmd):
        if late:
            late(b, w)
        return settings(cmd)
    monkeypatch.setattr(toolsets, "ready", lambda: True)
    store.set_disabled_tools(b.s["id"], [])
    monkeypatch.setattr(runner, "_one_settings", last)
    monkeypatch.setattr(runner.subprocess, "Popen", Child)
    monkeypatch.setattr(runner, "_base_cmd", lambda *a, **k: ["agent"])
    monkeypatch.setattr(runner, "_after_turn", lambda *a, **k: over.set() or False)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "_graph_refresh_after_turn", lambda *a: None)
    monkeypatch.setattr(runner, "_run_streaming", REAL_RUN)
    q.end("done")
    assert over.wait(10)
    # First, as an app that asks sees it.
    d = again(b)["delivery"] if late is not _removed else retro.retro_hold.delivery(b.body["retro"])
    if late is None:
        assert spawned == [b.dir] and "the blue one" in json.dumps(wrote[0]) and d["state"] == "delivered"
    else:
        assert not spawned and not wrote and d["state"] == "failed" and d["why"] == row(q, b)["error"]
        assert row(q, b)["status"] == "failed" and not state.is_running(b.s["id"])
