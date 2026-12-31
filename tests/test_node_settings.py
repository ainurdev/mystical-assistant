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


def _until(cond, secs=60):
    end = time.time() + secs
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_a_chat_following_its_profile_runs_on_the_node_with_the_profiles_knobs(monkeypatch):
    s = _chat()
    assert node_run.shown_knobs(s) == {"model": "claude-opus-5-5", "permission_mode": "auto", "effort": None}
    store.set_session_field(s["id"], "permission_mode", "plan")
    assert node_run.shown_knobs(store.get_session(s["id"]))["permission_mode"] == "plan", "a pick wins"
    monkeypatch.setattr(profiles, "get", lambda pid: {**PROFILE, "agent": "codex", "model": "gpt-x"})
    assert node_run.shown_knobs(_chat())["model"] is None, "a profile on another agent lends no Claude knobs"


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
    assert job.exited.wait(60)
    gitlevel.put("chat", s["id"], None)


def _dash(via=None):
    h = dash.Handler.__new__(dash.Handler)
    h.headers = {"X-Mystical-Via-Node": via} if via else {}
    h._t0 = None
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def test_the_node_keeps_the_hubs_level_for_the_hubs_session_only(monkeypatch):
    from bridge.dashboard import server as dash
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    theirs = store.create_session(CHAT, "/org/node-side", origin="node:hubdev")
    mine = store.create_session(CHAT, "/org/node-side", origin="dashboard")
    h, box = _dash("hubdev")
    h._run(CHAT, {"session_id": theirs["id"], "git_level": "push", "prompt": ""})
    assert box["code"] == 400 and gitlevel.load()["chats"].get(theirs["id"]) is None, "nothing runs, nothing is kept"
    levels = []
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda *a, **k: k["only_session"]() and levels.append(gitlevel.resolve(theirs["id"], "/org/node-side")[0]))
    h._run(CHAT, {"session_id": theirs["id"], "git_level": "push", "prompt": "hi", "force": True})
    assert levels == ["push"], "kept before the turn starts"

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
    # the node port lets a run device reach the two routes
    assert node_peer.allowed("run", "POST", "session/settings")
    assert node_peer.allowed("run", "POST", "git-level")
    assert not node_peer.allowed("run", "GET", "git-level")


# ── a project's level on another machine ─────────────────────────────────────


def test_one_of_your_own_admin_devices_sets_a_project_level_here(monkeypatch):
    peers = {"mine1": {"kind": "mine", "level": "admin"}, "guest1": {"kind": "guest", "level": "admin"},
             "mine-run": {"kind": "mine", "level": "run"}}
    monkeypatch.setattr(node_trust, "peer", lambda d: peers.get(d))
    for via, code in (("guest1", 403), ("mine-run", 403), ("mine1", None)):
        h, box = _dash(via)
        h._post_api("/local/git-level", {"scope": "project", "key": "/org/far-proj", "level": "push"})
        assert box.get("code") == (code or 200) or (code is None and box.get("code") is None), via
    assert gitlevel.load()["projects"].get("/org/far-proj") == "push"
    gitlevel.put("project", "/org/far-proj", None)


def test_the_git_switch_of_a_chat_listed_from_a_node_sets_that_nodes_levels(monkeypatch):
    sent = []

    def api(node, method, path, body=None, timeout=15, query=""):
        sent.append((method, path, body, query))
        return {"level": "push", "source": "project", "project_key": "/there/apex", "chat": None}
    monkeypatch.setattr(node_client, "api", api)
    sid = "f" * 32
    store.upsert_mirror(CHAT, sid, "/org/apex", "a task", 1.0, 1.0,
                        {"id": "homelab", "project": {"homelab": "/there/apex"}, "remote": {"homelab": sid}})
    h, box = _dash()
    h._get_api("/local/git-level", {"session": [sid]})
    assert box["obj"]["level"] == "push" and box["obj"]["on_machine"] == "homelab"
    assert box["obj"]["project_key"] == "/org/apex", "the switch keeps this machine's key"
    h._post_api("/local/git-level", {"scope": "project", "key": "/org/apex", "level": "push", "session": sid})
    assert sent[-1][1] == "/local/git-level" and sent[-1][2]["key"] == "/there/apex", "its path there"
    assert gitlevel.load()["projects"].get("/org/apex") is None, "nothing set here"


# ── pictures in a turn's text ────────────────────────────────────────────────


