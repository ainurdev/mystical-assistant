"""Nodes: pairing, signed calls, the node port's levels, discovery's packets,
the setup questions, the undo of an access change made from afar, and a turn
run on another machine mirrored into the chat here.
Run: python -m pytest tests/test_nodes.py -q"""

import json
import os
import socket
import subprocess
import sys
import textwrap
import time
import uuid

import pytest

from bridge import (
    config,
    node_api,
    node_client,
    node_discovery,
    node_peer,
    node_run,
    node_setup,
    node_trust,
    runner,
    state,
    store,
)

store.init()
CHAT = config.DASH_CHAT_ID
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_trust, "_pending", {})
    monkeypatch.setattr(node_trust, "_seen_nonces", {})
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(node_trust, "_address_toward", lambda target: None)
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    return d


# ── trust ────────────────────────────────────────────────────────────────────


def test_a_new_machine_is_closed_answers_are_cleaned_and_reset_keeps_telegram():
    a = node_trust.access()
    assert a == {"who": "mine", "telegram": None, "port": node_trust.DEFAULT_PORT}
    assert node_trust.node_id() == node_trust.node_id()
    assert not node_trust.port_open()
    got = node_trust.set_access({"port": 80, "who": "invited", "telegram": 0})
    assert got == {"who": "invited", "telegram": False, "port": node_trust.DEFAULT_PORT}
    assert node_trust.set_access({"who": "anyone"})["who"] == "mine"
    # Reset closes and forgets the pairings but keeps the Telegram answer.
    _pair_locally()
    assert node_trust.port_open()
    node_trust.reset_access()
    assert node_trust.access()["telegram"] is False
    assert node_trust.peers() == [] and not node_trust.port_open()


def test_where_a_request_may_come_from():
    # One row per address kind and network.
    for addr, network, ok in [
        ("192.168.1.5", "lan", True),
        ("fe80::1", "lan", True),
        ("100.101.102.103", "lan", False),
        ("100.101.102.103", "tailscale", True),
        ("192.168.1.5", "tailscale", False),
        ("192.168.1.5", "both", True),
        ("100.101.102.103", "both", True),
        ("8.8.8.8", "both", False),
        ("127.0.0.1", "both", False),
        ("::ffff:192.168.1.5", "lan", True),
        ("fd7a:115c:a1e0::5", "tailscale", True),
        ("192.168.1.5", "off", False),
        ("192.168.1.5", "cloudflare", False),
        ("192.168.1.5", "someday", False),
        ("192.168.1.5", None, False),
    ]:
        got = node_trust.network_allows(network, node_trust.classify(addr))
        assert got is ok, (addr, network)


def _pair_locally(device_id="dev1", route="lan", network="lan", name="Laptop", **grant):
    """The protocol's two steps against this machine's own state, without TLS."""
    got = node_trust.open_pairing(network, **grant)
    fp = node_trust.own_fingerprint()
    n = uuid.uuid4().hex
    hi = node_trust.pair_hello(n, route)
    assert hi["proof"] == node_trust.proof(got["code"], "node", fp, n, hi["nonce"])
    return node_trust.pair_finish(
        n,
        node_trust.proof(got["code"], "device", fp, n, hi["nonce"]),
        {"id": device_id, "name": name},
        route,
    )


def test_pairing_hands_a_secret_and_a_signed_request_works_once_and_only_as_signed():
    out = _pair_locally(level="work")
    assert out["level"] == "work" and len(out["secret"]) == 64
    assert node_trust.peer("dev1")["level"] == "work"
    assert node_trust.pairing_state() is None, "a code pairs once"
    assert "secret" not in node_trust.peers()[0]
    secret = out["secret"]
    h = node_trust.sign_headers("dev1", secret, "POST", "/node/api/run", b'{"a":1}')
    assert node_trust.verify(h, "POST", "/node/api/run", b'{"a":1}')["id"] == "dev1"
    assert node_trust.verify(h, "POST", "/node/api/run", b'{"a":1}') is None, "replayed"
    h2 = node_trust.sign_headers("dev1", secret, "POST", "/node/api/run", b'{"a":1}')
    assert node_trust.verify(h2, "POST", "/node/api/run", b'{"a":2}') is None, (
        "body changed"
    )
    assert node_trust.verify(h2, "POST", "/node/api/state", b'{"a":1}') is None, (
        "path changed"
    )
    h3 = node_trust.sign_headers("dev1", secret, "GET", "/node/info", b"")
    assert (
        node_trust.verify(h3, "GET", "/node/info", b"", now=time.time() + 600) is None
    ), "stale"
    node_trust.remove_peer("dev1")
    h4 = node_trust.sign_headers("dev1", secret, "GET", "/node/info", b"")
    assert node_trust.verify(h4, "GET", "/node/info", b"") is None, "unpaired"


def test_hellos_are_bounded_and_five_wrong_codes_close_the_window():
    node_trust.open_pairing("lan")
    for _ in range(node_trust.PENDING_MAX * 3):
        node_trust.pair_hello(uuid.uuid4().hex, "lan")
    assert len(node_trust._pending) <= node_trust.PENDING_MAX
    fp = node_trust.own_fingerprint()
    for _ in range(node_trust.PAIR_MAX_FAILS):
        n = uuid.uuid4().hex
        hi = node_trust.pair_hello(n, "lan")
        with pytest.raises(PermissionError):
            node_trust.pair_finish(
                n,
                node_trust.proof("AAAA-AAAA-AAAA-AAAA", "device", fp, n, hi["nonce"]),
                {"id": "x", "name": "x"},
                "lan",
            )
    assert node_trust.pairing_state() is None
    with pytest.raises(PermissionError):
        node_trust.pair_hello(uuid.uuid4().hex, "lan")


def _guest_finish(device_id):
    fp = node_trust.own_fingerprint()
    n = uuid.uuid4().hex
    hi = node_trust.pair_hello(n, "lan")
    code = node_trust.read()["pairing"]["code"]
    return node_trust.pair_finish(
        n,
        node_trust.proof(code, "device", fp, n, hi["nonce"]),
        {"id": device_id, "name": "Friend"},
        "lan",
    )


def test_a_guest_needs_invited_runs_chats_only_and_cant_take_over_your_device():
    with pytest.raises(PermissionError):
        node_trust.open_pairing("lan", kind="guest")
    node_trust.set_access({"who": "invited"})
    _pair_locally(device_id="mylaptop", level="work")
    for more in ({"level": "work"}, {"manage": True}):
        with pytest.raises(ValueError):
            node_trust.open_pairing("lan", kind="guest", **more)
    node_trust.open_pairing("lan", kind="guest")
    with pytest.raises(PermissionError):
        _guest_finish("mylaptop")
    assert node_trust.peer("mylaptop")["level"] == "work"
    assert _guest_finish("friend")["level"] == "run"
    with pytest.raises(ValueError):
        node_trust.set_peer_access("friend", level="work")


# ── the node port's levels ───────────────────────────────────────────────────


def test_what_each_level_reaches():
    for level, method, sub, ok in [
        ("run", "POST", "run", True),
        ("run", "GET", "run/0123456789abcdef", True),
        ("run", "POST", "run/0123456789abcdef/respond", True),
        ("run", "POST", "run/0123456789abcdef/steer", True),
        ("run", "GET", "projects", True),
        ("run", "GET", "files/read", False),
        ("run", "POST", "accounts", False),
        ("run", "GET", "envsettings", False),
        ("run", "GET", "nodes", False),
        ("work", "GET", "files/read", True),
        ("work", "POST", "git/commit", True),
        ("work", "POST", "accounts", False),
        ("work", "POST", "nodes", False),
        ("admin", "POST", "accounts", True),
        ("admin", "POST", "nodes", True),
        ("admin", "POST", "gateway", False),
        ("admin", "POST", "hook", False),
        ("admin", "GET", "stream/session/x", False),
        ("admin", "POST", "runs/x", False),
    ]:
        assert node_peer.allowed(level, method, sub) is ok, (level, method, sub)


def test_a_path_with_odd_segments_or_one_urlparse_would_cut_is_refused_at_every_level():
    for sub in [
        "files/../accounts",
        "files/./read",
        "files//read",
        "git/%2e%2e/x",
        "files\\..\\x",
        "sessions/",
        "run#/x",
        "files/x;y",
        "run\n",
        "files/é",
    ]:
        for level in node_trust.LEVELS:
            for method in ("GET", "POST"):
                assert not node_peer.allowed(level, method, sub), (level, method, sub)


# ── a real node port, in another process ─────────────────────────────────────

_NODE = textwrap.dedent("""
    import json, sys, time
    from bridge import node_trust, node_peer
    node_trust.classify = lambda addr: "lan"   # the test is on loopback
    node_trust.set_name("homelab")
    got = node_trust.open_pairing("lan", "work")
    srv = node_peer._Server(("::", 0), node_trust.server_context())
    import threading
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(json.dumps({"port": srv.server_address[1], "code": got["code"],
                      "id": node_trust.node_id()}), flush=True)
    time.sleep(60)
""")


@pytest.fixture
def node_proc(tmp_path, fake_dash):
    """A node at "work" in another process, its dashboard the stand-in `fake_dash`
    (its requests in the dict's "seen")."""
    port, seen = fake_dash
    env = dict(os.environ)
    env["BRIDGE_DB"] = str(tmp_path / "node" / "bridge.db")
    env["DASH_PORT"] = str(port)
    env["DASH_TOKEN"] = "node-dash-token"
    os.makedirs(os.path.dirname(env["BRIDGE_DB"]))
    env["PYTHONPATH"] = REPO
    p = subprocess.Popen(
        [sys.executable, "-c", _NODE],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        cwd=REPO,
    )
    line = p.stdout.readline()
    if not line:
        p.kill()
        pytest.fail("node didn't start: " + p.stderr.read()[-2000:])
    yield {**json.loads(line), "seen": seen}
    p.kill()
    p.wait(5)
    p.stdout.close()
    p.stderr.close()


