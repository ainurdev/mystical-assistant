"""The public tunnel for the Mini App panel.

The *named* tunnel when one is configured, so the panel keeps one fixed hostname
(https://config.PREVIEW_HOSTNAME — the name is historical; it fronts the panel,
not a preview) across restarts and the link in Telegram never rots. Otherwise a
quick tunnel, whose hostname is minted fresh on every run. Spawned with
open_panel_tunnel() and owned by the caller. With MINIAPP_TUNNEL=tailscale, for a
network that blocks Cloudflare's port, Tailscale Funnel instead (bridge/funnel.py).
`last_failure` says why the last attempt failed, so nobody is sent looking for a
missing client when the network is the problem.
"""

import os
import re
import subprocess
import threading
import time

from bridge import config, funnel

_TRYCF_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
_REGISTERED_RE = re.compile(r"Registered tunnel connection")
# The client's own words when the network drops its edge port (7844): its pre-check
# table, or a handshake that times out on every edge (2026-12-18, behind a VPN).
_BLOCKED_RE = re.compile(r"Allow outbound (TCP|QUIC traffic) on port 7844|TLS handshake with edge error"
                         r"|failed to dial to edge")
_BLOCKED = ("This network blocks Cloudflare's tunnel port (7844), directly or through its VPN. "
            "Try another VPN server, or set MINI APP TUNNEL to tailscale (System ▸ Servers) and press ⟳.")

# Why the panel's last tunnel attempt failed, in words for the log, the bell and the chat.
last_failure = ""
# After the connector registers, the edge needs a moment to propagate the route
# for the hostname (a cold route otherwise returns 1033 on the first request).
_EDGE_SETTLE = 5.0


def _cf_env() -> dict:
    """The environment the tunnel client should run with: ours, minus every TUNNEL_*.

    run.sh exports the whole .env, and the tunnel client reads TUNNEL_* env vars as CLI
    flags — so our TUNNEL_ID/TUNNEL_NAME arrive as `--id`/`--name` and turn a
    quick tunnel into a named-tunnel run that fails on a missing origin cert.
    Both spawners pass their tunnel's identity explicitly (--url / --config), so
    nothing here needs them.
    """
    return {k: v for k, v in os.environ.items() if not k.startswith("TUNNEL_")}


def _protocol() -> list:
    """The client's --protocol flag (config.CLOUDFLARED_PROTOCOL), none for its own default."""
    p = config.CLOUDFLARED_PROTOCOL
    return ["--protocol", p] if p and p != "auto" else []


