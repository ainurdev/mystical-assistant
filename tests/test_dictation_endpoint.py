"""The voice routes: what each answers, and who may ask through the node port."""
import json
import threading
import urllib.error
import urllib.request

import pytest

from bridge import config, dictation as d, node_peer, node_trust
from bridge.dashboard import server as dash
from tests.fake_elevenlabs import GOOD
from tests.test_dictation import fake, pcm  # noqa: F401


@pytest.fixture
def ask(fake, monkeypatch):  # noqa: F811
    srv = dash.ThreadingHTTPServer(("127.0.0.1", 0), dash.Handler)
    port = srv.server_address[1]
    monkeypatch.setattr(dash, "_HOSTS", {f"127.0.0.1:{port}"})
    monkeypatch.setattr(config, "DASH_TOKEN", "tok")
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def go(method, path, body=None, **headers):
        raw = body if isinstance(body, bytes) else None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{port}/local/dictation{path}", raw, method=method,
                                     headers={"X-Dash-Token": "tok", **headers})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                code, text = r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            code, text = e.code, e.read().decode()
        assert GOOD not in text
        return code, json.loads(text)
    yield go
    srv.shutdown()


def test_the_round_trip(ask, fake):  # noqa: F811
    assert ask("GET", "")[1]["key_set"] is True
    assert ask("POST", "/key", {"key": "short"})[1]["code"] == "bad_key"
    assert ask("POST", "", {"set": {"live": False}})[1]["settings"]["live"] is False
    code, out = ask("POST", "", {"set": {"voice_permissions": True}})
    assert (code, out["code"], out["setting"]) == (409, "confirm", "voice_permissions")
    r = ask("POST", "/start", {})[1]
    code, out = ask("POST", f"/transcribe?id={r['id']}", pcm(2))
    assert code == 200 and out["text"] == "Hello there." and out["usage"]["today"]["seconds"] == 2
    fake.says = ["Uh, allow."]
    for clean, text in (("", "Uh, allow."), ("&clean=1", "Allow.")):
        r = ask("POST", "/start", {"clean": bool(clean)})[1]
        assert ask("POST", f"/transcribe?id={r['id']}{clean}", pcm(2))[1]["text"] == text
    assert ask("POST", "/test", {})[1]["ok"] is True
    fake.fail = {"token": "bad_key"}
    assert ask("POST", "/test", {})[0] == 409
    assert ask("POST", "/key", {"key": None})[1]["key_set"] is False


def test_it_takes_the_dashboards_token(ask):
    for path in ("", "/start", "/key", "/transcribe?id=x"):
        assert ask("POST", path, {}, **{"X-Dash-Token": "wrong"})[0] == 401


@pytest.mark.parametrize("peer, may", [
    ({"kind": "mine", "level": "admin"}, True),
    ({"kind": "mine", "level": "work"}, False),
    ({"kind": "guest", "level": "admin"}, False),
])
def test_through_the_node_port(ask, monkeypatch, peer, may):
    monkeypatch.setattr(node_trust, "peer", lambda _id: {"id": "dev", "network": "both", **peer})
    via = {"X-Mystical-Via-Node": "dev"}
    code, got = ask("GET", "", **via)
    assert (code == 200) is may and "key_hint" not in got
    code, got = ask("POST", "/start", {}, **via)
    assert (code == 200) is may
    if may:
        assert ask("POST", "/finish", {"id": got["id"], "seconds": 0}, **via)[0] == 200
    # the key and every setting stay with this machine, whoever asks
    assert ask("GET", "/nodes", **via)[0] == 403
    for path, body in (("/key", {"key": "x" * 30}), ("/key", {"key": None}), ("/test", {}),
                       ("", {"set": {"auto_send": True}}),
                       ("", {"set": {"voice_permissions": True}, "confirm": ["voice_permissions"]})):
        assert ask("POST", path, body, **via)[0] == 403
    assert ask("GET", "/account", **via)[0] == 403
    assert d.state()["key_set"] and not d.settings()["voice_permissions"]


def test_the_lower_levels_dont_reach_it():
    for level in ("run", "work"):
        for method, sub in (("GET", "dictation"), ("POST", "dictation"), ("POST", "dictation/start"), ("POST", "dictation/key")):
            assert not node_peer.allowed(level, method, sub)
