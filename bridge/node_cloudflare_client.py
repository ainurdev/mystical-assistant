"""The device's side of reaching a paired node through Cloudflare Tunnel.

dial() stands where socket.create_connection stands for a node on the local
network: it returns a connected stream socket, and the caller runs the node's own
TLS on it, with the pinned certificate and the signed requests, exactly as before.
What is between is a websocket over ordinary HTTPS to the node's public hostname
(bridge/node_cloudflare_ws.py). A device needs no cloudflared and no Cloudflare
account; a phone needs a websocket, and TLS over a stream it supplies.

Two TLS layers, each checked its own way:
  outer  Cloudflare's certificate for the hostname, by the system's CAs and by
         name. It keeps the route token from the network and nothing more:
         Cloudflare ends this layer and reads what is in it.
  inner  the node's self-signed certificate, by the fingerprint pinned at pairing
         (node_client). Cloudflare can't read it or answer for the node.

A failure is a failure: nothing here tries another address, another transport or
an unchecked certificate, and a redirect isn't followed (a Cloudflare Access
login page is one). After a failure the same route waits before it dials again,
1 s and doubling to a minute, so a node that is off isn't hammered by every poll.
An address that keeps answering without being the node (its route ended, or a quick
tunnel's hostname that is over and may be someone else's next) is given up after
STALE tries, until someone looks at it (forget): the route is private, and every
try hands it to whoever answers there.

CloudflareError is an OSError, so node_client's `except OSError` turns it into the
NodeError its callers already handle. No message here has the route in it.
"""

from __future__ import annotations

import base64
import hashlib
import ipaddress
import os
import re
import socket
import ssl
import threading
import time
from urllib.parse import urlsplit

from bridge import node_cloudflare_ws as ws
from bridge import wsutil

PORT = 443
TIMEOUT = 15
MAX_DIALS = 48  # streams open at once from this machine; a call is one, a terminal one
BACKOFF_MAX_S = 60
STALE = 4
_PASSING = (429, 500, 502, 503, 504, 521, 522, 523, 530)  # the node or its tunnel is off for now
_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43}")
_HOST_RE = re.compile(r"(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")

_slots = threading.BoundedSemaphore(MAX_DIALS)
_lock = threading.Lock()
_failed: "dict[str, tuple[int, float, str, int]]" = {}  # route key -> (failures, not before, why, stale answers)


class CloudflareError(OSError):
    """The node wasn't reached through Cloudflare. `status`: the HTTP answer to the
    upgrade, 0 when there was none."""

    def __init__(self, msg: str, status: int = 0):
        super().__init__(msg)
        self.status = status


# ── addresses ────────────────────────────────────────────────────────────────


def clean_host(host: str) -> str:
    """A public DNS name, lowercased. An IP address, a bare name or a port is refused."""
    h = str(host or "").strip().rstrip(".").lower()
    try:
        ipaddress.ip_address(h)
    except ValueError:
        if _HOST_RE.fullmatch(h):
            return h
    raise ValueError("a public hostname is required, like nodes.example.com")


def make_address(host: str, route: str) -> str:
    """What the node shows and the device is given. The token is in the fragment,
    which a browser that opens the link by mistake never sends."""
    return f"https://{clean_host(host)}{ws.PATH}#{route}"


def parse_address(address: str) -> "tuple[str, str]":
    """(hostname, route token) of a node's Cloudflare address, or ValueError."""
    u = urlsplit(str(address or "").strip())
    # netloc is the bare hostname: no port, no user:password@
    if u.scheme != "https" or u.path != ws.PATH or u.query or u.netloc.lower() != (u.hostname or ""):
        raise ValueError("that isn't a node's Cloudflare address")
    if not _TOKEN_RE.fullmatch(u.fragment):
        raise ValueError("that address is missing its last part: copy all of it")
    return clean_host(u.hostname or ""), u.fragment


# ── waiting between failures ─────────────────────────────────────────────────


def _key(host: str, route: str) -> str:
    return hashlib.sha256(f"{host} {route}".encode()).hexdigest()


def forget(host: str, route: str) -> None:
    """Dial again at once (the user asked, or the address changed)."""
    with _lock:
        _failed.pop(_key(host, route), None)


def _check_wait(key: str) -> None:
    with _lock:
        n, until, why, stale = _failed.get(key, (0, 0.0, "", 0))
    if stale >= STALE:
        raise CloudflareError(f"{why}. It isn't tried again until you check its address: "
                              "Settings ▸ Nodes ▸ Connection")
    left = until - time.monotonic()
    if left > 0:
        raise CloudflareError(f"{why} (trying again in {int(left) + 1} s)")