def test_pairing_and_a_signed_call_over_tls(node_proc):
    """One node process for the port's checks (each spawn imports the bridge and
    makes a certificate): an unsigned big body, pairing, a signed call, the forward
    to the node's dashboard, and a node whose certificate isn't the pinned one."""
    import http.client

    # An unsigned big body is refused before it is read.
    conn = http.client.HTTPSConnection(
        "127.0.0.1", node_proc["port"], timeout=5, context=node_trust.client_context()
    )
    conn.putrequest("POST", "/node/api/run")
    conn.putheader("Content-Length", str(node_peer.MAX_BODY))
    conn.putheader("X-Node-Id", "nobody")
    conn.endheaders()
    resp = conn.getresponse()
    assert resp.status == 413
    conn.close()

    hi = node_client.hello("127.0.0.1", node_proc["port"])
    assert hi["pairing"] is True and hi["name"] == "homelab"
    with pytest.raises(PermissionError):
        node_client.pair("127.0.0.1", node_proc["port"], "ABCD-EFGH-JKLM-NPQR", "lan")
    got = node_client.pair(
        "127.0.0.1", node_proc["port"], node_proc["code"].lower(), "lan"
    )
    assert (
        got["id"] == node_proc["id"] and got["level"] == "work" and "secret" not in got
    )
    info = node_client.call_json(node_proc["id"], "GET", "/node/info")
    assert info["name"] == "homelab" and info["level"] == "work"
    assert node_client.hello("127.0.0.1", node_proc["port"])["pairing"] is False
    assert "name" not in node_client.hello("127.0.0.1", node_proc["port"])
    # A device not paired gets nothing; a level too low gets a 403.
    status, _, _ = node_client.call(
        node_proc["id"], "POST", "/node/api/accounts", {"action": "remove"}
    )
    assert status == 403
    # The node port forwards to the node's own dashboard what the level allows.
    seen = node_proc["seen"]
    got = node_client.api(node_proc["id"], "GET", "/local/files/read", query="path=a.txt")
    assert got["path"] == "/local/files/read?path=a.txt"
    assert seen[-1]["token"] == "node-dash-token"
    assert seen[-1]["via"] == node_trust.node_id()
    node_client.api(node_proc["id"], "POST", "/local/run", {"prompt": "hi"})
    assert json.loads(seen[-1]["body"]) == {"prompt": "hi"}
    n = len(seen)
    with pytest.raises(node_client.NodeError) as e:
        node_client.api(
            node_proc["id"], "POST", "/local/accounts", {"action": "remove", "slot": 1}
        )
    assert e.value.status == 403 and len(seen) == n, (
        "refused before it reached the dashboard"
    )
    # A node with another certificate than the one paired with is refused.
    data = node_trust.read()
    data["remotes"][0]["fingerprint"] = "0" * 64
    node_trust._save(data)
    with pytest.raises(node_client.NodeError) as e:
        node_client.call_json(node_proc["id"], "GET", "/node/info")
    assert e.value.status == 495


# ── discovery's packets ──────────────────────────────────────────────────────


def test_mdns_query_and_answer_round_trip():
    asks, _ = node_discovery.parse(node_discovery.build_query(7))
    assert asks
    asks, recs = node_discovery.parse(
        node_discovery.build_answer(7, "abc123", "homelab", 8792)
    )
    assert not asks
    txt = next(r for r in recs if r["type"] == node_discovery.T_TXT)["txt"]
    assert txt == {"id": "abc123", "name": "homelab", "port": "8792", "v": "1"}
    assert next(r for r in recs if r["type"] == node_discovery.T_SRV)["port"] == 8792


# ── the setup questions ──────────────────────────────────────────────────────


def _answers(*lines):
    it = iter(lines)
    return lambda prompt="": next(it)


def test_status_then_setup_defaults_then_a_headless_home_server():
    # Telegram reads "on" where it was never asked, and "off" once answered no.
    out = []
    node_setup.cmd_status(out=out.append)
    assert node_trust.access()["telegram"] is None
    assert any(line.split() == ["Telegram", "on"] for line in out)
    # The defaults are the safest: nothing opens.
    rc = node_setup.cmd_setup(inp=_answers("", "", "", "y", ""), out=out.append)
    assert rc == 0
    assert node_trust.access()["telegram"] is False and not node_trust.port_open()
    out.clear()
    node_setup.cmd_status(out=out.append)
    assert any("off on this machine" in line for line in out)
    out.clear()
    # name, who=mine, telegram=n, save=y, pair now=y, network=tailscale, level=work, manage=y
    rc = node_setup.cmd_setup(
        inp=_answers("homelab", "", "n", "", "y", "2", "2", "y"), out=out.append
    )
    assert rc == 0 and node_trust.node_name() == "homelab"
    inv = node_trust.pairing_state()
    assert (inv["network"], inv["level"], inv["kind"]) == ("tailscale", "admin", "mine")
    assert any("Pairing code" in line for line in out)
    assert any("manages this Mystical" in line for line in out)


# ── an access change from afar ───────────────────────────────────────────────


def test_a_device_changing_its_own_network_is_undone_unless_confirmed():
    _pair_locally(manage=True)
    _pair_locally("dev2", manage=True)

    def put(network, via, dev="dev1"):
        return node_api.post(
            {"action": "peer_access", "id": dev, "network": network}, CHAT, via=via
        )[1]

    def on(dev="dev1"):
        return node_trust.peer(dev)["network"]

    def later():        # past the minute of a change made just now, however long the test took to get there
        return time.time() + 61

    assert put("tailscale", "dev1") == 200 and on() == "tailscale"
    assert node_trust.revert_due(now=time.time() + 5) is None
    # A second change inside the minute goes back to the first one's start.
    assert put("both", "dev1") == 200
    assert node_trust.revert_due(now=later()) and on() == "lan"
    assert on("dev2") == "lan"
    assert put("both", "dev1") == 200
    assert node_api.post({"action": "confirm"}, CHAT, via="dev2")[1] == 409, "not its change"
    assert node_api.post({"action": "confirm"}, CHAT, via="dev1")[1] == 200
    assert node_trust.revert_due(now=later()) is None and on() == "both"
    # A change made here, or by another device, stands: there is nothing to undo.
    for via in (None, "dev2"):
        assert put("tailscale", "dev1") == 200 and node_trust.pending_revert()
        assert put("lan", via) == 200 and node_trust.pending_revert() is None
        assert put("both", None) == 200
    assert put("tailscale", "dev2") == 200 and node_trust.pending_revert() is None
    # The port everyone comes in on, too.
    node_api.post({"action": "access", "access": {"port": 9000}}, CHAT, via="dev1")
    assert node_trust.access()["port"] == 9000
    assert node_trust.revert_due(now=later())
    assert node_trust.access()["port"] == node_trust.DEFAULT_PORT


def test_what_the_node_port_may_and_may_not_do_to_this_machine():
    # Only an admin device reaches /local/nodes through the node port (node_peer.allowed).
    node_trust.open_pairing("lan")
    assert "code" in node_api.overview(None)["self"]["pairing"]
    assert "code" in node_api.overview("dev1")["self"]["pairing"]
    assert not node_peer.allowed("work", "GET", "nodes")
    # A device can't lock itself out from itself.
    _pair_locally(manage=True)
    assert (
        node_api.post({"action": "peer_remove", "id": "dev1"}, CHAT, via="dev1")[1]
        == 400
    )
    assert (
        node_api.post(
            {"action": "peer_level", "id": "dev1", "level": "run"}, CHAT, via="dev1"
        )[1]
        == 400
    )
    for less in ({"network": "off"}, {"level": "work", "manage": False}, {"manage": False}):
        body = {"action": "peer_access", "id": "dev1", **less}
        assert node_api.post(body, CHAT, via="dev1")[1] == 400, less
    assert node_api.post({"action": "peers_off"}, CHAT, via="dev1")[1] == 400
    # A refused request says why.
    now = str(int(time.time()))
    assert (
        node_peer._refusal({"X-Node-Id": "nobody", "X-Node-Ts": now})["why"]
        == "unpaired"
    )
    assert (
        node_peer._refusal({"X-Node-Id": "dev1", "X-Node-Ts": "1000"})["why"] == "clock"
    )
    assert (
        node_peer._refusal({"X-Node-Id": "dev1", "X-Node-Ts": now})["why"]
        == "signature"
    )
    # A chat isn't moved on through the node port.
    _homelab()
    s = store.create_session(CHAT, "/org/repo", origin="node:dev1")
    out, code = node_api.post(
        {"action": "session_node", "session_id": s["id"], "node": "homelab"},
        CHAT,
        via="dev1",
    )
    assert code == 403 and not store.get_session(s["id"]).get("node")


# ── a turn on another machine ────────────────────────────────────────────────


class FakeNode:
    """node_client.api as a node with one session, whose turn asks a question."""

    def __init__(self):
        self.calls = []
        self.answered = False
        self.polls = 0

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, body, query))
        if path == "/local/sessions" and method == "POST":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run" and method == "POST":
            return {"job_id": "remotejob1", "session_id": "remote-sid"}
        if path.endswith("/respond"):
            self.answered = True
            return {"ok": True}
        if path.startswith("/local/run/remotejob1"):
            self.polls += 1
            cursor = int(query.split("=")[1])
            evs = [
                {"type": "text", "text": "working on it"},
                {
                    "type": "question",
                    "request_id": "q1",
                    "questions": [{"question": "Which?"}],
                },
            ]
            if self.answered:
                evs += [
                    {"type": "question_answered", "request_id": "q1", "answers": []},
                    {"type": "result", "result": "done there"},
                ]
                return {
                    "status": "done",
                    "events": evs[cursor:],
                    "next_cursor": len(evs),
                    "pending": [],
                    "result": "done there",
                    "cost": 0.01,
                    "elapsed": 3,
                }
            return {
                "status": "running",
                "events": evs[cursor:],
                "next_cursor": len(evs),
                "pending": [
                    {
                        "request_id": "q1",
                        "kind": "question",
                        "questions": [{"question": "Which?"}],
                    }
                ],
            }
        raise AssertionError(f"unexpected call {method} {path}")


def test_a_turn_runs_on_the_node_and_lands_here(monkeypatch):
    fake = FakeNode()
    seen, box = {}, {}

    def api(node, method, path, body=None, timeout=15, query=""):
        if path.endswith("/respond"):
            seen["resolved"] = "q1" in box["job"].resolved
        return fake.api(node, method, path, body, timeout, query)

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    _homelab()
    s = store.create_session(CHAT, "@homelab/org/repo", origin="dashboard")
    node_run.set_node(s, "homelab")
    s = store.get_session(s["id"])
    assert node_run.remote_of(s) == ("homelab", "/org/repo")
    job = runner.start_streaming_job(
        CHAT, "do the thing", [], session_id=s["id"], origin="dashboard"
    )
    assert job is not None and job.runtime == "node:homelab"
    box["job"] = job
    deadline = time.time() + 5
    while not job.pending and time.time() < deadline:
        time.sleep(0.01)
    assert job.pending and job.pending[0]["request_id"] == "q1"
    assert job.respond("q1", answers=[{"header": "", "labels": ["A"]}])
    # The node's copy of an answer can come back on a poll while the answer's own
    # call is still returning: it is known as ours before the call goes.
    assert seen["resolved"], "known as answered here before the node can echo it"
    assert job.exited.wait(5)
    assert job.status == "done" and job.result == "done there"
    deadline = time.time() + 5
    types = []
    while time.time() < deadline:
        types = [e.get("type") for e in store.events_of_turn(s["id"], job.id)]
        if "result" in types:
            break
        time.sleep(0.05)
    assert types.count("question_answered") == 1, (
        "the node's copy of our answer isn't stored twice"
    )
    assert "text" in types and "question" in types
    assert (
        node_run.meta(store.get_session(s["id"]))["remote"]["homelab"] == "remote-sid"
    )
    run = next(c for c in fake.calls if c[1] == "/local/run")
    assert run[2]["session_id"] == "remote-sid" and run[2]["project"] == "/org/repo"
    assert not state.is_running(s["id"])


