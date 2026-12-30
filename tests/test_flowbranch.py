"""flowbranch: BUILD never starts on the default branch, and only the flow's own
files move to the feature worktree. Run: python -m pytest tests/test_flowbranch.py -v"""

import os
import subprocess

import pytest

from bridge import config, flowbranch, git, store


def _git(cwd, *a):
    return subprocess.run(["git", "-C", cwd, *a], capture_output=True, text=True, check=True).stdout.strip()


class Repo:
    def __init__(self, root):
        self.main = os.path.join(root, "proj")
        os.makedirs(self.main)
        _git(self.main, "init", "-q", "-b", "master")
        _git(self.main, "config", "user.email", "t@t")
        _git(self.main, "config", "user.name", "t")
        self.write("README.md")
        _git(self.main, "add", "-A")
        _git(self.main, "commit", "-qm", "init")
        self.start = self.rev("master")

    def path(self, name, base=None):
        return os.path.join(base or self.main, name)

    def write(self, name, base=None):
        with open(self.path(name, base), "w") as f:
            f.write(name)

    def rev(self, ref):
        return _git(self.main, "rev-parse", ref)

    def head_moved(self, ref):
        return self.rev(ref) != self.start

    def branch_of(self, cwd):
        return _git(cwd, "rev-parse", "--abbrev-ref", "HEAD")

    def dirty(self, cwd):
        out = subprocess.run(["git", "-C", cwd, "status", "--porcelain", "-uall"],
                             capture_output=True, text=True, check=True).stdout
        return {l[3:] for l in out.splitlines()}

    def last_subject(self, cwd):
        return _git(cwd, "log", "-1", "--format=%s")


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path / "base"))
    return Repo(str(tmp_path))


@pytest.fixture
def repo_on_feature(repo):
    repo.wt = os.path.join(os.path.dirname(repo.main), "wt")
    _git(repo.main, "worktree", "add", "-q", "-b", "feat/y", repo.wt)
    return repo


def test_default_branch_gets_feature_worktree(repo):
    repo.write(".env")
    branch, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    assert branch == "feat/x" and co != repo.main and repo.branch_of(co) == "feat/x"
    assert co == os.path.join(config.BASE_PATH, ".worktrees", "proj", "feat-x")
    assert os.path.isfile(os.path.join(co, ".env"))                         # env is copied
    assert flowbranch.ensure_feature_branch({"cwd": repo.main}, "x") == (branch, co)   # found again

    first = flowbranch.ensure_feature_branch({"cwd": repo.main}, "NRA-61-login", "fix")
    assert flowbranch.ensure_feature_branch({"cwd": repo.main}, "nra-61-login", "fix") == first   # a Mac's disk holds one

    _git(repo.main, "branch", "docs")                        # git can't hold docs and docs/naming-rules
    branch, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "naming-rules", "docs")
    assert branch == "feat/naming-rules" and repo.branch_of(co) == "feat/naming-rules"

    os.makedirs(repo.path("sub"))                            # a subdir of main
    branch, co = flowbranch.ensure_feature_branch({"cwd": repo.path("sub")}, "y")
    assert branch == "feat/y" and repo.branch_of(co) == "feat/y"

    wt = os.path.join(os.path.dirname(repo.main), "det")     # a detached linked worktree
    _git(repo.main, "worktree", "add", "-q", "--detach", wt)
    branch, co = flowbranch.ensure_feature_branch({"cwd": wt}, "z")
    assert branch == "feat/z" and co != wt and repo.branch_of(co) == "feat/z"


