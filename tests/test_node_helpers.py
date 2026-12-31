"""An agent starting helpers on another of the user's machines (spawn_on_node,
bridge/node_helpers.py): who may, the card that always asks, how far an Allow reaches,
where they run there, and a writer's changes coming back as a patch."""

import os
import subprocess
import threading
import time
from urllib.parse import parse_qs

import pytest

from bridge import (channel, config, experimental, gateway, node_client, node_helpers, node_peer, node_run,
                    node_sync, node_trust, profiles, runner, store)

store.init()
CHAT = config.DASH_CHAT_ID
LAB = {"id": "a" * 32, "name": "homelab", "level": "admin"}
BOX = {"id": "b" * 32, "name": "buildbox", "level": "run"}


@pytest.fixture(autouse=True)
def paired(monkeypatch, tmp_path):
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    experimental.set_enabled(True)
    monkeypatch.setattr(profiles, "PATH", str(tmp_path / "profiles.json"))
    remotes = [dict(LAB), dict(BOX)]
    monkeypatch.setattr(node_trust, "read", lambda: {"id": "f" * 32, "remotes": remotes})
    monkeypatch.setattr(node_trust, "remote", lambda n: next((dict(r) for r in remotes if r["id"] == n), None))
    monkeypatch.setattr(node_trust, "prefs", lambda: {})
    monkeypatch.setattr(node_client, "online", lambda n, max_age=20: True)
    monkeypatch.setattr(node_client, "ready", lambda n, max_age=20: True)
    monkeypatch.setattr(runner, "notify_awaiting", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_jobs", {})
    # Every folder exists there: what one that doesn't comes to is test_node_helper_folder.py's.
    monkeypatch.setattr(node_client, "api", lambda node, method, path, body=None, timeout=0, query="": _projects(query))
    return remotes


def _projects(query):
    rel = parse_qs(query)["dir"][0]
    return {"base": "/srv/base", "rel": "/" if ".." in rel else "/" + rel.strip("/"), "projects": []}


def _chat(tmp_path, **fields):
    s = store.create_session(CHAT, "/shop", cwd=str(tmp_path))
    for k, v in fields.items():
        store.set_session_field(s["id"], k, v)
    return store.get_session(s["id"])


class _CardJob:
    def __init__(self, sid):
        self.id, self.store_session_id, self.chat_id = f"j{time.time_ns()}", sid, CHAT
        self.events, self.pending, self.tg_live, self.status = [], [], False, "running"
        self.exited = threading.Event()

    def add(self, ev):
        self.events.append(ev)

    def add_pending(self, e):
        self.pending.append(e)


def _spawn(s, job, node="homelab", **answer):
    """One spawn_on_node call; a card, if one shows, gets `answer`. (tool text, card)."""
    seen, over = {}, threading.Event()

    def click():
        while not job.pending and not over.wait(0.01):
            pass
        if job.pending:
            seen["card"] = job.pending.pop()
            gateway.answer_card(job, seen["card"], answer.get("answers"), answer.get("behavior", "allow"),
                                answer.get("message"))

    t = threading.Thread(target=click, daemon=True)
    t.start()
    res = gateway._spawn_on_node(store.get_session(s["id"]), job,  # noqa: SLF001
                                 {"node": node, "tasks": [{"brief": "run the e2e suite on the phone"}]})
    over.set()
    t.join(5)
    return res["content"][0]["text"], seen.get("card")


def test_every_call_asks_and_the_furthest_an_allow_reaches_is_this_machine_in_this_chat(tmp_path, monkeypatch):
    monkeypatch.setattr(gateway, "_started_there", lambda s, plan: f"started on {plan['name']}")
    # Helpers on auto and the user asking for agents in so many words: neither skips this card.
    s = _chat(tmp_path)
    channel.set_config(s, {"helpers": "auto"})
    store.start_turn(s["id"], f"t{time.time_ns()}", "spawn agents on the other machine", [])
    scope = lambda w: [{"header": "scope", "labels": [w]}]  # noqa: E731

    text, card = _spawn(s, _CardJob(s["id"]))
    assert text == "started on homelab"
    assert (card["kind"], card["tool_name"], card["scopes"]) == ("permission", "spawn_on_node", ["chat"])
    assert card["summary"] == "Start 1 helper on homelab" and "/shop" in card["detail"]

    # Allow (this call only): the next call asks again, in the same turn too.
    job = _CardJob(s["id"])
    _spawn(s, job)
    assert _spawn(s, job)[1] is not None
    # Not even a turn-wide allow is on offer.
    _, card = _spawn(s, _CardJob(s["id"]), answers=scope("turn"))
    assert _spawn(s, _CardJob(s["id"]))[1] is not None

    text, _ = _spawn(s, _CardJob(s["id"]), behavior="deny", message="not on my server")
    assert text == "The user said not now to homelab. Carry on here. They added: not on my server"

    # In this chat, for this folder on homelab: no card for it here after, still one for another machine,
    # and still one for homelab in another chat of the same project.
    _spawn(s, _CardJob(s["id"]), answers=scope("chat"))
    later = _CardJob(s["id"])
    assert _spawn(s, later) == ("started on homelab", None) and later.events == []
    assert _spawn(s, _CardJob(s["id"]), node="buildbox")[1] is not None
    other = _chat(tmp_path)
    assert _spawn(other, _CardJob(other["id"]))[1] is not None
    # The chat's helper setting is untouched by it, and can't be read as an allow.
    assert channel.config_for(store.get_session(s["id"]))["helpers"] == "auto"


def test_who_may_and_where(tmp_path, paired):
    s = _chat(tmp_path)
    assert "spawn_on_node" in gateway.tool_names(s)
    # A chat a paired device runs here can't send work on to this machine's own peers: one hop.
    hop = store.create_session(CHAT, "/shop", cwd=str(tmp_path), origin="node:" + "c" * 32)
    assert "can't send work on" in node_helpers.refusal(store.get_session(hop["id"]))
    assert "spawn_on_node" not in gateway.tool_names(store.get_session(hop["id"]))

    p, why = node_helpers.plan(s, {"node": "nas", "tasks": [{"brief": "x"}]})
    assert p is None and "Paired: homelab, buildbox" in why
    # Writers need a copy of the code there, which "run" access can't make.
    p, why = node_helpers.plan(s, {"node": "buildbox", "tasks": [{"brief": "x", "write": True}]})
    assert p is None and "can't get a copy of the code" in why
    p, _ = node_helpers.plan(s, {"node": "buildbox", "tasks": [{"brief": "x"}]})
    assert p["project"] == "/shop"
    # A project only that machine has runs there in its own path; one named by the agent wins.
    remote = store.create_session(CHAT, f"@{LAB['id']}/srv/shop", cwd=str(tmp_path))
    assert node_helpers.project_there(remote, LAB["id"]) == "/srv/shop"
    p, _ = node_helpers.plan(s, {"node": "homelab", "project": "code/shop", "tasks": [{"brief": "x"}]})
    assert (p["project"], p["path"]) == ("/code/shop", "/srv/base/code/shop")

    paired.clear()
    assert "No other machine is paired" in node_helpers.refusal(s)
    assert "spawn_on_node" not in gateway.tool_names(s)


def test_a_helper_there_is_a_member_whose_turns_run_there_in_its_own_worktree(tmp_path, monkeypatch):
    calls, started = [], []

    def api(node, method, path, body=None, timeout=0, query=""):
        calls.append((method, path, body, query))
        if path == "/local/projects":
            return _projects(query)
        if path == "/local/git/worktree":
            return {"ok": True, "path": "/srv/base/.worktrees/shop-helper", "rel": "/.worktrees/shop-helper"}
        if path == "/local/sync/status":
            return {"head": "c0ffee" * 6 + "abcd"}
        raise AssertionError(path)

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat_id, prompt, imgs, **kw: started.append((prompt, kw)) or object())
    s = _chat(tmp_path)
    p, _ = node_helpers.plan(s, {"node": "homelab", "tasks": [{"brief": "fix the build", "name": "fixer", "write": True},
                                                               {"brief": "read the logs"}]})
    lines = node_helpers.start(s, p)
    assert lines[0].startswith("fixer started on homelab, in /srv/base/.worktrees/shop-helper, its own worktree of "
                               "/srv/base/shop (branch helper/fixer-")
    assert "read only" in lines[1]
    kids = store.members_of(s["id"])
    assert len(kids) == 2
    w = store.parse_member(kids[0]["member"])
    assert (w["node"], w["node_rel"], w["node_base"][:6]) == (LAB["id"], "/.worktrees/shop-helper", "c0ffee")
    m = node_run.meta(store.get_session(kids[0]["id"]))
    assert m["id"] == LAB["id"] and m["project"][LAB["id"]] == "/shop"
    assert m["cwd"] == {LAB["id"]: "/srv/base/.worktrees/shop-helper"}
    assert node_run.remote_of(store.get_session(kids[1]["id"])) == (LAB["id"], "/shop")
    assert node_run.meta(store.get_session(kids[1]["id"]))["cwd"] == {LAB["id"]: "/srv/base/shop"}
    prompt, kw = started[0]
    assert "You run on homelab" in prompt and "can't reach the other agents" in prompt and "fix the build" in prompt
    assert kw["origin"] == "helper" and kw["permission_mode"] != "plan"
    assert started[1][1]["permission_mode"] == "plan"