def test_the_node_is_told_what_it_missed_and_so_is_this_machine(monkeypatch):
    s = store.create_session(CHAT, "/org/repo", origin="dashboard")
    t1, t2 = uuid.uuid4().hex, uuid.uuid4().hex
    store.start_turn(s["id"], t1, "first here", [])
    store.finish_turn(t1, "done", 0, 1)
    store.start_turn(s["id"], t2, "then on the node", [], runtime="node:homelab")
    store.finish_turn(t2, "done", 0, 1)
    s = store.get_session(s["id"])
    there = node_run.catch_up(s, "homelab", has_session=False)
    assert "first here" in there and "then on the node" in there
    assert "then on the node" not in node_run.catch_up(s, "homelab", has_session=True)
    # Back here: the node column stays set once a chat has run on a node.
    store.set_node(
        s["id"],
        {"id": "", "project": {"homelab": "/org/repo"}, "remote": {"homelab": "r1"}},
    )
    s = store.get_session(s["id"])
    here = node_run.local_prefix(s)
    assert "then on the node" in here and "first here" not in here
    # A turn that failed on the node doesn't count as seen there.
    s = store.create_session(CHAT, "/org/repo", origin="dashboard")
    for prompt, runtime, status in (
        ("first there", "node:homelab", "done"),
        ("then here", None, "done"),
        ("node was offline", "node:homelab", "error"),
    ):
        t = uuid.uuid4().hex
        store.start_turn(s["id"], t, prompt, [], runtime=runtime)
        store.finish_turn(t, status, 0, 1)
    there = node_run.catch_up(store.get_session(s["id"]), "homelab", has_session=True)
    assert "then here" in there and "first there" not in there
    # A chat that never left reads no history per turn.
    s = store.create_session(CHAT, "/org/repo", origin="dashboard")
    monkeypatch.setattr(
        store, "turns_of", lambda sid: (_ for _ in ()).throw(AssertionError("read"))
    )
    assert node_run.local_prefix(s) == ""


def test_a_session_cant_move_here_when_its_project_is_only_there_and_bad_node_ids_are_refused():
    _homelab()
    s = store.create_session(CHAT, "@homelab/org/repo", origin="dashboard")
    with pytest.raises(ValueError):
        node_run.set_node(s, "")
    with pytest.raises(ValueError):
        node_run.set_node(s, "unpaired")
    for bad in ("../x", "a/b", "x" * 65, node_trust.node_id()):
        with pytest.raises(ValueError):
            _homelab(id=bad)


def test_a_tool_less_turn_never_goes_to_a_node(monkeypatch):
    # skip_pack runs untrusted text with no tools; the node's run route has tools.
    _homelab()
    s = store.create_session(CHAT, "@homelab/org/repo", origin="dashboard")
    node_run.set_node(s, "homelab")
    monkeypatch.setattr(
        node_run, "_follow", lambda job: pytest.fail("sent to the node")
    )
    job = runner.start_streaming_job(
        CHAT, "notes", [], session_id=s["id"], skip_pack=True
    )
    assert job is not None and "no tools" in (job.refusal or "")
    assert job.exited.wait(10) and job.status == "error"
    assert not state.is_running(s["id"])


# ── the forward to the node's own dashboard ──────────────────────────────────


@pytest.fixture
def fake_dash():
    """A stand-in dashboard on loopback that says what it was asked, or what
    `seen.reply(method, path, body)` gives: (status, JSON)."""
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class Seen(list):
        reply = None

    seen = Seen()

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _answer(self):
            n = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(n) if n else b""
            seen.append(
                {
                    "method": self.command,
                    "path": self.path,
                    "token": self.headers.get("X-Dash-Token"),
                    "via": self.headers.get("X-Mystical-Via-Node"),
                    "body": body.decode(),
                }
            )
            status, said = 200, {"ok": True, "path": self.path}
            if seen.reply:
                status, said = seen.reply(self.command, self.path, json.loads(body or b"null"))
            out = json.dumps(said).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        do_GET = _answer
        do_POST = _answer

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv.server_address[1], seen
    srv.shutdown()
    srv.server_close()


# ── review fixes ─────────────────────────────────────────────────────────────


def _homelab(**extra):
    node_trust.add_remote(
        {
            "id": "homelab",
            "name": "homelab",
            "host": "192.168.1.9",
            "port": 8792,
            "transport": "lan",
            "fingerprint": "f" * 64,
            "secret": "s" * 64,
            **extra,
        }
    )


def test_a_guest_code_cant_take_over_one_of_your_devices():
    node_trust.set_access({"who": "invited"})
    _pair_locally(device_id="mylaptop", level="work")
    node_trust.open_pairing("lan", kind="guest")
    with pytest.raises(PermissionError):
        _guest_finish("mylaptop")
    assert node_trust.peer("mylaptop")["level"] == "work"


def test_a_flood_of_hellos_is_bounded():
    node_trust.open_pairing("lan")
    for _ in range(node_trust.PENDING_MAX * 3):
        node_trust.pair_hello(uuid.uuid4().hex, "lan")
    assert len(node_trust._pending) <= node_trust.PENDING_MAX


def test_a_branch_session_stays_here_and_a_project_two_nodes_have_starts_on_either():
    _homelab()
    node_trust.set_pref("/org/repo", "homelab")
    assert (
        node_api.create_remote_session(CHAT, {"project": "/org/repo", "branch": "fix"})
        is None
    )
    assert (
        node_api.create_remote_session(
            CHAT, {"project": "/org/repo", "cwd": "/x/.worktrees/a"}
        )
        is None
    )
    rs = node_api.create_remote_session(CHAT, {"project": "/org/repo"})
    assert rs and node_run.current(rs) == "homelab"
    # Not on this machine, on two nodes (merged by its GitHub remote): its key names
    # the first, and NEW SESSION's DEVICE row offers both. The second one, picked or
    # set as "always run on", starts there at its own path.
    node_trust.add_remote(
        {
            "id": "friendmac",
            "name": "friendmac",
            "host": "100.64.0.7",
            "port": 8792,
            "transport": "tailscale",
            "fingerprint": "e" * 64,
            "secret": "t" * 64,
        }
    )
    key = "@homelab/org/repo"
    rs = node_api.create_remote_session(
        CHAT, {"project": key, "node": "friendmac", "node_project": "/work/repo"}
    )
    assert node_run.remote_of(rs) == ("friendmac", "/work/repo")
    node_trust.set_pref(key, "friendmac", "/work/repo")
    rs = node_api.create_remote_session(CHAT, {"project": key})
    assert node_run.remote_of(rs) == ("friendmac", "/work/repo")
    # Named with no path there: which folder is the project's isn't known.
    with pytest.raises(ValueError):
        node_api.create_remote_session(CHAT, {"project": key, "node": "friendmac"})


def test_a_turn_another_machine_ran_or_a_device_sent_here_isnt_resumed_at_boot(monkeypatch):
    from bridge import recovery

    s = store.create_session(CHAT, "/org/repo", origin="dashboard")
    store.set_claude_session_id(s["id"], str(uuid.uuid4()))
    store.start_turn(
        s["id"], uuid.uuid4().hex, "on the node", [], runtime="node:homelab"
    )
    d = store.create_session(CHAT, "/org/repo", origin="node:laptop")
    store.set_claude_session_id(d["id"], str(uuid.uuid4()))
    store.start_turn(d["id"], uuid.uuid4().hex, "from the laptop", [], runtime=None)
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    ran, told = [], []
    recovery.recover(
        run=lambda *a, **k: ran.append(k.get("session_id")) or None,
        notify=lambda *a, **k: told.append(a),
    )
    assert s["id"] not in ran and d["id"] not in ran and not told


