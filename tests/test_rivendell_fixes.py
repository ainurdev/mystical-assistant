"""Locked runs for a client's words, and the fix rounds after a pull request (R4, R6):
the runner's locked mode, rivendell_fixes, the worker's _after_implementation, and
boot recovery leaving an untrusted session alone."""
import json
import os
import shutil
import subprocess
import threading

import pytest

from bridge import config, github, recovery, rivendell, rivendell_fixes, runner, store  # conftest pins the env

store.init()


def _settings(cmd):
    return json.loads(cmd[cmd.index("--settings") + 1])


# --- the runner's locked mode --------------------------------------------------

def test_a_locked_run_keeps_its_tools_inside_a_sandbox_with_no_network_or_mcp():
    cmd = runner._one_settings(runner._base_cmd(
        "fix it", 555, stream=True, interactive=True, permission_mode="dontAsk",
        claude_session_id="c1", locked=True))
    assert cmd[cmd.index("--permission-mode") + 1] == "dontAsk"
    assert "--tools" not in cmd                              # tools stay: it has code to write
    assert "--mcp-config" not in cmd and "--strict-mcp-config" in cmd
    assert "--allow-dangerously-skip-permissions" not in cmd  # no switch to bypass mid-turn
    assert set(cmd[cmd.index("--disallowedTools") + 1].split(",")) == {"WebFetch", "WebSearch"}
    sandbox = _settings(cmd)["sandbox"]
    assert sandbox["enabled"] and sandbox["failIfUnavailable"] and not sandbox["allowUnsandboxedCommands"]
    assert sandbox["network"]["allowedDomains"] == []
    home = os.path.expanduser("~")
    assert f"{home}/.ssh" in sandbox["filesystem"]["denyRead"]
    deny = _settings(cmd)["permissions"]["deny"]
    assert f"Read(/{home}/.ssh/**)" in deny                    # an absolute rule needs "//"
    assert "Edit(.git/hooks/**)" in deny and "Edit(.git/config)" in deny
    assert _settings(cmd)["disableAllHooks"] is True
    # An ordinary run gets no sandbox.
    cmd = runner._base_cmd("hi", 555, stream=True, interactive=True, claude_session_id="c1")
    assert "sandbox" not in json.dumps(cmd) and "WebFetch" not in json.dumps(cmd)


def test_a_locked_run_reads_and_writes_its_own_checkout_and_no_other(tmp_path, monkeypatch):
    base = tmp_path / "base"
    (base / "acme" / "app" / "backend").mkdir(parents=True)
    (base / "acme" / "app" / "node_modules" / "x").mkdir(parents=True)
    (base / "acme" / "app" / ".env").write_text("K=1")
    (base / "acme" / "app" / "backend" / ".env.local").write_text("K=1")
    (base / "acme" / "app" / "node_modules" / "x" / ".env").write_text("not ours")
    monkeypatch.setattr(config, "BASE_PATH", str(base))
    cwd = os.path.realpath(base / "acme" / "app")
    s = runner.locked_settings(cwd)
    fs = s["sandbox"]["filesystem"]
    home = os.path.expanduser("~")
    assert home in fs["denyRead"] and os.path.realpath(base) in fs["denyRead"]
    assert cwd in fs["allowRead"] and f"{cwd}/.env" in fs["denyRead"]
    assert os.path.realpath(runner._REPO_ROOT) in fs["denyRead"]   # the bridge's own .env and code
    assert f"{home}/.config/git/credentials" in fs["denyRead"]
    assert not any(p in fs["allowRead"] for p in (f"{home}/.ssh", f"{home}/.claude", home))
    perms = s["permissions"]
    assert "Read(./**)" in perms["allow"] and "Edit(./**)" in perms["allow"]
    assert not {"Read", "Edit", "Write", "MultiEdit", "NotebookEdit"} & set(perms["allow"])   # never any path
    assert f"Read(/{cwd}/.env)" in perms["deny"] and f"Read(/{home}/.claude.json)" in perms["deny"]
    assert {"Edit(.claude/**)", "Edit(.mcp.json)", "Edit(CLAUDE.md)"} <= set(perms["deny"])
    # An env file deep in the checkout is denied too.
    nested = f"{cwd}/backend/.env.local"
    assert nested in fs["denyRead"] and f"Read(/{nested})" in perms["deny"]


