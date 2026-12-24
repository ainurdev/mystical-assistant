"""The byte stream a paired device's node TLS travels in through Cloudflare.

Cloudflare's proxy speaks HTTP, so it can't carry the node port's TLS as it is:
it would end that TLS itself and present its own certificate. A websocket gets
through whole, so both ends put the node's TLS inside one as opaque binary
frames. This module is that stream and nothing else: no identity, no routes, no
sockets opened. bridge/node_cloudflare.py is the node's end of it,
bridge/node_cloudflare_client.py the device's.

A message boundary means nothing here: the payloads of the binary frames, joined,
are the stream. A proxy or a phone's websocket library may split or merge them.

Why not wsutil.decode_frame: it reads from a blocking file and believes any
length up to 2^64, which is fine behind the dashboard's token and not on the
public internet. The frame format is the same RFC 6455 one, and the handshake
uses wsutil's accept_key.

Why one thread and non-blocking sockets (Pump): the device's outer socket is TLS,
and one thread reading an SSLSocket while another writes it isn't safe in every
Python this runs on. One loop also gives real backpressure: a side that doesn't
read stops the other side being read, so no buffer grows past its cap.
"""

from __future__ import annotations

import io
import os
import selectors
import socket
import ssl
import struct
import time
from http.client import HTTPException, HTTPMessage, parse_headers

from bridge import wsutil

PATH = "/node/cf"
PROTOCOL = "mystical-node.v1"
ROUTE_PREFIX = "route."  # the second subprotocol a device offers: route.<token>

CHUNK = 64 * 1024
MAX_FRAME = 256 * 1024  # one frame's payload; ours are at most CHUNK
BUFFER = 256 * 1024  # each direction, before the other side stops being read
MAX_HEAD = 16 * 1024
PING_S = 20  # the device pings; Cloudflare closes a websocket with no traffic
IDLE_S = 75  # nothing came in, not even a ping, or nobody takes what we send
CLOSE_S = 5  # to flush what is left once one side ended

_BLOCKED = (BlockingIOError, InterruptedError, ssl.SSLWantReadError, ssl.SSLWantWriteError)


class ProtocolError(ValueError):
    """The other end doesn't speak this protocol."""