def _note(key: str, why: "str | None", stale: bool = False) -> None:
    with _lock:
        if why is None:
            _failed.pop(key, None)
            return
        was = _failed.get(key, (0, 0.0, "", 0))
        n = was[0] + 1
        _failed.pop(key, None)
        while len(_failed) >= 256:
            _failed.pop(next(iter(_failed)))
        _failed[key] = (n, time.monotonic() + min(BACKOFF_MAX_S, 2 ** min(n - 1, 10)), why, was[3] + stale)


# ── dialing ──────────────────────────────────────────────────────────────────


def _open(host: str, timeout: float) -> socket.socket:
    """TCP to the hostname. Tests put their own edge here."""
    return socket.create_connection((host, PORT), timeout=timeout)


def _outer_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.set_alpn_protocols(["http/1.1"])  # the upgrade is HTTP/1.1's
    return ctx


def _why(status: int, headers) -> str:
    if 300 <= status < 400:
        return ("this address answers with a redirect, not a node: a Cloudflare Access login or a "
                "redirect rule is in front of it")
    if headers.get("cf-mitigated") or status == 403:
        return "Cloudflare's own security settings refused this device (a challenge or a firewall rule)"
    if status == 404:
        return ("the node doesn't accept this address any more: it was turned off or replaced there, "
                "or the hostname leads somewhere else")
    if status in (429, 503):
        return "the node has too many connections open through Cloudflare right now"
    if status in (502, 504, 521, 522, 523, 530):
        return "the node's tunnel isn't running, or Mystical isn't running on it"
    return f"that address isn't a Mystical node (HTTP {status})"


def dial(host: str, route: str, timeout: float = TIMEOUT) -> socket.socket:
    """A stream socket to the node behind `host`, for the caller to run the node's TLS
    on. `timeout` covers everything until it is open, and is then set on the socket.
    Closing the socket ends the websocket. Raises CloudflareError."""
    host = clean_host(host)
    if not _TOKEN_RE.fullmatch(str(route or "")):
        raise CloudflareError("this pairing has no Cloudflare address")
    key = _key(host, route)
    _check_wait(key)
    if not _slots.acquire(blocking=False):
        raise CloudflareError("too many connections open through Cloudflare on this machine")
    outer = None
    try:
        outer, early = _upgrade(host, route, time.monotonic() + timeout)
        mine, theirs = ws.pair()
        threading.Thread(target=_carry, args=(outer, theirs, early), daemon=True, name="node-cf-dial").start()
    except BaseException as e:
        _slots.release()
        if outer is not None:
            outer.close()
        if isinstance(e, (OSError, ws.ProtocolError)):
            err = e if isinstance(e, CloudflareError) else CloudflareError(_plain(host, e))
            # No status: nobody took the route (offline, a certificate that doesn't check).
            _note(key, str(err), err.status > 0
                  and (err.status not in _PASSING or host.endswith(".trycloudflare.com")))
            raise err from e
        raise
    _note(key, None)
    mine.settimeout(timeout)
    return mine


def _carry(outer, inner, early: bytes) -> None:
    try:
        ws.Pump(outer, inner, client=True, early=early).run()
    finally:
        _slots.release()


def _plain(host: str, e: Exception) -> str:
    if isinstance(e, ssl.SSLCertVerificationError):
        return f"{host}'s HTTPS certificate doesn't check, so nothing was sent: {e.verify_message}"
    if isinstance(e, socket.gaierror):
        return f"{host} doesn't exist, or this device is offline"
    if isinstance(e, TimeoutError):
        return f"{host} didn't answer in time"
    return f"{host}: {e}"


def _upgrade(host: str, route: str, deadline: float) -> "tuple[ssl.SSLSocket, bytes]":
    raw = _open(host, max(0.1, deadline - time.monotonic()))
    try:
        raw.settimeout(max(0.1, deadline - time.monotonic()))
        sock = _outer_context().wrap_socket(raw, server_hostname=host)
    except BaseException:
        raw.close()
        raise
    try:
        key = base64.b64encode(os.urandom(16)).decode()
        sock.sendall((
            f"GET {ws.PATH} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: Mystical-Node/1\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Protocol: {ws.PROTOCOL}, {ws.ROUTE_PREFIX}{route}\r\n\r\n"
        ).encode())
        first, headers, early = ws.read_head(sock, deadline)
        parts = first.split(" ")
        status = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
        if status != 101:
            raise CloudflareError(_why(status, headers), status)
        if (headers.get("Sec-WebSocket-Accept") != wsutil.accept_key(key)
                or headers.get("Sec-WebSocket-Protocol") != ws.PROTOCOL):
            raise CloudflareError("that address isn't a Mystical node", status)
        return sock, early
    except BaseException:
        sock.close()
        raise
