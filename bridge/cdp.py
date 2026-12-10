"""A small Chrome DevTools Protocol client, for the design browser (bridge/design_browser.py).

One socket to the browser, with every tab on it as a flattened session (Target.attachToTarget
with flatten), so commands carry a sessionId and there's one reader thread per browser, not
per tab. Answers find their caller by id; events go to whoever subscribed to the method.

Why not Playwright: the bridge is stdlib only, and what the design browser needs from CDP is
a few dozen methods. The framing is bridge/wsutil.py's. Chrome sends each message as one
unfragmented frame in practice, but continuation frames are joined anyway: a screencast frame
is a few hundred kB of base64 and nothing promises it stays one frame.
"""

import base64
import json
import os
import socket
import threading
import urllib.parse

from bridge import wsutil

CALL_S = 30


class CDPError(RuntimeError):
    """Chrome said no, or the socket went away."""


class Conn:
    def __init__(self, ws_url: str, timeout: float = 10):
        u = urllib.parse.urlparse(ws_url)
        self.sock = socket.create_connection((u.hostname, u.port or 80), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET {u.path or '/'} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(req.encode())
        self.rfile = self.sock.makefile("rb")
        status = self.rfile.readline()
        if b" 101 " not in status:
            self.sock.close()
            raise CDPError(f"Chrome refused the socket: {status[:80]!r}")
        while self.rfile.readline() not in (b"\r\n", b"\n", b""):
            pass
        self.sock.settimeout(None)
        self._send_lock = threading.Lock()
        self._lock = threading.Lock()
        self._next = 0
        self._waiting: dict = {}
        self._handlers: dict = {}
        self.closed = False
        self.on_close = None
        threading.Thread(target=self._read, daemon=True, name="cdp-reader").start()

    # ---- events ------------------------------------------------------------------------
    def on(self, method: str, fn) -> None:
        """fn(params, session_id, method) for every `method` event ('*' for all), on the reader
        thread: keep it short."""
        with self._lock:
            self._handlers.setdefault(method, []).append(fn)

    def off(self, method: str, fn) -> None:
        with self._lock:
            if fn in self._handlers.get(method, []):
                self._handlers[method].remove(fn)

    # ---- commands ----------------------------------------------------------------------
    def send(self, method: str, params: "dict | None" = None, session: "str | None" = None) -> int:
        """Fire a command without waiting for its answer (a screencast ack)."""
        with self._lock:
            self._next += 1
            n = self._next
        self._write(n, method, params, session)
        return n

    def call(self, method: str, params: "dict | None" = None, session: "str | None" = None,
             timeout: float = CALL_S) -> dict:
        if self.closed:
            raise CDPError("The browser is gone.")
        ev = threading.Event()
        box: dict = {}
        with self._lock:
            self._next += 1
            n = self._next
            self._waiting[n] = (ev, box)
        try:
            self._write(n, method, params, session)
            if not ev.wait(timeout):
                raise CDPError(f"{method} took over {timeout:g} s.")
        finally:
            with self._lock:
                self._waiting.pop(n, None)
        if "error" in box:
            raise CDPError(str(box["error"].get("message") or box["error"]))
        return box.get("result") or {}

    def _write(self, n: int, method: str, params, session) -> None:
        msg = {"id": n, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        frame = wsutil.encode_frame(json.dumps(msg).encode(), wsutil.OP_TEXT, masked=True)
        try:
            with self._send_lock:
                self.sock.sendall(frame)
        except OSError as e:
            self._closed()
            raise CDPError(f"The browser is gone: {e}") from e

    # ---- reading -----------------------------------------------------------------------
    def _read(self) -> None:
        buf = b""
        try:
            while True:
                got = wsutil.decode_frame(self.rfile)
                if got is None:
                    break
                op, payload = got
                if op == wsutil.OP_CLOSE:
                    break
                if op == wsutil.OP_PING:
                    with self._send_lock:
                        self.sock.sendall(wsutil.encode_frame(payload, wsutil.OP_PONG, masked=True))
                    continue
                # A final bit isn't exposed by wsutil, so a message is complete when it parses.
                buf += payload
                try:
                    msg = json.loads(buf)
                except ValueError:
                    if len(buf) > 64 * 1024 * 1024:
                        buf = b""
                    continue
                buf = b""
                self._dispatch(msg)
        except (OSError, ValueError):
            pass
        self._closed()

    def _dispatch(self, msg: dict) -> None:
        if "id" in msg:
            with self._lock:
                w = self._waiting.get(msg["id"])
            if w:
                w[1].update(msg)
                w[0].set()
            return
        method = msg.get("method")
        with self._lock:
            fns = list(self._handlers.get(method, ())) + list(self._handlers.get("*", ()))
        for fn in fns:
            try:
                fn(msg.get("params") or {}, msg.get("sessionId"), method)
            except Exception:  # noqa: BLE001 - one bad handler mustn't stop the reader
                pass

    def _closed(self) -> None:
        if self.closed:
            return
        self.closed = True
        with self._lock:
            waiting = list(self._waiting.values())
        for ev, box in waiting:
            box["error"] = {"message": "The browser is gone."}
            ev.set()
        try:
            self.sock.close()
        except OSError:
            pass
        if self.on_close:
            try:
                self.on_close()
            except Exception:  # noqa: BLE001
                pass

    def close(self) -> None:
        self._closed()