def test_a_dashboard_turn_into_an_untrusted_session_runs_locked(monkeypatch):
    s = store.create_session(555, "untrusted-turn", cwd="/tmp/u")
    store.set_job(s["id"], {"untrusted": True})
    seen = {}
    monkeypatch.setattr(runner, "_finalize_run_context",
                        lambda session, project_dir, permission_mode=None, origin=None:
                        seen.setdefault("mode", permission_mode) and (_ for _ in ()).throw(RuntimeError("stop")))
    try:
        runner.start_streaming_job(555, "hi", [], project="/tmp/u", session_id=s["id"],
                                   permission_mode="bypassPermissions")
    except RuntimeError:
        pass
    finally:
        runner.state.release_run(s["id"]) if hasattr(runner.state, "release_run") else None
    assert seen["mode"] == "dontAsk"


def test_a_locked_run_s_env_holds_no_secrets_and_it_never_auto_resumes():
    env = runner._locked_env({
        "PATH": "/bin", "HOME": "/h", "LC_ALL": "C", "CLAUDE_CONFIG_DIR": "/acct", "BASH_MAX_TIMEOUT_MS": "9",
        "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS": "1", "GITHUB_TOKEN": "ghp_x", "ANTHROPIC_API_KEY": "sk",
        "CLAUDE_CODE_OAUTH_TOKEN": "o", "CLAUDE_CODE_MESSAGING_TOKEN": "m", "MYSTICAL_GIT_SESSION": "s",
        "RIVENDELL_TOKEN": "rvd_x", "AWS_SECRET_ACCESS_KEY": "k", "TELEGRAM_BOT_TOKEN": "t"})
    assert env == {"PATH": "/bin", "HOME": "/h", "LC_ALL": "C", "CLAUDE_CONFIG_DIR": "/acct",
                   "BASH_MAX_TIMEOUT_MS": "9", "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS": "1"}
    job = runner.Job("j", 555)
    job.locked = True
    job.store_session_id = "s"
    assert runner._maybe_auto_resume(job, "/tmp", None, None) is False


# --- publishing a locked run's branch -------------------------------------------

def _git(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True, capture_output=True,
                   env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x",
                        "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"})


@pytest.fixture(scope="module")
def _template(tmp_path_factory):
    """A checkout with an origin whose default branch is main, built once per module."""
    root = tmp_path_factory.mktemp("rv-fixes-template")
    origin, work = str(root / "origin.git"), str(root / "work")
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", origin], check=True)
    subprocess.run(["git", "clone", "-q", origin, work], check=True, capture_output=True)
    _git(work, "checkout", "-q", "-b", "main")
    (root / "work" / ".gitignore").write_text("build/\n")
    _git(work, "add", ".")
    _git(work, "commit", "-q", "-m", "init")
    _git(work, "push", "-q", "-u", "origin", "main")
    _git(work, "remote", "set-head", "origin", "main")
    return root


@pytest.fixture
def repo(tmp_path, _template):
    """make(dir) -> a fresh copy of the template checkout at dir/work, its origin at dir/origin.git."""
    def make(d=tmp_path):
        shutil.copytree(_template / "origin.git", d / "origin.git")
        shutil.copytree(_template / "work", d / "work")
        work = str(d / "work")
        _git(work, "remote", "set-url", "origin", str(d / "origin.git"))
        _git(work, "update-index", "-q", "--refresh")
        return work
    return make


def _gh(monkeypatch, existing=""):
    """gh stand-in: `pr list` answers `existing`, `pr create` a new PR; git runs for real."""
    real_run, calls = github._run, []

    def run(*a, **k):
        if a[0] != "gh":
            return real_run(*a, **k)
        calls.append(a)
        if a[1:3] == ("pr", "list"):
            return 0, existing, ""
        return 0, "https://github.com/a/b/pull/9\n", ""
    monkeypatch.setattr(github, "_run", run)
    monkeypatch.setattr(github, "remote_slug", lambda cwd: "a/b")
    return calls


