"""A chat that runs on a paired node runs there with what this machine shows for it:
its profile's model and mode, its git level, and a pick made mid-turn
(bridge/node_run.py shown_knobs, git_level, push_git_level, RemoteJob.set_run_settings),
and the node takes them only for a session the hub runs (dashboard/server.py)."""

import time

import pytest

from bridge import config, gitlevel, node_client, node_peer, node_run, node_trust, profiles, runner, store
from bridge.dashboard import server as dash

store.init()
CHAT = config.DASH_CHAT_ID
PROFILE = {"id": "p_test_auto", "name": "t", "agent": "claude", "account": "1",
           "model": "claude-opus-5-5", "mode": "auto", "effort": "", "style": "default", "tools": None}


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_trust, "_pending", {})
    monkeypatch.setattr(node_trust, "_seen_nonces", {})
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    real = profiles.get
    monkeypatch.setattr(profiles, "get", lambda pid: dict(PROFILE) if pid == PROFILE["id"] else real(pid))
    node_trust.add_remote({"id": "homelab", "name": "homelab", "host": "192.168.1.9", "port": 8792,
                           "transport": "lan", "fingerprint": "f" * 64, "secret": "s" * 64})
    return d


class Node:
    """A node whose turn stays running until told to finish."""

    def __init__(self):
        self.calls = []
        self.finish = False

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, body))
        if path == "/local/sessions" and method == "POST":
            return {"session": {"id": "remote-sid"}}
        if path == "/local/run" and method == "POST":
            return {"job_id": "remotejob1", "session_id": "remote-sid"}
        if path in ("/local/session/settings", "/local/git-level"):
            return {"ok": True}
        if path.startswith("/local/run/remotejob1"):
            if self.finish:
                return {"status": "done", "events": [], "next_cursor": 0, "pending": [], "result": "ok"}
            return {"status": "running", "events": [], "next_cursor": 0, "pending": []}
        if path.startswith("/local/sessions/"):
            return {"session": {"id": "remote-sid"}}
        raise AssertionError(f"unexpected {method} {path}")

    def sent(self, path):
        return [b for m, p, b in self.calls if p == path]


def _chat(project="/org/settings-repo"):
    s = store.create_session(CHAT, project, origin="dashboard")
    store.set_session_field(s["id"], "profile_id", PROFILE["id"])
    node_run.set_node(store.get_session(s["id"]), "homelab")
    return store.get_session(s["id"])


def _until(cond, secs=5):
    end = time.time() + secs
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_a_chat_following_its_profile_runs_on_the_node_with_the_profiles_knobs():
    s = _chat()
    assert node_run.shown_knobs(s) == {"model": "claude-opus-5-5", "permission_mode": "auto", "effort": None}
    store.set_session_field(s["id"], "permission_mode", "plan")
    assert node_run.shown_knobs(store.get_session(s["id"]))["permission_mode"] == "plan", "a pick wins"


def test_a_profile_on_another_agent_lends_no_claude_knobs(monkeypatch):
    monkeypatch.setattr(profiles, "get", lambda pid: {**PROFILE, "agent": "codex", "model": "gpt-x"})
    assert node_run.shown_knobs(_chat())["model"] is None


def test_the_turn_carries_the_knobs_and_git_level_and_a_mid_turn_pick_reaches_the_node(monkeypatch):
    node = Node()
    monkeypatch.setattr(node_client, "api", node.api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    s = _chat()
    gitlevel.put("chat", s["id"], "push")
    job = runner.start_streaming_job(CHAT, "ship it", [], session_id=s["id"], origin="dashboard")
    assert job is not None
    assert _until(lambda: node.sent("/local/run"))
    body = node.sent("/local/run")[0]
    assert body["model"] == "claude-opus-5-5" and body["permission_mode"] == "auto"
    assert body["git_level"] == "push"

    assert _until(lambda: job.remote_job)
    assert runner.apply_run_settings(s["id"], permission_mode="bypassPermissions")
    assert node.sent("/local/session/settings")[-1] == {
        "session_id": "remote-sid", "pick": "permission_mode", "permission_mode": "bypassPermissions"}

    gitlevel.put("chat", s["id"], "ask")
    assert node_run.push_git_level(s["id"]) == 1
    assert _until(lambda: node.sent("/local/git-level"))
    assert node.sent("/local/git-level")[-1]["level"] == "ask"
    assert node.sent("/local/git-level")[-1]["key"] == "remote-sid"
    node.finish = True
    assert job.exited.wait(5)
    gitlevel.put("chat", s["id"], None)


def _dash(via=None):
    h = dash.Handler.__new__(dash.Handler)
    h.headers = {"X-Mystical-Via-Node": via} if via else {}
    h._t0 = None
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def test_the_node_keeps_the_hubs_level_for_the_hubs_session_only():
    theirs = store.create_session(CHAT, "/org/node-side", origin="node:hubdev")
    mine = store.create_session(CHAT, "/org/node-side", origin="dashboard")
    h, box = _dash("hubdev")
    h._run(CHAT, {"session_id": theirs["id"], "git_level": "push", "prompt": ""})
    assert box["code"] == 400  # the empty prompt, after the level was kept
    assert gitlevel.resolve(theirs["id"], "/org/node-side")[0] == "push"

    h._run(CHAT, {"session_id": mine["id"], "git_level": "push", "prompt": ""})
    assert box["code"] == 403 and gitlevel.load()["chats"].get(mine["id"]) is None

    h._post_api("/local/git-level", {"scope": "chat", "key": theirs["id"], "level": "commit"})
    assert gitlevel.resolve(theirs["id"], None)[0] == "commit"
    for body in ({"scope": "chat", "key": mine["id"], "level": "push"},
                 {"scope": "machine", "key": None, "level": "push"},
                 {"scope": "project", "key": "/org/node-side", "level": "push"}):
        h._post_api("/local/git-level", body)
        assert box["code"] == 403, body

    h._post_api("/local/session/settings", {"session_id": mine["id"], "pick": "model", "model": "opus"})
    assert box["code"] == 404, "not the owner's own chat"
    gitlevel.put("chat", theirs["id"], None)


def test_the_node_port_lets_a_run_device_reach_the_two_routes():
    assert node_peer.allowed("run", "POST", "session/settings")
    assert node_peer.allowed("run", "POST", "git-level")
    assert not node_peer.allowed("run", "GET", "git-level")
