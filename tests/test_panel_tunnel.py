"""The Mini App panel takes the named tunnel (fixed hostname -> its Telegram link
survives restarts) and falls back to a quick one when none is configured.
Run: python tests/test_panel_tunnel.py"""
import os

from bridge import config, tunnel


class _FakeProc:
    def poll(self):
        return None  # "still running"


def _configure_named(monkeypatch, tmp_path):
    cred = tmp_path / "cred.json"
    cred.write_text("{}")
    monkeypatch.setattr(config, "PREVIEW_HOSTNAME", "panel.example.com")
    monkeypatch.setattr(config, "TUNNEL_ID", "abc")
    monkeypatch.setattr(config, "TUNNEL_CREDENTIALS_FILE", str(cred))


def test_panel_uses_named_tunnel_when_configured_and_falls_back_to_quick(monkeypatch, tmp_path):
    _configure_named(monkeypatch, tmp_path)

    def _no_quick(port):
        raise AssertionError("quick tunnel used despite named config")

    monkeypatch.setattr(tunnel, "open_quick_tunnel", _no_quick)
    monkeypatch.setattr(tunnel, "_spawn_named",
                        lambda port: (_FakeProc(), "https://panel.example.com"))

    _, url = tunnel.open_panel_tunnel(8787)
    assert url == "https://panel.example.com"
    # No named tunnel configured, or it fails to register -> quick tunnel, not nothing.
    monkeypatch.setattr(tunnel, "_spawn_named", lambda port: (None, "no-connection"))
    monkeypatch.setattr(tunnel, "open_quick_tunnel",
                        lambda port: (_FakeProc(), "https://demo.example-tunnel.com"))

    _, url = tunnel.open_panel_tunnel(8787)
    assert url == "https://demo.example-tunnel.com"


def _fake_client(tmp_path, monkeypatch, *lines, stay=False):
    """A stand-in tunnel client: records its argv, prints `lines`, then exits (or stays)."""
    argv = tmp_path / "argv"
    script = tmp_path / "cloudflared"
    body = "".join(f"echo '{l}'\n" for l in lines)
    script.write_text(f'#!/bin/sh\necho "$@" > {argv}\n{body}' + ("sleep 30\n" if stay else ""))
    script.chmod(0o755)
    monkeypatch.setattr(config, "CLOUDFLARED_BIN", str(script))
    return argv


def test_an_address_without_a_connection_is_not_handed_out(tmp_path, monkeypatch):
    """With UDP dropped the client prints its hostname but never registers (QUIC
    times out): publishing it put a dead address on Telegram's button (2026-12-10)."""
    _fake_client(tmp_path, monkeypatch,
                 "INF |  https://dead-end-host.trycloudflare.com  |",
                 'ERR Failed to dial a quic connection error="timeout"')
    assert tunnel.open_quick_tunnel(8787) == (None, None)


def test_a_registered_quick_tunnel_runs_over_http2(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "CLOUDFLARED_PROTOCOL", "http2")
    argv = _fake_client(tmp_path, monkeypatch,
                        "INF |  https://live-host.trycloudflare.com  |",
                        "INF Registered tunnel connection connIndex=0 protocol=http2", stay=True)
    proc, url = tunnel.open_quick_tunnel(8787)
    try:
        assert url == "https://live-host.trycloudflare.com"
        assert "--protocol http2" in argv.read_text(), "TCP: gets through where UDP is dropped"
    finally:
        proc.terminate()


# --- panellink: the phone's way back in after the address changes ------------

def _tg_log(monkeypatch, tmp_path):
    from bridge import panellink
    calls = []
    monkeypatch.setattr(panellink, "_STATE", str(tmp_path / "panel_link.json"))
    monkeypatch.setattr(config, "ALLOWED_CHAT_IDS", [42])
    monkeypatch.setattr(panellink, "panel_kb", lambda chat: {"inline_keyboard": [[
        {"text": "🛠 Open Panel", "web_app": {"url": "https://stale.example"}}]]})
    monkeypatch.setattr(panellink, "tg", lambda m, **kw: calls.append((m, kw)))
    n = iter(range(100, 200))
    monkeypatch.setattr(panellink, "send", lambda chat, text, kb=None, **kw: (
        calls.append(("send", {"chat": chat, "kb": kb, **kw})), {"message_id": next(n)})[1])
    return panellink, calls