def test_a_task_of_its_own_starts_from_the_default_branch(repo):
    """The main checkout has another session's unpushed branch out; a flow of that chat still builds on it."""
    _git(repo.main, "switch", "-qc", "fix/theirs")
    repo.write("theirs.txt"); _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "theirs")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "own", "fix", fresh=True)
    assert _git(co, "rev-parse", "HEAD") == repo.start
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "flow")
    assert _git(co, "rev-parse", "HEAD") == repo.rev("fix/theirs")

    # origin is ahead: a PR lands there, so start there, and don't look published for it.
    _git(repo.main, "remote", "add", "origin", repo.main)
    _git(repo.main, "update-ref", "refs/remotes/origin/master", "fix/theirs")
    branch, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "newer", "fix", fresh=True)
    assert _git(co, "rev-parse", "HEAD") == repo.rev("fix/theirs")
    assert _git(co, "for-each-ref", "--format=%(upstream)", f"refs/heads/{branch}") == ""
    assert git.base_branch(co)[0] == "master"

    # The default branch here has commits origin lacks: they are yours, and stay in.
    _git(repo.main, "switch", "-q", "master")
    repo.write("mine.txt"); _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "mine")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "local", "fix", fresh=True)
    assert _git(co, "rev-parse", "HEAD") == repo.rev("master")


def test_a_folder_with_no_branch_out_is_cut_from_the_default_branch_that_holds_its_commit(repo):
    """Rivendell, 2026-12-30: the folder stood on an old `git checkout origin/main`, where a merged branch had ended
    too. A build starts right there, a release main has passed included, but its Base branch isn't that old one."""
    _git(repo.main, "branch", "fix/old")
    repo.write("new.txt"); _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "new")
    _git(repo.main, "checkout", "-q", "--detach", "fix/old")
    assert git.cut_from(repo.main) == "master"
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    assert _git(co, "rev-parse", "HEAD") == repo.start

    # Either copy will do: the local one can lack what origin's holds, and hold what that one lacks.
    _git(repo.main, "remote", "add", "origin", repo.main)
    _git(repo.main, "update-ref", "refs/remotes/origin/master", "master")
    _git(repo.main, "branch", "-f", "fix/old", "master")
    _git(repo.main, "branch", "-f", "master", repo.start)
    _git(repo.main, "checkout", "-q", "--detach", "fix/old")
    assert git.cut_from(repo.main) == "master"

    # A commit the default branch lacks is someone's work, and a branch that is out is the base.
    repo.write("try.txt"); _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "try")
    _git(repo.main, "branch", "feat/theirs")
    assert git.cut_from(repo.main) == "feat/theirs"
    _git(repo.main, "switch", "-q", "fix/old")
    assert git.cut_from(repo.main) == "fix/old"


def test_a_build_starts_from_its_own_checkout_not_the_repos_main_one(repo):
    """Rivendell, 2026-12-29: the chat's worktree had main out, just updated; the build began at the main
    checkout's commit, ten behind."""
    _git(repo.main, "switch", "-qc", "fix/theirs")
    wt = os.path.join(os.path.dirname(repo.main), "on-master")
    _git(repo.main, "worktree", "add", "-q", wt, "master")
    repo.write("new.txt", wt); _git(wt, "add", "-A"); _git(wt, "commit", "-qm", "new")
    _, co = flowbranch.ensure_feature_branch({"cwd": wt}, "x")
    assert _git(co, "rev-parse", "HEAD") == repo.rev("master") != repo.start


def test_a_repo_with_no_commits_says_so(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path / "base"))
    main = tmp_path / "fresh"
    main.mkdir()
    _git(str(main), "init", "-q", "-b", "main")
    (main / "app.py").write_text("work nobody has committed yet")
    with pytest.raises(RuntimeError, match="no commits yet.*Commit once on main"):
        flowbranch.ensure_feature_branch({"cwd": str(main)}, "x")


def test_a_feature_worktree_is_reused(repo_on_feature):
    r = repo_on_feature
    assert flowbranch.ensure_feature_branch({"cwd": r.wt}, "x") == ("feat/y", r.wt)
    s = {"cwd": r.main, "work_cwd": r.wt}                    # work_cwd wins over cwd
    assert flowbranch.ensure_feature_branch(s, "x") == ("feat/y", r.wt)
    # Files already committed in the feature checkout are nothing to carry.
    r.write("GLOSSARY.md", r.wt)
    _git(r.wt, "add", "GLOSSARY.md"); _git(r.wt, "commit", "-qm", "g")
    assert flowbranch.carry_and_commit(r.wt, r.wt, [r.path("GLOSSARY.md", r.wt)], "x") is False


