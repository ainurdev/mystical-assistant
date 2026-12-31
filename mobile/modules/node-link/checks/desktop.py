"""Stand-in desktops for the NodeLink checks. All on loopback, all made up.

    python3 desktop.py [--source CHECKOUT] [--vectors FILE] -- COMMAND...

Starts the desktops, runs COMMAND with NODE_LINK_CHECK set to where they are (JSON),
and exits with its status. The Kotlin and the Swift checks read the same JSON, so both
clients meet the same desktops.

Two kinds:
  fakes   written here from the protocol, with the faults a real desktop doesn't make on
          demand: a lost last answer, another certificate, a cut or endless answer.
  real    the bridge's own node port from CHECKOUT, in its own process with an empty state
          folder. It proves the client against the desktop's code and not only against
          this file. Left out when the checkout has no per-device networks.

Stdlib only, plus the `openssl` command for throwaway certificates.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import http.server
import json
import os
import secrets
import select
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

HOST = "nodes.example.test"
PICTURE = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 1200  # 307,208 bytes that aren't text
CODE = "ABCD-EFGH-JKLM-NPQR"
FROM = os.environ.get("NODE_LINK_FROM", "")  # where run.sh was started
VECTORS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../../contract/vectors.json")


def make_cert(folder: str, name: str, san: str = "") -> "tuple[str, str]":
    crt, key = os.path.join(folder, name + ".crt"), os.path.join(folder, name + ".key")
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
         "-keyout", key, "-out", crt, "-days", "2", "-subj", "/CN=" + (san or "mystical-node")]
        + (["-addext", "subjectAltName=DNS:" + san] if san else []),
        check=True, capture_output=True, timeout=30)
    return crt, key


def fingerprint(crt: str) -> str:
    with open(crt) as f:
        return hashlib.sha256(ssl.PEM_cert_to_DER_cert(f.read())).hexdigest()


def server_context(cert: "tuple[str, str]") -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(*cert)
    return ctx


# Pretend terminals, by id. None has a shell: each plays one part.
TERMS = {"echo": "ec40ec40", "exits": "e41700", "refused": "4030403", "forged": "bad0bad0", "drops": "d409d409",
         "flood": "f100d0", "mute": "33333333", "stuck": "57ac57ac"}


def frame(op: int, data: bytes) -> bytes:
    n = len(data)
    return bytes([0x80 | op]) + (bytes([n]) if n < 126 else b"\x7e" + n.to_bytes(2, "big") if n < 65536 else b"\x7f" + n.to_bytes(8, "big")) + data


def mac(key: str, *parts: str, sep: str) -> str:
    return hmac.new(key.encode(), sep.join(parts).encode(), hashlib.sha256).hexdigest()


class Desktop:
    """One fake desktop. `faults`: lost_finish, swap_cert (another certificate from the
    second connection on)."""

    def __init__(self, folder: str, name: str, node_id: "str | None" = None, faults=()):
        self.name, self.id, self.faults = name, node_id or secrets.token_hex(8), set(faults)
        self.cert = make_cert(folder, name)
        self.fp = fingerprint(self.cert[0])
        self.ctx = server_context(self.cert)
        self.other = server_context(make_cert(folder, name + "-other")) if "swap_cert" in faults else None
        self.peers: "dict[str, str]" = {}
        self.nonces: "dict[str, str]" = {}
        self.used: "set[str]" = set()
        self.seen: "list[str]" = []  # every request line that got through TLS
        self.connections = 0
        self.frames: "dict[str, list]" = {}  # by terminal: [first byte, masked, bytes in hex]
        desk = self

        class Server(http.server.ThreadingHTTPServer):
            daemon_threads = True

            def finish_request(self, request, client_address):
                desk.connections += 1
                ctx = desk.other if desk.other and desk.connections > 1 else desk.ctx
                try:
                    request.settimeout(30)
                    tls = ctx.wrap_socket(request, server_side=True)
                except OSError:
                    return
                try:
                    super().finish_request(tls, client_address)
                finally:
                    tls.close()

            def handle_error(self, request, client_address):
                pass

        self.server = Server(("127.0.0.1", 0), self._handler())
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def _handler(desk):  # noqa: N805
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def setup(self):
                super().setup()
                self.number = desk.connections

            def log_message(self, *args):
                pass

            def say(self, out, status=200, ctype="application/json"):
                data = out if isinstance(out, bytes) else json.dumps(out).encode()
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def handle_any(self):
                desk.seen.append(f"{self.command} {self.path}")
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                bare = self.path.split("?")[0]
                if bare == "/node/pair/hello":
                    n1, n2 = json.loads(body)["nonce"], secrets.token_hex(16)
                    desk.nonces[n1] = n2
                    return self.say({"nonce": n2, "id": desk.id, "name": desk.name,
                                     "proof": mac(CODE.replace("-", ""), "node", desk.fp, n1, n2, sep="|")})
                if bare == "/node/pair/finish":
                    said = json.loads(body)
                    n1 = said["nonce"]
                    want = mac(CODE.replace("-", ""), "device", desk.fp, n1, desk.nonces.pop(n1, ""), sep="|")
                    if not hmac.compare_digest(want, said["proof"]):
                        return self.say({"error": "wrong code"}, 403)
                    secret = secrets.token_hex(32)
                    desk.peers[said["device"]["id"]] = secret
                    if "lost_finish" in desk.faults:
                        self.close_connection = True
                        return None
                    return self.say({"secret": secret, "level": "admin", "network": "lan",
                                     "id": desk.id, "name": desk.name})
                h = self.headers
                secret = desk.peers.get(h.get("X-Node-Id") or "")
                if not secret:
                    return self.say({"error": "not paired", "why": "unpaired"}, 401)
                want = mac(secret, self.command, self.path, h["X-Node-Ts"], h["X-Node-Nonce"],
                           hashlib.sha256(body).hexdigest(), sep="\n")
                if (not hmac.compare_digest(want, h.get("X-Node-Sig") or "") or h["X-Node-Nonce"] in desk.used
                        or abs(time.time() - int(h["X-Node-Ts"])) > 120):
                    return self.say({"error": "bad signature", "why": "signature"}, 401)
                desk.used.add(h["X-Node-Nonce"])
                if bare.startswith("/node/term/"):
                    return self.terminal(bare.removeprefix("/node/term/"))
                return self.answer(bare, body)

            def terminal(self, tid):
                if tid == TERMS["refused"]:
                    return self.say({"error": "this device's access (run) doesn't include terminals"}, 403)
                self.close_connection = True
                accept = base64.b64encode(hashlib.sha1((self.headers["Sec-WebSocket-Key"] + _WS).encode()).digest()).decode()
                assert self.headers["Sec-WebSocket-Version"] == "13" and self.headers["Upgrade"].lower() == "websocket"
                # The first frames in the same write as the 101: they mustn't be lost in between.
                self.wfile.write((f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                                  f"Sec-WebSocket-Accept: {'x' + accept[1:] if tid == TERMS['forged'] else accept}\r\n\r\n").encode()
                                 + frame(1, b'{"type":"replay"}') + frame(2, b"kept \x00\xff") + frame(1, b'{"type":"live"}'))
                if tid == TERMS["exits"]:
                    return self.wfile.write(frame(2, b"bye") + frame(8, (4001).to_bytes(2, "big") + b"exited"))
                if tid == TERMS["flood"]:
                    for i in range(96):
                        self.wfile.write(frame(2, bytes([i]) * 32768))
                    self.wfile.write(frame(1, b'{"type":"mark"}') + frame(2, b"end"))
                if tid == TERMS["stuck"]:
                    return time.sleep(20)
                got = desk.frames.setdefault(tid, [])
                while len(head := self.rfile.read(2)) == 2:
                    n = head[1] & 0x7F
                    n = int.from_bytes(self.rfile.read(2 if n == 126 else 8), "big") if n > 125 else n
                    key = self.rfile.read(4) if head[1] & 0x80 else b"\0" * 4
                    data = bytes(b ^ key[i % 4] for i, b in enumerate(self.rfile.read(n)))
                    got.append([head[0], bool(head[1] & 0x80), data.hex()])
                    if head[0] == 0x88:
                        return self.wfile.write(frame(8, data))
                    if head[0] == 0x89 and tid != TERMS["mute"]:
                        self.wfile.write(frame(10, data))
                    if head[0] == 0x82 and tid == TERMS["drops"]:
                        return None
                    if head[0] == 0x82:
                        self.wfile.write(frame(2, data))
                return None

            def answer(self, bare, body):
                if bare == "/node/info":
                    return self.say({"id": desk.id, "name": desk.name, "level": "admin", "network": "lan"})
                what = bare.removeprefix("/node/api/")
                if what == "cut":  # half an answer
                    self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{\"half\":")
                    self.close_connection = True
                    return None
                if what == "endless":
                    self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Length: 99999999999\r\n\r\n")
                    self.close_connection = True
                    return None
                if what == "drop-once" and desk.seen.count(f"{self.command} {self.path}") == 1:
                    self.close_connection = True
                    return None
                if what == "slow":
                    time.sleep(5)
                if what == "moved":
                    self.send_response(302)
                    self.send_header("Location", "https://example.test/")
                    self.send_header("Content-Length", "2")
                    self.end_headers()
                    self.wfile.write(b"{}")
                    return None
                if what == "sound":  # as it came, and slower to answer than a small write may be
                    return self.say({"sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
                if what == "text":
                    return self.say(b"<p>hello</p>", ctype="text/html")
                if what == "attachment":
                    if "none.png" in self.path:
                        return self.say({"error": "not found"}, 404)
                    return self.say(PICTURE, ctype="image/png")
                if what == "big":
                    return self.say({"pad": "x" * 3_000_000})
                return self.say({"method": self.command, "path": self.path, "size": len(body),
                                 "sha": hashlib.sha256(body).hexdigest(), "connection": self.number})

            do_GET = do_POST = handle_any

        return Handler


class Edge:
    """Cloudflare and cloudflared, as far as a byte stream can tell. It ends the outer TLS for
    HOST and keeps a copy of what it could read. Which desktop: by the route."""

    def __init__(self, folder: str):
        self.cert = make_cert(folder, "edge", HOST)
        self.ctx = server_context(self.cert)
        self.routes: "dict[str, object]" = {}  # route -> a port with the desktop's TLS, or an HTTP status
        self.ingress = 0  # the real one's, for every other route
        self.dials: "dict[str, int]" = {}
        self.read = bytearray()
        self.ls = socket.create_server(("127.0.0.1", 0))
        self.port = self.ls.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            raw, _ = self.ls.accept()
            threading.Thread(target=self._one, args=(raw,), daemon=True).start()

    def _one(self, raw):
        try:
            tls = self.ctx.wrap_socket(raw, server_side=True)
            head = b""
            while b"\r\n\r\n" not in head:
                if not (got := tls.recv(4096)):
                    return
                head += got
        except OSError:
            return
        self.read += head
        text = head.decode("latin-1")
        lines = dict(x.split(": ", 1) for x in text.split("\r\n")[1:] if ": " in x)
        lines = {k.lower(): v for k, v in lines.items()}
        route = lines.get("sec-websocket-protocol", "").partition("route.")[2]
        self.dials[route] = self.dials.get(route, 0) + 1
        to = self.routes.get(route, self.ingress)
        try:
            if to in (301, 404, 503) or not to or not text.startswith("GET /node/cf HTTP/1.1\r\n") or lines["host"] != HOST:
                tls.sendall(f"HTTP/1.1 {to or 404} No\r\nLocation: https://{HOST}/login\r\nContent-Length: 0\r\n\r\n".encode())
                return
            back = socket.create_connection(("127.0.0.1", to))
            if to == self.ingress:
                back.sendall(head)
                self._both(tls, back, lambda b: b, lambda b: b)
                return
            accept = base64.b64encode(hashlib.sha1((lines["sec-websocket-key"] + _WS).encode()).digest()).decode()
            tls.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                         f"Sec-WebSocket-Accept: {accept}\r\nSec-WebSocket-Protocol: mystical-node.v1\r\n\r\n").encode())
            self._both(tls, back, Unframe().feed, reframe)
        except (OSError, ValueError):
            pass
        finally:
            tls.close()

    def _both(self, tls, back, inward, outward):
        """One loop, because an SSLSocket isn't for two threads."""
        while True:
            for s in [tls] if tls.pending() else select.select([tls, back], [], [], 60)[0]:
                data = s.recv(65536)
                if not data:
                    return back.close()
                if s is tls:
                    data = inward(data)
                self.read += data  # without the masks, which hide nothing from it
                if s is tls:
                    back.sendall(data)
                else:
                    tls.sendall(outward(data))


