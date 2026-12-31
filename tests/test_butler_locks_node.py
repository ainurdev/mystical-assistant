"""A Butler's locks for a task on a paired machine (bridge/butler_locks_node.py): a real second bridge in
another process with its own DB, over the real TLS node port, and node_run's real turn on it. Only the
agent there is a stand-in: a job that stays up until told to end."""
import json
import os
import socket
import subprocess
import sys
import textwrap
import threading
import time
from types import SimpleNamespace

import pytest

from bridge import butler_locks as locks, butler_locks_node as relay, node_client, node_peer, node_run
from bridge import node_trust, runner, state, store
from tests.test_butler_locks import CHAT, later, until, w  # noqa: F401 — fixtures
from tests.test_spinoffs import world  # noqa: F401 — fixtures

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

_NODE = textwrap.dedent("""
    import json, subprocess, sys, threading, uuid
    answers, sys.stdout = sys.stdout, sys.stderr   # the bridge logs from its threads: never into an answer's line
    from bridge import butler_locks, butler_locks_node, check_waits, channel, experimental, gateway, gateway_tools, node_peer, node_trust, runner, store
    from bridge.dashboard import server
    node_trust.classify = lambda addr: "lan"   # the test is on loopback
    node_trust._address_toward = lambda target: None
    store.init()
    experimental._path = lambda: sys.argv[1]
    experimental._cache = None
    experimental.set_enabled(True)
    gateway_tools._MCP_S = 3
    channel._reach = lambda *a: True
    channel._journal = lambda *a: None
    jobs = {}
    def start(chat, prompt, paths, project, job_id=None, session_id=None, only_session=None, **kw):
        if only_session: only_session()
        j = runner.Job(job_id, chat, session_id)
        runner._register(j)
        jobs[session_id] = j
        return j
    runner.start_streaming_job = start
    server.start()
    node_trust.set_name("homelab")
    code = node_trust.open_pairing("lan")["code"]
    srv = node_peer._Server(("::", 0), node_trust.server_context())
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    out = threading.Lock()
    def say(d):
        with out:
            print(json.dumps(d), file=answers, flush=True)
    say({"port": srv.server_address[1], "code": code, "id": node_trust.node_id()})
    slots, toks = {}, {}
    def do(q):
        try:
            sid, op = q.get("sid"), q["op"]
            if op == "sids": r = list(jobs)
            elif op == "tools": r = [t["name"] for t in gateway.tools_for(store.get_session(sid))]
            elif op == "use":
                tok = toks.setdefault(sid, gateway.issue(sid))
                r = gateway.handle(tok, "tools/call", {"name": "use_lock", "arguments": q["args"]})[0]["content"][0]["text"]
            elif op == "end":
                jobs[sid].status = "done"; jobs[sid].exited.set(); r = True
            elif op == "check":
                s = butler_locks.check_slot(sid, q["key"], label="pytest")
                slots[q["key"]] = (s, s.launch(lambda: subprocess.Popen(["cat"], start_new_session=True, stdin=subprocess.PIPE,   # ends with this process
                                                                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)))
                r = s.enforced
            elif op == "finish":
                s, p = slots.pop(q["key"]); p.kill(); p.wait(); s.release(); r = True
            elif op == "cancel": r = butler_locks.cancel_check(q["key"])
            elif op == "run_checks":
                tok = toks.setdefault(sid, gateway.issue(sid))
                r = gateway.handle(tok, "tools/call", {"name": "run_checks", "arguments": {"command": q["cmd"], **q.get("more", {})}})[0]["content"][0]["text"]
            elif op == "checks": r = {k: [v["state"], v.get("held_up")] for k, v in check_waits._d["checks"].items()}
            elif op == "left":
                r = {"processes": [p.pid for p in list(gateway_tools._procs)],
                     "open": [k for k, v in list(check_waits._d["checks"].items()) if v["state"] in check_waits.OPEN]}
            elif op == "forget":        # what a restart of this machine leaves: the rows, none of the memory
                butler_locks_node._hubs.clear(); butler_locks_node._capped.clear(); butler_locks_node._loaded = False; r = True
            elif op == "helper":
                h = store.create_session(store.get_session(sid)["chat_id"], "/", cwd=q["cwd"])
                with store._connect() as c: c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (sid, h["id"]))
                r = h["id"]
            elif op == "cwd":
                with store._connect() as c: c.execute("UPDATE sessions SET cwd=? WHERE id=?", (q["cwd"], sid))
                r = True
            elif op == "fast": butler_locks_node.FETCH_S, butler_locks_node.UNREACHABLE_S = 1, 2; r = True
            elif op == "look_often": butler_locks.ROOM_S = 0.2; r = True
        except Exception as e:
            r = {"raised": type(e).__name__, "said": str(e)}
        say({"id": q["id"], "r": r})
    for line in sys.stdin:
        threading.Thread(target=do, args=(json.loads(line),), daemon=True).start()
""")


