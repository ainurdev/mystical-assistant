"""A chat's uncommitted work on another machine, brought here (bridge/node_sync.py).

Two projects roots in one test stand for the two machines: the node's answers are
node_sync.serve() run against "there", reached through fakes of node_client."""

import json
import os
import shutil
import subprocess
import tempfile
from urllib.parse import parse_qs

import pytest

from bridge import config, node_client, node_sync

NODE = "a3c059110e1f43e39d4bb5ec4ad8fd8f"
ENV = {**os.environ, "GIT_AUTHOR_NAME": "T", "GIT_AUTHOR_EMAIL": "t@x.invalid",
       "GIT_COMMITTER_NAME": "T", "GIT_COMMITTER_EMAIL": "t@x.invalid"}


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True, env=ENV).stdout


def write(p, text):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)


@pytest.fixture
def machines(tmp_path, monkeypatch):
    there, here = tmp_path / "there", tmp_path / "here"
    there.mkdir()
    here.mkdir()
    monkeypatch.setattr(config, "BASE_PATH", str(here))
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "state" / "bridge.db"))
    node_sync._status_cache.clear()

    def serve(sub, query):
        old = config.BASE_PATH
        config.BASE_PATH = str(there)
        try:
            return node_sync.serve(sub, parse_qs(query), lambda sid: None)
        finally:
            config.BASE_PATH = old

    def api(node, method, path, body=None, timeout=0, query=""):
        got, code, _ = serve(path[len("/local/sync/"):], query)
        if code != 200:
            raise node_client.NodeError(got.get("error", "no"), code)
        return got

    def call(node, method, path, body=None, timeout=0, query=""):
        got, code, ctype = serve(path[len("/node/api/sync/"):], query)
        return code, got if isinstance(got, bytes) else json.dumps(got).encode(), ctype

    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_client, "call", call)
    return there, here


_template = []


def _repo_there(there, remote=None):
    """there/app: a copy of a one-commit repo built once per process (it has no remote,
    so nothing in it names a path), and pushed to `remote` when one is given."""
    if not _template:
        from pathlib import Path
        src = Path(tempfile.mkdtemp()) / "app"
        write(src / "README.md", "one\n")
        write(src / "gone.txt", "bye\n")
        write(src / ".gitignore", "node_modules/\n")
        git(src.parent, "init", "-q", "-b", "main", str(src))
        git(src, "add", ".")
        git(src, "commit", "-q", "-m", "first")
        _template.append(src)
    app = there / "app"
    shutil.copytree(_template[0], app, symlinks=True)
    git(app, "update-index", "-q", "--refresh")
    if remote:
        git(app, "remote", "add", "origin", str(remote))
        git(app, "push", "-q", "origin", "main")
    return app


def _work(app):
    """Uncommitted work: an edit, a new file, a deletion, and an ignored file that must not travel."""
    write(app / "README.md", "one\ntwo\n")
    write(app / "src" / "new.py", "print('new')\n")
    (app / "gone.txt").unlink()
    write(app / "node_modules" / "x.js", "ignored\n")


def _same_state(dst, head):
    assert git(dst, "rev-parse", "HEAD").strip() == head
    assert (dst / "README.md").read_text() == "one\ntwo\n"
    assert (dst / "src" / "new.py").read_text() == "print('new')\n"
    assert not (dst / "gone.txt").exists()
    assert not (dst / "node_modules").exists(), "ignored files stay there"
    st = git(dst, "status", "--porcelain", "-uall")
    assert " M README.md" in st and "?? src/new.py" in st and " D gone.txt" in st, st


def _go(action):
    return node_sync._run(NODE, "/app", "", action, lambda s: None)


def test_a_worktree_of_your_copy_in_the_exact_state_there_and_the_work_there_never_changes(machines):
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    _work(app)
    before = git(app, "status", "--porcelain", "-uall")
    st = node_sync.snapshot(str(app))
    assert st["files"] == 3 and st["snap"] != st["head"]
    assert git(app, "status", "--porcelain", "-uall") == before, "index and files as they were"
    assert git(app, "rev-parse", "HEAD").strip() == st["head"]
    plan = node_sync.plan(NODE, "/app")
    assert plan["actions"] == ["worktree", "match"] and plan["here"]["has_head"]
    rec = _go("worktree")
    wt = rec["path"]
    _same_state(__import__("pathlib").Path(wt), git(app, "rev-parse", "HEAD").strip())
    assert git(here / "app", "status", "--porcelain") == "", "your checkout untouched"
    assert rec["branch"].startswith("sync/")