def _commit(work, name="app.py"):
    path = os.path.join(work, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write("x")
    _git(work, "add", "-f", "--", name)
    _git(work, "commit", "-q", "-m", "work")


def test_publish_refuses_the_default_branch_and_a_branch_with_no_commits(repo):
    work = repo()
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "no feature branch" in why
    _git(work, "checkout", "-q", "-b", "fix/x")
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "no commits" in why


def test_publish_never_pushes_a_secret_an_ignored_file_or_ci_even_one_a_later_commit_deleted(repo, monkeypatch):
    work = repo()
    _git(work, "checkout", "-q", "-b", "fix/x")
    _commit(work, ".env")
    _git(work, "rm", "-q", ".env")
    _git(work, "commit", "-q", "-m", "gone")                 # deleted later: still in what a push sends
    _commit(work, "build/out.js")                            # git ignores build/
    _commit(work, ".github/workflows/ci.yml")
    _commit(work, "app.py")
    calls = _gh(monkeypatch)
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "Not pushed" in why and calls == []
    assert ".env" in why and "build/out.js" in why and ".github/workflows/ci.yml" in why and "app.py" not in why


def test_publish_pushes_the_branch_opens_the_pr_runs_no_hook_and_a_round_pushes_only_its_own(tmp_path, repo, monkeypatch):
    work = repo()
    marker = tmp_path / "hook-ran"
    os.makedirs(os.path.join(work, ".husky"))
    hook = os.path.join(work, ".husky", "pre-push")
    with open(hook, "w") as f:
        f.write(f"#!/bin/sh\ntouch {marker}\n")
    os.chmod(hook, 0o755)
    _git(work, "config", "core.hooksPath", ".husky")
    _git(work, "checkout", "-q", "-b", "fix/x")
    _commit(work)
    calls = _gh(monkeypatch)
    assert rivendell_fixes.publish(work, "Fix the form", "summary") == (True, "https://github.com/a/b/pull/9")
    create = next(c for c in calls if c[1:3] == ("pr", "create"))
    assert create[create.index("--head") + 1] == "fix/x" and create[create.index("--title") + 1] == "Fix the form"
    origin = str(tmp_path / "origin.git")
    assert subprocess.run(["git", "-C", origin, "rev-parse", "--verify", "-q", "refs/heads/fix/x"]).returncode == 0
    assert not marker.exists()                                               # the checkout's hook never ran
    _commit(work, "more.py")
    assert rivendell_fixes.publish(work, "Fix", "", branch="fix/x")[0]       # its own, again: pushed
    _git(work, "checkout", "-q", "-b", "fix/y")
    ok, why = rivendell_fixes.publish(work, "Fix", "", branch="fix/x")
    assert not ok and "not fix/x" in why


def test_publish_reuses_the_open_pull_request_of_the_branch(repo, monkeypatch):
    work = repo()
    _git(work, "checkout", "-q", "-b", "fix/x")
    _commit(work)
    calls = _gh(monkeypatch, existing="https://github.com/a/b/pull/3\n")
    assert rivendell_fixes.publish(work, "Fix", "") == (True, "https://github.com/a/b/pull/3")
    lst = next(c for c in calls if c[1:3] == ("pr", "list"))
    assert lst[lst.index("--state") + 1] == "open"
    assert not any(c[1:3] == ("pr", "create") for c in calls)


def test_publish_only_pushes_a_plain_new_branch(tmp_path, repo, monkeypatch):
    work = repo(tmp_path / "refspec")
    _commit(work)                                  # on main
    _git(work, "checkout", "-q", "-b", "+main")
    calls = _gh(monkeypatch)
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "not a plain one" in why and calls == []
    log = subprocess.run(["git", "-C", str(tmp_path / "refspec" / "origin.git"), "log", "--oneline", "main"],
                         capture_output=True, text=True).stdout
    assert len(log.splitlines()) == 1             # main still holds only its first commit

    work = repo(tmp_path / "deploy")
    _git(work, "checkout", "-q", "-b", "staging")
    _git(work, "push", "-q", "origin", "staging")          # a deploy branch the run was told to use
    _commit(work)
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "already exists on GitHub" in why and calls == []


def test_publish_compares_against_github_s_base_and_refuses_no_shared_history(tmp_path, repo, monkeypatch):
    work = repo(tmp_path / "orphan")
    _git(work, "checkout", "-q", "--orphan", "fix/x")
    _git(work, "rm", "-rqf", "--cached", ".")
    _commit(work, ".github/workflows/z.yml")
    calls = _gh(monkeypatch)
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "could not compare" in why and calls == []

    work = repo(tmp_path / "forged")
    _git(work, "checkout", "-q", "-b", "fix/x")
    _commit(work, ".github/workflows/z.yml")
    _git(work, "update-ref", "refs/remotes/origin/main", "HEAD")     # "main already has it"
    _git(work, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/fix/x")
    _commit(work, "app.py")
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and ".github/workflows/z.yml" in why


def test_risky_files_sees_a_rename_and_a_file_named_like_an_option(repo):
    work = repo()
    _commit(work, "README.md")
    _git(work, "push", "-q", "origin", "main")
    _git(work, "checkout", "-q", "-b", "fix/x")
    _git(work, "mv", "README.md", ".env")
    _commit(work, "build/-v")
    assert sorted(rivendell_fixes.risky_files(work, "refs/remotes/origin/main", "fix/x")) == [".env", "build/-v"]


def test_pr_in_takes_only_the_job_s_repository():
    text = "See https://github.com/evil/x/pull/1 and https://github.com/Acme/App/pull/7"
    assert rivendell_fixes.pr_in(text, "acme/app") == {"url": "https://github.com/Acme/App/pull/7"}
    assert rivendell_fixes.pr_in("https://github.com/evil/x/pull/1", "acme/app") is None
    assert rivendell_fixes.pr_in(text, None) == {"url": "https://github.com/evil/x/pull/1"}


# --- waiting on checks ------------------------------------------------------------

def _statuses(monkeypatch, seq):
    it = iter(seq)
    last = [seq[-1]]
    monkeypatch.setattr(github, "pr_status", lambda url: next(it, last[0]))


class _NoWait(threading.Event):
    def wait(self, timeout=None):
        return False


def test_wait_checks_settles_on_the_new_head_and_names_each_other_outcome(monkeypatch):
    _statuses(monkeypatch, [("old", "fail"), ("old", "fail"), ("new", "pending"), ("new", "pass")])
    assert rivendell_fixes.wait_checks("u", "old", _NoWait(), wait_s=600, poll_s=30) == "pass"
    _statuses(monkeypatch, [("old", "fail")])                # the fix pushed nothing
    assert rivendell_fixes.wait_checks("u", "old", _NoWait(), wait_s=600, grace_s=60, poll_s=30) == "unchanged"
    _statuses(monkeypatch, [("h", None)])
    assert rivendell_fixes.wait_checks("u", None, _NoWait(), wait_s=600, grace_s=60, poll_s=30) is None
    _statuses(monkeypatch, [("h", "pending")])
    assert rivendell_fixes.wait_checks("u", None, _NoWait(), wait_s=90, grace_s=60, poll_s=30) == "pending"


# --- the worker's fix rounds ---------------------------------------------------------

class _Job:
    def __init__(self, result):
        self.status, self.result, self.texts, self.error_msg = "done", result, [], None
        self.store_session_id = "s1"


def _worker():
    return rivendell.Worker({"id": "t1", "name": "test", "enable": True, "api_url": "http://api",
                             "token": "rvd_t", "ws_url": "", "model": "opus", "workdir": "",
                             "review_timeout": 3600, "impl_timeout": 10800, "ci_wait": 60})


def _rounds(monkeypatch, w, states):
    """Checks that answer `states` in turn; returns the fix turns started."""
    it = iter(states)
    monkeypatch.setattr(rivendell_fixes, "wait_checks", lambda url, stale, stop, wait_s: next(it))
    monkeypatch.setattr(github, "failing_checks", lambda url: "- test: https://ci/1")
    monkeypatch.setattr(github, "pr_status", lambda url: ("sha", "fail"))
    turns = []
    monkeypatch.setattr(w, "_start_run", lambda prompt, workdir, **kw: turns.append((prompt, kw)) or _Job("fixed it"))
    return turns


PR = "Done. https://github.com/acme/app/pull/7"


def test_a_red_pull_request_gets_fix_rounds_in_the_same_session_then_is_a_person_s(monkeypatch):
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "pass"])
    ok, text, extra = w._after_implementation("s1", "/repo", PR, False, 2)
    assert ok and extra == {"fixRounds": 1}
    assert "fix round 1 of 2" in turns[0][0] and "- test: https://ci/1" in turns[0][0]
    assert turns[0][1]["session_id"] == "s1" and turns[0][1]["locked"] is False
    assert "Fix round 1: fixed it" in text

    # Still red after two rounds: a person's, with the evidence.
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "fail", "fail"])
    ok, text, extra = w._after_implementation("s1", "/repo", PR, False, 2)
    assert not ok and extra == {"fixRounds": 2, "needsPerson": True}
    assert len(turns) == 2
    assert text.startswith("Needs you: the checks of https://github.com/acme/app/pull/7 still fail after 2 fix rounds.")
    assert "- test: https://ci/1" in text

    # A head GitHub won't name ends the rounds for a person before any.
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail"])
    monkeypatch.setattr(github, "pr_status", lambda url: (None, None))
    ok, text, extra = w._after_implementation("s1", "/repo", PR, False, 2)
    assert not ok and extra == {"fixRounds": 0, "needsPerson": True} and turns == []
    assert "would not say which commit" in text