class Node:
    def __init__(self, tmp):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        os.makedirs(tmp / "node")
        env = {**os.environ, "BRIDGE_DB": str(tmp / "node" / "bridge.db"), "DASH_PORT": str(port), "PYTHONPATH": REPO,
               "DASH_TOKEN": "node-dash-token"}
        self.err = open(tmp / "node" / "err", "w+")
        self.p = subprocess.Popen([sys.executable, "-c", _NODE, str(tmp / "node" / "experimental.json")], env=env, text=True,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err, cwd=REPO)
        self.got, self.n = {}, 0
        line = self.p.stdout.readline()
        if not line:
            self.err.seek(0)
            pytest.fail("the node didn't start: " + self.err.read()[-2000:])
        self.__dict__.update(json.loads(line))
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.p.stdout:
            d = json.loads(line)
            self.got[d["id"]] = d["r"]

    def ask(self, op, sid=None, **kw):
        self.n += 1
        n = self.n
        self.p.stdin.write(json.dumps({"id": n, "op": op, "sid": sid, **kw}) + "\n")
        self.p.stdin.flush()
        until(lambda: n in self.got or self.p.poll() is not None, 60)
        return self.got.pop(n)      # KeyError: the node was killed meanwhile

    def use(self, sid, action, wait=0, name="tests", **kw):
        return self.ask("use", sid, args={"action": action, "name": name, "wait_seconds": wait, **kw})

    def close(self):
        self.p.kill()
        self.p.wait(5)
        for f in (self.p.stdin, self.p.stdout, self.err):
            f.close()


@pytest.fixture
def n(w, tmp_path, monkeypatch):  # noqa: F811
    """`homelab`, paired at the lowest level. n.task() is a task of the Butler with a live turn there."""
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(runner, "_announce_end", lambda *a: None)
    monkeypatch.setattr(runner, "steer", lambda *a, **k: True)
    for x in ("_jobs", "_old", "_seen", "_hubs", "_capped", "_calls"):
        monkeypatch.setattr(relay, x, {})
    monkeypatch.setattr(relay, "_watching", set())
    over = threading.Event()        # the watch of a node that is gone sleeps up to 30 s between two tries
    monkeypatch.setattr(relay, "time", SimpleNamespace(time=time.time, monotonic=time.monotonic, sleep=over.wait))
    node = Node(tmp_path)
    node_client.pair("127.0.0.1", node.port, node.code, "lan")

    def turn(a):
        assert state.acquire_run(a.sid, CHAT)
        a.job = node_run.start(CHAT, store.get_session(a.sid), "go", [], job_id=None, model=None, effort=None,
                               permission_mode=None, sent_by=None, sent_why=None)
        until(lambda: a.job.remote_job or a.job.exited.is_set(), 20)
        assert a.job.remote_job, a.job.error_msg
        a.there = a.job.remote_sid
        return a

    def task():
        a = w.agent(turn=False, node=node.id)
        node_run.set_node(a.s, node.id, "/")
        return turn(a)
    node.task, node.turn = task, turn
    yield node
    node.close()
    for j in list(runner._jobs.values()):
        if getattr(j, "node", None):
            j.stop_asked = True
            j.exited.wait(10)
    over.set()                      # `w` waits for the threads: a turn's end and the watch outlive `exited`


