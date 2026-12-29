"""Who may answer a Butler task's card through the node port, and exactly which card
(bridge/butler_replies.py, bridge/cardbind.py). Everything here is invented: the devices, the chats
and the cards. The handlers and jobs are the real ones; only a job's write to its agent is a spy."""

import importlib
import json
import threading
import uuid
from contextlib import closing
from types import SimpleNamespace
from urllib.parse import parse_qs

import pytest

from bridge import (butler, butler_replies, cardbind, config, experimental, multi_api, node_client, node_peer, node_run, node_trust,
                    runner, store)
from bridge.dashboard import server as dash

CHAT = config.DASH_CHAT_ID
ME, FAR = "a" * 32, "b" * 32
PEERS = [
    {"id": "owner-phone", "name": "p1", "level": "admin", "kind": "mine"},
    {"id": "work-phone", "name": "p2", "level": "work", "kind": "mine"},
    {"id": "run-phone", "name": "p3", "level": "run", "kind": "mine"},
    {"id": "guest-admin", "name": "p4", "level": "admin", "kind": "guest"},
    {"id": "guest-run", "name": "p5", "level": "run", "kind": "guest"},
]
LIMITED = ["work-phone", "run-phone", "guest-admin", "never-paired"]


@pytest.fixture(autouse=True)
def w(monkeypatch, tmp_path):
    store.init()
    d = tmp_path / "state"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    experimental.set_enabled(True)
    (tmp_path / "base" / "shop").mkdir(parents=True)
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path / "base"))
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(butler, "pump", lambda b: 0)
    monkeypatch.setattr(butler, "_publish", lambda b: None)
    monkeypatch.setattr(runner, "bridge_status", lambda chat: {})
    out = SimpleNamespace(far=[], file=d / "nodes.json")

    def peers(rows):
        out.file.write_text(json.dumps({
            "id": ME, "name": "gondor", "access": {"who": "invited", "telegram": False, "port": 9123, "reach": "lan"},
            "policy": {"v": node_trust.POLICY, "reach": "lan"},
            "peers": [{"network": "lan", "secret": "s", "paired": 1.0, **p} for p in rows],
            "remotes": [{"id": FAR, "name": "arda", "host": "192.0.2.1", "port": 1, "level": "admin", "secret": "s"}]}))
    out.peers = peers
    peers(PEERS)

    def api(*a, **k):
        raise AssertionError("nothing here may reach another machine")
    monkeypatch.setattr(node_client, "api", api)
    yield out
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_tasks")
        c.commit()


def card(rid="cx-1", **kw):
    return {"request_id": rid, "kind": "permission", "tool_name": "Bash", "summary": "make check",
            "input": {"command": "make check"}, "at": 1.0, **kw}


def ask(rid="q-1", header="Env"):
    return {"request_id": rid, "kind": "question", "at": 1.0,
            "questions": [{"question": "Which?", "header": header, "options": [{"label": "one"}, {"label": "two"}]}]}


def put(sid, col, value):
    """A column no route sets by hand."""
    with closing(store._connect()) as c:
        c.execute(f"UPDATE sessions SET {col}=? WHERE id=?", (value, sid))
        c.commit()


def job_for(sid, *cards, cls=None, **kw):
    j = (cls or runner.Job)(uuid.uuid4().hex, CHAT, sid, **kw)
    j.pending, j.wrote = list(cards), []
    j._write_stdin = lambda o: j.wrote.append(o) or True
    runner._jobs[j.id] = j
    return j


def board(origin="dashboard", *cards, **row):
    """A Butler with one running task, whose turn waits on `cards`."""
    s = store.create_session(CHAT, "/shop", origin=origin, cwd=config.BASE_PATH + "/shop")
    store.set_session_field(s["id"], "butler", json.dumps({"since": 1, "by": "you"}))
    s = store.get_session(s["id"])
    t = butler.add(s, [{"title": "Check it", "brief": "b"}])[0]
    kid = store.create_session(CHAT, "/shop", origin="butler")
    butler._set(t["id"], session=kid["id"], state="running")
    return SimpleNamespace(s=s, t=butler.task(t["id"]), kid=kid["id"], job=job_for(kid["id"], *(cards or [card()])))


def call(method, path, body=None, via=None):
    out = []
    h = dash.Handler.__new__(dash.Handler)
    h.headers, h._t0 = ({"X-Mystical-Via-Node": via} if via else {}), None
    h._json = lambda d, code=200: out.append((d, code))
    path, _, q = path.partition("?")
    h._get_api(path, parse_qs(q)) if method == "GET" else h._post_api(path, body)
    (d, code), = out
    return json.loads(json.dumps(d)), code