def test_matching_your_checkout_sets_your_work_aside_and_undo_brings_it_back(machines):
    there, here = machines
    app = _repo_there(there)
    mine = here / "app"
    git(here, "clone", "-q", str(app), str(mine))
    git(mine, "checkout", "-q", "-b", "mine")
    write(mine / "notes.txt", "my own\n")
    _work(app)
    rec = _go("match")
    node_sync._save({node_sync._key(NODE, "/app"): rec})
    _same_state(mine, git(app, "rev-parse", "HEAD").strip())
    assert git(mine, "symbolic-ref", "--short", "HEAD").strip() == "main"
    node_sync.undo(NODE, "/app")
    assert git(mine, "symbolic-ref", "--short", "HEAD").strip() == "mine"
    assert (mine / "notes.txt").read_text() == "my own\n"
    assert not (mine / "src" / "new.py").exists()
    assert "set aside by undo" in git(mine, "stash", "list"), "the synced state isn't lost either"


def test_a_branch_of_yours_pointing_elsewhere_is_never_moved(machines):
    there, here = machines
    app = _repo_there(there)
    mine = here / "app"
    git(here, "clone", "-q", str(app), str(mine))
    write(mine / "local.txt", "x\n")
    git(mine, "add", ".")
    git(mine, "commit", "-q", "-m", "mine on main")
    mine_main = git(mine, "rev-parse", "main").strip()
    _work(app)
    _go("match")
    assert git(mine, "rev-parse", "main").strip() == mine_main
    assert git(mine, "rev-parse", "HEAD").strip() == git(app, "rev-parse", "HEAD").strip(), "detached at theirs"


def test_not_here_with_a_remote_is_cloned_then_matched_with_unpushed_commits(machines, tmp_path):
    there, here = machines
    bare = tmp_path / "origin.git"
    git(tmp_path, "init", "-q", "--bare", str(bare))
    app = _repo_there(there, remote=bare)
    write(app / "later.txt", "not pushed\n")
    git(app, "add", ".")
    git(app, "commit", "-q", "-m", "unpushed")
    _work(app)
    assert node_sync.plan(NODE, "/app")["actions"] == ["clone"]
    rec = _go("clone")
    dst = __import__("pathlib").Path(rec["path"])
    assert dst == here / "app"
    _same_state(dst, git(app, "rev-parse", "HEAD").strip())
    assert (dst / "later.txt").exists()
    assert git(dst, "symbolic-ref", "--short", "HEAD").strip() == "main"


def test_not_here_without_a_remote_comes_with_its_history(machines):
    there, here = machines
    app = _repo_there(there)
    _work(app)
    assert node_sync.plan(NODE, "/app")["actions"] == ["copy"]
    rec = _go("copy")
    dst = __import__("pathlib").Path(rec["path"])
    _same_state(dst, git(app, "rev-parse", "HEAD").strip())
    assert "first" in git(dst, "log", "--format=%s")


def test_a_folder_outside_git_copies_only_what_differs(machines):
    there, here = machines
    site = there / "app"
    write(site / "index.html", "<h1>hi</h1>\n")
    write(site / "a" / "b.txt", "b\n")
    write(site / "node_modules" / "x.js", "skip\n")
    assert node_sync.plan(NODE, "/app")["actions"] == ["files"]
    rec = node_sync._copy_files(NODE, "/app", "", lambda s: None)
    node_sync._save({node_sync._key(NODE, "/app"): rec})
    dst = here / "app"
    assert (dst / "index.html").read_text() == "<h1>hi</h1>\n" and (dst / "a" / "b.txt").exists()
    assert not (dst / "node_modules").exists()
    write(dst / "mine.txt", "mine\n")
    (site / "a" / "b.txt").unlink()
    node_sync._status_cache.clear()
    node_sync._copy_files(NODE, "/app", "", lambda s: None)
    assert not (dst / "a" / "b.txt").exists(), "gone there, gone here"
    assert (dst / "mine.txt").exists(), "never copied, never deleted"


def test_nothing_outside_the_project_is_read(machines, tmp_path):
    there, _ = machines
    app = _repo_there(there)
    (tmp_path / "secret").write_text("s")
    os.symlink(tmp_path / "secret", app / "link")
    for rel in ("../secret", "/etc/passwd", "link", "a/../../secret", ""):
        assert node_sync.blob(str(app), rel, 0) is None, rel
    got, code, _ = node_sync.serve("status", {"project": ["/../.."]}, lambda s: None)
    assert code == 404
    # the node port lets sync reads through at work only
    from bridge import node_peer
    assert node_peer.allowed("work", "GET", "sync/bundle")
    assert not node_peer.allowed("run", "GET", "sync/bundle")
    assert not node_peer.allowed("work", "POST", "sync/bundle")


