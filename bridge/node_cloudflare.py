"""A node reachable through Cloudflare Tunnel, for the pairings that ask for it.

Off until someone turns it on, and then open to nobody: each pairing gets its own
*route*, a random 256-bit token in the address its device was given. What arrives:

  device ─ HTTPS ─ Cloudflare ─ cloudflared ─ Ingress ─ node_peer's handler
     └────────── the node's own pinned TLS, whole ──────────┘

Ingress listens on loopback for cloudflared, on a port of its own, and answers one
request: a websocket upgrade at /node/cf that names a live route. The bytes inside
go to an in-process socket pair with the node's TLS on it, never to a port, so
there is no destination to choose and nothing to relay. The handler is the node
port's own (_Handler): same signatures, nonces, levels, paths and terminals.

What tells a Cloudflare connection from a local one is that it came in here. No
address and no header is believed: cloudflared connects from 127.0.0.1, and
CF-Connecting-IP is whatever the sender wrote if it isn't cloudflared that sent it.

What a route is, and isn't. It says which pairing a connection may be for, so a
stranger who finds the hostname gets a 404 and never reaches the node's TLS or an
open pairing window. It isn't proof of who is there: Cloudflare ends the outer
HTTPS and can read it. The pairing code, the pinned certificate and the signature
decide, inside the inner TLS, as on the local network. A route is good for:
  - an invitation for Cloudflare: pairing, while that invitation is open. The
    device that finishes takes the route over.
  - a device on Cloudflare: that device's signed requests, and nobody else's.
The hash of a route is part of the invitation's or the device's own record in
nodes.json (node_trust, `cf_route`), beside the network, the level and the kind it
belongs to. There is no list of routes here: nothing to fall out of step, and no
second place that says what a device may do. What it may do is its level, as on
any network: Cloudflare neither adds to it nor takes from it.

Which cloudflared (`mode`):
  quick      a tunnel Cloudflare hands out without an account or a domain, run from
             here. For trying it or pairing in a hurry: its hostname is new at every
             start, Cloudflare promises no uptime, and each device then needs the new
             hostname typed in (its route and its pairing stay).
  dedicated  a named tunnel for nodes alone, run from here. Needs no Telegram.
  shared     the Mini App's named tunnel gets one more rule (shared_rules()).
             Not a second cloudflared on that tunnel: Cloudflare spreads requests over
             all connectors of a tunnel, so two with different rules each lose some
             of the other's. configure() refuses that.
  external   someone runs cloudflared themselves and points it at the port.
Nothing here starts, stops or waits for the Mini App's tunnel, nor shares its
failure state (tunnel.last_failure).

Locks: the service's lock is taken before node_trust's (tick reads the devices),
so nothing here may wait for the service while it holds node_trust's.

State: node_cloudflare.json beside nodes.json (0600) holds the settings and nothing
else. node_cloudflare.run.json is what the running bridge says of itself (its
hostname now, its state), for `mystical` in a terminal: written while it is on,
gone when it is off, and not believed when the process that wrote it is gone.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import socket
import ssl
import subprocess
import threading
import time

from bridge import config, node_peer, node_trust, tunnel, wsutil
from bridge import node_cloudflare_ws as ws
from bridge.node_cloudflare_client import clean_host, make_address

DEFAULT_PORT = 8793
MODES = ("quick", "dedicated", "shared", "external")
MAX_STREAMS = 64
MAX_PER_ROUTE = 24  # a desktop's polls come several at once, beside its terminals
MAX_WAITING = 16  # connections that haven't named a live route yet
CONNECT_S = 45  # after this without a tunnel, say so (it goes on trying)
HEAD_S = 10  # to send the upgrade, and then to finish the inner TLS handshake
DEFAULTS = {"on": False, "mode": "dedicated", "hostname": "", "port": DEFAULT_PORT,
            "tunnel_id": "", "credentials_file": ""}
_BLOCKED = "This network blocks Cloudflare's tunnel port (7844), directly or through its VPN."
_QUICK_RE = re.compile(r"https://(?!api\.)([a-z0-9-]+\.trycloudflare\.com)")
_UUID_RE = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")


# ── state ────────────────────────────────────────────────────────────────────


def _file() -> str:
    return os.path.join(node_trust.state_dir(), "node_cloudflare.json")


def _load() -> dict:
    try:
        with open(_file(), encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    return {k: data[k] if type(data.get(k)) is type(v) else v for k, v in DEFAULTS.items()}


def _save(data: dict, path: str = "") -> None:
    path = path or _file()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def settings() -> dict:
    return _load()


def configure(**new) -> dict:
    """Set the tunnel's settings (DEFAULTS' keys but `on`). Turns nothing on. Raises
    ValueError. A new hostname keeps the routes: each device then needs its address's
    hostname changed, not a new pairing."""
    unknown = set(new) - (set(DEFAULTS) - {"on"})
    if unknown:
        raise ValueError(f"unknown setting: {', '.join(sorted(unknown))}")
    with node_trust._lock:  # noqa: SLF001
        d = _load()
        d.update(new)
        _check(d)
        _save(d)
    return settings()


def _check(d: dict) -> None:
    if d["mode"] not in MODES:
        raise ValueError(f"mode is one of {', '.join(MODES)}")
    # A quick tunnel's hostname is what it is this time (host()), never a setting.
    d["hostname"] = "" if d["mode"] == "quick" else clean_host(d["hostname"])
    if d["hostname"].endswith(".trycloudflare.com"):
        raise ValueError("that is a Quick Tunnel's address, which changes at every start: "
                         "choose Quick Tunnel, or give a hostname of your own")
    if type(d["port"]) is not int or not 1024 <= d["port"] <= 65535:
        raise ValueError("a port between 1024 and 65535")
    if d["port"] in (config.DASH_PORT, config.MINIAPP_PORT, node_trust.access()["port"]):
        raise ValueError("that port is another part of Mystical's")
    if d["mode"] == "dedicated":
        d["tunnel_id"] = str(d["tunnel_id"]).strip().lower()
        d["credentials_file"] = os.path.expanduser(str(d["credentials_file"]).strip())
        if not _UUID_RE.fullmatch(d["tunnel_id"]):
            raise ValueError("the tunnel's ID is required (cloudflared tunnel list)")
        if d["tunnel_id"] == config.TUNNEL_ID.lower() or d["hostname"] == config.PREVIEW_HOSTNAME.lower():
            raise ValueError("that is the Mini App's tunnel: choose shared, or make another tunnel for nodes")
        if not os.path.isfile(d["credentials_file"]):
            raise ValueError("the tunnel's credentials file isn't there")
    if d["mode"] == "shared" and (config.MINIAPP_TUNNEL != "cloudflare" or not tunnel._named_configured()):  # noqa: SLF001
        raise ValueError("the Mini App has no named Cloudflare tunnel to share")


def enable() -> dict:
    """Open the way in. Still nobody can use it: that takes an invitation or allow()."""
    with node_trust._lock:  # noqa: SLF001
        d = _load()
        _check(d)
        d["on"] = True
        _save(d)
    _service.tick()
    return settings()


def disable() -> dict:
    """Close it, now, with everything on it. Devices on Cloudflare keep their route, for
    the next enable()."""
    with node_trust._lock:  # noqa: SLF001
        d = _load()
        d["on"] = False
        _save(d)
    _service.tick()
    return settings()


def _run_file() -> str:
    return os.path.join(node_trust.state_dir(), "node_cloudflare.run.json")


def _said() -> dict:
    """What the bridge that runs this on this machine last said of it, {} when none does."""
    try:
        with open(_run_file(), encoding="utf-8") as f:
            data = json.load(f)
        os.kill(int(data["pid"]), 0)
        return data
    except PermissionError:
        return data
    except (OSError, ValueError, TypeError, KeyError):
        return {}


def host() -> str:
    """The hostname devices reach this machine at now, "" while there is none."""
    d = settings()
    if not d["on"]:
        return ""
    if d["mode"] != "quick":
        return d["hostname"]
    ing = _service._ingress  # noqa: SLF001 — read without its lock (Locks, above)
    said = ing.hostname if ing else _said().get("hostname")
    return said if isinstance(said, str) else ""


# ── routes ───────────────────────────────────────────────────────────────────


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _route(digest: str, leaving: bool = False) -> "dict | None":
    """Whose live route this is while Cloudflare is on ({"invite"} or {"peer"}), else None."""
    return node_trust.cloudflare_route(digest, leaving) if settings()["on"] else None


def new_address() -> "tuple[str, str]":
    """(address, its hash): the address is for the device and said once, the hash for
    its record. Not while holding node_trust's lock."""
    if not settings()["on"]:
        raise ValueError("turn on Cloudflare Tunnel for this machine first (Settings ▸ Nodes)")
    h = host()
    if not h:
        why = state()["error"]
        raise ValueError("the tunnel has no address yet: " + (why or "it is starting, try again in a moment"))
    token = secrets.token_urlsafe(32)
    return make_address(h, token), _digest(token)


