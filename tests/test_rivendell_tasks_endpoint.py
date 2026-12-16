"""The RIVENDELL tab's two dashboard routes.

Socket-free via Handler.__new__. What is
under test is the wiring: a project resolves to its checkout's remotes' slugs
before Rivendell is asked, a checkout without one never reaches Rivendell, and
IMPLEMENT's failures come back as the one line req() throws.
Run: python -m pytest tests/test_rivendell_tasks_endpoint.py -v"""

import os
import subprocess
import sys
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import config, rivendell  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402


def _dash():
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def dget(path):
    h, box = _dash()
    u = urlparse(path)
    h._get_api(u.path, parse_qs(u.query))
    return box


def dpost(path, body):
    h, box = _dash()
    h._post_api(path, body)
    return box


def _repo(tmp_path, origin=None, name=None):
    name = name or tmp_path.name
    d = os.path.join(config.BASE_PATH, name)
    os.makedirs(d, exist_ok=True)
    subprocess.run(["git", "init", "-q", d], check=True)
    if origin:
        subprocess.run(["git", "-C", d, "remote", "add", "origin", origin], check=True)
    return name


@pytest.fixture
def asked(monkeypatch):
    """rivendell.tasks stubbed: the slugs it was asked for."""
    slugs = []

    def tasks(slug):
        slugs.append(slug)
        return {"instances": 1, "projects": [{"id": "p1"}], "tasks": [{"id": "t1"}], "errors": []}
    monkeypatch.setattr(rivendell, "tasks", tasks)
    return slugs


def test_tasks_asks_rivendell_for_every_remote_of_a_checkout_inside_the_workspace(tmp_path, asked, monkeypatch):
    rel = _repo(tmp_path, "git@github.com:Acme/App.git")
    r = dget(f"/local/rivendell/tasks?project={rel}")
    assert r["code"] == 200
    assert asked == ["Acme/App"]
    assert r["obj"]["slug"] == "Acme/App" and r["obj"]["tasks"] == [{"id": "t1"}]
    r = dget("/local/rivendell/tasks?project=../../etc")
    assert r["code"] == 400 and asked == ["Acme/App"]

    # An NR checkout: origin is the ainurdev copy no board links; the nr remote names the one that is.
    rel = _repo(tmp_path, "git@github.com:ainurdev/apex-app.git", name=tmp_path.name + "-nr")
    subprocess.run(["git", "-C", os.path.join(config.BASE_PATH, rel), "remote", "add", "nr",
                    "git@github.com:nationalerijschool/app.git"], check=True)
    answers = {"ainurdev/apex-app": {"instances": 1, "projects": [], "tasks": [], "errors": []},
               "nationalerijschool/app": {"instances": 1, "projects": [{"id": "nr"}],
                                          "tasks": [{"id": "t1"}], "errors": []}}
    monkeypatch.setattr(rivendell, "tasks", lambda slug: answers[slug])
    r = dget(f"/local/rivendell/tasks?project={rel}")
    assert r["obj"]["slug"] == "nationalerijschool/app" and r["obj"]["tasks"] == [{"id": "t1"}]


@pytest.fixture
def every(monkeypatch):
    """rivendell.everywhere stubbed: how often it was asked."""
    n = []
    monkeypatch.setattr(rivendell, "everywhere", lambda: n.append(1) or
                        {"instances": 1, "projects": [], "tasks": [{"id": "mine"}], "errors": []})
    return n


def test_tasks_show_yours_everywhere_without_a_linked_repo_but_not_over_a_failing_link(tmp_path, asked, monkeypatch, every):
    rel = _repo(tmp_path)                                         # no GitHub origin: Rivendell isn't asked
    r = dget(f"/local/rivendell/tasks?project={rel}")
    assert r["code"] == 200 and r["obj"]["slug"] is None and r["obj"]["everywhere"] is True
    assert r["obj"]["tasks"] == [{"id": "mine"}] and asked == [] and every == [1]

    rel = _repo(tmp_path, "git@github.com:Acme/App.git", name=tmp_path.name + "-gh")
    monkeypatch.setattr(rivendell, "tasks", lambda slug: {"instances": 1, "projects": [], "tasks": [], "errors": []})
    r = dget(f"/local/rivendell/tasks?project={rel}")              # no project links it
    assert r["obj"]["everywhere"] is True and r["obj"]["slug"] == "Acme/App" and every == [1, 1]

    # A rejected token must still show its banner, not a quiet everywhere list.
    err = {"instance_id": "a", "instance": "prod", "error": "token_rejected", "detail": "x"}
    monkeypatch.setattr(rivendell, "tasks", lambda slug: {"instances": 1, "projects": [], "tasks": [], "errors": [err]})
    r = dget(f"/local/rivendell/tasks?project={rel}")
    assert "everywhere" not in r["obj"] and r["obj"]["errors"] == [err] and every == [1, 1]


def test_implement_relays_to_the_instance_and_its_failures_are_the_line_req_throws(monkeypatch):
    calls = []
    monkeypatch.setattr(rivendell, "implement",
                        lambda iid, tid, note="": calls.append((iid, tid, note)) or {"id": "r7", "status": "PENDING"})
    r = dpost("/local/rivendell/implement", {"instance_id": "a", "task_id": "t1"})
    assert r["code"] == 200 and r["obj"] == {"ok": True, "request": {"id": "r7", "status": "PENDING"}}
    dpost("/local/rivendell/implement", {"instance_id": "a", "task_id": "t1", "note": "use .env"})
    assert calls == [("a", "t1", ""), ("a", "t1", "use .env")]
    assert dpost("/local/rivendell/implement", {"instance_id": "a"})["code"] == 400
    assert len(calls) == 2                                        # needs both ids

    def refuse(iid, tid, note=""):
        raise rivendell.TasksError("refused", "No repository is linked to this task's project.")
    monkeypatch.setattr(rivendell, "implement", refuse)
    r = dpost("/local/rivendell/implement", {"instance_id": "a", "task_id": "t1"})
    assert r == {"code": 400, "obj": {"error": "No repository is linked to this task's project.", "code": "refused"}}

    def down(iid, tid, note=""):
        raise rivendell.TasksError("unreachable", "unreachable: connection refused")
    monkeypatch.setattr(rivendell, "implement", down)
    assert dpost("/local/rivendell/implement", {"instance_id": "a", "task_id": "t1"})["code"] == 502


