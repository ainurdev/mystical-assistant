"""Unit tests for bridge/git.py against throwaway repos. Run: python tests/test_git.py"""

import os
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import git as g  # noqa: E402


def _run(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _mkrepo():
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    _run(d, "config", "user.email", "t@example.com")
    _run(d, "config", "user.name", "Tester")
    _run(d, "config", "commit.gpgsign", "false")
    return d


def _write(d, name, text):
    with open(os.path.join(d, name), "w") as f:
        f.write(text)


def test_not_a_repo():
    assert g.is_repo(tempfile.mkdtemp()) is False
    st = g.status(tempfile.mkdtemp())
    assert st["is_repo"] is False and st["files"] == []


def test_clean_repo():
    d = _mkrepo()
    _write(d, "a.txt", "one\ntwo\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    st = g.status(d)
    assert st["is_repo"] is True
    assert st["dirty"] == 0 and st["files"] == []
    assert st["branch"]  # some branch name


def test_modified_file_counts():
    d = _mkrepo()
    _write(d, "a.txt", "one\ntwo\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "one\ntwo\nthree\n")
    st = g.status(d)
    assert st["dirty"] == 1
    f = st["files"][0]
    assert f["path"] == "a.txt" and f["status"] == "M"
    assert f["add"] == 1 and f["del"] == 0


def test_untracked_file_listed():
    d = _mkrepo()
    _write(d, "a.txt", "x\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "new.txt", "l1\nl2\nl3\n")
    st = g.status(d)
    paths = {f["path"]: f for f in st["files"]}
    assert "new.txt" in paths
    assert paths["new.txt"]["status"] == "?"
    assert paths["new.txt"]["add"] == 3


def test_untracked_dir_listed_as_files():
    d = _mkrepo()
    _write(d, "a.txt", "x\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    os.makedirs(os.path.join(d, "sub"))
    _write(d, "sub/new.txt", "l1\nl2\n")
    st = g.status(d)
    paths = {f["path"]: f for f in st["files"]}
    assert "sub/new.txt" in paths, paths       # not the collapsed "sub/"
    assert paths["sub/new.txt"]["add"] == 2
    assert "+l1" in g.diff(d, "sub/new.txt")


def test_diff_has_changes():
    d = _mkrepo()
    _write(d, "a.txt", "one\ntwo\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "one\nTWO\n")
    out = g.diff(d, "a.txt")
    assert "-two" in out and "+TWO" in out


def test_commit_clears_dirty():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "one\ntwo\n")
    ok, _out = g.commit(d, "second change")
    assert ok is True
    assert g.status(d)["dirty"] == 0


def test_path_escape_rejected():
    d = _mkrepo()
    assert g._safe_path(d, "../outside") is None
    assert g._safe_path(d, "a.txt") == "a.txt"


def _commit_on_branch(d, branch, start=None):
    if start is None:
        _run(d, "checkout", "-q", "-b", branch)
    else:
        _run(d, "checkout", "-q", "-b", branch, start)


def test_compare_renamed_file_is_diffable():
    """A renamed file must list under its real (new) path so its diff renders —
    not the `old => new` numstat form, which is not a usable pathspec."""
    d = _mkrepo()
    _write(d, "old.txt", "k1\nk2\nk3\nk4\nk5\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "base")
    base = g.current_branch(d)
    _commit_on_branch(d, "feature")
    os.rename(os.path.join(d, "old.txt"), os.path.join(d, "new.txt"))
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "rename")
    cmp = g.compare(d, base, "feature", three_dot=False)
    names = [f["name"] for f in cmp["files"]]
    assert "new.txt" in names, names
    assert not any("=>" in n for n in names), names
    entry = next(f for f in cmp["files"] if f["name"] == "new.txt")
    assert entry["mark"] == "R"
    assert g.diff_ref(d, base, "feature", "new.txt").strip()


def test_compare_unicode_path_is_diffable():
    """A non-ASCII filename must not be C-quoted in the file list, or its per-file
    diff lookup matches nothing and renders blank."""
    d = _mkrepo()
    _write(d, "café.txt", "u\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "base")
    base = g.current_branch(d)
    _commit_on_branch(d, "feature")
    _write(d, "café.txt", "u\nmore\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "edit")
    cmp = g.compare(d, base, "feature", three_dot=False)
    names = [f["name"] for f in cmp["files"]]
    assert "café.txt" in names, names
    assert g.diff_ref(d, base, "feature", "café.txt").strip()


def test_status_unicode_path_is_diffable():
    """A non-ASCII filename in the working tree must list under its real path so
    the working-tree diff renders."""
    d = _mkrepo()
    _write(d, "café.txt", "u\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "café.txt", "u\nmore\n")
    paths = [f["path"] for f in g.status(d)["files"]]
    assert "café.txt" in paths, paths
    assert g.diff(d, "café.txt").strip()


def test_push_to_bare_remote():
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    branch = subprocess.run(["git", "-C", d, "branch", "--show-current"],
                            capture_output=True, text=True).stdout.strip()
    _run(d, "remote", "add", "origin", bare)
    _run(d, "push", "-q", "-u", "origin", branch)
    _write(d, "a.txt", "one\ntwo\n")
    g.commit(d, "second")
    ok, _out = g.push(d)
    assert ok is True
    # Verify the remote advanced to our local HEAD (read via ls-remote from the
    # working repo, so we don't touch the bare repo directly — global config may
    # set safe.bareRepository=explicit, which blocks `git -C <bare>`).
    local = subprocess.run(["git", "-C", d, "rev-parse", "HEAD"],
                           capture_output=True, text=True).stdout.strip()
    remote = subprocess.run(["git", "-C", d, "ls-remote", "origin", branch],
                            capture_output=True, text=True).stdout.split("\t")[0].strip()
    assert local and local == remote


def test_push_publishes_a_branch_with_no_upstream():
    """The footer's PUBLISH button pushes a branch the remote has never seen —
    plain `git push` refuses that, so push() has to add -u itself."""
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _run(d, "remote", "add", "origin", bare)
    assert g.status(d)["upstream"] == ""
    ok, out = g.push(d)
    assert ok is True, out
    branch = g.current_branch(d)
    assert g.status(d)["upstream"] == f"origin/{branch}"
    local = subprocess.run(["git", "-C", d, "rev-parse", "HEAD"],
                           capture_output=True, text=True).stdout.strip()
    remote = subprocess.run(["git", "-C", d, "ls-remote", "origin", branch],
                            capture_output=True, text=True).stdout.split("\t")[0].strip()
    assert local and local == remote


def test_upstream_distinguishes_unpushed_from_synced():
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    # Never pushed: no upstream, and ahead/behind are 0 — the counts alone
    # would read as "in sync with the remote", which is the bug this guards.
    st = g.status(d)
    assert st["upstream"] == "" and st["ahead"] == 0 and st["behind"] == 0, st
    branch = g.current_branch(d)
    _run(d, "remote", "add", "origin", bare)
    _run(d, "push", "-q", "-u", "origin", branch)
    assert g.status(d)["upstream"] == f"origin/{branch}"
    assert g.badge(d)["upstream"] == f"origin/{branch}"
    _write(d, "a.txt", "one\ntwo\n")
    g.commit(d, "second")
    st = g.status(d)
    assert st["ahead"] == 1 and st["behind"] == 0, st


def test_upstream_that_origin_does_not_have_reads_as_unpushed():
    """A branch can name an upstream that isn't on the remote: config copied
    from another clone, or a branch deleted there. Porcelain v2 still prints
    `# branch.upstream`; only a remote ref that exists adds `# branch.ab`.
    The Git tab said such a branch was on origin when it never was."""
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    branch = g.current_branch(d)
    _run(d, "remote", "add", "origin", bare)
    # configured, never pushed
    _run(d, "config", f"branch.{branch}.remote", "origin")
    _run(d, "config", f"branch.{branch}.merge", f"refs/heads/{branch}")
    st = g.status(d)
    assert st["upstream"] == "" and "unpublished" in st, st
    assert g.badge(d)["upstream"] == ""
    # pushed, then deleted on the remote (a side branch: a bare remote won't
    # delete its default one): its tracking ref goes with it
    _run(d, "checkout", "-q", "-b", "gone")
    _run(d, "push", "-q", "-u", "origin", "gone")
    assert g.status(d)["upstream"] == "origin/gone"
    _run(d, "push", "-q", "origin", "--delete", "gone")
    assert g.status(d)["upstream"] == ""


def _published():
    """A repo whose branch is pushed to a bare origin: (bare, repo, branch)."""
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    branch = g.current_branch(d)
    _run(d, "remote", "add", "origin", bare)
    _run(d, "push", "-q", "-u", "origin", branch)
    return bare, d, branch


def test_fetch_refreshes_behind_and_stamps_fetched_at():
    """The GIT tab's ⟳ fetches: behind is only as true as the last fetch, and
    fetched_at says how old that is."""
    import time
    bare, a, branch = _published()
    b = tempfile.mkdtemp()
    subprocess.run(["git", "clone", "-q", "-b", branch, bare, b], check=True)
    _write(a, "a.txt", "one\ntwo\n")
    g.commit(a, "second")
    _run(a, "push", "-q")
    assert g.status(b)["behind"] == 0                  # b hasn't looked yet
    ok, out = g.fetch(b)
    assert ok is True, out
    st = g.status(b)
    assert st["behind"] == 1, st
    assert st["fetched_at"] and abs(time.time() - st["fetched_at"]) < 60, st


def test_fetch_says_why_it_failed():
    d = _mkrepo()
    _run(d, "remote", "add", "origin", os.path.join(tempfile.mkdtemp(), "gone"))
    ok, out = g.fetch(d)
    assert ok is False and out, out


def test_fetch_never_waits_on_a_password_prompt(monkeypatch):
    """Auto-fetch runs it unasked: a remote that wants a password must fail, not prompt."""
    seen = {}

    def fake_run(cmd, **kw):
        seen.update(kw.get("env") or {})
        return subprocess.CompletedProcess(cmd, 0, "", "")
    monkeypatch.setattr(g.subprocess, "run", fake_run)
    assert g.fetch(tempfile.mkdtemp())[0] is True
    assert seen.get("GIT_TERMINAL_PROMPT") == "0"


def _diverged(clash):
    """A clone that has a commit origin lacks while origin got one it lacks,
    fetched: the GIT tab's diverged state. `clash` makes both sides edit a.txt."""
    bare, a, branch = _published()
    b = tempfile.mkdtemp()
    subprocess.run(["git", "clone", "-q", "-b", branch, bare, b], check=True)
    for k, v in (("user.email", "t@example.com"), ("user.name", "Tester"), ("commit.gpgsign", "false")):
        _run(b, "config", k, v)
    _write(a, "a.txt", "theirs\n")
    g.commit(a, "theirs")
    _run(a, "push", "-q")
    _write(b, "a.txt" if clash else "b.txt", "mine\n")
    g.commit(b, "mine")
    _run(b, "fetch", "-q")
    st = g.status(b)
    assert (st["ahead"], st["behind"]) == (1, 1), st
    return b


def _head(d):
    return subprocess.run(["git", "-C", d, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()


def test_merge_check_is_a_dry_run():
    """The hero's verdict before you press Merge: [] merges cleanly, a clash names
    its files, and neither touches the tree or HEAD."""
    clean = _diverged(clash=False)
    before = _head(clean)
    assert g.merge_check(clean) == []
    assert _head(clean) == before and g.status(clean)["files"] == []
    d = _diverged(clash=True)
    before = _head(d)
    assert g.merge_check(d) == ["a.txt"]
    st = g.status(d)
    assert _head(d) == before and st["files"] == [] and (st["ahead"], st["behind"]) == (1, 1), st
    assert not os.path.exists(os.path.join(d, ".git", "MERGE_HEAD"))


def test_merge_check_without_an_upstream_cannot_tell():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    g.commit(d, "init")
    assert g.merge_check(d) is None


def test_merge_upstream_makes_a_merge_commit_and_keeps_your_commits():
    d = _diverged(clash=False)
    mine = _head(d)
    ok, out, clash = g.merge_upstream(d)
    assert ok is True and clash == [], out
    st = g.status(d)
    assert (st["ahead"], st["behind"]) == (2, 0) and st["files"] == [], st
    parents = subprocess.run(["git", "-C", d, "log", "-1", "--format=%P"], capture_output=True, text=True).stdout.split()
    assert len(parents) == 2 and parents[0] == mine, parents     # a merge, not a rebase: your commit kept its sha


def test_merge_upstream_never_starts_a_clash():
    d = _diverged(clash=True)
    before = _head(d)
    ok, _out, clash = g.merge_upstream(d)
    assert ok is False and clash == ["a.txt"]
    assert _head(d) == before and g.status(d)["files"] == []
    assert not os.path.exists(os.path.join(d, ".git", "MERGE_HEAD"))


def test_merge_upstream_undoes_a_clash_the_dry_run_missed(monkeypatch):
    """A race (or a git too old for merge-tree): the real merge clashes, so it is
    aborted at once and its files come back; nothing is left half-merged."""
    d = _diverged(clash=True)
    before = _head(d)
    monkeypatch.setattr(g, "merge_check", lambda cwd, **kw: [])
    ok, out, clash = g.merge_upstream(d)
    assert ok is False and clash == ["a.txt"] and "CONFLICT" in out, out
    assert _head(d) == before and g.status(d)["files"] == []
    assert not os.path.exists(os.path.join(d, ".git", "MERGE_HEAD"))


def test_merge_upstream_keeps_your_edits_safe(monkeypatch):
    """Edits to a file origin changed: git refuses before starting, so they stay.
    With no dry run it won't merge over edits at all, since an abort could lose them."""
    d = _diverged(clash=False)
    _write(d, "a.txt", "my uncommitted edit\n")
    ok, out, clash = g.merge_upstream(d)
    assert ok is False and clash == [] and out, out
    assert open(os.path.join(d, "a.txt")).read() == "my uncommitted edit\n"
    d2 = _diverged(clash=False)
    _write(d2, "b.txt", "edited, not committed\n")
    monkeypatch.setattr(g, "merge_check", lambda cwd, **kw: None)
    ok, out, clash = g.merge_upstream(d2)
    assert ok is False and "uncommitted" in out and clash == []
    assert open(os.path.join(d2, "b.txt")).read() == "edited, not committed\n"


def test_incoming_commits_carry_their_time():
    d = _diverged(clash=False)
    got = g.incoming(d)
    assert [c["subject"] for c in got] == ["theirs"] and got[0]["sha"] and got[0]["ts"] > 0, got


def test_fetched_at_counts_a_fetch_from_any_worktree():
    """FETCH_HEAD is per worktree but the remote refs it moves are shared, so a
    fetch run in a worktree is as fresh for the main checkout, and back."""
    _bare, d, _branch = _published()
    assert g.status(d)["fetched_at"] is None
    w = os.path.join(tempfile.mkdtemp(), "w")
    _run(d, "worktree", "add", "-q", "-b", "feat", w)
    ok, out = g.fetch(w)
    assert ok is True, out
    at = g.status(d)["fetched_at"]
    assert at is not None and g.status(w)["fetched_at"] == at


def test_unpublished_counts_what_a_publish_would_send():
    _bare, d, branch = _published()
    assert "unpublished" not in g.status(d)            # tracked: ahead says it
    _run(d, "checkout", "-qb", "feat")
    for n in ("two", "three"):
        _write(d, "a.txt", n)
        g.commit(d, n)
    st = g.status(d)
    assert st["upstream"] == "" and st["unpublished"] == 2, st
    _run(d, "checkout", "-q", "--detach")
    assert "unpublished" not in g.status(d)            # no branch to publish
    lone = _mkrepo()                                   # no origin to publish to
    _write(lone, "a.txt", "one\n")
    g.commit(lone, "init")
    assert g.status(lone)["unpublished"] is None


def test_badge_counts_branches_and_worktrees():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    b = g.badge(d)
    assert b["branches"] == 1 and b["worktrees"] == 0
    _run(d, "branch", "feat")
    _run(d, "worktree", "add", os.path.join(tempfile.mkdtemp(), "w1"), "feat")
    b = g.badge(d)
    assert b["branches"] == 2 and b["worktrees"] == 1
    assert g.badge(tempfile.mkdtemp()) is None          # not a repo


def test_a_badge_is_three_git_runs(monkeypatch):
    # GET /local/git/all badges every sidebar repo each 10 s (Sentry MYSTICAL-S):
    # 7 runs a repo there, 3 of them the same is-it-a-repo question.
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    runs, real = [], g._run
    monkeypatch.setattr(g, "_run", lambda *a, **k: runs.append(a[1:3]) or real(*a, **k))
    assert g.badge(d)["branches"] == 1
    assert len(runs) <= 3, runs


def test_commit_files_and_show_file():
    d = _mkrepo()
    _write(d, "a.txt", "one\ntwo\n")
    _write(d, "gone.txt", "bye\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "one\ntwo\nthree\n")
    _write(d, "new.txt", "hi\n")
    os.remove(os.path.join(d, "gone.txt"))
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "second")
    sha = g.head_sha(d)
    r = g.commit_files(d, sha)
    marks = {f["name"]: f["mark"] for f in r["files"]}
    assert r["ok"] and marks == {"a.txt": "M", "new.txt": "A", "gone.txt": "D"}, r
    assert r["add"] == 2 and r["del"] == 1, r
    assert "+three" in g.show_file(d, sha, "a.txt")
    # the first commit has no parent — still lists its files
    root = g.commit_files(d, g.log_graph(d, 10)[-1]["sha"])
    assert len(root["files"]) == 2, root
    # a sha-shaped argument is required, so no option injection through it
    assert g.commit_files(d, "--upload-pack=x")["ok"] is False
    assert g.show_file(d, sha, "../escape.txt") == ""


def test_commit_info_tells_the_whole_commit():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    first = g.head_sha(d)
    _write(d, "a.txt", "one\ntwo\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "second line\n\nWhy it changed,\nover two lines.")
    sha = g.head_sha(d)
    r = g.commit_info(d, sha[:10])
    assert r["ok"] and r["sha"] == sha and r["parents"] == [first], r
    assert r["subject"] == "second line" and r["body"] == "Why it changed,\nover two lines.", r
    assert r["author"] and r["ts"] > 0 and r["cts"] > 0, r
    assert [f["name"] for f in r["files"]] == ["a.txt"] and r["add"] == 1 and r["del"] == 0, r
    assert g.commit_info(d, first)["parents"] == []
    assert g.commit_info(d, "--upload-pack=x") == {"ok": False}
    assert g.commit_info(d, "0" * 40) == {"ok": False}


def test_since_a_checkpoint():
    d = _mkrepo()
    _write(d, "a.txt", "one\ntwo\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    sha = g.head_sha(d)
    # nothing has happened yet
    assert g.since(d, sha) == {"ok": True, "files": [], "add": 0, "del": 0}
    # a later commit AND uncommitted work both count as drift since the checkpoint
    _write(d, "a.txt", "one\ntwo\nthree\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "more")
    _write(d, "b.txt", "new\n")
    _run(d, "add", "-A")
    r = g.since(d, sha)
    assert r["ok"] and r["add"] == 2 and r["del"] == 0, r
    assert {f["name"] for f in r["files"]} == {"a.txt", "b.txt"}, r
    # sha-shaped only, so no option injection; and no repo → not ok
    assert g.since(d, "--output=/tmp/x")["ok"] is False
    assert g.since(tempfile.mkdtemp(), sha)["ok"] is False


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


def test_status_splits_staged_from_unstaged():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _write(d, "b.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "two\n")          # staged only
    _run(d, "add", "a.txt")
    _write(d, "b.txt", "two\n")          # unstaged only
    _write(d, "c.txt", "new\n")          # untracked
    by = {f["path"]: f for f in g.status(d)["files"]}
    assert (by["a.txt"]["x"], by["a.txt"]["y"]) == ("M", ".")
    assert (by["b.txt"]["x"], by["b.txt"]["y"]) == (".", "M")
    assert (by["c.txt"]["x"], by["c.txt"]["y"]) == ("?", "?")
    # staged again after the unstaged edit: both halves are dirty at once
    _write(d, "a.txt", "three\n")
    a = {f["path"]: f for f in g.status(d)["files"]}["a.txt"]
    assert (a["x"], a["y"]) == ("M", "M")


def test_stage_unstage_round_trip():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "two\n")
    assert g.stage(d, ["a.txt"])[0]
    assert {f["path"]: f["x"] for f in g.status(d)["files"]}["a.txt"] == "M"
    assert g.unstage(d, ["a.txt"])[0]
    assert {f["path"]: f["x"] for f in g.status(d)["files"]}["a.txt"] == "."
    assert g.stage(d, ["../escape.txt"]) == (False, "no files selected")


def test_discard_restores_tracked_and_deletes_untracked():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "two\n")
    _write(d, "u.txt", "new\n")
    ok, _out = g.discard(d, ["a.txt", "u.txt"])
    assert ok
    assert open(os.path.join(d, "a.txt")).read() == "one\n"
    assert not os.path.exists(os.path.join(d, "u.txt"))
    assert g.status(d)["files"] == []


def test_commit_takes_the_index_when_something_is_staged():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _write(d, "b.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _write(d, "a.txt", "two\n")
    _write(d, "b.txt", "two\n")
    _run(d, "add", "a.txt")
    ok, _out = g.commit(d, "only a")
    assert ok
    # b was left out of the index on purpose, so it survives the commit dirty
    assert [f["path"] for f in g.status(d)["files"]] == ["b.txt"]
    # nothing staged now: commit falls back to sweeping everything up
    assert g.commit(d, "the rest")[0]
    assert g.status(d)["files"] == []


def test_merged_branches_reports_only_contained_branches():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    # `done` is merged in; `wip` has a commit of its own that base never took.
    _commit_on_branch(d, "done")
    _write(d, "b.txt", "two\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "done work")
    _run(d, "checkout", "-q", base)
    _run(d, "merge", "-q", "--no-edit", "done")
    _commit_on_branch(d, "wip", base)
    _write(d, "c.txt", "three\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "wip work")
    _run(d, "checkout", "-q", base)

    merged = g.merged_branches(d, base)
    assert "done" in merged
    assert "wip" not in merged
    # base is contained in itself; reporting it would flag the trunk as disposable
    assert base not in merged
    # no base given → the repo's default branch, same answer here
    assert g.merged_branches(d) == merged
    assert g.merged_branches(tempfile.mkdtemp()) == []


def test_merged_branches_skips_a_detached_head():
    # `git branch --merged` lists a detached checkout as "(HEAD detached at …)";
    # that is not a branch, and the dashboard drew it as one (seen on nr-kantoor).
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    _write(d, "a.txt", "two\n")
    _run(d, "commit", "-qam", "two")
    _run(d, "checkout", "-q", "--detach", "HEAD~1")
    assert g.merged_branches(d, base) == []


def test_branch_status_says_what_each_branch_has_against_the_base():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    # feat: two commits of its own, checked out in a worktree with one dirty file
    _commit_on_branch(d, "feat")
    for n in ("b", "c"):
        _write(d, f"{n}.txt", n)
        _run(d, "add", "-A")
        _run(d, "commit", "-qm", n)
    _run(d, "checkout", "-q", base)
    wt = tempfile.mkdtemp()
    os.rmdir(wt)
    _run(d, "worktree", "add", "-q", wt, "feat")
    _write(wt, "b.txt", "changed")
    # old: merged into base, no worktree; base then moves one commit on
    _commit_on_branch(d, "old")
    _write(d, "o.txt", "o")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "old work")
    _run(d, "checkout", "-q", base)
    _run(d, "merge", "-q", "--no-edit", "old")
    _write(d, "m.txt", "m")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "base moves on")

    st = g.branch_status(d)
    assert st["base"] == base
    rows = {r["name"]: r for r in st["branches"]}
    assert set(rows) == {base, "feat", "old"}
    feat, old, main = rows["feat"], rows["old"], rows[base]
    assert (feat["ahead"], feat["behind"]) == (2, 2)        # its b, c · base's merge + move
    assert feat["dirty"] == 1 and os.path.realpath(feat["worktree"]) == os.path.realpath(wt)
    assert feat["upstream"] == "" and feat["unpushed"] is None   # never pushed
    assert feat["merged"] is False and feat["at"] > 0
    assert feat["subject"] == "c"
    assert feat["sha"] == subprocess.check_output(["git", "-C", d, "rev-parse", "feat"], text=True).strip()
    assert old["merged"] is True and old["worktree"] is None and old["dirty"] is None
    assert main["main"] is True and (main["ahead"], main["behind"]) == (0, 0)
    assert g.branch_status(tempfile.mkdtemp()) == {"base": "", "branches": []}


def test_branch_status_lists_a_detached_checkout_by_its_commit():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    _write(d, "a.txt", "two\n")
    _run(d, "commit", "-qam", "two")
    _run(d, "checkout", "-q", "--detach", "HEAD~1")
    rows = g.branch_status(d)["branches"]
    det = [r for r in rows if r["name"] == ""]
    assert len(det) == 1
    assert det[0]["head"] and det[0]["main"] is True and det[0]["behind"] == 1
    assert det[0]["subject"] == "init" and det[0]["at"] > 0
    assert [r["name"] for r in rows if r["name"]] == [base]


def test_branch_status_asks_git_once_about_what_two_commits_have_between_them(monkeypatch):
    # The BRANCHES tab polls every 30 s. A reflog, a rev-list and a dry-run merge per
    # branch, with nothing moved, were 76 git runs and 0.76 s for 24 branches (Sentry MYSTICAL-T).
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    wt = tempfile.mkdtemp()
    os.rmdir(wt)
    _run(d, "worktree", "add", "-q", "-b", "feat", wt)   # "Created from HEAD", as the dashboard's are
    _write(wt, "b.txt", "b")
    _run(wt, "add", "-A")
    _run(wt, "commit", "-qm", "feat work")
    _commit_on_branch(d, "other")
    _run(d, "checkout", "-q", base)
    _write(d, "m.txt", "m")                       # the base moves on: both are ahead and behind
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "base moves on")
    first = g.branch_status(d)
    feat = {r["name"]: r for r in first["branches"]}["feat"]
    assert (feat["target"], feat["ahead"], feat["behind"], feat["clash"], feat["dirty"]) == (base, 1, 1, [], 0)

    ran, real = [], g._run
    monkeypatch.setattr(g, "_run", lambda cwd, *a, **k: (ran.append(a[2] if a[0] == "-c" else a[0]),
                                                         real(cwd, *a, **k))[1])
    assert g.branch_status(d) == first
    assert not {"reflog", "rev-list", "merge-tree", "merge-base"} & set(ran)

    def row(targets=None):
        return {r["name"]: r for r in g.branch_status(d, targets)["branches"]}["feat"]
    _write(wt, "new.txt", "x")                    # an uncommitted file moves no ref, and still shows
    assert row()["dirty"] == 1
    assert row({"feat": ""})["target"] == "" and row()["target"] == base   # a pick is read at once
    ran.clear()
    _run(wt, "add", "-A")
    _run(wt, "commit", "-qm", "more")             # feat moved: git is asked about feat, not about other
    assert (row()["ahead"], row()["worked"]) == (2, True)
    assert (ran.count("rev-list"), ran.count("merge-tree"), ran.count("reflog")) == (1, 1, 0)


def test_branch_status_asks_git_about_the_branches_side_by_side(monkeypatch):
    # A base that moved leaves every branch to ask again, against its new tip. One at a
    # time that was 60 git runs and 461 ms for 24 branches: as slow as before the answers
    # were kept, and past the limit on a slower machine (review of MYSTICAL-T's fix).
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    for name in ("one", "two", "three"):
        _run(d, "checkout", "-q", "-b", name, base)
        _write(d, f"{name}.txt", name)
        _run(d, "add", "-A")
        _run(d, "commit", "-qm", f"{name} work")
    _run(d, "checkout", "-q", base)
    _write(d, "m.txt", "m")                       # the base moves on: all three are ahead and behind
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "base moves on")
    first = g.branch_status(d)
    assert [(r["ahead"], r["behind"], r["clash"]) for r in first["branches"] if r["name"] != base] == [(1, 1, [])] * 3

    asking, most, lock, real = [0], [0], threading.Lock(), g._run

    def slow(cwd, *a, **k):                       # what a branch asks of git takes a while
        if a[0] not in ("rev-list", "merge-tree"):
            return real(cwd, *a, **k)
        with lock:
            asking[0] += 1
            most[0] = max(most[0], asking[0])
        try:
            time.sleep(0.05)
            return real(cwd, *a, **k)
        finally:
            with lock:
                asking[0] -= 1

    monkeypatch.setattr(g, "_run", slow)
    g._answers.clear()                            # as after a restart, or a base that moved
    assert g.branch_status(d) == first            # the same rows in the same order
    assert most[0] > 1

    monkeypatch.setattr(g, "DRY_RUNS", 2)         # the dry runs are still the newest few with work to land
    g._answers.clear()
    assert [r["clash"] for r in g.branch_status(d)["branches"] if r["name"] != base] == [[], [], None]


def test_current_branch_detached_names_something_useful():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    base = g.current_branch(d)
    assert base and base != "HEAD"
    # detached at a commit a branch points at → that branch, not "HEAD"
    _run(d, "checkout", "-q", "--detach", "HEAD")
    assert g.current_branch(d) == base
    # detached behind a branch (a worktree whose branch moved to another
    # checkout) → that branch, without name-rev's "~1" distance
    _run(d, "checkout", "-q", base)
    _write(d, "a.txt", "two\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "ahead")
    _run(d, "checkout", "-q", "--detach", "HEAD~1")
    assert g.current_branch(d) == base
    # detached at a commit no branch contains → the short sha
    _write(d, "a.txt", "three\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "loose")
    sha = subprocess.run(["git", "-C", d, "rev-parse", "--short", "HEAD"],
                         capture_output=True, text=True).stdout.strip()
    assert g.current_branch(d) == sha


def test_worktree_name_only_names_a_linked_tree():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    # the main checkout is not a worktree anyone needs disambiguated
    assert g.worktree_name(d) == ""
    assert g.worktree_name(os.path.join(d, "sub")) == ""  # a path that isn't there
    wt = os.path.join(tempfile.mkdtemp(), "side-tree")
    _run(d, "worktree", "add", "-q", "-b", "side", wt)
    assert g.worktree_name(wt) == "side-tree"
    # a subdir of the worktree still answers the tree's name
    os.makedirs(os.path.join(wt, "deep", "er"), exist_ok=True)
    assert g.worktree_name(os.path.join(wt, "deep", "er")) == "side-tree"
    assert g.worktree_name(tempfile.mkdtemp()) == ""  # outside any repo
    assert g.worktree_name("") == ""


def test_main_checkout_folds_a_worktree_into_its_repo():
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    assert g.main_checkout(d) == d                       # already the main checkout
    wt = os.path.join(tempfile.mkdtemp(), "side-tree")
    _run(d, "worktree", "add", "-q", "-b", "side", wt)
    assert os.path.realpath(g.main_checkout(wt)) == os.path.realpath(d)
    deep = os.path.join(wt, "deep", "er")
    os.makedirs(deep, exist_ok=True)
    assert os.path.realpath(g.main_checkout(deep)) == os.path.realpath(d)
    outside = tempfile.mkdtemp()                         # no repo -> unchanged
    assert g.main_checkout(outside) == outside
    assert g.main_checkout("") == ""


def test_current_branch_detached_on_remote_ref_drops_the_remote():
    # a worktree parked on origin/foo after the local foo was deleted: the chip
    # should read "foo", not "origin/foo"
    up = _mkrepo()
    _write(up, "a.txt", "one\n")
    _run(up, "add", "-A")
    _run(up, "commit", "-qm", "init")
    _run(up, "branch", "feat/photos")

    d = _mkrepo()
    _run(d, "remote", "add", "origin", up)
    _run(d, "fetch", "-q", "origin")
    _run(d, "checkout", "-q", "--detach", "origin/feat/photos")
    assert g.current_branch(d) == "feat/photos"


def test_current_branch_of_a_removed_tree_runs_no_git(monkeypatch):
    # every session that ever worked in a since-removed worktree still asks for
    # its branch on each 5 s sidebar poll: a stat, not a git process apiece
    calls = []
    monkeypatch.setattr(g, "_run", lambda *a, **k: calls.append(a) or (128, "", ""))
    assert g.current_branch(os.path.join(tempfile.mkdtemp(), "gone")) == ""
    assert calls == []


def test_drop_pr_copy_deletes_a_review_copy_only_when_nothing_is_lost():
    """A Rivendell review reads a PR by fetching pull/<n>/head into a local pr-<n>
    branch, which then sits in every branch list. It goes once every commit on it is
    on a remote branch, or it is exactly the PR's head on GitHub. A commit of its
    own, or a checkout using it, keeps it."""
    bare = tempfile.mkdtemp()
    subprocess.run(["git", "init", "--bare", "-q", bare], check=True)
    d = _mkrepo()
    _write(d, "a.txt", "one\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "init")
    _run(d, "remote", "add", "origin", bare)
    base = g.current_branch(d)
    for n in (7, 8, 9):
        _run(d, "push", "-q", "origin", f"HEAD:refs/pull/{n}/head")
        _run(d, "fetch", "-q", "origin", f"pull/{n}/head:pr-{n}")
    _run(d, "checkout", "-q", "pr-8")
    _write(d, "b.txt", "two\n")
    _run(d, "add", "-A")
    _run(d, "commit", "-qm", "local work")
    _run(d, "checkout", "-q", base)
    _run(d, "worktree", "add", "-q", os.path.join(tempfile.mkdtemp(), "wt"), "pr-9")

    assert g.drop_pr_copy(d, 7) is True      # exactly the PR's head on GitHub
    assert g.drop_pr_copy(d, 8) is False     # has a commit GitHub never got
    assert g.drop_pr_copy(d, 9) is False     # a checkout is using it
    assert g.drop_pr_copy(d, 10) is False    # no such branch
    # The PR moved on after the review fetched it, but its commits are on a remote branch.
    _run(d, "fetch", "-q", "origin", "pull/9/head:pr-11")
    _run(d, "push", "-q", "origin", "pr-8:refs/pull/11/head", f"HEAD:refs/heads/{base}")
    _run(d, "fetch", "-q", "origin")
    assert g.drop_pr_copy(d, 11) is True
    assert sorted(g.branches(d)) == sorted([base, "pr-8", "pr-9"])


def _feature():
    """origin has main; `feat` (made from it) has one pushed and one local commit,
    and main moved on by one since."""
    bare, d, branch = _published()
    _run(d, "checkout", "-q", "-b", "feat")
    _write(d, "f1.txt", "1\n"); _run(d, "add", "-A"); _run(d, "commit", "-q", "-m", "pushed one")
    _run(d, "push", "-q", "-u", "origin", "feat")
    _write(d, "f2.txt", "2\n"); _run(d, "add", "-A"); _run(d, "commit", "-q", "-m", "local one")
    _run(d, "checkout", "-q", branch)
    _write(d, "m.txt", "m\n"); _run(d, "add", "-A"); _run(d, "commit", "-q", "-m", "main moved")
    _run(d, "push", "-q", "origin", branch)
    _run(d, "checkout", "-q", "feat")
    return d, branch


def test_ledger_splits_local_from_shipped_and_counts_the_base():
    d, base = _feature()
    got = g.ledger(d, base)
    assert [c["subject"] for c in got["local"]] == ["local one"], got
    assert [c["subject"] for c in got["shipped"]] == ["pushed one"] and got["shipped_n"] == 1, got
    assert (got["ahead"], got["behind"], got["ref"]) == (2, 1, f"origin/{base}"), got
    # No base (the branch is its own, or the name is unknown): only what a push sends.
    for none in ("", "nope"):
        bare = g.ledger(d, none)
        assert bare["base"] == "" and bare["shipped"] == [] and len(bare["local"]) == 1, bare


def test_ledger_without_an_upstream_lists_everything_the_base_lacks():
    _bare, d, base = _published()
    _run(d, "checkout", "-q", "-b", "solo")
    _write(d, "s.txt", "s\n"); _run(d, "add", "-A"); _run(d, "commit", "-q", "-m", "never pushed")
    got = g.ledger(d, base)
    assert [c["subject"] for c in got["local"]] == ["never pushed"] and got["shipped"] == [] and got["ahead"] == 1, got


def test_update_from_the_base_merges_it_in():
    d, base = _feature()
    ok, out, clash = g.merge_upstream(d, g.base_ref(d, base))
    assert ok is True and clash == [], out
    assert g.ledger(d, base)["behind"] == 0 and os.path.exists(os.path.join(d, "m.txt"))


def test_undo_commit_takes_back_only_an_unpushed_commit():
    d, _base = _feature()
    ok, out = g.undo_commit(d)
    assert ok is True, out
    st = g.status(d)
    assert st["ahead"] == 0 and [f["path"] for f in st["files"]] == ["f2.txt"], st   # its change is kept, staged
    _run(d, "stash", "-q", "-u")
    before = _head(d)
    ok, out = g.undo_commit(d)
    assert ok is False and "origin" in out and _head(d) == before