def _held():
    return [r["session"] for r in locks._rows("butler NOT LIKE '@%' AND state='held'")]


def test_tasks_here_and_there_share_one_limit(w, n):  # noqa: F811
    here, there = w.agent(), n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    assert "use_lock" in n.ask("tools", there.there) and "butler_locks" not in n.ask("tools", there.there)
    assert here.use("acquire", "tests").startswith("You hold")
    assert "number 1 in line" in n.use(there.there, "acquire")
    call = later(n.use, there.there, "acquire", 30)
    time.sleep(0.3)
    assert call.out is None
    here.use("release", "tests")
    until(lambda: call.out, 10)
    assert call.out.startswith("You hold tests") and _held() == [there.sid]
    lk = locks.view(w.b["id"])["locks"][0]
    assert lk["held"][0]["node_name"] == "homelab" and not lk["held"][0]["unconfirmed"]
    assert here.use("acquire", "tests").startswith("NOT")
    # Its turn there ends without a release: the hub gives the slot on.
    n.ask("end", there.there)
    until(lambda: _held() == [] and locks._rows("state='offered'"), 10)
    assert here.use("acquire", "tests").startswith("You hold")


def test_a_check_there_outlives_its_turn_and_frees_its_slot_when_it_ends(w, n):  # noqa: F811
    here, there = w.agent(), n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    assert n.ask("check", there.there, key="c1") is True
    assert not locks.cancel_check("c1") and _held() == [there.sid]      # it runs there: not ours to call off
    n.ask("end", there.there)
    until(there.job.exited.is_set, 10)
    assert _held() == [there.sid] and here.use("acquire", "tests").startswith("NOT")
    # One that waits there can be cancelled there, and the one behind it moves up.
    n.turn(there)
    queued = later(n.ask, "check", there.there, key="c2")
    until(lambda: locks._rows("key='c2' AND state='waiting'"), 10)
    assert n.ask("cancel", key="c2") is True
    until(lambda: queued.out, 10)
    assert queued.out["raised"] == "Cancelled"
    until(lambda: not locks._rows("key='c2'"), 10)
    n.ask("finish", key="c1")
    until(lambda: not locks._rows("key='c1'"), 10)
    assert here.use("acquire", "tests").startswith("You hold")


def test_a_node_only_speaks_for_the_tasks_it_runs_and_only_a_paired_device_asks(w, n):  # noqa: F811
    a, there = w.agent(), n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    a.use("acquire", "tests")
    for rsid in (a.sid, there.sid, "%", "", None):          # ids of the hub, or no id: not one that node runs
        with pytest.raises(locks.Refused):
            relay._session(n.id, rsid)
    said = []
    relay_reply, relay._reply = relay._reply, lambda node, boot, i, r: said.append(r)
    try:
        relay._serve(n.id, "x", {"n": 1, "session": there.there, "op": "limit", "args": {"name": "tests", "limit": 99}})
        relay._serve(n.id, "x", {"n": 2, "session": a.sid, "op": "check", "args": {"name": "tests", "key": "k"}})
        relay._serve(n.id, "x", {"n": 3, "session": there.there, "op": "tool", "args": {"action": "set", "name": "tests", "limit": 9}})
        until(lambda: len(said) == 3)
    finally:
        relay._reply = relay_reply
    assert all(r.get("error") for r in said) and locks.view(w.b["id"])["locks"][0]["limit"] == 1 and _held() == [a.sid]
    # The routes are for a paired device, at the lowest level, and never the machine's own page.
    for level in node_trust.LEVELS:
        assert node_peer.allowed(level, "GET", "locks/calls") and node_peer.allowed(level, "POST", "locks/answer")
    assert not node_peer.allowed("run", "POST", "locks/calls")
    # Another device's outbox isn't this one's.
    relay._hubs["x"] = "dev-a"
    call = later(relay._ask, "x", "tool", {}, 0)
    until(lambda: relay._calls.get("dev-a"))
    assert relay.calls("dev-b", wait=0)["calls"] == [] and len(relay.calls("dev-a", wait=0)["calls"]) == 1
    i = next(iter(relay._calls["dev-a"]))
    relay.answer("dev-b", {"boot": relay._boot, "answers": [{"n": i, "result": {"text": "no"}}]})
    assert call.out is None
    relay.answer("dev-a", {"boot": relay._boot, "answers": [{"n": i, "result": {"text": "yes"}}]})
    until(lambda: call.out)
    assert call.out == {"text": "yes"}


