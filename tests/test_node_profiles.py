"""A chat that runs on a paired node picks among that node's profiles (bridge/node_run.py
set_node_profile): the hub keeps the pick and sends it with each turn, and the node binds
its own session to it before the turn, so the turn runs on that node's login."""

import json

import pytest

from bridge import config, node_client, node_run, node_trust, profiles, runner, store
from bridge.dashboard import server as dash

store.init()
CHAT = config.DASH_CHAT_ID

THERE = [
    {"id": "p_there1", "name": "a@there", "agent": "claude", "account": "1"},
    {"id": "p_there2", "name": "b@there", "agent": "claude", "account": "2"},
]


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    node_trust.add_remote({
        "id": "homelab", "name": "homelab", "host": "192.168.1.9", "port": 8792,
        "transport": "lan", "fingerprint": "f" * 64, "secret": "s" * 64,
    })


class Node:
    def __init__(self):
        self.calls = []

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, body))
        if path == "/local/profiles":
            return {"profiles": THERE, "default": "p_there1"}
        if path == "/local/sessions" and method == "POST":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run" and method == "POST":
            return {"job_id": "remotejob1", "session_id": "remote-sid"}
        if path.startswith("/local/run/remotejob1"):
            return {"status": "done", "events": [{"type": "result", "result": "ok"}],
                    "next_cursor": 1, "pending": [], "result": "ok"}
        raise AssertionError(f"unexpected call {method} {path}")


def _on_node():
    s = store.create_session(CHAT, "@homelab/org/repo", origin="dashboard")
    node_run.set_node(s, "homelab")
    return store.get_session(s["id"])


def test_the_pick_is_the_nodes_profile_and_rides_with_the_turn(monkeypatch):
    node = Node()
    monkeypatch.setattr(node_client, "api", node.api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    s = _on_node()
    out, code = node_run.bind_profile(s, "p_there2")
    assert code == 200 and out["profile_id"] == "p_there2"
    s = store.get_session(s["id"])
    assert node_run.node_profile(s, "homelab") == "p_there2"
    assert not s.get("profile_id"), "this machine's own binding is left alone"
    from bridge.miniapp.server import _session_brief
    assert _session_brief(s)["node_profile"] == "p_there2"

    job = runner.start_streaming_job(CHAT, "hi", [], session_id=s["id"], origin="dashboard")
    assert job is not None and job.exited.wait(5)
    run = next(c for c in node.calls if c[1] == "/local/run")
    assert run[2]["profile_id"] == "p_there2"


def test_a_profile_the_node_hasnt_got_is_refused(monkeypatch):
    monkeypatch.setattr(node_client, "api", Node().api)
    s = _on_node()
    out, code = node_run.bind_profile(s, "p_here_only")
    assert code == 400 and "no such profile" in out["error"]
    assert node_run.node_profile(store.get_session(s["id"]), "homelab") == ""


def test_none_picked_sends_none_and_unpicking_goes_back_to_the_nodes_default(monkeypatch):
    node = Node()
    monkeypatch.setattr(node_client, "api", node.api)
    s = _on_node()
    node_run.bind_profile(s, "p_there2")
    out, code = node_run.bind_profile(store.get_session(s["id"]), "")
    assert code == 200 and out["profile_id"] is None
    assert node_run.node_profile(store.get_session(s["id"]), "homelab") == ""


def test_a_chat_here_binds_here():
    s = store.create_session(CHAT, "/org/repo", origin="dashboard")
    assert node_run.bind_profile(s, "anything") is None


def test_an_offline_node_says_so(monkeypatch):
    def down(*a, **k):
        raise node_client.NodeError("timed out")
    monkeypatch.setattr(node_client, "api", down)
    out, code = node_run.bind_profile(_on_node(), "p_there2")
    assert code == 502 and "reach" in out["error"]


# ── the node's side ─────────────────────────────────────────────────────────


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h._t0 = None
    return h, box


def test_the_node_binds_its_session_to_the_hubs_pick_before_the_turn(monkeypatch, tmp_path):
    with open(profiles.PATH, "w") as f:
        json.dump(THERE, f)
    there = store.create_session(CHAT, "/org/repo", origin="node:dev1", profile_id="p_there1")
    monkeypatch.setattr(dash, "_via", lambda self: "dev1")
    started = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **k: started.append(store.get_session(there["id"])["profile_id"]))
    h, box = _handler()
    h._run(CHAT, {"prompt": "hi", "session_id": there["id"], "profile_id": "p_there2", "force": True})
    assert started == ["p_there2"], "bound before the turn starts"


def test_the_node_refuses_a_profile_it_hasnt_got(monkeypatch):
    with open(profiles.PATH, "w") as f:
        json.dump(THERE, f)
    there = store.create_session(CHAT, "/org/repo", origin="node:dev1", profile_id="p_there1")
    monkeypatch.setattr(dash, "_via", lambda self: "dev1")
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: pytest.fail("ran"))
    h, box = _handler()
    h._run(CHAT, {"prompt": "hi", "session_id": there["id"], "profile_id": "p_nope", "force": True})
    assert box["code"] == 404
    assert store.get_session(there["id"])["profile_id"] == "p_there1"