def test_an_older_rivendell_no_checks_or_no_pull_request_end_the_job_as_it_is(monkeypatch):
    w = _worker()
    monkeypatch.setattr(rivendell_fixes, "wait_checks", lambda *a, **k: (_ for _ in ()).throw(AssertionError("watched")))
    assert w._after_implementation("s1", "/repo", PR, False, None) == (True, PR, {})
    _rounds(monkeypatch, w, [None])
    assert w._after_implementation("s1", "/repo", PR, False, 2) == (True, PR, {"fixRounds": 0})
    assert w._after_implementation("s1", "/repo", "No PR.", False, 2) == (True, "No PR.", {"fixRounds": 0})


def test_a_locked_run_is_published_from_the_bridge_and_its_fixes_stay_locked(monkeypatch):
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "pass"])
    pushed = []
    monkeypatch.setattr(rivendell_fixes, "current_branch", lambda workdir: "fix/x")
    monkeypatch.setattr(rivendell_fixes, "publish", lambda workdir, title, body, branch=None:
                        pushed.append((body, branch)) or (True, "https://github.com/acme/app/pull/8"))
    ok, text, extra = w._after_implementation("s1", "/repo", "Done on fix/x.", True, 2)
    assert ok and "Pull request: https://github.com/acme/app/pull/8" in text
    assert len(pushed) == 2 and "locked-down run" in pushed[0][0]      # the run, then its fix round
    assert pushed[0][1] is None and pushed[1][1] == "fix/x"            # the round pushes the job's own branch
    assert turns[0][1]["locked"] is True and "Mystical pushes it" in turns[0][0]


