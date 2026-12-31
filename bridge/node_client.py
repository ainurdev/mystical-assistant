"""The hub's side of talking to a paired node: pairing, and signed calls.

Every call opens a TLS connection with no CA check, reads the certificate the
node presented and compares its SHA-256 with the fingerprint pinned at pairing
*before a byte of the request is sent*. A wrong certificate is a refusal, never
a warning: someone on the same Wi-Fi pretending to be the node gets nothing,
not even the request's path.

Pairing (node_trust's docstring has the protocol) is the only time this talks
to a certificate it doesn't know yet, and it binds what it reached to the code
you typed: a node that can't prove it knows the code for *this* certificate is
refused before the device says anything about itself beyond a nonce.

Stdlib only (http.client + ssl). Each call is one short connection: the calls
are a few a second at most (a remote turn's poll), and a fresh connection is
one less thing to keep alive across a laptop's sleep. The one long connection
is open_stream's, a terminal's websocket (term_stream.py), which pings to stay
alive and is opened again by the tab when it drops.
"""

from __future__ import annotations

import hmac
import http.client
import json
import secrets
import socket
import threading
import time

from bridge import node_trust

TIMEOUT = 15
# "Does it answer?" (online): a machine that is off or away doesn't take the connection, so
# that part is given little. One that took it is there, and its answer may be slow: through an
# ssh tunnel over a relay a call is three or four round trips of 0.3 s and up, 1 to 8 s measured.
REACH_S = 2
ANSWER_S = 10
# How long after its last answer a node still counts as online while its answers come too late.
QUIET_S = 60
# When we last knew, whether it's online, and when it last answered (0: not since it was offline).
_online: "dict[str, tuple[float, bool, float]]" = {}
_told: "dict[str, float]" = {}      # when each last said its name and level (learn)
_asking: "set[str]" = set()         # those ready() is asking now
_online_lock = threading.Lock()
# Nodes that answered but don't let this device in, as (why, what they said): "unpaired"
# (removed there) or "network" (not over the one this machine uses). What Settings ▸ Nodes
# and a turn's error say instead of "not answering". Cleared by any other answer.
_refused: "dict[str, tuple[str, str]]" = {}


class NodeError(Exception):
    """A call that didn't get an answer from the node: offline, refused, or
    its certificate isn't the one we paired with."""

    unsent = False      # never connected, so nothing of the request left here
    slow = False        # it took the connection, and the time ran out before its answer

    def __init__(self, msg: str, status: int = 0):
        super().__init__(msg)
        self.status = status


class _Slow(OSError):
    """The other side took the connection, and its TLS didn't come in time."""


def _dial(
    host: str, port: int, timeout: float, transport: "str | None", route: "str | None" = None,
    reach: "float | None" = None,
) -> socket.socket:
    """A TLS socket to a node, over the one network this pairing uses: a direct address
    is connected to, a Cloudflare one goes through its tunnel (`route`: the secret part
    of its address, without which it fails), and neither stands in for the other. The
    TLS is the node's own either way. `reach`: less time than `timeout` for a direct
    address to take the connection. Raises OSError."""
    if transport == "cloudflare":
        from bridge import node_cloudflare_client

        raw = node_cloudflare_client.dial(host, route or "", timeout)
    else:
        raw = socket.create_connection((host, port), timeout=reach or timeout)
        raw.settimeout(timeout)
    try:
        return node_trust.client_context().wrap_socket(raw, server_hostname=host)
    except (OSError, ValueError) as e:
        raw.close()
        raise (_Slow if isinstance(e, TimeoutError) else OSError)(str(e)) from e


def _connect(
    host: str,
    port: int,
    timeout: float,
    transport: "str | None" = None,
    route: "str | None" = None,
    reach: "float | None" = None,
) -> "tuple[http.client.HTTPSConnection, str]":
    conn = http.client.HTTPSConnection(
        host, int(port), timeout=timeout, context=node_trust.client_context()
    )
    conn.auto_open = 0  # closed is closed: never a plain connection to that name
    try:
        conn.sock = _dial(host, int(port), timeout, transport, route, reach)
    except OSError as e:
        err = NodeError(f"can't reach {_where(host, port, transport)}: {e}")
        err.unsent, err.slow = True, isinstance(e, _Slow)
        raise err from e
    der = conn.sock.getpeercert(binary_form=True) or b""
    return conn, node_trust.fingerprint_der(der)


