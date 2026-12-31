"""linux/window.py's pure half: where a navigation goes (the Mac app's
URLPolicy, with a click standing in for the frame WebKitGTK doesn't report),
and what it loads. The GTK half needs a display; this runs anywhere.
Run: python3 -m pytest tests/test_linux_window.py -q"""

import importlib.util
import os

import pytest

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location("linux_window", os.path.join(_ROOT, "linux", "window.py"))
W = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(W)


def test_decide():
    for url, new_window, gesture, where in [
        # the dashboard under any loopback name stays, the port has to match
        ("http://localhost:8790/?s=1", False, True, "view"),
        ("http://[::1]:8790/", False, True, "view"),
        # its hash URLs (a session, a Settings page) too
        ("http://127.0.0.1:8790/?skipboot#/s/abc", False, True, "view"),
        # a link out goes to the desktop's opener: the default browser
        ("https://github.com/a/b/pull/1", False, True, "browser"),
        ("mailto:a@b.c", False, True, "browser"),
        # nobody clicked: an iframe loading (the preview pane), a redirect
        ("https://xyz.trycloudflare.com/", False, False, "view"),
        # a click inside the preview pane's dev server stays in it
        ("http://localhost:5173/about", False, True, "view"),
        # a new window is never a second view, whatever it is
        ("http://localhost:8790/", True, True, "browser"),
        ("file:///etc/passwd", True, True, "ignore"),
        ("file:///etc/passwd", False, True, "ignore"),
        ("about:blank", False, False, "view"),
        ("about:blank", True, True, "ignore"),
        ("", False, True, "ignore"),
    ]:
        assert W.decide(url, 8790, new_window, gesture) == where, (url, new_window, gesture)


def test_only_the_dashboard_may_use_the_microphone_and_never_a_camera():
    for url, audio, video, ok in [
        ("http://localhost:8790/?skipboot#/s/abc", True, False, True),
        ("http://127.0.0.1:8790/", True, False, True),
        ("http://localhost:8790/", True, True, False),
        ("http://localhost:8790/", False, True, False),
        ("http://localhost:8790/", False, False, False),
        ("http://localhost:5173/", True, False, False),
        ("https://localhost:8790/", True, False, False),
        ("https://example.com/", True, False, False),
        ("about:blank", True, False, False),
        (None, True, False, False),
    ]:
        assert W.may_hear(url, 8790, audio, video) is ok, (url, audio, video)


def test_page_url_carries_the_token_and_a_session():
    assert W.page_url(8790, "/?token=abc") == "http://localhost:8790/?token=abc"
    assert W.page_url(8790, None) == "http://localhost:8790/"
    assert W.page_url(8790, "/?token=abc", "s 1") == "http://localhost:8790/?token=abc&s=s%201&skipboot"


# --- the design browser's native view ------------------------------------------
def test_profile_id_is_a_safe_directory_name():
    for raw, out in [("P-3F2A", "p-3f2a"), ("../../etc", "etc"), ("a b/c\\d.e", "a-b-c-d-e"),
                     (None, "default"), ("---", "default"), ("x" * 100, "x" * 64)]:
        assert W.profile_id(raw) == out, raw


def test_place_scales_css_px_by_the_dashboard_zoom():
    assert W.place({"x": 10, "y": 20, "w": 300, "h": 200}) == (10, 20, 300, 200)
    assert W.place({"x": 10, "y": 20, "w": 300, "h": 200}, 1.5) == (15, 30, 450, 300)
    assert W.place({"x": 10.4, "y": 0.6, "w": 99.5, "h": 1}, 1.0) == (10, 1, 100, 1)
    # never negative, never zero-sized; a zoom of 0 is treated as 1
    assert W.place({"x": -5, "y": -1, "w": 0, "h": -3}) == (0, 0, 1, 1)
    assert W.place({"x": 1, "y": 1, "w": 2, "h": 2}, 0) == (1, 1, 2, 2)
    # and it refuses what isn't a rect
    for rect in (None, {"x": 1}, {"x": "a", "y": 0, "w": 1, "h": 1},
                 {"x": float("nan"), "y": 0, "w": 1, "h": 1}):
        with pytest.raises(ValueError):
            W.place(rect)


def test_view_message_takes_an_object_or_its_json_and_says_why_it_refuses():
    m = {"op": "attach", "id": 1, "view": "v1", "profile": "p-1"}
    assert W.view_message(m) is m
    assert W.view_message('{"op":"hello","id":2}') == {"op": "hello", "id": 2}
    # clear names a profile, not a view
    assert W.view_message({"op": "clear", "id": 3, "profile": "p"})["op"] == "clear"
    for raw, why in [
        ("nope", "not JSON"),
        ("[1]", "not an object"),
        ({"id": 1}, "no op"),
        ({"op": "cdp", "id": 1, "view": "v"}, "unsupported here"),
        ({"op": "fly", "id": 1, "view": "v"}, "unknown op fly"),
        ({"op": "eval", "id": 1, "view": ""}, "no view"),
    ]:
        with pytest.raises(ValueError, match=why):
            W.view_message(raw)
    assert "cdp" not in W.VIEW_OPS and {"attach", "eval", "snapshot", "clear", "detach"} <= set(W.VIEW_OPS)


def test_page_messages_and_answers():
    assert W.page_message('{"a":1}') == {"a": 1}
    assert W.page_message("plain") == "plain"
    assert W.page_message({"a": 1}) == {"a": 1}
    js = W.to_page({"id": 1, "result": "</script> "})
    assert js.startswith("window.__mysticalView && window.__mysticalView(")
    assert '"id": 1' in js
