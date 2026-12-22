"""Who this machine is to other Mystical nodes, and whom it trusts.

A *node* is any machine running Mystical. One node can run a chat's turns for
another: the one you are looking at (the hub) keeps the chat, the node runs it
with its own logins and its own copy of the project. This module holds the
trust between them and nothing else: no HTTP, no runner. bridge/node_peer.py is
the server a node opens, bridge/node_client.py the client a hub uses.

State lives in nodes.json beside the DB (0600), and the TLS key and certificate
in nodes/ beside it (0700). Not .env: config is frozen at import, and pairing
changes this while the bridge runs.

Two lists, because a machine can be both:
  - `peers`: devices that paired *with this node*, each with the network it may
    come in over, the access level this node granted it and the secret its
    requests are signed with.
  - `remotes`: nodes *this machine* paired with, each with its address, the
    pinned certificate fingerprint and the secret.
They are directional: a peer's network says what this machine lets in, a
remote's address says where this machine goes. Neither changes the other.

What a device may do is set per device, bound to the invitation it paired with
and edited on its own afterwards (set_peer_access):
  - network: "off" | "lan" | "tailscale" | "both" (local network and Tailscale)
    | "cloudflare". A request that comes in over any other route is refused,
    whatever its signature: no route falls back to another. "off" keeps the
    pairing and lets nothing in. Nobody paired and no open invitation: no port.
  - level: "run" < "work" < "admin".
      run   - start turns, read their events, answer their cards, list projects.
      work  - run + files, git, terminals, dev servers of the projects.
      admin - everything, settings and accounts included. It is what "can manage
              this Mystical" means, and it is only ever granted by saying so.
  - kind: "mine" or "guest" (someone else's device: "run" and nothing more).

Machine-wide answers that stay (`access`):
  - who: "mine" (only your own devices) | "invited" (guest codes too).
  - telegram: whether this machine runs its own Telegram bot and Mini App tunnel
    (Settings ▸ System ▸ Telegram). None means never asked, and an install from
    before nodes keeps its bot (telegram_off()).
  - port.

Before this, one machine-wide `access.reach` held for every device. _policy()
moves such a file once: each paired device gets exactly that value. _save()
keeps writing a `reach` beside it for an older Mystical (a rollback, or a bridge
still running the old code beside a new `mystical` command): the devices' common
network, or "off" when they differ, so old code never lets a device in where the
new choice wouldn't. When old code changes that value, it holds for every device
again on the way back, because that is what the old code enforced.

Cloudflare is a policy value with its own route, never derived from an address
or a header. While it is off on this machine (bridge/node_cloudflare.py, off by
default) it can't be chosen and lets nothing in. An invitation or a device on it
has an address of its own; `cf_route` is the hash of that address's secret part,
kept in the very record that says what the device may do, so an address can't
outlive or outrank its pairing (_tidy). A remote's `cf_route` is that part itself,
which only the device needs. Neither leaves this module's callers (_PRIVATE).

Pairing: an invitation from Settings ▸ Nodes or `mystical pair`, good for 10
minutes and one device, carries the network and the level that device gets, and
answers only on that network. The node shows its 16-character code (80 bits).
The device that wants to pair connects over TLS without knowing the certificate yet and reads its fingerprint
F. It sends a nonce; the node answers with its own nonce and
HMAC(code, "node" | F | both nonces). Only a node that knows the code can make
that, and it binds the certificate the device actually reached, so a device
pretending to be the node on the same Wi-Fi fails here. The device then proves
it knows the code the same way, and the node hands it a fresh 32-byte secret.
A rogue client that asks to pair gets the node's proof and could try to guess
the code offline, which is why the code is 80 bits and not 6 digits; five wrong
proofs close the window.

Every request after pairing is signed: HMAC(secret, method, path, timestamp,
nonce, sha256(body)), within 120 s, each nonce once. The pinned certificate
authenticates the node to the device; the signature authenticates the device
to the node.

Stdlib only; `openssl` (present on Linux and macOS) makes the certificate.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import shlex
import socket
import ssl
import subprocess
import sys
import threading
import time
import uuid

try:
    import fcntl
except ImportError:  # not on Windows; the bridge runs in WSL there
    fcntl = None  # type: ignore[assignment]

from bridge import config, once

LEVELS = ("run", "work", "admin")
ROUTES = ("lan", "tailscale", "cloudflare")  # how a connection really came in
NETWORKS = {  # what a device may be allowed, and the routes each stands for
    "off": (),
    "lan": ("lan",),
    "tailscale": ("tailscale",),
    "both": ("lan", "tailscale"),
    "cloudflare": ("cloudflare",),
}
NETWORK_WORDS = {
    "off": "nowhere (turned off)",
    "lan": "the local network",
    "tailscale": "Tailscale",
    "both": "the local network or Tailscale",
    "cloudflare": "Cloudflare Tunnel",
}
_PRIVATE = ("secret", "cf_route")  # never in an answer, a log line or an error
_OLD_REACH = ("off", "lan", "tailscale", "both")  # the machine-wide answer's values
_OLD_ACCESS = ("reach", "level", "managed")  # answers each device has of its own now
POLICY = 2  # nodes.json's `policy.v`: each device has its own network
WHO = ("mine", "invited")
DEFAULT_PORT = 8792
PAIR_WINDOW_S = 600
PAIR_MAX_FAILS = 5
SIG_WINDOW_S = 120

DEFAULT_ACCESS = {
    "who": "mine",
    "telegram": None,  # None: never asked (an install from before nodes keeps its bot)
    "port": DEFAULT_PORT,
}


class _StateLock:
    """This process's lock, and while the outermost holder has it, an flock on
    nodes.json.lock beside the file. Two processes write nodes.json: the bridge
    (pairing, touch_peer, the revert) and `mystical setup|pair|access` from a
    terminal. Each change is read-modify-write, so without the file lock one
    could save over the other's (a fresh pairing code lost to a touch_peer)."""

    def __init__(self):
        self._r = threading.RLock()
        self._depth = 0
        self._fd: "int | None" = None

    def __enter__(self):
        self._r.acquire()
        self._depth += 1
        if self._depth == 1 and fcntl is not None:
            try:
                os.makedirs(state_dir(), exist_ok=True)
                fd = os.open(_file() + ".lock", os.O_RDWR | os.O_CREAT, 0o600)
                fcntl.flock(fd, fcntl.LOCK_EX)
                self._fd = fd
            except OSError:
                self._fd = None  # an unwritable dir: the save fails anyway, and says so
        return self

    def __exit__(self, *exc):
        self._depth -= 1
        if self._depth == 0 and self._fd is not None:
            fd, self._fd = self._fd, None
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            finally:
                os.close(fd)
        self._r.release()
        return False


