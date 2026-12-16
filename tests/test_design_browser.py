"""The design browser (bridge/design_browser.py): keys, storage names, the socket's rules, the
frame queue, mode fallback, and a real streamed Chromium when one is installed."""
import functools
import http.server
import json
import os
import threading
import time

import pytest

from bridge import config, design_browser as db


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "state" / "bridge.db"))
    monkeypatch.setattr(config, "DESIGN_BROWSER", "stream", raising=False)
    monkeypatch.setattr(db, "_views", {})
    monkeypatch.setattr(db, "_engines", {})
    monkeypatch.setattr(db, "_pending_native_clear", set())
    yield
    db.shutdown()


class Sock:
    def __init__(self):
        self.sent = []

    def sendall(self, b):
        self.sent.append(b)


# ---- pure parts ---------------------------------------------------------------------------

def test_keys_and_combos_become_cdp_events():
    down, up = db.key_events("Enter")
    assert down == {"type": "keyDown", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "modifiers": 0, "text": "\r"}
    assert up["type"] == "keyUp"
    down, _ = db.key_events("Control+a")
    assert down["modifiers"] == 2 and "text" not in down and down["commands"] == ["selectAll"]
    assert db.key_events("Shift+A")[0]["text"] == "A"
    assert db.key_events("F5")[0]["windowsVirtualKeyCode"] == 116
    with pytest.raises(db.Refused):
        db.key_events("Hyper+x")
    with pytest.raises(db.Refused):
        db.key_events("Blorp")


def test_editing_shortcuts_name_their_command():
    assert db.commands("z", 2) == ["undo"]
    assert db.commands("z", 2 | 8) == ["redo"]
    assert db.commands("v", 4) == ["paste"]
    assert db.commands("a", 0) == [] and db.commands("a", 1 | 2) == [] and db.commands("q", 2) == []


def test_storage_is_per_project_and_stable(tmp_path):
    a, b = tmp_path / "one", tmp_path / "two"
    a.mkdir()
    b.mkdir()
    assert db.profile_id(str(a)) == db.profile_id(str(a)) != db.profile_id(str(b))
    assert db.profile_id(str(a)).startswith("p-")
    d = db.stream_dir(str(a))
    assert d.startswith(os.path.join(str(tmp_path / "state"), "design-browser")) and "one-" in os.path.basename(d)


def test_design_tools_wait_for_the_document():
    assert db.later("") == ""
    w = db.later("go()")
    assert "go()" in w and "DOMContentLoaded" in w


def test_addresses_are_normalized():
    assert db.normalize("localhost:5173") == "http://localhost:5173"
    assert db.normalize("example.com/x") == "https://example.com/x"
    assert db.normalize("") == "about:blank"
    with pytest.raises(db.Refused):
        db.normalize("ftp://x")


# ---- the socket's rules ---------------------------------------------------------------------

def test_a_busy_socket_keeps_only_the_newest_frame(tmp_path):
    v = db.view("s", str(tmp_path))
    s = db.Sub(Sock(), v)
    s.lock.acquire()                      # someone else is mid-send
    assert s.send(b"one", binary=True, drop=True) is False
    assert s.send(b"two", binary=True, drop=True) is False
    s.lock.release()
    assert s.send({"t": "x"})            # the next sender flushes what waited: the newest only
    sent = b"".join(s.sock.sent)
    assert b"two" in sent and b"one" not in sent and s.pending is None


def test_input_before_hello_opens_nothing(tmp_path, monkeypatch):
    v = db.view("s", str(tmp_path))
    s = db.Sub(Sock(), v)
    monkeypatch.setattr(db, "_stream_ready", lambda *a: pytest.fail("opened a tab before hello"))
    db.handle(v, s, {"t": "post", "m": {"t": "tool"}})
    db.handle(v, s, {"t": "mouse", "type": "down", "x": 1, "y": 1})