def test_the_node_session_is_made_in_the_helpers_folder_there(tmp_path, monkeypatch):
    got = {}
    monkeypatch.setattr(node_client, "api", lambda node, method, path, body=None, **k:
                        got.update(body=body) or {"session": {"id": "r1", "cwd": body["cwd"]}})
    s = _chat(tmp_path)
    m = node_run.set_node(s, LAB["id"], "/shop")
    m["cwd"] = {LAB["id"]: "/srv/base/.worktrees/x"}
    store.set_node(s["id"], m)

    class J:
        node, remote_sid = LAB["id"], None
    node_run._new_remote_session(J, s["id"], "/shop")  # noqa: SLF001
    assert got["body"] == {"project": "/shop", "cwd": "/srv/base/.worktrees/x"}


def _git(cwd, *a):
    env = {**os.environ, "GIT_AUTHOR_NAME": "T", "GIT_AUTHOR_EMAIL": "t@x.invalid",
           "GIT_COMMITTER_NAME": "T", "GIT_COMMITTER_EMAIL": "t@x.invalid"}
    return subprocess.run(["git", "-C", str(cwd), *a], check=True, capture_output=True, text=True, env=env).stdout


def test_a_writers_patch_has_its_new_files_and_commits_but_not_what_is_ignored(tmp_path):
    repo = tmp_path / "wt"
    repo.mkdir()
    (repo / "a.txt").write_text("one\n")
    (repo / ".gitignore").write_text("node_modules/\n")
    _git(tmp_path, "init", "-q", "-b", "main", str(repo))
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "first")
    base = _git(repo, "rev-parse", "HEAD").strip()
    (repo / "a.txt").write_text("one\ntwo\n")
    _git(repo, "commit", "-qam", "the helper committed anyway")
    (repo / "new.py").write_text("print(1)\n")
    (repo / "node_modules").mkdir()
    (repo / "node_modules" / "x.js").write_text("no\n")
    before = _git(repo, "status", "--porcelain")
    got = node_sync.patch(str(repo), base)
    assert "+two" in got["patch"] and "new.py" in got["patch"] and "node_modules" not in got["patch"]
    assert "2 files changed" in got["stat"]
    assert _git(repo, "status", "--porcelain") == before, "nothing there is touched"
    # And it applies where the chat is.
    here = tmp_path / "here"
    _git(tmp_path, "clone", "-q", str(repo), str(here))
    _git(here, "checkout", "-q", base)
    (tmp_path / "p.patch").write_text(got["patch"])
    _git(here, "apply", "--binary", str(tmp_path / "p.patch"))
    assert (here / "new.py").exists() and (here / "a.txt").read_text() == "one\ntwo\n"