def test_stop_ends_the_turn_when_the_node_stopped_answering(monkeypatch):
    _homelab()
    fake = FakeNode()
    down = {"on": False}

    def api(node, method, path, body=None, timeout=15, query=""):
        if down["on"]:
            raise node_client.NodeError("can't reach it")
        return fake.api(node, method, path, body, timeout, query)

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    s = store.create_session(CHAT, "@homelab/org/repo", origin="dashboard")
    node_run.set_node(s, "homelab")
    job = runner.start_streaming_job(
        CHAT, "go", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while not job.pending and time.time() < deadline:
        time.sleep(0.01)
    down["on"] = True
    assert job.interrupt()
    assert job.exited.wait(5), "not after NODE_GRACE"
    assert job.status == "done" and not state.is_running(s["id"])
    assert job.events[-1]["type"] == "stopped"


def test_the_level_a_node_gives_us_follows_it_and_a_refusal_stays_offline(monkeypatch):
    _homelab(level="run")
    monkeypatch.setattr(node_client, "call_json", lambda *a, **k: {"level": "admin"})
    assert node_client.online("homelab")
    assert node_trust.remote("homelab")["level"] == "admin"
    # A node that refuses this source stays offline on the next look.
    node_client.forget("homelab")

    def refused(node, *a, **k):
        node_client._mark(node, True)  # what call() does with any answer but a 401
        raise node_client.NodeError("not from here", 403)

    monkeypatch.setattr(node_client, "call_json", refused)
    assert node_client.online("homelab") is False
    assert node_client.online("homelab") is False  # not the cached "answered"


def test_a_node_is_called_what_it_calls_itself(monkeypatch):
    _homelab()
    said = {"level": "run", "name": "  The   attic "}
    monkeypatch.setattr(node_client, "call_json", lambda *a, **k: said)
    assert node_client.online("homelab")
    assert node_trust.remote("homelab")["name"] == "The attic"
    # No usable name in the answer: the one it had stays.
    for name in ("", "   ", None, 7):
        said["name"] = name
        node_client.forget("homelab")
        assert node_client.online("homelab")
        assert node_trust.remote("homelab")["name"] == "The attic"


def test_a_machine_paired_both_ways_has_one_name(monkeypatch):
    _homelab()
    data = node_trust._load()  # noqa: SLF001
    data["peers"] += [{"id": "homelab", "name": "Laptop"}, {"id": "other", "name": "Phone"}]
    node_trust._save(data)  # noqa: SLF001
    node_client.learn("homelab", {"name": "attic"})
    assert {p["id"]: p["name"] for p in node_trust.read()["peers"]} == {"homelab": "attic", "other": "Phone"}
    data = node_trust._load()  # noqa: SLF001
    data["peers"][0]["name"] = "Laptop"         # a rename that came before the two were kept alike
    node_trust._save(data)  # noqa: SLF001
    node_client.learn("homelab", {"name": "attic"})
    assert node_trust.read()["peers"][0]["name"] == "attic"


def test_a_rename_made_there_arrives_while_other_calls_keep_the_node_answering(monkeypatch):
    # The machine row reads each node's load every 10 s, and any answer counts as "online".
    _homelab()
    now, said = [1000.0], {"name": "homelab"}
    monkeypatch.setattr(node_client.time, "time", lambda: now[0])
    monkeypatch.setattr(node_client, "call_json", lambda *a, **k: dict(said))
    node_client.forget("homelab")
    assert node_api.overview(None)["remotes"][0]["name"] == "homelab"
    said["name"] = "attic"
    for _ in range(3):
        now[0] += 10
        node_client._mark("homelab", True)  # noqa: SLF001 — what a call that was answered does
        got = node_api.overview(None)["remotes"][0]["name"]
    assert got == "attic"


def test_a_rename_made_from_here_shows_on_the_next_look(monkeypatch):
    from unittest.mock import MagicMock

    from bridge.dashboard import server

    _homelab()
    names = {"name": "homelab"}
    monkeypatch.setattr(node_client, "call_json", lambda *a, **k: dict(names))
    assert node_client.online("homelab")

    def call(node, method, path, body=b"", **k):
        names["name"] = json.loads(body)["name"]
        return 200, b"{}", "application/json"

    monkeypatch.setattr(node_client, "call", call)
    monkeypatch.setattr(server, "_via", lambda h: None)
    server.Handler._nodes(MagicMock(), "POST", "/local/nodes/homelab/api/nodes", {},  # noqa: SLF001
                          {"action": "rename", "name": "attic"}, CHAT)
    assert node_api.overview(None)["remotes"][0]["name"] == "attic"


def _following(monkeypatch, api, node="homelab"):
    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    s = store.create_session(CHAT, f"@{node}/org/repo", origin="dashboard")
    node_run.set_node(s, node)
    return store.get_session(s["id"])


def test_a_turn_waiting_on_a_background_command_there_is_still_followed(monkeypatch):
    """The node's turn answered and waits on a background command: done here, the
    slot kept, what it says when it wakes lands here; a new prompt ends the wait."""
    _homelab()
    node = {"phase": "waiting", "stopped": False}
    evs = [{"type": "text", "text": "started the build"}]

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        if path.endswith("/interrupt"):
            node["stopped"] = True
            node["phase"] = "over"
            return {}
        cursor = int(query.split("=")[1])
        out = {"events": evs[cursor:], "next_cursor": len(evs), "pending": []}
        if node["phase"] == "waiting":
            return {**out, "status": "done", "waiting": True, "result": "started"}
        return {**out, "status": "done", "waiting": False, "result": "started"}

    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(
        CHAT, "build it", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while not job.bg_waiting() and time.time() < deadline:
        time.sleep(0.01)
    assert job.bg_waiting() and job.status == "done"
    assert state.is_running(s["id"]) and not job.exited.is_set(), "still followed"
    evs.append({"type": "text", "text": "the build finished"})
    deadline = time.time() + 5
    while "the build finished" not in job.texts and time.time() < deadline:
        time.sleep(0.01)
    assert "the build finished" in job.texts
    assert runner.end_bg_wait(s["id"]), "a new prompt ends the wait there"
    assert node["stopped"] and job.exited.wait(5)
    assert job.status == "done" and not state.is_running(s["id"])
    assert not job.interrupted, "ending a wait isn't a Stop"


def test_a_turn_whose_background_agent_wakes_it_there_is_still_followed(monkeypatch):
    """The node's turn answered while a background agent still runs there (no
    background command, so not `waiting`): its child lives on and the agent wakes
    the model in the same turn. Done here, the slot kept and followed, so what it
    says then lands here; a new prompt is busy, as for a turn here, and doesn't
    stop the agent there. It ends when the node's child exits."""
    _homelab()
    node = {"phase": "agent", "stopped": False}
    evs = [{"type": "text", "text": "an agent is on it"}]

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        if path.endswith("/interrupt"):
            node["stopped"] = True
            return {}
        cursor = int(query.split("=")[1])
        out = {"events": evs[cursor:], "next_cursor": len(evs), "pending": []}
        if node["phase"] == "agent":
            return {**out, "status": "done", "waiting": False, "exited": False}
        if node["phase"] == "woken":
            return {**out, "status": "running", "waiting": False, "exited": False}
        return {**out, "status": "done", "waiting": False, "exited": True}

    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(
        CHAT, "research it", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while job.status == "running" and time.time() < deadline:
        time.sleep(0.01)
    time.sleep(0.1)
    assert job.status == "done" and not job.exited.is_set(), "still followed"
    assert state.is_running(s["id"]), "the slot held, as the node's is"
    assert not runner.end_bg_wait(s["id"]) and not node["stopped"]
    assert runner.start_streaming_job(CHAT, "next", [], session_id=s["id"]) is None
    node["phase"] = "woken"
    evs.append({"type": "text", "text": "the agent found it"})
    deadline = time.time() + 5
    while "the agent found it" not in job.texts and time.time() < deadline:
        time.sleep(0.01)
    assert "the agent found it" in job.texts and not job.exited.is_set()
    node["phase"] = "over"
    assert job.exited.wait(5)
    assert job.status == "done" and not state.is_running(s["id"])


def test_a_session_gone_on_the_node_is_made_again_at_run_access(monkeypatch):
    """At "run" the probe can't read sessions (403); the node then refuses the run
    in the stale session, and a new one is made and told the whole chat."""
    _homelab()
    made, runs = [], []

    def api(n, method, path, body=None, timeout=15, query=""):
        if path.startswith("/local/sessions/"):
            raise node_client.NodeError("no access", 403)
        if path == "/local/sessions":
            made.append(1)
            return {"session": {"id": "fresh-sid"}}
        if path == "/local/run":
            runs.append(body)
            if body["session_id"] == "stale-sid":
                raise node_client.NodeError(
                    "run in a session this device made here", 403
                )
            return {"job_id": "rj2", "session_id": body["session_id"]}
        return {
            "status": "done",
            "events": [],
            "next_cursor": 0,
            "pending": [],
            "result": "ok",
        }

    s = _following(monkeypatch, api)
    t = uuid.uuid4().hex
    store.start_turn(s["id"], t, "an earlier turn there", [], runtime="node:homelab")
    store.finish_turn(t, "done", 0, 1)
    node_run.remember_remote(s["id"], "homelab", "stale-sid")
    job = runner.start_streaming_job(
        CHAT, "again", [], session_id=s["id"], origin="dashboard"
    )
    assert job.exited.wait(5) and job.status == "done", job.error_msg
    assert made == [1] and [r["session_id"] for r in runs] == ["stale-sid", "fresh-sid"]
    assert "an earlier turn there" in runs[1]["prompt"], (
        "the new session is told the chat"
    )
    assert node_run.meta(store.get_session(s["id"]))["remote"]["homelab"] == "fresh-sid"


def test_a_device_runs_in_and_reads_the_uploads_of_only_the_sessions_it_made(monkeypatch):
    from bridge.dashboard.server import _via_owns, _via_owns_upload

    theirs = store.create_session(CHAT, "/org/repo", origin="node:dev1")
    mine = store.create_session(CHAT, "/org/repo", origin="dashboard")
    assert _via_owns(None, mine["id"]) and _via_owns(None, None), (
        "this machine: anything"
    )
    assert _via_owns("dev1", theirs["id"])
    assert not _via_owns("dev1", mine["id"]), "the owner's own chat"
    assert not _via_owns("dev2", theirs["id"]), "another device's"
    assert not _via_owns("dev1", None), "a fresh session"

    def upload(folder):
        d = os.path.join(config.UPLOAD_DIR, folder)
        os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "a.png"), "wb").close()
        return os.path.join(d, "a.png")

    # A running turn's pictures, by its job.
    jobs = {name: runner.Job(uuid.uuid4().hex, CHAT, s["id"])
            for name, s in (("theirs", theirs), ("mine", mine))}
    paths = {name: upload(j.id) for name, j in jobs.items()}
    monkeypatch.setattr(
        runner,
        "get_job",
        lambda jid: next((j for j in jobs.values() if j.id == jid), None),
    )
    assert _via_owns_upload("dev1", paths["theirs"])
    assert not _via_owns_upload("dev1", paths["mine"]), "the owner's own chat"
    assert not _via_owns_upload("dev2", paths["theirs"])
    assert not _via_owns_upload("dev1", "/etc/passwd")
    # A finished turn's pictures stay readable by the device that ran it: the job is
    # gone once the turn ends; its folder is named by the turn's id, which the store
    # still has. A mirror's history is all finished turns.
    monkeypatch.setattr(runner, "get_job", lambda jid: None)
    for name, s in (("theirs", theirs), ("mine", mine)):
        tid = uuid.uuid4().hex
        store.start_turn(s["id"], tid, "go", [])
        paths[name] = upload(tid)
    assert _via_owns_upload("dev1", paths["theirs"])
    assert not _via_owns_upload("dev1", paths["mine"]), "the owner's own chat"
    assert not _via_owns_upload("dev1", os.path.join(config.UPLOAD_DIR, "nope", "a.png"))


def test_a_wait_there_ends_for_a_new_prompt_even_when_the_node_is_gone(monkeypatch):
    """A new prompt ends the node's wait. With the node not answering (a laptop lid),
    the slot comes free at once, not after NODE_GRACE: the chat may have moved here.
    The jobs monitor says what it waits on, not "0 background commands"."""
    _homelab()
    down = {"on": False}

    def api(n, method, path, body=None, timeout=15, query=""):
        if down["on"]:
            raise node_client.NodeError("can't reach it")
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        return {
            "status": "done",
            "waiting": True,
            "events": [],
            "next_cursor": 0,
            "pending": [],
            "result": "started",
        }

    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(
        CHAT, "build it", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while not job.bg_waiting() and time.time() < deadline:
        time.sleep(0.01)
    assert job.bg_waiting()
    act = job.activity()
    assert act["state"] == "background" and "0" not in act["label"]
    down["on"] = True
    t0 = time.monotonic()
    assert runner.end_bg_wait(s["id"])
    assert time.monotonic() - t0 < 5 and job.exited.wait(5)
    assert not state.is_running(s["id"]) and not job.interrupted


def test_a_failed_answer_leaves_the_card_waiting_and_a_refused_steer_is_reported(monkeypatch):
    fake = FakeNode()

    def api(node, method, path, body=None, timeout=15, query=""):
        if path.endswith("/respond"):
            raise node_client.NodeError("can't reach it")
        if path.endswith("/steer"):
            raise node_client.NodeError("nothing running", status=409)
        if path.endswith("/interrupt"):
            fake.answered = True
            return {}
        return fake.api(node, method, path, body, timeout, query)

    _homelab()
    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(
        CHAT, "do the thing", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while not job.pending and time.time() < deadline:
        time.sleep(0.01)
    assert not job.respond("q1", answers=[])
    while not job.pending and time.time() < deadline:      # away while the answer was under way, back at the next look
        time.sleep(0.01)
    assert "q1" not in job.resolved and job.pending, "still there to answer"
    assert runner.steer(s["id"], "go left") is False, "a steer the node refuses is reported"
    assert job.interrupt()
    assert job.exited.wait(5)


def test_a_steer_here_goes_to_the_nodes_turn_and_is_stored_once(monkeypatch):
    """Steering a chat whose turn runs on a node: runner.steer forwards it to the
    node's job, and the steer row is the node's echo, not a second one here."""
    fake = FakeNode()
    steered = []

    def api(node, method, path, body=None, timeout=15, query=""):
        if path == "/local/run/remotejob1/steer":
            assert body.pop("said_ago") >= 0       # when it was said (tests/test_said_order.py)
            steered.append(body)
            return {"ok": True}
        snap = fake.api(node, method, path, body, timeout, query)
        if path == "/local/run/remotejob1" and steered and isinstance(snap, dict):
            # The node's journal with the steer it took, after the question.
            evs = [{"type": "text", "text": "working on it"},
                   {"type": "question", "request_id": "q1", "questions": [{"question": "Which?"}]},
                   {"type": "steer", "text": steered[0]["text"], "images": []}]
            if fake.answered:
                evs += [{"type": "question_answered", "request_id": "q1", "answers": []},
                        {"type": "result", "result": "done there"}]
            cursor = int(query.split("=")[1])
            snap = {**snap, "events": evs[cursor:], "next_cursor": len(evs)}
        return snap

    _homelab()
    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(
        CHAT, "do the thing", [], session_id=s["id"], origin="dashboard"
    )
    deadline = time.time() + 5
    while not job.pending and time.time() < deadline:
        time.sleep(0.01)
    assert runner.steer(s["id"], "go left instead", sent_by="dashboard") is True
    assert steered == [{"text": "go left instead", "sent_by": "dashboard"}]
    # One the queue sends in for the bridge says nobody typed it (butler.user_spoke).
    from bridge import queue_manager
    assert queue_manager._default_steer(s["id"], "MCP loaded", [], sent_by="mystical:mcp") is True
    assert steered[1:] == [{"text": "MCP loaded", "sent_by": "mystical:mcp", "auto": True}]
    deadline = time.time() + 5
    while not any(e.get("type") == "steer" for e in job.events) and time.time() < deadline:
        time.sleep(0.01)
    assert job.respond("q1", answers=[])
    assert job.exited.wait(5)
    steers = [e for e in job.events if e.get("type") == "steer"]
    assert [e["text"] for e in steers] == ["go left instead"], "stored once, from the node"
    assert runner.steer(s["id"], "too late") is False, "the turn is over"
    assert len(steered) == 2


def test_the_nodes_steer_route_steers_only_its_own_running_job(monkeypatch):
    """POST /local/run/<job>/steer on the node: into that job's turn, by the
    device that owns the chat; 404 for another's, 409 once it's over."""
    from bridge.dashboard import server as dash

    mine = store.create_session(CHAT, "/tmp/p", origin="node:dev1")
    job = runner.Job("nodesteerjob1", CHAT, mine["id"])
    job.status = "running"
    calls = []
    monkeypatch.setattr(runner, "get_job", lambda jid: job if jid == job.id else None)
    monkeypatch.setattr(runner, "steer", lambda sid, text, paths=None, sent_by=None, **k: (calls.append((sid, text)), True)[1])
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    monkeypatch.setattr(dash, "_via", lambda handler: box.get("via"))
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)

    box["via"] = "dev1"
    h._steer_job(job.id, {"text": "go left"})
    assert box["code"] == 200 and calls == [(mine["id"], "go left")]
    box["via"] = "dev2"
    h._steer_job(job.id, {"text": "go left"})
    assert box["code"] == 404
    box["via"] = "dev1"
    h._steer_job(job.id, {"text": "  "})
    assert box["code"] == 400
    job.status = "done"
    h._steer_job(job.id, {"text": "go left"})
    assert box["code"] == 409 and len(calls) == 1


def test_the_certificate_is_made_once_when_two_ask_at_once():
    # `mystical setup` makes it right after saving a reach, as the bridge's supervisor
    # opens the port: two openssl runs on one .tmp pair could leave a mismatched key.
    import threading

    runs = []

    def fake_openssl(cmd, **kw):
        runs.append(cmd)
        time.sleep(0.2)
        for flag in ("-keyout", "-out"):
            with open(cmd[cmd.index(flag) + 1], "w") as f:
                f.write(str(len(runs)))
        return subprocess.CompletedProcess(cmd, 0, "", "")

    got = []
    ts = [
        threading.Thread(
            target=lambda: got.append(node_trust.ensure_cert(fake_openssl))
        )
        for _ in range(2)
    ]
    for t in ts:
        t.start()
    for t in ts:
        t.join(5)
    assert len(runs) == 1 and len(got) == 2 and got[0] == got[1]


def test_a_chat_made_for_a_node_comes_here_with_a_new_chats_mode_in_its_own_folder(monkeypatch):
    # Made with no cwd, mode or profile (create_remote_session): back here it runs
    # like a new chat here, not in the CLI's ask-for-everything mode.
    from bridge import profiles

    monkeypatch.setattr(profiles, "claude_default", lambda project: None)
    _homelab()
    s = node_api.create_remote_session(
        CHAT, {"project": "/org/repo", "node": "homelab"}
    )
    assert s["permission_mode"] is None and node_run.current(s) == "homelab"
    node_run.set_node(s, "")
    back = store.get_session(s["id"])
    assert node_run.current(back) == ""
    assert back["permission_mode"] == config.NEW_SESSION_PERMISSION_MODE
    # A chat that had a home here keeps whatever it had.
    t = store.create_session(CHAT, "/org/repo", origin="telegram", cwd="/tmp")
    node_run.set_node(t, "homelab")
    node_run.set_node(store.get_session(t["id"]), "")
    assert store.get_session(t["id"])["permission_mode"] is None
    # No cwd (create_remote_session): back here it must run in its own project's
    # folder, not the caller's project dir (Telegram's or the Mini App's active one),
    # which is what runner._finalize_run_context falls back to without a cwd.
    rel = "/nodes-" + uuid.uuid4().hex[:8]
    os.makedirs(os.path.join(config.BASE_PATH, rel.lstrip("/")))
    s = node_api.create_remote_session(CHAT, {"project": rel, "node": "homelab"})
    assert s["cwd"] is None
    node_run.set_node(s, "")
    back = store.get_session(s["id"])
    own = os.path.realpath(os.path.join(config.BASE_PATH, rel.lstrip("/")))
    assert back["cwd"] == own
    other = os.path.join(config.BASE_PATH, "elsewhere")
    os.makedirs(other, exist_ok=True)
    _s, cwd, _p = runner._finalize_run_context(
        back, other, permission_mode=None, origin=None
    )
    assert cwd == own


def test_a_turn_a_device_sent_isnt_resumed_here_behind_its_back(monkeypatch):
    # The device follows this job only: a resume would run unseen there and hold the
    # chat's slot, so its next prompt would be refused as busy.
    s = store.create_session(CHAT, "/org/repo", origin="node:dev1", cwd="/tmp")
    store.set_claude_session_id(s["id"], "c-dev1")
    started = []
    monkeypatch.setattr(
        runner, "start_streaming_job", lambda *a, **k: started.append(a) or object()
    )
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    job = runner.Job("jdev1", CHAT, s["id"])
    job.status = "error"
    assert runner._maybe_auto_resume(job, "/tmp", None, None) is False
    assert not started


# ── second review: removal, platforms, addresses ─────────────────────────────


class _Conn:
    def close(self):
        pass


def test_a_node_that_removed_this_device_says_so_here(monkeypatch):
    _homelab()
    answer = {"status": 401, "why": "unpaired"}
    monkeypatch.setattr(node_client, "_connect", lambda *a: (_Conn(), "f" * 64))
    monkeypatch.setattr(
        node_client,
        "_exchange",
        lambda *a: (
            answer["status"],
            json.dumps({"error": "not paired", "why": answer["why"]}).encode(),
            "application/json",
        ),
    )
    with pytest.raises(node_client.NodeError) as e:
        node_client.api("homelab", "GET", "/local/projects")
    assert e.value.status == 401 and "pair with it again" in str(e.value)
    r = node_api.overview(None)["remotes"][0]
    assert r["online"] is False and r["refused"]
    # A clock off by minutes (a machine just woken) isn't a removal.
    answer["why"] = "clock"
    node_client.forget("homelab")
    r = node_api.overview(None)["remotes"][0]
    assert r["online"] is False and "refused" not in r


def test_removing_a_device_stops_its_turns_here(monkeypatch):
    _pair_locally()
    theirs = store.create_session(CHAT, "/org/repo", origin="node:dev1")
    mine = store.create_session(CHAT, "/org/repo", origin="dashboard")
    stopped = []

    class J:
        status = "running"
        interrupted = False

        def __init__(self, sid):
            self.store_session_id = sid

        def bg_waiting(self):
            return False

        def interrupt(self):
            stopped.append(self.store_session_id)
            return True

    jobs = {"a": J(theirs["id"]), "b": J(mine["id"])}
    monkeypatch.setattr(runner, "_jobs", jobs)
    # Its network off, its level down: nothing running is stopped.
    for change in ({"network": "off"}, {"network": "lan", "level": "work"}, {"level": "run"}):
        assert node_api.post({"action": "peer_access", "id": "dev1", **change}, CHAT, via=None)[1] == 200
    assert node_api.post({"action": "peers_off"}, CHAT, via=None)[1] == 200 and stopped == []
    # Removed: the turns of the chats it made, not one in the owner's own chat, whoever sent that.
    node_trust.set_peer_access("dev1", "lan", "admin")
    from bridge.dashboard import server
    assert server._via_owns("dev1", mine["id"]), "it could carry that chat on"
    out, code = node_api.post({"action": "peer_remove", "id": "dev1"}, CHAT, via=None)
    assert code == 200 and stopped == [theirs["id"]]


def test_a_reset_in_a_terminal_stops_the_forgotten_devices_turns(monkeypatch):
    # `mystical access reset` runs in another process: it forgets the pairings in
    # nodes.json, and the running bridge's supervisor stops what those devices had
    # going here, as REMOVE does. Once each: a REMOVE here already stopped its own.
    _pair_locally()
    theirs = store.create_session(CHAT, "/org/repo", origin="node:dev1")
    mine = store.create_session(CHAT, "/org/repo", origin="dashboard")
    stopped = []

    class J:
        status = "running"
        interrupted = False

        def __init__(self, sid):
            self.store_session_id = sid

        def bg_waiting(self):
            return False

        def interrupt(self):
            stopped.append(self.store_session_id)
            self.interrupted = True
            return True

    monkeypatch.setattr(runner, "_jobs", {"a": J(theirs["id"]), "b": J(mine["id"])})
    monkeypatch.setattr(node_peer.Supervisor, "_open", lambda self, port: None)
    sup = node_peer.Supervisor()
    sup.tick()
    assert stopped == [], "a device still paired keeps its turns"
    node_trust.reset_access()
    sup.tick()
    assert stopped == [theirs["id"]]
    sup.tick()
    assert stopped == [theirs["id"]], "stopped once"


def test_a_picture_from_the_node_is_drawn_from_there_only_as_a_picture(monkeypatch):
    # Served from this dashboard's origin, typed by extension: an SVG or HTML file
    # from another machine would run here as this page.
    from bridge import node_content

    node_content._cache.clear()
    asked = []

    def call(node, method, path, body=None, timeout=0, query=""):
        asked.append((node, path, query))
        return 200, b"\x89PNG", "image/svg+xml"

    monkeypatch.setattr(node_client, "call", call)
    assert node_content.fetch("homelab", "/up/x/shot.svg") is None
    assert node_content.fetch("homelab", "/up/x/page.html") is None
    assert node_content.fetch("homelab", "/up/x/noext") is None
    assert asked == [], "not even asked for"
    assert node_content.fetch("homelab", "/up/x/shot.png") == (b"\x89PNG", "image/png"), "typed here, not by the node"
    assert asked == [("homelab", "/node/api/attachment", "path=%2Fup%2Fx%2Fshot.png")]
    node_content.fetch("homelab", "/up/x/shot.png")
    assert len(asked) == 1, "a second look within a few minutes is the same picture"
    # A turn on a node keeps its pictures there, marked as the node's.
    job = type("J", (), {"node": "homelab", "resolved": set()})()
    ev = node_run._mirror(job, {"type": "figure", "images": ["/up/t1/a.png", ""], "seq": 4})
    assert ev["images"] == ["node:homelab:/up/t1/a.png"]
    assert "seq" not in ev
    assert node_content.unmark(ev["images"][0]) == ("homelab", "/up/t1/a.png")
    assert node_content.unmark("node:homelab:relative") is None
    assert node_content.unmark("/up/t1/a.png") is None


def test_a_nodes_new_address_keeps_its_pairing(monkeypatch):
    _homelab()
    node_client._mark("homelab", False)

    def asleep(*a, **k):
        raise node_client.NodeError("unreachable")

    monkeypatch.setattr(node_client, "call_json", asleep)
    was = node_trust.remote("homelab")
    out, code = node_api.post(
        {
            "action": "remote_update",
            "id": "homelab",
            "host": "100.64.0.7",
            "port": 8792,
        },
        CHAT,
        via=None,
    )
    r = node_trust.remote("homelab")
    assert code == 200 and r["host"] == "100.64.0.7" and r["transport"] == "tailscale"
    assert out["remotes"][0]["online"] is False, (
        "the last answer, from the old address, is forgotten"
    )
    assert r["before"]["host"] == was["host"], "it never answered at the new one"
    assert r["fingerprint"] == "f" * 64, "still pinned to the same certificate"
    assert (
        node_api.post(
            {"action": "remote_update", "id": "homelab", "host": "8.8.8.8"},
            CHAT,
            via=None,
        )[1]
        == 400
    )


def test_the_tailscale_cli_is_found_where_macos_and_windows_keep_it_and_its_peers_read(monkeypatch):
    mac = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    monkeypatch.setattr(os.path, "isfile", lambda p: p == mac)
    monkeypatch.setattr(os, "access", lambda p, m: p == mac)
    assert node_discovery.tailscale_cli(which=lambda c: None) == mac
    assert (
        node_discovery.tailscale_cli(
            which=lambda c: "/mnt/c/x/tailscale.exe" if c == "tailscale.exe" else None
        )
        == mac
    ), "a bundle that's there comes before interop"
    monkeypatch.setattr(os.path, "isfile", lambda p: False)
    assert (
        node_discovery.tailscale_cli(
            which=lambda c: "/mnt/c/x/tailscale.exe" if c == "tailscale.exe" else None
        )
        == "/mnt/c/x/tailscale.exe"
    )
    assert node_discovery.tailscale_cli(which=lambda c: None) is None
    assert node_discovery.tailscale_peers(cli=None) == []
    # The peers are the online ones, at their IPv4 address.
    out = json.dumps(
        {
            "Peer": {
                "a": {
                    "Online": True,
                    "HostName": "mini",
                    "TailscaleIPs": ["100.64.0.2", "fd7a::2"],
                },
                "b": {"Online": False, "HostName": "off", "TailscaleIPs": ["100.64.0.3"]},
            }
        }
    )

    class R:
        stdout = out

    got = node_discovery.tailscale_peers(run=lambda *a, **k: R(), cli="tailscale")
    assert got == [{"host": "100.64.0.2", "label": "mini"}]
    # tailscale.exe on a bridge in WSL runs through a socket to Windows, which a service has none of.
    seen = {}
    monkeypatch.setattr(node_discovery.wsl, "windows_env", lambda env=None: {"WSL_INTEROP": "/run/WSL/11_interop"})
    node_discovery.tailscale_peers(run=lambda *a, **k: seen.update(k) or R(), cli="tailscale.exe")
    assert seen["env"] == {"WSL_INTEROP": "/run/WSL/11_interop"}


def test_wsl_and_macos_say_what_stops_the_node_port(monkeypatch):
    class R:
        def __init__(self, out):
            self.stdout = out

    monkeypatch.setattr(sys, "platform", "linux")
    plain = node_trust.platform_warning(read_file=lambda p: "6.8.0-arch", run=None)
    assert plain is None
    wsl = lambda p: "5.15.167.4-microsoft-standard-WSL2"  # noqa: E731
    nat = node_trust.platform_warning(read_file=wsl, run=lambda *a, **k: R("nat\n"))
    assert "mirrored" in nat and "portproxy" in nat
    mirrored = node_trust.platform_warning(
        read_file=wsl, run=lambda *a, **k: R("mirrored")
    )
    assert "firewall" in mirrored and str(node_trust.access()["port"]) in mirrored

    def no_wslinfo(*a, **k):
        raise FileNotFoundError("wslinfo")

    assert "mirrored" in node_trust.platform_warning(read_file=wsl, run=no_wslinfo)


_FW_ON = "Firewall is enabled. (State = 1)"
_NO_LID = '"AppleClamshellCausesSleep" = No\n"SleepDisabled" = No\n'
_LID = '    "AppleClamshellCausesSleep" = Yes\n    "SleepDisabled" = No\n'
_PY_APP = (
    "/opt/homebrew/Cellar/python@3.15/3.15.0_1/Frameworks/Python.framework"
    "/Versions/3.15/Resources/Python.app"
)


def _mac(state=_FW_ON, blockall="disabled", apps="", root=_NO_LID):
    """A Mac's socketfilterfw and ioreg, as the warning asks them."""

    def run(cmd, **kw):
        if cmd[0] == "ioreg":
            out = root
        else:
            out = {
                "--getglobalstate": state,
                "--getblockall": f"Firewall has block all state set to {blockall}.",
                "--listapps": f"Total number of apps = 9 \n{apps}",
            }[cmd[-1]]
        return subprocess.CompletedProcess(cmd, 0, out, "")

    return run


def _listed(path, rule="Allow"):
    return f"1 : {path} \n             ({rule} incoming connections)\n"


def test_macos_names_the_python_app_that_listens_until_the_firewall_lets_it_in(
    monkeypatch,
):
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(
        node_trust, "own_program", lambda: _PY_APP + "/Contents/MacOS/Python"
    )
    said = node_trust.platform_warning(run=_mac())
    # Homebrew's bin/python3.15 re-executes Python.app, which is what listens: a
    # rule for the launcher (what sys.executable names) lets nothing in.
    assert f"--add {_PY_APP} && sudo " in said and f"--unblockapp {_PY_APP} " in said
    assert "bin/python" not in said and "\n" not in said
    assert node_trust.platform_warning(run=_mac(apps=_listed(_PY_APP))) is None
    other = _listed("/usr/bin/python3") + _listed("/Applications/Steam Helper.app")
    assert "--add" in node_trust.platform_warning(run=_mac(apps=other))
    blocked = node_trust.platform_warning(run=_mac(apps=_listed(_PY_APP, "Block")))
    assert "--add" not in blocked and f"--unblockapp {_PY_APP} " in blocked
    off = _mac(state="Firewall is disabled. (State = 0)")
    assert node_trust.platform_warning(run=off) is None
    for every in (_mac(blockall="enabled"), _mac(state="(State = 2)")):
        assert "Block all incoming connections" in node_trust.platform_warning(
            run=every
        )
    monkeypatch.setattr(
        node_trust, "own_program", lambda: "/Users/a b/py.app/Contents/MacOS/py"
    )
    assert "--add '/Users/a b/py.app' && " in node_trust.platform_warning(run=_mac())
    assert node_trust.firewall_app("/usr/bin/python3") == "/usr/bin/python3"


def test_a_macbook_whose_lid_would_sleep_it_says_how_to_keep_it_up(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(
        node_trust, "own_program", lambda: _PY_APP + "/Contents/MacOS/Python"
    )
    off = "Firewall is disabled. (State = 0)"
    lid = node_trust.platform_warning(run=_mac(state=off, root=_LID))
    assert "sudo pmset -a disablesleep 1" in lid and "disablesleep 0" in lid
    # Sleep turned off, an external display on power, or no lid at all.
    for root in (_LID.replace('"SleepDisabled" = No', '"SleepDisabled" = Yes'), _NO_LID, ""):
        assert node_trust.platform_warning(run=_mac(state=off, root=root)) is None
    both = node_trust.platform_warning(run=_mac(root=_LID)).split("\n\n")
    assert len(both) == 2 and "firewall" in both[0] and "lid" in both[1]


def test_a_mac_node_on_power_holds_off_idle_sleep_while_its_port_is_open(
    monkeypatch,
):
    monkeypatch.setattr(sys, "platform", "darwin")
    held, power = [], ["Now drawing from 'AC Power'"]

    class P:
        def __init__(self, cmd, **kw):
            self.cmd, self.code = cmd, None
            held.append(self)

        def poll(self):
            return self.code

        def terminate(self):
            self.code = -15

        def wait(self, timeout=None):
            return self.code

        def kill(self):
            self.code = -9

    def run(cmd, **kw):
        assert cmd == ["pmset", "-g", "ps"]
        return subprocess.CompletedProcess(cmd, 0, power[0], "")

    awake = node_peer.Awake(popen=P, run=run)
    awake.EVERY = 0
    awake.want(False)
    assert held == []
    awake.want(True)
    assert held[0].cmd == ["caffeinate", "-i", "-w", str(os.getpid())]
    awake.want(True)
    assert len(held) == 1, "held once, not started again every tick"
    held[0].code = 0
    awake.want(True)
    assert len(held) == 2, "started again when something ended it"
    power[0] = "Now drawing from 'Battery Power'"
    awake.want(True)
    assert held[1].code == -15, "on battery it lets go"
    power[0] = "Now drawing from 'AC Power'"
    awake.want(True)
    awake.want(False)
    assert held[2].code == -15, "the port closed"
    sup = node_peer.Supervisor()
    sup._awake = awake
    awake.want(True)
    sup.stop()
    assert held[3].code == -15, "a ⟳ re-executes under this pid: stop lets go first"
    awake.want(True)
    assert len(held) == 4, "and a tick still running after it starts nothing"
    monkeypatch.setattr(sys, "platform", "linux")
    linux = node_peer.Awake(popen=P, run=run)
    linux.want(True)
    assert len(held) == 4, "a Mac only"


def test_the_certificate_is_made_in_two_steps_where_req_cant_make_an_ec_key():
    runs = []

    def libressl(cmd, **kw):
        runs.append(cmd[1])
        if cmd[1] == "req" and "-newkey" in cmd:
            return subprocess.CompletedProcess(cmd, 1, "", "no parameters set")
        out = cmd[cmd.index("-out") + 1]
        with open(out, "w") as f:
            f.write(cmd[1])
        return subprocess.CompletedProcess(cmd, 0, "", "")

    crt, key = node_trust.ensure_cert(libressl)
    assert runs == ["req", "ecparam", "req"]
    assert open(key).read() == "ecparam" and open(crt).read() == "req"
    assert oct(os.stat(key).st_mode & 0o777) == "0o600"


def test_the_node_port_binds_ipv4_where_ipv6_is_off(monkeypatch):
    import errno
    import ssl

    real = node_peer._Server._make

    def make(self, family, addr):
        if family == socket.AF_INET6:
            raise OSError(errno.EADDRNOTAVAIL, "Cannot assign requested address")
        return real(self, family, addr)

    monkeypatch.setattr(node_peer._Server, "_make", make)
    srv = node_peer._Server(("::", 0), ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER))
    try:
        assert srv.address_family == socket.AF_INET and srv.server_address[1]
    finally:
        srv.server_close()


def test_a_busy_node_is_asked_again_while_its_last_turn_lets_go(monkeypatch):
    calls = []

    def api(node, method, path, body=None, timeout=15, query=""):
        calls.append(path)
        if len(calls) < 3:
            raise node_client.NodeError("busy", 409)
        return {"job_id": "j"}

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run.time, "sleep", lambda s: None)

    class J:
        node, stop_asked = "n", False

    assert node_run._post_run(J(), {"prompt": "p"}) == {"job_id": "j"}
    assert len(calls) == 3
    # Done here as soon as the node answers, so the queue sends the next prompt at
    # once; there the child can live on for a background shell until BG_SHELL_GRACE
    # and the kill after it, holding the slot. The busy retry has to outlast that,
    # or the queued prompt fails as "already running a turn".
    assert node_run.BUSY_RETRY_S > runner.BG_SHELL_GRACE + runner.INTERRUPT_KILL + 5


def test_a_copy_of_a_chat_on_a_node_runs_there_and_is_told_everything():
    # DUPLICATE: the copy stays on the node (a project only the node has can't run
    # here), with no session of its own there yet, so its first turn there makes one
    # and is told the whole chat, never continuing the original's.
    _homelab()
    s = node_api.create_remote_session(CHAT, {"project": "@homelab/srv/app"})
    node_run.remember_remote(s["id"], "homelab", "their-session")
    copy = store.duplicate(s["id"])
    m = node_run.meta(copy)
    assert node_run.current(copy) == "homelab"
    assert m["project"] == {"homelab": "/srv/app"} and m["remote"] == {}
    # A chat that never left this machine copies as one.
    local = store.create_session(CHAT, "/org/repo")
    assert store.duplicate(local["id"]).get("node") is None


def test_the_terminal_commands_use_the_db_the_bridge_uses(monkeypatch, tmp_path):
    # Settings ▸ System can move BRIDGE_DB, and nodes.json sits beside it. The bridge
    # applies that at its start; `mystical access reset` (the way back in after a
    # lock-out) has to as well, or it resets a nodes.json the bridge never reads.
    from bridge import envsettings

    moved = tmp_path / "moved"
    moved.mkdir()
    monkeypatch.setattr(
        node_trust, "state_dir", lambda: os.path.dirname(config.BRIDGE_DB)
    )
    monkeypatch.setattr(
        envsettings,
        "apply",
        lambda: monkeypatch.setattr(config, "BRIDGE_DB", str(moved / "bridge.db")),
    )
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "env" / "bridge.db"))
    envsettings.apply()  # what the running bridge did at its start
    node_trust.open_pairing("lan")
    assert node_trust.port_open()
    assert (moved / "nodes.json").exists()
    monkeypatch.setattr(
        config, "BRIDGE_DB", str(tmp_path / "env" / "bridge.db")
    )  # .env's

    assert node_setup.main(["access", "reset"]) == 0
    monkeypatch.setattr(config, "BRIDGE_DB", str(moved / "bridge.db"))
    assert not node_trust.port_open() and node_trust.pairing_state() is None
    assert not (tmp_path / "env" / "nodes.json").exists()