# ── the defect: a board reply asked less than the same answer to the job ─────

@pytest.mark.parametrize("via", LIMITED)
def test_a_device_that_cant_answer_the_job_cant_answer_its_card_on_the_board(via):
    b = board()
    direct = call("POST", f"/local/run/{b.job.id}/respond", {"request_id": "cx-1", "behavior": "allow"}, via)
    assert direct[1] == 404
    said = call("POST", "/local/butler/respond", {"session_id": b.s["id"], "task": b.t["id"], "request_id": "cx-1"}, via)
    assert said[1] == 404 and not b.job.wrote and len(b.job.pending) == 1


@pytest.mark.parametrize("via", LIMITED)
@pytest.mark.parametrize("path,body", [("tell", {"text": "do it"}), ("retro/submit", {}), ("reply", {})])
def test_nor_by_another_way_to_the_same_card(via, path, body, monkeypatch):
    from bridge import retro
    monkeypatch.setattr(retro, "submit", lambda s: pytest.fail("submitted"))
    b = board("dashboard", ask())
    said = call("POST", f"/local/butler/{path}",
                {"session_id": b.s["id"], **body, **(exact(b) if path == "reply" else {"task": "1"})}, via)
    assert said[1] == 404 and not b.job.wrote and len(b.job.pending) == 1


def exact(b, **kw):
    """The body a client makes from the board it read."""
    c = b.job.pending[0]
    return {"session_id": b.s["id"], "butler": b.s["id"], "task": b.t["id"], "job_id": b.job.id,
            "request_id": c["request_id"], "kind": c["kind"], "reply": cardbind.of(b.job, c) or "x", "behavior": "allow",
            **({"answers": [{"header": "Env", "labels": ["one"]}]} if c["kind"] == "question" else {}), **kw}


def send(body, via="owner-phone"):
    return call("POST", "/local/butler/reply", body, via)


def cards(b, via=None):
    got, code = call("GET", f"/local/butler?session={b.s['id']}", via=via)
    assert code == 200
    return got["tasks"][0]["cards"]


# ── one valid reply, once ────────────────────────────────────────────────────

@pytest.mark.parametrize("via", [None, "owner-phone"])
@pytest.mark.parametrize("c", [card(), ask()], ids=["permission", "question"])
def test_the_owners_device_and_this_machine_answer_the_card_on_the_board_once(via, c):
    b = board("dashboard", c, ask("q-2", "Other"))
    shown = cards(b, via)[0]
    body = {"session_id": b.s["id"], "butler": b.s["id"], "task": b.t["id"], "behavior": "allow",
            **{k: shown[k] for k in ("job_id", "request_id", "kind", "reply")},
            **({"answers": [{"header": "Env", "labels": ["one"]}]} if c["kind"] == "question" else {})}
    assert send(body, via) == ({"ok": True}, 200)
    assert len(b.job.wrote) == 1 and b.job.wrote[0]["response"]["request_id"] == c["request_id"]
    assert send(body, via)[1] == 409
    assert len(b.job.wrote) == 1 and [p["request_id"] for p in b.job.pending] == ["q-2"]


@pytest.mark.parametrize("via,origin", [(None, "dashboard"), ("owner-phone", "dashboard"), ("run-phone", "node:run-phone")])
def test_the_older_board_reply_still_works_where_it_may(via, origin):
    b = board(origin)
    got = call("POST", "/local/butler/respond", {"session_id": b.s["id"], "task": b.t["id"], "request_id": "cx-1",
                                                 "behavior": "deny", "message": "no"}, via)
    assert got == ({"ok": True}, 200) and b.job.wrote[0]["response"]["response"]["message"] == "no"


def test_the_mini_app_answers_its_own_users_board_only():
    b = board()
    assert multi_api.post("butler/reply", exact(b), CHAT + 1)[1] == 404 and not b.job.wrote
    assert multi_api.post("butler/reply", exact(b), CHAT)[1] == 200 and len(b.job.wrote) == 1


