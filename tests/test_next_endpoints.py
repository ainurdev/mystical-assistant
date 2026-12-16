"""HTTP surface for the AI switches and the next-up board (/local/aifeatures,
/local/next). Driven without sockets via Handler.__new__, like
tests/test_fallback_endpoints.py.
Run: python -m pytest tests/test_next_endpoints.py -v"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, config, nextup, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box: dict = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


@pytest.fixture(autouse=True)
def _isolate(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "bridge.db"))
    monkeypatch.setattr(aifeatures, "_cache", None)
    monkeypatch.setattr(nextup, "_path", lambda: str(tmp_path / "nextup.json"))
    yield
    monkeypatch.setattr(aifeatures, "_cache", None)


# --- AI switches -------------------------------------------------------------

def test_ai_switches_list_flip_and_refuse_an_unknown_feature():
    h, box = _handler()
    h._get_api("/local/aifeatures", {})
    keys = [f["key"] for f in box["obj"]["features"]]
    assert keys == [f["key"] for f in aifeatures.FEATURES]
    assert all("cost" in f and "hint" in f for f in box["obj"]["features"])
    # a POST flips a switch and answers with the new state
    h._post_api("/local/aifeatures", {"key": "nextup", "enabled": True})
    assert box["obj"]["ok"] is True
    assert aifeatures.enabled("nextup") is True
    on = [f for f in box["obj"]["features"] if f["key"] == "nextup"][0]
    assert on["enabled"] is True
    h._post_api("/local/aifeatures", {"key": "teleportation", "enabled": True})
    assert box["code"] == 400 and "error" in box["obj"]


# --- board -------------------------------------------------------------------

def test_get_serves_the_cache_spawns_nothing_and_passes_its_scope_through(monkeypatch):
    monkeypatch.setattr(nextup, "refresh", lambda chat: pytest.fail("GET refreshed"))
    h, box = _handler()
    h._get_api("/local/next", {})
    assert box["obj"]["items"] == [] and box["obj"]["enabled"] is False
    h._get_api("/local/next", {"kind": ["haruspicy"]})
    assert box["code"] == 400, "an unknown kind"
    seen = {}
    monkeypatch.setattr(nextup, "board",
                        lambda chat, project=None, kind="next":
                        seen.update(project=project, kind=kind) or {"items": []})
    h._get_api("/local/next", {"project": ["/x"], "kind": ["review"]})
    assert seen == {"project": "/x", "kind": "review"}, "project and kind pass through"
    assert box["code"] == 200


def test_post_kicks_off_a_refresh_without_blocking(monkeypatch):
    started: list = []
    monkeypatch.setattr(nextup, "refresh",
                        lambda chat, project=None, kind="next": started.append(chat))
    h, box = _handler()
    h._post_api("/local/next", {})
    for _ in range(50):                      # the refresh runs on its own thread
        if started:
            break
        __import__("time").sleep(0.02)
    assert box["obj"]["ok"] is True and started


# --- scoped board ------------------------------------------------------------

def test_post_refreshes_the_named_scope_and_refuses_an_unknown_kind(monkeypatch):
    seen = {}
    monkeypatch.setattr(nextup, "refresh",
                        lambda chat, project=None, kind="next":
                        seen.update(project=project, kind=kind))
    monkeypatch.setattr(dash, "Thread",
                        lambda target, args, daemon: type(
                            "T", (), {"start": lambda s: target(*args)})())
    h, box = _handler()
    h._post_api("/local/next", {"project": "/x", "kind": "polish"})
    assert seen == {"project": "/x", "kind": "polish"}
    assert box["obj"]["ok"] is True
    h._post_api("/local/next", {"kind": "haruspicy"})
    assert box["code"] == 400, "an unknown kind"


def test_dismiss_forwards_the_id_and_answers_with_the_board(monkeypatch):
    seen = []
    monkeypatch.setattr(nextup, "dismiss", lambda item_id: seen.append(item_id))
    h, box = _handler()
    h._post_api("/local/next/dismiss", {"id": "abc-next-0", "project": "/x"})
    assert seen == ["abc-next-0"]
    assert box["obj"]["ok"] is True
    h._post_api("/local/next/dismiss", {})
    assert box["code"] == 400, "without an id"