_lock = _StateLock()
_TS_V4 = ipaddress.ip_network("100.64.0.0/10")
_TS_V6 = ipaddress.ip_network("fd7a:115c:a1e0::/48")


# ── storage ──────────────────────────────────────────────────────────────────


def state_dir() -> str:
    return os.path.dirname(config.BRIDGE_DB)


def _file() -> str:
    return os.path.join(state_dir(), "nodes.json")


def cert_dir() -> str:
    return os.path.join(state_dir(), "nodes")


def _load() -> dict:
    try:
        with open(_file(), encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            raise ValueError("not an object")
    except FileNotFoundError:
        data = {}
    except (OSError, ValueError) as e:
        # Every pairing is in it: set aside, not written over by the empty state
        # this goes on with (which lets nobody in).
        data = {}
        try:
            os.replace(_file(), _file() + ".unreadable")
            print(f"[nodes] can't read nodes.json ({e}): kept as nodes.json.unreadable")
        except OSError:
            pass
    for k in ("peers", "remotes"):
        if not isinstance(data.get(k), list):
            data[k] = []
    raw = data.get("access") if isinstance(data.get("access"), dict) else {}
    if _policy(data, raw):
        data["_moved"] = True
    data["access"] = _with_extras(raw, _clean_access(raw))
    if not isinstance(data.get("id"), str) or not data["id"]:
        data["id"] = uuid.uuid4().hex
        data["_new"] = True
    data.setdefault("name", socket.gethostname().split(".")[0] or "mystical")
    return data


def _policy(data: dict, raw: dict) -> bool:
    """Give each paired device its own network in a file that doesn't have them all
    yet. Returns whether anything changed; run again on its result, it changes
    nothing.

    Three such files: from before this (every device inherits the machine-wide
    reach as saved, "off" and "both" included, and no answer there is off); one an older Mystical changed since (its reach held for every device, so
    it does here); one where an older Mystical paired a device (that one inherits)."""
    pol = data.get("policy") if isinstance(data.get("policy"), dict) else {}
    known = isinstance(pol.get("v"), int) and pol["v"] >= POLICY
    reach = raw.get("reach") if raw.get("reach") in _OLD_REACH else "off"
    old_ran = known and reach != pol.get("reach")
    changed = not known or old_ran
    peers = [p for p in data["peers"] if isinstance(p, dict)]
    changed = changed or len(peers) != len(data["peers"])
    data["peers"] = peers
    data["remotes"] = [r for r in data["remotes"] if isinstance(r, dict)]
    for p in peers:
        if old_ran or "network" not in p:
            changed = changed or p.get("network") != reach
            p["network"] = reach
        # A value this version doesn't know (a newer one wrote it) stays as it is and
        # grants nothing (network_allows, level_allows, node_peer.allowed). One that
        # isn't there, or isn't a word, can't mean anything: nothing.
        if not isinstance(p["network"], str):
            p["network"], changed = "off", True
        if not isinstance(p.get("level"), str):
            p["level"], changed = "none", True
    rev = data.get("revert")
    if rev is not None and not (isinstance(rev, dict) and isinstance(rev.get("peers"), dict)):
        # A machine-wide change from another device, still waiting to be confirmed.
        prev = rev.get("previous") if isinstance(rev, dict) else None
        if isinstance(prev, dict):
            back = prev.get("reach") if prev.get("reach") in _OLD_REACH else "off"
            data["revert"] = {
                "until": rev.get("until") or 0,
                "by": rev.get("by"),
                "peers": {p["id"]: back for p in peers if p.get("id")},
                "port": _clean_access(prev)["port"],
            }
        else:
            data.pop("revert")
        changed = True
    inv = data.get("pairing")
    if inv is not None and not (isinstance(inv, dict) and inv.get("network") in NETWORKS):
        # A code from before invitations said what they grant: ask for a new one.
        data.pop("pairing")
        changed = True
    return changed


def _with_extras(raw: dict, clean: dict) -> dict:
    """What else the file's `access` holds, kept as it is: a newer version's."""
    return {
        **{k: v for k, v in raw.items() if k not in DEFAULT_ACCESS and k not in _OLD_ACCESS},
        **clean,
    }


def _old_reach(peers: "list[dict]") -> str:
    """What an older Mystical may read as the machine-wide reach: the devices'
    common network, else "off"."""
    nets = {p.get("network") for p in peers}
    one = nets.pop() if len(nets) == 1 else "off"
    return one if one in _OLD_REACH else "off"


def _tidy(data: dict) -> None:
    """An address ends with its device's Cloudflare network, however that ended. One
    the device itself just moved away from waits for its minute (_arm): the change may
    be undone, and its connection still has to carry the answer."""
    rev = data.get("revert")
    waiting = rev.get("peers") if isinstance(rev, dict) else None
    for p in data["peers"]:
        if p.get("network") != "cloudflare" and (waiting or {}).get(p.get("id")) != "cloudflare":
            p.pop("cf_route", None)


def _save(data: dict) -> None:
    data.pop("_new", None)
    data.pop("_moved", None)
    _tidy(data)
    reach = _old_reach(data["peers"])
    pol = data.get("policy") if isinstance(data.get("policy"), dict) else {}
    v = pol.get("v")
    data["policy"] = {
        **pol,
        "v": max(v, POLICY) if isinstance(v, int) else POLICY,
        "reach": reach,
    }
    out = {
        **data,
        # The old answers at their safest, for older code reading this file: a code it
        # hands out grants no more than running chats, and nobody admin for being first.
        "access": {**data["access"], "reach": reach, "level": "run", "managed": False},
    }
    path = _file()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def read() -> dict:
    """The whole state. Persists a freshly minted id so it never changes, and the
    move to per-device networks (_policy)."""
    with _lock:
        data = _load()
        if data.get("_new"):
            _save(data)
        elif data.pop("_moved", False):
            try:
                _save(data)
            except OSError as e:  # an unwritable folder: moved again at each read
                print(f"[nodes] can't save the devices' networks: {e}")
        return data


def _clean_access(a: dict) -> dict:
    out = dict(DEFAULT_ACCESS)
    if a.get("who") in WHO:
        out["who"] = a["who"]
    out["telegram"] = None if a.get("telegram") is None else bool(a.get("telegram"))
    try:
        port = int(a.get("port") or DEFAULT_PORT)
    except (TypeError, ValueError):
        port = DEFAULT_PORT
    out["port"] = port if 1024 <= port <= 65535 else DEFAULT_PORT
    return out


def telegram_off() -> bool:
    """The setup said no Telegram on this machine: no bot, no Mini App tunnel.
    Read at the bridge's start, before anything else is up: a nodes.json it can't
    read or write keeps the bot, as before nodes, instead of stopping the start."""
    try:
        return access().get("telegram") is False
    except Exception as e:  # noqa: BLE001 — never what stops the bridge starting
        print(f"[nodes] can't read the node settings: {e!r}")
        return False


@once.per_build
def node_id() -> str:
    return read()["id"]


def node_name() -> str:
    return read()["name"]


def clean_name(name: object) -> str:
    return " ".join(str(name or "").split())[:40]


def set_name(name: str) -> str:
    name = clean_name(name)
    if not name:
        raise ValueError("a name is required")
    with _lock:
        data = _load()
        data["name"] = name
        _save(data)
    return name


def access() -> dict:
    got = read()["access"]
    return {k: got[k] for k in DEFAULT_ACCESS}


def set_access(new: dict, by: "str | None" = None) -> dict:
    """Change the machine-wide answers (who, telegram, port). `by`: the paired
    device it came through, if any: a new port from there is undone unless it
    confirms (_arm)."""
    new = dict(new or {})
    if any(k in new for k in _OLD_ACCESS):
        raise ValueError("each device has its own network and access now")
    with _lock:
        data = _load()
        before = data["access"]
        merged = {**before, **{k: v for k, v in new.items() if k in DEFAULT_ACCESS}}
        data["access"] = _with_extras(before, _clean_access(merged))
        if data["access"]["port"] != before["port"]:
            if by:
                _arm(data, by, port=before["port"])
            else:
                _settled(data, port=True)
        _save(data)
        return {k: data["access"][k] for k in DEFAULT_ACCESS}


def reset_access() -> dict:
    """`mystical access reset`: closed to everyone, every pairing forgotten."""
    with _lock:
        data = _load()
        # The Telegram answer and the port stay, they are not about who gets in.
        old = data["access"]
        data["access"] = {
            **DEFAULT_ACCESS,
            "telegram": old.get("telegram"),
            "port": old["port"],
        }
        data["peers"] = []
        data.pop("pairing", None)
        data.pop("revert", None)
        _save(data)
        return dict(data["access"])


# ── certificate ──────────────────────────────────────────────────────────────


def cert_paths() -> "tuple[str, str]":
    d = cert_dir()
    return os.path.join(d, "node.crt"), os.path.join(d, "node.key")


def ensure_cert(run=subprocess.run) -> "tuple[str, str]":
    """This node's self-signed TLS certificate, made once with openssl.

    Under the state lock, flock included, and looked for again inside it:
    `mystical setup` makes it right after it saves a reach, which is when the
    running bridge's supervisor opens the port and makes it too. Two openssl
    runs on the same .tmp names could leave a key that isn't the certificate's,
    and then the port never opens and the fingerprint shown is another one."""
    crt, key = cert_paths()
    if os.path.exists(crt) and os.path.exists(key):
        return crt, key
    with _lock:
        if os.path.exists(crt) and os.path.exists(key):
            return crt, key
        return _make_cert(crt, key, run)


def _make_cert(crt: str, key: str, run) -> "tuple[str, str]":
    d = cert_dir()
    os.makedirs(d, mode=0o700, exist_ok=True)
    os.chmod(d, 0o700)
    tmp_key, tmp_crt = key + ".tmp", crt + ".tmp"
    tail = ["-days", "3650", "-subj", "/CN=mystical-node", "-out", tmp_crt]
    opts = dict(capture_output=True, text=True, timeout=30)
    r = run(
        ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt"]
        + ["ec_paramgen_curve:prime256v1", "-nodes", "-keyout", tmp_key]
        + tail,
        **opts,
    )
    if getattr(r, "returncode", 1) != 0:
        # macOS's /usr/bin/openssl is LibreSSL, and an older LibreSSL or OpenSSL 1.0
        # can't make an EC key inside `req` ("no parameters set"). The key first, with
        # ecparam, then the certificate on it: every openssl there is does both.
        first = (getattr(r, "stderr", "") or "").strip()
        r = run(
            ["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout"]
            + ["-out", tmp_key],
            **opts,
        )
        if getattr(r, "returncode", 1) == 0:
            r = run(["openssl", "req", "-new", "-x509", "-key", tmp_key] + tail, **opts)
        if getattr(r, "returncode", 1) != 0:
            raise RuntimeError(
                "openssl could not make the node certificate: "
                + ((getattr(r, "stderr", "") or "").strip() or first)[:300]
            )
    os.chmod(tmp_key, 0o600)
    os.replace(tmp_key, key)
    os.replace(tmp_crt, crt)
    return crt, key


def platform_warning(read_file=None, run=subprocess.run) -> "str | None":
    """What stops other devices reaching the node port on this kind of machine, said
    where the answer is set (Settings ▸ Nodes, `mystical setup`), or None.

    WSL: the bridge runs in a VM. Under WSL's default NAT networking, nothing on the
    local network or the tailnet reaches a port in it, and a `netsh portproxy` from
    Windows would make every connection come from the Windows host's own private
    address, which the source check takes for the local network whatever it really
    came from (Tailscale ones refused at "tailscale", anyone's let in at "lan").
    Mirrored networking keeps the real source address and shares Windows' own
    addresses, its Tailscale one too. `wslinfo --networking-mode` says which.

    macOS: its firewall while it doesn't let this Python in yet, and a MacBook's lid
    (_mac_firewall, _mac_lid), one paragraph each."""

    def _read(path: str) -> str:
        if read_file is not None:
            return read_file(path)
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                return f.read()
        except OSError:
            return ""

    if sys.platform == "darwin":
        said = [w for w in (_mac_firewall(run), _mac_lid(run)) if w]
        return "\n\n".join(said) or None
    if "microsoft" not in _read("/proc/sys/kernel/osrelease").lower():
        return None
    try:
        r = run(["wslinfo", "--networking-mode"], capture_output=True, text=True, timeout=5)
        mode = (getattr(r, "stdout", "") or "").strip().lower()
    except (OSError, subprocess.SubprocessError):
        mode = ""
    if mode == "mirrored":
        return (
            "This bridge runs in WSL with mirrored networking: Windows' firewall must "
            f"let TCP port {access()['port']} in (Hyper-V firewall: "
            "New-NetFirewallHyperVRule, or Windows Defender Firewall)."
        )
    return (
        "This bridge runs in WSL, whose default (NAT) networking lets no other device "
        "reach it. Set networkingMode=mirrored under [wsl2] in %UserProfile%\\.wslconfig, "
        "run `wsl --shutdown`, and let the port through Windows' firewall. Don't "
        "forward the port with netsh portproxy: every device would then look like this "
        "machine's own local network."
    )


_FW = "/usr/libexec/ApplicationFirewall/socketfilterfw"


def own_program() -> str:
    """The program the kernel runs as this process. Not sys.executable: a framework
    Python (Homebrew's, python.org's) starts as bin/python3.x, which re-executes
    Resources/Python.app/Contents/MacOS/Python, and argv[0] (what ps shows) can be
    anything."""
    try:
        import ctypes

        buf = ctypes.create_string_buffer(4096)  # PROC_PIDPATHINFO_MAXSIZE
        lib = ctypes.CDLL("/usr/lib/libproc.dylib")
        if lib.proc_pidpath(os.getpid(), buf, ctypes.sizeof(buf)) > 0:
            return buf.value.decode()
    except (OSError, AttributeError, UnicodeDecodeError):
        pass
    return os.path.realpath(sys.executable)


def firewall_app(program: str) -> str:
    """What macOS's firewall calls a program: its .app when it runs inside one."""
    cut = program.find(".app/Contents/MacOS/")
    return program[: cut + 4] if cut >= 0 else program


def _firewall_apps(text: str) -> "dict[str, bool]":
    """`socketfilterfw --listapps` as {path: allowed}. Each entry is "N : <path>",
    with "(Allow incoming connections)" or "(Block …)" on the line after it."""
    apps: "dict[str, bool]" = {}
    path = None
    for line in text.splitlines():
        if m := re.match(r"\s*\d+\s*:\s*(\S.*?)\s*$", line):
            path = m.group(1)
        elif path and "incoming connections" in line.lower():
            apps[os.path.realpath(path)] = "allow" in line.lower()
            path = None
    return apps


def _mac_firewall(run) -> "str | None":
    """macOS's application firewall, while it doesn't let this Python in. With it on,
    an unsigned or ad-hoc signed program's incoming connections wait on an Allow
    dialog, which on a Mac nobody sits at (a closed MacBook, a Mac mini) nobody
    answers; Homebrew's Python is ad-hoc signed. Says nothing once --listapps has it
    allowed, so the warning going away is the check that the fix took. A Homebrew
    update moves Python to a new Cellar path, and then it asks again."""

    def ask(*args) -> str:
        r = run([_FW, *args], capture_output=True, text=True, timeout=5)
        return getattr(r, "stdout", "") or ""

    try:
        state = ask("--getglobalstate").lower()
        m = re.search(r"state\s*=\s*(\d)", state)
        if not (int(m.group(1)) > 0 if m else "enabled" in state):
            return None
        if (m and m.group(1) == "2") or "enabled" in ask("--getblockall").lower():
            return (
                "macOS's firewall blocks every incoming connection: turn off "
                "Block all incoming connections (System Settings ▸ Network ▸ "
                "Firewall ▸ Options)."
            )
        listed = _firewall_apps(ask("--listapps"))
    except (OSError, subprocess.SubprocessError):
        return None
    app = firewall_app(os.path.realpath(own_program()))
    if listed.get(app):
        return None
    q = shlex.quote(app)
    fix = f"sudo {_FW} --unblockapp {q}"
    if app not in listed:
        fix = f"sudo {_FW} --add {q} && {fix}"
    return (
        "macOS's firewall doesn't let this bridge's Python take incoming connections "
        f"yet. In a terminal on this Mac: {fix} (or System Settings ▸ Network ▸ "
        "Firewall ▸ Options ▸ +, and pick that Python.app)."
    )


def _mac_lid(run) -> "str | None":
    """A MacBook sleeps when its lid closes, and a sleeping node answers no one. Two
    things keep it up closed: an external display on power (clamshell mode, which
    turns AppleClamshellCausesSleep off) or sleep turned off altogether (pmset
    disablesleep, root only). No sleep assertion does it, caffeinate's included:
    Apple's IOPMLib.h says the system still sleeps for lid close."""
    try:
        r = run(
            ["ioreg", "-r", "-d", "1", "-c", "IOPMrootDomain"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        root = getattr(r, "stdout", "") or ""
    except (OSError, subprocess.SubprocessError):
        return None
    if '"AppleClamshellCausesSleep" = Yes' not in root:
        return None
    if '"SleepDisabled" = Yes' in root:
        return None
    return (
        "Closing this MacBook's lid puts it to sleep, and a sleeping Mac answers no "
        "one. To keep it up with the lid closed, in a terminal on it: "
        "sudo pmset -a disablesleep 1. It then doesn't sleep at all, on battery in "
        "a bag too, until sudo pmset -a disablesleep 0. An external display on "
        "power keeps it up as well."
    )


def fingerprint_der(der: bytes) -> str:
    return hashlib.sha256(der).hexdigest()


def own_fingerprint() -> str:
    crt, _ = ensure_cert()
    with open(crt, encoding="ascii") as f:
        der = ssl.PEM_cert_to_DER_cert(f.read())
    return fingerprint_der(der)


def server_context() -> ssl.SSLContext:
    crt, key = ensure_cert()
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(crt, key)
    return ctx


def client_context() -> ssl.SSLContext:
    """No CA check: the certificate is self-signed and pinned by fingerprint,
    which the caller checks on the connected socket before sending anything."""
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


# ── pairing ──────────────────────────────────────────────────────────────────

_B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # 32 symbols, no 0/O/1/I


def new_code() -> str:
    raw = "".join(secrets.choice(_B32) for _ in range(16))
    return "-".join(raw[i : i + 4] for i in range(0, 16, 4))


def normalize_code(code: str) -> str:
    """Upper case, separators dropped. The alphabet has no 0/O/1/I, so a typo of
    one of those can't make a valid code: it stays a wrong one."""
    return "".join(ch for ch in str(code or "").upper() if ch.isalnum())


def grant(level: "str | None", manage: bool) -> str:
    """The level an answer stands for. Managing this Mystical is "admin", everything
    included; it is granted by its own yes, never by a level alone."""
    if manage:
        if level not in (None, "", "admin"):
            raise ValueError("a device that manages this Mystical can do everything here")
        return "admin"
    if level == "admin":
        raise ValueError("full access lets a device manage this Mystical: say so too")
    if level not in (None, "", "run", "work"):
        raise ValueError("unknown level")
    return level or "run"


def open_pairing(
    network: str,
    level: "str | None" = None,
    manage: bool = False,
    kind: str = "mine",
    now: "float | None" = None,
) -> dict:
    """An invitation: a fresh code, good for 10 minutes and one device, that pairs it
    with exactly this network and access. It replaces the one before.

    kind "guest" pairs someone else's device (a friend's laptop), only when the
    answer to "who can pair" allows it, and only to run chats, on this machine's
    logins."""
    if kind not in ("mine", "guest"):
        raise ValueError("kind is mine or guest")
    check_network(network)
    if network == "off":
        raise ValueError("choose how the device connects")
    level = grant(level, manage)
    if kind == "guest":
        if level != "run":
            raise ValueError("a guest's device runs chats and nothing more")
        if access()["who"] != "invited":
            raise PermissionError(
                "this machine pairs only your own devices (`mystical setup` changes that)"
            )
    address = digest = None
    if network == "cloudflare":
        from bridge import node_cloudflare

        # Before the lock: it asks the running tunnel for its hostname.
        address, digest = node_cloudflare.new_address()
    now = time.time() if now is None else now
    code = new_code()
    inv = {
        "id": secrets.token_hex(8),
        "code": normalize_code(code),
        "until": now + PAIR_WINDOW_S,
        "fails": 0,
        "kind": kind,
        "network": network,
        "level": level,
        **({"cf_route": digest} if digest else {}),
    }
    with _lock:
        data = _load()
        data["pairing"] = inv
        _save(data)
    out = {k: v for k, v in inv.items() if k not in ("fails", *_PRIVATE)}
    # The address is said this once: only its hash is kept.
    return {**out, "code": code, **({"address": address} if address else {})}


def close_pairing(invite: "str | None" = None) -> bool:
    """Withdraw the invitation: `invite` only that one, so a dialog left open can't
    withdraw the one that replaced its own."""
    with _lock:
        data = _load()
        p = data.get("pairing")
        if p is None or (invite and p.get("id") != invite):
            return False
        data.pop("pairing")
        _save(data)
        return True


def _live(p, now: float) -> bool:
    return (
        isinstance(p, dict)
        and float(p.get("until") or 0) >= now
        and int(p.get("fails") or 0) < PAIR_MAX_FAILS
    )


def pairing_state(route: "str | None" = None, now: "float | None" = None) -> "dict | None":
    """The open invitation; with `route`, only when it is for a network with that route."""
    p = read().get("pairing")
    if not _live(p, time.time() if now is None else now):
        return None
    if route is not None and not network_allows(p.get("network"), route):
        return None
    return p


def pairing_ended(now: "float | None" = None) -> "dict | None":
    """The last invitation when it ended with nobody paired: {id, why}, why "expired"
    or "locked" (five wrong codes)."""
    p = read().get("pairing")
    if not isinstance(p, dict) or _live(p, time.time() if now is None else now):
        return None
    locked = int(p.get("fails") or 0) >= PAIR_MAX_FAILS
    return {"id": p.get("id"), "why": "locked" if locked else "expired"}


def proof(code: str, role: str, fp: str, n_client: str, n_node: str) -> str:
    msg = "|".join([role, fp, n_client, n_node]).encode()
    return hmac.new(normalize_code(code).encode(), msg, hashlib.sha256).hexdigest()


_pending: "dict[str, dict]" = {}  # n_client -> {n_node, at, invite}
PENDING_MAX = 64  # hellos waiting for their finish: anyone on the network can send one


def pair_hello(n_client: str, route: str, now: "float | None" = None) -> dict:
    """Node side, step 1: answer a device's nonce with ours and our proof. `route`:
    how it really came in (node_peer), which has to be the invitation's."""
    now = time.time() if now is None else now
    p = pairing_state(None, now)
    if not p or not network_allows(p.get("network"), route):
        raise PermissionError("pairing is closed")
    if not isinstance(n_client, str) or not 16 <= len(n_client) <= 128:
        raise ValueError("bad nonce")
    n_node = secrets.token_hex(16)
    with _lock:
        for k in [k for k, v in _pending.items() if v["at"] < now - 120]:
            _pending.pop(k, None)
        while len(_pending) >= PENDING_MAX:
            # The oldest goes: a flood of hellos can't grow this without bound,
            # and a real device finishes within a second of its hello.
            _pending.pop(min(_pending, key=lambda k: _pending[k]["at"]), None)
        _pending[n_client] = {"n_node": n_node, "at": now, "invite": p.get("id")}
    fp = own_fingerprint()
    return {
        "nonce": n_node,
        "proof": proof(p["code"], "node", fp, n_client, n_node),
        "id": node_id(),
        "name": node_name(),
    }


def pair_finish(
    n_client: str,
    client_proof: str,
    device: dict,
    route: str,
    now: "float | None" = None,
) -> dict:
    """Node side, step 2: check the device's proof, remember it, hand it a secret."""
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        p = data.get("pairing")
        if not _live(p, now) or not network_allows(p.get("network"), route):
            raise PermissionError("pairing is closed")
        pend = _pending.pop(n_client, None)
        if not pend or pend.get("invite") != p.get("id"):
            raise PermissionError("say hello first")
        want = proof(p["code"], "device", own_fingerprint(), n_client, pend["n_node"])
        if not hmac.compare_digest(want, str(client_proof or "")):
            p["fails"] = int(p.get("fails", 0)) + 1
            _save(data)
            raise PermissionError("wrong code")
        dev_id = str((device or {}).get("id") or "")[:64]
        if not dev_id or not dev_id.isascii() or not dev_id.isalnum():
            raise ValueError("bad device id")
        dev_name = " ".join(str((device or {}).get("name") or "device").split())[:40]
        kind = "guest" if p.get("kind") == "guest" else "mine"
        before = next((x for x in data["peers"] if x.get("id") == dev_id), None)
        if kind == "guest" and before and before.get("kind") != "guest":
            # A guest code must not take over one of your own devices' pairing
            # (its id is all it would need): that device would lose its access.
            raise PermissionError("that device is already paired as one of yours")
        others = [x for x in data["peers"] if x.get("id") != dev_id]
        level = p.get("level")
        if level not in LEVELS or (kind == "guest" and level != "run"):
            raise PermissionError("this invitation grants something unknown here")
        secret = secrets.token_hex(32)
        data["peers"] = others
        data["peers"].append(
            {
                "id": dev_id,
                "name": dev_name,
                "network": p["network"],
                "level": level,
                "kind": kind,
                "secret": secret,
                **({"cf_route": p["cf_route"]} if p.get("cf_route") else {}),
                "invite": p.get("id"),
                "paired": now,
                "seen": now,
                "route": route,
            }
        )
        data.pop("pairing", None)
        _settled(data, peer=dev_id)
        _save(data)
    return {
        "secret": secret,
        "level": level,
        "network": p["network"],
        "id": data["id"],
        "name": data["name"],
    }


# ── peers (devices that paired with this node) ───────────────────────────────


def peers() -> "list[dict]":
    return [{k: v for k, v in p.items() if k not in _PRIVATE} for p in read()["peers"]]


def peer(dev_id: str) -> "dict | None":
    for p in read()["peers"]:
        if p.get("id") == dev_id:
            return dict(p)
    return None


def set_peer_access(
    dev_id: str,
    network: "str | None" = None,
    level: "str | None" = None,
    by: "str | None" = None,
    cf_route: "str | None" = None,
) -> bool:
    """Change one device's network, level or both; what isn't given stays, and no
    other device changes. `cf_route`: the hash of the address it gets with Cloudflare
    (node_cloudflare.allow makes both; given again, it replaces the one before). `by`: the paired device this came through, if any. A
    device that changes how it gets in itself has a minute to confirm it over the
    new network (_arm)."""
    if level is not None and level not in LEVELS:
        raise ValueError("unknown level")
    with _lock:
        data = _load()
        for p in data["peers"]:
            if p.get("id") != dev_id:
                continue
            if level is not None:
                if p.get("kind") == "guest" and level != "run":
                    raise ValueError("a guest's device runs chats and nothing more")
                p["level"] = level
            if network is not None:
                if by != dev_id:
                    # Even the one it has: picked here, it stays.
                    _settled(data, peer=dev_id)
                if network != p["network"]:
                    check_network(network)
                    if network == "cloudflare" and not cf_route:
                        raise ValueError("a device on Cloudflare needs an address of its own")
                    if by == dev_id:
                        _arm(data, by, peer=(dev_id, p["network"]))
                    p["network"] = network
                if cf_route and network == "cloudflare":
                    p["cf_route"] = cf_route
            _save(data)
            return True
    return False


def disable_all() -> int:
    """Turn every device's network off and withdraw the invitation. The pairings stay:
    each comes back by choosing its network again. Returns how many were on."""
    with _lock:
        data = _load()
        n = sum(p["network"] != "off" for p in data["peers"])
        for p in data["peers"]:
            p["network"] = "off"
        data.pop("pairing", None)
        data.pop("revert", None)
        _save(data)
        return n


def remove_peer(dev_id: str) -> bool:
    with _lock:
        data = _load()
        kept = [p for p in data["peers"] if p.get("id") != dev_id]
        if len(kept) == len(data["peers"]):
            return False
        data["peers"] = kept
        _settled(data, peer=dev_id)
        _save(data)
        return True


def touch_peer(dev_id: str, route: str = "", now: "float | None" = None) -> None:
    """When it was last here, and over what."""
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        for p in data["peers"]:
            if p.get("id") == dev_id and (
                now - float(p.get("seen") or 0) > 60 or (route and p.get("route") != route)
            ):
                p["seen"] = now
                if route:
                    p["route"] = route
                _save(data)
                return


def network_words(network) -> str:
    return NETWORK_WORDS.get(network, "a network this version doesn't know (nothing gets in)")


def continues_own_chats(p: "dict | None") -> bool:
    """Whether this device may carry on the chats this machine's owner has here, rather
    than only the ones it started itself (dashboard/server.py _via_owns enforces it):
    one of the owner's own devices, at admin. Neither its network nor what it calls
    itself has a part in it."""
    return bool(p) and p.get("kind") == "mine" and p.get("level") == "admin"


def level_allows(have: str, need: str) -> bool:
    try:
        return LEVELS.index(have) >= LEVELS.index(need)
    except ValueError:
        return False


# ── remotes (nodes this machine paired with) ─────────────────────────────────


def remotes(with_secret: bool = False) -> "list[dict]":
    out = []
    for r in read()["remotes"]:
        if not with_secret:
            r = {k: v for k, v in r.items() if k not in _PRIVATE}
            if isinstance(r.get("before"), dict):
                r["before"] = {k: v for k, v in r["before"].items() if k not in _PRIVATE}
        out.append(dict(r))
    return out


def remote(node: str) -> "dict | None":
    for r in read()["remotes"]:
        if r.get("id") == node:
            return dict(r)
    return None


def add_remote(entry: dict) -> dict:
    keep = ("id", "name", "host", "port", "transport", "fingerprint", "secret", "level")
    keep += ("network",)  # what that node allows this device, as it last said
    keep += ("cf_route",)  # the secret part of its Cloudflare address
    clean = {k: entry[k] for k in keep if entry.get(k) is not None}
    if not clean.get("id") or not clean.get("secret") or not clean.get("fingerprint"):
        raise ValueError("incomplete pairing")
    nid = str(clean["id"])
    # The id goes into URL paths (/local/nodes/<id>/api/) and project keys
    # (@<id>/<path>): the same shape a node mints (uuid hex), nothing else.
    if len(nid) > 64 or not nid.isalnum() or not nid.isascii():
        raise ValueError("the node gave an id that isn't one")
    if nid == node_id():
        raise ValueError("that's this machine")
    clean["paired"] = time.time()
    with _lock:
        data = _load()
        data["remotes"] = [r for r in data["remotes"] if r.get("id") != clean["id"]]
        data["remotes"].append(clean)
        _save(data)
    return {k: v for k, v in clean.items() if k not in _PRIVATE}


ENDPOINT = ("host", "port", "transport", "cf_route")


def update_remote(node: str, **fields) -> bool:
    """`before`: the endpoint to go back to, while the one here has never answered (None: it has)."""
    allowed = {"name", "level", "network", "addresses", "before", *ENDPOINT}
    with _lock:
        data = _load()
        for r in data["remotes"]:
            if r.get("id") == node:
                r.update({k: v for k, v in fields.items() if k in allowed})
                if r.get("transport") != "cloudflare":
                    r.pop("cf_route", None)
                if not r.get("before"):
                    r.pop("before", None)
                for p in data["peers"]:     # paired both ways: one machine, one name
                    if p.get("id") == node and fields.get("name"):
                        p["name"] = fields["name"]
                _save(data)
                return True
    return False


def remote_answered(node: str, at: dict) -> None:
    """The node answered at `at`: if that is still its endpoint, there is nothing to go back to."""
    with _lock:
        data = _load()
        for r in data["remotes"]:
            if r.get("id") == node and r.get("before") and all(r.get(k) == at.get(k) for k in ENDPOINT):
                r.pop("before")
                _save(data)


def remove_remote(node: str) -> bool:
    with _lock:
        data = _load()
        kept = [r for r in data["remotes"] if r.get("id") != node]
        if len(kept) == len(data["remotes"]):
            return False
        data["remotes"] = kept
        _save(data)
        return True


# ── request signing ──────────────────────────────────────────────────────────


def body_hash(body: bytes) -> str:
    return hashlib.sha256(body or b"").hexdigest()


def sign(secret: str, method: str, path: str, ts: str, nonce: str, body: bytes) -> str:
    msg = "\n".join([method.upper(), path, ts, nonce, body_hash(body)]).encode()
    return hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


def sign_headers(my_id: str, secret: str, method: str, path: str, body: bytes) -> dict:
    ts = str(int(time.time()))
    nonce = secrets.token_hex(12)
    return {
        "X-Node-Id": my_id,
        "X-Node-Ts": ts,
        "X-Node-Nonce": nonce,
        "X-Node-Sig": sign(secret, method, path, ts, nonce, body),
    }


_seen_nonces: "dict[str, float]" = {}


def fresh(ts: str, now: "float | None" = None) -> bool:
    """A request timestamp inside the signature window."""
    now = time.time() if now is None else now
    try:
        return abs(now - int(ts)) <= SIG_WINDOW_S
    except (TypeError, ValueError):
        return False


def verify(
    headers, method: str, path: str, body: bytes, now: "float | None" = None
) -> "dict | None":
    """The peer a signed request comes from, or None. Each nonce works once."""
    now = time.time() if now is None else now
    dev_id = headers.get("X-Node-Id") or ""
    ts = headers.get("X-Node-Ts") or ""
    nonce = headers.get("X-Node-Nonce") or ""
    sig = headers.get("X-Node-Sig") or ""
    if not (dev_id and ts and nonce and sig) or len(nonce) > 64:
        return None
    if not fresh(ts, now):
        return None
    p = peer(dev_id)
    if not p or not p.get("secret"):
        return None
    want = sign(p["secret"], method, path, ts, nonce, body)
    if not hmac.compare_digest(want, sig):
        return None
    key = dev_id + ":" + nonce
    with _lock:
        for k in [k for k, t in _seen_nonces.items() if t < now - 2 * SIG_WINDOW_S]:
            _seen_nonces.pop(k, None)
        if key in _seen_nonces:
            return None
        _seen_nonces[key] = now
    return p


# ── where a request may come from ────────────────────────────────────────────


def classify(addr: str) -> str:
    """'tailscale', 'lan', 'loopback' or 'public' for a source address.

    It says what the address is, not what path the packets took. Something between that
    puts its own address on them hides the path: a device coming through a Tailscale
    subnet router (which does that unless told not to) arrives from the router's local
    address and is "lan" here, as is anything behind another NAT, VPN or port forward on
    the local network. The other way, a carrier's 100.64/10 address reads "tailscale".
    The pairing's secret and the pinned certificate hold in every case."""
    try:
        ip = ipaddress.ip_address(addr.split("%")[0])
    except ValueError:
        return "public"
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_loopback:
        return "loopback"
    if ip in _TS_V4 or ip in _TS_V6:
        return "tailscale"
    if ip.is_private or ip.is_link_local:
        return "lan"
    return "public"


def cloudflare_ready() -> bool:
    """Whether Cloudflare is turned on here (bridge/node_cloudflare.py). Only for what
    this machine lets in: going to another one that way needs nothing turned on."""
    try:
        from bridge import node_cloudflare

        return node_cloudflare.settings()["on"]
    except Exception as e:  # noqa: BLE001 — what can't be read lets nothing in
        print(f"[nodes] cloudflare: {e!r}")
        return False


def cloudflare_route(digest: str, leaving: bool = False) -> "dict | None":
    """Whose address this is the hash of: {"invite": id} while that invitation is open,
    {"peer": id} while that device is on Cloudflare, else None. `leaving`: also a device
    that just moved itself away and has yet to confirm it."""
    data = read()

    def same(x) -> bool:
        have = x.get("cf_route")
        return isinstance(have, str) and hmac.compare_digest(have, digest)

    inv = data.get("pairing")
    if _live(inv, time.time()) and inv.get("network") == "cloudflare" and same(inv):
        return {"invite": inv.get("id")}
    for p in data["peers"]:
        if same(p) and (p["network"] == "cloudflare" or leaving):
            return {"peer": p.get("id")}
    return None


def check_network(network) -> None:
    """Whether a device may be given this network now, else ValueError."""
    if not isinstance(network, str) or network not in NETWORKS:
        raise ValueError("unknown network")
    if network == "cloudflare" and not cloudflare_ready():
        raise ValueError("turn on Cloudflare Tunnel for this machine first (Settings ▸ Nodes)")


def network_allows(network, route: "str | None") -> bool:
    """Whether a device on `network` may come in here over `route`."""
    return network_covers(network, route) and (route != "cloudflare" or cloudflare_ready())


def network_covers(network, route: "str | None") -> bool:
    """Whether `network` stands for `route`, on whatever machine said it."""
    return isinstance(network, str) and route in NETWORKS.get(network, ())


def route_open(route: "str | None", now: "float | None" = None) -> bool:
    """Whether anyone may come in over `route`: a paired device's network has it, or
    the open invitation's does. What isn't open gets no TLS handshake."""
    data = read()
    p = data.get("pairing")
    nets = [x["network"] for x in data["peers"]]
    if _live(p, time.time() if now is None else now):
        nets.append(p.get("network"))
    return any(network_allows(n, route) for n in nets)


def port_open() -> bool:
    """Whether the node port has anyone to open for."""
    return route_open("lan") or route_open("tailscale")


def own_addresses() -> "dict[str, str]":
    """This machine's address on each direct network it is on now, so a device moving
    from one to the other knows where to go: {"lan": ..., "tailscale": ...}."""
    out: "dict[str, str]" = {}
    for target in ("192.0.2.1", "100.100.100.100"):
        addr = _address_toward(target)
        if addr and (kind := classify(addr)) in ("lan", "tailscale"):
            out.setdefault(kind, addr)
    return out


def _address_toward(target: str) -> "str | None":
    """The address this machine would use to reach `target`, from the routing table: a
    UDP connect, which sends nothing."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect((target, 9))
        return s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()


# ── "always run on" per project ──────────────────────────────────────────────


def prefs() -> dict:
    p = read().get("prefs")
    return dict(p) if isinstance(p, dict) else {}


def set_pref(project: str, node: str, rel: "str | None" = None) -> None:
    """New chats in `project` run on `node` ("" = no preference, ask nothing)."""
    project = str(project or "")
    if not project:
        raise ValueError("a project is required")
    with _lock:
        data = _load()
        p = data.get("prefs") if isinstance(data.get("prefs"), dict) else {}
        if node:
            p[project] = {"node": node, "project": rel or project}
        else:
            p.pop(project, None)
        data["prefs"] = p
        _save(data)


# ── a device changing how it gets in itself, undone unless confirmed ─────


def _arm(data: dict, by: str, peer=None, port=None, seconds: int = 60) -> None:
    """Remember what to put back unless `by` confirms within the minute. A second
    change inside it keeps the first one's: the state to go back to is the last one
    the device was seen to reach."""
    r = data.get("revert") if isinstance(data.get("revert"), dict) else {"peers": {}}
    r.update(until=time.time() + seconds, by=by)
    if peer:
        r["peers"].setdefault(*peer)
    if port:
        r.setdefault("port", port)
    data["revert"] = r


def _settled(data: dict, peer: "str | None" = None, port: bool = False) -> None:
    """Someone else (the person at the machine, another device) changed it since, or
    the pairing is new or gone: a minute later there is nothing to put back."""
    r = data.get("revert")
    if not isinstance(r, dict):
        return
    if peer:
        r["peers"].pop(peer, None)
    if port:
        r.pop("port", None)
    if not r["peers"] and "port" not in r:
        data.pop("revert")


def pending_revert() -> "dict | None":
    r = read().get("revert")
    return dict(r) if isinstance(r, dict) else None


def confirm_revert(by: "str | None" = None) -> bool:
    """`by`: the device that confirms, which has to be the one that made the change;
    None is this machine."""
    with _lock:
        data = _load()
        r = data.get("revert")
        if not isinstance(r, dict) or (by and r.get("by") != by):
            return False
        data.pop("revert")
        _save(data)
        return True


def revert_due(now: "float | None" = None) -> "dict | None":
    """Undo the change if its minute is up. Returns what was put back, or None."""
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        r = data.get("revert")
        if not isinstance(r, dict) or float(r.get("until") or 0) > now:
            return None
        data.pop("revert")
        for p in data["peers"]:
            back = r["peers"].get(p.get("id"))
            if isinstance(back, str) and back in NETWORKS:
                p["network"] = back
        if "port" in r:
            back = _clean_access({**data["access"], "port": r["port"]})
            data["access"] = _with_extras(data["access"], back)
        _save(data)
        return r