def test_a_device_answers_the_tasks_of_the_butler_it_made_here_and_no_other():
    b = board("node:run-phone")
    assert "reply" in cards(b, "run-phone")[0]
    assert send(exact(b), "work-phone")[1] == 404 and not b.job.wrote
    assert send(exact(b), "run-phone")[1] == 200 and len(b.job.wrote) == 1
    # A task whose session is a chat of the owner's isn't one it started.
    b = board("node:run-phone")
    put(b.kid, "origin", "dashboard")
    assert send(exact(b), "run-phone")[1] == 404 and not b.job.wrote


def test_the_board_offers_a_reply_only_to_who_may_give_it():
    b = board()
    assert "reply" in cards(b)[0] and "reply" in cards(b, "owner-phone")[0]
    for via in LIMITED:
        assert "reply" not in cards(b, via)[0]
    assert "reply" not in cards(board("dashboard", card(kind="secret")))[0]


# ── not that card any more ───────────────────────────────────────────────────

@pytest.mark.parametrize("wrong", [
    {"butler": "other"}, {"task": "1"}, {"task": "other"}, {"job_id": "0" * 32}, {"request_id": "cx-2"},
    {"kind": "question", "answers": [{"header": "Env", "labels": ["one"]}]}, {"reply": "0" * 64}])
def test_any_part_that_doesnt_fit_refuses_it(wrong):
    b = board()
    assert send(exact(b, **wrong))[1] == 409
    assert not b.job.wrote and len(b.job.pending) == 1


@pytest.mark.parametrize("drop", ["butler", "task", "job_id", "request_id", "kind", "reply", "behavior"])
def test_nothing_is_guessed_for_a_reply_that_leaves_a_part_out(drop):
    b = board()
    body = exact(b)
    body.pop(drop)
    assert send(body)[1] == 400 and not b.job.wrote
    q = board("dashboard", ask())
    assert send(exact(q, answers=[]))[1] == send(exact(q, behavior="deny"))[1] == 400 and not q.job.wrote


def test_a_reused_request_id_a_new_turn_and_a_new_attempt_are_other_cards():
    b = board()
    old = exact(b)
    b.job.pending = [card(summary="make deploy", input={"command": "make deploy"})]     # same id, same turn
    assert send(old)[1] == 409
    # Its next turn, asking the very same thing under the same id.
    b.job.status = "done"
    nxt = job_for(b.kid, card())
    assert send(old)[1] == 409 and not nxt.wrote
    # The task tried again in another session, the first one's turn still up.
    b.job.status, b.job.pending = "running", [card()]
    runner._jobs.pop(nxt.id)
    butler._set(b.t["id"], session=store.create_session(CHAT, "/shop", origin="butler")["id"])
    assert send(old)[1] == 409
    butler._set(b.t["id"], session=b.kid, state="cancelled")
    assert send(old)[1] == 409 and not b.job.wrote
    # What changes while a card waits isn't what it asks.
    butler._set(b.t["id"], state="running")
    b.job.pending = [card(at=9.0, explain={"state": "ready"})]
    assert send(old)[1] == 200


def test_a_card_swapped_between_the_look_and_the_answer_is_refused():
    b = board()
    body, take = exact(b), b.job.respond

    def late(rid, **kw):
        b.job.pending = [card(input={"command": "make other"})]
        return take(rid, **kw)
    b.job.respond = late
    assert send(body)[1] == 409 and not b.job.wrote


def test_another_butlers_task_and_a_former_butler_are_refused():
    a, b = board(), board()
    assert send(exact(a, task=b.t["id"], job_id=b.job.id))[1] == 409
    store.set_session_field(a.s["id"], "butler", None)
    assert send(exact(a))[1] == 409
    assert not a.job.wrote and not b.job.wrote


def test_a_grant_taken_back_after_the_board_was_read(w):
    b, own = board(), board("node:owner-phone")
    body = exact(b)
    for now in ({"level": "work"}, {"level": "run"}, {"network": "off"}, {"kind": "guest"}, None):
        w.peers([{**PEERS[0], **now}] if now else [])
        assert send(body)[1] == 404, now
    # A Butler the device made here doesn't outlive its pairing either.
    assert send(exact(own))[1] == 404
    w.peers(PEERS)
    assert not b.job.wrote and not own.job.wrote and send(body)[1] == 200


def test_a_grant_taken_back_during_the_reply_is_seen_before_the_card_is_taken(w, monkeypatch):
    b = board()
    real = butler._job_of
    monkeypatch.setattr(butler, "_job_of", lambda t: w.peers([]) or real(t))
    assert send(exact(b))[1] == 404 and not b.job.wrote


