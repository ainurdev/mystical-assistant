"""The server a node opens for the devices paired with it.

TLS on node_trust's own certificate, on the port the setup chose (8792), and
only while the access answer is something other than "off". It binds every
interface, because a laptop's LAN address and a Tailscale address both come and
go, and filters each connection by where it comes from (node_trust.source_allowed):
"lan" takes private and link-local addresses and nothing from the tailnet's
100.64/10, "tailscale" the reverse, and a public address never gets a byte back.
shortcut: binding to the matching interfaces instead would also keep the port
closed to a scan; it needs a re-bind on every address change. The source check,
TLS and the signature are what hold the line meanwhile.

What a paired device can reach is the node's own dashboard API, forwarded to
127.0.0.1 with the dashboard's token, and only the paths its level allows
(ALLOW below): "run" starts and follows turns, "work" adds the project's files,
git, terminals, NEW PROJECT (a folder, a clone; no more than its shell can), dev servers and the reads a sync of its work needs (node_sync.py), "admin" everything (settings and accounts
included). The dashboard's other own-token routes (gateway, hook, run API) and
its streams are never forwarded. The one stream this port carries is a
terminal's, at "work": GET /node/term/<id>, a signed websocket upgrade pumped
right here to the PTY (_terminal, term_stream.py). The forwarded request carries
X-Mystical-Via-Node, which only this process can put there (the dashboard listens
on loopback, behind its token): Settings ▸ Nodes uses it to undo an access change
made from another device unless that device confirms it within a minute
(bridge/node_api.py).

Which chats: the dashboard lets a request that came this way run and follow
turns only in sessions that same device created here (dashboard/server.py
_via_owns), so a guest at "run" can't continue the owner's own chats. One of the
owner's own devices ("mine") at admin can: it lists this machine's chats and
carries them on from there (bridge/node_mirror.py).

Unauthenticated, while pairing is open: /node/pair/hello and /node/pair/finish.
Their bodies, and any request that doesn't name a paired device with a fresh
timestamp, are capped at SMALL_BODY before anything is read.
Always: GET /node/hello, which says it is Mystical and, only while pairing is
open, its name and id (what discovery lists).
"""

from __future__ import annotations

import http.client
import json
import os
import re
import ssl
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from bridge import config, node_lid, node_trust

MAX_BODY = 64 * 1024 * 1024
SMALL_BODY = 16 * 1024  # pairing's nonce and proof, or an unsigned request

# (method, regex on the path after /local/) per level; a level includes the ones before it.
_RUN = [
    (
        "GET",
        r"projects|state|run/[0-9a-f]{8,64}|attachment|profiles|acp/agents|sysinfo",
    ),
    ("GET", r"butler(/(retro|updates))?"),
    ("POST", r"run|run/[0-9a-f]{8,64}/(respond|interrupt|steer)|sessions|session/settings|git-level|chat-images/upload"
     r"|butler/(elevate|step-down|respond|tell|task|add|clear|pin|read|retro/(start|stop|item|submit|dismiss))"),
]
_WORK = [
    (
        "GET",
        r"(files|complete|git|github)(/.*)?|sessions(/.*)?|terminals|servers|logs|shell"
        r"|tree|agents(/activity)?"
        r"|sync/(status|snapshot|bundle|part|manifest|blob|patch)",
    ),
    (
        "POST",
        r"(files|git|github)/.*|terminals(/.*)?|shell(/kill)?|server|preview/detect"
        r"|projects/create",
    ),
]
_NEVER = re.compile(r"(gateway|hook|runs)(/.*)?|stream/.*|ws/.*")
ALLOW = {"run": _RUN, "work": _RUN + _WORK}


def allowed(level: str, method: str, sub: str) -> bool:
    """Whether a device at `level` may call /local/<sub> with `method`.

    A path with an empty, "." or ".." segment, a backslash, a percent escape, a
    "#" or ";" (which urlparse on the dashboard's side would cut the path at) or
    any character outside printable ASCII is refused at every level: the patterns
    above match the path as written, so "files/../accounts" would pass `files/.*`
    and leave the meaning to whatever reads it next. The dashboard compares raw
    paths today; this doesn't rely on it."""
    segs = sub.split("/")
    if (
        any(x in ("", ".", "..") for x in segs)
        or any(ch in sub for ch in "\\%#;")
        or not all(33 <= ord(ch) < 127 for ch in sub)
    ):
        return False
    if _NEVER.fullmatch(sub):
        return False
    if level == "admin":
        return True
    return any(m == method and re.fullmatch(rx, sub) for m, rx in ALLOW.get(level, []))