def test_a_locked_run_or_its_fix_round_that_cannot_be_pushed_is_a_person_s(monkeypatch):
    w = _worker()
    monkeypatch.setattr(rivendell_fixes, "publish", lambda *a: (False, "Not pushed: .env"))
    assert w._after_implementation("s1", "/repo", "Done.", True, 2) == (False, "Not pushed: .env", {})
    _rounds(monkeypatch, w, ["fail"])
    monkeypatch.setattr(rivendell_fixes, "current_branch", lambda workdir: "fix/x")
    pushes = iter([(True, "https://github.com/acme/app/pull/8"), (False, "Could not push fix/x: rejected")])
    monkeypatch.setattr(rivendell_fixes, "publish", lambda *a, **k: next(pushes))
    ok, text, extra = w._after_implementation("s1", "/repo", "Done.", True, 2)
    assert not ok and extra == {"fixRounds": 1, "needsPerson": True} and "rejected" in text


def test_the_watched_pull_request_is_the_job_s_own_or_the_one_the_bridge_opened(monkeypatch):
    w = _worker()
    watched = []
    monkeypatch.setattr(rivendell_fixes, "wait_checks", lambda url, *a: watched.append(url) or "pass")
    text = "Done: https://github.com/evil/x/pull/1, mine is https://github.com/acme/app/pull/7"
    assert w._after_implementation("s1", "/repo", text, False, 2, "acme/app")[0]
    monkeypatch.setattr(rivendell_fixes, "publish", lambda *a, **k: (True, "https://github.com/acme/app/pull/8"))
    monkeypatch.setattr(rivendell_fixes, "current_branch", lambda workdir: "fix/x")
    w._after_implementation("s1", "/repo", "Done. Also https://github.com/evil/x/pull/1", True, 2, "acme/app")
    assert watched == ["https://github.com/acme/app/pull/7", "https://github.com/acme/app/pull/8"]