@pytest.mark.parametrize("now", [{"network": "off"}, {"level": "none"}, None])
def test_the_machine_that_runs_the_turn_reads_the_grant_again_too(w, now):
    """What a hub's answer comes in as there: the job's own reply, in a chat that hub made."""
    kid = store.create_session(CHAT, "/shop", origin="node:run-phone")
    job = job_for(kid["id"], card())
    body = {"request_id": "cx-1", "behavior": "allow", "reply": cardbind.of(job, job.pending[0])}
    w.peers([{**PEERS[2], **now}] if now else [])
    url = f"/local/run/{job.id}/respond"
    assert call("POST", url, body, "run-phone")[1] == 404 and not job.wrote
    w.peers(PEERS)
    assert call("POST", url, body, "work-phone")[1] == 404 and not job.wrote
    assert call("POST", url, body, "run-phone")[1] == 200 and len(job.wrote) == 1


def test_two_taps_at_once_are_one_answer():
    b = board()
    body, take, inside, go, first = exact(b), b.job.respond, threading.Event(), threading.Event(), []

    def slow(rid, **kw):
        inside.set()
        go.wait(5)
        return take(rid, **kw)
    b.job.respond = slow
    th = threading.Thread(target=lambda: first.append(send(body)))
    th.start()
    assert inside.wait(5)
    second = send(body)
    go.set()
    th.join(5)
    assert (first[0][1], second[1]) == (200, 409) and len(b.job.wrote) == 1


# ── the job's own reply, with the same name for the card ─────────────────────

def test_the_jobs_own_reply_checks_the_card_when_it_is_named():
    b = board()
    url = f"/local/run/{b.job.id}"
    shown = call("GET", url + "?cursor=0", via="owner-phone")[0]["pending"][0]
    assert shown["reply"] == cards(b)[0]["reply"]
    body = {"request_id": "cx-1", "reply": shown["reply"], "behavior": "allow"}
    b.job.pending = [card(input={"command": "make other"})]
    assert call("POST", url + "/respond", body, "owner-phone")[1] == 409 and not b.job.wrote
    b.job.pending = [card()]
    assert call("POST", url + "/respond", {**body, "behavior": None}, "owner-phone")[1] == 400
    assert call("POST", url + "/respond", body, "owner-phone")[1] == 200 and len(b.job.wrote) == 1


@pytest.mark.parametrize("name,extra", [
    ("acp", {"acp_rpc_id": 7, "options": [{"optionId": "y", "kind": "allow_once"}]}),
    ("codex_app", {"codex_rpc_id": 7, "codex_method": "item/commandExecution/requestApproval"})])
def test_an_acp_or_codex_card_is_checked_and_answered_as_the_one_checked(name, extra, monkeypatch):
    b = board()
    runner._jobs.pop(b.job.id)
    b.job = job_for(b.kid, card(**extra), cls=runner.AcpJob)
    said = []
    b.job.conn = SimpleNamespace(reply=lambda rid, d: said.append(rid))
    monkeypatch.setattr(runner.AcpJob, "driver", importlib.import_module(f"bridge.{name}"))
    assert not {"options", "codex_method"} & set(cards(b)[0])
    old = exact(b)
    b.job.pending = [card(**{**extra, "input": {"command": "make other"}})]
    assert send(old)[1] == 409 and not said
    b.job.pending = [card(**extra)]
    assert send(old)[1] == 200 and said == [7]


# ── more than one machine ────────────────────────────────────────────────────

def on_far(b, *there):
    """The task's turn runs on arda: its job here follows one there."""
    runner._jobs.pop(b.job.id)
    put(b.kid, "node", json.dumps({"id": FAR, "project": {FAR: "/shop"}, "remote": {FAR: "far-kid"}}))
    b.job = job_for(b.kid, *there, cls=node_run._job_class(), node=FAR)
    b.job.remote_job = "c" * 32
    return b


def test_a_task_on_a_paired_machine_is_answered_there_by_that_machines_own_name_for_the_card(monkeypatch):
    calls = []
    monkeypatch.setattr(node_client, "api", lambda node, method, path, body=None, **k: (
        calls.append((node, path, body)) if method == "POST" else None) or {})     # a board's reads aren't an answer
    b = on_far(board(), card(reply="its-own"))
    body = exact(b)
    assert cards(b, "owner-phone")[0]["reply"] == b.job.snapshot(0)["pending"][0]["reply"] == body["reply"] != "its-own"
    for via in LIMITED:
        assert send(body, via)[1] == 404
    # This machine was itself reached through another: not on to a third.
    assert send({**body, "last": True})[1] == 409 and not calls
    assert send(body)[1] == 200
    assert calls == [(FAR, f"/local/run/{'c' * 32}/respond",
                      {"request_id": "cx-1", "behavior": "allow", "reply": "its-own"})]
    assert send(body)[1] == 409 and len(calls) == 1
    # A device's own Butler gets no way on to a machine paired with this one.
    own = on_far(board("node:run-phone"), card(reply="its-own"))
    assert send(exact(own), "run-phone")[1] == 404 and len(calls) == 1