def test_a_file_sent_to_the_node_keeps_its_name_there(tmp_path):
    # The node saves what it's sent by the data URL's mime and name
    # (miniapp.server._save_images): without the name, a .csv attached here landed
    # there as shot1.png and the agent read it as a picture.
    from bridge.miniapp import server as miniapp

    d = tmp_path / "here"
    d.mkdir()
    csv = d / "1-budget q3.csv"
    csv.write_bytes(b"a,b\n1,2\n")
    png = d / "shot2.png"
    png.write_bytes(b"\x89PNG\r\n")
    urls = [node_run._data_url(str(csv)), node_run._data_url(str(png))]
    saved = miniapp._save_images("job-there", urls)
    assert [os.path.basename(p) for p in saved] == ["1-budget_q3.csv", "2-shot2.png"]
    assert open(saved[0], "rb").read() == b"a,b\n1,2\n"


def test_the_bot_never_continues_a_chat_a_device_runs_here():
    """On the node: a message with no session (the bot, a run sent with none) takes the
    project's latest chat, and that must not be one a paired device made here. Its
    next turn there would resume the agent session holding the owner's message."""
    mine = store.create_session(CHAT, "/org/shared", origin="dashboard")
    time.sleep(0.01)
    theirs = store.create_session(CHAT, "/org/shared", origin="node:dev1")
    assert store.get_session(theirs["id"])["updated"] >= mine["updated"]
    got = store.latest_session(CHAT, "/org/shared")
    assert got and got["id"] == mine["id"]
    # Only theirs in a project: a fresh one for the owner, never theirs.
    store.create_session(CHAT, "/org/guest-only", origin="node:dev1")
    assert store.latest_session(CHAT, "/org/guest-only") is None