def test_a_branch_behind_moves_forward_and_undo_moves_it_back(machines):
    there, here = machines
    app = _repo_there(there)
    mine = here / "app"
    git(here, "clone", "-q", str(app), str(mine))
    was = git(mine, "rev-parse", "main").strip()
    write(app / "later.txt", "x\n")
    git(app, "add", ".")
    git(app, "commit", "-q", "-m", "later")
    _work(app)
    rec = _go("match")
    node_sync._save({node_sync._key(NODE, "/app"): rec})
    assert git(mine, "symbolic-ref", "--short", "HEAD").strip() == "main"
    _same_state(mine, git(app, "rev-parse", "HEAD").strip())
    node_sync.undo(NODE, "/app")
    assert git(mine, "rev-parse", "main").strip() == was and git(mine, "status", "--porcelain") == ""


def _synced(node, action="worktree"):
    rec = node_sync._run(node, "/app", "", action, lambda s: None)
    node_sync._save({**node_sync._load(), node_sync._key(node, "/app"): rec})
    return rec


def _old(rec):
    """As a sync before `own` left it."""
    return {k: v for k, v in rec.items() if k != "own"}


def _named(monkeypatch, names):
    from bridge import node_trust
    monkeypatch.setattr(node_trust, "remote", lambda n: {"id": n, "name": names[n]})


def test_two_nodes_of_one_name_keep_a_worktree_each(machines, monkeypatch):
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    _work(app)
    names = {"a" * 32: "homelab", "b" * 32: "homelab"}
    _named(monkeypatch, names)
    one = _synced("a" * 32)
    write(__import__("pathlib").Path(one["path"]) / "mine.txt", "x\n")
    two = _synced("b" * 32)
    assert one["path"] != two["path"] and one["branch"] != two["branch"]
    assert os.path.exists(os.path.join(one["path"], "mine.txt"))
    refs = git(here / "app", "for-each-ref", "--format=%(refname)", "refs/mystical/from").split()
    assert refs == [f"refs/mystical/from/{n * 32}" for n in "ab"], "one's commits don't take the other's place"


def test_a_renamed_nodes_next_sync_uses_the_same_worktree_and_remove_finds_it(machines, monkeypatch):
    there, here = machines
    app = _repo_there(there)
    mine = here / "app"
    git(here, "clone", "-q", str(app), str(mine))
    names = {"a" * 32: "homelab"}
    _named(monkeypatch, names)
    one = _synced("a" * 32)
    names["a" * 32] = "attic"
    two = _synced("a" * 32)
    assert (two["path"], two["branch"]) == (one["path"], one["branch"])
    node_sync.remove("a" * 32, "/app")
    assert not os.path.exists(one["path"]) and "sync/" not in git(mine, "branch", "--list")


def test_a_worktree_two_records_share_belongs_to_the_newest(machines, monkeypatch):
    # What syncs before the id was in the path left.
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    _named(monkeypatch, {"a" * 32: "homelab", "b" * 32: "homelab"})
    from bridge import git as bgit
    with monkeypatch.context() as m:
        m.setattr(node_sync, "_worktree_at", lambda *a: ("sync/homelab/main", bgit.worktree_path_for(str(here / "app"), "sync/homelab/main")))
        one = _old(_synced("a" * 32))
    node_sync._save({node_sync._key("a" * 32, "/app"): one, node_sync._key("b" * 32, "/app"): {**one, "at": one["at"] + 9}})
    assert "synced" not in node_sync.plan("a" * 32, "/app"), "it holds the other's work now"
    with pytest.raises(node_sync.SyncError):
        node_sync.remove("a" * 32, "/app")
    assert _synced("b" * 32)["path"] == one["path"]
    assert _synced("a" * 32)["path"] != one["path"] and os.path.isdir(one["path"])
    # A sync made since has a folder of its own, so b's is still b's. So does a match.
    assert node_sync.plan("b" * 32, "/app")["synced"]["path"] == one["path"]
    b = node_sync._load()[node_sync._key("b" * 32, "/app")]
    node_sync._save({node_sync._key("b" * 32, "/app"): _old(b)})
    _synced("a" * 32, "match")
    assert node_sync.plan("b" * 32, "/app")["synced"]["path"] == one["path"]


def test_a_branch_switched_there_leaves_the_earlier_ones_worktree(machines):
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    one = _synced(NODE)
    write(__import__("pathlib").Path(one["path"]) / "mine.txt", "x\n")
    git(app, "checkout", "-q", "-b", "next")
    two = _synced(NODE)
    assert two["path"] != one["path"] and os.path.exists(os.path.join(one["path"], "mine.txt"))
    git(app, "checkout", "-q", "-b", "feat/x")
    slash = _synced(NODE)
    git(app, "checkout", "-q", "-b", "feat-x")
    assert _synced(NODE)["path"] != slash["path"], "two names that read the same in a path"


