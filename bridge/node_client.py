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
_online: "dict[str, tuple[float, bool]]" = {}
_online_lock = threading.Lock()
# Nodes that answered "this device isn't paired" (removed there): what Settings ▸ Nodes
# and a turn's error say instead of "not answering". Cleared by any other answer.
_refused: "dict[str, str]" = {}


class NodeError(Exception):
    """A call that didn't get an answer from the node: offline, refused, or
    its certificate isn't the one we paired with."""

    def __init__(self, msg: str, status: int = 0):
        super().__init__(msg)
        self.status = status


def _connect(
    host: str, port: int, timeout: float
) -> "tuple[http.client.HTTPSConnection, str]":
    conn = http.client.HTTPSConnection(
        host, int(port), timeout=timeout, context=node_trust.client_context()
    )
    try:
        conn.connect()
    except (OSError, http.client.HTTPException) as e:
        conn.close()
        raise NodeError(f"can't reach {host}:{port}: {e}") from e
    der = conn.sock.getpeercert(binary_form=True) or b""
    return conn, node_trust.fingerprint_der(der)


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
        raise NodeError(f"the node stopped answering: {e}") from e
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


def pair(host: str, port: int, code: str, transport: str) -> dict:
    """Pair with the node at host:port using the code it shows. Returns the
    stored remote (no secret). Raises NodeError or PermissionError."""
    if transport not in ("lan", "tailscale"):
        raise ValueError("transport must be lan or tailscale")
    n_client = secrets.token_hex(16)
    conn, fp = _connect(host, port, TIMEOUT)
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
    conn2, fp2 = _connect(host, port, TIMEOUT)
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
            "fingerprint": fp,
            "secret": done["secret"],
            "level": done.get("level") or "run",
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
) -> "tuple[int, bytes, str]":
    """One signed request to a paired node. `path` is the node's own path
    (/node/...). Returns (status, body, content type)."""
    r = node_trust.remote(node)
    if not r:
        raise NodeError("no such node", 404)
    raw = json.dumps(body).encode() if isinstance(body, dict) else (body or b"")
    full = path + (("?" + query) if query else "")
    try:
        conn, fp = _connect(_host(r), int(r["port"]), timeout)
    except NodeError:
        _mark(node, False)
        raise
    if not hmac.compare_digest(fp, str(r.get("fingerprint") or "")):
        conn.close()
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
    _mark(node, status != 401)
    with _online_lock:
        if status == 401 and _why(data) == "unpaired":
            _refused[node] = _err(data)
        else:
            _refused.pop(node, None)
    return status, data, ctype


def _why(data: bytes) -> str:
    try:
        return str(json.loads(data).get("why") or "")
    except (ValueError, AttributeError):
        return ""


def forget(node: str) -> None:
    """Drop what the node last answered (its address changed): online() asks again."""
    with _online_lock:
        _online.pop(node, None)
        _refused.pop(node, None)


def refused(node: str) -> "str | None":
    """The node's answer when it no longer knows this device (it removed it), else None."""
    with _online_lock:
        return _refused.get(node)


def call_json(
    node: str,
    method: str,
    path: str,
    body: "dict | None" = None,
    timeout: float = TIMEOUT,
    query: str = "",
) -> dict:
    status, data, _ = call(node, method, path, body, timeout, query)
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
        raise NodeError(msg or f"HTTP {status}", status)
    return out if isinstance(out, dict) else {"value": out}


def api(
    node: str,
    method: str,
    local_path: str,
    body: "dict | None" = None,
    timeout: float = TIMEOUT,
    query: str = "",
) -> dict:
    """The node's own dashboard API: `local_path` is /local/..., as on this machine."""
    if not local_path.startswith("/local/"):
        raise ValueError("a /local/ path")
    return call_json(
        node, method, "/node/api/" + local_path[len("/local/") :], body, timeout, query
    )


def open_stream(node: str, path: str, query: str = "", timeout: float = TIMEOUT):
    """A signed websocket upgrade to a paired node (`path` is the node's own, /node/...):
    the TLS socket once it answered 101, ready for frames (term_stream.relay). The
    certificate is checked as call() checks it, before a byte of the request goes.
    Raises NodeError: unreachable, a certificate that isn't the paired one (495), or
    the node's refusal (its HTTP status)."""
    import base64
    import ssl

    from bridge import wsutil

    r = node_trust.remote(node)
    if not r:
        raise NodeError("no such node", 404)
    host, port = _host(r), int(r["port"])
    full = path + (("?" + query) if query else "")
    try:
        raw = socket.create_connection((host, port), timeout=timeout)
    except OSError as e:
        _mark(node, False)
        raise NodeError(f"can't reach {host}:{port}: {e}") from e
    try:
        sock = node_trust.client_context().wrap_socket(raw, server_hostname=host)
    except (OSError, ssl.SSLError) as e:
        raw.close()
        _mark(node, False)
        raise NodeError(f"can't reach {host}:{port}: {e}") from e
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
            _mark(node, status != 401)
            raise NodeError(_err(body) or f"HTTP {status}", status)
        if head.get("sec-websocket-accept") != wsutil.accept_key(key):
            raise NodeError("the node's answer to the upgrade doesn't check")
    except NodeError:
        sock.close()
        raise
    except (OSError, ValueError) as e:
        sock.close()
        _mark(node, False)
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


def _mark(node: str, ok: bool) -> None:
    with _online_lock:
        _online[node] = (time.time(), ok)


def online(node: str, max_age: float = 20) -> bool:
    """Whether the node answered lately; asks it (2 s) when we don't know."""
    with _online_lock:
        seen = _online.get(node)
    if seen and time.time() - seen[0] < max_age:
        return seen[1]
    try:
        info = call_json(node, "GET", "/node/info", timeout=2)
    except (NodeError, OSError, socket.timeout):
        # Remembered as down: call() marks any answer but a 401 as up (a refused
        # source's 403, a 5xx), which would read "online" on the next look.
        _mark(node, False)
        return False
    # The level that node gives us now: it's changed there (Settings ▸ Nodes on the
    # node), never here, and the MACHINE menu offers only the nodes that say admin.
    lvl = info.get("level")
    r = node_trust.remote(node)
    if lvl in node_trust.LEVELS and r and r.get("level") != lvl:
        node_trust.update_remote(node, level=lvl)
    return True
