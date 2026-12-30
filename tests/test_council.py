import json

from bridge import accounts, acp_agents, council, profiles, store, usage

store.init()

def test_parse_review_reads_the_last_json_block():
    t = 'Looks fine.\n```json\n{"score": 3}\n```\nFinal:\n```json\n{"score": 7.46, "summary": "one race", "findings": [{"sev": "must", "file": "bridge/git.py", "line": 584, "title": "push() hides exit 1"}]}\n```'
    r = council.parse_review(t)
    assert r["score"] == 7.5 and r["summary"] == "one race"
    assert r["findings"] == [{"sev": "must", "file": "bridge/git.py", "line": 584, "title": "push() hides exit 1", "why": ""}]

    assert council.parse_review("no json here") is None
    assert council.parse_review('{"score": 14}') is None
    r = council.parse_review('{"score": 8, "findings": [{"sev": "huge", "file": "a.py", "line": "x", "title": "t"}, {"sev": "nit", "file": "b.py"}]}')
    assert r["findings"] == [{"sev": "should", "file": "a.py", "line": None, "title": "t", "why": ""}]
    # never raises
    assert council.parse_review('{"score": 8, "findings": 5}')["findings"] == []
    assert council.parse_review('{"score": 8, "findings": [1, null, {"title": "t", "file": "a"}]}')["findings"][0]["title"] == "t"
    assert council.parse_review('{"a":' + "[" * 100000) is None
    # The refute read's verdicts.
    t = 'thinking {"verdicts": []}\n```json\n{"verdicts": [{"n": 1, "holds": false, "why": "guarded at L3"}, {"n": 2, "holds": "yes"}, {"n": true, "holds": true}, 7]}\n```'
    assert council.parse_verdicts(t) == {"verdicts": {1: {"holds": False, "why": "guarded at L3"}}}
    assert council.parse_verdicts('{"score": 8}') is None
    assert council._result("nope", False, council.parse_verdicts)["error"] == "no verdicts in the reviewer's answer"

def test_merge_joins_near_lines_and_keeps_the_higher_severity():
    by = {"claude": {"score": 7, "findings": [{"sev": "must", "file": "git.py", "line": 584, "title": "A"}]},
          "codex": {"score": 8, "findings": [{"sev": "should", "file": "git.py", "line": 586, "title": "B"},
                                             {"sev": "nit", "file": "taskcheck.py", "line": 10, "title": "C"}]}}
    m = council.merge(by)
    assert [(f["sev"], f["file"], f["by"]) for f in m] == [("must", "git.py", ["claude", "codex"]), ("nit", "taskcheck.py", ["codex"])]
    assert m[0]["id"] == "git.py:584" and m[0]["title"] == "A"
    # Lineless findings: each its own id, dismissable by it; line 0 is a line, as _at prints it.
    m = council.merge({"claude": {"score": 6, "findings": [{"sev": "must", "file": "a.py", "line": None, "title": "T"},
                                                           {"sev": "nit", "file": "a.py", "line": None, "title": "U"}]}})
    must, nit = m
    assert must["id"] != nit["id"]
    assert council.blocking(m, ["claude"], [nit["id"]]) == [must]
    assert council.blocking(m, ["claude"], [must["id"]]) == []
    zero = council.merge({"claude": {"score": 6, "findings": [{"sev": "nit", "file": "a.py", "line": 0, "title": "Z"}]}})
    assert zero[0]["id"] == "a.py:0"
    # A must-fix blocks when more than half of those that answered flag it.
    must = lambda *by: {"id": f"{len(by)}.py:1", "sev": "must", "file": f"{len(by)}.py", "line": 1, "title": "A", "by": list(by)}
    one, two, three = must("claude:1"), must("claude:1", "codex:"), must("claude:1", "codex:", "kimi:")
    assert council.blocking([one], ["claude:1"], []) == [one]                                   # 1 of 1
    assert council.blocking([one, two], ["claude:1", "codex:"], []) == [two]                    # both of 2
    assert council.blocking([one, two], ["claude:1", "codex:", "kimi:"], []) == [two]           # 2 of 3
    assert council.blocking([two, three], ["claude:1", "codex:", "kimi:", "claude:2"], []) == [three]   # 3 of 4
    should = dict(three, sev="should")
    assert council.blocking([should], ["claude:1", "codex:", "kimi:"], []) == []
    assert council.blocking([two], ["claude:1", "codex:"], ["2.py:3"]) == []                    # dismissed nearby


def test_decide_fix_prompt_and_answers():
    seats = {k: {"state": st} for k, st in (("claude:1", "done"), ("codex:", "done"), ("kimi:", "out"))}
    c = {"round": 2, "max_rounds": 5, "bar": 9.0, "rounds": [{"score": 8.1, "seats": seats, "findings": [
        {"sev": "must", "file": "bridge/git.py", "line": 584, "title": "push() hides exit 1", "by": ["claude:1", "codex:"], "state": "open"}]}]}
    p = council.fix_prompt(c)
    assert p.startswith("[council 2/5] 8.1 of 9.0\n")
    assert "1. MUST · bridge/git.py:584 · 2 of 2 · push() hides exit 1" in p            # of those that answered
    assert council.answers("1. NO: not a bug, see runner.py:271\n2. fixed it\n3) NO - churn") == {1: "not a bug, see runner.py:271", 3: "churn"}
    assert council.answers("1. NO:\n2. fixed") == {}                 # answers don't cross lines
    base = {"bar": 9.0, "max_rounds": 3, "stop_early": True}
    r = lambda s, b=0: {"score": s, "blocking": b}
    assert council.decide({**base, "round": 1, "rounds": [r(9.2)]}) == "passed"
    assert council.decide({**base, "round": 1, "rounds": [r(9.5, 1)]}) == "fixing"
    assert council.decide({**base, "round": 2, "rounds": [r(7.0), r(6.9)]}) == "stopped:stalled"
    assert council.decide({**base, "stop_early": False, "round": 2, "rounds": [r(7.0), r(6.9)]}) == "fixing"
    assert council.decide({**base, "round": 3, "rounds": [r(6), r(7), r(8)]}) == "stopped:max_rounds"
    # The severity gate decides on blocking findings, not the score.
    base = dict(base, gate="severity")
    assert council.decide({**base, "round": 1, "rounds": [r(5.0)]}) == "passed"
    assert council.decide({**base, "round": 2, "rounds": [r(5.0, 2), r(4.0, 1)]}) == "fixing"     # fewer blocking: progress
    assert council.decide({**base, "round": 2, "rounds": [r(5.0, 1), r(8.0, 1)]}) == "stopped:stalled"

def test_settings_clamp_and_only_accounts_that_exist_can_review(monkeypatch):
    """A switch for a login that isn't there would turn on whichever login takes its slot next."""
    s = council.save_settings({"bar": 12, "max_rounds": 0, "projects": {"codex": ["/a", 3]}, "junk": 1})
    assert s["bar"] == 10.0 and s["max_rounds"] == 1 and s["projects"] == {"codex": ["/a"]} and "junk" not in s
    assert council.save_settings({"bar": 8.7, "max_rounds": 5})["bar"] == 8.5
    # Bad input keeps what was there.
    before = council.save_settings({"bar": 8, "max_rounds": 4, "projects": {"codex": ["/a"]}})
    s = council.save_settings({"bar": "x", "max_rounds": "y", "projects": 5, "reviewers": "claude:1", "stop_early": "yes"})
    assert (s["bar"], s["max_rounds"], s["projects"], s["reviewers"]) == (8.0, 4, {"codex": ["/a"]}, before["reviewers"])
    assert council.save_settings({"bar": float("nan")})["bar"] == 8.0
    assert council.save_settings({"bar": 1e308})["bar"] == 10.0
    assert council.save_settings({"max_rounds": 10**400})["max_rounds"] == 10
    store.set_setting("council", None)          # the test DB is shared: leave the defaults for the next test
    monkeypatch.setattr(accounts, "list_accounts", lambda: [{"slot": 1}, {"slot": 2}])
    # Removing an account takes its reviewer off: a new login that takes the same Claude slot starts off.
    a = acp_agents.add_account("codex", "team", "key", "sk-test-0123456789")
    council.save_settings({"reviewers": ["claude:1", "claude:2", f"codex:{a['id']}", "codex:"]})
    accounts.remove(2)
    acp_agents.remove_account(a["id"])
    assert council.settings()["reviewers"] == ["claude:1", "codex:"]
    monkeypatch.setattr(acp_agents, "account", lambda i: {"a_k": {"id": "a_k", "agent": "codex"}}.get(i))
    s = council.save_settings({"reviewers": ["claude:2", "claude:9", "codex:", "codex:a_k", "kimi:a_k",
                                             "gemini:", "x:", "claude:2", 7, "claude:"]})
    assert s["reviewers"] == ["claude:2", "codex:", "codex:a_k"]        # gemini has no login of its own: keys only
    s = council.save_settings({"projects": {"kimi": ["/k"], "claude": ["/c"], "gemini": "/g", "nope": ["/n"]}})
    assert s["projects"] == {"kimi": ["/k"]}                             # Claude logins read every project
    store.set_setting("council", None)