def allow(peer_id: str, level: "str | None" = None, by: "str | None" = None) -> "str | None":
    """Put a paired device on Cloudflare, or give one that is there a new address (the
    old one ends). Returns the address, said this once; None: no such device. Its level
    stays unless one is given. `by`: as in node_trust.set_peer_access."""
    address, digest = new_address()
    if not node_trust.set_peer_access(peer_id, "cloudflare", level, by=by, cf_route=digest):
        return None
    prune()
    return address


# ── the node's handler, for a connection that came through a route ───────────


class _Handler(node_peer._Handler):  # noqa: SLF001
    """The node port's handler on the inside of a stream: the route it came by is
    Cloudflare (Ingress.route_of), and it is for one invitation or one device. Networks,
    signatures, nonces and levels are the parent's to check, as on any network."""

    digest = ""

    def _no(self, why: str) -> None:
        self.close_connection = True  # its body, if any, stays unread
        self._json({"error": why}, 403)

    def _handle(self, method: str):
        route = _route(self.digest)
        if not route:
            return self._no("this address was turned off on that machine")
        bare = self.path.split("?", 1)[0]
        pairing = bare == "/node/hello" or bare.startswith("/node/pair/")
        if "invite" in route:
            if not pairing:
                return self._no("this address is for pairing: pair first")
        elif pairing:
            return self._no("this address already belongs to a paired device")
        # Whose signature it is: node_trust.verify reads the same header and checks it.
        elif (self.headers.get("X-Node-Id") or "") != route["peer"]:
            return self._no("this address belongs to another device's pairing")
        return super()._handle(method)


