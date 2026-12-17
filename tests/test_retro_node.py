"""A Retrospective on a Butler whose turns run on another machine (2026-12-18: 'No such route.' on
apex's Butler, which runs on arda). The hub's chat forwards every retro call to the machine that holds
the Butler; that machine is faked here by its real routes (node_peer's allow-list, then multi_api) on
the Butler `b`, so start, save, submit and dismiss run end to end. An older machine says so by name."""
import base64
import json
import threading

import pytest

from bridge import butler, multi_api, node_peer, retro, retro_review, store
from tests.test_butler import CHAT, b  # noqa: F401 — fixtures
from tests.test_retro import _card_world, _no_retros_left, _ready  # noqa: F401 — fixtures
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures


class _Node:
    """node_client.api as 'arda': its dashboard API through the node port, at `level`."""

    def __init__(self, level="run", old=False):
        self.level, self.old, self.calls = level, old, []

    def api(self, node, method, path, body=None, timeout=15, query=""):
        from bridge import node_client
        sub = path[len("/local/"):]
        self.calls.append((method, sub, body))
        if not node_peer.allowed(self.level, method, sub):
            raise node_client.NodeError(f"this device's access ({self.level}) doesn't include that", 403)
        if self.old and sub.startswith("butler/retro"):
            raise node_client.NodeError("No such route." if method == "POST" else "not found", 404)
        if method == "GET":
            qs = {k: [v] for k, v in (p.split("=", 1) for p in query.split("&") if "=" in p)}
            got, code = multi_api.get(sub, qs, CHAT)
        else:
            got, code = multi_api.post(sub, body or {}, CHAT)
        if code >= 400:
            raise node_client.NodeError(str(got.get("error") or ""), code)
        if self.old and sub == "butler":
            got = {k: v for k, v in got.items() if k != "retro"}
        return got


@pytest.fixture
def hub(b, monkeypatch, tmp_path):  # noqa: F811
    """A chat here whose turns run on 'arda', where its Butler is `b`."""
    from bridge import node_client, node_trust
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(butler, "_boards", {})
    node_trust.add_remote({"id": "arda", "name": "arda", "host": "192.168.1.9", "port": 8792, "transport": "lan",
                           "fingerprint": "f" * 64, "secret": "s" * 64})
    h = store.create_session(CHAT, "/apex")
    store.set_node(h["id"], {"id": "arda", "project": {"arda": "/apex"}, "remote": {"arda": b.s["id"]}, "profile": {}})
    h = store.get_session(h["id"])
    store.set_session_field(h["id"], "butler", json.dumps({"since": 1.0, "by": "you"}))
    assert butler._remote(h) == ("arda", b.s["id"])
    node = _Node()
    monkeypatch.setattr(node_client, "api", node.api)
    return h["id"], node


def test_a_retro_on_a_node_butler_starts_saves_submits_and_dismisses_there(b, hub, monkeypatch):  # noqa: F811
    sid, node = hub
    t, _, job = _card_world(b, monkeypatch)
    board, code = multi_api.get("butler", {"session": [sid]}, CHAT)
    assert code == 200 and "retro_off" not in board, "a machine with Retro: Start is open"
    v, code = multi_api.post("butler/retro/start", {"session_id": sid, "scope": "since-last"}, CHAT)
    assert code == 200, v
    _ready(b)
    v, code = multi_api.get("butler/retro", {"session": [sid]}, CHAT)
    assert code == 200 and not b.sent and v["items"][1]["ref"]["turn_session"] == b.s["id"]
    assert all(c[2] is None or c[2]["session_id"] == b.s["id"] for c in node.calls), "its id there, not ours"
    # The board here shows its progress, read from there.
    board, _ = multi_api.get("butler", {"session": [sid]}, CHAT)
    assert board["retro"]["id"] == v["retro"]["id"]
    items = {i["section"]: i for i in v["items"]}
    png = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 20).decode()
    got, code = multi_api.post("butler/retro/item", {"session_id": sid, "item": items["wait"]["id"], "picks": [0],
                                                     "reply": "and log it", "state": "answered", "add_image": png}, CHAT)
    assert code == 200, got
    assert got["images"][0].startswith("node:arda:"), "drawn here from the machine that keeps it"
    assert retro.upload_owner(got["images"][0].split(":", 2)[2].split("/")[-2]) == b.s["id"]
    got, code = multi_api.get("butler/retro", {"session": [sid]}, CHAT)
    assert code == 200 and got["handled"] == 1 and got["items"][0]["images"][0].startswith("node:arda:")
    got, code = multi_api.post("butler/retro/item", {"session_id": sid, "item": items["dec"]["id"],
                                                     "later_until": "next"}, CHAT)
    assert code == 200 and got["state"] == "later"
    got, code = multi_api.post("butler/retro/submit", {"session_id": sid}, CHAT)
    assert code == 200, got
    assert job.answered and job.answered[0][0] == "q1", "the child's card there is answered"
    assert b.sent[-1]["sid"] == b.s["id"] and "us-east" in b.sent[-1]["text"]
    # Another one, dropped.
    v, code = multi_api.post("butler/retro/start", {"session_id": sid, "scope": "open"}, CHAT)
    assert code == 200 and any(i["section"] == "back" for i in v["items"])
    got, code = multi_api.post("butler/retro/dismiss", {"session_id": sid}, CHAT)
    assert code == 200 and retro.latest(b.s["id"])["state"] == "dismissed"


def test_stop_reaches_the_worker_on_the_node(b, hub, monkeypatch):
    sid, node = hub
    _card_world(b, monkeypatch)
    entered, stopped = threading.Event(), threading.Event()

    def hold(b, r, pending, blocked, cancel, progress, limit):
        entered.set()
        if cancel.wait(3):
            stopped.set()
        return []

    monkeypatch.setattr(retro_review, "review", hold)
    v, code = multi_api.post("butler/retro/start", {"session_id": sid}, CHAT)
    assert code == 200 and v["retro"]["can_stop"] and entered.wait(2)
    v, code = multi_api.post("butler/retro/stop", {"session_id": sid, "retro": v["retro"]["id"]}, CHAT)
    assert code == 200 and v["retro"]["state"] == "ready" and stopped.wait(2)
    assert not b.sent


def test_an_older_node_says_so_by_name_instead_of_no_such_route(b, hub, monkeypatch):  # noqa: F811
    sid, node = hub
    node.old = True
    _card_world(b, monkeypatch)
    board, code = multi_api.get("butler", {"session": [sid]}, CHAT)
    assert code == 200 and board["retro_off"].startswith("arda runs an older Mystical without Retro")
    for path, body in (("butler/retro/start", {"scope": "24h"}), ("butler/retro/submit", {})):
        got, code = multi_api.post(path, {"session_id": sid, **body}, CHAT)
        assert code == 409 and "No such route" not in got["error"] and "Update arda" in got["error"], got
    got, code = multi_api.get("butler/retro", {"session": [sid]}, CHAT)
    assert code == 409 and got["error"].startswith("arda runs an older Mystical")


def test_a_device_at_run_reaches_the_retro_routes_and_no_others():
    for m, sub in (("GET", "butler/retro"), ("POST", "butler/retro/start"), ("POST", "butler/retro/item"),
                   ("POST", "butler/retro/submit"), ("POST", "butler/retro/dismiss")):
        assert node_peer.allowed("run", m, sub), sub
    assert not node_peer.allowed("run", "POST", "butler/retro/anything")
    assert not node_peer.allowed("run", "GET", "butler/retro/start")
