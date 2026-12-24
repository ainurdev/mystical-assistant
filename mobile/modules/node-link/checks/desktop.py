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
import hashlib
import hmac
import http.server
import json
import os
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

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
                return self.answer(bare, body)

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
                if what == "text":
                    return self.say(b"<p>hello</p>", ctype="text/html")
                if what == "big":
                    return self.say({"pad": "x" * 3_000_000})
                return self.say({"method": self.command, "path": self.path, "size": len(body),
                                 "sha": hashlib.sha256(body).hexdigest(), "connection": self.number})

            do_GET = do_POST = handle_any

        return Handler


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
def cloudflare(port, host):
    from bridge import node_cloudflare as cf
    cf.configure(mode="external", hostname=host, port=port); cf.enable(); cf.start(); cf._service.tick()
    return cf.state()["state"]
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
        out = json.dumps({"path": self.path, "method": self.command, "size": len(body),
                          "via": self.headers.get("X-Mystical-Via-Node")}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_POST = _say


class Control(http.server.BaseHTTPRequestHandler):
    """Plain HTTP for the checks: GET /seen?of=NAME, /unpair?of=NAME,
    /invite?network=lan (a code from the real one), /do?code=... (the real one)."""

    desks: "dict[str, Desktop]" = {}
    real: "Real | None" = None

    def log_message(self, *args):
        pass

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/seen":
            d = self.desks[q["of"]]
            out = {"seen": d.seen, "connections": d.connections}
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
            # says it is `good`, with a certificate of its own
            "impostor": Desktop(tmp, "impostor", node_id=good.id),
            "lost": Desktop(tmp, "lost", faults=["lost_finish"]),
            "swapped": Desktop(tmp, "swapped", faults=["swap_cert"]),
        }
        Control.desks = desks
        control = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Control)
        threading.Thread(target=control.serve_forever, daemon=True).start()
        where = {"code": CODE, "control": control.server_address[1],
                 "desktops": {k: {"id": d.id, "port": d.port, "fingerprint": d.fp} for k, d in desks.items()}}
        if os.path.exists(vectors := os.path.join(FROM, a.vectors)):
            with open(vectors) as f:
                where["vectors"] = json.load(f)
        if a.source:
            os.makedirs(home := os.path.join(tmp, "real"))
            real = Control.real = Real(os.path.abspath(os.path.join(FROM, a.source)), home)
            where["real"] = {"id": real.id, "port": real.do("direct('lan')"),
                             "tailscale": real.do("direct('tailscale')")}
        try:
            return subprocess.run([x for x in a.command if x != "--"], env={**os.environ, "NODE_LINK_CHECK": json.dumps(where)}).returncode
        finally:
            if a.source:
                real.p.kill()


if __name__ == "__main__":
    sys.exit(main())