# ── the way in ───────────────────────────────────────────────────────────────


class Ingress:
    """Loopback listener for cloudflared. Raises OSError when the port is taken. With no
    `hostname` (a quick tunnel that has none yet) it answers 404 to everything."""

    def __init__(self, port: int, hostname: str):
        self.hostname = hostname
        self._tls = node_trust.server_context()
        self._lock = threading.Lock()
        self._waiting: "set[socket.socket]" = set()
        self._streams: "dict[socket.socket, str]" = {}
        self._stopped = False
        self._ls = socket.create_server(("127.0.0.1", port), backlog=64)
        self._ls.settimeout(0.5)
        self.port = self._ls.getsockname()[1]
        self._accepting = threading.Thread(target=self._accept, daemon=True, name="node-cf-ingress")
        self._accepting.start()

    @staticmethod
    def route_of(_source) -> str:
        """node_peer's _Server says it by address; here, coming in is the answer."""
        return "cloudflare"

    def _accept(self) -> None:
        while not self._stopped:
            try:
                conn, _ = self._ls.accept()
            except TimeoutError:
                continue
            except OSError:
                if self._stopped:
                    return
                time.sleep(0.2)  # out of file descriptors: it passes, or nothing works
                continue
            with self._lock:
                full = self._stopped or len(self._waiting) >= MAX_WAITING
                if not full:
                    self._waiting.add(conn)
            if full:
                conn.close()
                continue
            threading.Thread(target=self._serve, args=(conn,), daemon=True, name="node-cf").start()

    def _serve(self, conn: socket.socket) -> None:
        try:
            first, headers, early = ws.read_head(conn, time.monotonic() + HEAD_S)
            digest, key = self._admit(first, headers)
            status = self._claim(conn, digest) if digest else 404
            if status != 101:
                name = {404: "Not Found", 503: "Service Unavailable"}[status]
                conn.settimeout(HEAD_S)
                conn.sendall(f"HTTP/1.1 {status} {name}\r\nContent-Length: 0\r\nCache-Control: no-store\r\n"
                             "Connection: close\r\n\r\n".encode())
                return
            conn.settimeout(HEAD_S)
            conn.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                          f"Sec-WebSocket-Accept: {wsutil.accept_key(key)}\r\n"
                          f"Sec-WebSocket-Protocol: {ws.PROTOCOL}\r\n\r\n").encode())
            mine, theirs = ws.pair()
            threading.Thread(target=self._node, args=(theirs, digest), daemon=True, name="node-cf-tls").start()
            ws.Pump(conn, mine, client=False, early=early).run()
        except (OSError, ws.ProtocolError):
            pass
        finally:
            with self._lock:
                self._waiting.discard(conn)
                self._streams.pop(conn, None)
            conn.close()

    def _admit(self, first: str, h) -> "tuple[str, str]":
        """(route digest, websocket key), or ("", ""): one answer for every reason, so
        a stranger can't tell a wrong token from a hostname with nothing on it."""
        no = ("", "")
        if first != f"GET {ws.PATH} HTTP/1.1":
            return no
        # Host and Origin aren't trusted for anything: they keep a web page open on
        # this machine, or another hostname pointed at the tunnel, from getting further.
        hostname = self.hostname
        if not hostname or (h.get("Host") or "").lower() != hostname:
            return no
        if h.get("Origin") not in (None, f"https://{hostname}"):
            return no
        key = h.get("Sec-WebSocket-Key") or ""
        try:
            if len(base64.b64decode(key, validate=True)) != 16:
                return no
        except (binascii.Error, ValueError):
            return no
        if ((h.get("Upgrade") or "").lower() != "websocket" or h.get("Sec-WebSocket-Version") != "13"
                or "upgrade" not in (h.get("Connection") or "").lower()):
            return no
        offered = [x.strip() for x in ",".join(h.get_all("Sec-WebSocket-Protocol") or []).split(",")]
        tokens = [x[len(ws.ROUTE_PREFIX):] for x in offered if x.startswith(ws.ROUTE_PREFIX)]
        if ws.PROTOCOL not in offered or len(tokens) != 1:
            return no
        digest = _digest(tokens[0])
        return (digest, key) if _route(digest) else no

    def _claim(self, conn, digest: str) -> int:
        with self._lock:
            if self._stopped:
                return 503
            if len(self._streams) >= MAX_STREAMS or list(self._streams.values()).count(digest) >= MAX_PER_ROUTE:
                return 503
            self._waiting.discard(conn)
            self._streams[conn] = digest
        # Again, now that prune() can see it: revoked in between, it would be missed.
        return 101 if _route(digest) else 404

    def _node(self, sock: socket.socket, digest: str) -> None:
        """The node's TLS and handler on the inside of the stream."""
        try:
            sock.settimeout(HEAD_S)
            tls = self._tls.wrap_socket(sock, server_side=True)
        except (OSError, ssl.SSLError):
            sock.close()
            return
        try:
            tls.settimeout(30)
            # Not an IP address: anything that classifies it as one refuses it.
            type("_Routed", (_Handler,), {"digest": digest})(tls, ("cloudflare", 0), self)
        except (OSError, ssl.SSLError, ValueError):
            pass
        finally:
            tls.close()

    def streams(self) -> int:
        with self._lock:
            return len(self._streams)

    def prune(self) -> None:
        """Cut the connections whose route isn't live any more. One whose device just moved
        itself away stays until that is confirmed, so its answer gets out; nothing new is
        answered on it (_Handler)."""
        with self._lock:
            open_ = dict(self._streams)
        good = {d for d in set(open_.values()) if _route(d, leaving=True)}
        for conn, digest in open_.items():
            if digest not in good:
                _shut(conn)

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
            conns = [*self._waiting, *self._streams]
        # Closing a socket another thread is accepting on leaves it listening until that
        # call returns: end the call, then wait for it, so closed means closed.
        _shut(self._ls)
        self._accepting.join(2)
        self._ls.close()
        for c in conns:
            _shut(c)