def _spawn_tunnel(port: int):
    """Start the tunnel client, return (proc, url) or (None, None) on failure.

    A daemon watch thread scans stdout for the URL and then keeps draining the
    pipe for the process's lifetime, so the caller need not drain it.
    """
    try:
        proc = subprocess.Popen(
            [config.CLOUDFLARED_BIN, "tunnel", *_protocol(), "--url", f"http://localhost:{port}"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
            env=_cf_env())
    except FileNotFoundError:
        _fail("cloudflared isn't installed on this machine: `brew install cloudflared`, then press ⟳.")
        return None, None
    # A reader thread scans for the URL and keeps draining the pipe; we bound the
    # wait with an Event (mirrors _spawn_named). A blocking readline() here would
    # ignore the deadline until the client prints, so a silent or hung client
    # would wedge startup instead of falling through.
    # Ready means both: the client printed its hostname AND registered a connection
    # to the edge. The hostname comes first, from an HTTPS call; with the edge
    # unreachable (UDP dropped, QUIC) it still comes, and handing it out put a dead
    # address on Telegram's panel button (2026-12-10).
    found = {"url": None, "up": False, "blocked": False}
    ready = threading.Event()

    def _watch():
        assert proc.stdout is not None
        for line in proc.stdout:
            if not ready.is_set():
                if m := _TRYCF_RE.search(line):
                    found["url"] = found["url"] or m.group(0)
                if _REGISTERED_RE.search(line):
                    found["up"] = True
                if _BLOCKED_RE.search(line):
                    found["blocked"] = True
                if found["url"] and found["up"]:
                    ready.set()
        ready.set()   # stdout closed (process exited) before it was up — unblock

    threading.Thread(target=_watch, daemon=True).start()
    ready.wait(timeout=45)
    url = found["url"]
    if not (url and found["up"]) or proc.poll() is not None:
        proc.terminate()
        _fail(_BLOCKED if found["blocked"] else
              "Cloudflare's tunnel didn't come up within 45 seconds. Is this machine online?")
        return None, None
    return proc, url


def _fail(why: str) -> None:
    global last_failure
    last_failure = why


def open_quick_tunnel(port: int):
    """Start a standalone quick tunnel and return (proc, url). Caller owns the proc.
    _spawn_tunnel's watch thread already drains stdout, so nothing to do here."""
    return _spawn_tunnel(port)


def open_panel_tunnel(port: int):
    """Tunnel for the Mini App panel — named when configured, else quick.

    A quick tunnel mints a new hostname every run, which silently kills the panel
    link already baked into Telegram's menu button and every "Open Panel" button
    in past messages. The named tunnel's hostname is fixed, so those keep working.
    """
    global last_failure
    last_failure = ""
    if config.MINIAPP_TUNNEL == "tailscale":
        proc, url = funnel.open_funnel(port)
        last_failure = funnel.last_failure
        return proc, url
    if _named_configured():
        proc, info = _spawn_named(port)
        if proc:
            return proc, info
    return open_quick_tunnel(port)


def _write_config(port: int) -> str:
    """Write the tunnel client's ingress config pointing PREVIEW_HOSTNAME at `port`."""
    cfg = config.TUNNEL_CONFIG_FILE
    os.makedirs(os.path.dirname(cfg), exist_ok=True)
    try:
        # Nodes through this same tunnel, when that is how they are set up: one rule for
        # one path, first, and "" otherwise.
        from bridge import node_cloudflare
        nodes = node_cloudflare.shared_rules()
    except Exception as e:  # noqa: BLE001 — never what stops the panel
        print(f"[nodes] cloudflare: {e!r}")
        nodes = ""
    with open(cfg, "w") as f:
        f.write(
            f"tunnel: {config.TUNNEL_ID}\n"
            f"credentials-file: {config.TUNNEL_CREDENTIALS_FILE}\n"
            f"ingress:\n{nodes}"
            f"  - hostname: {config.PREVIEW_HOSTNAME}\n"
            f"    service: http://localhost:{port}\n"
            "  - service: http_status:404\n")
    return cfg


def _spawn_named(port: int):
    """Run the named tunnel for `port`. Return (proc, url) once the connector has
    registered and the edge route has settled, else (None, reason) where reason is
    'missing-bin' or 'no-connection'.

    A watch thread scans stdout for the first 'Registered tunnel connection' line
    (the connector is up) and then keeps draining the pipe (so it never blocks). The
    public URL is the fixed PREVIEW_HOSTNAME; after readiness we wait _EDGE_SETTLE
    for the edge route to propagate before handing the URL back."""
    cfg = _write_config(port)
    try:
        proc = subprocess.Popen(
            [config.CLOUDFLARED_BIN, "tunnel", *_protocol(), "--config", cfg, "run"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
            env=_cf_env())
    except FileNotFoundError:
        return None, "missing-bin"

    ready = threading.Event()

    def _watch():
        assert proc.stdout is not None
        for line in proc.stdout:
            if _REGISTERED_RE.search(line):
                ready.set()
                break
        for _ in proc.stdout:  # keep draining so the pipe never fills
            pass

    threading.Thread(target=_watch, daemon=True).start()
    if not ready.wait(timeout=30):
        proc.terminate()
        return None, "no-connection"
    time.sleep(_EDGE_SETTLE)
    return proc, f"https://{config.PREVIEW_HOSTNAME}"


def _named_configured() -> bool:
    """A stable named tunnel is usable only if the hostname, id, and local
    credentials file are all present. Otherwise the panel gets a quick tunnel."""
    return bool(config.TUNNEL_ID and config.PREVIEW_HOSTNAME
                and os.path.isfile(config.TUNNEL_CREDENTIALS_FILE))
