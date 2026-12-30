"""The Butler's dashboard inspects the actual checkout without moving the session."""

import subprocess
from contextlib import closing
from pathlib import Path
from urllib.parse import parse_qs

from bridge import butler, git_inspect, node_client, spinoff_follow, store
from bridge.dashboard.server import Handler
from tests.test_spinoffs import CHAT, world  # noqa: F401


def git(cwd, *args):
    return subprocess.check_output(["git", "-C", str(cwd), "-c", "user.name=Demo",
                                    "-c", "user.email=t@example.invalid", *args], text=True).strip()


def request(s, route="inspect", via="", **params):
    h = Handler.__new__(Handler)
    h.headers = {"X-Mystical-Via-Node": via}
    h._json = lambda obj, code=200: (code, obj)
    return h._get_api("/local/git/" + route, {k: [v] for k, v in dict(session=s["id"], **params).items()})


def tid(w, n=1):
    return w.s["id"] + str(n)


def task(w, n, tree=None):
    child = store.create_session(CHAT, "/shop", cwd=w.shop)
    if tree:
        store.set_work_cwd(child["id"], str(tree))
    with closing(store._connect()) as db:
        db.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,created,updated) "
                   "VALUES(?,?,?,'Tax','running',?,1,1)", (tid(w, n), w.s["id"], n, child["id"]))
    return child["id"]


def worktree(w):
    git(w.shop, "branch", "-M", "main")
    tree = Path(w.base) / "billing"
    git(w.shop, "worktree", "add", "-qb", "feat/billing", str(tree))
    return tree


def test_task_git_follows_shell_worktree_and_reads_a_shared_checkout_once(world, monkeypatch):
    w = world
    tree = worktree(w)
    first = task(w, 1, tree)
    task(w, 2, tree)
    task(w, 3)
    (tree / "report.txt").write_text("new report\n")
    (tree / "a").write_text("one\n")
    git(tree, "add", "a")
    calls = []
    read = git_inspect._state
    monkeypatch.setattr(git_inspect, "_state", lambda cwd, **kw: calls.append(cwd) or read(cwd, **kw))
    status, board = request(w.s, "tasks")
    assert status == 200 and sorted(calls) == sorted([w.shop, str(tree)])
    rows = board["tasks"]
    assert rows[tid(world)] == rows[tid(w, 2)]
    assert rows[tid(world)]["shared"] == [1, 2] and rows[tid(world)]["dirty"] == 2
    assert rows[tid(world)]["branch"] == "feat/billing" and rows[tid(world)]["tree"] == "/billing"
    assert rows[tid(w, 3)]["main"] and rows[tid(w, 3)]["dirty"] == 0 and "shared" not in rows[tid(w, 3)]
    monkeypatch.setattr(spinoff_follow, "_pr", lambda *a: None)
    assert spinoff_follow.facts(first, wait=False)["branch"] == "feat/billing"
    q = dict(task=tid(world), tree="/billing", expected="feat/billing")
    assert {f["path"] for f in request(w.s, **q)[1]["files"]} == {"report.txt", "a"}
    assert "+new report" in request(w.s, **q, path="report.txt")[1]["diff"]
    assert "+one" in request(w.s, **q, path="a")[1]["diff"]
    assert git(w.shop, "branch", "--show-current") == "main"
    assert store.get_session(first)["work_cwd"] == str(tree)
    assert store.get_session(w.s["id"])["cwd"] == w.shop


def test_push_counts_use_the_upstream_and_no_upstream_means_only_vs_base(world):
    w = world
    tree = worktree(w)
    task(w, 1, tree)
    (tree / "a").write_text("first\n")
    git(tree, "add", "a")
    git(tree, "commit", "-qm", "One")
    row = request(w.s, "tasks")[1]["tasks"][tid(world)]
    assert row["local"] == 1 and not row["upstream"] and not row["shipped"]
    git(tree, "update-ref", "refs/remotes/origin/feat/billing", "HEAD")
    git(tree, "branch", "--set-upstream-to=origin/feat/billing")
    (tree / "a").write_text("second\n")
    git(tree, "commit", "-qam", "Two")
    row = request(w.s, "tasks")[1]["tasks"][tid(world)]
    assert row["local"] == row["shipped"] == 1 and row["upstream"] == "origin/feat/billing"
    view = request(w.s, task=tid(world))[1]
    assert view["published"][0]["subject"] == "One" and view["commits"][0]["subject"] == "Two"
    sha = view["commits"][0]["sha"]
    assert request(w.s, task=tid(world), sha=sha)[1]["files"][0]["name"] == "a"
    assert "+second" in request(w.s, task=tid(world), sha=sha, path="a")[1]["diff"]