def _shut(conn: socket.socket) -> None:
    try:
        conn.shutdown(socket.SHUT_RDWR)  # wakes its pump, which closes both sides
    except OSError:
        pass


# ── cloudflared ──────────────────────────────────────────────────────────────


def _rule(hostname: str, port: int) -> str:
    return (f"  - hostname: {hostname}\n"
            f"    path: ^{ws.PATH}$\n"
            f"    service: http://127.0.0.1:{port}\n")


def shared_rules() -> str:
    """The lines for the Mini App tunnel's ingress list, before its own rule. Empty
    unless Cloudflare is on in "shared" mode. cloudflared reads them when it starts."""
    d = settings()
    return _rule(d["hostname"], d["port"]) if d["on"] and d["mode"] == "shared" else ""


def write_config(d: dict) -> str:
    """The dedicated tunnel's config: this one route, and 404 for the rest."""
    path = os.path.join(node_trust.state_dir(), "node_cloudflared.yml")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(f"tunnel: {d['tunnel_id']}\n"
                f"credentials-file: {json.dumps(d['credentials_file'])}\n"  # a JSON string is a YAML one
                "ingress:\n" + _rule(d["hostname"], d["port"]) + "  - service: http_status:404\n")
    return path


_STOPPED = {
    "quick": "cloudflared stopped before Cloudflare gave it an address, or lost it. Is this machine online? "
             "Cloudflare also limits how often a Quick Tunnel may be made.",
    "dedicated": "cloudflared stopped. Check the tunnel's ID and credentials file.",
}
_NOT_LOADED = "Restart Mystical to finish: the Mini App's tunnel reads its rules when it starts."


