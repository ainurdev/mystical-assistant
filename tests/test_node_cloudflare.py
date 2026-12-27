"""Nodes through Cloudflare Tunnel (bridge/node_cloudflare*.py), with no Cloudflare:
a real node in another process, and a stand-in edge on loopback that does what
Cloudflare and cloudflared do between them. It ends the outer TLS, with a
certificate from a CA made for the test, and passes the plaintext on to the node's
ingress, keeping a copy: what Cloudflare could read.

The device's side is this process's node_client and node_api, as they are."""

import base64
import http.client
import json
import os
import re
import select
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from bridge import config, node_api, node_client, node_setup, node_trust, term_stream, terminals, tunnel, wsutil
from bridge import node_cloudflare as cf
from bridge import node_cloudflare_client as cfc
from bridge import node_cloudflare_ws as ws

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOST = "nodes.example.test"
_OWN_TUNNEL = ("TUNNEL_ID", "TUNNEL_NAME", "TUNNEL_CREDENTIALS_FILE", "TUNNEL_CONFIG_FILE", "PREVIEW_HOSTNAME")
UUID = "11111111-2222-3333-4444-555555555555"

# Runs each line it's sent and answers {"got": ...}. The source check is the real
# one, so nothing here gets in for being on loopback.
_NODE = """
import json, sys
answers, sys.stdout = sys.stdout, sys.stderr   # the bridge logs from its threads: never into an answer's line
from bridge import node_api, node_cloudflare as cf, node_peer, node_trust, terminals
node_trust._address_toward = lambda target: None
terminals.session_env = lambda: {}
node_trust.set_name("homelab")
print(json.dumps({"id": node_trust.node_id()}), file=answers, flush=True)
for line in sys.stdin:
    try:
        got = eval(line)
    except Exception as e:
        got = "raised " + repr(e)
    print(json.dumps({"got": got}, default=str), file=answers, flush=True)
"""


class Node:
    def __init__(self, folder, dash_port):
        os.makedirs(folder)
        env = {**os.environ, "BRIDGE_DB": os.path.join(folder, "bridge.db"), "DASH_PORT": str(dash_port),
               "DASH_TOKEN": "node-dash-token", "PYTHONPATH": REPO, "HOME": str(folder), "SHELL": "/bin/sh", **dict.fromkeys(_OWN_TUNNEL, "")}
        self.p = subprocess.Popen([sys.executable, "-c", _NODE], env=env, stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, cwd=REPO)
        self.id = self._line()["id"]
        self.port = _free_port()

    def _line(self):
        if line := self.p.stdout.readline():
            return json.loads(line)
        pytest.fail("the node process ended")

    def do(self, code):
        self.p.stdin.write(code + "\n")
        self.p.stdin.flush()
        got = self._line()["got"]
        assert not str(got).startswith("raised "), got
        return got

    def turn_on(self):
        self.do(f"cf.configure(mode='external', hostname={HOST!r}, port={self.port})")
        self.do("cf.enable()")
        self.do("cf.start()")
        self.do("cf._service.tick()")
        assert self.do("cf.state()")["state"] == "listening"

    def close(self):
        self.p.kill()
        self.p.wait(5)
        self.p.stdin.close()
        self.p.stdout.close()


def _free_port():
    with socket.create_server(("127.0.0.1", 0)) as s:
        return s.getsockname()[1]


def _until(what, timeout=10):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if got := what():
            return got
        time.sleep(0.02)
    pytest.fail("timed out")


@pytest.fixture(scope="session")
def outer_cert(tmp_path_factory):
    d = tmp_path_factory.mktemp("edge")
    crt, key = str(d / "edge.crt"), str(d / "edge.key")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
                    "-nodes", "-keyout", key, "-out", crt, "-days", "2", "-subj", "/CN=edge",
                    "-addext", f"subjectAltName=DNS:{HOST}"], check=True, capture_output=True, timeout=30)
    return crt, key


class Edge:
    """Cloudflare and cloudflared, as far as a byte stream can tell."""

    def __init__(self, cert):
        self.ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.ctx.load_cert_chain(*cert)
        self.seen = bytearray()  # every plaintext byte, both ways
        self.dials = 0
        self.to = 0  # the ingress port
        self.says = None  # answer this instead of passing it on
        self.ls = socket.create_server(("127.0.0.1", 0))
        self.port = self.ls.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            try:
                raw, _ = self.ls.accept()
            except OSError:
                return
            self.dials += 1
            threading.Thread(target=self._one, args=(raw,), daemon=True).start()

    def _one(self, raw):
        try:
            raw.settimeout(10)
            tls = self.ctx.wrap_socket(raw, server_side=True)
        except OSError:
            raw.close()
            return
        try:
            if self.says:
                self.seen += tls.recv(65536)
                tls.sendall(self.says)
                return
            with socket.create_connection(("127.0.0.1", self.to), timeout=10) as origin:
                while True:
                    ready = [tls] if tls.pending() else select.select([tls, origin], [], [], 60)[0]
                    for s in ready or [None]:
                        data = s.recv(65536) if s else b""
                        if not data:
                            return
                        self.seen += data
                        (origin if s is tls else tls).sendall(data)
        except OSError:
            pass
        finally:
            tls.close()

    def close(self):
        self.ls.close()


@pytest.fixture
def edge(outer_cert):
    e = Edge(outer_cert)
    yield e
    e.close()


@pytest.fixture
def dash():
    """The node's dashboard: keeps what it was asked, answers with the body's size. Its
    Nodes page is the real one (`far` says where)."""
    seen, nodes = [], []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _answer(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            seen.append({"path": self.path, "via": self.headers.get("X-Mystical-Via-Node"), "size": len(body)})
            status = 200
            if self.path == "/local/nodes" and nodes:
                out, status = nodes[0](json.loads(body), seen[-1]["via"])
                body = b""
            out = json.dumps(out if self.path == "/local/nodes" and nodes else {"path": self.path, "size": len(body), "pad": "x" * len(body)}).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        do_GET = do_POST = _answer

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv.server_address[1], seen, nodes
    srv.shutdown()
    srv.server_close()


@pytest.fixture
def here(tmp_path, monkeypatch):
    """This process's own node state, and a fresh service."""
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_trust, "_pending", {})
    monkeypatch.setattr(node_trust, "_seen_nonces", {})
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(node_client, "_refused", {})
    # A bridge exports its .env into the shells it hosts: none of this machine's own Mini App
    # tunnel may reach a test.
    for name in _OWN_TUNNEL:
        monkeypatch.setattr(config, name, "")
    monkeypatch.setattr(cfc, "_failed", {})
    monkeypatch.setattr(node_trust, "_address_toward", lambda target: None)
    service = cf.Service()
    monkeypatch.setattr(cf, "_service", service)
    yield d
    service.stop()


