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
  - `peers`: devices that paired *with this node*, each with the access level
    this node granted it and the secret its requests are signed with.
  - `remotes`: nodes *this machine* paired with, each with its address, the
    pinned certificate fingerprint and the secret.

Access (the setup questionnaire's answers, bridge/node_setup.py). Every default
is the safest answer, so a node nobody set up is unreachable:
  - reach: "off" | "lan" | "tailscale" | "both". Off opens no port.
  - who: "mine" (only your own devices) | "invited" (people you give a code to).
  - level: what a newly paired device may do, "run" < "work" < "admin".
      run   - start turns, read their events, answer their cards, list projects.
      work  - run + files, git, terminals, dev servers of the projects.
      admin - everything, settings and accounts included.
  - managed: this machine has no screen; the first device that pairs gets admin.
  - telegram: whether this node runs its own Telegram bot and Mini App tunnel.
    The questionnaire's default is no: the Mini App goes through a public tunnel,
    which would undo a local-network-only answer. None means never asked, and an
    install from before nodes keeps its bot (telegram_off()).

Pairing, in the window `mystical setup` or Settings ▸ Nodes opens (10 minutes):
the node shows a 16-character code (80 bits). The device that wants to pair
connects over TLS without knowing the certificate yet and reads its fingerprint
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

from bridge import config

LEVELS = ("run", "work", "admin")
REACH = ("off", "lan", "tailscale", "both")
WHO = ("mine", "invited")
DEFAULT_PORT = 8792
PAIR_WINDOW_S = 600
PAIR_MAX_FAILS = 5
SIG_WINDOW_S = 120

DEFAULT_ACCESS = {
    "reach": "off",
    "who": "mine",
    "level": "run",
    "managed": False,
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
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("peers", [])
    data.setdefault("remotes", [])
    access = dict(DEFAULT_ACCESS)
    raw = data.get("access")
    if isinstance(raw, dict):
        access.update({k: raw[k] for k in DEFAULT_ACCESS if k in raw})
    data["access"] = _clean_access(access)
    if not isinstance(data.get("id"), str) or not data["id"]:
        data["id"] = uuid.uuid4().hex
        data["_new"] = True
    data.setdefault("name", socket.gethostname().split(".")[0] or "mystical")
    return data


def _save(data: dict) -> None:
    data.pop("_new", None)
    path = _file()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def read() -> dict:
    """The whole state. Persists a freshly minted id so it never changes."""
    with _lock:
        data = _load()
        if data.get("_new"):
            _save(data)
        return data


def _clean_access(a: dict) -> dict:
    out = dict(DEFAULT_ACCESS)
    if a.get("reach") in REACH:
        out["reach"] = a["reach"]
    if a.get("who") in WHO:
        out["who"] = a["who"]
    if a.get("level") in LEVELS:
        out["level"] = a["level"]
    out["managed"] = bool(a.get("managed"))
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


def node_id() -> str:
    return read()["id"]


def node_name() -> str:
    return read()["name"]


def set_name(name: str) -> str:
    name = " ".join(str(name or "").split())[:40]
    if not name:
        raise ValueError("a name is required")
    with _lock:
        data = _load()
        data["name"] = name
        _save(data)
    return name


def access() -> dict:
    return dict(read()["access"])


def set_access(new: dict, keep_revert: bool = False) -> dict:
    """Change the access answers. A change made on this machine (its dashboard,
    `mystical setup`) drops a pending revert: the person at the machine just said
    what they want, and a minute later the revert would put back the state from
    before a change they may not even have seen. Only the node port's path
    (node_api, a change from another device) keeps it, and re-arms it."""
    with _lock:
        data = _load()
        merged = dict(data["access"])
        merged.update({k: v for k, v in (new or {}).items() if k in DEFAULT_ACCESS})
        data["access"] = _clean_access(merged)
        if not keep_revert:
            data.pop("revert", None)
        _save(data)
        return dict(data["access"])


def lid_mode() -> bool:
    """Settings ▸ Nodes' AWAKE WITH THE LID CLOSED (bridge/node_lid.py). Not an access
    answer: it changes nothing about who gets in, so a change from another device
    isn't undone after a minute (an asleep Mac couldn't undo it anyway)."""
    return bool(read().get("lid"))


def set_lid_mode(on: bool) -> bool:
    with _lock:
        data = _load()
        data["lid"] = bool(on)
        _save(data)
        return data["lid"]


def reset_access() -> dict:
    """`mystical access reset`: closed to everyone, every pairing forgotten."""
    with _lock:
        data = _load()
        # Closed, every answer back to its safe default; the Telegram answer and
        # the port stay, they are not about who gets in.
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
    while nothing keeps it up closed (_mac_firewall, _mac_lid), one paragraph each."""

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
    disablesleep). No sleep assertion does it, caffeinate's included: Apple's
    IOPMLib.h says the system still sleeps for lid close. Says nothing while
    AWAKE WITH THE LID CLOSED is on and set up (node_lid): that row says how it
    stands, plugged in or not."""
    from bridge import node_lid

    try:
        r = run(
            ["ioreg", "-r", "-d", "1", "-c", "IOPMrootDomain"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        root = node_lid.parse_root(getattr(r, "stdout", "") or "")
    except (OSError, subprocess.SubprocessError):
        return None
    if not root["lid_sleeps"] or root["sleep_off"]:
        return None
    if lid_mode() and node_lid.ready():
        return None
    return (
        "Closing this MacBook's lid puts it to sleep, and a sleeping Mac answers no "
        "one. AWAKE WITH THE LID CLOSED keeps it up while it's plugged in (Settings ▸ "
        "Nodes, or mystical lid on in a terminal on it); so does an external display "
        "on power."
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


def open_pairing(kind: str = "mine", now: "float | None" = None) -> dict:
    """Open the pairing window: a fresh code, valid for 10 minutes.

    kind "mine" pairs one of your own devices, at the access answer's level.
    kind "guest" pairs someone else's (a friend's laptop), only when the answer
    to "who can pair" allows it, and never above "run" whatever the level answer
    says: a guest runs chats on this machine's logins and does nothing else."""
    if kind not in ("mine", "guest"):
        raise ValueError("kind is mine or guest")
    if kind == "guest" and access()["who"] != "invited":
        raise PermissionError(
            "this machine pairs only your own devices (change who can pair first)"
        )
    now = time.time() if now is None else now
    code = new_code()
    with _lock:
        data = _load()
        data["pairing"] = {
            "code": normalize_code(code),
            "until": now + PAIR_WINDOW_S,
            "fails": 0,
            "kind": kind,
        }
        _save(data)
    return {"code": code, "until": now + PAIR_WINDOW_S, "kind": kind}


def close_pairing() -> None:
    with _lock:
        data = _load()
        if data.pop("pairing", None) is not None:
            _save(data)


def pairing_state(now: "float | None" = None) -> "dict | None":
    now = time.time() if now is None else now
    p = read().get("pairing")
    if (
        not isinstance(p, dict)
        or p.get("until", 0) < now
        or p.get("fails", 0) >= PAIR_MAX_FAILS
    ):
        return None
    return p


def proof(code: str, role: str, fp: str, n_client: str, n_node: str) -> str:
    msg = "|".join([role, fp, n_client, n_node]).encode()
    return hmac.new(normalize_code(code).encode(), msg, hashlib.sha256).hexdigest()


_pending: "dict[str, dict]" = {}  # n_client -> {n_node, at}
PENDING_MAX = 64  # hellos waiting for their finish: anyone on the network can send one


def pair_hello(n_client: str, now: "float | None" = None) -> dict:
    """Node side, step 1: answer a device's nonce with ours and our proof."""
    now = time.time() if now is None else now
    p = pairing_state(now)
    if not p:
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
        _pending[n_client] = {"n_node": n_node, "at": now}
    fp = own_fingerprint()
    return {
        "nonce": n_node,
        "proof": proof(p["code"], "node", fp, n_client, n_node),
        "id": node_id(),
        "name": node_name(),
    }


def pair_finish(
    n_client: str, client_proof: str, device: dict, now: "float | None" = None
) -> dict:
    """Node side, step 2: check the device's proof, remember it, hand it a secret."""
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        p = data.get("pairing")
        if (
            not isinstance(p, dict)
            or p.get("until", 0) < now
            or p.get("fails", 0) >= PAIR_MAX_FAILS
        ):
            raise PermissionError("pairing is closed")
        pend = _pending.pop(n_client, None)
        if not pend:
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
        acc = data["access"]
        kind = "guest" if p.get("kind") == "guest" else "mine"
        before = next((x for x in data["peers"] if x.get("id") == dev_id), None)
        if kind == "guest" and before and before.get("kind") != "guest":
            # A guest code must not take over one of your own devices' pairing
            # (its id is all it would need): that device would lose its access.
            raise PermissionError("that device is already paired as one of yours")
        others = [x for x in data["peers"] if x.get("id") != dev_id]
        level = acc["level"] if kind == "mine" else "run"
        # Managed: the first of your devices gets admin. Counted without the device
        # pairing now, so the admin device pairing again (reinstalled, or its
        # node entry removed) stays admin instead of dropping to the answer.
        if (
            kind == "mine"
            and acc.get("managed")
            and not any(x.get("level") == "admin" for x in others)
        ):
            level = "admin"
        secret = secrets.token_hex(32)
        data["peers"] = others
        data["peers"].append(
            {
                "id": dev_id,
                "name": dev_name,
                "level": level,
                "kind": kind,
                "secret": secret,
                "paired": now,
                "seen": now,
            }
        )
        data.pop("pairing", None)
        _save(data)
    return {"secret": secret, "level": level, "id": data["id"], "name": data["name"]}


# ── peers (devices that paired with this node) ───────────────────────────────


def peers() -> "list[dict]":
    return [{k: v for k, v in p.items() if k != "secret"} for p in read()["peers"]]


def peer(dev_id: str) -> "dict | None":
    for p in read()["peers"]:
        if p.get("id") == dev_id:
            return dict(p)
    return None


def set_peer_level(dev_id: str, level: str) -> bool:
    if level not in LEVELS:
        raise ValueError("unknown level")
    with _lock:
        data = _load()
        for p in data["peers"]:
            if p.get("id") == dev_id:
                if p.get("kind") == "guest" and level != "run":
                    raise ValueError("a guest's device runs chats and nothing more")
                p["level"] = level
                _save(data)
                return True
    return False


def remove_peer(dev_id: str) -> bool:
    with _lock:
        data = _load()
        kept = [p for p in data["peers"] if p.get("id") != dev_id]
        if len(kept) == len(data["peers"]):
            return False
        data["peers"] = kept
        _save(data)
        return True


def touch_peer(dev_id: str, now: "float | None" = None) -> None:
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        for p in data["peers"]:
            if p.get("id") == dev_id and now - float(p.get("seen") or 0) > 60:
                p["seen"] = now
                _save(data)
                return


def level_allows(have: str, need: str) -> bool:
    try:
        return LEVELS.index(have) >= LEVELS.index(need)
    except ValueError:
        return False


# ── remotes (nodes this machine paired with) ─────────────────────────────────


def remotes(with_secret: bool = False) -> "list[dict]":
    out = []
    for r in read()["remotes"]:
        out.append(
            dict(r) if with_secret else {k: v for k, v in r.items() if k != "secret"}
        )
    return out


def remote(node: str) -> "dict | None":
    for r in read()["remotes"]:
        if r.get("id") == node:
            return dict(r)
    return None


def add_remote(entry: dict) -> dict:
    keep = ("id", "name", "host", "port", "transport", "fingerprint", "secret", "level")
    clean = {k: entry[k] for k in keep if k in entry}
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
    return {k: v for k, v in clean.items() if k != "secret"}


def update_remote(node: str, **fields) -> bool:
    allowed = {"name", "host", "port", "transport", "level"}
    with _lock:
        data = _load()
        for r in data["remotes"]:
            if r.get("id") == node:
                r.update({k: v for k, v in fields.items() if k in allowed})
                _save(data)
                return True
    return False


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
    """'tailscale', 'lan', 'loopback' or 'public' for a source address."""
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


def source_allowed(addr: str, reach: "str | None" = None) -> bool:
    reach = reach or access()["reach"]
    kind = classify(addr)
    if reach == "off" or kind in ("public", "loopback"):
        return False
    if reach == "both":
        return kind in ("lan", "tailscale")
    return kind == reach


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


# ── an access change made from another device, undone unless confirmed ─────


def arm_revert(
    previous: dict, by: str, seconds: int = 60, now: "float | None" = None
) -> dict:
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        # A second change inside the window keeps the first one's "previous": the
        # state to go back to is the last one somebody could reach.
        old = data.get("revert") if isinstance(data.get("revert"), dict) else None
        data["revert"] = {
            "previous": (old or {}).get("previous") or previous,
            "until": now + seconds,
            "by": by,
        }
        _save(data)
        return dict(data["revert"])


def pending_revert() -> "dict | None":
    r = read().get("revert")
    return dict(r) if isinstance(r, dict) else None


def confirm_revert() -> bool:
    with _lock:
        data = _load()
        if data.pop("revert", None) is None:
            return False
        _save(data)
        return True


def revert_due(now: "float | None" = None) -> "dict | None":
    """Undo the change if its minute is up. Returns the access put back, or None."""
    now = time.time() if now is None else now
    with _lock:
        data = _load()
        r = data.get("revert")
        if not isinstance(r, dict) or float(r.get("until") or 0) > now:
            return None
        data.pop("revert", None)
        data["access"] = _clean_access(r.get("previous") or {})
        _save(data)
        return dict(data["access"])