# cloudflared's parent, for as long as it runs: it ends cloudflared when this process is
# gone, however that went. A bridge that is killed outright runs no stop(), and a tunnel it
# left behind would go on pointing the internet at the port, for whatever program takes the
# port next. The kernel closes our end of the pipe (fd 3) then, and `read` returns.
_HELD = """exec 3<&0
"$@" 3<&- </dev/null & p=$!
{ read -r _ <&3; kill $p; sleep 5; kill -9 $p; } >/dev/null 2>&1 & w=$!
exec 3<&-
trap 'kill $p' TERM
wait $p; s=$?
while kill -0 $p 2>/dev/null; do wait $p; s=$?; done
kill $w 2>/dev/null
exit $s
"""


class _Cloudflared:
    """One run of the tunnel's client, quick or dedicated. Starting it waits for nothing:
    what it says lands on this object, and only the service that still holds it looks."""

    def __init__(self, d: dict):
        self.up, self.blocked, self.host = False, False, ""
        self.since = time.monotonic()
        # Quick: an empty config, because cloudflared makes no quick tunnel beside one it
        # finds in ~/.cloudflared, and that one is somebody's own.
        how = (["--config", os.devnull, "--url", f"http://127.0.0.1:{d['port']}"] if d["mode"] == "quick"
               else ["--config", write_config(d), "run"])
        if not shutil.which(config.CLOUDFLARED_BIN):
            raise FileNotFoundError(config.CLOUDFLARED_BIN)
        self.proc = subprocess.Popen(
            ["/bin/sh", "-c", _HELD, "sh", config.CLOUDFLARED_BIN, "tunnel", "--no-autoupdate", *tunnel._protocol(), *how],  # noqa: SLF001
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            errors="replace", bufsize=1, start_new_session=True, env=tunnel._cf_env())  # noqa: SLF001
        threading.Thread(target=self._watch, daemon=True, name="node-cloudflared").start()

    def _watch(self) -> None:
        with self.proc.stdout as out:
            for line in out:  # to the end: a full pipe would stop it
                if not self.host and (m := _QUICK_RE.search(line)):
                    self.host = m.group(1)
                if tunnel._REGISTERED_RE.search(line):  # noqa: SLF001
                    self.up, self.blocked = True, False
                elif tunnel._BLOCKED_RE.search(line):  # noqa: SLF001
                    self.blocked = True

    def alive(self) -> bool:
        return self.proc.poll() is None

    def stop(self) -> None:
        if self.alive():
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                os.killpg(self.proc.pid, signal.SIGKILL)  # cloudflared with its parent
                self.proc.wait(5)
        self.proc.stdin.close()  # and if only the parent died, this ends the rest


