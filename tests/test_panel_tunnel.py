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


def test_panel_uses_named_tunnel_when_configured(monkeypatch, tmp_path):
    _configure_named(monkeypatch, tmp_path)

    def _no_quick(port):
        raise AssertionError("quick tunnel used despite named config")

    monkeypatch.setattr(tunnel, "open_quick_tunnel", _no_quick)
    monkeypatch.setattr(tunnel, "_spawn_named",
                        lambda port: (_FakeProc(), "https://panel.example.com"))

    _, url = tunnel.open_panel_tunnel(8787)
    assert url == "https://panel.example.com"


def test_panel_falls_back_to_quick(monkeypatch, tmp_path):
    """No named tunnel configured, or it fails to register -> quick tunnel, not nothing."""
    _configure_named(monkeypatch, tmp_path)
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
    monkeypatch.setattr(panellink, "send", lambda chat, text, kb, **kw: (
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


if __name__ == "__main__":
    import subprocess
    raise SystemExit(subprocess.call(["pytest", "-q", os.path.abspath(__file__)]))