def test_the_node_port_lets_through_only_what_this_needs():
    assert node_peer.allowed("work", "GET", "sync/patch") and not node_peer.allowed("run", "GET", "sync/patch")
    assert node_peer.allowed("run", "GET", "sysinfo") and not node_peer.allowed("run", "POST", "sysinfo")
    assert node_peer.allowed("work", "POST", "git/worktree") and not node_peer.allowed("run", "POST", "git/worktree")
    for sub in ("tree", "agents", "agents/activity"):          # a work device may read a chat's agents
        assert node_peer.allowed("work", "GET", sub) and not node_peer.allowed("run", "GET", sub)


def test_list_agents_shows_each_machines_load(tmp_path, monkeypatch):
    monkeypatch.setattr(node_client, "api", lambda node, method, path, **k: {
        "available": True, "cpu": 12, "mem_used": 3.1, "mem_total": 32.0, "mem_pct": 10, "load": 0.4})
    monkeypatch.setattr(node_helpers, "_stats", {})
    out = gateway._roster(_chat(tmp_path))  # noqa: SLF001
    assert "Machines for spawn_on_node:" in out
    assert "homelab: online, CPU 12%, RAM 3.1/32.0 GB (10%), load 0.4; readers and writers" in out
    assert "buildbox: online" in out and "readers only" in out


# ---- a chat that runs on a node: its agents, from there (agent_tree.trees) ----

def _on_lab(tmp_path):
    """A chat of this machine's whose turns run on LAB, where it is session r1."""
    s = _chat(tmp_path)
    node_run.set_node(s, LAB["id"])
    node_run.remember_remote(s["id"], LAB["id"], "r1")
    return store.get_session(s["id"])

