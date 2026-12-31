"""The voice routes: what each answers, and who may ask through the node port."""
import json
import socket
import threading
import time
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
    go.port = port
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


def test_a_phone_names_its_chat_and_a_machine_says_how(ask, monkeypatch):
    from bridge import dictation_node as dn, store
    monkeypatch.setattr(node_trust, "peer", lambda _id: {"id": "dev", "network": "both", "kind": "mine", "level": "admin"})
    via = {"X-Mystical-Via-Node": "dev"}
    mine = store.create_session(config.DASH_CHAT_ID, "/p", origin="dashboard")["id"]
    far = store.create_session(config.DASH_CHAT_ID, "/p", origin="mirror:other")["id"]
    seen = []
    real = dn.start
    monkeypatch.setattr(dn, "start", lambda *a, **kw: seen.append((a, kw)) or real(*a, **kw))
    got = ask("POST", "/start", {"session": mine, "clean": True, "id": "b" * 32}, **via)[1]
    assert got["mode"] == "live" and got["id"] == "b" * 32 and seen == [((mine, True, False, True, "b" * 32), {"need": 0})]
    # One it already has whole, after its first start failed: always written out, let in by its length.
    whole = ask("POST", "/start", {"session": mine, "clean": True, "id": "c" * 32, "seconds": 25}, **via)[1]
    assert (whole["mode"], whole["max_seconds"], seen.pop()[1]) == ("batch", 26, {"need": 25})
    # Another machine's way of recording, no chat, and a chat that is another machine's: this key, one hop.
    for body in ({"session": mine, "as": {"live": False}}, {}, {"session": far}, {"session": "nope"}):
        assert ask("POST", "/start", body, **via)[0] == 200
    assert len(seen) == 1
    # One let in on another machine ends and is written out there.
    monkeypatch.setattr(dn, "finish", lambda rid, s, left: seen.append((rid, s)) or {})
    monkeypatch.setattr(dn, "transcribe", lambda rid, raw, clean: seen.append((rid, len(raw), clean)) or {"text": "There."})
    assert ask("POST", "/finish", {"id": "n1.abc", "seconds": 2}, **via)[0] == 200
    assert ask("POST", "/transcribe?id=n1.abc&clean=1", pcm(1), **via)[1]["text"] == "There."
    assert seen[1:] == [("n1.abc", 2), ("n1.abc", 32000, True)]


def test_the_page_goes_deaf_while_it_waits_and_asks_again(ask, fake):  # noqa: F811
    """The connection breaks after the sound is in and before the words are back: they are made, paid
    for and answered into nothing. The same recording sent again gets them, once paid."""
    ask("POST", "", {"set": {"live": False}})
    rid = ask("POST", "/start", {})[1]["id"]
    fake.fail = {"batch_wait": 0.3}
    with socket.create_connection(("127.0.0.1", ask.port), timeout=5) as s:
        s.sendall(f"POST /local/dictation/transcribe?id={rid} HTTP/1.1\r\nHost: 127.0.0.1:{ask.port}\r\nX-Dash-Token: tok\r\n"
                  f"Content-Length: {2 * d.BYTES_PER_S}\r\n\r\n".encode() + pcm(2))
        until = time.monotonic() + 10
        while not fake.batches and time.monotonic() < until:
            time.sleep(0.01)
    until = time.monotonic() + 10
    while (got := ask("POST", f"/transcribe?id={rid}", pcm(2)))[1].get("code") == "running" and time.monotonic() < until:
        time.sleep(0.05)
    assert (got[0], got[1].get("text"), len(fake.batches)) == (200, "Hello there.", 1), got
    # A page that opens meanwhile takes a sleeping one for gone, and reports it: the words stay for it.
    assert ask("POST", "/finish", {"id": rid, "seconds": 0, "left": True})[0] == 200
    assert ask("POST", f"/transcribe?id={rid}", pcm(2))[1]["text"] == "Hello there." and len(fake.batches) == 1
    assert ask("POST", "/finish", {"id": rid, "seconds": 0})[1]["usage"]["today"]["seconds"] == 2


def test_a_recording_cut_off_on_its_way_in_is_not_written_out(ask, fake):  # noqa: F811
    """Its words would be kept, and handed out for the whole one that is sent next."""
    ask("POST", "", {"set": {"live": False}})
    rid = ask("POST", "/start", {})[1]["id"]
    with socket.create_connection(("127.0.0.1", ask.port), timeout=5) as s:
        s.sendall(f"POST /local/dictation/transcribe?id={rid} HTTP/1.1\r\nHost: 127.0.0.1:{ask.port}\r\nX-Dash-Token: tok\r\n"
                  f"Content-Length: {10 * d.BYTES_PER_S}\r\n\r\n".encode() + pcm(2))
        s.shutdown(socket.SHUT_WR)
        got = b""
        while chunk := s.recv(65536):
            got += chunk
    assert b'"cut"' in got and not fake.batches
    assert ask("POST", f"/transcribe?id={rid}", pcm(10))[1]["seconds"] == 10


def test_a_recording_longer_than_what_is_left_is_refused_whole_until_the_limit_is_raised(ask, fake):  # noqa: F811
    ask("POST", "", {"set": {"daily_minutes": 1}})
    code, out = ask("POST", "/start", {"seconds": 75})
    assert (code, out["code"], out["limit"]) == (429, "limit", "daily") and "1:15 long, and only 1:00 of today's" in out["error"]
    ask("POST", "", {"set": {"daily_minutes": 2}})
    r = ask("POST", "/start", {"seconds": 75})[1]        # live is on, and it is written out all the same
    assert r["mode"] == "batch" and ask("POST", f"/transcribe?id={r['id']}", pcm(75.9))[1]["text"] == "Hello there."
    for bad in ("x", True, -1, [5]):
        assert ask("POST", "/start", {"seconds": bad})[0] == 400


def test_the_lower_levels_dont_reach_it():
    for level in ("run", "work"):
        for method, sub in (("GET", "dictation"), ("POST", "dictation"), ("POST", "dictation/start"), ("POST", "dictation/key")):
            assert not node_peer.allowed(level, method, sub)
