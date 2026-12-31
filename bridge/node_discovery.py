"""Finding Mystical nodes to pair with: mDNS on the local network, a probe of
the Tailscale peers on a tailnet.

Local network. A node announces itself only while its pairing window is open
(node_trust.pairing_state) and only when that invitation is for the local
network. Outside that window it answers no mDNS query: a node you already paired
with is found by the address you saved, and a machine on the café's Wi-Fi
doesn't learn there is a Mystical here. The service is `_mystical-node._tcp`;
the answer is a PTR, an SRV with the port, and a TXT with the node's id and
name. The browsing side sends a one-shot ("legacy") query from an ephemeral
port, so the node answers it by unicast to that port, and the address it came
from is the address to pair with. That works beside avahi or mDNSResponder
holding 5353: they never see our service, and we never take theirs.

Tailscale has no multicast. The list of machines comes from `tailscale status
--json` (the local daemon's own view of the tailnet, machines shared into it from
another tailnet included), and each online peer is asked GET /node/hello on the
node port, a second at most each, all at once. The CLI is looked for where the
macOS app and Windows (for a bridge in WSL) keep it, too (TAILSCALE_CLIS).

Stdlib only: the DNS packets are built and read here, the handful of record
types this needs and nothing else.
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import struct
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from bridge import node_client, node_trust, wsl

MDNS_ADDR = "224.0.0.251"
MDNS_PORT = 5353
SERVICE = "_mystical-node._tcp.local"
T_A, T_PTR, T_TXT, T_SRV = 1, 12, 16, 33


# ── DNS wire format ──────────────────────────────────────────────────────────


def _name(n: str) -> bytes:
    out = b""
    for label in n.rstrip(".").split("."):
        raw = label.encode()[:63]
        out += bytes([len(raw)]) + raw
    return out + b"\x00"


def _read_name(buf: bytes, off: int, depth: int = 0) -> "tuple[str, int]":
    labels, end = [], None
    while True:
        if off >= len(buf) or depth > 10:
            raise ValueError("bad name")
        ln = buf[off]
        if ln == 0:
            off += 1
            break
        if ln & 0xC0 == 0xC0:
            ptr = struct.unpack("!H", buf[off : off + 2])[0] & 0x3FFF
            rest, _ = _read_name(buf, ptr, depth + 1)
            labels.append(rest)
            off += 2
            end = off
            return ".".join(x for x in labels if x), end
        labels.append(buf[off + 1 : off + 1 + ln].decode(errors="replace"))
        off += 1 + ln
    return ".".join(labels), off


def build_query(qid: int = 0) -> bytes:
    return (
        struct.pack("!HHHHHH", qid, 0, 1, 0, 0, 0)
        + _name(SERVICE)
        + struct.pack("!HH", T_PTR, 1)
    )


def _rr(name: str, rtype: int, rdata: bytes, ttl: int = 120) -> bytes:
    return _name(name) + struct.pack("!HHIH", rtype, 1, ttl, len(rdata)) + rdata


def build_answer(qid: int, node: str, name: str, port: int) -> bytes:
    inst = f"{node}.{SERVICE}"
    txt = b""
    for kv in (f"id={node}", f"name={name}", f"port={port}", "v=1"):
        raw = kv.encode()[:255]
        txt += bytes([len(raw)]) + raw
    srv = struct.pack("!HHH", 0, 0, port) + _name(f"{node}.local")
    answers = [
        _rr(SERVICE, T_PTR, _name(inst)),
        _rr(inst, T_SRV, srv),
        _rr(inst, T_TXT, txt),
    ]
    return struct.pack("!HHHHHH", qid, 0x8400, 0, len(answers), 0, 0) + b"".join(
        answers
    )


def parse(buf: bytes) -> "tuple[bool, list[dict]]":
    """(is a query for our service, records [{name,type,data...}])."""
    if len(buf) < 12:
        raise ValueError("short")
    _qid, flags, qd, an, ns, ar = struct.unpack("!HHHHHH", buf[:12])
    off, asks = 12, False
    for _ in range(qd):
        n, off = _read_name(buf, off)
        qtype = struct.unpack("!H", buf[off : off + 2])[0]
        off += 4
        if n.lower() == SERVICE and qtype in (T_PTR, 255):
            asks = True
    recs = []
    for _ in range(an + ns + ar):
        n, off = _read_name(buf, off)
        rtype, _cls, _ttl, rdlen = struct.unpack("!HHIH", buf[off : off + 10])
        off += 10
        rdata = buf[off : off + rdlen]
        rec = {"name": n, "type": rtype}
        if rtype == T_TXT:
            kv, i = {}, 0
            while i < len(rdata):
                ln = rdata[i]
                item = rdata[i + 1 : i + 1 + ln].decode(errors="replace")
                k, _, v = item.partition("=")
                kv[k] = v
                i += 1 + ln
            rec["txt"] = kv
        elif rtype == T_SRV and rdlen >= 6:
            rec["port"] = struct.unpack("!H", rdata[4:6])[0]
        recs.append(rec)
        off += rdlen
    is_query = not (flags & 0x8000)
    return is_query and asks, recs


# ── announcing (node side) ───────────────────────────────────────────────────


class Announcer:
    """Answers mDNS queries for our service while pairing is open on the LAN."""

    def __init__(self):
        self._sock: "socket.socket | None" = None
        self._stop = threading.Event()
        self._thread: "threading.Thread | None" = None

    def _should(self) -> bool:
        return node_trust.pairing_state("lan") is not None

    def start(self) -> bool:
        if self._thread and self._thread.is_alive():
            return True
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if hasattr(socket, "SO_REUSEPORT"):
                try:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                except OSError:
                    pass
            s.bind(("", MDNS_PORT))
            mreq = struct.pack(
                "4s4s", socket.inet_aton(MDNS_ADDR), socket.inet_aton("0.0.0.0")
            )
            s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
            s.settimeout(1.0)
        except OSError as e:
            print(f"[nodes] mDNS announce unavailable: {e}")
            return False
        self._sock = s
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop, daemon=True, name="node-mdns"
        )
        self._thread.start()
        return True

    def stop(self) -> None:
        self._stop.set()
        if self._sock:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def _loop(self) -> None:
        while not self._stop.is_set():
            s = self._sock
            if s is None:
                return
            try:
                buf, (addr, port) = s.recvfrom(9000)
            except socket.timeout:
                continue
            except OSError:
                return
            try:
                asks, _ = parse(buf)
            except (ValueError, struct.error, IndexError):
                continue
            if not asks or not self._should() or node_trust.classify(addr) != "lan":
                continue
            st = node_trust.read()
            qid = struct.unpack("!H", buf[:2])[0]
            ans = build_answer(
                qid if port != MDNS_PORT else 0,
                st["id"],
                st["name"],
                int(st["access"]["port"]),
            )
            try:
                # A legacy query (from an ephemeral port) wants a unicast answer.
                s.sendto(
                    ans, (addr, port) if port != MDNS_PORT else (MDNS_ADDR, MDNS_PORT)
                )
            except OSError:
                pass


# ── browsing (hub side) ──────────────────────────────────────────────────────


def browse_lan(wait: float = 2.0) -> "list[dict]":
    """Nodes with pairing open on this network: [{id, name, host, port, transport}]."""
    found: "dict[str, dict]" = {}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
        s.bind(("", 0))
        s.settimeout(0.3)
    except OSError:
        return []
    try:
        q = build_query(qid=0x4D59)
        end = time.time() + wait
        sent = 0
        while time.time() < end:
            if sent < 3 and time.time() > end - wait + sent * 0.6:
                try:
                    s.sendto(q, (MDNS_ADDR, MDNS_PORT))
                except OSError:
                    pass
                sent += 1
            try:
                buf, (addr, _p) = s.recvfrom(9000)
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                _, recs = parse(buf)
            except (ValueError, struct.error, IndexError):
                continue
            for r in recs:
                txt = r.get("txt") or {}
                if (
                    r["type"] == T_TXT
                    and txt.get("id")
                    and r["name"].lower().endswith(SERVICE)
                ):
                    try:
                        port = int(txt.get("port") or node_trust.DEFAULT_PORT)
                    except ValueError:
                        port = node_trust.DEFAULT_PORT
                    if node_trust.classify(addr) != "lan":
                        continue
                    found[txt["id"]] = {
                        "id": txt["id"],
                        "name": txt.get("name") or addr,
                        "host": addr,
                        "port": port,
                        "transport": "lan",
                    }
    finally:
        s.close()
    mine = node_trust.node_id()
    return [v for k, v in found.items() if k != mine]


# Where the tailscale CLI is when it isn't on PATH: the macOS app (Mac App Store or
# standalone) keeps it inside its bundle and puts nothing on PATH, and with the bridge
# in WSL, Tailscale runs on the Windows side (tailscale.exe, reached through interop;
# WSL appends Windows' PATH unless appendWindowsPath is off, hence the full path too).
TAILSCALE_CLIS = (
    "tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "tailscale.exe",
    "/mnt/c/Program Files/Tailscale/tailscale.exe",
)


def tailscale_cli(which=shutil.which) -> "str | None":
    for c in TAILSCALE_CLIS:
        if "/" in c:
            if os.path.isfile(c) and os.access(c, os.X_OK):
                return c
        elif found := which(c):
            return found
    return None


def tailscale_peers(run=subprocess.run, cli: "str | None" = "") -> "list[dict]":
    cli = tailscale_cli() if cli == "" else cli
    if not cli:
        return []
    try:
        r = run([cli, "status", "--json"], capture_output=True, text=True, timeout=5,
                 env=wsl.windows_env())   # tailscale.exe, in WSL, needs a socket to Windows
        data = json.loads(r.stdout or "{}")
    except (OSError, ValueError, subprocess.SubprocessError):
        return []
    out = []
    for p in (data.get("Peer") or {}).values():
        if not p.get("Online"):
            continue
        ips = [ip for ip in (p.get("TailscaleIPs") or []) if ":" not in ip] or list(
            p.get("TailscaleIPs") or []
        )
        if ips:
            out.append(
                {
                    "host": ips[0],
                    "label": p.get("HostName") or p.get("DNSName") or ips[0],
                }
            )
    return out


def browse_tailscale(port: int = node_trust.DEFAULT_PORT, peers=None) -> "list[dict]":
    """Tailnet machines answering as a Mystical node on `port`."""
    peers = tailscale_peers() if peers is None else peers

    def probe(p):
        try:
            hi = node_client.hello(p["host"], port, timeout=1.5)
        except (node_client.NodeError, OSError, ValueError):
            return None
        return {
            "id": hi.get("id") or "",
            "name": hi.get("name") or p["label"],
            "host": p["host"],
            "port": port,
            "transport": "tailscale",
            "pairing": bool(hi.get("pairing")),
        }

    if not peers:
        return []
    with ThreadPoolExecutor(max_workers=min(16, len(peers))) as ex:
        res = [r for r in ex.map(probe, peers) if r]
    return res


def discover() -> "list[dict]":
    """Both at once. A node already paired is marked, so the page offers it as such."""
    with ThreadPoolExecutor(max_workers=2) as ex:
        lan = ex.submit(browse_lan)
        ts = ex.submit(browse_tailscale)
        found = lan.result() + ts.result()
    paired = {r["id"] for r in node_trust.remotes()}
    paired_hosts = {
        (r.get("host"), int(r.get("port") or 0)) for r in node_trust.remotes()
    }
    for f in found:
        f["paired"] = (
            bool(f.get("id") and f["id"] in paired)
            or (f["host"], f["port"]) in paired_hosts
        )
    return found
