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


if __name__ == "__main__":
    import subprocess
    raise SystemExit(subprocess.call(["pytest", "-q", os.path.abspath(__file__)]))
