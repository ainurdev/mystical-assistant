"""Another machine's chats listed and continued here (bridge/node_mirror.py)."""

import json
import os
import time
import uuid

import pytest

from bridge import config, node_client, node_mirror, node_run, node_trust, runner, state, store

store.init()
CHAT = config.DASH_CHAT_ID
LOCAL = ({"/org/repo", "/mine/only"}, {"/org/repo": "org/repo"}, {"org/repo": "/org/repo"})


@pytest.fixture(autouse=True)
def hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(node_mirror, "_listed", {})
    monkeypatch.setattr(node_mirror, "_synced", {})
    monkeypatch.setattr(config, "UPLOAD_DIR", str(tmp_path / "uploads"))
    node_trust.add_remote({"id": "arda", "name": "arda", "host": "192.168.1.9",
                           "port": 8792, "transport": "lan", "fingerprint": "f" * 64,
                           "secret": "s" * 64})
    return d


def _sid():
    return uuid.uuid4().hex


class Arda:
    """node_client.api as a node with chats of its own."""

    def __init__(self, sessions, projects=None):
        self.sessions = sessions        # list of briefs
        self.transcripts = {}           # sid -> (turns, events)
        self.projects = projects or {"/org/repo-there": "org/repo"}
        self.calls = []

    def api(self, node, method, path, body=None, timeout=15, query=""):
        self.calls.append((method, path, query))
        if path == "/local/sessions":
            return {"sessions": self.sessions}
        if path == "/local/projects":
            return {"remotes": self.projects}
        if path.startswith("/local/sessions/"):
            sid = path.rsplit("/", 1)[1]
            turns, events = self.transcripts.get(sid, ([], []))
            cursor = int(query.split("=")[1]) if query.startswith("cursor=") else 0
            evs = [e for e in events if e["seq"] >= cursor]
            return {"turns": turns, "events": evs,
                    "next_cursor": (evs[-1]["seq"] + 1) if evs else cursor}
        raise AssertionError(f"unexpected {method} {path}")


def _brief(sid, project="/org/repo-there", origin="dashboard", title="a chat", updated=None):
    now = time.time()
    return {"id": sid, "title": title, "project": project, "origin": origin,
            "created": now - 100, "updated": updated or now - 50, "archived": 0}


def test_a_project_is_matched_by_its_remote_then_its_path():
    assert node_mirror.map_project("arda", "/org/repo-there", {"/org/repo-there": "Org/Repo"},
                                   LOCAL) == "/org/repo"
    assert node_mirror.map_project("arda", "/mine/only", {}, LOCAL) == "/mine/only"
    assert node_mirror.map_project("arda", "/org/repo", {}, LOCAL) == "@arda/org/repo", (
        "same path, but here it points at a repository and there it doesn't"
    )
    assert node_mirror.map_project("arda", "/x/y", {}, LOCAL) == "@arda/x/y"
    assert node_mirror.map_project("arda", "~", {}, LOCAL) == "@arda/~", "home, not the root"
    assert node_mirror.map_project("arda", "~/scratch", {}, LOCAL) == "@arda/~/scratch"
    assert node_mirror.map_project("arda", "/", {}, LOCAL) == "@arda/"


