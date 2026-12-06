"""The websocket side of a terminal (terminals.py): a browser's socket pumped to
a PTY on this machine (serve), or relayed to a PTY on a paired machine (relay).

Frames, the same on every hop:
- client → server, binary: a channel byte, then its bytes. 0x00 keystrokes and
  pastes for the PTY; 0x01 a UTF-8 JSON control message
  ({"type": "resize", "cols", "rows"}).
- server → client, binary: the PTY's output as it comes.
- server → client, text: a JSON control message, only to a client that asked for
  the replay (?replay=1): {"type": "replay"} before the output kept so far and
  {"type": "live"} after it. xterm.js answers the terminal queries inside a
  replay (a cursor position report, a colour query) as if they were new, and
  the client drops what it says in between rather than type it into the shell.
- close codes (terminals.py): EXITED the shell ended, GONE no such terminal,
  UNREACHABLE the paired machine didn't answer, REFUSED not yours. A tab ends
  on EXITED and GONE and offers to try again on UNREACHABLE.

The upgrade itself (the 101 and its checks) is the caller's: the dashboard's
handler for a browser (Host, Origin and token), node_peer.py's for a paired
device (its signature and level). Both hand the socket here after it.

Across machines, the browser's socket stays on this bridge, which opens its own
websocket to the node's port (node_client.open_stream: TLS, the pinned
certificate, a signed upgrade) and copies frames both ways, masking the ones it
sends there as a client must. It pings the node every PING_S whatever the
traffic, and the node's side gives up on a link silent for IDLE_S, its sends
too: a laptop that sleeps mid-session leaves no shell writing into a dead socket
for long, and the next attach replays.
"""

import json
import selectors
import socket
import struct
import threading
import time

from bridge import terminals, wsutil

PING_S = 20
IDLE_S = 3 * PING_S


def _closing(code: int, reason: str = "") -> bytes:
    return struct.pack(">H", code) + reason.encode("utf-8", "replace")[:120]


class _Peer:
    """One side of a socket: whole frames out under a lock (two threads write to
    it), and a shutdown that unblocks whichever thread is reading it."""

    def __init__(self, conn, masked: bool = False):
        self.conn, self.masked = conn, masked
        self.lock = threading.Lock()
        self.dead = False

    def send(self, payload: bytes, opcode: int = wsutil.OP_BINARY) -> bool:
        with self.lock:
            if self.dead:
                return False
            try:
                self.conn.sendall(wsutil.encode_frame(payload, opcode, masked=self.masked))
                return True
            except (OSError, ValueError):
                self.dead = True
        self.shut()
        return False

    def close(self, code: int, reason: str = "") -> None:
        self.send(_closing(code, reason), wsutil.OP_CLOSE)
        self.shut()

    def shut(self) -> None:
        try:
            self.conn.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def _control(body: bytes) -> "dict | None":
    try:
        msg = json.loads(body.decode("utf-8", "replace"))
    except ValueError:
        return None
    return msg if isinstance(msg, dict) else None