def test_a_chat_on_a_node_lists_the_agents_it_has_there(tmp_path, monkeypatch):
    from bridge import agent_tree
    s = _on_lab(tmp_path)
    here = _chat(tmp_path)
    asked = []

    def api(node, method, path, body=None, timeout=15, query=""):
        asked.append((node, method, path, query))
        return {"trees": {"r1": [
            {"key": "r1:agent-1", "kind": "subagent", "name": "Audit", "session_id": "r1", "agent_id": "agent-1", "detail": True},
            {"key": "h9", "kind": "member", "name": "helper", "session_id": "h9", "detail": True},
        ]}}
    monkeypatch.setattr(node_client, "api", api)
    got = agent_tree.trees([s["id"], here["id"]], CHAT)
    assert asked == [(LAB["id"], "GET", "/local/tree", "ids=r1")], "one read per node, by its ids there"
    rows = got[s["id"]]
    assert [(r["name"], r["session_id"], r["detail"]) for r in rows] == [("Audit", s["id"], True), ("helper", None, False)], \
        "a subagent opens under this machine's chat; a helper there has nothing here to open"
    assert here["id"] not in got, "a chat here with no agents lists none"

    def down(*a, **k):
        raise node_client.NodeError("not answering")
    monkeypatch.setattr(node_client, "api", down)
    assert agent_tree.trees([s["id"]], CHAT) == {}, "a node that won't answer costs its rows, not the read"


def test_a_load_with_a_part_that_couldnt_be_measured_says_so():
    m = {"name": "attic", "online": True, "level": "run",
         "load": {"available": True, "cpu": None, "mem_used": 3.1, "mem_total": 32.0, "mem_pct": 10, "load": 0.4}}
    assert node_helpers.describe(m) == "attic: online, CPU not measured, RAM 3.1/32.0 GB (10%), load 0.4; readers only"


def test_a_machine_that_takes_anothers_name_or_id_never_gets_its_work(paired, monkeypatch):
    lab, box = paired
    monkeypatch.setattr(node_helpers, "_load", lambda n: None)
    assert node_helpers.find(" HomeLab ")["id"] == lab["id"]
    lab["name"] = "buildbox"                                # paired first, so it used to win
    assert node_helpers.find("buildbox") is None
    said = node_helpers.not_found("buildbox")
    assert "More than one" in said and "buildbox (aaaaaaaa)" in said and "buildbox (bbbbbbbb)" in said
    assert node_helpers.find("buildbox (bbbbbbbb)")["id"] == box["id"]
    assert [m["name"] for m in node_helpers.machines()] == ["buildbox (aaaaaaaa)", "buildbox (bbbbbbbb)"]
    assert "This machine" not in said
    paired.append({"id": "c" * 32, "name": "buildbox (bbbbbbbb)"})      # one that takes the other's label
    assert node_helpers.find("buildbox (bbbbbbbb)") is None
    paired.pop()
    lab["name"] = box["id"]
    assert node_helpers.find(box["id"])["id"] == box["id"], "an exact id wins over a name"


def test_a_machine_named_like_this_one_is_told_apart(paired, monkeypatch):
    lab, _ = paired
    monkeypatch.setattr(node_trust, "read", lambda: {"id": "f" * 32, "name": "Homelab", "remotes": paired})
    assert node_helpers.find("homelab") is None
    assert node_helpers.find("homelab (aaaaaaaa)")["id"] == lab["id"]
    assert "This machine is called that too" in node_helpers.not_found("homelab")


def test_the_card_tells_two_machines_of_one_name_apart(paired, tmp_path):
    lab, box = paired
    box["name"] = lab["name"]
    p, why = node_helpers.plan(_chat(tmp_path), {"node": box["id"], "tasks": [{"brief": "look"}]})
    assert why is None and p["node"] == box["id"]
    assert "homelab (bbbbbbbb)" in node_helpers.card_text(p)[0]
    p, why = node_helpers.plan(_chat(tmp_path), {"node": "homelab", "tasks": [{"brief": "look"}]})
    assert p is None and "More than one machine" in why


def test_a_name_that_came_to_mean_another_machine_says_so():
    shown = {"node": LAB["id"], "name": "homelab", "path": "/srv/app", "tasks": []}
    assert node_helpers.drifted(shown, dict(shown)) is None
    said = node_helpers.drifted(shown, {**shown, "node": BOX["id"], "name": "homelab (bbbbbbbb)"})
    assert "machine changed" in said and "homelab (bbbbbbbb)" in said