def _where(host: str, port: int, transport: "str | None") -> str:
    return f"{host} (Cloudflare)" if transport == "cloudflare" else f"{host}:{port}"


def _host(r: dict) -> str:
    h = str(r.get("host") or "")
    return h[1:-1] if h.startswith("[") and h.endswith("]") else h


def _exchange(
    conn, method: str, path: str, body: bytes, headers: dict
) -> "tuple[int, bytes, str]":
    try:
        conn.request(method, path, body=body or None, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        return resp.status, data, resp.getheader("Content-Type") or ""
    except (OSError, http.client.HTTPException) as e:
        err = NodeError(f"the node stopped answering: {e}")
        err.slow = isinstance(e, TimeoutError)
        raise err from e
    finally:
        conn.close()


# ── pairing ──────────────────────────────────────────────────────────────────


def hello(host: str, port: int, timeout: float = 3) -> dict:
    """What a node says to anyone: that it is Mystical, and while its pairing
    window is open, its name and id. Used by discovery."""
    conn, fp = _connect(host, port, timeout)
    status, data, _ = _exchange(
        conn, "GET", "/node/hello", b"", {"Host": "mystical-node"}
    )
    if status != 200:
        raise NodeError(f"not a Mystical node (HTTP {status})", status)
    try:
        out = json.loads(data)
    except ValueError as e:
        raise NodeError("not a Mystical node") from e
    if not isinstance(out, dict) or out.get("mystical") != 1:
        raise NodeError("not a Mystical node")
    out["fingerprint"] = fp
    return out


def pair(host: str, port: int, code: str, transport: str, route: "str | None" = None) -> dict:
    """Pair with the node at host:port using the code it shows (`route`: its
    Cloudflare address's secret part). Returns the
    stored remote (no secret). Raises NodeError or PermissionError."""
    if transport not in node_trust.ROUTES:
        raise ValueError("transport must be lan, tailscale or cloudflare")
    n_client = secrets.token_hex(16)
    conn, fp = _connect(host, port, TIMEOUT, transport, route)
    body = json.dumps({"nonce": n_client}).encode()
    status, data, _ = _exchange(
        conn,
        "POST",
        "/node/pair/hello",
        body,
        {"Content-Type": "application/json", "Host": "mystical-node"},
    )
    if status != 200:
        raise PermissionError(
            _err(data) or "the node isn't taking pairings now: open pairing on it first"
        )
    hi = json.loads(data)
    want = node_trust.proof(code, "node", fp, n_client, str(hi.get("nonce") or ""))
    if not hmac.compare_digest(want, str(hi.get("proof") or "")):
        # The code is wrong, or this isn't the machine that shows it.
        raise PermissionError(
            "that code doesn't match this node (check the code, or someone "
            "else is answering at this address)"
        )
    mine = node_trust.read()
    conn2, fp2 = _connect(host, port, TIMEOUT, transport, route)
    if fp2 != fp:
        conn2.close()
        raise PermissionError("the node's certificate changed during pairing")
    body = json.dumps(
        {
            "nonce": n_client,
            "proof": node_trust.proof(code, "device", fp, n_client, hi["nonce"]),
            "device": {"id": mine["id"], "name": mine["name"]},
        }
    ).encode()
    status, data, _ = _exchange(
        conn2,
        "POST",
        "/node/pair/finish",
        body,
        {"Content-Type": "application/json", "Host": "mystical-node"},
    )
    if status != 200:
        raise PermissionError(_err(data) or f"pairing refused (HTTP {status})")
    done = json.loads(data)
    return node_trust.add_remote(
        {
            "id": done["id"],
            "name": done.get("name") or hi.get("name") or host,
            "host": host,
            "port": int(port),
            "transport": transport,
            "cf_route": route if transport == "cloudflare" else None,
            "fingerprint": fp,
            "secret": done["secret"],
            "level": done.get("level") or "run",
            # Absent from an older Mystical, whose one setting holds for every device.
            **({"network": done["network"]} if done.get("network") else {}),
        }
    )


def _err(data: bytes) -> str:
    try:
        return str(json.loads(data).get("error") or "")
    except (ValueError, AttributeError):
        return ""


# ── signed calls ─────────────────────────────────────────────────────────────


def call(
    node: str,
    method: str,
    path: str,
    body: "bytes | dict | None" = None,
    timeout: float = TIMEOUT,
    query: str = "",
    at: "dict | None" = None,
    reach: "float | None" = None,
) -> "tuple[int, bytes, str]":
    """One signed request to a paired node. `path` is the node's own path
    (/node/...). Returns (status, body, content type). It goes to the node's saved
    address and nowhere else; `at` ({host, port, ...}) tries another one, with the same
    pinned certificate, and leaves what's known about the node alone. `reach`: _dial's."""
    r = node_trust.remote(node)
    if not r:
        raise NodeError("no such node", 404)
    r.update(at or {})
    raw = json.dumps(body).encode() if isinstance(body, dict) else (body or b"")
    full = path + (("?" + query) if query else "")
    try:
        conn, fp = _connect(_host(r), int(r["port"]), timeout, r.get("transport"), r.get("cf_route"), reach)
    except NodeError as e:
        if not at:
            _mark(node, False, e.slow)
        raise
    if not hmac.compare_digest(fp, str(r.get("fingerprint") or "")):
        conn.close()
        if not at:
            _mark(node, False)
        raise NodeError(
            "this node's certificate isn't the one it paired with: refusing to talk "
            "to it. If it was reinstalled, remove it and pair again.",
            495,
        )
    headers = node_trust.sign_headers(
        node_trust.node_id(), r["secret"], method, full, raw
    )
    headers["Host"] = "mystical-node"
    if raw:
        headers["Content-Type"] = "application/json"
    status, data, ctype = _exchange(conn, method, full, raw, headers)
    if not at:
        _heard(node, status, data)
    return status, data, ctype


def _heard(node: str, status: int, data: bytes) -> None:
    _mark(node, status != 401)
    why = _why(data) if status == 401 else ""
    with _online_lock:
        if why in ("unpaired", "network"):
            _refused[node] = (why, _err(data))
        else:
            _refused.pop(node, None)


def _why(data: bytes) -> str:
    try:
        return str(json.loads(data).get("why") or "")
    except (ValueError, AttributeError):
        return ""


def forget(node: str) -> None:
    """Drop what the node last answered (its address changed): online() asks again."""
    with _online_lock:
        _online.pop(node, None)
        _told.pop(node, None)
        _refused.pop(node, None)
    r = node_trust.remote(node) or {}
    if r.get("cf_route"):
        from bridge import node_cloudflare_client

        node_cloudflare_client.forget(_host(r), r["cf_route"])


def refused(node: str) -> "tuple[str, str] | None":
    """(why, its words) when the node answers but doesn't let this device in: it removed
    it ("unpaired"), or not over this network ("network"). Else None."""
    with _online_lock:
        return _refused.get(node)


def call_json(
    node: str,
    method: str,
    path: str,
    body: "dict | None" = None,
    timeout: float = TIMEOUT,
    query: str = "",
    at: "dict | None" = None,
    reach: "float | None" = None,
) -> dict:
    status, data, _ = call(node, method, path, body, timeout, query, at, reach)
    try:
        out = json.loads(data) if data else {}
    except ValueError:
        out = {}
    if status >= 400:
        msg = str((out or {}).get("error") if isinstance(out, dict) else "") or ""
        if status == 401 and isinstance(out, dict) and out.get("why") == "unpaired":
            msg = (
                "that machine doesn't accept this device any more (it was removed "
                "there): pair with it again in Settings ▸ Nodes, or pick another machine"
            )
        elif status == 401 and isinstance(out, dict) and out.get("why") == "network":
            msg += ": change it there, or how this machine connects in Settings ▸ Nodes"
        raise NodeError(msg or f"HTTP {status}", status)
    return out if isinstance(out, dict) else {"value": out}


def api(
    node: str,
    method: str,
    local_path: str,
    body: "dict | None" = None,
    timeout: float = TIMEOUT,
    query: str = "",
    reach: "float | None" = None,
) -> dict:
    """The node's own dashboard API: `local_path` is /local/..., as on this machine."""
    if not local_path.startswith("/local/"):
        raise ValueError("a /local/ path")
    return call_json(
        node, method, "/node/api/" + local_path[len("/local/") :], body, timeout, query, reach=reach
    )


def open_stream(node: str, path: str, query: str = "", timeout: float = TIMEOUT):
    """A signed websocket upgrade to a paired node (`path` is the node's own, /node/...):
    the TLS socket once it answered 101, ready for frames (term_stream.relay). The
    certificate is checked as call() checks it, before a byte of the request goes.
    Raises NodeError: unreachable, a certificate that isn't the paired one (495), or
    the node's refusal (its HTTP status)."""
    import base64

    from bridge import wsutil

    r = node_trust.remote(node)
    if not r:
        raise NodeError("no such node", 404)
    host, port = _host(r), int(r["port"])
    full = path + (("?" + query) if query else "")
    try:
        sock = _dial(host, port, timeout, r.get("transport"), r.get("cf_route"))
    except OSError as e:
        _mark(node, False, isinstance(e, _Slow))
        raise NodeError(f"can't reach {_where(host, port, r.get('transport'))}: {e}") from e
    try:
        fp = node_trust.fingerprint_der(sock.getpeercert(binary_form=True) or b"")
        if not hmac.compare_digest(fp, str(r.get("fingerprint") or "")):
            _mark(node, False)
            raise NodeError(
                "this node's certificate isn't the one it paired with: refusing to talk "
                "to it. If it was reinstalled, remove it and pair again.",
                495,
            )
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        headers = node_trust.sign_headers(node_trust.node_id(), r["secret"], "GET", full, b"")
        headers.update({"Host": "mystical-node", "Upgrade": "websocket", "Connection": "Upgrade",
                        "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13"})
        sock.sendall((f"GET {full} HTTP/1.1\r\n"
                      + "".join(f"{k}: {v}\r\n" for k, v in headers.items()) + "\r\n").encode())
        status, head = _read_head(sock)
        if status != 101:
            n = min(int(head.get("content-length") or 0), 64 * 1024)
            body = b""
            while len(body) < n:
                chunk = sock.recv(n - len(body))
                if not chunk:
                    break
                body += chunk
            _heard(node, status, body)
            raise NodeError(_err(body) or f"HTTP {status}", status)
        if head.get("sec-websocket-accept") != wsutil.accept_key(key):
            raise NodeError("the node's answer to the upgrade doesn't check")
    except NodeError:
        sock.close()
        raise
    except (OSError, ValueError) as e:
        sock.close()
        _mark(node, False, isinstance(e, TimeoutError))
        raise NodeError(f"the node stopped answering: {e}") from e
    _mark(node, True)
    return sock


def _read_head(sock) -> "tuple[int, dict]":
    """An HTTP response's status and headers (names lowercased), read a byte at a
    time so not one byte of what follows them is taken off the socket."""
    buf = b""
    while not buf.endswith(b"\r\n\r\n"):
        ch = sock.recv(1)
        if not ch:
            raise ValueError("closed before its answer")
        buf += ch
        if len(buf) > 16 * 1024:
            raise ValueError("an answer with no end to its headers")
    lines = buf.decode("latin-1").split("\r\n")
    parts = lines[0].split(" ", 2)
    status = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
    head = {}
    for line in lines[1:]:
        k, sep, v = line.partition(":")
        if sep:
            head[k.strip().lower()] = v.strip()
    return status, head


def _mark(node: str, ok: bool, slow: bool = False) -> bool:
    """Keep whether it's online, and say so. `slow`: it took the connection and its answer came
    too late, which one busy moment on the line does: online still, for QUIET_S after its last
    answer."""
    now = time.time()
    with _online_lock:
        heard = now if ok else _online.get(node, (0.0, False, 0.0))[2] if slow else 0.0
        up = now - heard < QUIET_S
        _online[node] = (now, up, heard if up else 0.0)
    return up


def online(node: str, max_age: float = 20, told: bool = False) -> bool:
    """Whether the node answered lately; asks it when we don't know (REACH_S to
    take the connection, then ANSWER_S for its TLS and again for its answer). One late answer
    isn't offline (_mark), except to a caller with max_age=0, which asks whether it answers
    right now. A page that can't wait asks ready() instead,
    or gives its wait an end (node_mirror.catch_up).

    `told`: also ask one that answered other calls all along but hasn't said its name and
    level in that time. The machine row's own reads keep a node "answering", so without this
    a rename or a new level there never came while the dashboard was open."""
    with _online_lock:
        seen, said = _online.get(node), _told.get(node, 0.0)
    now = time.time()
    if seen and now - seen[0] < max_age and not (told and seen[1] and now - said >= max_age):
        return seen[1]
    at = node_trust.remote(node) or {}
    try:
        info = call_json(node, "GET", "/node/info", timeout=ANSWER_S, reach=REACH_S)
    except (NodeError, OSError) as e:
        # Remembered as down: call() marks any answer but a 401 as up (a refused
        # source's 403, a 5xx), which would read "online" on the next look.
        slow = getattr(e, "slow", False)
        if slow:
            with _online_lock:
                _told[node] = time.time()   # asked: the next look for its name waits max_age too
        return _mark(node, False, slow) and max_age > 0
    # The level that node gives us now: it's changed there (Settings ▸ Nodes on the
    # node), never here, and the MACHINE menu offers only the nodes that say admin.
    # Its network for this device and its addresses come along, for a move between them
    # (node_api's remote_connection); an older node sends neither. So does its name: a node
    # is called what it calls itself, on every machine paired with it.
    with _online_lock:
        _told[node] = time.time()
    learn(node, info)
    if at.get("before"):
        node_trust.remote_answered(node, at)
    return True


def ready(node: str, max_age: float = 20) -> bool:
    """Whether to ask the node something for a page that reads again every few seconds (the
    sidebar's tree): it answered within QUIET_S, and its last answer came in time. Never waits
    itself: when what we know is old, online() asks again on a thread, for the next read."""
    with _online_lock:
        when, up, heard = _online.get(node, (0.0, False, 0.0))
        age = time.time() - when
        ask = age >= max_age and node not in _asking
        if ask:
            _asking.add(node)

    def look():
        try:
            online(node, max_age)
        finally:
            with _online_lock:
                _asking.discard(node)

    if ask:
        threading.Thread(target=look, daemon=True, name="node-look").start()
    return up and heard == when and age < QUIET_S


def learn(node: str, info: dict) -> None:
    r = node_trust.remote(node)
    new = {}
    if info.get("level") in node_trust.LEVELS:
        new["level"] = info["level"]
    if isinstance(info.get("name"), str) and (name := node_trust.clean_name(info["name"])):
        new["name"] = name
    if info.get("network") in node_trust.NETWORKS:
        new["network"] = info["network"]
    if isinstance(info.get("addresses"), dict):
        new["addresses"] = {
            k: v
            for k, v in info["addresses"].items()
            if isinstance(v, str) and k in ("lan", "tailscale") and node_trust.classify(v) == k
        }
    # Paired both ways, it is also a device here, under the name it had when it paired.
    device = next((p for p in node_trust.read()["peers"] if p.get("id") == node), None) if r and "name" in new else None
    if r and (any(r.get(k) != v for k, v in new.items()) or (device and device.get("name") != new["name"])):
        node_trust.update_remote(node, **new)