def xor(data: bytes, key: bytes) -> bytes:
    """RFC 6455 masking, whole-buffer (wsutil's per-byte loop is ~50x slower, and a
    prompt's images or a first project copy are megabytes)."""
    n = len(data)
    if not n:
        return b""
    pad = (key * (n // 4 + 1))[:n]
    return (int.from_bytes(data, "big") ^ int.from_bytes(pad, "big")).to_bytes(n, "big")


def frame(payload: bytes, opcode: int, masked: bool) -> bytes:
    if not masked:
        return wsutil.encode_frame(payload, opcode)
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 65536:
        head += b"\xfe" + struct.pack(">H", n)
    else:
        head += b"\xff" + struct.pack(">Q", n)
    key = os.urandom(4)
    return head + key + xor(payload, key)


class Frames:
    """Incremental reader of the other end's frames. `masked`: what the RFC says
    that end must do (a client masks, a server doesn't); anything else is refused."""

    def __init__(self, masked: bool):
        self._masked = masked
        self._buf = bytearray()
        self._inside = False  # between a fragmented message's first and last frame

    def feed(self, data: bytes) -> "list[tuple[int, bytes]]":
        """(opcode, payload) of each whole frame; stream bytes always as OP_BINARY."""
        self._buf += data
        out = []
        while (one := self._next()) is not None:
            out.append(one)
        return out

    def _next(self) -> "tuple[int, bytes] | None":
        buf = self._buf
        if len(buf) < 2:
            return None
        fin, op, n = bool(buf[0] & 0x80), buf[0] & 0x0F, buf[1] & 0x7F
        if buf[0] & 0x70:
            raise ProtocolError("an extension nobody agreed to")
        if bool(buf[1] & 0x80) is not self._masked:
            raise ProtocolError("wrong masking")
        control = op >= 0x8
        if control and (n > 125 or not fin):
            raise ProtocolError("bad control frame")
        if op not in (wsutil.OP_CONT, wsutil.OP_BINARY, wsutil.OP_CLOSE, wsutil.OP_PING, wsutil.OP_PONG):
            raise ProtocolError("only binary frames")
        at = 2
        if n >= 126:
            size = 2 if n == 126 else 8
            if len(buf) < at + size:
                return None
            n = int.from_bytes(buf[at : at + size], "big")
            at += size
        if n > MAX_FRAME:
            raise ProtocolError("frame too large")
        end = at + (4 if self._masked else 0) + n
        if len(buf) < end:
            return None
        payload = bytes(buf[end - n : end])
        if self._masked:
            payload = xor(payload, bytes(buf[at : at + 4]))
        del buf[:end]
        if control:
            return op, payload
        if self._inside is not (op == wsutil.OP_CONT):
            raise ProtocolError("fragments out of order")
        self._inside = not fin
        return wsutil.OP_BINARY, payload


def read_head(sock, deadline: float) -> "tuple[str, HTTPMessage, bytes]":
    """An HTTP message's first line, its headers and whatever came after them.
    Bounded in size and in total time, not per read. Raises OSError or ProtocolError."""
    buf = b""
    while (end := buf.find(b"\r\n\r\n")) < 0:
        if len(buf) > MAX_HEAD:
            raise ProtocolError("headers too large")
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError("timed out")
        sock.settimeout(left)
        got = sock.recv(4096)
        if not got:
            raise ConnectionError("closed before the end of the headers")
        buf += got
    first, _, rest = buf[: end + 4].partition(b"\r\n")
    try:
        headers = parse_headers(io.BytesIO(rest))
    except HTTPException as e:
        raise ProtocolError("bad headers") from e
    return first.decode("latin-1"), headers, buf[end + 4 :]


class Pump:
    """Copies between a websocket (`outer`) and a plain stream socket (`inner`) until
    either ends, then closes both. `client`: this is the device's end, which masks
    what it sends and pings."""

    def __init__(self, outer, inner, client: bool, early: bytes = b"",
                 ping_s: "float | None" = None, idle_s: "float | None" = None):
        self.outer, self.inner, self.client = outer, inner, client
        self._early = early
        self._ping = (PING_S if ping_s is None else ping_s) if client else None
        self._idle = IDLE_S if idle_s is None else idle_s
        self._frames = Frames(masked=not client)
        self._out = bytearray()  # frames for the websocket
        self._in = bytearray()  # stream bytes for `inner`
        self._inner_done = self._outer_done = self._inner_deaf = False
        self._read_wants_write = False

    def run(self) -> None:
        try:
            self.outer.setblocking(False)
            self.inner.setblocking(False)
            self._loop()
        except ProtocolError:
            self._last_words(1002)
        except (OSError, ValueError):
            pass  # reset, or closed under us by a revocation
        finally:
            for s in (self.inner, self.outer):
                try:
                    s.close()
                except OSError:
                    pass

    def _last_words(self, code: int) -> None:
        # Only between frames: behind half a frame it would be read as its payload.
        if not self._out:
            try:
                self.outer.send(frame(struct.pack(">H", code), wsutil.OP_CLOSE, self.client))
            except OSError:
                pass

    def _loop(self) -> None:
        now = time.monotonic()
        heard = took = pinged = now
        ending = None
        if self._early:
            self._take(self._early)
        with selectors.DefaultSelector() as sel:
            while True:
                moved = self._read_outer()
                if moved:
                    heard = time.monotonic()
                moved = self._read_inner() or moved
                sent = self._write_outer()
                moved = self._write_inner() or sent or moved
                now = time.monotonic()
                if sent or not self._out:
                    took = now
                if ending is None and (self._inner_done or self._outer_done):
                    ending = now + CLOSE_S
                if ending is not None:
                    left = self._out if self._inner_done else self._in
                    if not left or now >= ending:
                        return
                if not self._may_read_outer():
                    heard = now  # we are the ones not listening
                if now - heard > self._idle or now - took > self._idle:
                    return
                if self._ping and now - pinged >= self._ping and ending is None:
                    pinged = now
                    self._out += frame(b"", wsutil.OP_PING, self.client)
                    continue
                if moved:
                    continue
                waits = [heard + self._idle, took + self._idle]
                if self._ping:
                    waits.append(pinged + self._ping)
                if ending is not None:
                    waits.append(ending)
                self._watch(sel)
                sel.select(max(0.01, min(waits) - now))

    def _watch(self, sel) -> None:
        r, w = selectors.EVENT_READ, selectors.EVENT_WRITE
        want = {
            self.outer: (r if self._may_read_outer() else 0)
            | (w if self._out or self._read_wants_write else 0),
            self.inner: (r if self._may_read_inner() else 0) | (w if self._in else 0),
        }
        have = {k.fileobj: k.events for k in list(sel.get_map().values())}
        for s, ev in want.items():
            if have.get(s, 0) == ev:
                continue
            if s in have:
                sel.unregister(s)
            if ev:
                sel.register(s, ev)

    def _may_read_outer(self) -> bool:
        return not self._outer_done and not self._inner_done and len(self._in) < BUFFER and len(self._out) < 2 * BUFFER

    def _may_read_inner(self) -> bool:
        return not self._inner_done and not self._outer_done and len(self._out) < BUFFER

    def _read_outer(self) -> bool:
        self._read_wants_write = False
        if not self._may_read_outer():
            return False
        try:
            data = self.outer.recv(CHUNK)
        except _BLOCKED as e:
            self._read_wants_write = isinstance(e, ssl.SSLWantWriteError)
            return False
        if data:
            self._take(data)
        else:
            self._outer_done = True
        return True

    def _take(self, data: bytes) -> None:
        for op, payload in self._frames.feed(data):
            if op == wsutil.OP_BINARY:
                self._in += payload
            elif op == wsutil.OP_PING:
                self._out += frame(payload, wsutil.OP_PONG, self.client)
            elif op == wsutil.OP_CLOSE:
                self._outer_done = True
                return

    def _read_inner(self) -> bool:
        if not self._may_read_inner():
            return False
        try:
            data = self.inner.recv(CHUNK)
        except _BLOCKED:
            return False
        except ConnectionError:
            data = b""
        if data:
            self._out += frame(data, wsutil.OP_BINARY, self.client)
        else:
            self._inner_done = True
            self._out += frame(struct.pack(">H", 1000), wsutil.OP_CLOSE, self.client)
        return True

    def _write_outer(self) -> bool:
        if not self._out:
            return False
        try:
            n = self.outer.send(bytes(self._out[:CHUNK]))
        except _BLOCKED:
            return False
        del self._out[:n]
        return n > 0

    def _write_inner(self) -> bool:
        if not self._in:
            return False
        try:
            n = 0 if self._inner_deaf else self.inner.send(bytes(self._in[:CHUNK]))
        except _BLOCKED:
            return False
        except ConnectionError:
            n, self._inner_deaf = 0, True
        if self._inner_deaf:
            # It closed without reading the rest (a refused upload). What it said
            # before that still goes out: _read_inner takes it, then sees the end.
            self._in.clear()
            return True
        del self._in[:n]
        return n > 0


def pair() -> "tuple[socket.socket, socket.socket]":
    """Two ends of an in-process stream: the pump holds one, TLS runs on the other.
    Nothing listens anywhere, so nothing else on the machine can connect to it."""
    return socket.socketpair()