def test_a_hub_that_doesnt_answer_means_dont_run(w, n, monkeypatch):  # noqa: F811
    monkeypatch.setattr(relay, "watch", lambda node: None)          # the hub follows the turn but never asks
    there = n.task()
    t0 = time.monotonic()
    got = n.use(there.there, "acquire", 40)
    assert got.startswith("The Butler's machine doesn't answer") and "Don't run the operation" in got
    assert time.monotonic() - t0 < relay.FETCH_S + 5


def test_an_older_node_is_named_as_not_enforced(w, n, monkeypatch):  # noqa: F811
    real = node_client.api

    def old(node, method, path, *a, **kw):
        if "/locks/" in path:
            raise node_client.NodeError("this device's access (run) doesn't include that", 403)
        return real(node, method, path, *a, **kw)
    monkeypatch.setattr(node_client, "api", old)
    locks.set_limit(w.b["id"], "tests", 1)
    there = n.task()
    until(lambda: relay._old)
    (u,) = locks.view(w.b["id"])["unenforced"]
    assert u["name"] == "homelab" and u["tasks"] == [there.seq] and "before locks" in u["why"]
    assert f"NOT enforced for #{there.seq} on homelab" in w.lock(action="list")
    until(lambda: any("aren't enforced here" in str(e.get("text")) for e in there.job.events))


def test_a_node_gone_silent_or_unpaired_gives_its_checks_up_in_the_end(w, n, monkeypatch):  # noqa: F811
    there = n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    n.ask("check", there.there, key="c1")
    n.p.kill()
    locks.sweep()
    assert _held() == [there.sid]                       # it may still run
    monkeypatch.setattr(relay, "HEARD_S", 0)
    assert locks.view(w.b["id"])["locks"][0]["held"][0]["unconfirmed"]
    monkeypatch.setattr(relay, "LOST_S", 0)
    locks.sweep()
    ev = locks.view(w.b["id"])["events"][0]
    assert _held() == [] and ev["event"] == "lost" and "may still run" in ev["why"]


# --- run_checks there, under the limit of the Butler here ------------------------------------------

@pytest.fixture
def far(w, n, tmp_path):  # noqa: F811
    """far.run(sid, name) calls run_checks on the node. It runs until far.end(name)."""
    d = tmp_path / "proj"
    d.mkdir()
    subprocess.run(["git", "init", "-q", str(d)], check=True)
    n.log = lambda: (d / "log").read_text().split() if (d / "log").exists() else []
    n.cmd = lambda name: f"echo {name} >> {d}/log; while [ ! -e {d}/{name} ]; do sleep 0.02; done; echo 1 passed"
    n.finish = lambda name: (d / name).write_text("")

    def ready(a):
        assert n.ask("cwd", a.there, cwd=str(d))
        return a
    n.ready, n.dir = ready, str(d)
    n.run = lambda sid, name, **more: later(n.ask, "run_checks", sid, cmd=n.cmd(name), more=more)
    yield n
    # Every check there may end now. Then nothing of one is left there, nor its slot here, before the node is
    # killed and the rows are wiped. (`n` alone doesn't ask: its tests hold slots, or lose the node, on purpose.)
    for x in ("one", "two", "three"):
        n.finish(x)

    def left():
        return {**n.ask("left"), "slots": [r["key"] for r in locks._rows("kind='check'")]}
    end = time.monotonic() + 25
    while any((still := left()).values()) and time.monotonic() < end:
        time.sleep(0.1)
    assert not any(still.values()), f"left by a check: {still}"