@pytest.fixture
def far(here, tmp_path, dash, edge, outer_cert, monkeypatch):
    """A node with Cloudflare on, reached only through the edge."""
    node = Node(str(tmp_path / "node"), dash[0])
    node.turn_on()
    edge.to = node.port
    plain = cfc._outer_context

    def trusting():
        ctx = plain()
        ctx.load_verify_locations(outer_cert[0])
        return ctx

    monkeypatch.setattr(cfc, "_outer_context", trusting)
    monkeypatch.setattr(cfc, "_open", lambda host, timeout: socket.create_connection(("127.0.0.1", edge.port), timeout))
    far = types.SimpleNamespace(node=node, edge=edge, asked=dash[1], route="")

    def invite(level=None, **grant):
        got = node.do(f"node_trust.open_pairing('cloudflare', {level!r}, **{grant!r})")
        _, far.route = cfc.parse_address(got["address"])
        far.code, far.address = got["code"], got["address"]
        return got

    def pair(level=None, **grant):
        invite(level, **grant)
        return node_client.pair(HOST, 443, far.code, "cloudflare", far.route)

    # Asked while this process waits for the answer, so nobody else is at its stdin.
    dash[2].append(lambda body, via: _act(far, via, **body))
    far.invite, far.pair = invite, pair
    far.connect = lambda: node_client._connect(HOST, 443, 10, "cloudflare", far.route)[0]
    yield far
    node.close()


# ── the whole way ────────────────────────────────────────────────────────────


def test_pairing_and_signed_calls_while_the_edge_reads_nothing(far):
    got = far.pair()
    assert got["id"] == far.node.id and got["level"] == "run" and not {"secret", "cf_route"} & set(got)
    assert node_client.call_json(far.node.id, "GET", "/node/info")["name"] == "homelab"
    far.node.do(f"node_trust.set_peer_access({node_trust.node_id()!r}, level='work')")
    # Megabytes both ways, over many frames.
    big = "".join(chr(97 + i % 26) for i in range(3_000_000))
    out = node_client.api(far.node.id, "POST", "/local/files/write", {"text": big})
    assert out["size"] == len(out["pad"]) > 3_000_000
    assert far.asked[-1]["path"] == "/local/files/write" and far.asked[-1]["via"] == node_trust.node_id()
    with pytest.raises(node_client.NodeError) as e:
        node_client.api(far.node.id, "POST", "/local/accounts", {"action": "remove"})
    assert e.value.status == 403

    seen = bytes(far.edge.seen)
    assert b"GET /node/cf HTTP/1.1" in seen, "the edge does see the upgrade"
    secret = node_trust.remote(far.node.id)["secret"]
    code = far.code.replace("-", "")
    for hidden in (secret, far.code, code, "/node/pair", "/node/api", "X-Node-", "homelab", node_trust.node_id(), big[:64]):
        assert hidden.encode() not in seen, hidden


def test_a_wrong_code_pairs_nothing(far):
    far.invite()
    with pytest.raises(PermissionError):
        node_client.pair(HOST, 443, "ABCD-EFGH-JKLM-NPQR", "cloudflare", far.route)
    assert far.node.do("node_trust.peers()") == [] and node_trust.remotes() == []


def test_an_address_is_good_for_its_own_pairing_only(far):
    got = far.invite()

    def ask(method, path, headers=None):
        status, data, _ = node_client._exchange(far.connect(), method, path, b"", headers or {})
        return status, json.loads(data)

    assert ask("GET", "/node/hello")[1]["pairing"] is True
    assert ask("GET", "/node/info") == (403, {"error": "this address is for pairing: pair first"})
    node_client.pair(HOST, 443, got["code"], "cloudflare", far.route)
    assert ask("GET", "/node/hello")[0] == 403, "a paired device's address says nothing of a pairing window"
    assert ask("POST", "/node/pair/hello")[0] == 403
    # Another device, really paired there, on this one's address.
    far.node.do("node_trust._lock.__enter__() and None")
    far.node.do("(lambda d: (d['peers'].append({'id': 'other', 'level': 'work', 'secret': 's', 'paired': 1, 'network': 'cloudflare'}), "
                "node_trust._save(d)))(node_trust._load()) and None")
    far.node.do("node_trust._lock.__exit__() and None")
    status, said = ask("GET", "/node/info", node_trust.sign_headers("other", "s", "GET", "/node/info", b""))
    assert status == 403 and "another device" in said["error"]


def test_a_signed_request_works_once(far):
    far.pair()
    r = node_trust.remote(far.node.id)
    headers = node_trust.sign_headers(node_trust.node_id(), r["secret"], "GET", "/node/info", b"")

    def send(h):
        return node_client._exchange(far.connect(), "GET", "/node/info", b"", h)[0]

    assert send(headers) == 200
    assert send(headers) == 401, "replayed on a new connection"
    assert send({**headers, "X-Node-Nonce": "another"}) == 401
    assert send({}) == 403


def test_one_connection_carries_several_requests(far):
    """What a phone does rather than two TLS handshakes a poll; and a revocation
    counts for the next request on it."""
    far.pair()
    r = node_trust.remote(far.node.id)
    conn = far.connect()
    dials = far.edge.dials

    def ask():
        conn.request("GET", "/node/info", headers=node_trust.sign_headers(
            node_trust.node_id(), r["secret"], "GET", "/node/info", b""))
        got = conn.getresponse()
        got.read()
        return got.status

    assert [ask() for _ in range(5)] == [200] * 5 and far.edge.dials == dials
    far.node.do(f"node_trust.remove_peer({node_trust.node_id()!r})")
    with pytest.raises((OSError, http.client.HTTPException, AssertionError)):
        assert ask() == 200
    conn.close()


def test_another_certificate_gets_nothing(far, monkeypatch):
    far.pair()
    asked = len(far.asked)
    with node_trust._lock:
        d = node_trust._load()
        d["remotes"][0]["fingerprint"] = "0" * 64
        node_trust._save(d)
    for go in (lambda: node_client.api(far.node.id, "GET", "/local/projects"),
               lambda: node_client.open_stream(far.node.id, "/node/term/0123456789ab")):
        with pytest.raises(node_client.NodeError) as e:
            go()
        assert e.value.status == 495
    assert len(far.asked) == asked


def test_an_outer_certificate_that_doesnt_check_gets_no_byte(far, monkeypatch):
    far.invite()
    route = far.route
    with pytest.raises(cfc.CloudflareError, match="certificate"):
        cfc.dial("other.example.test", route)  # the edge's is for HOST
    monkeypatch.undo()
    monkeypatch.setattr(cfc, "_open", lambda host, timeout: socket.create_connection(("127.0.0.1", far.edge.port), timeout))
    with pytest.raises(cfc.CloudflareError, match="certificate"):
        cfc.dial(HOST, route)  # and its CA isn't one of the system's
    assert not far.edge.seen