def test_the_bridge_says_it_runs_locked_on_every_call(monkeypatch):
    w = _worker()
    seen = {}

    class Resp:
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self):
            return b"{}"
    monkeypatch.setattr(rivendell.urllib.request, "urlopen", lambda req, timeout=None: seen.update(req.headers) or Resp())
    w._api("/plugin/implementation-requests/r1/prompt")
    assert seen.get("X-mystical-locked-runs") == "1"


def test_an_untrusted_claim_runs_locked_as_one_turn(monkeypatch):
    w = _worker()
    runs, posted = [], []
    monkeypatch.setattr(w, "_fetch_prompt", lambda kind_path, rid: {
        "prompt": "do it", "repositoryFullName": "acme/app", "untrusted": True, "fixRounds": 2,
        "steps": [{"prompt": "step"}], "batch": {"name": "b"}})
    monkeypatch.setattr(w, "_find_checkout", lambda slug: "/repo")
    monkeypatch.setattr(w, "_run_batch_queue", lambda *a: (_ for _ in ()).throw(AssertionError("queued")))
    monkeypatch.setattr(w, "_start_run", lambda prompt, workdir, **kw: runs.append((prompt, kw)) or _Job(PR))
    monkeypatch.setattr(w, "_after_implementation", lambda *a: (True, PR, {"fixRounds": 0}))
    monkeypatch.setattr(w, "_post_result", lambda *a, **k: posted.append((a, k)))
    w._run_implementation("r1", "acme/app")
    assert runs == [("do it", {"hang_timeout": 10800, "locked": True})]
    assert posted == [(("implementation-requests", "r1", True, PR), {"extra": {"fixRounds": 0}})]


def test_the_result_carries_the_rounds_and_drops_them_for_a_rivendell_that_refuses_them(monkeypatch):
    w = _worker()
    sent = []

    def api(path, payload=None):
        sent.append(dict(payload))
        if len(sent) == 1:
            import urllib.error
            raise urllib.error.HTTPError(path, 400, "unknown field", {}, None)
        return {"status": "FAILED"}
    monkeypatch.setattr(w, "_api", api)
    monkeypatch.setattr(w, "_ping_done", lambda *a, **k: None)
    monkeypatch.setattr(w, "_stamp", lambda *a, **k: None)
    w._post_result("implementation-requests", "r1", False, "Needs you", extra={"fixRounds": 2, "needsPerson": True})
    assert sent[0]["needsPerson"] is True and sent[0]["fixRounds"] == 2
    assert "needsPerson" not in sent[1] and "fixRounds" not in sent[1]


# --- boot recovery ------------------------------------------------------------------

def test_an_untrusted_session_is_never_resumed_at_boot_and_its_copy_stays_untrusted():
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {555}
    try:
        s = store.create_session(555, "locked-proj", cwd="/tmp/locked")
        store.set_claude_session_id(s["id"], "c-locked")
        store.set_job(s["id"], {"untrusted": True, "kind": "impl"})
        store.start_turn(s["id"], f"{s['id']}-t", "do it", [])
        calls = []
        recovery.recover(run=lambda *a, **k: calls.append(k.get("session_id")) or "JOB",
                         notify=lambda *a, **k: None)
        assert s["id"] not in calls
    finally:
        config.ALLOWED_CHAT_IDS = saved
    s = store.create_session(555, "dup-src", cwd="/tmp/d")
    store.set_job(s["id"], {"untrusted": True, "kind": "impl", "title": "Fix"})
    copy = store.duplicate(s["id"])
    assert store.parse_job(store.get_session(copy["id"])["job"]) == {"untrusted": True}
    plain = store.duplicate(store.create_session(555, "dup-plain", cwd="/tmp/d")["id"])
    assert not store.get_session(plain["id"]).get("job")