def test_the_old_two_switches_become_accounts_once(monkeypatch):
    """Claude's switch goes to the login new sessions start on, Codex's to its first account."""
    codex = []
    monkeypatch.setattr(acp_agents, "accounts", lambda a=None: [x for x in codex if a in (None, x["agent"])])
    store.set_setting("council", None)                                  # never saved: both were on
    assert council.settings()["reviewers"] == ["claude:1", "codex:"]    # no profile yet: this machine's logins
    monkeypatch.setattr(profiles, "claude_slot_usable", lambda slot: True)
    profiles.set_default_profile(profiles.create({"name": "work", "account": "2"})["id"])
    codex.append({"id": "a_team", "agent": "codex", "label": "team"})
    store.set_setting("council", json.dumps({"bar": 8.5, "codex": True, "codex_projects": ["/a"]}))
    s = council.settings()
    assert (s["reviewers"], s["projects"], s["bar"]) == (["claude:2", "codex:a_team"], {"codex": ["/a"]}, 8.5)
    assert not {"claude", "codex", "codex_projects"} & set(s)
    profiles.set_default_profile(profiles.create({"name": "spare", "account": "3"})["id"])
    assert council.settings()["reviewers"] == ["claude:2", "codex:a_team"]   # moved once, not again
    store.set_setting("council", json.dumps({"claude": False, "codex": False}))
    assert council.settings()["reviewers"] == []
    store.set_setting("council", None)

# --- seats ---------------------------------------------------------------
import shutil
import subprocess
import threading

import pytest

from bridge import acp, acp_agents, codex_app, git, native, providers, runner

_G = ["git", "-c", "user.email=t@t", "-c", "user.name=t"]


def _git(cwd, *a):
    subprocess.run([*_G, *a], cwd=cwd, check=True, capture_output=True)