def serve(tid: str, rfile, conn, *, replay: bool = False, via: "str | None" = None,
          idle: "float | None" = None) -> None:
    """Pump an upgraded websocket to terminal `tid` on this machine until either
    side ends. `via`: the paired device it came through (terminals.may decides).
    `idle`: give up on a socket that sends nothing (not even a ping) for that
    long, and on a send that waits as long (the node port's links)."""
    out = _Peer(conn)
    t = terminals.get(tid)
    if t is None or not terminals.may(t, via):
        out.close(terminals.GONE, "no such terminal")
        return
    ended = threading.Event()

    def on_output(data: bytes, kept: bool = False) -> bool:
        if not kept:
            return out.send(data)
        return (out.send(b'{"type":"replay"}', wsutil.OP_TEXT)
                and (not data or out.send(data))
                and out.send(b'{"type":"live"}', wsutil.OP_TEXT))

    def on_close() -> None:
        ended.set()
        out.close(terminals.EXITED, "exited")

    if idle:
        try:
            conn.settimeout(idle)
        except OSError:
            pass
    sub = t.attach(on_output, on_close, replay)
    if sub is None:
        out.close(terminals.GONE, "no such terminal")
        return
    try:
        while not ended.is_set():
            try:
                frame = wsutil.decode_frame(rfile)
            except (OSError, ValueError):     # reset, or silent past `idle`
                break
            if frame is None:
                break
            op, payload = frame
            if op == wsutil.OP_CLOSE:
                out.send(payload[:2], wsutil.OP_CLOSE)
                break
            if op == wsutil.OP_PING:
                out.send(payload, wsutil.OP_PONG)
                continue
            if op != wsutil.OP_BINARY or not payload:
                continue
            channel, body = payload[0], payload[1:]
            if channel == 0x00:
                t.write(body)
            elif channel == 0x01:
                msg = _control(body)
                if msg and msg.get("type") == "resize":
                    try:
                        terminals.resize(tid, int(msg["cols"]), int(msg["rows"]))
                    except (KeyError, TypeError, ValueError):
                        pass
    finally:
        t.detach(sub)
        out.shut()


def relay(rfile, conn, node: str, tid: str, replay: bool = False) -> None:
    """Relay an upgraded browser websocket to terminal `tid` on the paired `node`."""
    from bridge import node_client

    browser = _Peer(conn)
    try:
        nsock = node_client.open_stream(node, f"/node/term/{tid}", "replay=1" if replay else "")
    except node_client.NodeError as e:
        code = (terminals.GONE if e.status == 404 else terminals.REFUSED if e.status in (401, 403, 495)
                else terminals.UNREACHABLE)
        browser.close(code, str(e))
        return
    there = _Peer(nsock, masked=True)
    done = threading.Event()

    def from_node() -> None:
        nfile = nsock.makefile("rb", buffering=0)
        sel = selectors.DefaultSelector()
        sel.register(nsock, selectors.EVENT_READ)
        pinged = time.monotonic()
        why = (terminals.UNREACHABLE, "lost the link to that machine")
        try:
            while not done.is_set():
                due = PING_S - (time.monotonic() - pinged)
                if due <= 0:
                    if not there.send(b"", wsutil.OP_PING):
                        break
                    pinged = time.monotonic()
                    continue
                # Wait at a frame's start only: a read that times out inside one
                # would lose its bytes. TLS may already hold a whole record.
                if not getattr(nsock, "pending", lambda: 0)() and not sel.select(due):
                    continue
                frame = wsutil.decode_frame(nfile)
                if frame is None:
                    break
                op, payload = frame
                if op == wsutil.OP_PONG:
                    continue
                if op == wsutil.OP_PING:
                    there.send(payload, wsutil.OP_PONG)
                    continue
                if op == wsutil.OP_CLOSE:
                    why = None
                    browser.send(payload, wsutil.OP_CLOSE)
                    break
                if not browser.send(payload, op):
                    why = None
                    break
        except (OSError, ValueError):
            pass
        finally:
            sel.close()
            done.set()
            if why:
                browser.close(*why)
            browser.shut()

    try:
        nsock.settimeout(IDLE_S)   # a stall inside a frame, or a send nobody takes
    except OSError:
        pass
    threading.Thread(target=from_node, daemon=True, name=f"term-relay-{tid}").start()
    try:
        while not done.is_set():
            frame = wsutil.decode_frame(rfile)
            if frame is None:
                break
            op, payload = frame
            if op == wsutil.OP_CLOSE:
                break
            if op == wsutil.OP_PING:
                browser.send(payload, wsutil.OP_PONG)
                continue
            if op in (wsutil.OP_BINARY, wsutil.OP_TEXT) and not there.send(payload, op):
                break
    except (OSError, ValueError):
        pass
    finally:
        done.set()
        there.send(_closing(1000), wsutil.OP_CLOSE)
        there.shut()
        try:
            nsock.close()
        except OSError:
            pass