class Service:
    """Keeps the way in matching the settings, which `mystical` may change from a
    terminal while the bridge runs. Nothing runs, and no port opens, while it's off."""

    def __init__(self):
        self._lock = threading.RLock()
        self._ingress: "Ingress | None" = None
        self._client: "_Cloudflared | None" = None
        self._have: "dict | None" = None
        self._error = ""
        self._retry, self._fails = 0.0, 0
        self._running: "threading.Event | None" = None  # this run's own: set, it is over
        self._wrote: "dict | None" = None

    def start(self) -> None:
        with self._lock:
            if self._running is None:
                self._running = threading.Event()
                threading.Thread(target=self._loop, args=(self._running,), daemon=True,
                                 name="node-cf-service").start()

    def stop(self) -> None:
        with self._lock:
            if self._running:
                self._running.set()
            self._running = None
            self._close()
            self._say()

    def _loop(self, over: threading.Event) -> None:
        while not over.is_set():
            try:
                self.tick(over)
            except Exception as e:  # noqa: BLE001 — never take the bridge down
                print(f"[nodes] cloudflare: {e!r}")
            over.wait(0.5 if self.state()["state"] == "starting" else 2.0)

    def _close(self) -> None:
        if self._ingress:
            self._ingress.stop()
            print("[nodes] cloudflare: closed")
        if self._client:
            self._client.stop()
        self._ingress = self._client = self._have = None
        self._error, self._retry, self._fails = "", 0.0, 0

    def tick(self, run: "threading.Event | None" = None) -> None:
        """Make it so. `run`: the loop that asks, which may be over by the time the lock is
        free: what it would open, nobody would close."""
        with self._lock:
            if run is not None and run is not self._running:
                return
            d = settings()
            # A process that never called start() (the CLI) only closes, never opens.
            if not d["on"] or self._running is None:
                self._close()
                return self._say()
            if self._have is not None and self._have != d:
                self._close()
            self._have = d
            if self._client and not self._client.alive():
                if self._client.up and time.monotonic() - self._client.since > 60:
                    self._fails = 0
                self._client.stop()
                blocked, self._client = self._client.blocked, None
                self._failed(_BLOCKED if blocked else _STOPPED[d["mode"]])
            if time.monotonic() >= self._retry:
                self._open(d)
            if self._ingress and d["mode"] == "quick":
                c = self._client
                self._ingress.hostname = c.host if c and c.up else ""
            self._say()
        self.prune()

    def _say(self) -> None:
        """Leave this run's state for a terminal (_said)."""
        now = {**self.state(), "pid": os.getpid()} if self._running and self._have else None
        if now:
            now.pop("streams")
        if now == self._wrote:
            return
        try:
            if now:
                _save(now, _run_file())
            else:
                os.unlink(_run_file())
        except OSError:
            pass
        self._wrote = now

    def _open(self, d: dict) -> None:
        try:
            if self._ingress is None:
                self._ingress = Ingress(d["port"], d["hostname"])
                print(f"[nodes] cloudflare: ready for {d['hostname'] or 'a quick tunnel'} on 127.0.0.1:{d['port']}")
            if d["mode"] in ("quick", "dedicated") and self._client is None:
                self._client = _Cloudflared(d)
            self._error = ""
        except FileNotFoundError:
            self._failed("cloudflared isn't installed on this machine")
        except (OSError, RuntimeError, ssl.SSLError) as e:
            self._failed(f"can't open the way in: {e}")

    def _failed(self, why: str) -> None:
        self._fails += 1
        self._retry = time.monotonic() + min(300, 5 * 2 ** min(self._fails - 1, 6))
        if why != self._error:
            print(f"[nodes] cloudflare: {why}")
        self._error = why

    def prune(self) -> None:
        ing = self._ingress
        if ing:
            ing.prune()

    def state(self) -> dict:
        """For Settings: the settings, and {state, error, hostname, streams}. `hostname` is
        the one that works now. "listening" means this machine is ready and Mystical can't
        see the tunnel itself (shared, external)."""
        if self._running is None:
            # Not the process that runs it (`mystical`), or not started.
            d, said = settings(), _said()
            now = said if d["on"] and said else {
                "state": "starting" if d["on"] else "off", "hostname": d["hostname"],
                "error": "Mystical isn't running on this machine" if d["on"] else ""}
            return {**d, **{k: now.get(k) or "" for k in ("state", "error", "hostname")}, "streams": 0}
        with self._lock:
            d = settings()
            c, err = self._client, self._error
            if not d["on"]:
                s = "off"
            elif err:
                s = "error"
            elif self._ingress is None:
                s = "starting"
            elif d["mode"] == "shared" and not _panel_loaded():
                s, err = "error", _NOT_LOADED
            elif d["mode"] in ("shared", "external"):
                s = "listening"
            elif c and c.up and self._ingress.hostname:
                s = "up"
            else:
                s = "starting"
                if c and c.blocked:
                    s, err = "error", _BLOCKED
                elif c and time.monotonic() - c.since > CONNECT_S:
                    s, err = "error", "cloudflared hasn't connected yet. Is this machine online?"
            return {**d, "state": s, "error": err,
                    "hostname": self._ingress.hostname if self._ingress else d["hostname"],
                    "streams": self._ingress.streams() if self._ingress else 0}


def _panel_loaded() -> bool:
    """Whether the Mini App's tunnel was last started with this machine's rule in it."""
    try:
        with open(config.TUNNEL_CONFIG_FILE, encoding="utf-8") as f:
            return shared_rules() in f.read()
    except OSError:
        return False


_service = Service()


def start() -> None:
    """At the bridge's start. Opens nothing unless the settings say on."""
    _service.start()


def stop() -> None:
    _service.stop()


def state() -> dict:
    return _service.state()


def prune() -> None:
    """Cut what belongs to a pairing that was just removed or changed, now rather
    than at the service's next look (2 s)."""
    _service.prune()