def test_branch_only_uses_the_fork_even_when_main_moves_and_leaves_main_alone(world):
    w = world
    tree = worktree(w)
    (tree / "a").write_text("feature\n")
    git(tree, "add", "a")
    git(tree, "commit", "-qm", "First")
    git(w.shop, "branch", "review", "feat/billing")
    (Path(w.shop) / "main.txt").write_text("different\n")
    git(w.shop, "add", "main.txt")
    git(w.shop, "commit", "-qm", "Main moved")
    before = git(w.shop, "rev-parse", "HEAD")
    home = request(w.s)[1]
    ref = "refs/heads/review"
    assert ref in home["refs"] and "refs/heads/feat/billing" not in home["refs"]
    assert {t["path"] for t in home["trees"]} == {"/shop", "/billing"}
    assert request(w.s, tree="/billing")[1]["branch"] == "feat/billing"
    view = request(w.s, ref=ref)[1]
    assert [f["name"] for f in view["comparison"]] == ["a"]
    assert view["count"] == 1 and "files" not in view
    assert "+feature" in request(w.s, ref=ref, path="a")[1]["diff"]
    assert git(w.shop, "rev-parse", "HEAD") == before and not git(w.shop, "status", "--porcelain")


def test_missing_moved_and_unrelated_checkouts_never_resolve_to_main(world):
    w = world
    tree = worktree(w)
    task(w, 1, tree)
    assert request(w.s, tree="/ainur/rivendell")[0] == 409
    assert request(w.s, task=tid(world), expected="elsewhere")[0] == 409
    assert request(w.s, ref="--stat")[0] == 409
    assert request(w.s, ref="refs/heads/main", tree="/shop")[0] == 409
    assert request(w.s, sha="--stat")[0] == 400
    assert request(w.s, path="../file")[0] == 400
    git(w.shop, "worktree", "remove", str(tree))
    assert request(w.s, task=tid(world))[0] == request(w.s, tree="/billing")[0] == 409
    assert request(w.s, "tasks")[1]["tasks"][tid(world)]["error"]


def test_task_belongs_to_the_requested_chat_and_device(world):
    w = world
    task(w, 1)
    other = store.create_session(CHAT, "/shop", cwd=w.shop)
    assert request(other, task=tid(world))[0] == 404
    assert request(store.create_session(CHAT + 1, "/shop", cwd=w.shop))[0] == 404
    assert request(w.s, via="guest")[0] == request(w.s, "tasks", via="guest")[0] == 404


def test_remote_session_forwards_on_its_own_machine_only(world, monkeypatch):
    w = world
    child = task(w, 1)
    monkeypatch.setattr(butler, "_node_name", lambda node: "Arda")
    monkeypatch.setattr(butler, "_remote", lambda s: ("arda", "there") if s["id"] == child else None)
    calls = []

    def api(node, method, path, query, timeout):
        calls.append((node, method, path, parse_qs(query)))
        return {"tree": "/other-machine"}

    monkeypatch.setattr(node_client, "api", api)
    assert request(w.s, "tasks")[1]["tasks"][tid(world)]["node"] == "Arda"
    assert request(w.s, task=tid(world), path="f.txt")[1]["tree"] == "/other-machine"
    assert calls == [("arda", "GET", "/local/git/inspect", {"session": ["there"], "summary": ["1"], "changes": ["1"]}),
                     ("arda", "GET", "/local/git/inspect", {"session": ["there"], "path": ["f.txt"]})]
    assert git_inspect.get(w.s, "/local/git/inspect", {"task": tid(world)}, "another-node")[1] == 409
    assert len(calls) == 2
    monkeypatch.setattr(butler, "_remote", lambda s: ("arda", "remote-butler"))

    def offline(*a, **kw):
        raise node_client.NodeError("offline")

    monkeypatch.setattr(node_client, "api", offline)
    assert request(w.s, "tasks") == (503, {"error": "Arda offline"})


def test_receipt_requires_a_matching_tool_and_successful_output(world):
    sid = task(world, 1)
    store.start_turn(sid, "turn", "Commit it", [])
    def tool(key, cmd, out, error=False):
        store.append_event(sid, "turn", {"type": "tool", "id": key, "name": "Bash", "detail": cmd})
        store.append_event(sid, "turn", {"type": "tool_done", "id": key, "output": out, "is_error": error})

    def receipt():
        return request(world.s, task=tid(world), receipt="1")[1]["receipt"]

    text = "[main 1234567] Tax\n 4 files changed, 42 insertions(+)"
    tool("a", "cat log", text)
    tool("b", "git commit", text, True)
    assert receipt() is None
    tool("c", "git commit -am Tax", text)
    assert receipt()["kind"] == "commit" and receipt()["count"] == 4 and receipt()["sha"] == "1234567"
    old = git(world.shop, "rev-parse", "--short", "HEAD")
    git(world.shop, "commit", "--allow-empty", "-qm", "one")
    new = git(world.shop, "rev-parse", "--short", "HEAD")
    tool("d", "git push", f"   {old}..{new}  main -> main")
    assert receipt()["kind"] == "push" and receipt()["count"] == 1