def test_a_turn_given_up_mid_wait_doesnt_read_as_waiting_after_it_ends(monkeypatch):
    """The node stops answering while its turn waits there, and NODE_GRACE runs out:
    the turn ends here, and the queue's next prompt, started from its end, must not
    take it for a turn still waiting (an interrupt to a gone node, its timeout first)."""
    _homelab()
    monkeypatch.setattr(node_run, "NODE_GRACE", 0)
    monkeypatch.setattr(node_run.time, "sleep", lambda s: None)
    down = {"on": False}
    seen = {}

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        if path.endswith("/interrupt"):
            seen["interrupt"] = True
            raise node_client.NodeError("can't reach it")
        if down["on"]:
            raise node_client.NodeError("can't reach it")
        down["on"] = True  # answers once, waiting, then is gone
        return {
            "status": "done",
            "waiting": True,
            "events": [],
            "next_cursor": 0,
            "pending": [],
            "result": "started",
        }

    s = _following(monkeypatch, api)
    from bridge import queue_manager

    def done(sid, *a, **k):
        seen["waiting_at_end"] = runner._latest_jobs()[sid].bg_waiting()

    monkeypatch.setattr(queue_manager, "notify_job_done", done)
    job = runner.start_streaming_job(
        CHAT, "build it", [], session_id=s["id"], origin="dashboard"
    )
    assert job.exited.wait(5)
    assert seen.get("waiting_at_end") is False and "interrupt" not in seen
    assert job.status == "done" and not state.is_running(s["id"])