def test_only_flow_files_move_and_master_untouched(repo):
    repo.write("GLOSSARY.md"); repo.write("other.txt")   # other.txt belongs to someone else
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    assert flowbranch.carry_and_commit(repo.main, co, [repo.path("GLOSSARY.md")], "x")
    assert repo.dirty(repo.main) == {"other.txt"} and repo.head_moved("master") is False
    assert repo.last_subject(co) == "docs: decisions from the x flow"
    assert os.path.isfile(repo.path("GLOSSARY.md", co)) and repo.dirty(co) == set()
    assert flowbranch.carry_and_commit(repo.main, co, [], "x") is False


def test_nothing_to_stash_leaves_other_stashes_alone(repo):
    repo.write("mine.txt")
    _git(repo.main, "stash", "push", "-u", "-m", "someone else", "--", "mine.txt")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    assert flowbranch.carry_and_commit(repo.main, co, [repo.path("README.md")], "x") is False
    assert "someone else" in _git(repo.main, "stash", "list")


def test_flow_files_reads_writes_since_and_keeps_checkout_only(repo, monkeypatch):
    inside, outside = repo.path("docs/a.md"), "/elsewhere/b.md"
    os.makedirs(repo.path("docs")); repo.write("docs/a.md")
    evs = [{"type": "tool", "name": "Write", "summary": inside, "ts": 10},
           {"type": "tool", "name": "Edit", "summary": inside[:5], "detail": inside, "ts": 11},
           {"type": "tool", "name": "Write", "summary": outside, "ts": 12},
           {"type": "tool", "name": "Read", "summary": repo.path("r.md"), "ts": 13},
           {"type": "tool", "name": "Write", "summary": repo.path("old.md"), "ts": 1},
           {"type": "tool_done", "ts": 14}]
    monkeypatch.setattr(store, "timed_events", lambda sid: evs)
    monkeypatch.setattr(store, "get_session", lambda sid: {"cwd": repo.main, "work_cwd": None})
    assert flowbranch.flow_files("sid", 5) == [inside]


def test_flow_files_leaves_out_what_git_cannot_carry(repo, monkeypatch, capsys):
    os.makedirs(repo.path(".mystical/tickets/x"))
    with open(repo.path(".mystical/.gitignore"), "w") as f:
        f.write("*\n")
    repo.write(".mystical/tickets/x/01-é.md"); repo.write("GLOSSARY.md")
    os.remove(repo.path("README.md"))              # tracked, then deleted: a deletion to carry
    ticket, glossary, gone, readme = (repo.path(p) for p in
                                      (".mystical/tickets/x/01-é.md", "GLOSSARY.md", "gone.py", "README.md"))
    evs = [{"type": "tool", "name": "Write", "summary": p, "ts": 10} for p in (ticket, glossary, gone, readme)]
    monkeypatch.setattr(store, "timed_events", lambda sid: evs)
    monkeypatch.setattr(store, "get_session", lambda sid: {"cwd": repo.main, "work_cwd": None})
    assert flowbranch.flow_files("sid", 5) == [glossary, readme]
    err = capsys.readouterr().err
    assert f"[flowbranch] {ticket} stays out of the carry: ignored" in err
    assert f"[flowbranch] {gone} stays out of the carry: missing" in err


def _valid_branch(name):
    return subprocess.run(["git", "check-ref-format", "--branch", name]).returncode == 0