def test_a_large_folded_board_skips_hidden_trees_but_knows_who_shares_one(world, monkeypatch):
    w = world
    tree = worktree(w)
    with closing(store._connect()) as db:
        db.execute("BEGIN")
        for seq in range(1, 201):
            child = tid(w, seq)
            db.execute("INSERT INTO sessions(id,chat_id,project,cwd,created,updated) VALUES(?,?,?,?,1,1)",
                       (child, CHAT, "/shop", str(tree) if seq in (1, 200) else w.shop))
            db.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,session,created,updated) "
                       "VALUES(?,?,?,'Tax',?,?,1,1)", (child, w.s["id"], seq, "running" if seq == 1 else "done", child))
        db.execute("COMMIT")
    calls = []
    read = git_inspect._state
    monkeypatch.setattr(git_inspect, "_state", lambda cwd: calls.append(cwd) or read(cwd))
    rows = request(w.s, "tasks", visible="1")[1]["tasks"]
    assert list(rows) == [tid(w)] and rows[tid(w)]["shared"] == [1, 200]
    assert calls == [str(tree)]
    calls.clear()
    rows = request(w.s, "tasks")[1]["tasks"]
    assert len(rows) == 200 and len(calls) == 2


def test_a_local_commit_on_the_default_branch_without_an_upstream(world):
    w = world
    git(w.shop, "branch", "-M", "main")
    git(w.shop, "update-ref", "refs/remotes/origin/main", "HEAD")
    git(w.shop, "commit", "--allow-empty", "-qm", "Not on the remote")
    view = request(w.s)[1]
    assert not view["upstream"] and not view["base"] and view["local"] == 1
    assert [c["subject"] for c in view["commits"]] == ["Not on the remote"]


def test_split_reads_the_right_pair_for_a_worktree_branch_and_commit(world):
    w = world
    path = Path(w.shop) / "same.txt"
    path.write_text("common\n")
    git(w.shop, "add", path.name)
    git(w.shop, "commit", "-qm", "Common base")
    tree = worktree(w)
    task(w, 1, tree)
    source = dict(task=tid(w), tree="/billing", expected="feat/billing", path=path.name, pane="1")
    (tree / path.name).write_text("first\n")
    git(tree, "commit", "-qam", "First")
    (tree / path.name).write_text("second\n")
    git(tree, "commit", "-qam", "Second")
    sha = git(tree, "rev-parse", "--short", "HEAD")
    git(tree, "branch", "review")
    (tree / path.name).write_text("working\n")
    path.write_text("new main\n")
    git(w.shop, "commit", "-qam", "Move main")
    path.write_text("uncommitted on main\n")
    assert request(w.s, **source) == (200, {"before": "second\n", "after": "working\n"})
    assert request(w.s, **source, sha=sha) == (200, {"before": "first\n", "after": "second\n"})
    assert request(w.s, ref="refs/heads/review", path=path.name, pane="1") == (
        200, {"before": "common\n", "after": "second\n"})
    assert request(w.s, ref="refs/heads/review", path=path.name, pane="1", sha=sha) == (
        200, {"before": "first\n", "after": "second\n"})
    assert path.read_text() == "uncommitted on main\n"
    assert git(w.shop, "branch", "--show-current") == "main"
    git(tree, "branch", "-m", "renamed")
    assert request(w.s, **source)[0] == 409


def test_split_reads_additions_and_deletions_and_rejects_unsafe_paths(world):
    w = world
    file = Path(w.shop) / "read me.txt"
    params = dict(path=file.name, pane="1")
    file.write_text("new\n")
    assert request(w.s, **params)[1] == {"before": "", "after": "new\n"}
    git(w.shop, "add", file.name)
    git(w.shop, "commit", "-qm", "Add file")
    file.unlink()
    assert request(w.s, **params)[1] == {"before": "new\n", "after": ""}
    git(w.shop, "commit", "-qam", "Delete file")
    sha = git(w.shop, "rev-parse", "--short", "HEAD")
    assert request(w.s, **params, sha=sha)[1] == {"before": "new\n", "after": ""}
    assert request(w.s, **params)[0] == 409
    file.write_bytes(b"binary\x00data")
    assert request(w.s, **params)[0] == 422
    for path in ("../file", ".git/config"):
        assert request(w.s, pane="1", path=path)[0] == 400


def test_a_board_does_not_ask_git_the_same_thing_for_every_checkout(world, monkeypatch):
    """22 checkouts took 124 programs a read (Sentry: GET /local/git/tasks): each asked for the repo's default
    branch, and the overlap check asked again what the list had just been told."""
    w = world
    git(w.shop, "branch", "-M", "main")
    for n in range(1, 7):
        tree = Path(w.base) / f"t{n}"
        git(w.shop, "worktree", "add", "-qb", f"feat/{n}", str(tree))
        task(w, n, tree)
    ran, run = [], subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, *a, **k: (ran.append(tuple(cmd)), run(cmd, *a, **k))[1])
    got = request(w.s, "tasks")[1]
    assert len(got["tasks"]) == 6 and "error" not in got["overlap"]
    most = max(ran, key=ran.count)
    assert ran.count(most) <= 4, most         # one per thread of the pool, when they all start with it
    assert all(ran.count(c) == 1 for c in ran if c[2] != w.shop)
