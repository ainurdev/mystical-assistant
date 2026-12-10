"""NEW PROJECT's path hints (bridge/pathhints.py) and their route, GET /local/paths.

Run: python -m pytest tests/test_pathhints.py -v
"""

import os
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402

from bridge import config, newproject, pathhints, roots, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()


@pytest.fixture()
def base(tmp_path, monkeypatch):
    b = os.path.realpath(str(tmp_path / "base"))
    os.makedirs(b)
    monkeypatch.setattr(config, "BASE_PATH", b)
    yield b
    for r in roots.listing():
        roots.remove(r)


@pytest.fixture()
def outside():
    d = os.path.realpath(tempfile.mkdtemp(prefix="ph-outside-"))
    yield d
    shutil.rmtree(d, ignore_errors=True)


def _repo(path, branch="main"):
    os.makedirs(path, exist_ok=True)
    subprocess.run(["git", "init", "-q", "-b", branch, path], check=True, capture_output=True)


def _names(got):
    return [i["name"] for i in got["items"]]


# -- complete -----------------------------------------------------------------


def test_a_plain_name_lists_under_the_projects_folder_prefix_first(base):
    for n in ("alpha", "Apple", "grape", "zap", ".apt"):
        os.makedirs(os.path.join(base, n))
    open(os.path.join(base, "apfile"), "w").close()
    got = pathhints.complete("ap")
    # prefix matches (case-insensitive) first, then substrings; no files, no hidden
    assert _names(got) == ["Apple", "grape", "zap"]
    assert got["items"][0]["path"] == "Apple"


def test_a_dot_segment_lists_hidden_folders(base):
    os.makedirs(os.path.join(base, ".config"))
    os.makedirs(os.path.join(base, "conf"))
    assert _names(pathhints.complete(".c")) == [".config"]
    assert _names(pathhints.complete("c")) == ["conf"]


def test_rows_keep_the_typed_form_and_read_the_branch(base):
    _repo(os.path.join(base, "org", "repo"), "dev")
    os.makedirs(os.path.join(base, "org", "plain"))
    got = pathhints.complete("org/")
    rows = {i["name"]: i for i in got["items"]}
    assert rows["repo"] == {"name": "repo", "path": "org/repo", "git": True, "branch": "dev"}
    assert rows["plain"]["git"] is False and rows["plain"]["branch"] == ""


def test_tilde_is_kept_in_rows_and_shown_for_the_dir(base, tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "Documents").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(home))
    got = pathhints.complete("~/Doc")
    assert got["dir"] == "~" and got["items"][0]["path"] == "~/Documents"
    assert pathhints.complete("~")["items"][0]["path"] == "~/Documents"


def test_an_absolute_path_and_one_that_names_nothing(base, outside):
    os.makedirs(os.path.join(outside, "inner"))
    assert _names(pathhints.complete(outside + "/in")) == ["inner"]
    assert pathhints.complete(outside + "/nope/x")["items"] == []
    got = pathhints.complete("~nosuchuserhere/x")
    assert got["items"] == [] and got["status"]["level"] == "err"


def test_the_list_is_capped_and_a_huge_folder_stops_early(base, monkeypatch):
    for i in range(40):
        os.makedirs(os.path.join(base, f"d{i:02}"))
    assert len(pathhints.complete("d")["items"]) == pathhints.MAX_ITEMS
    monkeypatch.setattr(pathhints, "SCAN_LIMIT", 5)
    assert len(pathhints._scan(base, "d")) <= 5


def test_an_unreadable_folder_is_an_empty_list(base):
    d = os.path.join(base, "locked")
    os.makedirs(os.path.join(d, "x"))
    os.chmod(d, 0)
    try:
        assert pathhints.complete("locked/")["items"] == [] or os.geteuid() == 0
    finally:
        os.chmod(d, 0o755)


# -- branch -------------------------------------------------------------------


def test_branch_detached_and_worktree_file(base):
    r = os.path.join(base, "r")
    os.makedirs(os.path.join(r, ".git"))
    with open(os.path.join(r, ".git", "HEAD"), "w") as fh:
        fh.write("0123456789abcdef\n")
    assert pathhints.branch(r) == "0123456"
    wt = os.path.join(base, "wt")
    os.makedirs(os.path.join(base, "admin"))
    with open(os.path.join(base, "admin", "HEAD"), "w") as fh:
        fh.write("ref: refs/heads/feature/x\n")
    os.makedirs(wt)
    with open(os.path.join(wt, ".git"), "w") as fh:
        fh.write("gitdir: ../admin\n")
    assert pathhints.branch(wt) == "feature/x"
    assert pathhints.branch(os.path.join(base, "nothing")) == ""