# ── admin, moving a pairing here and away, revoking ──────────────────────────


def test_a_level_is_the_same_over_cloudflare_as_anywhere(far):
    me = node_trust.node_id()
    assert far.pair("work")["level"] == "work"
    with pytest.raises(node_client.NodeError) as e:
        node_client.api(far.node.id, "POST", "/local/accounts", {})
    assert e.value.status == 403 and not far.asked
    # A new address changes no level, and neither does moving here.
    _, far.route = cfc.parse_address(far.node.do(f"cf.allow({me!r})"))
    assert far.node.do(f"node_trust.peer({me!r})['level']") == "work"
    # Managing was said out loud: it goes with it here too.
    assert far.pair(manage=True)["level"] == "admin"
    node_client.api(far.node.id, "POST", "/local/accounts", {})
    assert far.asked[-1]["path"] == "/local/accounts"


def test_a_new_address_ends_the_old_one(far):
    far.pair()
    me, old = node_trust.node_id(), far.address
    new = far.node.do(f"cf.allow({me!r})")
    # Checked at the paired machine, then saved. The old one is dead at once.
    assert "Connected" in _move(far, new)
    with pytest.raises(ValueError, match="Nothing was changed"):
        _move(far, old)
    assert node_client.call(far.node.id, "GET", "/node/info")[0] == 200


def _move(far, address):
    r = node_trust.remote(far.node.id)
    return node_api.connect_over(far.node.id, **node_api._endpoint(
        address, None, "cloudflare", known=r.get("cf_route")))


def _terminal(far):
    far.pair()
    me = node_trust.node_id()
    far.node.do(f"node_trust.set_peer_access({me!r}, level='work')")
    tid = far.node.do(f"terminals.create({REPO!r}, owner='node:{me}')['id']")
    a, b = socket.socketpair()
    a.settimeout(15)
    threading.Thread(target=term_stream.relay, args=(b.makefile("rb"), b, far.node.id, tid, True), daemon=True).start()
    return a, a.makefile("rb")


def _read(rfile, mark):
    """Until `mark` is in the output, or the stream closes: (output, close code)."""
    out = b""
    while (f := wsutil.decode_frame(rfile)) is not None:
        op, payload = f
        if op == wsutil.OP_CLOSE:
            return out, struct.unpack(">H", payload[:2])[0]
        out += payload if op == wsutil.OP_BINARY else b""
        if mark and mark in out:
            return out, None
    return out, None


def test_a_terminal_streams_and_revoking_cuts_it(far):
    a, rfile = _terminal(far)
    a.sendall(wsutil.encode_frame(b"\x00echo over-$((40+2))-there; seq 1 20000; echo all-$((1+1))-out\n", masked=True))
    out, code = _read(rfile, b"all-2-out")
    assert code is None and b"over-42-there" in out and b"19999" in out
    assert far.node.do("cf.state()")["streams"] == 1
    far.node.do(f"node_trust.set_peer_access({node_trust.node_id()!r}, 'lan')")
    far.node.do("cf.prune()")
    assert _read(rfile, None)[1] == terminals.UNREACHABLE
    _until(lambda: far.node.do("cf.state()")["streams"] == 0)
    a.close()


@pytest.mark.parametrize("how", ["cf.disable()", "cf.stop()", "cf.allow(ME)", "node_trust.reset_access()"])
def test_off_a_stop_a_new_address_and_a_reset_cut_a_live_terminal(far, how):
    a, rfile = _terminal(far)
    a.sendall(wsutil.encode_frame(b"\x00echo up-$((1+1))-there\n", masked=True))
    assert _read(rfile, b"up-2-there")[1] is None
    far.node.do(how.replace("ME", repr(node_trust.node_id())))  # the reset knows nothing of Cloudflare: the service's own look finds it
    assert _read(rfile, None)[1] == terminals.UNREACHABLE
    a.close()


def test_a_device_reconnects_when_the_node_is_back(far):
    far.pair()
    # Mystical restarted there: a new listener, and the address is as good as before.
    far.node.do("cf.stop()")
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", far.node.port), timeout=1)
    far.node.do("(cf.start(), cf._service.tick()) and None")
    assert node_client.call(far.node.id, "GET", "/node/info")[0] == 200
    far.node.do("cf.disable()")
    with pytest.raises(node_client.NodeError):
        node_client.call(far.node.id, "GET", "/node/info")
    dials = far.edge.dials
    with pytest.raises(node_client.NodeError, match="trying again in"):
        node_client.call(far.node.id, "GET", "/node/info")
    assert far.edge.dials == dials, "it waits before it dials again"
    far.node.turn_on()
    cfc.forget(HOST, far.route)
    assert node_client.call(far.node.id, "GET", "/node/info")[0] == 200


# ── the door ─────────────────────────────────────────────────────────────────