def test_slug_is_always_a_valid_branch():
    for title in ["v1.2..", "x.lock", "...", "a" * 39 + ".b", "", "Fix: the *thing*"]:
        s = flowbranch.feature_slug(title)
        assert s and _valid_branch(f"feat/{s}"), title
        assert not s.endswith((".", ".lock", "-"))
    assert flowbranch.feature_slug("v1.2..") == "v1.2"
    assert flowbranch.feature_slug("x.lock") == "x"
    assert flowbranch.feature_slug("...") == "flow"
    assert flowbranch.feature_slug("") == "flow"
    # A long name is cut at a whole word; one long word is cut where it must be.
    assert flowbranch.feature_slug("Better Branch Naming Convention for Projects") == "better-branch-naming-convention-for"
    assert flowbranch.feature_slug("a" * 50) == "a" * 40


# --- the name: the agent's `type/short-name`, else the session's title, repaired ----

def test_the_agents_name_is_a_type_and_a_short_name():
    for given, want in [
        ("fix/NRA-61-Login-Redirect", ("fix", "NRA-61-login-redirect")),         # lower case, but a task's key as written
        ("fix/nra-61-login-redirect", ("fix", "nra-61-login-redirect")),         # a repo may write its keys small
        ("Docs/Branch naming rules", ("docs", "branch-naming-rules")),
        ("feature/globe-prototype", ("feat", "globe-prototype")),                # not a Conventional Commits type
        ("globe-prototype", ("feat", "globe-prototype")),                        # no type given
        ("feat/ui/globe", ("feat", "ui-globe")),                                 # one level: git can't hold feat/ui and feat/ui/globe
        ("refactor/split-the-session-store-into-readers-and-writers", ("refactor", "split-the-session-store-into-readers-and")),
        ("feat/", None), ("", None), (None, None), ("fix/...", None),
    ]:
        assert flowbranch.branch_name(given) == want, given
        if want:
            assert _valid_branch("/".join(want))


def test_a_title_loses_the_command_it_began_with():
    for title, want in [
        ("/design-first update modal redesign", "update-modal-redesign"),
        ("Design-First Update Modal Redesign", "update-modal-redesign"),         # the titler's wording of the same prompt
        ("/mattpocock-skills:grill-with-docs better branch names", "better-branch-names"),
        ("Run the arda project", "run-the-arda-project"),                        # no command in front: as it is
        ("/etc/hosts is wrong", "etc-hosts-is-wrong"),                           # a path, not a command
        ("/design-first", "flow"),
    ]:
        assert flowbranch.title_slug(title) == want


def _sha_list(repo):
    return _git(repo.main, "stash", "list", "--format=%H").split()


def test_leftover_same_message_stash_is_not_popped(repo):
    repo.write("OLD.md")
    _git(repo.main, "stash", "push", "-u", "-m", "mystical flow x", "--", "OLD.md")
    old = _sha_list(repo)
    repo.write("NEW.md")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    assert flowbranch.carry_and_commit(repo.main, co, [repo.path("NEW.md")], "x")
    assert _git(co, "show", "--name-only", "--format=", "HEAD") == "NEW.md"
    assert _sha_list(repo) == old and not os.path.exists(repo.path("NEW.md"))
    assert not os.path.exists(repo.path("OLD.md"))


def test_two_files_one_conflicts_both_come_back(repo):
    """A pop conflict restores the flow's files and raises; nothing is committed."""
    for n in ("A.md", "B.md"):
        repo.write(n)
    _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "ab")
    for n in ("A.md", "B.md", "C.md"):
        with open(repo.path(n), "w") as f:
            f.write("flow edit")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    with open(repo.path("A.md", co), "w") as f:
        f.write("theirs")
    with pytest.raises(flowbranch.FlowBranchError):
        flowbranch.carry_and_commit(repo.main, co, [repo.path(n) for n in ("A.md", "B.md", "C.md")], "x")
    for n in ("A.md", "B.md", "C.md"):
        assert open(repo.path(n)).read() == "flow edit"
    assert _sha_list(repo) == []
    assert repo.dirty(co) == {"A.md"} and open(repo.path("A.md", co)).read() == "theirs"
    assert not os.path.exists(repo.path("C.md", co))
    assert repo.dirty(repo.main) == {"A.md", "B.md", "C.md"} and repo.last_subject(co) == "ab"