def test_a_turns_pictures_go_to_the_node_under_the_same_name(monkeypatch, tmp_path):
    from bridge import chat_images
    root = tmp_path / "proj"
    (root / ".mystical" / "images").mkdir(parents=True)
    png = b"\\x89PNG\\r\\n\\x1a\\n" + b"x" * 20
    (root / ".mystical" / "images" / "2026-12-13_23-46-44.png").write_bytes(png)
    (root / ".mystical" / "images" / "2026-12-13_23-47-20.png").write_bytes(png + b"y")
    monkeypatch.setattr(chat_images, "root_of", lambda cwd: str(root))
    ups = []

    def api(node, method, path, body=None, timeout=15, query=""):
        ups.append(body)
        # the node already holds other bytes under the second name: it keeps a new one
        if body["name"].endswith("47-20.png"):
            return {"path": ".mystical/images/2026-12-14_10-00-00.png"}
        return {"path": ".mystical/images/" + body["name"]}
    monkeypatch.setattr(node_client, "api", api)
    job = type("J", (), {"node": "homelab"})()
    text = ("see ![image](.mystical/images/2026-12-13_23-46-44.png) and "
            "![image](.mystical/images/2026-12-13_23-47-20.png) and `![x](.mystical/images/code.png)`")
    out = node_run.carry_images(job, {"cwd": str(root)}, text, "remote-sid")
    assert [u["session_id"] for u in ups] == ["remote-sid", "remote-sid"]
    assert ups[0]["name"] == "2026-12-13_23-46-44.png" and ups[0]["data"].startswith("data:image/png")
    assert "](.mystical/images/2026-12-13_23-46-44.png)" in out, "the same name: the text stands"
    assert "](.mystical/images/2026-12-14_10-00-00.png)" in out, "another name there: the text follows it"
    # on the node's side: an image kept under its own name is found again and never overwritten
    import base64
    there = tmp_path / "there"
    there.mkdir()
    url = "data:image/png;base64," + base64.b64encode(b"one").decode()
    rel = chat_images.save_data_url(url, str(there), "2026-12-13_23-46-44.png")
    assert rel == ".mystical/images/2026-12-13_23-46-44.png"
    assert chat_images.save_data_url(url, str(there), "2026-12-13_23-46-44.png") == rel, "same bytes: that one"
    other = "data:image/png;base64," + base64.b64encode(b"two").decode()
    assert chat_images.save_data_url(other, str(there), "2026-12-13_23-46-44.png") != rel
    assert (there / rel).read_bytes() == b"one"
    assert chat_images.save_data_url(url, str(there), "../evil.png").startswith(".mystical/images/20")


# ── a turn of the node's own in our chat ─────────────────────────────────────


class BusyNode(Node):
    """The node is in a turn of its own in the chat (a Butler's follow-up there)."""

    def __init__(self, pending):
        super().__init__()
        self.pending = pending

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, body))
        if path == "/local/run" and method == "POST":
            raise node_client.NodeError("busy", 409)
        if path == "/local/running":
            return {"jobs": [{"session_id": "remote-sid", "job_id": "theirjob1"}]}
        if path.startswith("/local/run/theirjob1") and method == "POST":
            self.finish = True
            return {"ok": True}
        if path.startswith("/local/run/theirjob1"):
            evs = [{"type": "text", "text": "Which invoices?"}]
            if self.finish:
                return {"status": "done", "events": evs, "next_cursor": 1, "pending": [], "result": "ok"}
            return {"status": "running", "events": evs, "next_cursor": 1, "pending": self.pending}
        return super().api(node, method, path, body, timeout, query)


@pytest.mark.parametrize("pending,route", [
    ([{"request_id": "q9", "kind": "question", "questions": [{"header": "Interval", "question": "Keep 5 min?"}]}],
     "/local/run/theirjob1/respond"),
    ([], "/local/run/theirjob1/steer"),
])
def test_a_message_goes_into_the_nodes_own_turn_instead_of_failing(monkeypatch, pending, route):
    node = BusyNode(pending)
    monkeypatch.setattr(node_client, "api", node.api)
    monkeypatch.setattr(node_run, "BUSY_RETRY_S", 0)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    s = _chat()
    job = runner.start_streaming_job(CHAT, "ok ignore the 5 min interval", [], session_id=s["id"], origin="dashboard")
    assert job.exited.wait(5)
    assert job.status == "done", job.error_msg
    body = node.sent(route)[0]
    if pending:
        assert body["request_id"] == "q9" and body["answers"][0]["notes"] == "ok ignore the 5 min interval"
        assert body["answers"][0]["header"] == "Interval"
    else:
        assert body["text"] == "ok ignore the 5 min interval"
    texts = [e.get("text") for e in store.events_of_turn(s["id"], job.id)]
    assert _until(lambda: "Which invoices?" in [e.get("text") for e in store.events_of_turn(s["id"], job.id)]), texts