# ── a restart here mid-turn ──────────────────────────────────────────────────


def _wait(cond, secs=5):
    deadline = time.time() + secs
    while not cond() and time.time() < deadline:
        time.sleep(0.01)
    return cond()


def _follow_of(tid):
    from contextlib import closing

    with closing(store._connect()) as c:  # noqa: SLF001
        r = c.execute("SELECT follow FROM turns WHERE id=?", (tid,)).fetchone()
    return json.loads(r["follow"]) if r and r["follow"] else None


def test_a_turn_on_a_node_keeps_where_its_follow_is_and_forgets_it_at_its_end(monkeypatch):
    """The cursor saved is past events already stored, and gone once the turn ends."""
    _homelab()
    node = {"done": False}
    evs = [{"type": "text", "text": "one"}, {"type": "text", "text": "two"}]

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        cursor = int(query.split("=")[1])
        out = {"events": evs[cursor:], "next_cursor": len(evs), "pending": []}
        return {**out, "status": "done", "result": "ok"} if node["done"] else {**out, "status": "running"}

    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(CHAT, "go", [], session_id=s["id"], origin="dashboard")
    assert _wait(lambda: (_follow_of(job.id) or {}).get("cursor") == 2)
    assert _follow_of(job.id) == {"node": "homelab", "job": "rj", "cursor": 2}
    assert [e["text"] for e in store.events_of_turn(s["id"], job.id) if e["type"] == "text"] == ["one", "two"]
    node["done"] = True
    assert job.exited.wait(5) and job.status == "done"
    assert _wait(lambda: _follow_of(job.id) is None), "forgotten at the turn's end"


@pytest.mark.parametrize("old", [False, True])
def test_a_card_on_a_node_shows_its_whole_command_here(monkeypatch, old):
    """Live and in the history, from a node on this code or on code from before `cmd`."""
    from bridge import askcmd

    _homelab()
    text = "cat <<'EOF' > a\n  it's  kept\nEOF\n" + "echo step\n" * 3000 + "git push origin HEAD"
    base = {"request_id": "r1", "tool_name": "Bash", "summary": text[:120]}
    entry = {**base, "kind": "permission", "input": {"command": text}}
    ev = {**base, "type": "permission", "detail": text[:16000]}
    if not old:
        entry.update(askcmd.fields(text, text[:120]))
        ev.update(askcmd.fields(text, text[:120]))
    node = {"done": False}

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        cursor = int(query.split("=")[1])
        out = {"events": [ev][cursor:], "next_cursor": 1}
        return ({**out, "status": "done", "pending": [], "result": "ok"} if node["done"]
                else {**out, "status": "running", "pending": [entry]})

    s = _following(monkeypatch, api)
    job = runner.start_streaming_job(CHAT, "go", [], session_id=s["id"], origin="dashboard")
    assert _wait(lambda: askcmd.find(s["id"], job.id, "r1"))
    assert askcmd.find(s["id"], job.id, "r1")["text"] == text
    node["done"] = True
    assert job.exited.wait(5)
    runner._drain_journal()
    kept = next(e for e in store.events_of_turn(s["id"], job.id) if e["type"] == "permission")
    assert askcmd.record({**kept, "kind": "permission"})["text"] == text


@pytest.mark.parametrize("rid, command", [("cx-0", ""), ("gw-0", "g" * 2000)])
def test_an_older_nodes_partial_command_gets_no_allow_on_telegram(monkeypatch, rid, command):
    """The whole way: its card, as code before `cmd` made it, mirrored here and pinged."""
    from bridge import telegram, tgask

    _homelab()
    entry = {"request_id": rid, "kind": "permission", "tool_name": "Bash", "summary": (command or "wants the network")[:200],
             "input": {"command": command}, "codex_params": {"command": "KEY=raw-value"}}
    sent = []
    monkeypatch.setattr(config, "TOKEN", "t")
    monkeypatch.setattr(telegram, "send", lambda chat, text, kb=None, **k: sent.append((text, kb)) or {"message_id": 1})
    node = {"done": False}

    def api(n, method, path, body=None, timeout=15, query=""):
        if path == "/local/sessions":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run":
            return {"job_id": "rj", "session_id": "remote-sid"}
        out = {"events": [], "next_cursor": 0}
        return ({**out, "status": "done", "pending": [], "result": "ok"} if node["done"]
                else {**out, "status": "running", "pending": [entry]})

    s = _following(monkeypatch, api)
    # The rest of notify_awaiting is whether you're at a desk; this is the ping it then sends.
    monkeypatch.setattr(runner, "notify_awaiting", lambda chat, sid, kind, body, *, job_id, request_id:
                        tgask.ping(chat, sid, job_id, request_id))
    job = runner.start_streaming_job(CHAT, "go", [], session_id=s["id"], origin="dashboard")
    assert _wait(lambda: sent)
    html, kb = sent[0]
    labels = [b["text"] for row in kb["inline_keyboard"] for b in row]
    assert "✕ Deny" in labels and not any("Allow" in t or "Copy" in t for t in labels)
    assert "only this summary" in html and "raw-value" not in html + str(job.snapshot(0))
    node["done"] = True
    assert job.exited.wait(5)