def test_a_task_on_a_machine_too_old_to_check_the_card_offers_no_exact_reply():
    b = on_far(board(), card())
    assert "reply" not in cards(b, "owner-phone")[0]
    assert send(exact(b))[1] == 409


def away(monkeypatch, answer=None):
    """A Butler of this machine's whose own turns run on arda, where it has another id."""
    s = store.create_session(CHAT, "/shop", origin="dashboard")
    store.set_session_field(s["id"], "butler", json.dumps({"since": 1, "by": "you"}))
    put(s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: "far-butler"}}))
    calls = []

    def api(node, method, path, body=None, timeout=0, query=""):
        calls.append((node, method, path, body))
        if isinstance(answer, Exception):
            raise answer
        return answer or {"ok": True}
    monkeypatch.setattr(node_client, "api", api)
    body = {"session_id": s["id"], "butler": "far-butler", "task": "t1", "job_id": "j1", "request_id": "cx-1",
            "kind": "permission", "reply": "r1", "behavior": "allow"}
    return s, body, calls


def test_a_butler_that_runs_on_a_paired_machine_is_answered_there_by_the_id_it_has_there(monkeypatch):
    s, body, calls = away(monkeypatch)
    for via in LIMITED:
        assert send(body, via)[1] == 404
    # The parent chat's id isn't the board's, nor is another's.
    for wrong in (s["id"], "elsewhere"):
        assert send({**body, "butler": wrong})[1] == 409
    assert not calls
    assert send({**body, "node": "x", "last": False}) == ({"ok": True}, 200)
    assert calls == [(FAR, "POST", "/local/butler/reply", {**body, "session_id": "far-butler", "last": True})]


@pytest.mark.parametrize("status", [403, 404, 409])
def test_that_machine_refusing_or_being_too_old_is_a_refusal_here(status, monkeypatch):
    _, body, calls = away(monkeypatch, node_client.NodeError("No such route.", status))
    assert send(body)[1] == status
    assert [c[2] for c in calls] == ["/local/butler/reply"], "never the older route after it"


def test_its_board_offers_no_reply_for_a_task_on_a_third_machine(monkeypatch):
    c = {"request_id": "cx-1", "kind": "permission", "reply": "r"}
    s, _, _ = away(monkeypatch, {"butler": {"id": "far-butler"}, "retro": None, "tasks": [
        {"id": "t1", "node": "", "cards": [c]}, {"id": "t2", "node": "d" * 32, "cards": [c]}]})

    def got(via):
        rows = call("GET", f"/local/butler?session={s['id']}", via=via)[0]["tasks"]
        return ["reply" in t["cards"][0] for t in rows]
    assert got("owner-phone") == [True, False] and got("work-phone") == [False, False]
    # At run it isn't read at all. Had it been, no card on it could be answered.
    assert call("GET", f"/local/butler?session={s['id']}", via="run-phone")[1] == 404
    shown = butler_replies.offered(node_client.api(FAR, "GET", ""), True, lambda child: dash._via_may_reply("run-phone", s, child))
    assert not any("reply" in t["cards"][0] for t in shown["tasks"]) and len(shown["tasks"]) == 2


def test_a_copy_of_another_machines_butler_is_read_only_to_a_device(monkeypatch):
    s, body, calls = away(monkeypatch)
    put(s["id"], "origin", f"mirror:{FAR}")
    for path in ("reply", "respond", "tell", "retro/submit"):
        got = call("POST", f"/local/butler/{path}", {**body, "butler": s["id"], "text": "x"}, "owner-phone")
        assert got[1] == 404, path
    assert not calls


def test_what_a_device_may_call_over_the_node_port():
    assert all(node_peer.allowed(lv, "POST", "butler/reply") for lv in ("run", "work", "admin"))
    assert not node_peer.allowed("none", "POST", "butler/reply") and not node_peer.allowed("run", "GET", "butler/reply")
