"""Locked runs for a client's words, and the fix rounds after a pull request (R4, R6):
the runner's locked mode, rivendell_fixes, the worker's _after_implementation, and
boot recovery leaving an untrusted session alone."""
import json
import os
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("BASE_PATH", tempfile.mkdtemp())
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import config, github, recovery, rivendell, rivendell_fixes, runner, store  # noqa: E402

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
    assert "~/.ssh" in sandbox["filesystem"]["denyRead"]
    assert "Read(~/.ssh/**)" in _settings(cmd)["permissions"]["deny"]


def test_an_ordinary_run_gets_no_sandbox():
    cmd = runner._base_cmd("hi", 555, stream=True, interactive=True, claude_session_id="c1")
    assert "sandbox" not in json.dumps(cmd) and "WebFetch" not in json.dumps(cmd)


def test_a_locked_run_s_env_holds_no_secrets():
    env = runner._locked_env({
        "PATH": "/bin", "HOME": "/h", "LC_ALL": "C", "CLAUDE_CONFIG_DIR": "/acct",
        "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS": "1", "GITHUB_TOKEN": "ghp_x",
        "RIVENDELL_TOKEN": "rvd_x", "AWS_SECRET_ACCESS_KEY": "k", "TELEGRAM_BOT_TOKEN": "t"})
    assert env == {"PATH": "/bin", "HOME": "/h", "LC_ALL": "C", "CLAUDE_CONFIG_DIR": "/acct",
                   "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS": "1"}


def test_a_locked_run_never_auto_resumes():
    job = runner.Job("j", 555)
    job.locked = True
    job.store_session_id = "s"
    assert runner._maybe_auto_resume(job, "/tmp", None, None) is False


# --- publishing a locked run's branch -------------------------------------------

def _git(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True, capture_output=True,
                   env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@x",
                        "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@x"})


def _repo(tmp_path):
    """A checkout with an origin whose default branch is main."""
    origin, work = str(tmp_path / "origin.git"), str(tmp_path / "work")
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", origin], check=True)
    subprocess.run(["git", "clone", "-q", origin, work], check=True, capture_output=True)
    _git(work, "checkout", "-q", "-b", "main")
    (tmp_path / "work" / ".gitignore").write_text("build/\n")
    _git(work, "add", ".")
    _git(work, "commit", "-q", "-m", "init")
    _git(work, "push", "-q", "-u", "origin", "main")
    _git(work, "remote", "set-head", "origin", "main")
    return work


def test_publish_refuses_a_run_that_left_the_default_branch_checked_out(tmp_path):
    work = _repo(tmp_path)
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "no feature branch" in why


def test_publish_refuses_a_branch_with_no_commits(tmp_path):
    work = _repo(tmp_path)
    _git(work, "checkout", "-q", "-b", "fix/x")
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "no commits" in why


def test_publish_never_pushes_a_secret_or_an_ignored_file(tmp_path, monkeypatch):
    work = _repo(tmp_path)
    _git(work, "checkout", "-q", "-b", "fix/x")
    os.makedirs(os.path.join(work, "build"))
    for name in ("app.py", ".env", "build/out.js"):
        with open(os.path.join(work, name), "w") as f:
            f.write("x")
    _git(work, "add", "-f", ".")
    _git(work, "commit", "-q", "-m", "work")
    monkeypatch.setattr(github, "create_pr", lambda *a: (_ for _ in ()).throw(AssertionError("pushed")))
    ok, why = rivendell_fixes.publish(work, "Fix", "")
    assert not ok and "Not pushed" in why
    assert ".env" in why and "build/out.js" in why and "app.py" not in why


def test_publish_opens_the_pull_request_for_a_clean_branch(tmp_path, monkeypatch):
    work = _repo(tmp_path)
    _git(work, "checkout", "-q", "-b", "fix/x")
    with open(os.path.join(work, "app.py"), "w") as f:
        f.write("x")
    _git(work, "add", ".")
    _git(work, "commit", "-q", "-m", "work")
    real_run = github._run
    monkeypatch.setattr(github, "_run", lambda *a, **k: (1, "", "no pr") if a[0] == "gh" else real_run(*a, **k))
    opened = []
    monkeypatch.setattr(github, "create_pr", lambda cwd, head, base, title, body:
                        opened.append((head, base, title)) or (True, {"url": "https://github.com/a/b/pull/9"}))
    assert rivendell_fixes.publish(work, "Fix the form", "summary") == (True, "https://github.com/a/b/pull/9")
    assert opened == [("fix/x", "main", "Fix the form")]