def _knock(port, path=ws.PATH, token="x" * 43, drop=(), **headers):
    h = {"Host": HOST, "Upgrade": "websocket", "Connection": "Upgrade", "Sec-WebSocket-Version": "13",
         "Sec-WebSocket-Key": base64.b64encode(b"k" * 16).decode(),
         "Sec-WebSocket-Protocol": f"{ws.PROTOCOL}, route.{token}",
         **{k.replace("_", "-"): v for k, v in headers.items()}}
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    s.sendall((f"GET {path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in h.items() if k not in drop) + "\r\n").encode())
    first, _, early = ws.read_head(s, time.monotonic() + 5)
    return int(first.split()[1]), s, early


def test_only_a_live_route_gets_past_the_door(far):
    port = far.node.port
    far.invite()
    token = far.route
    refused = [
        _knock(port), _knock(port, path="/"), _knock(port, path="/node/info", token=token),
        _knock(port, path="/node/cf?x", token=token), _knock(port, path="/local/projects", token=token),
        _knock(port, token=token, Host="evil.example.test"),
        _knock(port, token=token, Origin="https://evil.example.test"),
        _knock(port, token=token, drop=("Upgrade",)), _knock(port, token=token, Sec_WebSocket_Key="short"),
        _knock(port, token=token, Sec_WebSocket_Protocol=f"route.{token}"),
        # Saying it's Cloudflare, or the local network, buys nothing.
        _knock(port, CF_Connecting_IP="192.168.1.2", X_Forwarded_For="192.168.1.2"),
    ]
    assert [r[0] for r in refused] == [404] * len(refused)
    status, s, _ = _knock(port, token=token, Origin=f"https://{HOST}")
    assert status == 101
    # Past the door is the node's TLS and nothing else: plaintext HTTP gets no answer.
    s.sendall(ws.frame(b"GET /node/hello HTTP/1.1\r\n\r\n", wsutil.OP_BINARY, True))
    s.settimeout(5)
    said = b""
    while data := s.recv(4096):
        said += data
    assert b"HTTP/1.1" not in said and b"mystical" not in said
    far.node.do("node_trust.close_pairing()")
    assert _knock(port, token=token)[0] == 404, "an invite ends with its window"
    # A window opened for the local network is not the invite's.
    far.node.do("node_trust.open_pairing('lan')")
    assert _knock(port, token=token)[0] == 404


def test_a_route_holds_only_so_many_connections(far):
    far.invite()
    token = far.route
    held = [_knock(far.node.port, token=token) for _ in range(cf.MAX_PER_ROUTE)]
    assert {h[0] for h in held} == {101}
    assert _knock(far.node.port, token=token)[0] == 503
    for _, s, _ in held:
        s.close()
    _until(lambda: far.node.do("cf.state()")["streams"] == 0)
    assert _knock(far.node.port, token=token)[0] == 101


# ── the device's side ────────────────────────────────────────────────────────


@pytest.mark.parametrize("says, why", [
    (b"HTTP/1.1 302 Found\r\nLocation: https://evil.example.test/\r\n\r\n", "redirect"),
    (b"HTTP/1.1 403 Forbidden\r\ncf-mitigated: challenge\r\n\r\n", "security settings"),
    (b"HTTP/1.1 530 \r\n\r\n", "tunnel isn't running"),
    (b"HTTP/1.1 200 OK\r\n\r\n", "isn't a Mystical node"),
    (b"HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-Accept: bm8=\r\n\r\n", "isn't a Mystical node"),
    (b"HTTP/1.1 101 " + b"x" * 40000, "headers too large"),
])
def test_an_edge_that_answers_something_else_is_a_plain_error(far, says, why):
    far.edge.says = says
    with pytest.raises(cfc.CloudflareError, match=why):
        cfc.dial(HOST, "x" * 43)
    assert far.edge.dials == 1


def test_the_wait_between_dials_grows_and_is_per_route(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(cfc, "_failed", {})
    monkeypatch.setattr(cfc, "time", types.SimpleNamespace(monotonic=lambda: clock[0]))
    dials = []

    def down(host, timeout):
        dials.append(clock[0])
        raise ConnectionRefusedError("down")

    monkeypatch.setattr(cfc, "_open", down)
    for _ in range(3000):
        with pytest.raises(cfc.CloudflareError):
            cfc.dial(HOST, "a" * 43)
        clock[0] += 0.1
    gaps = [round(b - a) for a, b in zip(dials, dials[1:])]
    assert gaps == [1, 2, 4, 8, 16, 32, 60, 60, 60]
    n = len(dials)
    with pytest.raises(cfc.CloudflareError):
        cfc.dial(HOST, "b" * 43)
    assert len(dials) == n + 1


def test_addresses():
    a = cfc.make_address("Nodes.Example.com", "r" * 43)
    assert a == "https://nodes.example.com/node/cf#" + "r" * 43
    assert cfc.parse_address(f" {a} ") == ("nodes.example.com", "r" * 43)
    for bad in ("", "nodes.example.com", a.replace("https", "http"), a[:-1], a.replace(".com", ".com:8443"),
                a.replace("//", "//u:p@"), a.replace("nodes.example.com", "127.0.0.1"),
                a.replace("nodes.example.com", "[::1]"), a.replace("nodes.example.com", "localhost"),
                a.replace("/node/cf", "/"), a.replace("#", "?x#")):
        with pytest.raises(ValueError):
            cfc.parse_address(bad)


# ── the stream ───────────────────────────────────────────────────────────────


def test_frames_split_anywhere_join_to_the_same_bytes():
    data = os.urandom(200_000)
    wire = ws.frame(data[:70_000], wsutil.OP_BINARY, True) + ws.frame(b"p", wsutil.OP_PING, True)
    # A message in three fragments with a ping between them, as a proxy may send it.
    for i, (op, fin) in enumerate([(2, 0), (0, 0), (0, 0x80)]):
        f = bytearray(ws.frame(data[70_000 + i * 40_000 : 110_000 + i * 40_000], op, True))
        f[0] = fin | op
        wire += bytes(f) + ws.frame(b"", wsutil.OP_PING, True)
    wire += ws.frame(data[190_000:], wsutil.OP_BINARY, True)
    r, got = ws.Frames(masked=True), []
    for i in range(0, len(wire), 777):
        got += r.feed(wire[i : i + 777])
    assert b"".join(p for op, p in got if op == wsutil.OP_BINARY) == data
    assert [p for op, p in got if op == wsutil.OP_PING] == [b"p", b"", b"", b""]


@pytest.mark.parametrize("wire", [
    ws.frame(b"x", wsutil.OP_BINARY, False),  # a client that doesn't mask
    ws.frame(b"x", wsutil.OP_TEXT, True),
    ws.frame(b"x", wsutil.OP_CONT, True),
    b"\xc2" + ws.frame(b"x", wsutil.OP_BINARY, True)[1:],  # compressed
    b"\x82\xff" + struct.pack(">Q", 1 << 40),  # a terabyte, refused at its header
    ws.frame(b"x" * 126, wsutil.OP_PING, True),
], ids=["unmasked", "text", "stray-cont", "compressed", "terabyte", "long-ping"])   # a mask is random, and xdist needs one name per case
def test_a_bad_frame_ends_the_stream(wire):
    with pytest.raises(ws.ProtocolError):
        ws.Frames(masked=True).feed(wire)


def _pumped(**kw):
    far_end, outer = socket.socketpair()
    inner, near = socket.socketpair()
    th = threading.Thread(target=ws.Pump(outer, inner, **kw).run, daemon=True)
    th.start()
    for s in (far_end, near):
        s.settimeout(10)
    return far_end, near, th


def test_a_silent_device_is_cut_and_a_pinging_one_is_not():
    far_end, near, th = _pumped(client=False, idle_s=3)
    for _ in range(14):                 # 3.5 s of pings, past the 3 s; a busy machine can hold one up for 2.7 s
        time.sleep(0.25)
        far_end.sendall(ws.frame(b"", wsutil.OP_PING, True))
    assert th.is_alive()
    th.join(60)
    assert not th.is_alive() and near.recv(1) == b""


def test_the_device_pings_and_an_answer_sent_before_closing_arrives():
    far_end, near, th = _pumped(client=True, ping_s=0.1)
    f = ws.Frames(masked=True)
    assert f.feed(far_end.recv(4096))[0][0] == wsutil.OP_PING
    near.sendall(b"z" * 150_000)
    near.close()
    got = []
    while data := far_end.recv(65536):
        got += f.feed(data)
    assert b"".join(p for op, p in got if op == wsutil.OP_BINARY) == b"z" * 150_000
    assert got[-1] == (wsutil.OP_CLOSE, struct.pack(">H", 1000))
    th.join(5)
    assert not th.is_alive()


def test_a_side_that_doesnt_read_stops_the_other():
    far_end, near, th = _pumped(client=False)
    far_end.settimeout(1)
    sent, chunk = 0, ws.frame(b"y" * 60_000, wsutil.OP_BINARY, True)
    with pytest.raises(TimeoutError):
        while sent < 50_000_000:
            far_end.sendall(chunk)
            sent += len(chunk)
    assert sent < 5_000_000
    far_end.close()
    near.close()
    th.join(10)
    assert not th.is_alive()


# ── settings, routes and cloudflared, in this process ────────────────────────


def _peer(pid, level="work", network="lan"):
    with node_trust._lock:
        d = node_trust._load()
        d["peers"] = [p for p in d["peers"] if p["id"] != pid] + [
            {"id": pid, "name": pid, "level": level, "kind": "mine", "secret": "s", "paired": 1.0, "network": network}]
        node_trust._save(d)


def _on(**kw):
    cf.configure(**{"mode": "external", "hostname": HOST, "port": _free_port(), **kw})
    return cf.enable()


def test_nothing_is_on_until_someone_turns_it_on(here):
    cf.start()
    cf._service.tick()
    assert cf.state()["state"] == "off" and cf._service._ingress is None
    assert not os.path.exists(cf._file()) and cf.shared_rules() == ""
    _peer("dev")
    for refused in (lambda: node_trust.open_pairing("cloudflare"), lambda: cf.allow("dev"), cf.enable):
        with pytest.raises(ValueError):
            refused()
    assert node_trust.pairing_state() is None


def test_an_address_is_kept_as_a_hash_and_ends_with_its_pairing(here, capsys):
    _on()
    _peer("dev")
    _, token = cfc.parse_address(cf.allow("dev"))
    digest = cf._digest(token)
    with open(here / "nodes.json", encoding="utf-8") as f:
        kept = f.read()
    assert token not in kept and digest in kept
    assert os.stat(here / "nodes.json").st_mode & 0o777 == 0o600 == os.stat(cf._file()).st_mode & 0o777
    assert cf._route(digest) == {"peer": "dev"}
    # Nothing that is shown or logged has either.
    inv = node_trust.open_pairing("cloudflare")
    itoken = cfc.parse_address(inv.pop("address"))[1]
    node_setup.cmd_cloudflare([])
    said = json.dumps([inv, node_api.overview(None), node_trust.peers(), cf.state()]) + capsys.readouterr().out
    for private in (token, digest, itoken, cf._digest(itoken), "cf_route"):
        assert private not in said
    # Off the network, removed, reset: gone, and picking Cloudflare again needs a new one.
    node_trust.set_peer_access("dev", "lan")
    assert cf._route(digest) is None and digest not in (here / "nodes.json").read_text()
    with pytest.raises(ValueError, match="address of its own"):
        node_trust.set_peer_access("dev", "cloudflare")
    for end in (lambda: node_trust.remove_peer("dev"), node_trust.reset_access):
        _peer("dev")
        digest = cf._digest(cfc.parse_address(cf.allow("dev"))[1])
        assert cf._route(digest) == {"peer": "dev"}
        end()
        assert cf._route(digest) is None


def test_a_file_from_before_opens_no_way_in(here):
    _on()
    (here / "nodes.json").write_text(json.dumps({
        "id": "x1", "access": {"reach": "both", "who": "mine", "level": "admin", "managed": True},
        "peers": [{"id": "d", "name": "d", "level": "admin", "secret": "s"}]}))
    assert node_trust.peer("d")["network"] == "both"
    # A record that says Cloudflare with no address of its own matches nothing, "" and null included.
    _peer("odd", network="cloudflare")
    for digest in ("", None, cf._digest("")):
        assert cf._route(digest) is None


def test_settings_that_cant_work_are_refused(here, tmp_path, monkeypatch):
    cred = tmp_path / "cred.json"
    cred.write_text("{}")
    good = {"mode": "dedicated", "hostname": HOST, "tunnel_id": UUID, "credentials_file": str(cred)}
    assert cf.configure(**good)["on"] is False
    monkeypatch.setattr(config, "TUNNEL_ID", UUID)
    with pytest.raises(ValueError, match="Mini App's tunnel"):
        cf.configure(**good)
    monkeypatch.setattr(config, "TUNNEL_ID", "")
    for bad in ({"hostname": "x.trycloudflare.com"}, {"hostname": "a.test\n  - evil: 1"}, {"hostname": "10.0.0.1"},
                {"tunnel_id": "x\ny"}, {"credentials_file": "/nope"}, {"port": config.DASH_PORT}, {"port": 80},
                {"mode": "other"}, {"mode": "shared"}, {"on": True}):
        with pytest.raises(ValueError):
            cf.configure(**{**good, **bad})
    assert cf.settings()["hostname"] == HOST


def test_sharing_the_mini_apps_tunnel_adds_one_rule(here, monkeypatch):
    monkeypatch.setattr(config, "MINIAPP_TUNNEL", "cloudflare")
    monkeypatch.setattr(tunnel, "_named_configured", lambda: True)
    d = _on(mode="shared")
    assert cf.shared_rules() == (f"  - hostname: {HOST}\n    path: ^/node/cf$\n"
                                 f"    service: http://127.0.0.1:{d['port']}\n")
    cf.disable()
    assert cf.shared_rules() == ""


def _fake_cloudflared(tmp_path, monkeypatch, body, **settings):
    script = tmp_path / "cloudflared"
    script.write_text("#!/bin/sh\necho \"$@\" >> " + str(tmp_path / "args") + "\n" + body)
    script.chmod(0o755)
    monkeypatch.setattr(config, "CLOUDFLARED_BIN", str(script))
    cred = tmp_path / "cred.json"
    cred.write_text("{}")
    _on(**(settings or {"mode": "dedicated", "tunnel_id": UUID, "credentials_file": str(cred)}))


def test_the_dedicated_tunnel_runs_and_stops_with_the_setting(here, tmp_path, monkeypatch):
    _fake_cloudflared(tmp_path, monkeypatch, "echo INF Registered tunnel connection connIndex=0\nexec sleep 60\n")
    cf._service.tick()
    assert cf._service._ingress is None, "a process that never started the service opens nothing"
    cf.start()
    _until(lambda: cf.state()["state"] == "up")
    with open(here / "node_cloudflared.yml", encoding="utf-8") as f:
        rules = f.read()
    assert re.findall(r"service: (.*)", rules) == [f"http://127.0.0.1:{cf.settings()['port']}", "http_status:404"]
    proc, port = cf._service._client.proc, cf.settings()["port"]
    cf.disable()
    assert proc.poll() is not None and cf.state()["state"] == "off"
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", port), timeout=1)


def test_a_tunnel_that_wont_run_is_said_and_retried_slowly(here, tmp_path, monkeypatch):
    _fake_cloudflared(tmp_path, monkeypatch, "echo Unauthorized\nexit 1\n")
    cf.start()
    _until(lambda: cf.state()["state"] == "error")
    assert "credentials" in cf.state()["error"]
    for _ in range(20):
        cf._service.tick()
    assert (tmp_path / "args").read_text().count("\n") == 1
    monkeypatch.setattr(config, "CLOUDFLARED_BIN", str(tmp_path / "missing"))
    cf._service._retry = 0
    cf._service.tick()
    assert "isn't installed" in cf.state()["error"]


def test_a_taken_port_is_an_error_and_not_another_port(here):
    with socket.create_server(("127.0.0.1", 0)) as s:
        _on(port=s.getsockname()[1])
        cf.start()
        _until(lambda: cf.state()["state"] == "error")
        assert cf._service._ingress is None


# ── a quick tunnel, and how a run starts and ends ────────────────────────────

_QUICK = """echo 'INF Requesting new quick Tunnel on trycloudflare.com...'
echo 'ERR https://api.trycloudflare.com/tunnel'
n=$(cat {n} 2>/dev/null || echo 0); echo $((n+1)) > {n}
echo "INF |  https://word-$n.trycloudflare.com  |"
{wait}
echo INF Registered tunnel connection connIndex=0
exec sleep 60
"""


def test_a_quick_tunnel_has_an_address_only_while_it_runs_and_a_new_one_each_time(here, tmp_path, monkeypatch):
    go = tmp_path / "go"
    _fake_cloudflared(tmp_path, monkeypatch, _QUICK.format(
        n=tmp_path / "n", wait=f"while [ ! -e {go} ]; do sleep 0.05; done"), mode="quick", hostname="")
    _peer("dev")
    cf.start()
    _until(lambda: cf._service._client and cf._service._client.host)
    cf._service.tick()
    # It has said a name and isn't connected: no address to hand out, and no Host gets in, "" included.
    assert cf.state()["state"] == "starting" and cf.host() == ""
    port = cf.settings()["port"]
    for host in ("", "word-0.trycloudflare.com"):
        assert _knock(port, Host=host)[0] == 404
    for refused in (lambda: node_trust.open_pairing("cloudflare"), lambda: cf.allow("dev")):
        with pytest.raises(ValueError, match="no address yet"):
            refused()
    assert node_trust.pairing_state() is None and node_trust.peer("dev")["network"] == "lan"
    go.touch()
    _until(lambda: cf._service.tick() or cf.state()["state"] == "up")
    host, token = cfc.parse_address(cf.allow("dev"))
    assert host == "word-0.trycloudflare.com"
    assert _knock(port, Host=host, token=token)[0] == 101
    # This run's name isn't a setting; a terminal reads it from the run's own file.
    assert "word-0" not in open(cf._file(), encoding="utf-8").read()
    assert cf._said()["hostname"] == host and token not in open(cf._run_file(), encoding="utf-8").read()
    args = (tmp_path / "args").read_text()
    assert f"--config {os.devnull} --url http://127.0.0.1:{port}" in args
    # Lost: the next one has another name, and the device keeps its private part.
    cf._service._client.proc.kill()
    cf._service._client.proc.wait(5)
    cf._service.tick()
    assert cf.host() == "" and cf.state()["state"] == "error"
    cf._service._retry = 0
    _until(lambda: cf._service.tick() or cf.host() == "word-1.trycloudflare.com")
    assert _knock(port, Host="word-1.trycloudflare.com", token=token)[0] == 101
    assert _knock(port, Host=host, token=token)[0] == 404
    cf.disable()
    assert cf.host() == "" and not os.path.exists(cf._run_file())


def test_nothing_starts_after_a_stop_and_a_quick_restart_leaves_one(here, tmp_path, monkeypatch):
    _fake_cloudflared(tmp_path, monkeypatch, "echo INF Registered tunnel connection\nexec sleep 60\n")
    service = cf._service
    service.start()
    _until(lambda: cf.state()["state"] == "up")
    first, over = service._client.proc, service._running
    service.stop()
    assert first.poll() is not None and service._ingress is None
    service.tick(over)  # the loop that was waiting its turn when it was stopped
    assert service._client is None and service._ingress is None
    for _ in range(5):
        service.start()
        service.stop()
    service.start()
    _until(lambda: cf.state()["state"] == "up")
    service.tick(over)
    mine = service._client.proc
    loops = lambda: [t for t in threading.enumerate() if t.name == "node-cf-service"]  # noqa: E731
    _until(lambda: len(loops()) == 1, 15)
    assert service._client.proc is mine and mine.poll() is None
    # Stopping is not turning off: the setting stays, for the next start.
    service.stop()
    assert cf.settings()["on"] is True and mine.poll() is not None and not os.path.exists(cf._run_file())


def test_turning_off_while_it_is_opening_leaves_nothing_open(here, monkeypatch):
    opening, go, real = threading.Event(), threading.Event(), cf.Ingress

    def slow(*a):
        opening.set()
        go.wait(5)
        return real(*a)

    monkeypatch.setattr(cf, "Ingress", slow)
    port = _on()["port"]
    cf.start()
    assert opening.wait(5)
    off = threading.Thread(target=cf.disable)
    off.start()
    _until(lambda: not cf.settings()["on"])
    go.set()
    off.join(5)
    assert not off.is_alive() and cf.state()["state"] == "off"
    cf._service.tick(cf._service._running)  # its loop, coming round again
    assert cf._service._ingress is None
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", port), timeout=1)


@pytest.mark.parametrize("stubborn", [False, True])
def test_a_bridge_killed_outright_leaves_no_tunnel_behind(here, tmp_path, monkeypatch, stubborn):
    pid = tmp_path / "pid"
    _fake_cloudflared(tmp_path, monkeypatch, f"echo $$ > {pid}\necho INF Registered tunnel connection\n"
                      + ("trap '' TERM\nwhile :; do sleep 0.2; done\n" if stubborn else "exec sleep 60\n"))
    bridge = subprocess.Popen(
        [sys.executable, "-c", "import time\nfrom bridge import node_cloudflare as cf\n"
         "cf.start()\nwhile cf.state()['state'] != 'up': time.sleep(0.05)\nprint('up', flush=True)\ntime.sleep(60)"],
        env={**os.environ, **dict.fromkeys(_OWN_TUNNEL, ""), "BRIDGE_DB": str(here / "bridge.db"),
             "CLOUDFLARED_BIN": config.CLOUDFLARED_BIN, "PYTHONPATH": REPO}, stdout=subprocess.PIPE, text=True, cwd=REPO)
    try:
        assert any(line == "up\n" for line in bridge.stdout)
        left = int(pid.read_text())
        os.kill(left, 0)
    finally:
        bridge.kill()  # no handler, no stop()
        bridge.wait(5)
        bridge.stdout.close()

    def gone():
        try:
            os.kill(left, 0)
        except ProcessLookupError:
            return True

    _until(gone, 15)
    assert cf._said() == {} and cf.host() == HOST, "its last word isn't believed; the setting stays"
    # The next one opens the same port and is the only one on it.
    cf.start()
    _until(lambda: cf.state()["state"] == "up")
    assert int(pid.read_text()) != left


def test_the_mini_apps_tunnel_reads_the_rule_and_nothing_else_changes(here, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MINIAPP_TUNNEL", "cloudflare")
    monkeypatch.setattr(tunnel, "_named_configured", lambda: True)
    path = tmp_path / "panel.yml"
    monkeypatch.setattr(config, "TUNNEL_CONFIG_FILE", str(path))
    tunnel._write_config(8787)
    plain = path.read_text()
    _on(mode="shared")
    cf.start()
    cf._service.tick()
    assert cf._service._client is None, "no second connector on that tunnel"
    assert cf.state()["state"] == "error" and "Restart Mystical" in cf.state()["error"]
    tunnel._write_config(8787)
    assert path.read_text() == plain.replace("ingress:\n", "ingress:\n" + cf.shared_rules())
    assert cf.state()["state"] == "listening"
    # The panel's tunnel starts whatever is wrong here.
    monkeypatch.setattr(cf, "shared_rules", lambda: 1 / 0)
    tunnel._write_config(8787)
    assert path.read_text() == plain


# ── together: networks, moves, invitations, a device that manages ────────────


def _direct(far, route):
    """A direct listener on that node, told which network it is (all here is loopback)."""
    return far.node.do(
        "(lambda s: (setattr(s, 'route_of', lambda source: %r), "
        "__import__('threading').Thread(target=s.serve_forever, daemon=True).start(), "
        "s.server_address[1])[2])(node_peer._Server(('::', 0), node_trust.server_context()))" % route)


@pytest.fixture
def device(monkeypatch, tmp_path):
    """Act as another device: device("phone")."""
    import contextlib

    @contextlib.contextmanager
    def be(name):
        d = tmp_path / name
        d.mkdir(exist_ok=True)
        with monkeypatch.context() as m:
            m.setattr(node_trust, "state_dir", lambda: str(d))
            m.setattr(node_client, "_online", {})
            m.setattr(node_client, "_refused", {})
            yield

    return be


def _act(far, via=None, **body):
    """An action at the node, as its own Settings (or a device, `via`) would do it."""
    return far.node.do(f"node_api.post({body!r}, 555, via={via!r})")


INFO = ("GET", "/node/info")


def test_one_device_by_local_network_only_and_another_by_cloudflare_only(far, device, monkeypatch):
    lan, node = _direct(far, "lan"), far.node.id
    inv = far.node.do("node_trust.open_pairing('lan', manage=True)")
    node_client.pair("127.0.0.1", lan, inv["code"], "lan")
    arda = node_trust.node_id()
    with device("phone"):
        phone = node_trust.node_id()
        inv = far.invite("work")
        # Its code is for the tunnel: the ordinary port, open for arda, takes it from nobody.
        assert node_client.hello("127.0.0.1", lan)["pairing"] is False
        with pytest.raises(PermissionError, match="closed"):
            node_client.pair("127.0.0.1", lan, inv["code"], "lan")
        # And the way it was given is Settings' own: the address and the code, nothing on here.
        assert cf.state()["on"] is False
        out, status = node_api.post({"action": "pair", "host": inv["address"], "code": inv["code"]}, 555, None)
        assert status == 200, out
        assert node_client.call_json(node, *INFO)["network"] == "cloudflare"
        row = node_api.overview(None)["remotes"][0]
        assert (row["host"], row["transport"], row["level"]) == (HOST, "cloudflare", "work")
        # Not by the local network, whatever it says about where it comes from.
        with monkeypatch.context() as m:
            real = node_trust.sign_headers
            m.setattr(node_trust, "sign_headers", lambda *a: {
                **real(*a), "CF-Connecting-IP": "203.0.113.5", "X-Forwarded-For": "203.0.113.5", "CF-Ray": "1"})
            code, body, _ = node_client.call(node, *INFO, at={"host": "127.0.0.1", "port": lan, "transport": "lan"})
        assert code == 401 and json.loads(body)["why"] == "network"
    # Arda: not through the phone's address, and there is none of its own.
    at = {"host": HOST, "port": 443, "transport": "cloudflare", "cf_route": far.route}
    assert node_client.call(node, *INFO, at=at)[0] == 403
    assert node_client.call_json(node, *INFO)["network"] == "lan"
    # A new address and a new level for the phone are the phone's alone.
    before = far.node.do(f"node_trust.peer({arda!r})")
    _act(far, action="peer_access", id=phone, level="run")
    got, status = _act(far, action="peer_address", id=phone)
    assert status == 200 and got["address"].startswith(f"https://{HOST}/node/cf#")
    after = far.node.do(f"node_trust.peer({arda!r})")
    assert {**before, "seen": 0} == {**after, "seen": 0}
    assert "address" not in _act(far, action="peer_access", id=phone, level="work")[0]
    # Off for the tunnel closes the phone's way and not arda's.
    _act(far, action="cloudflare", on=False)
    with device("phone"), pytest.raises(node_client.NodeError):
        node_client.call(node, *INFO)
    assert node_client.call(node, *INFO)[0] == 200


def test_a_pairing_moves_to_cloudflare_and_back_without_pairing_again(far):
    lan, node, me = _direct(far, "lan"), far.node.id, node_trust.node_id()
    inv = far.node.do("node_trust.open_pairing('lan', 'work')")
    node_client.pair("127.0.0.1", lan, inv["code"], "lan")
    was = node_trust.remote(node)
    keys = ("id", "secret", "fingerprint")

    def move(**body):
        out, status = node_api.post({"action": "remote_connection", "id": node, **body}, 555, None)
        return out.get("note") or out["error"], status

    # A device that doesn't manage it needs the address its owner is shown there.
    said, status = move(transport="cloudflare")
    assert status == 400 and "Paste the address" in said
    address = _act(far, action="peer_access", id=me, network="cloudflare")[0]["address"]
    with pytest.raises(node_client.NodeError):  # no device uses the local network there now: its door is shut
        node_client.call(node, *INFO)
    said, status = move(host=address[:-5], transport="cloudflare")
    assert status == 400 and "copy all of it" in said
    now = node_trust.remote(node)
    assert (now["host"], now["port"], now["transport"]) == ("127.0.0.1", lan, "lan") and "cf_route" not in now
    assert move(host=address, transport="cloudflare")[1] == 200
    now = node_trust.remote(node)
    assert [now[k] for k in keys] == [was[k] for k in keys]
    assert (now["host"], now["transport"], now["network"], now["level"]) == (HOST, "cloudflare", "cloudflare", "work")
    # Now one that manages it: back, and here again, both ends from this side.
    _act(far, action="peer_access", id=me, manage=True)
    assert "only that way" in node_api.connect_over(node, "lan", "127.0.0.1", lan)
    now = node_trust.remote(node)
    assert now["transport"] == "lan" and "cf_route" not in now
    assert far.node.do("node_trust.pending_revert()") is None
    with pytest.raises(node_client.NodeError):
        node_client.call(node, *INFO, at={"host": HOST, "port": 443, "transport": "cloudflare",
                                          "cf_route": cfc.parse_address(address)[1]})
    said, status = move(transport="cloudflare")
    assert status == 200 and "only that way" in said, said
    now = node_trust.remote(node)
    assert [now[k] for k in keys] == [was[k] for k in keys] and now["transport"] == "cloudflare"
    assert far.node.do(f"node_trust.peer({me!r})['level']") == "admin"


def test_a_move_that_doesnt_get_through_is_put_back_at_both_ends(far):
    lan, node, me = _direct(far, "lan"), far.node.id, node_trust.node_id()
    far.pair(manage=True)
    was = node_trust.remote(node)
    with pytest.raises(ValueError, match="old address is back"):
        node_api.connect_over(node, "lan", "127.0.0.1", _free_port())
    assert {k: node_trust.remote(node)[k] for k in ("host", "transport", "cf_route")} == {
        k: was[k] for k in ("host", "transport", "cf_route")}
    assert far.node.do(f"node_trust.peer({me!r})['network']") == "lan"
    assert far.node.do("bool(node_trust.revert_due(__import__('time').time() + 61))") is True
    node_client.forget(node)
    assert node_client.call_json(node, *INFO)["network"] == "cloudflare", "its address works again"
    # The other way: the tunnel is down when it moves there.
    assert "only that way" in node_api.connect_over(node, "lan", "127.0.0.1", lan)
    far.edge.says = b"HTTP/1.1 530 \r\n\r\n"
    with pytest.raises(ValueError, match="old address is back"):
        node_api.connect_over(node, "cloudflare", "", 0)
    assert node_trust.remote(node)["transport"] == "lan" and "cf_route" not in node_trust.remote(node)
    assert far.node.do("bool(node_trust.revert_due(__import__('time').time() + 61))") is True
    assert node_client.call_json(node, *INFO)["network"] == "lan"


def test_a_device_on_cloudflare_cant_close_or_change_its_own_way_in(far):
    far.pair(manage=True)
    me = node_trust.node_id()
    for body in ({"action": "cloudflare", "on": False}, {"action": "cloudflare", "mode": "quick"},
                 {"action": "peer_address", "id": me}):
        assert _act(far, via=me, **body)[1] == 400, body
    assert far.node.do("cf.state()")["state"] == "listening"
    assert node_client.call(far.node.id, *INFO)[0] == 200


@pytest.mark.parametrize("end", [
    "node_trust.close_pairing()",
    "node_trust.open_pairing('cloudflare') and None",
    "(lambda d: (d['pairing'].update(until=1.0), node_trust._save(d)))(node_trust._load()) and None",
])
def test_an_invitation_that_is_over_answers_like_no_address_at_all(far, end):
    far.invite()
    far.node.do("node_trust._lock.__enter__() and None")
    far.node.do(end)
    far.node.do("node_trust._lock.__exit__() and None")
    assert _knock(far.node.port, token=far.route)[0] == 404
    with pytest.raises(node_client.NodeError, match="doesn't accept this address"):
        node_client.pair(HOST, 443, far.code, "cloudflare", far.route)
    assert far.node.do("node_trust.peers()") == []


def test_a_stale_address_is_given_up_until_someone_looks(far, monkeypatch):
    clock = [1000.0]
    far.pair()
    node = far.node.id
    far.edge.says = b"HTTP/1.1 404 Not Found\r\n\r\n"
    monkeypatch.setattr(cfc, "time", types.SimpleNamespace(monotonic=lambda: clock[0] + time.monotonic()))
    dials = far.edge.dials
    for _ in range(12):
        with pytest.raises(node_client.NodeError) as e:
            node_client.call(node, *INFO)
        clock[0] += 120
    assert far.edge.dials - dials == cfc.STALE and "until you check its address" in str(e.value)
    assert far.route not in str(e.value)
    # A wrong hostname typed in: the private part is tried there once, and nothing is saved.
    with pytest.raises(ValueError, match="Nothing was changed"):
        _move(far, HOST)
    assert far.edge.dials - dials == cfc.STALE + 1
    # The right one: it is tried now, not after the wait.
    far.edge.says = None
    assert "Connected" in _move(far, HOST)
    assert node_client.call(node, *INFO)[0] == 200


def test_an_address_is_for_the_network_it_says(here):
    a = cfc.make_address(HOST, "r" * 43)
    assert node_api._endpoint(a, 8792) == node_api._endpoint(a, None, "cloudflare") == {
        "host": HOST, "port": 443, "transport": "cloudflare", "cf_route": "r" * 43}
    assert node_api._endpoint(f"https://{HOST}/", None, "cloudflare", known="k")["cf_route"] == "k"
    for bad in ((a, None, "lan"), (HOST, None), (HOST, None, "cloudflare"), ("", None, "cloudflare"),
                ("192.168.1.9", None, "cloudflare", "k"), (f"http://{HOST}", None)):
        with pytest.raises(ValueError):
            node_api._endpoint(*bad)


def test_the_terminal_command(here, monkeypatch, capsys):
    monkeypatch.setattr(node_setup, "_live_settings", lambda: None)
    monkeypatch.setattr(sys, "stdin", open(os.devnull))
    run = node_setup.main
    assert run(["pair", "--network", "cloudflare"]) == 1 and node_trust.pairing_state() is None
    for bad in (["--quick", "--hostname", HOST], ["--quick", "--shared"], ["--hostname", HOST, "--tunnel", "x"],
                ["--shared", "--hostname", HOST]):
        assert run(["cloudflare", "on", *bad]) == 1, bad
    assert cf.settings()["on"] is False
    assert run(["cloudflare", "on", "--external", "--hostname", HOST]) == 0
    _peer("phone")
    capsys.readouterr()
    assert run(["pair", "--network", "cloudflare"]) == 0
    assert re.search(rf"https://{HOST}/node/cf#[\w-]{{43}}\n", capsys.readouterr().out)
    assert run(["access", "set", "phone", "--network", "cloudflare", "--level", "run"]) == 0
    _, token = cfc.parse_address(capsys.readouterr().out.strip().splitlines()[-1])
    assert cf._route(cf._digest(token)) == {"peer": "phone"}
    assert run(["cloudflare"]) == 0 and token not in capsys.readouterr().out
    assert run(["access", "reset"]) == 0
    assert cf.settings()["on"] is False and node_trust.peers() == []