# -- describe: agrees with newproject's notices -------------------------------


def test_status_of_a_repo_inside(base):
    _repo(os.path.join(base, "proj"))
    s = pathhints.describe("proj")
    assert s["exists"] and s["git"] and s["branch"] == "main" and s["inside"]
    assert s["level"] == "ok" and s["note"] == "✓ git repo on main · inside your projects folder"


def test_status_of_a_plain_folder_matches_the_init_notice(base):
    os.makedirs(os.path.join(base, "plain"))
    s = pathhints.describe("plain")
    assert s["note"] == "folder, not a git repo" and s["level"] == "warn"
    got = newproject.prepare({"kind": "folder", "path": "plain"})
    assert [c["kind"] for c in got["confirm"]] == ["init"]


def test_status_outside_matches_the_outside_notice(base, outside):
    _repo(os.path.join(outside, "r"))
    s = pathhints.describe(os.path.join(outside, "r"))
    assert not s["inside"] and s["level"] == "warn" and "you'll be asked to confirm" in s["note"]
    got = newproject.prepare({"kind": "folder", "path": os.path.join(outside, "r")})
    assert [c["kind"] for c in got["confirm"]] == ["outside"]


def test_status_of_a_missing_folder_and_of_refusals(base, outside):
    s = pathhints.describe("not-yet")
    assert not s["exists"] and s["note"] == "doesn't exist yet: it will be created" and s["level"] == "new"
    assert pathhints.describe(base)["level"] == "err"          # the projects folder itself
    assert pathhints.describe("/")["level"] == "err"
    f = os.path.join(base, "afile")
    open(f, "w").close()
    assert pathhints.describe("afile")["level"] == "err"
    assert pathhints.describe("")["note"] == ""


def test_status_for_clone_into(base, outside):
    s = pathhints.describe("", "clone")
    assert s["note"] == ""
    assert pathhints.describe("sub", "clone")["level"] == "new"
    os.makedirs(os.path.join(base, "sub"))
    assert pathhints.describe("sub", "clone")["note"] == "✓ folder · inside your projects folder"
    s = pathhints.describe(outside, "clone")
    assert not s["inside"] and s["level"] == "warn"


# -- suggest ------------------------------------------------------------------


def test_suggest_recent_then_repos_with_no_session(base):
    for n in ("used", "fresh1", "fresh2"):
        _repo(os.path.join(base, n))
    os.makedirs(os.path.join(base, "notrepo"))
    os.makedirs(os.path.join(base, ".mystical-chats", "general-chat"))
    os.utime(os.path.join(base, "fresh1", ".git"), (1, 1))
    got = pathhints.suggest([
        os.path.join(base, "used"),
        os.path.join(base, ".mystical-chats", "general-chat"),
        base,
        os.path.join(base, "gone"),
    ])
    assert [i["name"] for i in got["recent"]] == ["used"]
    assert got["recent"][0]["git"] and got["recent"][0]["branch"] == "main"
    assert [i["name"] for i in got["fresh"]] == ["fresh2", "fresh1"]


# -- the route ----------------------------------------------------------------


def _get(qs):
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    h._get_api("/local/paths", {k: [v] for k, v in qs.items()})
    return box["obj"], box["code"]


def test_route_completes_and_suggests(base):
    _repo(os.path.join(base, "mine"))
    _repo(os.path.join(base, "other"))
    store.create_session(config.DASH_CHAT_ID, "/mine", origin="dashboard",
                         cwd=os.path.join(base, "mine"))
    obj, code = _get({"q": "mi"})
    assert code == 200 and obj["items"][0]["path"] == "mine" and obj["status"]["level"] == "new"
    obj, code = _get({"q": "mine"})
    assert obj["status"]["level"] == "ok"
    obj, code = _get({"mode": "suggest"})
    assert code == 200
    assert "mine" in [i["name"] for i in obj["recent"]]
    assert "other" in [i["name"] for i in obj["fresh"]]
    assert "mine" not in [i["name"] for i in obj["fresh"]]
    obj, _ = _get({"q": "zz", "kind": "clone"})
    assert obj["status"]["note"] == "doesn't exist yet: it will be created"