_LONG = "set -e\n" + "echo 'a  b'\n" * 60 + "git push --force origin HEAD"
_OLD_ACP = {   # what 3551ee2c put on an ACP card: its title, 200 characters, the raw input
    "cmd": ("Run the release", _LONG[:200], {"cmd": _LONG}, _LONG),
    "argv": ("Remove", "rm a b $x", {"cmd": ["rm", "a b", "$x"]}, "rm 'a b' '$x'"),
    "none": ("npm test && …", "npm test && …", {}, None),
    "file": ("Edit a.py", "a.py", {"path": "a.py", "new_string": "x"}, None)}


@pytest.mark.parametrize("stored", [False, True])
@pytest.mark.parametrize("case", list(_OLD_ACP))
def test_an_older_nodes_acp_card_gives_what_its_input_holds(monkeypatch, case, stored):
    """Its command from the raw input, whole; a file edit stays one; with neither, no claim.
    The same when its event was stored here before this follow (`stored`)."""
    from bridge import askcmd, telegram, tgask

    title, summary, inp, text = _OLD_ACP[case]
    base = {"request_id": "acp-1", "tool_name": title, "summary": summary}
    ev = {**base, "type": "permission"}
    entry = {**base, "kind": "permission", "input": inp, "acp_rpc_id": 1,
             "options": [{"name": "Always UNMASKED-VALUE"}]}
    sent, asks, node = [], [], {"done": False}

    def api(n, method, path, body=None, timeout=15, query=""):
        cursor = int(query.split("=")[1])
        asks.append(cursor)
        out = {"events": [ev][cursor:], "next_cursor": 1}
        return ({**out, "status": "done", "pending": [], "result": "ok"} if node["done"]
                else {**out, "status": "running", "pending": [entry]})

    tid = f"t-acp-{case}-{stored}"
    s, t = _cut_turn(monkeypatch, api, tid, int(stored), [ev] if stored else [])
    monkeypatch.setattr(config, "TOKEN", "t")
    monkeypatch.setattr(telegram, "send", lambda chat, text, kb=None, **k: sent.append((text, kb)) or {"message_id": 1})
    monkeypatch.setattr(runner, "notify_awaiting", lambda chat, sid, kind, body, *, job_id, request_id:
                        tgask.ping(chat, sid, job_id, request_id))
    assert node_run.reattach(t)
    job = runner._jobs[tid]
    assert _wait(lambda: sent)
    got = askcmd.find(s["id"], tid, "acp-1")
    html, kb = sent[0]
    labels = [b["text"] for row in kb["inline_keyboard"] for b in row]
    assert "✕ Deny" in labels
    assert ("✓ Allow" in labels) is (case != "none")
    if text:
        assert got["text"] == text and got["complete"] and bool(got.get("argv")) is (case == "argv")
    else:
        assert got is None, "a title is never a command"
        assert ("without its full details" in html) is (case == "none")
    snap = job.snapshot(0)
    assert "UNMASKED-VALUE" not in json.dumps(snap) + html
    node["done"] = True
    assert job.exited.wait(5)
    runner._drain_journal()
    kept = [e for e in store.events_of_turn(s["id"], tid) if e["type"] == "permission"]
    assert len(kept) == 1 and asks[0] == int(stored), "completed in place, never told twice"
    for card in (snap["pending"][0], kept[0]):
        assert (card.get("cmd") or {}).get("complete") is (True if text else None)
        assert card.get("detail", card["summary"]) == (text or summary)
        assert card.get("unclear") is {"none": True, "file": False}.get(case)


@pytest.mark.parametrize("behavior", ["allow", "deny"])
def test_an_older_kimi_cards_answer_reaches_its_node_once(monkeypatch, node_proc, behavior):
    """Over the real node port (another process, TLS, signed) to its dashboard: the answer
    goes out for exactly the card pressed, and a press repeated while it is on its way, or
    after, sends nothing more. The stand-in dashboard runs nothing."""
    import threading

    node_client.pair("127.0.0.1", node_proc["port"], node_proc["code"], "lan")
    node, rj, seen = node_proc["id"], "ab" * 8, node_proc["seen"]
    title, summary, inp, text = _OLD_ACP["cmd"]
    card = lambda rid: {"request_id": rid, "tool_name": title, "summary": summary}  # noqa: E731
    events = [{**card("acp-1"), "type": "permission"}, {**card("acp-2"), "type": "permission"}]
    waiting = {r: {**card(r), "kind": "permission", "input": inp} for r in ("acp-1", "acp-2")}
    box = {"done": False}

    def reply(method, path, body):
        if path.endswith("/respond"):
            time.sleep(0.4)          # the second press lands while this one is on its way
            if waiting.pop(body["request_id"], None) is None:
                return 409, {"error": "no such pending request"}
            events.append({"type": "permission_resolved", "request_id": body["request_id"], "behavior": body["behavior"]})
            return 200, {"status": "running"}
        cursor = int(path.split("cursor=")[1])
        return 200, {"status": "done" if box["done"] else "running", "events": events[cursor:], "next_cursor": len(events),
                     "pending": list(waiting.values()), "result": "ok"}

    seen.reply = reply
    tid = f"t-kimi-{behavior}"
    s = _following(monkeypatch, node_client.api, node)
    store.start_turn(s["id"], tid, "go", [], runtime=f"node:{node}")
    node_run.remember_remote(s["id"], node, "remote-sid")
    store.set_turn_follow(tid, {"node": node, "job": rj, "cursor": 0})
    assert node_run.reattach(next(t for t in store.claim_orphaned_turns() if t["turn_id"] == tid))
    job = runner._jobs[tid]
    try:
        assert _wait(lambda: len(job.pending) == 2)
        from bridge import askcmd
        assert askcmd.find(s["id"], tid, "acp-1")["text"] == text
        got = []
        presses = [threading.Thread(target=lambda: got.append(job.respond("acp-1", behavior=behavior))) for _ in range(2)]
        for p in presses:
            p.start()
        for p in presses:
            p.join(10)
        assert sorted(got) == [False, True]
        assert not job.respond("acp-1", behavior="allow"), "answered: nothing left to answer"
        sent = [(r["path"], json.loads(r["body"])) for r in seen if r["method"] == "POST" and r["path"].endswith("/respond")]
        assert sent == [(f"/local/run/{rj}/respond", {"request_id": "acp-1", "behavior": behavior})]
        assert [p["request_id"] for p in job.pending] == ["acp-2"], "the other card still waits"
        assert askcmd.find(s["id"], tid, "acp-1") is None and askcmd.find(s["id"], tid, "acp-2")
    finally:
        box["done"] = True
        assert job.exited.wait(10)
    runner._drain_journal()
    kept = [e for e in store.events_of_turn(s["id"], tid) if e["type"] == "permission_resolved"]
    assert [(e["request_id"], e["behavior"]) for e in kept] == [("acp-1", behavior)], "stored once, not again from its echo"


def test_this_machine_going_down_leaves_a_node_turn_running_here(monkeypatch):
    """Shutting down isn't the turn ending: it stays running, its follow kept."""
    _homelab()
    s = _following(monkeypatch, lambda *a, **k: {})
    store.start_turn(s["id"], "t-down", "go", [], runtime="node:homelab")
    job = node_run._job_class()("t-down", CHAT, s["id"], node="homelab")
    job.remote_job = "rj"
    store.set_turn_follow("t-down", {"node": "homelab", "job": "rj", "cursor": 3})
    monkeypatch.setattr(state, "shutting_down", True)
    node_run._finish(job, runner)
    runner._drain_journal()
    assert store.running_turn_id(s["id"]) == "t-down"
    assert _follow_of("t-down")["cursor"] == 3
    store.finish_turn("t-down", "done", None, None)   # not a turn a later test's recovery finds


def _cut_turn(monkeypatch, api, tid, cursor, stored, claim=True):
    """A turn on homelab that a restart here cut, `stored` of its events in the store."""
    _homelab()
    s = _following(monkeypatch, api)
    store.start_turn(s["id"], tid, "go", [], runtime="node:homelab")
    for ev in stored:
        store.append_event(s["id"], tid, ev)
    node_run.remember_remote(s["id"], "homelab", "remote-sid")
    store.set_turn_follow(tid, {"node": "homelab", "job": "rj", "cursor": cursor})
    if not claim:
        return s, None
    t = next(t for t in store.claim_orphaned_turns() if t["turn_id"] == tid)
    assert store.last_turn(s["id"])["status"] == "error"
    return s, t


def test_boot_recovery_follows_a_node_turn_again_from_its_cursor(monkeypatch):
    """What the node said while this machine was down lands once, the turn ends
    here as it ended there, and nothing is resumed or re-sent."""
    from bridge import recovery

    evs = [{"type": "text", "text": "before"}, {"type": "text", "text": "while down"},
           {"type": "result", "result": "finished"}]
    asked = []

    def api(n, method, path, body=None, timeout=15, query=""):
        assert method == "GET" and path == "/local/run/rj", (method, path)
        cursor = int(query.split("=")[1])
        asked.append(cursor)
        return {"status": "done", "events": evs[cursor:], "next_cursor": len(evs),
                "pending": [], "result": "finished", "cost": 0.02, "elapsed": 9}

    s, _t = _cut_turn(monkeypatch, api, "t-cut", 1, evs[:1], claim=False)
    monkeypatch.setattr(config, "AUTO_RESUME", True)
    ran = []
    recovery.recover(run=lambda *a, **k: ran.append(k), notify=lambda *a, **k: None)
    job = runner._jobs.get("t-cut")
    assert job is not None and job.exited.wait(5)
    runner._drain_journal()
    # This session's turn only: the DB is shared per worker, and recover() also resumes any turn
    # another test left running (test_chat_images' does), which says nothing about this one.
    assert not [k for k in ran if k.get("session_id") == s["id"]], "a node turn is followed, never resumed"
    assert asked[0] == 1
    assert job.status == "done" and job.result == "finished"
    assert store.last_turn(s["id"])["status"] == "done"
    texts = [e.get("text") for e in store.events_of_turn(s["id"], "t-cut") if e["type"] == "text"]
    assert texts == ["before", "while down"]
    assert not state.is_running(s["id"])
    assert _wait(lambda: _follow_of("t-cut") is None)


def test_a_node_that_lost_the_turn_ends_it_here_saying_so(monkeypatch):
    def api(n, method, path, body=None, timeout=15, query=""):
        raise node_client.NodeError("not found", 404)

    s, t = _cut_turn(monkeypatch, api, "t-lost", 0, [])
    assert node_run.reattach(t)
    job = runner._jobs["t-lost"]
    assert job.exited.wait(5)
    runner._drain_journal()
    assert job.status == "error" and "no longer has it" in job.error_msg
    assert store.last_turn(s["id"])["status"] == "error"


def test_a_turn_with_no_follow_or_an_unpaired_node_is_not_reattached(monkeypatch):
    s, t = _cut_turn(monkeypatch, lambda *a, **k: pytest.fail("called the node"), "t-old", 0, [])
    assert not node_run.reattach({**t, "follow": None})
    assert not node_run.reattach({**t, "follow": json.dumps({"node": "gone", "job": "rj", "cursor": 0})})
    assert store.last_turn(s["id"])["status"] == "error" and not state.is_running(s["id"])