def test_a_subdir_cwd_carries_files_by_their_repo_path(repo):
    os.makedirs(repo.path("sub"))
    os.makedirs(repo.path("docs/adr"))
    repo.write("docs/adr/0001.md")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.path("sub")}, "x")
    assert flowbranch.carry_and_commit(repo.path("sub"), co, [repo.path("docs/adr/0001.md")], "x")
    assert _git(co, "show", "--name-only", "--format=", "HEAD") == "docs/adr/0001.md"
    assert repo.head_moved("master") is False and repo.dirty(co) == set()


def test_a_failed_pop_keeps_dsts_own_edit_of_a_non_ascii_file(repo):
    _git(repo.main, "config", "core.quotePath", "true")     # git's default: "\303\251.md" in status
    repo.write("é.md")
    _git(repo.main, "add", "-A"); _git(repo.main, "commit", "-qm", "e")
    with open(repo.path("é.md"), "w") as f:
        f.write("flow edit")
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    with open(repo.path("é.md", co), "w") as f:
        f.write("theirs")
    with pytest.raises(flowbranch.FlowBranchError):
        flowbranch.carry_and_commit(repo.main, co, [repo.path("é.md")], "x")
    assert open(repo.path("é.md", co)).read() == "theirs" and open(repo.path("é.md")).read() == "flow edit"


# --- another flow's edit in the same file stays behind -------------------------