def test_syncs_that_end_together_each_keep_their_record(machines, monkeypatch):
    import threading
    import time
    real = node_sync._save
    monkeypatch.setattr(node_sync, "_save", lambda d: (time.sleep(0.05), real(d)))
    ts = [threading.Thread(target=node_sync._put, args=(f"k{i}", lambda old, i=i: {"action": "match", "at": i + 1})) for i in range(4)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sorted(node_sync._load()) == ["k0", "k1", "k2", "k3"]
    node_sync._put("k1", lambda old: None)
    assert sorted(node_sync._load()) == ["k0", "k2", "k3"]


def test_two_clones_there_of_one_repo_here_get_a_worktree_each(machines, monkeypatch):
    there, here = machines
    app = _repo_there(there)
    shutil.copytree(app, there / "app2")
    git(here, "clone", "-q", str(app), str(here / "app"))
    monkeypatch.setattr(node_sync, "_local_match", lambda st, project: str(here / "app"))
    one = _synced(NODE)
    write(__import__("pathlib").Path(one["path"]) / "mine.txt", "x\n")
    two = node_sync._run(NODE, "/app2", "", "worktree", lambda s: None)
    assert two["path"] != one["path"] and os.path.exists(os.path.join(one["path"], "mine.txt"))


def test_a_rename_after_a_match_still_finds_the_worktree(machines, monkeypatch):
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    names = {"a" * 32: "homelab"}
    _named(monkeypatch, names)
    one = _synced("a" * 32)
    _synced("a" * 32, "match")          # its record takes the worktree's place
    names["a" * 32] = "attic"
    assert _synced("a" * 32)["path"] == one["path"]


def test_a_worktree_a_turn_runs_in_isnt_replaced(machines, monkeypatch):
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    one = _synced(NODE)
    mine = __import__("pathlib").Path(one["path"]) / "mine.txt"
    write(mine, "x\n")
    from types import SimpleNamespace as Job

    from bridge import runner
    # Opened there, or opened on the checkout and moved there since.
    for job in (Job(status="running", cwd=one["path"], work_cwd=None), Job(status="running", cwd=str(here / "app"), work_cwd=one["path"])):
        monkeypatch.setattr(runner, "_jobs", {"j": job})
        with pytest.raises(node_sync.SyncError, match="turn is running"):
            _synced(NODE)
        assert mine.exists()
    monkeypatch.setattr(runner, "_jobs", {"j": Job(status="running", cwd=str(here / "app"), work_cwd=None)})
    _synced(NODE)


@pytest.mark.parametrize("since", [{"branch": "sync/homelab/other", "path": "/elsewhere"}, {"branch": "sync/attic/main", "path": "/elsewhere"}, {"action": "match", "branch": "main"}])
def test_an_old_worktree_a_same_named_node_may_have_replaced_is_left_alone(machines, monkeypatch, since):
    # Both synced to sync/homelab/main, then the newer one moved on: nothing says whose it is.
    there, here = machines
    app = _repo_there(there)
    git(here, "clone", "-q", str(app), str(here / "app"))
    names = {"a" * 32: "homelab", "b" * 32: "homelab"}
    _named(monkeypatch, names)
    from bridge import git as bgit
    path = bgit.worktree_path_for(str(here / "app"), "sync/homelab/main")
    with monkeypatch.context() as m:
        m.setattr(node_sync, "_worktree_at", lambda *a: ("sync/homelab/main", path))
        one = _old(_synced("a" * 32))
    if since.get("action") == "match":
        since = {**since, "path": one["repo"], "repo": None}      # a match has no repo of its own
    newer = {**one, **since, "at": one["at"] + 9}
    node_sync._save({node_sync._key("a" * 32, "/app"): one, node_sync._key("b" * 32, "/app"): newer})
    write(__import__("pathlib").Path(path) / "theirs.txt", "x\n")
    assert _synced("a" * 32)["path"] != path and os.path.exists(os.path.join(path, "theirs.txt"))
    # It was renamed since: its name now says nothing of then.
    names["b" * 32] = "attic"
    node_sync._save({node_sync._key("a" * 32, "/app"): one, node_sync._key("b" * 32, "/app"): newer})
    assert "synced" not in node_sync.plan("a" * 32, "/app")
    # No newer sync of this repo: nobody can have taken it, and it stays this one's.
    node_sync._save({node_sync._key("a" * 32, "/app"): one, node_sync._key("b" * 32, "/app"): {**newer, "at": one["at"] - 9},
                     node_sync._key("b" * 32, "/web"): {**newer, "repo": "/web", "path": "/web/x"}})
    assert _synced("a" * 32)["path"] == path
