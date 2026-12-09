"""NEW PROJECT on a paired node's list (dashboard/server.py _create_node_project): the
node makes the folder through its own route, which through the node port does the
project only, and the chat is the hub's, running on that node."""

import os

import pytest

from bridge import config, node_client, node_peer, node_run, node_trust, runner, store
from bridge.dashboard import server as dash

store.init()
CHAT = config.DASH_CHAT_ID


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    node_trust.add_remote({
        "id": "homelab", "name": "homelab", "host": "192.168.1.9", "port": 8792,
        "transport": "lan", "fingerprint": "f" * 64, "secret": "s" * 64,
    })


def _handler():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h._t0 = None
    return h, box


def test_the_node_makes_it_and_the_chat_runs_there(monkeypatch):
    calls = []

    def api(node, method, path, body=None, timeout=15, query=""):
        calls.append((node, method, path, body))
        return {"project": {"rel": "/fresh", "name": "fresh"}, "notes": ["made"]}

    monkeypatch.setattr(node_client, "api", api)
    started = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat, prompt, imgs, proj, **k: started.append((prompt, k["session_id"])))
    h, box = _handler()
    h._create_node_project(CHAT, {"kind": "new", "name": "fresh", "prompt": "build it",
                                  "confirmed": False, "node": "homelab"})
    obj = box["obj"]
    assert box["code"] == 200 and obj["project"]["rel"] == "@homelab/fresh"
    [(node, method, path, body)] = calls
    assert (node, method, path) == ("homelab", "POST", "/local/projects/create")
    assert "prompt" not in body and "node" not in body, "the first turn is the hub's to send"
    s = store.get_session(obj["session"]["id"])
    assert node_run.remote_of(s) == ("homelab", "/fresh")
    assert started == [("build it", s["id"])]
    assert obj["notes"] == ["made"]


def test_a_notice_from_the_node_comes_back_with_nothing_made(monkeypatch):
    note = {"confirm": [{"kind": "init", "text": "git init?"}]}
    monkeypatch.setattr(node_client, "api", lambda *a, **k: note)
    h, box = _handler()
    h._create_node_project(CHAT, {"kind": "folder", "path": "x", "node": "homelab"})
    assert box["obj"] == note


def test_the_nodes_refusal_is_said_here(monkeypatch):
    def api(*a, **k):
        raise node_client.NodeError("give a folder", 400)
    monkeypatch.setattr(node_client, "api", api)
    h, box = _handler()
    h._create_node_project(CHAT, {"kind": "folder", "path": "", "node": "homelab"})
    assert box["code"] == 400 and box["obj"]["error"] == "give a folder"


def test_an_unpaired_node_is_refused():
    h, box = _handler()
    h._create_node_project(CHAT, {"kind": "new", "name": "x", "node": "nobody"})
    assert box["code"] == 404


def test_through_the_node_port_it_makes_the_project_only(monkeypatch, tmp_path):
    base = os.path.realpath(str(tmp_path / "base"))
    os.makedirs(base)
    monkeypatch.setattr(config, "BASE_PATH", base)
    monkeypatch.setattr(dash, "_via", lambda self: "dev1")
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **k: pytest.fail("no turn starts on the node's own"))
    h, box = _handler()
    h._create_project(CHAT, {"kind": "new", "name": "fresh", "prompt": "hi"})
    assert box["code"] == 200 and box["obj"]["project"]["rel"] == "/fresh"
    assert "session" not in box["obj"]
    assert os.path.isdir(os.path.join(base, "fresh", ".git"))


def test_a_device_at_work_may_make_a_project_and_one_at_run_may_not():
    assert node_peer.allowed("work", "POST", "projects/create")
    assert not node_peer.allowed("run", "POST", "projects/create")