_WS = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class Unframe:
    """A client's masked binary frames, joined. Anything it mustn't send is an error."""

    def __init__(self):
        self.buf = b""

    def feed(self, data: bytes) -> bytes:
        self.buf += data
        out = b""
        while len(self.buf) >= 6:
            op, n, at = self.buf[0], self.buf[1] & 0x7F, 2
            if not self.buf[1] & 0x80 or op not in (0x82, 0x88, 0x89, 0x8A):
                raise ValueError("not a frame a device sends")
            if n > 125:
                size = 2 if n == 126 else 8
                n, at = int.from_bytes(self.buf[2:2 + size], "big"), 2 + size
            if n > 256 * 1024:
                raise ValueError("too large")
            if len(self.buf) < at + 4 + n:
                break
            key, body = self.buf[at:at + 4], self.buf[at + 4:at + 4 + n]
            self.buf = self.buf[at + 4 + n:]
            if op == 0x82:
                pad = (key * (n // 4 + 1))[:n]
                out += (int.from_bytes(body, "big") ^ int.from_bytes(pad, "big")).to_bytes(n, "big") if n else b""
        return out


def reframe(data: bytes) -> bytes:
    """A message in two pieces with a ping between them, as a proxy may send it."""
    def one(op: int, part: bytes) -> bytes:
        n = len(part)
        return bytes([op]) + (bytes([n]) if n < 126 else b"\x7e" + n.to_bytes(2, "big")) + part

    half = min(len(data) // 2, 30000)
    return one(0x02, data[:half]) + one(0x89, b"hi") + b"".join(
        one(0x80 if i + 30000 >= len(data) else 0x00, data[i:i + 30000]) for i in range(half, len(data), 30000))


# Runs each line it's sent and answers {"got": ...}: the pairing branch's own test trick.
_REAL = """
import json, sys, threading
from bridge import node_peer, node_trust
assert "network" in node_trust.open_pairing.__code__.co_varnames
node_trust._address_toward = lambda target: None
node_trust.set_name("homelab")
def direct(route):
    s = node_peer._Server(("::", 0), node_trust.server_context())
    s.route_of = lambda source: route  # everything here is loopback, which it refuses
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]
# Its own upgrade, frames and access checks, and a pretend terminal behind them: no shell starts.
class Term:
    owner, subs, sizes = "", [], []
    def attach(self, send, on_close=None, replay=False):
        if replay: send(b"kept", True)
        self.subs.append((send, on_close))
        return self.subs[-1]
    def detach(self, sub): self.subs.remove(sub)
    def write(self, data): [send(b"echo:" + data) for send, _ in list(self.subs)]
    def exit(self): [bye() for _, bye in list(self.subs)]
def pretend():
    from bridge import terminals
    terminals.get = {"abc123": term}.get
    terminals.resize = lambda tid, cols, rows: term.sizes.append([tid, cols, rows])
    return True
term = Term()
def cloudflare(port, host):
    from bridge import node_cloudflare as cf
    cf.configure(mode="external", hostname=host, port=port); cf.enable(); cf.start(); cf._service.tick()
    return cf.state()["state"]
def allow(device):
    from bridge import node_cloudflare as cf
    return cf.allow(device)
print(json.dumps({"got": node_trust.node_id()}), flush=True)
for line in sys.stdin:
    try:
        got = eval(line)
    except Exception as e:
        got = "raised " + repr(e)
    print(json.dumps({"got": got}, default=str), flush=True)
"""


class Real:
    def __init__(self, source: str, folder: str):
        dash = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Dash)
        threading.Thread(target=dash.serve_forever, daemon=True).start()
        env = {"PATH": os.environ["PATH"], "HOME": folder, "SHELL": "/bin/sh", "PYTHONPATH": source,
               "PYTHONDONTWRITEBYTECODE": "1", "BRIDGE_DB": os.path.join(folder, "bridge.db"),
               "DASH_PORT": str(dash.server_address[1]), "DASH_TOKEN": "made-up",
               "TELEGRAM_BOT_TOKEN": "12345:MADEUP", "ALLOWED_CHAT_IDS": "555"}
        self.lock = threading.Lock()
        self.p = subprocess.Popen([sys.executable, "-c", _REAL], env=env, cwd=folder, text=True,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.id = self._line()

    def _line(self):
        while line := self.p.stdout.readline():
            if line.startswith('{"got"'):
                return json.loads(line)["got"]
        raise RuntimeError("that checkout can't stand in: " + self.p.stderr.read()[-300:])

    def do(self, code: str):
        with self.lock:
            self.p.stdin.write(code + "\n")
            self.p.stdin.flush()
            got = self._line()
        if str(got).startswith("raised "):
            raise RuntimeError(got)
        return got


class _Dash(http.server.BaseHTTPRequestHandler):
    """The dashboard behind the real node port: says what it was asked."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def _say(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.startswith("/local/attachment?"):
            return self._out(200, PICTURE, "image/png") if "plan.png" in self.path else self._out(404, b'{"error": "not found"}')
        out = json.dumps({"path": self.path, "method": self.command, "size": len(body),
                          "via": self.headers.get("X-Mystical-Via-Node")}).encode()
        self._out(200, out)

    def _out(self, status, out, ctype="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_POST = _say


class Control(http.server.BaseHTTPRequestHandler):
    """Plain HTTP for the checks: GET /seen?of=NAME, /unpair?of=NAME,
    /invite?network=lan (a code from the real one), /do?code=... (the real one)."""

    desks: "dict[str, Desktop]" = {}
    edge: "Edge | None" = None
    real: "Real | None" = None

    def log_message(self, *args):
        pass

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/seen":
            d = self.desks[q["of"]]
            out = {"seen": d.seen, "frames": d.frames, "connections": d.connections}
        elif u.path == "/edge":  # how often a route was used; whether the edge could read a text
            if "to" in q:  # from now on this route gets that HTTP status
                self.edge.routes[q["route"]] = int(q["to"])
            out = {"dials": self.edge.dials.get(q.get("route"), 0), "reads": q.get("text", CODE).encode() in self.edge.read}
        elif u.path == "/unpair":
            self.desks[q["of"]].peers.clear()
            out = {}
        elif u.path == "/invite":
            out = self.real.do(f"node_trust.open_pairing({q['network']!r}, None, manage=True)")
        else:
            out = {"got": self.real.do(q["code"])}
        data = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="", help="a checkout whose node port to run as `real`")
    ap.add_argument("--vectors", default=VECTORS, help="contract/vectors.json, when it isn't in this checkout")
    ap.add_argument("command", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    with tempfile.TemporaryDirectory(prefix="node-link-check-") as tmp:
        good = Desktop(tmp, "good")
        desks = {
            "good": good,
            "other": Desktop(tmp, "other"),
            "album": Desktop(tmp, "album"),
            "sound": Desktop(tmp, "sound"),
            # says it is `good`, with a certificate of its own
            "impostor": Desktop(tmp, "impostor", node_id=good.id),
            "lost": Desktop(tmp, "lost", faults=["lost_finish"]),
            "swapped": Desktop(tmp, "swapped", faults=["swap_cert"]),
        }
        Control.desks = desks
        edge = Control.edge = Edge(tmp)
        routes = {k: (secrets.token_urlsafe(32), to) for k, to in
                  {"good": good.port, "kotlin": good.port, "swift": good.port, "album": desks["album"].port, "sound": desks["sound"].port, "impostor": desks["impostor"].port, "gone": 404, "login": 301, "full": 503}.items()}
        edge.routes = dict(routes.values())
        control = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Control)
        threading.Thread(target=control.serve_forever, daemon=True).start()
        where = {"code": CODE, "control": control.server_address[1], "terminals": TERMS, "picture": hashlib.sha256(PICTURE).hexdigest(),
                 "edge": {"port": edge.port, "host": HOST, "ca": open(edge.cert[0]).read(), "routes": {k: v[0] for k, v in routes.items()}},
                 "desktops": {k: {"id": d.id, "port": d.port, "fingerprint": d.fp} for k, d in desks.items()}}
        if os.path.exists(vectors := os.path.join(FROM, a.vectors)):
            with open(vectors) as f:
                where["vectors"] = json.load(f)
        if a.source:
            os.makedirs(home := os.path.join(tmp, "real"))
            real = Control.real = Real(os.path.abspath(os.path.join(FROM, a.source)), home)
            real.do("pretend()")
            where["real"] = {"id": real.id, "port": real.do("direct('lan')"),
                             "tailscale": real.do("direct('tailscale')")}
            with socket.create_server(("127.0.0.1", 0)) as s:
                edge.ingress = s.getsockname()[1]
            if (state := real.do(f"cloudflare({edge.ingress}, {HOST!r})")) != "listening":
                raise RuntimeError(f"its Cloudflare entrance is {state}")
        try:
            return subprocess.run([x for x in a.command if x != "--"], env={**os.environ, "NODE_LINK_CHECK": json.dumps(where)}).returncode
        finally:
            if a.source:
                real.p.kill()


if __name__ == "__main__":
    sys.exit(main())