def _glossary(repo, ours_after=None, theirs=None):
    lines = [f"term {i}" for i in range(10)]
    with open(repo.path("GLOSSARY.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    _git(repo.main, "add", "-A")
    _git(repo.main, "commit", "-qm", "glossary")
    if ours_after is not None:
        lines[ours_after + 1:ours_after + 1] = ["**Live board**:", "The pinned message."]
    if theirs:
        lines += ["", "## PR review", "**Finding**:", "One problem a review names."]
    with open(repo.path("GLOSSARY.md"), "w") as f:
        f.write("\n".join(lines) + "\n")


def test_only_this_flows_hunks_move_and_the_other_flows_stay(repo):
    _glossary(repo, ours_after=2, theirs=True)
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    ours = {os.path.realpath(repo.path("GLOSSARY.md")): {"**Live board**:", "The pinned message."}}
    assert flowbranch.carry_and_commit(repo.main, co, [repo.path("GLOSSARY.md")], "x", ours=ours)
    moved = _git(co, "show", "HEAD:GLOSSARY.md")
    assert "**Live board**:" in moved and "## PR review" not in moved
    left = open(repo.path("GLOSSARY.md")).read()
    assert "## PR review" in left and "**Live board**:" not in left
    assert _git(repo.main, "diff", "--stat").count("GLOSSARY.md") == 1      # theirs still uncommitted there


def test_a_file_with_none_of_this_flows_changes_stays(repo, capsys):
    _glossary(repo, theirs=True)
    _, co = flowbranch.ensure_feature_branch({"cwd": repo.main}, "x")
    ours = {os.path.realpath(repo.path("GLOSSARY.md")): {"something else"}}
    assert flowbranch.carry_and_commit(repo.main, co, [repo.path("GLOSSARY.md")], "x", ours=ours) is False
    assert "## PR review" in open(repo.path("GLOSSARY.md")).read()
    assert "GLOSSARY.md stays out of the carry: none of its changes are this flow's" in capsys.readouterr().err


def test_bash_heredocs_count_as_writes(repo, monkeypatch):
    g = repo.path("GLOSSARY.md")
    cmd2 = f"cat > {repo.path('docs.md')} <<EOF\nhello\nEOF\necho done"
    assert flowbranch.bash_writes(f"cd {repo.main} && cat >> GLOSSARY.md <<'EOF'\n## PR review\nEOF", "/x") == \
        [(g, "## PR review")]
    assert flowbranch.bash_writes(cmd2, "/x") == [(repo.path("docs.md"), "hello")]
    evs = [{"type": "tool", "name": "Bash", "summary": cmd2[:120], "detail": cmd2, "ts": 10},
           {"type": "tool", "name": "Bash", "summary": "cat >> /elsewhere/f <<EOF\nx\nEOF", "ts": 11}]
    monkeypatch.setattr(store, "timed_events", lambda sid: evs)
    monkeypatch.setattr(store, "get_session", lambda sid: {"cwd": repo.main, "work_cwd": None})
    assert flowbranch.written("sid", 5) == [repo.path("docs.md")]


def test_added_lines_reads_the_flows_inputs_from_the_transcript(repo, monkeypatch, tmp_path):
    import json
    from bridge import transcript_jsonl
    g, a = repo.path("GLOSSARY.md"), repo.path("a.md")
    recs = [{"type": "assistant", "timestamp": "2026-01-01T00:00:00Z",
             "message": {"content": [{"type": "tool_use", "name": "Write", "input": {"file_path": a, "content": "old"}}]}},
            {"type": "assistant", "timestamp": "2026-11-10T10:00:00Z", "message": {"content": [
                {"type": "tool_use", "name": "Edit", "input": {"file_path": g, "new_string": "x\n\ny"}},
                {"type": "tool_use", "name": "MultiEdit", "input": {"file_path": g, "edits": [{"new_string": "z"}]}},
                {"type": "tool_use", "name": "Write", "input": {"file_path": a, "content": "new"}},
                {"type": "tool_use", "name": "Bash", "input": {"command": f"cat >> {g} <<'EOF'\n## PR review\nEOF"}}]}}]
    t = tmp_path / "t.jsonl"
    t.write_text("\n".join(json.dumps(r) for r in recs) + "\nnot json\n")
    monkeypatch.setattr(transcript_jsonl, "find_transcript", lambda cid: str(t) if cid == "c1" else None)
    monkeypatch.setattr(store, "get_session", lambda sid: {"cwd": repo.main, "claude_session_id": sid})
    since = 1794200000
    got = flowbranch.added_lines("c1", since)
    assert got == {os.path.realpath(g): {"x", "y", "z", "## PR review"}, os.path.realpath(a): {"new"}}
    assert flowbranch.added_lines("nope", since) is None


def test_which_repo_a_build_works_in(repo):
    pick = lambda files=(), named="", cwd=repo.main: flowbranch.code_checkout({"cwd": cwd}, list(files), named)  # noqa: E731
    assert pick() == pick([repo.path("README.md")]) == pick(named=".") == repo.main      # one ordinary repo
    with pytest.raises(flowbranch.FlowBranchError, match="nope"):
        pick(named="nope")

    def nest(name):
        os.makedirs(os.path.dirname(repo.path(name)), exist_ok=True)
        _git(repo.main, "clone", "-q", repo.main, repo.path(name))
        return os.path.realpath(repo.path(name))
    with open(repo.path(".gitignore"), "w") as f:
        f.write("vendor/\n")
    _git(repo.main, "worktree", "add", "-q", "-b", "side", repo.path("side"))
    nest("vendor/lib")
    assert pick([repo.path("README.md")]) == repo.main       # an ignored clone and a worktree change nothing
    a, b = nest("a"), nest("org/b")
    for files in ([], [repo.path("README.md")], [os.path.join(a, "README.md"), os.path.join(b, "README.md")],
                  [os.path.join(a, "README.md"), repo.path("README.md")]):
        with pytest.raises(flowbranch.FlowBranchError, match="isn't clear"):
            pick(files)
    assert pick([os.path.join(b, "README.md")]) == b
    assert pick(named="a") == pick(named=a) == a and pick(named=".") == repo.main