def test_a_new_address_gets_one_fresh_button_and_the_old_one_goes(monkeypatch, tmp_path):
    """Telegram on the phone kept the old address on its menu button, and older
    messages' buttons pointed at a dead hostname (2026-12-11)."""
    panellink, calls = _tg_log(monkeypatch, tmp_path)
    panellink.announce("https://one.trycloudflare.com")
    (m, sent), = calls
    assert m == "send" and sent["silent"] is True
    assert sent["kb"]["inline_keyboard"][0][0]["web_app"]["url"] == "https://one.trycloudflare.com"
    calls.clear()
    panellink.announce("https://one.trycloudflare.com")
    assert calls == [], "the same address is announced once"
    panellink.announce("https://two.trycloudflare.com")
    assert calls[0] == ("deleteMessage", {"chat_id": 42, "message_id": 100})
    assert calls[1][1]["kb"]["inline_keyboard"][0][0]["web_app"]["url"] == "https://two.trycloudflare.com"


def test_a_dead_address_is_one_cloudflare_errors_or_nothing_answers(monkeypatch):
    from bridge import panellink
    for code, ok in ((200, True), (404, True), (530, False), (502, False), (None, False)):
        monkeypatch.setattr(panellink, "_get", lambda url, t, c=code: c)
        assert panellink.answers("https://x.trycloudflare.com") is ok, code


def _run_keep_tunnel(monkeypatch, outcomes):
    """Run the bridge's tunnel keeper against `outcomes` (one per reopen: a url or
    None for a failed open) and return the sleeps it took before each attempt."""
    import claude_telegram_bridge as entry
    from bridge import state
    monkeypatch.setattr(state, "miniapp_tunnel_proc", None)
    monkeypatch.setattr(state, "miniapp_url", None)
    monkeypatch.setattr(state, "shutting_down", False)
    left = list(outcomes)
    sleeps = []

    def _open(port):
        url = left.pop(0)
        if not left:
            state.shutting_down = True
        return (_FakeProc() if url else None), url

    def _sleep(s):
        sleeps.append(s)
        if url_up():   # healthy tunnel: let the next check find it gone again
            state.miniapp_tunnel_proc = None

    def url_up():
        return state.miniapp_tunnel_proc is not None

    monkeypatch.setattr(entry.tunnel, "open_panel_tunnel", _open)
    monkeypatch.setattr(entry.time, "sleep", _sleep)
    monkeypatch.setattr(entry.tghold, "_role", None)
    entry._keep_tunnel()
    return sleeps


def test_failed_tunnel_opens_back_off(monkeypatch):
    """Every failed quick-tunnel request counts against trycloudflare's rate limit,
    so retrying each minute kept the panel rate-limited (429) all day (2026-12-17).
    Failures in a row double the wait, up to a ceiling; a success resets it."""
    import claude_telegram_bridge as entry
    sleeps = _run_keep_tunnel(monkeypatch, [None] * 7 + ["https://a.trycloudflare.com", None])
    c, top = entry._TUNNEL_CHECK, entry._TUNNEL_BACKOFF_MAX
    assert sleeps[:8] == [min(c * 2 ** i, top) for i in range(8)]
    assert sleeps[8] == c, "a working tunnel goes back to the one-minute check"


# --- why it failed, and the Tailscale Funnel option (2026-12-18) -------------

def test_a_blocked_edge_port_is_named_not_a_missing_client(tmp_path, monkeypatch):
    """The old message asked whether the client was installed; the network was
    dropping Cloudflare's port 7844, directly and through the VPN."""
    _fake_client(tmp_path, monkeypatch,
                 "INF |  https://blocked-host.trycloudflare.com  |",
                 'ERR Unable to establish connection with Cloudflare edge error="TLS handshake '
                 'with edge error: read tcp 10.0.0.2:1->198.41.200.193:7844: i/o timeout"')
    assert tunnel.open_quick_tunnel(8787) == (None, None)
    assert "7844" in tunnel.last_failure and "tailscale" in tunnel.last_failure