def _keys(where="1"):
    return [r["session"] for r in locks._rows(f"kind='check' AND {where}")]


def test_run_checks_there_waits_for_the_limit_here_in_its_place(w, far):  # noqa: F811
    here, there = w.agent(), far.ready(far.task())
    locks.set_limit(w.b["id"], "tests", 1)
    slot = locks.check_slot(here.sid, "local")
    one = far.run(there.there, "one")
    until(lambda: _keys("state='waiting'") == [there.sid], 10)
    late = w.agent()                                # asks after it, on this machine: must not pass it
    behind = later(locks.check_slot, late.sid, "behind")
    until(lambda: _keys("state='waiting'") == [there.sid, late.sid], 10)
    until(lambda: ["queued", "waiting"] in far.ask("checks").values(), 10)
    until(lambda: one.out, 10)
    assert "waiting for a free `tests` slot" in one.out and far.log() == []
    slot.release()
    until(lambda: far.log() == ["one"], 10)
    assert behind.out is None
    far.ask("end", there.there)                     # the turn there ends, the check runs on
    until(there.job.exited.is_set, 10)
    time.sleep(0.3)
    assert _keys("state='held'") == [there.sid] and behind.out is None
    far.finish("one")
    until(lambda: behind.out, 10)
    behind.out.release()
    assert ["passed", None] in far.ask("checks").values()


def test_a_check_there_that_waits_for_room_leaves_the_slot_to_others(w, far):  # noqa: F811
    here, there = w.agent(), far.ready(far.task())
    locks.set_limit(w.b["id"], "tests", 1)
    assert far.ask("look_often")
    one = far.run(there.there, "one", wait_until=f"[ -e {far.dir}/room ]")
    until(lambda: ["queued", "room"] in far.ask("checks").values(), 10)
    slot = later(locks.check_slot, here.sid, "local")
    until(lambda: slot.out, 10)                     # the only slot is free for a task here
    slot.out.release()
    assert far.log() == []
    far.finish("room")
    until(lambda: far.log() == ["one"], 10)
    assert _keys("state='held'") == [there.sid]
    far.finish("one")
    until(lambda: ["passed", None] in far.ask("checks").values(), 10)
    until(lambda: one.out, 10)


def test_nobody_passes_a_check_there_between_two_of_its_asks(w, n, monkeypatch):  # noqa: F811
    monkeypatch.setattr(relay, "_reconcile", lambda *a: None)       # that machine doesn't know this one
    here, there = w.agent(), n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    slot = locks.check_slot(here.sid, "local")
    i = locks._enter(there.s, w.b["id"], there.tid, "tests", "check", "k", "", node=n.id)
    locks._unblock(i)                               # its ask ran out, the next one is on its way
    locks._expected[i] = time.time() + 1
    behind = later(locks.check_slot, here.sid, "behind")
    until(lambda: len(locks._rows("state='waiting'")) == 2)
    slot.release()
    time.sleep(0.3)
    assert behind.out is None
    until(lambda: behind.out, 5)                    # it never came back: the next one goes
    behind.out.release()