class _Handler(BaseHTTPRequestHandler):
    server_version = "MysticalNode"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet: the bridge's log is not an access log
        pass

    def _send(self, code: int, data: bytes, ctype: str = "application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _json(self, obj, code: int = 200):
        self._send(code, json.dumps(obj).encode())

    def _body(self, cap: int = MAX_BODY) -> "bytes | None":
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if n < 0 or n > cap:
            return None
        return self.rfile.read(n) if n else b""

    def _gate(self) -> bool:
        if not node_trust.source_allowed(self.client_address[0]):
            self.close_connection = True
            self._json({"error": "not from here"}, 403)
            return False
        return True

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def _handle(self, method: str):
        if not self._gate():
            return
        path = self.path
        bare = path.split("?", 1)[0]
        # Before reading a byte of the body: only a request that names a paired
        # device, freshly signed, gets the big allowance (images in a prompt). The
        # unauthenticated routes take a nonce and a proof; anything else gets a
        # small cap, so nobody on the network can make this hold 64 MB per thread.
        signed = bool(node_trust.peer(self.headers.get("X-Node-Id") or "")) and (
            node_trust.fresh(self.headers.get("X-Node-Ts") or "")
        )
        body = self._body(MAX_BODY if signed else SMALL_BODY)
        if body is None:
            self.close_connection = True
            return self._json({"error": "body too large"}, 413)
        try:
            if bare == "/node/hello" and method == "GET":
                return self._json(_hello())
            if bare == "/node/pair/hello" and method == "POST":
                data = json.loads(body or b"{}")
                return self._json(node_trust.pair_hello(str(data.get("nonce") or "")))
            if bare == "/node/pair/finish" and method == "POST":
                data = json.loads(body or b"{}")
                out = node_trust.pair_finish(
                    str(data.get("nonce") or ""),
                    str(data.get("proof") or ""),
                    data.get("device") or {},
                )
                print(
                    f"[nodes] paired with {(data.get('device') or {}).get('name')!r} at {out['level']}"
                )
                return self._json(out)
        except PermissionError as e:
            return self._json({"error": str(e)}, 403)
        except (ValueError, TypeError, AttributeError) as e:
            # AttributeError: a JSON body that isn't an object ([], "x", a device
            # that's a string). An answer, not a dropped connection.
            return self._json({"error": str(e) or "bad request"}, 400)

        peer = node_trust.verify(self.headers, method, path, body)
        if not peer:
            return self._json(_refusal(self.headers), 401)
        node_trust.touch_peer(peer["id"])
        if bare == "/node/info" and method == "GET":
            return self._json(
                {
                    "id": node_trust.node_id(),
                    "name": node_trust.node_name(),
                    "level": peer["level"],
                }
            )
        if bare.startswith("/node/term/") and method == "GET":
            return self._terminal(bare[len("/node/term/") :], path[len(bare) :], peer)
        if bare.startswith("/node/api/"):
            sub = bare[len("/node/api/") :]
            if not allowed(peer["level"], method, sub):
                return self._json(
                    {
                        "error": f"this device's access ({peer['level']}) doesn't "
                        f"include that"
                    },
                    403,
                )
            query = path[len(bare) :]
            return self._forward(method, "/local/" + sub + query, body, peer)
        return self._json({"error": "not found"}, 404)

    def _terminal(self, tid: str, query: str, peer: dict):
        """A paired device's websocket to one of this machine's terminals, the one
        stream this port carries (the dashboard's own never cross it). Its
        create, list and kill go through /node/api/terminals like any "work"
        route; this is the stream itself, pumped right here (term_stream.py)
        rather than forwarded to the dashboard, whose socket is loopback's.
        Which terminals: terminals.may, the device's own."""
        from bridge import term_stream, wsutil

        if not node_trust.level_allows(peer["level"], "work"):
            return self._json(
                {"error": f"this device's access ({peer['level']}) doesn't include terminals"},
                403,
            )
        key = self.headers.get("Sec-WebSocket-Key") or ""
        if (self.headers.get("Upgrade") or "").lower() != "websocket" or not key:
            return self._json({"error": "expected a websocket"}, 400)
        if not re.fullmatch(r"[0-9a-f]{6,32}", tid):
            return self._json({"error": "no such terminal"}, 404)
        self.close_connection = True
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", wsutil.accept_key(key))
        self.end_headers()
        replay = "replay=1" in query.lstrip("?").split("&")
        term_stream.serve(
            tid, self.rfile, self.connection, replay=replay, via=peer["id"],
            idle=term_stream.IDLE_S,
        )

    def _forward(self, method: str, local_path: str, body: bytes, peer: dict):
        conn = http.client.HTTPConnection("127.0.0.1", config.DASH_PORT, timeout=120)
        headers = {
            "Host": f"127.0.0.1:{config.DASH_PORT}",
            "X-Mystical-Via-Node": peer["id"],
        }
        if config.DASH_TOKEN:
            headers["X-Dash-Token"] = config.DASH_TOKEN
        if body:
            headers["Content-Type"] = "application/json"
        try:
            conn.request(method, local_path, body=body or None, headers=headers)
            resp = conn.getresponse()
            data = resp.read()
            ctype = resp.getheader("Content-Type") or "application/octet-stream"
            if (resp.getheader("Content-Encoding") or "").lower() == "gzip":
                import gzip

                data = gzip.decompress(data)
            self._send(resp.status, data, ctype)
        except (OSError, http.client.HTTPException) as e:
            self._json({"error": f"this node's dashboard isn't answering: {e}"}, 502)
        finally:
            conn.close()


def _refusal(headers) -> dict:
    """Why a signed request was refused, so the device can say so: removed here
    (Settings ▸ Nodes ▸ PAIRED DEVICES, `mystical access reset`) reads differently
    from two clocks more than SIG_WINDOW_S apart (a machine just woken from sleep)."""
    dev_id = headers.get("X-Node-Id") or ""
    if not dev_id or not node_trust.peer(dev_id):
        return {
            "error": "this device isn't paired with this machine",
            "why": "unpaired",
        }
    if not node_trust.fresh(headers.get("X-Node-Ts") or ""):
        return {
            "error": "the two machines' clocks are more than "
            f"{node_trust.SIG_WINDOW_S // 60} minutes apart",
            "why": "clock",
        }
    return {"error": "the request's signature doesn't check", "why": "signature"}


def _hello() -> dict:
    out = {"mystical": 1, "pairing": False}
    if node_trust.pairing_state():
        st = node_trust.read()
        out.update(pairing=True, id=st["id"], name=st["name"])
    return out


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64

    def __init__(self, addr, ctx: ssl.SSLContext):
        import socket as _s

        import errno

        self._ctx = ctx
        # Dual stack where the machine has IPv6, IPv4 alone where it doesn't. "Doesn't"
        # can show only at the bind: with IPv6 turned off (sysctl disable_ipv6, which
        # some WSL and server installs set) the socket is made and binding "::" fails
        # with EADDRNOTAVAIL. A port in use is a port in use either way: that raises.
        try:
            self._make(_s.AF_INET6, addr)
        except OSError as e:
            if e.errno == errno.EADDRINUSE:
                raise
            self._make(_s.AF_INET, ("0.0.0.0", addr[1]))

    def _make(self, family, addr):
        import socket as _s

        self.address_family = family
        super().__init__(addr, _Handler, bind_and_activate=False)
        if family == _s.AF_INET6:
            try:
                self.socket.setsockopt(_s.IPPROTO_IPV6, _s.IPV6_V6ONLY, 0)
            except OSError:
                pass
        try:
            self.server_bind()
            self.server_activate()
        except OSError:
            self.server_close()
            raise

    def server_bind(self):
        # HTTPServer.server_bind asks DNS for the bound address's name
        # (socket.getfqdn("::")), which hangs for a minute or more on a machine
        # whose resolver doesn't answer reverse lookups. Nothing here uses it.
        import socketserver

        socketserver.TCPServer.server_bind(self)
        self.server_name = "mystical-node"
        self.server_port = self.server_address[1]

    def get_request(self):
        sock, addr = self.socket.accept()
        sock.settimeout(30)
        return self._ctx.wrap_socket(
            sock, server_side=True, do_handshake_on_connect=False
        ), addr

    def finish_request(self, request, client_address):
        if not node_trust.source_allowed(client_address[0]):
            # Not even a TLS handshake for a source outside the answer.
            return
        try:
            request.do_handshake()
        except (OSError, ssl.SSLError):
            return
        super().finish_request(request, client_address)

    def handle_error(self, request, client_address):
        pass


class Awake:
    """On a Mac, no sleep while the node port is open and the Mac is on power. A
    sleeping node answers no one, and macOS idle-sleeps a Mac nobody touches, on a
    charger after as little as a minute.

    `caffeinate -i` holds PreventUserIdleSystemSleep, which stops idle sleep and
    nothing else: the Apple menu, the power button and the lid still sleep it. The
    lid takes sleep turned off altogether, which Settings ▸ Nodes' AWAKE WITH THE LID
    CLOSED switch (`lid`) has node_lid.Hold do on the same terms. `-w` ends
    caffeinate with this process, a crash included; a ⟳ re-executes in place under
    the same pid, so Supervisor.stop() ends it first, for good (`final`): a tick still
    running on the supervisor's thread can't start another after it. The lid hold is
    handed over to the next image instead (`hand_over`), and let go on a real stop.
    On battery both let go: a laptop away from its charger sleeps as it always did.
    The power source is read every 30 s, and every 5 s while the lid is held, so a
    closed MacBook taken off its charger goes to sleep within seconds."""

    EVERY = 30.0
    HOLDING = 5.0

    def __init__(self, popen=subprocess.Popen, run=subprocess.run, lid=None):
        self._popen, self._run = popen, run
        self._p = None
        self._ac: "bool | None" = None
        self._looked = 0.0
        self._said = ""
        self._lock = threading.Lock()
        self._done = False
        # AWAKE WITH THE LID CLOSED on and the port open, as of the last tick: the bridge
        # owns SleepDisabled then. With the port closed the switch isn't even shown, so
        # it puts back only what it turned off itself.
        self._owner = False
        self.lid = lid or node_lid.Hold(run=run, popen=popen)

    def _on_power(self) -> bool:
        every = self.HOLDING if self.lid.held() else self.EVERY
        now = time.monotonic()
        if self._ac is None or now - self._looked >= every:
            self._looked = now
            self._ac = node_lid.on_power(self._run)
        return bool(self._ac)

    def want(self, port_open: bool, lid: bool = False) -> None:
        self._owner = lid and port_open
        if not (sys.platform == "darwin" and port_open and self._on_power()):
            self.release()
            return
        with self._lock:
            if self._done:
                return
            if self._p is None or self._p.poll() is not None:
                self._hold()
            self.lid.set(lid, owner=lid)

    def _hold(self) -> None:
        try:
            self._p = self._popen(
                ["caffeinate", "-i", "-w", str(os.getpid())],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError as e:
            self._p = None
            self._say(f"[nodes] can't keep this Mac awake: {e}")
            return
        self._say("[nodes] on power with the node port open: no idle sleep")

    def release(self, final: bool = False, hand_over: bool = False) -> None:
        with self._lock:
            if self._done:
                return  # after the last one: a ⟳'s hand-over stands
            self._done = final
            p, self._p = self._p, None
            if p is not None:
                if p.poll() is None:
                    p.terminate()
                    try:
                        p.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        p.kill()
                self._say("[nodes] idle sleep back to this Mac's own settings")
            if sys.platform != "darwin":
                return
            if hand_over:
                self.lid.hand_over()
            elif final:
                self.lid.stop(owner=self._owner)
            else:
                # Read again when the lid is held: the port can close between two reads,
                # and a closed MacBook let go on battery has to sleep (node_lid._off).
                if self._ac and self.lid.held():
                    self._ac = node_lid.on_power(self._run)
                self.lid.set(False, owner=self._owner, unplugged=self._ac is False)

    def _say(self, line: str) -> None:
        if line != self._said:
            print(line)
            self._said = line


class Supervisor:
    """Keeps the server matching the access answer: opens it, moves it to a
    new port, closes it on "off"; runs the mDNS announcer alongside, and on a Mac
    holds off sleep while the port is open (Awake: idle sleep, and the lid's too
    with the switch on). A loop, because the questionnaire (`mystical setup`,
    `mystical lid`) writes nodes.json from another process while this bridge runs."""

    def __init__(self):
        self._srv: "_Server | None" = None
        self._port = 0
        self._stop = threading.Event()
        self._ann = None
        self._awake = Awake()
        self._said = (
            ""  # the last "can't open" said: the loop retries every 2 s, the log once
        )
        self._ann_retry = 0.0  # mDNS unavailable (5353 held): when to try again
        # The paired devices at the last look: one that's gone (`mystical access
        # reset` in a terminal, which can't reach this process's turns) has the
        # turns it started here stopped, as Settings ▸ Nodes' REMOVE does.
        self._peers: "set[str] | None" = None

    def start(self):
        threading.Thread(target=self._loop, daemon=True, name="node-peer").start()

    def stop(self, hand_over: bool = False):
        self._stop.set()
        # Before the port closes: a tick still running would take that as "let the lid go".
        self._awake.release(final=True, hand_over=hand_over)
        self._close()
        if self._ann:
            self._ann.stop()

    def _close(self):
        if self._srv:
            srv, self._srv = self._srv, None
            try:
                srv.shutdown()
                srv.server_close()
            except OSError:
                pass
            print("[nodes] node port closed")

    def _open(self, port: int):
        try:
            srv = _Server(("::", port), node_trust.server_context())
        except (OSError, RuntimeError, ssl.SSLError) as e:
            said = f"[nodes] can't open the node port {port}: {e}"
            if said != self._said:
                print(said)
                self._said = said
            return
        self._said = ""
        self._srv, self._port = srv, port
        threading.Thread(
            target=srv.serve_forever, daemon=True, name="node-peer-srv"
        ).start()
        print(f"[nodes] node port {port} open ({node_trust.access()['reach']})")

    def tick(self):
        from bridge import node_api

        node_api.revert_if_due()
        peers = {p["id"] for p in node_trust.peers()}
        if self._peers is not None:
            for gone in self._peers - peers:
                node_api.stop_device_turns(gone)
        self._peers = peers
        acc = node_trust.access()
        want = acc["reach"] != "off"
        if not want:
            self._close()
        elif self._srv is None or self._port != acc["port"]:
            self._close()
            self._open(acc["port"])
        self._awake.want(self._srv is not None, lid=node_trust.lid_mode())
        lan_pairing = (
            acc["reach"] in ("lan", "both") and node_trust.pairing_state() is not None
        )
        if lan_pairing:
            if self._ann is None:
                from bridge import node_discovery

                self._ann = node_discovery.Announcer()
            if time.monotonic() >= self._ann_retry and not self._ann.start():
                self._ann_retry = (
                    time.monotonic() + 60
                )  # it said why once; not every tick
        elif self._ann is not None:
            self._ann.stop()
            self._ann = None

    def _loop(self):
        while not self._stop.is_set():
            try:
                self.tick()
            except Exception as e:  # noqa: BLE001 — never take the bridge down
                print(f"[nodes] supervisor: {e!r}")
            self._stop.wait(2.0)


_sup: "Supervisor | None" = None


def start() -> None:
    global _sup
    if _sup is None:
        _sup = Supervisor()
        _sup.start()


def stop(hand_over: bool = False) -> None:
    """hand_over: a ⟳ is about to re-execute this process, which keeps the lid held
    for the next image (Awake)."""
    if _sup:
        _sup.stop(hand_over)


def lid_state() -> dict:
    """Whether this bridge has sleep off for the lid now, and what went wrong last."""
    return _sup._awake.lid.state() if _sup else {"held": False, "error": ""}