def test_tailscale_carries_the_panel_only_when_chosen(monkeypatch):
    from bridge import funnel
    monkeypatch.setattr(funnel, "open_funnel", lambda port: (_FakeProc(), "https://mystical.tail1.ts.net"))
    monkeypatch.setattr(tunnel, "open_quick_tunnel", lambda port: (_FakeProc(), "https://q.trycloudflare.com"))
    monkeypatch.setattr(config, "TUNNEL_ID", "")
    monkeypatch.setattr(config, "MINIAPP_TUNNEL", "cloudflare")
    assert tunnel.open_panel_tunnel(8787)[1] == "https://q.trycloudflare.com", "Cloudflare stays the default"
    monkeypatch.setattr(config, "MINIAPP_TUNNEL", "tailscale")
    assert tunnel.open_panel_tunnel(8787)[1] == "https://mystical.tail1.ts.net"


def _tailscale(monkeypatch, state, funnel_out=(0, "Available on the internet")):
    from bridge import funnel
    monkeypatch.setattr(funnel, "_status", lambda: state)
    monkeypatch.setattr(funnel, "_ts", lambda *a, **kw: funnel_out)
    monkeypatch.setattr(funnel.time, "sleep", lambda s: None)
    return funnel


def test_funnel_gives_its_fixed_address(monkeypatch):
    funnel = _tailscale(monkeypatch, {"BackendState": "Running", "Self": {"DNSName": "mystical.tail1.ts.net."}})
    proc, url = funnel.open_funnel(8787)
    assert url == "https://mystical.tail1.ts.net" and proc.poll() is None and funnel.last_failure == ""


def test_funnel_waiting_on_a_sign_in_hands_out_the_link(monkeypatch):
    funnel = _tailscale(monkeypatch, {"BackendState": "NeedsLogin", "AuthURL": "https://login.tailscale.com/a/abc"})
    assert funnel.open_funnel(8787) == (None, None)
    assert "https://login.tailscale.com/a/abc" in funnel.last_failure


def test_funnel_not_enabled_hands_out_the_link(monkeypatch):
    funnel = _tailscale(monkeypatch, {"BackendState": "Running", "Self": {"DNSName": "m.t.ts.net."}},
                        (0, "Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n"
                            "         https://login.tailscale.com/f/funnel?node=n1\n"))
    assert funnel.open_funnel(8787) == (None, None)
    assert "https://login.tailscale.com/f/funnel?node=n1" in funnel.last_failure


def test_funnel_without_tailscale_installed_says_how(monkeypatch, tmp_path):
    funnel = _tailscale(monkeypatch, None)
    monkeypatch.setattr(funnel, "STATE_DIR", str(tmp_path))
    monkeypatch.setattr(config, "TAILSCALED_BIN", str(tmp_path / "no-such-tailscaled"))
    assert funnel.open_funnel(8787) == (None, None)
    assert "brew install tailscale" in funnel.last_failure


def test_an_outage_is_told_once_and_cleared_when_the_panel_is_back(monkeypatch, tmp_path):
    panellink, calls = _tg_log(monkeypatch, tmp_path)
    bell = []
    monkeypatch.setattr(panellink.notices, "emit", lambda kind, subj, **kw: bell.append((kind, kw["body"])))
    panellink.announce("https://mystical.tail1.ts.net")
    calls.clear()
    panellink.down("Enable Funnel once.", tell=True)
    panellink.down("Enable Funnel once.", tell=True)
    sends = [c for c in calls if c[0] == "send"]
    assert len(sends) == 1 and sends[0][1]["silent"] is True, "once per reason, no sound"
    assert bell == [("panel_down", "Enable Funnel once.")]
    down_id = 101
    calls.clear()
    panellink.announce("https://mystical.tail1.ts.net")   # same address, back after the outage
    assert ("deleteMessage", {"chat_id": 42, "message_id": down_id}) in calls
    assert [c for c in calls if c[0] == "send"], "the Open Panel button comes back"


if __name__ == "__main__":
    import subprocess
    raise SystemExit(subprocess.call(["pytest", "-q", os.path.abspath(__file__)]))