def test_with_no_turn_there_to_join_the_busy_error_stands(monkeypatch):
    node = BusyNode([])
    real = node.api
    monkeypatch.setattr(node_client, "api", lambda n, m, p, *a, **k: {"jobs": []} if p == "/local/running" else real(n, m, p, *a, **k))
    monkeypatch.setattr(node_run, "BUSY_RETRY_S", 0)
    announced = []
    monkeypatch.setattr(runner, "_announce_end", lambda job: announced.append(job.id))
    s = _chat()
    job = runner.start_streaming_job(CHAT, "hello", [], session_id=s["id"], origin="dashboard")
    assert job.exited.wait(5) and job.status == "error"
    # node_run signals exited before it starts the ping. Keep our stub installed
    # until that ping arrives so the next Butler follow-up cannot inherit it.
    assert _until(lambda: job.id in announced)


# ── following a turn the node started in our chat ───────────────────────────


class FollowUpNode(Node):
    """The node runs a Butler follow-up of its own in our chat, which asks a question."""

    def __init__(self):
        super().__init__()
        self.answered = None

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, body))
        if path == "/local/running":
            return {"status": {"remote-fu": {"state": "awaiting", "kind": "question"}},
                    "jobs": [{"session_id": "remote-fu", "job_id": "followup1"}]}
        if path == "/local/sessions/remote-fu":
            return {"turns": [{"id": "followup1", "prompt": "Task #8 stopped.", "sent_by": "mystical:butler-follow"}]}
        if path == "/local/run/followup1/respond":
            self.answered = body
            return {"ok": True}
        if path.startswith("/local/run/followup1"):
            evs = [{"type": "text", "text": "Task #8 is done."},
                   {"type": "question", "request_id": "q1", "questions": [{"header": "5-min run", "question": "?"}]}]
            if self.answered:
                evs += [{"type": "question_answered", "request_id": "q1", "answers": self.answered["answers"]},
                        {"type": "result", "result": "Staying at 30."}]
                return {"status": "done", "events": evs, "next_cursor": len(evs), "pending": [], "result": "Staying at 30."}
            return {"status": "running", "events": evs, "next_cursor": len(evs),
                    "pending": [{"request_id": "q1", "kind": "question",
                                 "questions": [{"header": "5-min run", "question": "?"}]}]}
        return super().api(node, method, path, body, timeout, query)


def test_a_turn_the_node_started_in_our_chat_is_followed_here_and_answered_from_here(monkeypatch):
    from bridge import node_mirror
    node = FollowUpNode()
    monkeypatch.setattr(node_client, "api", node.api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    announced = []
    monkeypatch.setattr(runner, "_announce_end", lambda job: announced.append(job.id))
    s = _chat()
    store.set_node(s["id"], {**node_run.meta(s), "remote": {"homelab": "remote-fu"}})
    node_mirror._ask_status("homelab")
    job = runner._jobs.get("followup1")
    assert job is not None and job.adopted and job.store_session_id == s["id"]
    assert _until(lambda: job.pending), "its question is this chat's card"
    assert job.respond("q1", answers=[{"header": "5-min run", "labels": ["Keep 30 minutes"]}])
    assert node.answered["answers"][0]["labels"] == ["Keep 30 minutes"]
    assert job.exited.wait(5) and job.status == "done"
    texts = [e.get("text") for e in store.events_of_turn(s["id"], "followup1")]
    assert "Task #8 is done." in texts
    t = [t for t in store.transcript(s["id"])["turns"] if t["id"] == "followup1"][0]
    assert t["prompt"] == "Task #8 stopped." and t["sent_by"] == "mystical:butler-follow"
    assert announced == [], "the node pings for a turn it started"
    node_mirror._ask_status("homelab")
    assert runner._jobs.get("followup1") is job, "never followed twice"