def test_a_chat_outside_the_nodes_root_keeps_its_label_there(monkeypatch):
    a, b = _sid(), _sid()
    monkeypatch.setattr(node_client, "api", Arda([_brief(a, project="~", title=None),
                                                  _brief(b, project="/", origin="rivendell:prod")]).api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    sa, sb = store.get_session(a), store.get_session(b)
    assert sa["project"] == "@arda/~" and sb["project"] == "@arda/"
    assert node_run.meta(sa)["project"]["arda"] == "~", "a turn from here names it as arda does"
    from bridge.miniapp.server import _session_brief
    assert _session_brief(sa)["mirror"] == {"node": "arda", "origin": "dashboard", "project": "~"}
    assert _session_brief(sb)["mirror"]["origin"] == "rivendell:prod"
    assert _session_brief(sa)["node_project"] == "~"
    assert _session_brief(sa)["node_session"] == a, "the same chat there, by the same id"


def test_the_nodes_chats_are_listed_here_but_not_its_copies_of_ours(monkeypatch):
    a, b, ours, copy = _sid(), _sid(), _sid(), _sid()
    me = node_trust.node_id()
    arda = Arda([_brief(a, title="automation run", origin="automation"), _brief(b, project="/x/y"),
                 _brief(ours, origin=f"node:{me}"), _brief(copy, origin="mirror:gondor")])
    monkeypatch.setattr(node_client, "api", arda.api)
    assert node_mirror.sync_list(CHAT, "arda", local=LOCAL) == 2
    sa = store.get_session(a)
    assert sa["origin"] == "mirror:arda" and sa["project"] == "/org/repo"
    assert sa["title"] == "automation run"
    m = node_run.meta(sa)
    assert m["id"] == "arda" and m["remote"]["arda"] == a and m["project"]["arda"] == "/org/repo-there"
    assert node_run.remote_of(sa) == ("arda", "/org/repo-there"), "a turn from here runs there"
    assert store.get_session(b)["project"] == "@arda/x/y"
    assert store.get_session(ours) is None and store.get_session(copy) is None
    assert node_mirror.sync_list(CHAT, "arda", local=LOCAL) == 0, "nothing changed"
    arda.sessions[0]["title"] = "renamed there"
    arda.sessions[0]["updated"] = time.time()
    assert node_mirror.sync_list(CHAT, "arda", local=LOCAL) == 1
    assert store.get_session(a)["title"] == "renamed there"


def test_a_chat_of_this_machines_own_is_never_overwritten_and_the_bot_never_carries_on_theirs(monkeypatch):
    mine = store.create_session(CHAT, "/org/repo", origin="dashboard")
    store.rename(mine["id"], "my title")
    a = _sid()
    monkeypatch.setattr(node_client, "api", Arda([_brief(mine["id"], title="theirs"),
                                                  _brief(a, project="/zz/only-there", updated=time.time() + 10)]).api)
    assert node_mirror.sync_list(CHAT, "arda", local=LOCAL) == 1          # theirs only
    s = store.get_session(mine["id"])
    assert s["origin"] == "dashboard" and s["title"] == "my title" and not s.get("node")
    assert store.get_session(a)["project"] == "@arda/zz/only-there"
    assert (store.latest_session(CHAT, "@arda/zz/only-there") or {}).get("id") != a


def _turn(tid, status="done", prompt="hi"):
    return {"id": tid, "prompt": prompt, "status": status, "started": time.time(),
            "cost": 0.01, "elapsed": 2, "runtime": None}


def test_opening_one_copies_its_history_then_only_whats_new(monkeypatch):
    a = _sid()
    arda = Arda([_brief(a)])
    t1 = uuid.uuid4().hex
    arda.transcripts[a] = ([_turn(t1)], [
        {"seq": 0, "turn_id": t1, "type": "text", "text": "hello from arda", "at": 1},
        {"seq": 1, "turn_id": t1, "type": "result", "result": "ok", "at": 2}])
    monkeypatch.setattr(node_client, "api", arda.api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    assert node_mirror.sync(store.get_session(a), force=True) == 2
    turns = store.turns_of(a)
    assert [t["id"] for t in turns] == [t1] and turns[0]["runtime"] == "node:arda"
    assert [e["type"] for e in store.events_of_turn(a, t1)] == ["text", "result"]
    assert node_run.catch_up(store.get_session(a), "arda") == "", (
        "the node isn't told its own turns"
    )
    assert node_mirror.sync(store.get_session(a), force=True) == 0
    assert arda.calls[-1][2] == "cursor=2"
    t2 = uuid.uuid4().hex
    arda.transcripts[a][0].append(_turn(t2, prompt="again"))
    arda.transcripts[a][1].append({"seq": 2, "turn_id": t2, "type": "text", "text": "more"})
    assert node_mirror.sync(store.get_session(a), force=True) == 1
    assert [t["id"] for t in store.turns_of(a)] == [t1, t2]


def test_a_turn_sent_from_here_isnt_copied_again_and_a_silent_node_leaves_the_copy(monkeypatch):
    a = _sid()
    arda = Arda([_brief(a)])
    monkeypatch.setattr(node_client, "api", arda.api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    node_mirror.link(a, "remotejob1")
    arda.transcripts[a] = ([_turn("remotejob1")], [
        {"seq": 0, "turn_id": "remotejob1", "type": "text", "text": "ran from gondor"}])
    assert node_mirror.sync(store.get_session(a), force=True) == 0
    assert store.turns_of(a) == []
    assert node_run.meta(store.get_session(a))["mirror"]["cursor"] == 1
    # a node that doesn't answer leaves the copy alone

    def down(*a, **k):
        raise node_client.NodeError("offline", 0)

    monkeypatch.setattr(node_client, "api", down)
    assert node_mirror.sync(store.get_session(a), force=True) == 0
    assert node_mirror._list_one(CHAT, "arda") == 0
    assert store.get_session(a)["origin"] == "mirror:arda"


def test_a_turn_from_here_runs_in_the_nodes_own_session(monkeypatch):
    a = _sid()
    arda = Arda([_brief(a)])
    posted = {}

    def api(node, method, path, body=None, timeout=15, query=""):
        if path == "/local/run" and method == "POST":
            posted.update(body)
            return {"job_id": "remotejob9"}
        if path == "/local/run/remotejob9":
            return {"status": "done", "events": [{"type": "result", "result": "ok"}],
                    "next_cursor": 1, "pending": [], "result": "ok"}
        return arda.api(node, method, path, body, timeout, query)

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    job = runner.start_streaming_job(CHAT, "carry on", [], session_id=a, origin="dashboard")
    assert job is not None and job.runtime == "node:arda"
    assert job.exited.wait(5) and job.status == "done"
    assert posted["session_id"] == a and posted["project"] == "/org/repo-there"
    assert posted["prompt"] == "carry on", "nothing to catch the node up on"
    assert "remotejob9" in node_run.meta(store.get_session(a))["mirror"]["linked"]
    assert not state.is_running(a)


@pytest.mark.parametrize("sent_by, prompt, auto", [
    ("mystical:butler-follow", "a task moved", True), ("mystical:wait", "CI finished", True),
    (None, "[goal] go on", True), (None, "ship it", False), ("telegram", "ship it", False)])
def test_a_forwarded_turn_says_when_nobody_typed_it(monkeypatch, sent_by, prompt, auto):
    """So a Butler dismissed on that machine is brought back by your words only (tests/test_butler_dismiss.py)."""
    a = _sid()
    arda = Arda([_brief(a)])
    posted = {}

    def api(node, method, path, body=None, timeout=15, query=""):
        if path == "/local/run" and method == "POST":
            posted.update(body)
            return {"job_id": "remotejob8"}
        if path == "/local/run/remotejob8":
            return {"status": "done", "events": [], "next_cursor": 1, "pending": [], "result": "ok"}
        return arda.api(node, method, path, body, timeout, query)

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_run, "POLL_FAST", 0.01)
    monkeypatch.setattr(node_run, "POLL_SLOW", 0.01)
    monkeypatch.setattr(runner, "_announce_end", lambda job: None)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    job = runner.start_streaming_job(CHAT, prompt, [], session_id=a, origin="dashboard", sent_by=sent_by)
    assert job is not None and job.exited.wait(5)
    assert posted["prompt"] == prompt and (posted.get("auto") is True) is auto
    assert (posted.get("butler_follow") is True) is (sent_by == "mystical:butler-follow"), "its quiet marker hides there too"


def test_only_the_owners_own_admin_device_carries_on_this_machines_chats():
    from bridge.dashboard.server import _via_owns

    mine = store.create_session(CHAT, "/org/repo", origin="dashboard")
    copy = store.create_session(CHAT, "/org/repo", origin="mirror:other")
    data = node_trust._load()
    data["peers"] = [
        {"id": "laptop", "kind": "mine", "level": "admin", "secret": "x"},
        {"id": "worker", "kind": "mine", "level": "work", "secret": "x"},
        {"id": "friend", "kind": "guest", "level": "admin", "secret": "x"},
    ]
    node_trust._save(data)
    assert _via_owns("laptop", mine["id"])
    assert not _via_owns("worker", mine["id"])
    assert not _via_owns("friend", mine["id"])
    assert not _via_owns("laptop", copy["id"]), "one hop"
    assert not _via_owns("laptop", None)
    _ = json  # noqa: F841


def test_a_nodes_logo_comes_back_as_an_image_and_nothing_else_does(monkeypatch):
    from bridge import node_api

    calls = []

    def call(node, method, path, body=None, timeout=15, query=""):
        calls.append(path)
        return 200, b"<svg/>", "text/html"

    monkeypatch.setattr(node_client, "call", call)
    name = "a" * 64 + ".svg"
    assert node_api.image("arda", f"project-mark/logo/{name}") == (b"<svg/>", "image/svg+xml"), (
        "the type is the name's, never the node's answer's"
    )
    assert node_api.image("arda", f"workspaces/image/{'b' * 64}.png")[1] == "image/png"
    assert node_api.image("arda", "accounts") is None
    assert node_api.image("arda", "project-mark/logo/../../accounts") is None
    assert node_api.image("arda", "workspaces/image/x.svg") is None, "only the node's own hashes"
    assert calls == [f"/node/api/project-mark/logo/{name}", f"/node/api/workspaces/image/{'b' * 64}.png"]
    # A mirror's pictures are read as the node's. Kept as the node's paths; a read marks them, so the transcript draws them from
    # there (bridge/node_content.py). One of this machine's own uploads stays as it is.
    from bridge import node_content

    mine = os.path.join(config.UPLOAD_DIR, "t-here", "a.png")
    os.makedirs(os.path.dirname(mine), exist_ok=True)
    open(mine, "wb").close()
    page = {"events": [{"type": "figure", "images": ["/there/up/t1/b.png", mine]}, {"type": "text", "text": "hi"}],
            "turns": [{"id": "t1", "attachments": ["/there/up/t1/c.png"]}]}
    got = node_content.mark_transcript(page, "arda")
    assert got["events"][0]["images"] == ["node:arda:/there/up/t1/b.png", mine]
    assert got["events"][1] == {"type": "text", "text": "hi"}
    assert got["turns"][0]["attachments"] == ["node:arda:/there/up/t1/c.png"]
    assert node_content.mark_transcript(page, "") is page, "this machine's own chat"
    assert page["events"][0]["images"][0] == "/there/up/t1/b.png", "not changed in place"


def test_a_butlers_task_there_links_to_its_butler_row_here(monkeypatch):
    """A Butler started here and run on arda has its own id here: its tasks there (listed here)
    name that row, so its sidebar row lifts while they work (web lib/lanes.ts rowView)."""
    there = _sid()
    hub_butler = store.create_session(CHAT, "/org/repo", origin="dashboard")
    store.set_session_field(hub_butler["id"], "butler", json.dumps({"since": 1, "by": "you"}))
    store.set_node(hub_butler["id"], {"id": "arda", "project": {"arda": "/org/repo-there"},
                                      "remote": {"arda": there}, "profile": {}})
    task = _sid()
    brief = {**_brief(task, origin="butler"),
             "butler_of": {"butler": there, "title": "B", "task": "t1", "seq": 1}}
    arda = Arda([brief])
    monkeypatch.setattr(node_client, "api", arda.api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    from bridge.miniapp.server import _session_brief
    got = _session_brief(store.get_session(task))
    assert got["butler_of"]["butler"] == hub_butler["id"] and got["butler_of"]["seq"] == 1


def test_a_nodes_running_chats_show_their_state_here(monkeypatch):
    task = _sid()
    arda = Arda([_brief(task)])
    monkeypatch.setattr(node_client, "api", arda.api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    node_mirror._listed["arda"] = time.time()
    monkeypatch.setattr(node_mirror, "_status", {})

    def api(node, method, path, body=None, timeout=15, query=""):
        if path == "/local/running":
            return {"status": {task: {"state": "awaiting", "kind": "permission", "label": "x", "source": "bridge"},
                               "not-listed-here": {"state": "working"}}}
        return arda.api(node, method, path, body, timeout, query)
    monkeypatch.setattr(node_client, "api", api)
    assert node_mirror.live_states() == {}, "the first ask runs in the background"
    for _ in range(100):
        if node_mirror._status.get("arda"):
            break
        time.sleep(0.02)
    got = node_mirror.live_states()
    assert got[task]["state"] == "awaiting" and got[task]["kind"] == "permission"
    assert "not-listed-here" not in got, "only chats listed here"
