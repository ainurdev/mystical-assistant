"""The Mini App's tunnel through Tailscale Funnel, for networks Cloudflare can't reach.

Cloudflare stays the default (bridge/tunnel.py). Its tunnel client has to reach
Cloudflare on port 7844, and some networks block that port, both directly and
through the VPN the machine needs: on 2026-12-18 every Cloudflare edge timed out
on 7844 from the laptop, while port 443 got through. Funnel's client only needs
443. Its address, https://<TAILSCALE_HOSTNAME>.<tailnet>.ts.net, also stays the
same across restarts. Setting MINIAPP_TUNNEL=tailscale picks it; see
docs/adr/0001-mini-app-tunnel-over-443.md.

The bridge runs its own tailscaled in userspace mode, with its state and socket
under ~/.bridge_state/tailscale. Userspace mode needs no root and adds no second
VPN, so it runs beside one that holds the default route (Streisand here). A
tailscaled already answering on that socket is reused and left running: it may
be the one a restart left behind, or one you started by hand.

Two steps only you can take, once: signing in, and enabling Funnel for the
tailnet. Until each is done, open() fails with `last_failure` saying which step
and its link, and the keeper (claude_telegram_bridge._keep_tunnel) tries again
every minute.

Why not the Tailscale app? It is a Network Extension VPN, and macOS runs one of
those at a time, so it can't run beside Streisand.
"""

import json
import os
import subprocess
import time

from bridge import config

STATE_DIR = os.path.join(os.path.dirname(config.BRIDGE_DB), "tailscale")
SOCK = os.path.join(STATE_DIR, "tailscaled.sock")

# Why the last open() failed, in words for the log, the bell and the chat.
last_failure = ""
_up = None                     # a `tailscale up` waiting for you to sign in


def _ts(*args: str, timeout: float = 30) -> "tuple[int, str]":
    """Run the tailscale CLI against our daemon: (exit code, stdout + stderr).
    A timeout returns what it printed so far, code -1."""
    try:
        p = subprocess.run([config.TAILSCALE_BIN, f"--socket={SOCK}", *args],
                           capture_output=True, text=True, timeout=timeout)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except subprocess.TimeoutExpired as e:
        out = e.stdout or b""
        return -1, out.decode(errors="replace") if isinstance(out, bytes) else out
    except OSError as e:
        return -2, str(e)


def _status() -> "dict | None":
    """`tailscale status --json`, or None when nothing answers on the socket."""
    code, out = _ts("status", "--json", timeout=10)
    if code < 0:
        return None
    try:
        got = json.loads(out[out.find("{"):]) if "{" in out else None
    except ValueError:
        return None
    return got if isinstance(got, dict) and got.get("BackendState") else None


class Daemon:
    """The tailscaled the Mini App rides on, shaped like the Popen the keeper
    expects: poll() is None while it answers, terminate() stops it only when
    this bridge started it."""

    def __init__(self, proc: "subprocess.Popen | None"):
        self.proc = proc

    def poll(self):
        if self.proc is not None and self.proc.poll() is not None:
            return self.proc.returncode
        return None if _status() is not None else 1

    def terminate(self):
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()


def _start() -> "subprocess.Popen | None":
    """Start our userspace tailscaled; None if it isn't installed."""
    os.makedirs(STATE_DIR, exist_ok=True)
    try:
        with open(os.path.join(STATE_DIR, "tailscaled.log"), "a") as log:
            return subprocess.Popen(
                [config.TAILSCALED_BIN, "--tun=userspace-networking", f"--statedir={STATE_DIR}",
                 f"--socket={SOCK}", "--port=0"],
                stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        return None


def _settled(wait: float) -> "dict | None":
    """Status once the daemon is past starting up, waiting up to `wait` seconds."""
    end = time.time() + wait
    st = _status()
    while (st is None or st["BackendState"] in ("NoState", "Starting")) and time.time() < end:
        time.sleep(1)
        st = _status()
    return st


def _sign_in_link(st: dict) -> str:
    """The link that signs this machine in, asking the daemon for one if needed."""
    global _up
    if not st.get("AuthURL") and (_up is None or _up.poll() is not None):
        try:
            _up = subprocess.Popen([config.TAILSCALE_BIN, f"--socket={SOCK}", "up",
                                    f"--hostname={config.TAILSCALE_HOSTNAME}"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   stdin=subprocess.DEVNULL)
        except OSError:
            return ""
        for _ in range(10):
            time.sleep(1)
            if (now := _status()) and now.get("AuthURL"):
                return now["AuthURL"]
    return st.get("AuthURL") or ""


def open_funnel(port: int):
    """Publish localhost:`port` through Funnel: (Daemon, url), or (None, None)
    with `last_failure` set."""
    global last_failure
    last_failure = ""
    proc = None
    if _status() is None:
        proc = _start()
        if proc is None:
            last_failure = ("Tailscale isn't installed on this machine: `brew install tailscale`, "
                            "then press ⟳.")
            return None, None
    st = _settled(30)
    if st is None:
        if proc is not None:
            proc.terminate()
        last_failure = (f"Tailscale didn't start. Its log is {os.path.join(STATE_DIR, 'tailscaled.log')}.")
        return None, None
    if st["BackendState"] != "Running":
        link = _sign_in_link(st)
        last_failure = ("Sign this machine in to Tailscale once" + (f": {link}" if link else
                        ", with `tailscale --socket=" + SOCK + " up`.") + " The Mini App comes up a minute later.")
        return None, None
    code, out = _ts("funnel", "--bg", str(port), timeout=30)
    if code != 0 or "not enabled" in out:
        link = next((w for w in out.split() if w.startswith("https://login.tailscale.com/")), "")
        last_failure = ("Enable Funnel for your tailnet once" + (f": {link}" if link else
                        " in Tailscale's admin console.") + " The Mini App comes up a minute later.")
        return None, None
    name = ((st.get("Self") or {}).get("DNSName") or "").rstrip(".")
    if not name:
        last_failure = "Tailscale gave this machine no name yet."
        return None, None
    return Daemon(proc), f"https://{name}"