def test_a_browser_tab_streams_even_when_native_is_the_mode(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DESIGN_BROWSER", "native")
    v = db.view("s", str(tmp_path))
    tab, app = db.Sub(Sock(), v), db.Sub(Sock(), v)
    app.native = True
    assert tab.streams() and not app.streams()
    app.native, app.attached = True, True
    v.mode = "stream"
    assert not app.streams()             # attached natively: the native view is what it shows


def test_native_without_an_app_runs_streamed_and_says_so(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "StreamDriver", lambda v, url="": type("D", (), {"mode": "stream"})())
    v = db.view("s", str(tmp_path))
    d, note = db.driver_for(v, "native")
    assert d.mode == "stream" and "No desktop app" in note
    app = db.Sub(Sock(), v)
    app.native = app.attached = True
    v.subs.append(app)
    d, note = db.driver_for(v, "native")
    assert isinstance(d, db.NativeDriver) and not note


def test_native_orders_go_to_the_page_and_come_back(tmp_path):
    v = db.view("s", str(tmp_path))
    app = db.Sub(Sock(), v)

    def answer():
        for _ in range(100):
            if app.orders:
                oid = next(iter(app.orders))
                db.handle(v, app, {"t": "result", "id": oid, "result": "{\"ok\": {\"url\": \"http://x/\"}}"})
                return
            time.sleep(0.01)
    threading.Thread(target=answer).start()
    d = db.NativeDriver(v, app)
    assert d.helper("state") == {"url": "http://x/"}
    order = json.loads(app.sock.sent[0][2 + 2:] if app.sock.sent[0][1] == 126 else app.sock.sent[0][2:])
    assert order["t"] == "order" and order["op"] == "eval"


def test_the_route_switches_mode_and_refuses_a_bad_one(tmp_path):
    root = str(tmp_path)
    st, code = db.route("s", root, {"op": "state"})
    assert code == 200 and st["mode"] == "stream" and st["profile"] == db.profile_id(root)
    assert db.route("s", root, {"op": "mode", "mode": "native"})[0]["mode"] == "native"
    with pytest.raises(db.Refused):
        db.route("s", root, {"op": "mode", "mode": "sideways"})
    assert db.route("s", root, {"op": "nope"})[1] == 400


def test_clearing_native_storage_waits_for_the_app(tmp_path):
    root = str(tmp_path)
    said = db.clear(root, "native")
    assert "next opens" in said and db.profile_id(root) in db._pending_native_clear


def test_an_unknown_action_is_refused(tmp_path):
    with pytest.raises(db.Refused):
        db.act("s", str(tmp_path), {"action": "dance"})


# ---- a real streamed browser ------------------------------------------------------------------

PAGE = b"""<!doctype html><title>T</title><h1>Hello</h1>
<form onsubmit="event.preventDefault();document.getElementById('out').textContent='sent '+document.getElementById('n').value;localStorage.setItem('k','v')">
<label for=n>Name</label><input id=n><button>Go</button></form><p id=out></p><a href="/two">Second</a>"""


def test_the_streamed_browser_drives_a_page_and_keeps_its_storage(tmp_path, one_browser):
    from bridge import site_browser
    if not site_browser.chromium():
        pytest.skip("no Chromium installed")

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = PAGE if self.path == "/" else b"<title>Two</title><p>second</p><script>console.error('boom')</script>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url, root = f"http://127.0.0.1:{srv.server_port}/", str(tmp_path)
    try:
        got = db.act("s", root, {"action": "open", "url": url})
        assert '[e1] textbox "Name"' in got["text"]
        got = db.act("s", root, {"action": "type", "target": "Name", "text": "Ada", "submit": True})
        assert "sent Ada" in got["text"]
        assert db.act("s", root, {"action": "eval", "js": "localStorage.getItem('k')"})["text"] == '"v"'
        got = db.act("s", root, {"action": "click", "target": "text=Second", "screenshot": True})
        assert got["url"].endswith("/two") and got["image"][:4] == b"\x89PNG"
        assert "boom" in db.act("s", root, {"action": "console"})["text"]
        db.shutdown()                    # the browser goes; the profile stays
        db.act("s", root, {"action": "open", "url": url})
        assert db.act("s", root, {"action": "eval", "js": "localStorage.getItem('k')"})["text"] == '"v"'
        db.act("s", root, {"action": "clear_storage", "mode": "stream"})
        db.act("s", root, {"action": "open", "url": url})
        assert db.act("s", root, {"action": "eval", "js": "localStorage.getItem('k')"})["text"] == "null"
    finally:
        srv.shutdown()