def _build_clone(tmp_path):
    _git(tmp_path, "init", "-q", "--bare", "-b", "main", "remote.git")
    _git(tmp_path, "clone", "-q", "remote.git", "c")
    c = tmp_path / "c"
    (c / "a.txt").write_text("one\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "first"); _git(c, "push", "-q", "-u", "origin", "HEAD")
    return c


@pytest.fixture(scope="module")
def _templates(tmp_path_factory):
    """The two checkouts the git tests here start from, each built once per module and
    copied into every test's own tmp_path: _build_released alone is ~70 git runs."""
    clone = tmp_path_factory.mktemp("council-clone")
    _build_clone(clone)
    released = tmp_path_factory.mktemp("council-released")
    _build_released(released)
    return {"clone": clone, "released": released}


def _copy(template, tmp_path):
    """A test's own copy of a template: its origin pointed at its own bare repo (a clone
    records the absolute path), and the index's stat info taken anew after the copy."""
    shutil.copytree(template, tmp_path, symlinks=True, dirs_exist_ok=True)
    c = tmp_path / "c"
    _git(c, "remote", "set-url", "origin", str(tmp_path / "remote.git"))
    _git(c, "update-index", "-q", "--refresh")
    return c


@pytest.fixture
def clone(tmp_path, _templates):
    """main, one commit, pushed to its bare origin."""
    return _copy(_templates["clone"], tmp_path)


@pytest.fixture
def released(tmp_path, _templates):
    """_build_released's checkout, on feat/y."""
    return _copy(_templates["released"], tmp_path)


def test_material_reads_commits_and_uncommitted_changes(clone, monkeypatch):
    c = clone
    assert council.material(str(c)) is None                         # nothing to review
    assert council.standards(str(c)) == ""
    (c / "CODING_STANDARDS.md").write_text("Never cut a test.\n")
    assert council.standards(str(c)) == "Never cut a test.\n"
    (c / "b.txt").write_text("two\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "second")
    (c / "a.txt").write_bytes(b"one\nuncommitted line caf\xe9\n")    # latin-1 bytes survive
    m = council.material(str(c))
    assert len(m["commits"]) == 1 and m["commits"][0][1] == "second"
    assert "uncommitted line" in m["diff"] and m["files"] >= 2 and "\ufffd" in m["diff"]
    # A base branch found nowhere is an error, not nothing to review.
    with pytest.raises(RuntimeError, match="base branch release/gone"):
        council.material(str(c), "release/gone")
    real = council.git._run
    monkeypatch.setattr(council.git, "_run", lambda cwd, *a, **k: (124, "", "git timed out") if a[0] == "diff" else real(cwd, *a, **k))
    with pytest.raises(RuntimeError, match="git diff: git timed out"):
        council.material(str(c))


def test_material_caps_a_huge_diff(clone):
    c = clone
    (c / "big.txt").write_text("x" * 200_000 + "\n")
    (c / "small.txt").write_text("s\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "big")
    m = council.material(str(c))
    assert m["truncated"] and len(m["diff"]) <= council.DIFF_CAP
    assert m["left_out"] == ["big.txt"] and "small.txt" in m["diff"]


def test_review_prompt_carries_the_contract():
    m = {"commits": [["abc", "msg"]], "untracked": ["n.py"], "diff": "DIFF", "truncated": True, "left_out": ["big.txt"]}
    p = council.review_prompt(m, ["settled one"], ["answered one"])
    assert p.startswith(native.INTERNAL_ONESHOT_TAG)
    for bit in ('"score"', "must =", "settled one", "answered one", "abc msg", "n.py", "DIFF", "big.txt", "push would send"):
        assert bit in p
    p = council.review_prompt(m, [], [], "release/x", "RULE ONE")
    assert "since it left `release/x`" in p and "RULE ONE" in p


def _build_released(tmp_path):
    """main far ahead of release/x, cut early; release/x has 2 commits of its own,
    and feat/y, cut from release/x by name, 1."""
    c = _build_clone(tmp_path)
    _git(c, "branch", "release/x")
    for i in range(30):
        (c / "main.txt").write_text(f"{i}\n")
        _git(c, "add", "."); _git(c, "commit", "-qm", f"main {i}")
    _git(c, "checkout", "-q", "release/x")
    for i in range(2):
        (c / "rel.txt").write_text(f"{i}\n")
        _git(c, "add", "."); _git(c, "commit", "-qm", f"release {i}")
    _git(c, "checkout", "-q", "-b", "feat/y", "release/x")
    (c / "feat.txt").write_text("mine\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "feat own")
    return c


def _sha(c, ref):
    return subprocess.run(["git", "rev-parse", ref], cwd=c, capture_output=True, text=True).stdout.strip()


def test_a_branch_cut_from_a_release_branch_reads_against_it(released):
    c = released
    assert git.base_branch(str(c)) == ("release/x", _sha(c, "release/x"))
    m = council.material(str(c), "release/x")
    assert [s for _, s in m["commits"]] == ["feat own"] and m["files"] == 1
    assert len(council.material(str(c))["commits"]) == 3     # no base: the push base, as before
    # A recorded base wins over the reflog; one that won't resolve falls through.
    assert git.base_branch(str(c), recorded="main")[0] == "main"
    assert git.base_branch(str(c), recorded="gone/branch")[0] == "release/x"
    # With no reflog the nearest local branch is the base.
    _git(c, "reflog", "expire", "--expire=now", "--all")
    assert git.base_branch(str(c)) == ("release/x", _sha(c, "release/x"))


def test_a_flow_review_says_what_it_read_and_which_commits_are_pushed(clone):
    """efasone/app 12-10: a round read 12 pushed commits against the Base branch,
    the fix prompt called them "what a push would send", and a finding asked to reword them."""
    c = clone
    _git(c, "checkout", "-qb", "feat/z")
    for s in ("pushed one", "local one"):
        (c / "z.txt").write_text(s + "\n")
        _git(c, "add", "."); _git(c, "commit", "-qm", s)
        if s == "pushed one":
            _git(c, "push", "-q", "-u", "origin", "feat/z")
    assert [s for _, s in council.material(str(c))["commits"]] == ["local one"]     # no base: what a push would send
    m = council.material(str(c), "main")
    assert [s for _, s in m["commits"]] == ["local one", "pushed one"]
    assert [s for sha, s in m["commits"] if sha in m["pushed"]] == ["pushed one"]
    p = council.review_prompt(m, [], [], "main")
    assert "(pushed) pushed one" in p and "(pushed) local one" not in p
    assert "only a force-push" in p
    c2 = {"round": 1, "max_rounds": 3, "bar": 9.0, "base": "main",
          "rounds": [{"score": 7.0, "seats": {}, "findings": []}]}
    assert "the work since this branch left `main`" in council.fix_prompt(c2)
    assert "push would send" not in council.fix_prompt(c2)
    assert "push would send" in council.fix_prompt({**c2, "base": ""})


def test_a_local_default_left_behind_adds_none_of_origins_work(clone):
    """Rivendell, 2026-12-30: nobody had pulled main there for a day, so a build on origin's main read ten more commits."""
    c, old = clone, _sha(clone, "main")
    (c / "theirs.txt").write_text("t\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "theirs"); _git(c, "push", "-q", "origin", "main")
    _git(c, "checkout", "-q", "-b", "feat/z")
    (c / "own.txt").write_text("o\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "own")
    _git(c, "update-ref", "refs/heads/main", old)
    for base in ("main", ""):
        assert [s for _, s in council.material(str(c), base)["commits"]] == ["own"], base
    assert git.base_branch(str(c), "main") == ("main", _sha(c, "origin/main"))


@pytest.fixture
def build(clone, monkeypatch):
    """A build on feat/z that took in others' work before its first commit, in a clone nobody pulled main in. Every
    git run gets a second of its own: which branch held a commit first is told by the second."""
    c, d, now = clone, clone.parent / "d", [1_800_000_000]

    def run(cwd, *a):
        now[0] += 1
        monkeypatch.setenv("GIT_COMMITTER_DATE", f"{now[0]} +0000")
        _git(cwd, *a)

    def work(name, cwd=c):
        (cwd / f"{name}.txt").write_text(name)
        run(cwd, "add", "."); run(cwd, "commit", "-qm", name)

    def theirs(name, *take):
        run(d, "pull", "-q", "--ff-only"); work(name, d); run(d, "push", "-q"); run(c, *take or ("fetch", "-q"))

    def read():
        m = council.material(str(c), "main", since=since)
        return m and ({s for _, s in m["commits"]}, m["files"])

    run(c.parent, "clone", "-q", "remote.git", "d")
    run(d, "checkout", "-q", "-b", "feat/dep"); work("dep", d); run(d, "push", "-q", "origin", "feat/dep")
    run(d, "checkout", "-q", "main")
    theirs("theirs long ago")
    since = now[0]
    run(c, "checkout", "-q", "--no-track", "-b", "feat/z", "origin/main")
    theirs("theirs before", "pull", "-q", "--ff-only", "origin", "main")     # fetched and taken in in one second
    return SimpleNamespace(c=c, run=lambda *a: run(c, *a), there=lambda *a: run(d, *a), work=work, theirs=theirs,
                           read=read, since=since, now=lambda: now[0],
                           live=lambda: run(c, "push", "-q", "origin", "HEAD:main"))


def _plain(b): b.work("one"); b.work("two")
def _merged(b): b.work("one"); b.theirs("theirs since"); b.run("merge", "-q", "-m", "take in", "origin/main"); b.work("two")
def _rebased(b): b.work("one"); b.work("two"); b.theirs("theirs since"); b.run("rebase", "-q", "origin/main")
def _twice(b): b.work("one"); b.live(); b.work("two")
def _picked(b): b.run("checkout", "-q", "-b", "tmp"); _plain(b); b.run("checkout", "-q", "feat/z"); b.run("cherry-pick", "tmp~1", "tmp")
def _helped(b):     # by a helper, in a folder of its own
    h = b.c.parent / "h"
    b.run("worktree", "add", "-q", "-b", "tmp", str(h)); b.work("one", h); b.work("two", h); b.run("merge", "-q", "--ff-only", "tmp")
def _after_a_peer(b):   # whose work is only on the local main
    p = b.c.parent / "p"
    b.run("worktree", "add", "-q", str(p), "main"); b.run("-C", str(p), "merge", "-q", "--ff-only", "origin/main")
    b.work("theirs since", p); b.run("merge", "-q", "--ff-only", "main"); _plain(b)
def _back(b): _plain(b); b.live(); b.work("oops"); b.run("reset", "-q", "--hard", "HEAD~1")
def _partly(b): _rebased(b); b.run("push", "-q", "origin", "HEAD~1:main")
def _renamed(b): _plain(b); b.run("checkout", "-q", "-b", "feat/better")


def _landed(b, branch):     # on GitHub, by its merge button
    b.there("fetch", "-q"); b.there("merge", "-q", "--no-ff", "-m", "take in", f"origin/{branch}")
    b.there("push", "-q"); b.run("fetch", "-q")


def _pulled(b): _plain(b); b.run("push", "-q", "origin", "feat/z"); _landed(b, "feat/z"); b.run("merge", "-q", "--ff-only", "origin/main")


@pytest.mark.parametrize("made", (_plain, _merged, _rebased, _twice, _picked, _helped, _after_a_peer, _back, _partly, _renamed, _pulled))
def test_a_build_is_read_whole_and_alone_also_once_it_is_live(build, made):
    """Pushed to main from the build, in one go or two, its work is still what the review reads: 2026-12-30 found
    nothing left since the base. And never what others did, however that came in."""
    made(build)
    own = {"one", "two"} | ({"take in"} if made in (_merged, _pulled) else set())
    assert build.read() == (own, 2)
    build.live()
    assert build.read() == (own, 2)


def test_a_teammates_branch_a_build_stands_on_is_not_its_work(build):
    build.run("reset", "-q", "--hard", "origin/feat/dep"); build.work("one"); _landed(build, "feat/dep")
    assert build.read() == ({"one"}, 1)


def test_others_work_on_top_of_live_work_comes_along_rather_than_hide_it(build):
    build.work("one"); build.live(); build.theirs("theirs since"); build.run("merge", "-q", "--ff-only", "origin/main")
    assert build.read() == ({"one", "theirs since"}, 2)


def test_a_base_whose_reflog_is_gone_is_asked_as_it_stands(build):
    _plain(build)
    build.run("reflog", "expire", "--expire=all", "refs/remotes/origin/main")
    assert build.read() == ({"one", "two"}, 2)
    build.live(); build.run("branch", "-f", "main", "HEAD")
    build.run("reflog", "expire", "--expire=all", "refs/remotes/origin/main", "refs/heads/main")
    assert build.read() is None         # nothing left to tell the work by, and no error


def test_a_build_on_the_local_main_or_with_nothing_of_its_own(build):
    assert build.read() is None                                 # it only took in others' work
    _plain(build)
    build.run("branch", "-f", "main", "HEAD")                   # merged here, not pushed
    assert build.read() == ({"one", "two"}, 2)
    build.live()
    m = council.material(str(build.c), "main", since=build.since)
    assert len(m["pushed"]) == len(m["commits"]) == 2           # nobody is asked to reword what is live


def test_with_no_other_branch_the_default_branch_is_the_base(clone):
    c = clone
    _git(c, "remote", "set-head", "origin", "main")
    _git(c, "checkout", "-q", "-b", "feat/z")     # its reflog says "Created from HEAD": names nothing
    _git(c, "branch", "-q", "-D", "main")
    (c / "z.txt").write_text("z\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "z")
    assert git.base_branch(str(c)) == ("main", _sha(c, "origin/main"))


def test_seat_claude_parses_or_reports(monkeypatch):
    seen = {}
    ret = [('```json\n{"score": 8}\n```', "s", 0.0, False)]
    monkeypatch.setattr(runner, "run_blocking", lambda *a, **k: (seen.update(k), ret[0])[1])
    r = council.seat_claude("p", "/tmp", 1, "slot2")
    assert r["ok"] and r["score"] == 8.0
    assert seen == dict(cwd="/tmp", timeout=900, skip_pack=True, permission_mode="plan",
                        new_session=True, account_slot="slot2")
    ret[0] = ("boom", "s", 0, True)
    assert council.seat_claude("p", "/tmp", 1, None) == {"ok": False, "error": "boom"}
    ret[0] = ("junk", "s", 0, False)
    r = council.seat_claude("p", "/tmp", 1, None)
    assert not r["ok"] and "no score" in r["error"]
    # Seats never raise.
    def boom(*a, **k):
        raise OSError("disk")
    monkeypatch.setattr(acp_agents, "options_for", boom)
    monkeypatch.setattr(acp_agents, "argv", boom)
    monkeypatch.setattr(runner, "run_blocking", boom)
    assert council.seat_agent("codex", "", "p", "/tmp") == {"ok": False, "error": "disk"}
    assert council.seat_claude("p", "/tmp", 1, None) == {"ok": False, "error": "disk"}


_MODES = {"mode": [{"value": "auto"}, {"value": "read-only"}]}


def test_an_outside_reviewer_times_out_and_every_ask_is_refused(monkeypatch):
    stop, asked = threading.Event(), []
    monkeypatch.setattr(acp_agents, "argv", lambda p: ["x"])
    monkeypatch.setattr(acp_agents, "options_for", lambda a, acct: _MODES)
    monkeypatch.setattr(acp, "answer", lambda job, rid, allow: asked.append((rid, allow)))
    monkeypatch.setattr(acp, "cancel", lambda job, grace: stop.set())

    def hang(job, **kw):
        job.awaiting["r1"] = {}
        stop.wait(5)
    monkeypatch.setattr(acp, "run_turn", hang)
    assert council.seat_agent("kimi", "", "p", "/tmp", timeout=0.3) == {"ok": False, "error": "timed out"}
    assert ("r1", False) in asked

    def fine(job, **kw):
        job.result, job.status = '{"score": 9}', "done"
    monkeypatch.setattr(acp, "run_turn", fine)
    monkeypatch.setattr(codex_app, "run_turn", fine)      # Codex's seat runs on its own driver
    r = council.seat_agent("codex", "", "p", "/tmp", timeout=5)
    assert r["ok"] and r["score"] == 9.0

    # A reviewer that never got the prompt sat out: its asking mode wouldn't take hold, or it couldn't start.
    def refused(job, **kw):
        job.turn = SimpleNamespace(sid=None)
        job.status, job.error_msg = "error", "Kimi Code wouldn't switch to mode 'default', so the prompt wasn't sent."
    monkeypatch.setattr(acp, "run_turn", refused)
    r = council.seat_agent("kimi", "", "p", "/tmp")
    assert (r["ok"], r["out"]) == (False, True) and "wouldn't switch" in r["error"]

    def crashed(job, **kw):
        job.turn = SimpleNamespace(sid="s1")             # the prompt went: it read, then failed
        job.status, job.error_msg = "error", "Kimi Code exited"
    monkeypatch.setattr(acp, "run_turn", crashed)
    assert council.seat_agent("kimi", "", "p", "/tmp")["out"] is False


def _bench(monkeypatch, opts):
    """Four Claude logins, four agents and one Gemini key, as the accounts and the agents' caches know them."""
    monkeypatch.setattr(accounts, "list_accounts", lambda: [
        {"slot": 1, "alias": None, "email": "me@x.org", "disabled": False},
        {"slot": 2, "alias": "work", "email": "w@x.org", "disabled": False},
        {"slot": 3, "alias": None, "email": None, "disabled": False},
        {"slot": 4, "alias": "old", "email": None, "disabled": True}])
    dead = {accounts.credentials_path(3)}
    monkeypatch.setattr(usage, "has_token", lambda path: path not in dead)
    at = lambda h: time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() + h * 3600))
    spent = {accounts.credentials_path(2): {"available": True, "seven_day": {"percent": 40, "resets_at": at(90)},
                                            "five_hour": {"percent": 100, "resets_at": at(2)}},
             # a reading from before its window rolled over: no longer out of usage
             accounts.credentials_path(1): {"available": True, "seven_day": None,
                                            "five_hour": {"percent": 100, "resets_at": at(-3)}}}
    monkeypatch.setattr(usage, "cached", lambda path: spent.get(path, {"available": False}))
    monkeypatch.setattr(acp_agents, "available", lambda: [
        {"id": "codex", "label": "Codex", "key_required": False, "installed": True},
        {"id": "opencode", "label": "opencode", "key_required": False, "installed": False},
        {"id": "gemini", "label": "Gemini CLI", "key_required": True, "installed": True},
        {"id": "kimi", "label": "Kimi Code", "key_required": False, "installed": True}])
    keys = [{"id": "a_g", "agent": "gemini", "label": "AI Studio", "kind": "key"}]
    monkeypatch.setattr(acp_agents, "accounts", lambda a=None: [k for k in keys if a in (None, k["agent"])])
    monkeypatch.setattr(acp_agents, "account", lambda i: next((k for k in keys if k["id"] == i), None))
    monkeypatch.setattr(acp_agents, "options_for",
                        lambda a, acct: opts.get((a, acct)) or {"model": [], "mode": [], "effort": []})


def test_the_bench_lists_every_account_that_could_review(monkeypatch):
    """Settings' + Add a reviewer: each Claude login, then each installed agent's own
    login and every account added for it. One that can't sit now says why."""
    _bench(monkeypatch, {("codex", ""): {"signed_in": True, "mode": [{"value": "read-only"}]},
                         ("gemini", "a_g"): {"signed_in": True}})
    rows = council.candidates(["opencode:"])
    assert rows[1]["status"].startswith("out of usage · back at ")
    rows[1]["status"] = "out of usage"
    assert [k for r in rows if r["signin"] for k in [r["key"]]] == ["claude:3", "kimi:"]   # a sign-in fixes these
    assert [(r["key"], r["agent"], r["label"], r["status"], r["ok"]) for r in rows] == [
        ("claude:1", "claude", "me", "signed in", True), ("claude:2", "claude", "work", "out of usage", False),
        ("claude:3", "claude", "account 3", "not signed in", False),
        ("claude:4", "claude", "old", "turned off in Accounts", False),
        ("codex:", "codex", "", "signed in", True),                    # opencode isn't installed: not offered
        ("gemini:a_g", "gemini", "AI Studio", "API key", True),         # Gemini signs in with keys only
        ("kimi:", "kimi", "", "not signed in", False),
        ("opencode:", "opencode", "", "not installed", False)]           # on, so it's listed with why it can't sit
    # seats_for: each reviewer that is on, ready or why it sits this round out, never moved to another account.
    opts = {("codex", ""): {"signed_in": True, "mode": [{"value": "read-only"}]},
            ("kimi", ""): {"signed_in": False}, ("gemini", "a_g"): {"signed_in": True}}
    _bench(monkeypatch, opts)
    on = ["claude:1", "claude:2", "claude:3", "claude:4", "codex:", "kimi:", "opencode:", "gemini:a_g"]
    s = dict(council.DEFAULTS, cross_family=False, reviewers=on, projects={a: ["p"] for a in ("codex", "kimi", "opencode", "gemini")})
    got = council.seats_for({"project": "p"}, s)
    assert got["claude:2"]["error"].startswith("out of usage · back at ")
    got["claude:2"]["error"] = "out of usage"
    assert {k: (v["state"], v["error"]) for k, v in got.items()} == {
        "claude:1": ("on", ""), "claude:2": ("out", "out of usage"), "claude:3": ("out", "not signed in"),
        "claude:4": ("out", "turned off in Accounts"), "codex:": ("on", ""), "kimi:": ("out", "not signed in"),
        "opencode:": ("out", "not installed"), "gemini:a_g": ("on", "")}
    assert [(got[k]["agent"], got[k]["label"]) for k in ("claude:1", "claude:2", "claude:3", "codex:", "gemini:a_g")] == [
        ("claude", "me"), ("claude", "work"), ("claude", "account 3"), ("codex", ""), ("gemini", "AI Studio")]
    # Client code stays with Claude: an outside agent reads only the projects listed for it.
    q = council.seats_for({"project": "q"}, s)
    assert q["codex:"]["error"] == "this project isn't on its list" and q["claude:1"]["state"] == "on"
    # Codex's read-only mode is Mystical's own (bridge/providers.py), not whatever a TEST
    # cached; an agent that advertises its own modes still needs one in its cache.
    opts[("codex", "")]["mode"] = []
    assert council.seats_for({"project": "p"}, s)["codex:"]["state"] == "on"
    assert council.seats_for({"project": "p"}, dict(s, reviewers=[])) == {}
    # Slot 1 lists only while its tokens read: signed out, it sits out with a Sign in, never "removed".
    monkeypatch.setattr(accounts, "list_accounts", lambda: [{"slot": 2, "alias": "work", "email": None, "disabled": False}])
    s = council.save_settings({"reviewers": ["claude:1", "claude:2"]})
    assert s["reviewers"] == ["claude:1", "claude:2"]
    seat = council.seats_for({}, s)["claude:1"]
    assert (seat["state"], seat["error"]) == ("out", "not signed in")
    assert [(r["key"], r["status"], r["signin"]) for r in council.candidates([])][:1] == [("claude:1", "not signed in", True)]
    store.set_setting("council", None)


def test_each_outside_reviewer_reads_in_its_asking_mode_or_not_at_all(monkeypatch):
    """The mode must take hold before the prompt goes (run_turn's "must"), never the default it falls back to."""
    called = []
    monkeypatch.setattr(acp_agents, "argv", lambda p: ["x"])
    run = lambda job, **kw: (called.append(kw), setattr(job, "status", "done"),  # noqa: E731
                             setattr(job, "result", '{"score": 9}'))
    monkeypatch.setattr(acp, "run_turn", run)
    monkeypatch.setattr(codex_app, "run_turn", run)
    monkeypatch.setattr(acp_agents, "options_for", lambda a, acct: {"mode": []})
    monkeypatch.setitem(providers._BY_ID, "gemini", providers.Provider("gemini", "Gemini CLI", "Google", "acp",  # noqa: SLF001
                                                                       dict(providers.AGENT_CAPS)))
    r = council.seat_agent("gemini", "", "p", "/tmp")     # an agent with no read-only mode of any kind
    assert not r["ok"] and "no read-only mode" in r["error"] and not called
    monkeypatch.undo()
    monkeypatch.setattr(acp_agents, "argv", lambda p: ["x"])
    monkeypatch.setattr(acp, "run_turn", run)
    monkeypatch.setattr(codex_app, "run_turn", run)
    monkeypatch.setattr(acp_agents, "options_for", lambda a, acct: _MODES)
    for agent in ("codex", "gemini", "kimi", "opencode"):
        assert council.seat_agent(agent, "", "p", "/tmp")["ok"]
    must = ("permission_mode",)
    assert [kw["opts"] for kw in called] == [{"permission_mode": "read-only", "must": must},
                                             {"permission_mode": "default", "must": must},
                                             {"permission_mode": "default", "must": must},
                                             {}]                     # opencode asks by its preset's own env
    assert [kw["label"] for kw in called] == ["Codex", "Gemini CLI", "Kimi Code", "opencode"]
    # An agent with no read-only mode in the provider table: its cached list names one.
    modes = {"mode": [{"value": "auto"}, {"value": "full-access"}, {"value": "Read-Only"}]}
    monkeypatch.setattr(acp_agents, "options_for", lambda a, acct: modes)
    assert council._read_only_mode("someone-new", "") == "Read-Only"       # noqa: SLF001
    modes["mode"] = [{"value": "auto"}, {"value": "full-access"}]
    assert council._read_only_mode("someone-new", "") is None              # noqa: SLF001
    del modes["mode"]                                                       # never tested: no list at all
    assert council._read_only_mode("someone-new", "") is None              # noqa: SLF001
    # Codex's is Mystical's own, whatever any cache says; Kimi's and Gemini's ask first.
    assert council._read_only_mode("codex", "") == "read-only"             # noqa: SLF001
    assert council._read_only_mode("kimi", "") == council._read_only_mode("gemini", "") == "default"  # noqa: SLF001


# --- the loop ------------------------------------------------------------
import os
import time
from types import SimpleNamespace

from bridge import goals, paths, queue_manager, state, tickets, waits

_MAT = {"base": "b", "head": "h", "commits": [["abc", "fix push"]], "files": 2, "add": 9, "del": 3,
        "untracked": [], "diff": "DIFF", "truncated": False, "left_out": []}


def _said(score, *found):
    """A seat's answer; each finding is (sev, file, line)."""
    return {"ok": True, "score": score, "summary": f"says {score}",
            "findings": [{"sev": s, "file": f, "line": n, "title": f"{s} at {f}:{n}"} for s, f, n in found]}


_material, _counts = council.material, council.counts


@pytest.fixture
def rig(monkeypatch):
    """No real reviewer, queue, turn or ping: rounds run inline, each seat answers
    from its list, and the queue's snapshot lists `items`: by default the fix
    prompt, run and done (the queue keeps an item that ran)."""
    r = SimpleNamespace(queued=[], items=[{"id": "item-1", "status": "done", "job_id": None}], removed=[],
                        kinds=[], woke=[], mat=_MAT, claude=[], codex=[])
    monkeypatch.setattr(council, "_spawn", lambda fn, *a: fn(*a))
    # The loop as it was before R2; the R2 tests turn each switch on.
    monkeypatch.setattr(council, "settings", lambda: dict(council.DEFAULTS, refute=False, severity_gate=False, post_review=False))
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: r.queued.append(kw) or "item-1")
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"items": list(r.items)})
    monkeypatch.setattr(queue_manager, "remove", lambda sid, iid: r.removed.append(iid))
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: r.kinds.append(kw["kind"]))
    monkeypatch.setattr(waits, "target_ended", r.woke.append)
    monkeypatch.setattr(council, "material", lambda cwd, *a: r.mat)
    monkeypatch.setattr(council, "counts", lambda cwd, *a: r.mat)
    monkeypatch.setattr(council, "seat_claude", lambda *a, **k: r.claude.pop(0))
    monkeypatch.setattr(council, "seat_agent", lambda *a, **k: r.codex.pop(0))
    monkeypatch.setattr(council, "seats_for", lambda session, s: _on("claude:1", "codex:"))
    r.session = store.create_session(555, "/counciltest", origin="dashboard")
    r.sid = r.session["id"]
    return r


def _on(*keys, **out):
    """seats_for's answer: these reviewers ready, and out=why for one that sits out."""
    return {k.replace("_", ":"): dict(council._seat("out" if out.get(k.replace(":", "_")) else "on",
                                                    error=out.get(k.replace(":", "_"), "")),
                                      agent=k.split(":")[0], label="")
            for k in [*keys, *(o.replace("_", ":") for o in out)]}


def _spinning(b):
    return [k for k, v in b["seats"].items() if v["state"] == "running"]


def _job(rig, jid, result="", status="done", texts=(), events=()):
    return SimpleNamespace(id=jid, store_session_id=rig.sid, status=status, interrupted=False,
                           result=result, texts=list(texts), events=list(events), chat_id=555, runtime=None)


_FIX = ("should", "s.py", 5)    # something to fix: a round under the bar with nothing in it stops


def test_start_scores_a_round_and_queues_the_fix_prompt(rig):
    rig.claude, rig.codex = [_said(7.0, ("must", "git.py", 584))], [_said(8.0, ("must", "git.py", 584))]
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "fixing" and b["score"] == 7.5
    assert len(rig.queued) == 1
    assert rig.queued[0]["prompt"].startswith("[council 1/5] 7.5 of 9.0") and rig.queued[0]["surface"] == "council"
    assert store.get_council(rig.sid)["item"] == "item-1"


def test_each_account_reviews_and_more_than_half_must_agree(rig, monkeypatch):
    """Two Claude logins, Codex, and Kimi out of usage: the score averages the three that
    answered, a must-fix blocks at 2 of 3, and the one that sat out keeps its reason."""
    monkeypatch.setattr(council, "seats_for", lambda session, s: _on("claude:1", "claude:2", "codex:", kimi_="out of usage"))
    said, slots = {1: _said(7.0, ("must", "a.py", 1), ("must", "b.py", 5)), 2: _said(8.0, ("must", "a.py", 2))}, []
    monkeypatch.setattr(council, "seat_claude", lambda prompt, cwd, chat, slot, **k: slots.append(slot) or said[slot])
    rig.codex = [_said(9.0)]
    b = council.start(rig.session, "/tmp")
    assert sorted(slots) == [1, 2]                                    # each login reads on its own account
    assert b["score"] == 8.0 and (b["seats"]["kimi:"]["state"], b["seats"]["kimi:"]["error"]) == ("out", "out of usage")
    assert [(f["file"], f["blocking"]) for f in b["to_fix"] if f["sev"] == "must"] == [("a.py", True), ("b.py", False)]
    assert b["rounds"][0]["ran"] == ["claude:1", "claude:2", "codex:"] and b["rounds"][0]["blocking"] == 1
    assert "\n1. MUST · a.py:1 · 2 of 3 · must at a.py:1\n2. MUST · b.py:5 · 1 of 3 · " in rig.queued[0]["prompt"]


def test_a_round_nobody_can_read_stops_and_says_why(rig, monkeypatch):
    monkeypatch.setattr(council, "seats_for", lambda session, s: _on(kimi_="out of usage"))
    b = council.start(rig.session, "/tmp")
    assert (b["status"], b["reason"]) == ("stopped", "no reviewer answered: out of usage")
    monkeypatch.setattr(council, "seats_for", lambda session, s: {})
    assert council.start(rig.session, "/tmp")["reason"] == "no reviewer is switched on"
    # A reviewer whose mode won't take hold sits the round out.
    monkeypatch.setattr(council, "seats_for", lambda session, s: _on("claude:1", "codex:"))
    rig.claude = [_said(7.0, _FIX)]
    rig.codex = [{"ok": False, "error": "Codex wouldn't switch to mode 'read-only', so the prompt wasn't sent.", "out": True}]
    b = council.start(rig.session, "/tmp")
    assert b["seats"]["codex:"]["state"] == "out" and b["rounds"][0]["ran"] == ["claude:1"]


def test_after_turn_waits_for_the_council_turn(rig):
    rig.claude, rig.codex = [_said(7.0, _FIX), _said(7.6, _FIX), _said(8.2)], [_said(7.0, _FIX), _said(7.6, _FIX), _said(8.2)]
    council.start(rig.session, "/tmp")
    rig.items = [{"id": "item-1", "status": "queued", "job_id": None}]
    assert council.after_turn(_job(rig, "j-yours")) is False          # your turn; the fix still waits
    rig.items = [{"id": "item-1", "status": "running", "job_id": "j-fix"}]
    assert council.after_turn(_job(rig, "j-yours")) is False          # yours ended as the fix began
    assert council.get(rig.sid)["round"] == 1
    rig.items = [{"id": "item-1", "status": "done", "job_id": "j-fix"}]
    assert council.after_turn(_job(rig, "j-fix")) is True             # the fix turn's own end
    assert council.get(rig.sid)["round"] == 2
    rig.items = []                                                    # gone: steered into this turn
    steer = {"type": "steer", "text": "[council 2/5] 7.6 of 9.0\n1. SHOULD · s.py:5", "images": []}
    assert council.after_turn(_job(rig, "j-other", events=[steer])) is True
    assert council.get(rig.sid)["round"] == 3


def test_one_seat_failing_scores_on_the_other(rig, monkeypatch):
    rig.claude = [_said(7.0, ("must", "a.py", 1), ("must", "b.py", 9))]
    rig.codex = [{"ok": False, "error": "timed out"}]
    b = council.start(rig.session, "/tmp")
    assert b["score"] == 7.0 and b["seats"]["codex:"]["state"] == "error"
    assert b["rounds"][0]["blocking"] == 2
    # A seat that never answers costs the round that seat, not the round.
    gate = threading.Event()
    monkeypatch.setattr(council, "SEAT_TIMEOUT", -29.8)              # the join waits 0.2 s
    monkeypatch.setattr(council, "seat_agent", lambda *a, **k: gate.wait(5) and None)
    rig.claude = [_said(8.0)]
    council.after_turn(_job(rig, "j1"))
    b = council.brief(rig.sid)
    gate.set()
    assert b["rounds"][-1]["score"] == 8.0 and b["seats"]["codex:"]["error"] == "timed out"


def test_restart_marks_a_live_looking_run_stopped(rig):
    # The bridge restarts by os.execv in place: same pid, a new boot.
    old = f"{os.getpid()}:1"
    running = {"claude": {"state": "running", "score": None, "summary": "", "error": ""}}
    store.set_council(rig.sid, {"status": "reviewing", "pid": os.getpid(), "boot": old, "round": 2,
                                "rounds": [], "seats": running, "since": time.time(), "bar": 9.0})
    c = council.get(rig.sid)
    assert c["status"] == "stopped" and "restart" in c["reason"]
    assert store.get_council(rig.sid)["status"] == "stopped"          # saved
    assert c["seats"]["claude"]["state"] == "stopped"                 # no spinner on a dead round
    assert rig.kinds == ["council_stopped"] and len(rig.woke) == 1    # said once, its waiters woken
    council.get(rig.sid)
    assert rig.kinds == ["council_stopped"] and len(rig.woke) == 1
    store.set_council(rig.sid, {"status": "fixing", "boot": old, "item": "gone", "round": 1, "rounds": []})
    c = council.get(rig.sid)
    assert c["status"] == "stopped" and "restart" in c["reason"]
    # The queue outlives a restart: a fix prompt still in it runs, and its end goes on.
    rig.items = [{"id": "kept", "status": "queued", "job_id": None}]
    store.set_council(rig.sid, {"status": "fixing", "boot": old, "item": "kept", "round": 1, "rounds": []})
    assert council.get(rig.sid)["status"] == "fixing"
    # In this boot an item gone from the queue was steered in or removed: after_turn's to judge.
    store.set_council(rig.sid, {"status": "fixing", "boot": council._BOOT, "item": "gone", "round": 1, "rounds": []})
    assert council.get(rig.sid)["status"] == "fixing"


def test_a_round_against_a_base_carries_cut_standards_under_the_argv_cap(rig, monkeypatch, released):
    c = released
    (c / "CODING_STANDARDS.md").write_text("rule\n" * 20_000)
    for i in range(3):
        (c / f"big{i}.txt").write_text("x" * 40_000 + "\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "big")
    monkeypatch.setattr(council, "material", _material)
    monkeypatch.setattr(council, "counts", _counts)
    seen = []
    monkeypatch.setattr(council, "seat_claude", lambda p, *a, **k: seen.append(p) or _said(9.5))
    rig.codex = [_said(9.5)]
    assert council.start(rig.session, str(c), base="release/x")["status"] == "passed"
    p = seen[0]
    assert "since it left `release/x`" in p and "was cut for size" in p and "main 29" not in p
    assert len(p.encode()) < 128 * 1024


def test_a_build_pushed_live_between_rounds_is_still_read_whole(rig, monkeypatch, build):
    """It ended the run on "nothing left to review", or left what round 1 found out of round 2. An earlier build on
    the same branch, live too, is not this one's."""
    monkeypatch.setattr(council, "material", _material)
    monkeypatch.setattr(council, "counts", _counts)
    seen = []
    monkeypatch.setattr(council, "seat_claude", lambda p, *a, **k: seen.append(p) or rig.claude.pop(0))
    rig.claude, rig.codex = [_said(7.0, _FIX), _said(9.5)], [_said(7.0, _FIX), _said(9.5)]
    build.work("earlier"); build.live()
    since = build.now()
    with pytest.raises(ValueError, match="nothing"):
        council.start(rig.session, str(build.c), "main", since)
    build.work("one")
    assert council.start(rig.session, str(build.c), "main", since)["status"] == "fixing"
    build.work("fixed"); build.live()
    council.after_turn(_job(rig, "j1"))
    assert council.get(rig.sid)["status"] == "passed"
    assert "one.txt" in seen[1] and "fixed.txt" in seen[1]
    assert "theirs" not in seen[1] and "earlier" not in seen[1]


def test_a_git_failure_stops_the_round_with_its_message(rig, monkeypatch):
    def boom(cwd, *a):
        raise RuntimeError("git diff: git timed out")
    monkeypatch.setattr(council, "material", boom)
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "stopped" and b["reason"] == "git diff: git timed out"
    assert _spinning(b) == [] and b["seats"]["claude:1"]["state"] == "stopped"
    # In the brief: not null ("nothing to review") but no field at all, so the tab keeps its last read.
    monkeypatch.setattr(council, "counts", boom)
    assert "material" not in council.brief(rig.sid, "/tmp", full=True)
    rig.mat = None
    monkeypatch.setattr(council, "counts", lambda cwd: rig.mat)
    assert council.brief(rig.sid, "/tmp", full=True)["material"] is None


def test_start_refuses_when_running_busy_or_empty(rig, monkeypatch):
    monkeypatch.setattr(state, "is_running", lambda sid: True)
    with pytest.raises(ValueError, match="running"):
        council.start(rig.session, "/tmp")
    monkeypatch.setattr(state, "is_running", lambda sid: False)
    rig.items = [{"id": "item-1", "status": "queued", "job_id": None}]
    store.set_council(rig.sid, {"status": "fixing", "boot": council._BOOT, "item": "item-1", "round": 1, "rounds": []})
    with pytest.raises(ValueError, match="busy"):
        council.start(rig.session, "/tmp")
    store.set_council(rig.sid, None)
    rig.mat = None
    with pytest.raises(ValueError, match="nothing"):
        council.start(rig.session, "/tmp")


def test_actions(rig):
    rig.claude = [_said(9.5, ("must", "a.py", 1), ("should", "b.py", 9))]
    rig.codex = [_said(9.5, ("must", "a.py", 1))]
    council.start(rig.session, "/tmp")
    rig.items = [{"id": "item-1", "status": "queued", "job_id": None}]
    b = council.act(rig.session, "stop")
    assert b["status"] == "stopped" and b["reason"] == "you stopped it" and rig.removed == ["item-1"]
    b = council.act(rig.session, "side", "a.py:1")                    # the only blocker, at 9.5
    assert b["status"] == "passed" and rig.kinds[-1] == "council_passed"
    at = store.get_council(rig.sid)["at"]
    b = council.act(rig.session, "advice")
    assert rig.queued[-1]["prompt"].startswith("[council advice]\n1. SHOULD · b.py:9")
    assert "a.py" not in rig.queued[-1]["prompt"] and b["advice_sent"] and b["status"] == "passed"
    assert store.get_council(rig.sid)["at"] == at                     # the passed run's time stays put
    rig.claude, rig.codex = [_said(7.0, ("must", "c.py", 3))], [_said(7.0, ("must", "c.py", 3))]
    council.start(rig.session, "/tmp")
    council.act(rig.session, "stop")
    b = council.act(rig.session, "fix", "c.py:3")
    assert rig.queued[-1]["prompt"].startswith("[council 1/6] the user wants this fixed\n1. MUST · c.py:3")
    assert b["status"] == "fixing" and b["max_rounds"] == 6
    rig.mat, rig.items = None, [{"id": "item-1", "status": "done", "job_id": "j1"}]
    council.after_turn(_job(rig, "j1"))                               # round 2: nothing to read
    rig.mat, rig.claude, rig.codex = _MAT, [_said(8.0)], [_said(8.0)]
    b = council.act(rig.session, "more")
    assert b["max_rounds"] == 8 and b["round"] == 3 and b["rounds"][-1]["score"] == 8.0
    with pytest.raises(ValueError):
        council.act(rig.session, "nope")


def test_more_after_a_stall_sends_the_fix_first(rig, monkeypatch):
    """The stop left the last round's findings unsent: a re-read of the same code
    would only stall again, so the loop goes on with the fix. 2 more rounds can
    start a review at once, so like RUN it never does mid-turn."""
    must = ("must", "a.py", 1)
    rig.claude, rig.codex = [_said(7.0, _FIX), _said(6.9, must)], [_said(7.0, _FIX), _said(6.9, must)]
    council.start(rig.session, "/tmp")
    council.after_turn(_job(rig, "j1"))
    monkeypatch.setattr(state, "is_running", lambda sid: True)
    with pytest.raises(ValueError, match="running"):
        council.act(rig.session, "more")
    c = council.get(rig.sid)
    assert c["status"] == "stopped" and c["max_rounds"] == 5 and c["round"] == 2
    monkeypatch.setattr(state, "is_running", lambda sid: False)
    b = council.act(rig.session, "more")
    assert b["status"] == "fixing" and b["max_rounds"] == 7 and b["round"] == 2
    assert rig.queued[-1]["prompt"].startswith("[council 2/7] 6.9 of 9.0")


def test_a_round_stopped_while_seats_read_is_dropped(rig, monkeypatch):
    def claude(*a, **k):
        council.act(rig.session, "stop")                                 # you tap Stop mid-read
        return _said(9.5)
    monkeypatch.setattr(council, "seat_claude", claude)
    rig.codex = [_said(9.5)]
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "stopped" and b["reason"] == "you stopped it" and b["rounds"] == []
    assert rig.kinds == [] and _spinning(b) == []                     # Stop: no ping, no spinner


def test_brief_reads_the_run(rig):
    b = council.brief(rig.sid)
    assert b["status"] == "idle" and b["bar"] == 9.0 and b["score"] is None
    assert b["seats"]["codex:"]["state"] == "on"
    must = ("must", "git.py", 578)
    rig.claude = [_said(7.0, must, ("should", "x.py", 1)), _said(7.5, must), _said(8.0, must, ("nit", "y.py", 2))]
    rig.codex = [_said(7.0, must), _said(7.5, must), _said(8.0, must)]
    council.start(rig.session, "/tmp")
    council.after_turn(_job(rig, "j1", result="1. NO: not a bug"))
    council.after_turn(_job(rig, "j2", result="1. NO: still not"))
    b = council.brief(rig.sid, "/tmp", full=True)
    assert [r["score"] for r in b["rounds"]] == [7.0, 7.5, 8.0] and b["score"] == 8.0
    assert [(f["file"], f["blocking"], f["round"]) for f in b["to_fix"]] == [("git.py", True, 3), ("y.py", False, 3)]
    assert [(f["file"], f["round"]) for f in b["fixed"]] == [("x.py", 1)] and b["answered"] == []   # git.py: raised again
    assert b["stuck"]["rounds"] == 2 and b["stuck"]["answer"] == "still not"
    assert b["elapsed"] >= 0
    assert b["material"] == {"commits": [["abc", "fix push"]], "files": 2, "add": 9, "del": 3}


def test_the_list_says_what_is_left_to_fix_what_was_fixed_and_what_was_answered(rig):
    """One list across the run, each finding once as it stands at its latest round,
    most urgent first: an agreed must-fix, then by severity. One the last round
    raised again is still to fix, whatever the fix turn before said."""
    a, b, x, y = ("must", "a.py", 1), ("should", "b.py", 5), ("nit", "x.py", 9), ("must", "y.py", 30)
    rig.claude, rig.codex = [_said(6.0, a, b, x), _said(7.0, a, y)], [_said(6.0, a), _said(7.0, y)]
    council.start(rig.session, "/tmp")                                # round 1: a (both), b, x
    council.after_turn(_job(rig, "j1", result="3. NO: taste"))        # a and b fixed, x answered; round 2: a again, y
    l = council.brief(rig.sid)
    assert [(f["file"], f["round"], f["blocking"]) for f in l["to_fix"]] == [("y.py", 2, True), ("a.py", 2, False)]
    assert [(f["file"], f["round"]) for f in l["fixed"]] == [("b.py", 1)]
    assert [(f["file"], f["round"], f["answer"]) for f in l["answered"]] == [("x.py", 1, "taste")]
    assert council.brief(council.store.create_session(555, "/counciltest", origin="dashboard")["id"])["to_fix"] == []
    # 1 of 1 agreed outranks 2 of 4 not, though more flagged the second.
    seats = lambda *keys: {k: {"state": "done"} for k in keys}
    f = lambda file, by: {"id": f"{file}:1", "sev": "must", "file": file, "line": 1, "title": file, "by": by,
                          "state": "fixed", "answer": ""}
    run = {"dismissed": [], "rounds": [
        {"n": 1, "seats": seats("a", "b", "c", "d"), "findings": [f("two-of-four.py", ["a", "b"])]},
        {"n": 2, "seats": seats("a"), "findings": [f("one-of-one.py", ["a"])]},
        {"n": 3, "seats": seats("a"), "findings": []}]}
    assert [x["file"] for x in council.ledger(run)["fixed"]] == ["one-of-one.py", "two-of-four.py"]


def test_runner_asks_the_council_first(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("asked after the council took the turn")
    monkeypatch.setattr(tickets, "after_turn", lambda job: False)
    monkeypatch.setattr(council, "after_turn", lambda job: True)
    monkeypatch.setattr(paths, "continue_after_turn", boom)
    monkeypatch.setattr(goals, "continue_after_turn", boom)
    assert runner._continue_after_turn(SimpleNamespace(store_session_id="s")) is True   # noqa: SLF001


def test_after_turn_leaves_the_lock_alone_without_a_live_run(rig, monkeypatch):
    """Every turn end in the bridge asks; only a fixing run may wait on the lock."""
    class Tripwire:
        hits = 0

        def __enter__(self):
            Tripwire.hits += 1
            raise AssertionError("took the council lock")

        def __exit__(self, *a):
            return False
    monkeypatch.setattr(council, "_lock", Tripwire())
    assert council.after_turn(_job(rig, "j0")) is False                # no council here
    store.set_council(rig.sid, {"status": "passed", "boot": council._BOOT, "rounds": []})
    assert council.after_turn(_job(rig, "j0")) is False                # one that's over
    assert Tripwire.hits == 0
    store.set_council(rig.sid, {"status": "fixing", "boot": council._BOOT, "item": "item-1", "rounds": []})
    council.after_turn(_job(rig, "j0"))                                # a live one still asks
    assert Tripwire.hits == 1


def test_a_finished_run_wakes_the_sessions_waiting_on_it(rig, monkeypatch):
    """A council's True skipped the turn's end, where waits are woken: the verdict wakes them."""
    rig.claude, rig.codex = [_said(9.4, ("should", "a.py", 1))], [_said(9.2)]
    assert council.start(rig.session, "/tmp")["status"] == "passed"
    assert rig.kinds == ["council_passed"] and not rig.queued          # a pass notifies once
    assert [j.store_session_id for j in rig.woke] == [rig.sid]
    j = rig.woke[0]
    assert (j.status, j.result, j.texts) == ("done", "Council passed · 9.3 in 1 round", [])
    assert isinstance(j.elapsed, int) and j.elapsed >= 0
    rig.claude, rig.codex = [_said(7.0, _FIX), _said(6.9)], [_said(7.0, _FIX), _said(6.9)]
    council.start(rig.session, "/tmp")
    assert council.after_turn(_job(rig, "j1")) is True
    c = council.get(rig.sid)                                          # a round without gain stops
    assert c["status"] == "stopped" and "didn't raise" in c["reason"] and rig.kinds[-1] == "council_stopped"
    assert [j.store_session_id for j in rig.woke] == [rig.sid, rig.sid]
    assert rig.woke[1].result == "Council stopped · round 2 didn't raise the score"
    rig.claude, rig.codex = [_said(7.0, _FIX)], [_said(7.0, _FIX)]
    council.start(rig.session, "/tmp")
    assert council.after_turn(_job(rig, "j2", status="error")) is False   # a failed fix turn stops the run
    c = council.get(rig.sid)
    assert c["status"] == "stopped" and c["reason"] == "the fix turn stopped" and rig.kinds[-1] == "council_stopped"
    assert len(rig.woke) == 2                                         # its own end wakes them
    monkeypatch.setattr(store, "get_council", lambda sid: 1 / 0)
    assert council.after_turn(_job(rig, "j3")) is False               # never raises into a turn


# --- final review fixes ---------------------------------------------------

def test_material_without_an_upstream_reads_from_the_local_default_first(clone):
    """#2: a branch cut from a local main that is ahead of origin reviews only its own commits."""
    c = clone
    (c / "m.txt").write_text("main only\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "unpushed on main")
    _git(c, "branch", "--unset-upstream")
    # On the default branch itself the local one is HEAD: what origin lacks.
    assert [s for _, s in council.material(str(c))["commits"]] == ["unpushed on main"]
    _git(c, "checkout", "-qb", "feat")                                  # no upstream
    (c / "f.txt").write_text("feature\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "own")
    m = council.material(str(c))
    assert [s for _, s in m["commits"]] == ["own"] and "m.txt" not in m["diff"] and m["files"] == 1
    # No local default branch: origin's.
    _git(c, "remote", "set-head", "origin", "main")
    _git(c, "branch", "-qD", "main")
    assert [s for _, s in council.material(str(c))["commits"]] == ["own", "unpushed on main"]


def test_the_reviewer_prompt_fits_one_argv_string(clone):
    """#4: the Claude seat's prompt is one argument, and Linux caps one at 128 KiB."""
    c = clone
    for i in range(300):
        (c / f"tracked-{i:03}-{'t' * 60}.txt").write_text("é" * 1_000 + "\n")    # 2 bytes a char
    _git(c, "add", "."); _git(c, "commit", "-qm", "many")
    for i in range(300):
        (c / f"untracked-{i:03}-{'u' * 60}.txt").write_text("u\n")
    m = council.material(str(c))
    assert len(m["untracked"]) == 300 and len(m["left_out"]) > 200
    p = council.review_prompt(m, [], [])
    assert len(p.encode()) < 120_000
    assert "and 250 more" in p and f"and {len(m['left_out']) - 50} more" in p


def test_the_full_brief_counts_without_reading_the_diff(clone, monkeypatch):
    """#6: the tab's idle poll, every 15 s, runs git log and --numstat, never the diff's text."""
    c = clone
    (c / "b.txt").write_text("two\nlines\n")
    _git(c, "add", "."); _git(c, "commit", "-qm", "second")
    (c / "a.txt").write_text("one\nmore\n")
    calls, real = [], council.git._run
    monkeypatch.setattr(council.git, "_run", lambda cwd, *a, **k: calls.append(a) or real(cwd, *a, **k))
    sid = store.create_session(555, "/counciltest", origin="dashboard")["id"]
    m = council.brief(sid, str(c), full=True)["material"]
    assert [s for _, s in m["commits"]] == ["second"] and (m["files"], m["add"], m["del"]) == (2, 3, 0)
    assert [a for a in calls if a[0] == "diff" and "--numstat" not in a] == []


def test_under_the_bar_with_nothing_to_fix_stops(rig):
    """#5: never an empty fix prompt. The stop says so, like any other."""
    rig.claude, rig.codex = [_said(7.0)], [_said(7.5)]
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "stopped" and b["reason"] == "under the bar, but they listed nothing to fix"
    assert not rig.queued and rig.kinds == ["council_stopped"] and _spinning(b) == []
    # Round 2 finds nothing: the fix turn's DONE went to the council, so the stop is the news.
    """Round 2 finds nothing: the fix turn's DONE went to the council, so the stop is the news."""
    rig.claude, rig.codex = [_said(7.0, _FIX)], [_said(7.0, _FIX)]
    council.start(rig.session, "/tmp")
    rig.mat = None
    council.after_turn(_job(rig, "j1"))
    b = council.brief(rig.sid)
    assert b["status"] == "stopped" and b["reason"] == "nothing left to review"
    assert rig.kinds[-1] == "council_stopped" and _spinning(b) == []


def test_a_fix_prompt_that_left_the_queue(rig):
    """#3: removed (× in QUEUE) or moved, the next turn isn't the fix: the run stops
    and that turn keeps its DONE (False). Steered into a turn, that turn is the fix."""
    rig.claude, rig.codex = [_said(7.0, _FIX), _said(8.0, _FIX)], [_said(7.0, _FIX), _said(8.0, _FIX)]
    council.start(rig.session, "/tmp")
    rig.items = []
    assert council.after_turn(_job(rig, "j-yours")) is False
    c = council.get(rig.sid)
    assert (c["status"], c["reason"], c["round"]) == ("stopped", "the fix prompt left the queue", 1)
    assert rig.kinds == ["council_stopped"] and rig.woke == []        # the turn's own end wakes its waiters
    council.act(rig.session, "more")                                  # its finding was never sent: sent now
    steer = {"type": "steer", "text": rig.queued[-1]["prompt"], "images": []}
    assert council.after_turn(_job(rig, "j-steered", events=[steer])) is True
    assert council.get(rig.sid)["round"] == 2


def test_an_objection_anywhere_in_the_fix_turn_is_recorded(rig):
    """#9: the whole turn's text, not only its last."""
    rig.claude = [_said(7.0, ("must", "git.py", 584), ("should", "x.py", 10)), _said(8.0)]
    rig.codex = [_said(7.0, ("must", "git.py", 584)), _said(8.0)]
    council.start(rig.session, "/tmp")
    texts = ["1. NO: not a bug, see runner.py:271", "Now x.py.", "Done: fixed x.py."]
    council.after_turn(_job(rig, "j1", result=texts[-1], texts=texts))
    f = council.get(rig.sid)["rounds"][0]["findings"]
    assert [(x["state"], x["answer"]) for x in f] == [("answered", "not a bug, see runner.py:271"), ("fixed", "")]


# --- R2: another model, find then refute, P0/P1 gate, post as a review -------
import json


def _v(*holds):
    return {"ok": True, "verdicts": {n: {"holds": h, "why": f"why {n}"} for n, h in enumerate(holds, 1) if h is not None}}


def test_who_judges_a_finding_and_who_reads_for_whom():
    """A finding is judged by the seats that did not raise it; another family reads while one is on."""
    a = {"by": ["claude:1"]}                        # judged by codex alone
    b = {"by": ["claude:1", "codex:"]}              # raised by both: both judge, 1 of 2 refuting keeps it
    c = {"by": ["codex:"]}                          # claude says nothing on it: no judge, it stands
    council.refute([a, b, c], {"claude:1": _v(True, False, None), "codex:": _v(False, True, False),
                               "kimi:": {"ok": False, "error": "timed out"}})
    assert a["refuted"] == "why 1" and "refuted" not in b and "refuted" not in c
    seats = _on("claude:1", "claude:2", "codex:")
    got = council._other_family(seats, "claude")
    assert [k for k, v in got.items() if v["state"] == "on"] == ["codex:"]
    assert got["claude:1"]["error"] == "same model family as the author (Anthropic): another reads"
    assert council._other_family(_on("claude:1"), "claude") == _on("claude:1")      # none other on: Claude reads
    assert council._other_family(_on("claude:1", codex_="not signed in"), "claude")["claude:1"]["state"] == "on"
    assert [k for k, v in council._other_family(seats, "codex").items() if v["state"] == "on"] == ["claude:1", "claude:2"]


def _r2(monkeypatch, **kw):
    monkeypatch.setattr(council, "settings", lambda: dict(council.DEFAULTS, **kw))


def test_a_refuted_must_fix_does_not_block_and_the_run_passes(rig, monkeypatch):
    _r2(monkeypatch)
    rig.claude = [_said(6.0, ("must", "x.py", 5)), _v(False)]
    rig.codex = [_said(6.5, ("must", "x.py", 5)), _v(False)]
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "passed" and b["gate"] == "severity" and not rig.queued      # a 6.3 passes: nothing P0/P1 left
    assert [(f["id"], f["refuted"]) for f in b["answered"]] == [("x.py:5", "why 1")] and b["to_fix"] == []
    # A refute read that fails leaves the findings standing.
    rig.claude = [_said(6.0, ("must", "x.py", 5)), {"ok": False, "error": "timed out"}]
    rig.codex = [_said(6.5, ("must", "x.py", 5)), {"ok": False, "error": "no verdicts in the reviewer's answer"}]
    assert council.start(rig.session, "/tmp")["status"] == "fixing"


def test_under_the_severity_gate_only_blocking_findings_go_to_the_fix_turn(rig, monkeypatch):
    _r2(monkeypatch)
    rig.claude = [_said(6.0, ("must", "x.py", 5), ("should", "y.py", 9)), _v(True, True)]
    rig.codex = [_said(7.0, ("must", "x.py", 5)), _v(True, True)]
    b = council.start(rig.session, "/tmp")
    assert b["status"] == "fixing"
    p = rig.queued[0]["prompt"]
    assert "MUST · x.py:5" in p and "y.py" not in p
    assert store.get_council(rig.sid)["sent"] == [0]


def test_the_refute_read_judges_the_same_base_and_standards(rig, monkeypatch, clone):
    _r2(monkeypatch)
    c = clone
    (c / "CODING_STANDARDS.md").write_text("RULE ONE\n")
    seen = []
    monkeypatch.setattr(council, "seat_claude", lambda p, *a, **k: seen.append(p) or rig.claude.pop(0))
    rig.claude = [_said(6.0, ("must", "x.py", 5)), _v(True)]
    rig.codex = [_said(6.5, ("must", "x.py", 5)), _v(True)]
    assert council.start(rig.session, str(c), base="release/x")["status"] == "fixing"
    assert "Other reviewers raised" in seen[1] and "since it left `release/x`" in seen[1]
    assert "push would send" not in seen[1] and "RULE ONE" in seen[1]


def _run_for_review(status="stopped", reason="it used all 5 rounds"):
    f = lambda sev, file, line, **kw: {"id": f"{file}:{line}", "sev": sev, "file": file, "line": line, "title": f"{sev} here",
                                        "why": "on empty input", "by": ["codex:"], "state": "open", "answer": "", **kw}
    seats = {"codex:": {"state": "done", "agent": "codex", "label": ""}, "claude:1": {"state": "out", "agent": "claude", "label": ""}}
    return {"status": status, "reason": reason, "since": 1.0, "cwd": "/repo", "dismissed": [], "seats": seats, "bar": 9.0,
            "gate": "severity", "rounds": [{"n": 1, "score": 6.0, "seats": seats, "findings": [
                f("must", "a.py", 3), f("should", "b.py", 7), f("must", "c.py", 1, refuted="handled in caller")]}]}


def test_review_body_blocks_on_p0_p1_and_folds_the_rest():
    ev, body, inline = council.review_body(_run_for_review())
    assert ev == "REQUEST_CHANGES"
    assert "### Blocking (P0/P1) · 1\n- **MUST** `a.py:3` must here — on empty input" in body
    assert "<details><summary>Advisory · 1</summary>" in body and "c.py" not in body
    assert "1 finding refuted before posting" in body and "Reviewed by Codex" in body
    assert inline == [{"path": "a.py", "line": 3, "side": "RIGHT", "body": "**MUST** `a.py:3` must here — on empty input"}]
    c = _run_for_review("passed", "")
    c["rounds"][0]["findings"] = c["rounds"][0]["findings"][1:]
    ev, body, inline = council.review_body(c)
    assert ev == "COMMENT" and body.startswith("**Council: passed** · 6.0 · 1 round") and inline == []


@pytest.fixture
def gh(monkeypatch):
    """gh answers: an open PR on branch feat/x whose head is the local HEAD; a post
    succeeds unless `refuse` names its event (with inline comments: "inline")."""
    r = SimpleNamespace(posts=[], refuse=set(), head="abc123")
    monkeypatch.setattr(council.git, "current_branch", lambda cwd: "feat/x")
    monkeypatch.setattr(council.git, "default_branch", lambda cwd: "master")
    monkeypatch.setattr(council.git, "_run", lambda cwd, *a, **k: (0, "abc123\n", ""))
    monkeypatch.setattr(council.github, "remote_slug", lambda cwd: "o/r")

    def run(*a, **k):
        assert a[:3] == ("gh", "pr", "view")
        return 0, json.dumps({"number": 7, "state": "OPEN", "headRefOid": r.head, "url": "u/7"}), ""
    monkeypatch.setattr(council.github, "_run", run)

    def post(slug, n, payload):
        r.posts.append(payload)
        if payload["event"] in r.refuse or ("inline" in r.refuse and payload.get("comments")):
            return 1, "", "HTTP 422: Can not request changes on your own pull request"
        return 0, json.dumps({"html_url": "u/7#review-1"}), ""
    monkeypatch.setattr(council, "_gh_post", post)
    return r


def test_post_review_steps_down_to_a_comment_on_your_own_pr_and_posts_once(gh):
    store_sid = store.create_session(556, "/counciltest", origin="dashboard")["id"]
    c = _run_for_review()
    store.set_council(store_sid, c)
    gh.refuse = {"REQUEST_CHANGES"}
    res = council.post_review(store_sid, c)
    assert [p["event"] for p in gh.posts] == ["REQUEST_CHANGES", "COMMENT"]
    assert gh.posts[1]["comments"][0]["path"] == "a.py" and gh.posts[1]["commit_id"] == "abc123"
    assert res["url"] == "u/7#review-1" and store.get_council(store_sid)["posted"]["event"] == "COMMENT"
    assert council.post_review(store_sid, c) is None and len(gh.posts) == 2        # the same verdict: once


def test_post_review_drops_inline_comments_that_cannot_land(gh, monkeypatch):
    gh.refuse = {"REQUEST_CHANGES", "inline"}
    res = council.post_review("nosuch", _run_for_review())
    assert [(p["event"], bool(p.get("comments"))) for p in gh.posts] == [
        ("REQUEST_CHANGES", True), ("COMMENT", True), ("COMMENT", False)] and res["event"] == "COMMENT"
    gh.posts.clear()
    gh.head = "def456"          # the PR's head isn't what was read: no inline at all
    c = _run_for_review(reason="round 2 didn't raise the score")
    council.post_review("nosuch", c)
    assert all("comments" not in p for p in gh.posts) and "the PR's head is def456" in gh.posts[0]["body"]
    gh.posts.clear()                                    # nothing when you stopped it, or there's no PR
    assert council.post_review("nosuch", _run_for_review(reason="you stopped it")) is None
    monkeypatch.setattr(council.git, "current_branch", lambda cwd: "master")
    assert council.post_review("nosuch", _run_for_review()) is None and gh.posts == []


def test_a_run_that_ends_posts_its_review_when_the_switch_is_on(rig, monkeypatch):
    _r2(monkeypatch, post_review=True)
    got = []
    monkeypatch.setattr(council, "post_review", lambda sid, c: got.append(c["status"]))
    rig.claude, rig.codex = [_said(9.0)], [_said(8.0)]      # nothing to refute: a second read would pop an empty list
    assert council.start(rig.session, "/tmp")["status"] == "passed"
    assert got == ["passed"]