# --- waiting on checks ------------------------------------------------------------

def _statuses(monkeypatch, seq):
    it = iter(seq)
    last = [seq[-1]]
    monkeypatch.setattr(github, "pr_status", lambda url: next(it, last[0]))


class _NoWait(threading.Event):
    def wait(self, timeout=None):
        return False


def test_wait_checks_settles_on_the_new_head_only(monkeypatch):
    _statuses(monkeypatch, [("old", "fail"), ("old", "fail"), ("new", "pending"), ("new", "pass")])
    assert rivendell_fixes.wait_checks("u", "old", _NoWait(), wait_s=600, poll_s=30) == "pass"


def test_wait_checks_says_unchanged_when_the_fix_pushed_nothing(monkeypatch):
    _statuses(monkeypatch, [("old", "fail")])
    assert rivendell_fixes.wait_checks("u", "old", _NoWait(), wait_s=600, grace_s=60, poll_s=30) == "unchanged"


def test_wait_checks_reads_no_checks_as_none_and_long_ones_as_pending(monkeypatch):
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


def test_a_red_pull_request_gets_a_fix_round_in_the_same_session(monkeypatch):
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "pass"])
    ok, text, extra = w._after_implementation("s1", "/repo", PR, False, 2)
    assert ok and extra == {"fixRounds": 1}
    assert "fix round 1 of 2" in turns[0][0] and "- test: https://ci/1" in turns[0][0]
    assert turns[0][1]["session_id"] == "s1" and turns[0][1]["locked"] is False
    assert "Fix round 1: fixed it" in text


def test_still_red_after_two_rounds_it_is_a_person_s_with_the_evidence(monkeypatch):
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "fail", "fail"])
    ok, text, extra = w._after_implementation("s1", "/repo", PR, False, 2)
    assert not ok and extra == {"fixRounds": 2, "needsPerson": True}
    assert len(turns) == 2
    assert text.startswith("Needs you: the checks of https://github.com/acme/app/pull/7 still fail after 2 fix rounds.")
    assert "- test: https://ci/1" in text


def test_an_older_rivendell_gets_no_fix_rounds(monkeypatch):
    w = _worker()
    monkeypatch.setattr(rivendell_fixes, "wait_checks", lambda *a, **k: (_ for _ in ()).throw(AssertionError("watched")))
    assert w._after_implementation("s1", "/repo", PR, False, None) == (True, PR, {})


def test_no_checks_and_no_pull_request_end_the_job_as_it_is(monkeypatch):
    w = _worker()
    _rounds(monkeypatch, w, [None])
    assert w._after_implementation("s1", "/repo", PR, False, 2) == (True, PR, {"fixRounds": 0})
    assert w._after_implementation("s1", "/repo", "No PR.", False, 2) == (True, "No PR.", {"fixRounds": 0})


def test_a_locked_run_is_published_from_the_bridge_and_its_fixes_stay_locked(monkeypatch):
    w = _worker()
    turns = _rounds(monkeypatch, w, ["fail", "pass"])
    pushed = []
    monkeypatch.setattr(rivendell_fixes, "publish", lambda workdir, title, body:
                        pushed.append(body) or (True, "https://github.com/acme/app/pull/8"))
    ok, text, extra = w._after_implementation("s1", "/repo", "Done on fix/x.", True, 2)
    assert ok and "Pull request: https://github.com/acme/app/pull/8" in text
    assert len(pushed) == 2 and "locked-down run" in pushed[0]      # the run, then its fix round
    assert turns[0][1]["locked"] is True and "Mystical pushes it" in turns[0][0]


def test_a_locked_run_that_cannot_be_published_fails_saying_why(monkeypatch):
    w = _worker()
    monkeypatch.setattr(rivendell_fixes, "publish", lambda *a: (False, "Not pushed: .env"))
    assert w._after_implementation("s1", "/repo", "Done.", True, 2) == (False, "Not pushed: .env", {})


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

def test_recovery_never_resumes_an_untrusted_session():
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