def test_test_link_relays_to_the_instance(monkeypatch):
    calls = []
    monkeypatch.setattr(rivendell, "test_link", lambda iid, job=False: calls.append((iid, job))
                        or {"ok": True, "rtt_ms": 12, "detail": "", "at": 1.0})
    r = dpost("/local/rivendell/test", {"instance_id": "a"})
    assert r["code"] == 200 and r["obj"]["rtt_ms"] == 12
    dpost("/local/rivendell/test", {"instance_id": "a", "job": True})     # the job round trip
    assert calls == [("a", False), ("a", True)]
    monkeypatch.setattr(rivendell, "test_link", lambda iid, job=False: None)
    r = dpost("/local/rivendell/test", {"instance_id": "a"})
    assert r["code"] == 409 and r["obj"] == {"error": "that Rivendell connection is off"}


def test_task_and_todolist_relay_to_the_instance_and_need_both_ids(monkeypatch):
    monkeypatch.setattr(rivendell, "task_detail", lambda iid, tid: {"asked": [iid, tid]})
    assert dget("/local/rivendell/task?instance_id=a&task_id=t1") == {"code": 200, "obj": {"asked": ["a", "t1"]}}
    monkeypatch.setattr(rivendell, "todolist", lambda iid, pid: {"asked": [iid, pid]})
    assert dget("/local/rivendell/todolist?instance_id=a&project_id=p1") == \
        {"code": 200, "obj": {"todolist": {"asked": ["a", "p1"]}}}
    monkeypatch.setattr(rivendell, "task_detail", lambda iid, tid: pytest.fail("must not be called"))
    monkeypatch.setattr(rivendell, "todolist", lambda iid, pid: pytest.fail("must not be called"))
    assert dget("/local/rivendell/task?instance_id=a")["code"] == 400
    assert dget("/local/rivendell/todolist?project_id=p1")["code"] == 400

    def gone(iid, tid):
        raise rivendell.TasksError("refused", "Task not found.")
    monkeypatch.setattr(rivendell, "task_detail", gone)
    r = dget("/local/rivendell/task?instance_id=a&task_id=t1")
    assert r == {"code": 400, "obj": {"error": "Task not found.", "code": "refused"}}


# --- the goals MCP's ListRivendellTasks / CreateRivendellTask ------------------

@pytest.fixture
def work(monkeypatch):
    """rivendell.work_list / work_create stubbed: the folder (and fields) each got."""
    seen = []
    monkeypatch.setattr(rivendell, "work_list", lambda path: seen.append(("list", path)) or "the list")
    monkeypatch.setattr(rivendell, "work_create", lambda path, title, description="", board="":
                        seen.append(("create", path, title, description, board)) or "created")
    return seen


def _bound(tmp_path, name=None, **kw):
    """A dashboard session in a repo under the workspace, bound to a claude session id."""
    from bridge import store
    store.init()
    rel = _repo(tmp_path, name=name)
    s = store.create_session(config.DASH_CHAT_ID, "/" + rel, **kw)
    store.set_claude_session_id(s["id"], "csid-" + s["id"])
    return s, os.path.realpath(os.path.join(config.BASE_PATH, rel)), "csid-" + s["id"]


def test_work_lists_and_creates_in_the_sessions_folder_repo_or_worktree(tmp_path, work):
    from bridge import store
    s, d, csid = _bound(tmp_path)
    r = dpost("/local/rivendell/work", {"claude_session_id": csid, "action": "list"})
    assert r["obj"] == {"text": "the list"}
    os.makedirs(os.path.join(d, "sub"))
    dpost("/local/rivendell/work", {"claude_session_id": csid, "repo": "sub"})   # resolved against its folder
    r = dpost("/local/rivendell/work", {"claude_session_id": csid, "action": "create",
                                        "title": "Add audit log", "description": "Why.", "board": "Elvou"})
    assert r["obj"] == {"text": "created"}
    wt = os.path.join(config.BASE_PATH, ".worktrees", tmp_path.name + "-wt")
    os.makedirs(wt)
    store.set_work_cwd(s["id"], wt)                                              # the worktree it moved into
    dpost("/local/rivendell/work", {"claude_session_id": csid})
    assert work == [("list", d), ("list", os.path.join(d, "sub")),
                    ("create", d, "Add audit log", "Why.", "Elvou"), ("list", os.path.realpath(wt))]


def test_work_refuses_outside_the_workspace_rivendells_own_runs_and_an_unknown_session(tmp_path, work):
    _, _, csid = _bound(tmp_path)
    r = dpost("/local/rivendell/work", {"claude_session_id": csid, "repo": "/etc"})
    assert "inside the workspace" in r["obj"]["text"]
    _, _, csid = _bound(tmp_path, name=tmp_path.name + "-rv", origin="rivendell:a")
    r = dpost("/local/rivendell/work", {"claude_session_id": csid, "action": "create", "title": "x"})
    assert "Rivendell's own runs" in r["obj"]["text"]
    r = dpost("/local/rivendell/work", {"claude_session_id": "nope"})
    assert "No session is bound" in r["obj"]["text"]
    assert work == []