def test_a_cancel_from_here_takes_a_waiting_check_there_out_of_line(w, far):  # noqa: F811
    here, there = w.agent(), far.ready(far.task())
    locks.set_limit(w.b["id"], "tests", 1)
    slot = locks.check_slot(here.sid, "local")
    one = far.run(there.there, "one")
    until(lambda: _keys("state='waiting'") == [there.sid], 10)
    got = node_client.api(far.id, "POST", "/local/checks/cancel", {"session": there.there, "ago": 0, "turn": None})
    assert got["ok"] and [c["state"] for c in got["checks"]] == ["cancelled"]
    until(lambda: _keys() == [here.sid], 10)
    until(lambda: one.out, 10)
    slot.release()
    time.sleep(0.5)
    assert far.log() == [] and _keys() == []


def test_a_helper_there_counts_for_its_task(w, far):  # noqa: F811
    there = far.ready(far.task())
    locks.set_limit(w.b["id"], "tests", 1)
    h = far.ask("helper", there.there, cwd=far.dir)
    far.run(h, "one")
    until(lambda: far.log() == ["one"], 10)
    assert _keys("state='held'") == [there.sid]
    far.run(there.there, "two")
    until(lambda: _keys("state='waiting'") == [there.sid], 10)
    time.sleep(0.3)
    assert far.log() == ["one"]
    far.finish("one")
    until(lambda: far.log() == ["one", "two"], 10)


def test_a_restart_there_doesnt_forget_the_limit(w, far):  # noqa: F811
    here, there = w.agent(), far.ready(far.task())
    locks.set_limit(w.b["id"], "tests", 1)
    slot = locks.check_slot(here.sid, "local")
    far.ask("forget")
    far.run(there.there, "one")
    until(lambda: _keys("state='waiting'") == [there.sid], 10)
    assert far.log() == []
    slot.release()
    until(lambda: far.log() == ["one"], 10)


def test_without_an_answer_a_limited_check_doesnt_run_and_an_unlimited_one_does(w, far, monkeypatch):  # noqa: F811
    real, down = node_client.api, threading.Event()

    def api(node, method, path, *a, **kw):
        if "/locks/" in path and down.is_set():
            raise node_client.NodeError("no route")
        return real(node, method, path, *a, **kw)
    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(relay, "POLL_WAIT_S", 0.3)
    far.ask("fast")
    there = far.ready(far.task())
    until(lambda: relay._seen.get(far.id), 10)
    down.set()
    time.sleep(0.6)
    far.run(there.there, "one")                     # nothing was limited when that machine was last heard
    until(lambda: far.log() == ["one"], 10)
    locks.set_limit(w.b["id"], "tests", 1)          # set while they can't talk
    assert _keys() == []
    down.clear()
    until(lambda: _keys("state='held'") == [there.sid], 15)         # it counts as soon as it is heard of
    two = far.run(there.there, "two")
    until(lambda: _keys("state='waiting'") == [there.sid], 10)
    down.set()
    until(lambda: "lost" in [s for s, _ in far.ask("checks").values()], 25)
    assert far.log() == ["one"] and two.out
    down.clear()
    far.finish("one")
    until(lambda: _keys() == [], 25)


def test_a_slot_given_up_shows_on_the_board_until_that_machine_speaks(w, n, monkeypatch):  # noqa: F811
    from bridge import butler
    there = n.task()
    locks.set_limit(w.b["id"], "tests", 1)
    n.ask("check", there.there, key="c1")
    n.p.kill()
    monkeypatch.setattr(relay, "LOST_S", 0)
    until(lambda: time.time() - relay._seen[n.id] > 0.01)
    locks.sweep()
    (lk,) = butler.view(w.b)["locks"]["locks"]
    assert lk["used"] == 0 and [(r["seq"], r["node_name"]) for r in lk["lost"]] == [(there.seq, "homelab")]
    assert "given up, may still run: #" in butler.status_text(w.b)
    monkeypatch.setitem(relay._seen, n.id, time.time() + 1)
    assert butler.view(w.b)["locks"]["locks"][0]["lost"] == []
