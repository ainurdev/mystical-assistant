"""The git hooks. The pre-commit hook (.githooks/pre-commit): a Claude Code commit that changes a web app runs
that app's `npm run check` on the staged snapshot. A fake npm records where it ran and what it saw."""

import json
import os
import stat
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

HOOKS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".githooks")


def _repo(tmp_path):
    repo, fakebin, log = tmp_path / "repo", tmp_path / "bin", tmp_path / "npm.log"
    web = repo / "bridge" / "dashboard" / "web"
    (web / "node_modules").mkdir(parents=True)
    (repo / "bridge" / "miniapp" / "web").mkdir(parents=True)
    (web / "x.ts").write_text("good\n")
    (repo / "bridge" / "miniapp" / "web" / "y.ts").write_text("y\n")
    fakebin.mkdir()
    npm = fakebin / "npm"
    npm.write_text('#!/bin/sh\necho "$PWD $(cat x.ts)" >> "$NPM_LOG"\nexit "${FAKE_NPM_RC:-0}"\n')
    npm.chmod(npm.stat().st_mode | stat.S_IEXEC)
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "CLAUDECODE"}
    env.update(PATH=f"{fakebin}{os.pathsep}{env['PATH']}", NPM_LOG=str(log),
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def git(*args, **extra):
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", f"core.hooksPath={HOOKS}", *args],
                              cwd=repo, env={**env, **extra}, capture_output=True, text=True)

    git("init", "-q")
    git("add", "-A")
    assert git("commit", "-qm", "init").returncode == 0
    return repo, web, git, log


def test_a_claude_commit_checks_the_staged_web_app_only_and_a_failing_check_blocks_only_it(tmp_path):
    repo, web, git, log = _repo(tmp_path)
    (web / "x.ts").write_text("staged\n")
    git("add", "-A")
    (web / "x.ts").write_text("unstaged\n")    # another session's edit, not in this commit
    r = git("commit", "-qm", "c", CLAUDECODE="1")
    assert r.returncode == 0, r.stdout + r.stderr
    [line] = log.read_text().splitlines()     # once: nothing of the Mini App's is staged
    where, seen = line.rsplit(" ", 1)
    assert where.endswith("/bridge/dashboard/web") and not where.startswith(str(repo))
    assert seen == "staged"

    (web / "x.ts").write_text("broken\n")
    git("add", "-A")
    r = git("commit", "-qm", "c", CLAUDECODE="1", FAKE_NPM_RC="1")
    assert r.returncode != 0 and "fails npm run check" in r.stdout + r.stderr
    assert git("commit", "-qm", "c", FAKE_NPM_RC="1").returncode == 0   # the bridge's own commit
    (repo / "notes.md").write_text("n\n")
    git("add", "-A")
    assert git("commit", "-qm", "d", CLAUDECODE="1", FAKE_NPM_RC="1").returncode == 0   # no web file
    (repo / "shared/dictation").mkdir(parents=True)
    (repo / "shared/dictation/mic.ts").write_text("m\n")
    git("add", "-A")
    assert git("commit", "-qm", "e", CLAUDECODE="1", FAKE_NPM_RC="1").returncode != 0   # the dashboard's too
    git("reset", "-q")
    assert len(log.read_text().splitlines()) == 3     # the staged check, then the failing ones


# --- commit-msg: a Claude Code commit message is one line of at most 72 characters ---

def test_a_claude_commit_message_is_one_short_line_unless_git_wrote_it(tmp_path):
    repo, web, git, log = _repo(tmp_path)

    def commit(message, **env):
        (repo / "notes.md").write_text(message)
        git("add", "-A")
        return git("commit", "-qm", message, **env)

    r = commit("x" * 73, CLAUDECODE="1")
    assert r.returncode != 0 and "73 characters" in r.stderr
    r = commit("Fix the thing\n\nCo-Authored-By: Claude <noreply@anthropic.com>", CLAUDECODE="1")
    assert r.returncode != 0 and "one line" in r.stderr
    assert commit("é" * 72, CLAUDECODE="1").returncode == 0      # 72 characters in 144 bytes
    assert commit("y" * 90 + "\n\nand a body").returncode == 0    # not a Claude shell: the user's or the bridge's commit

    side = "side/a-branch-name-long-enough-to-push-the-merge-subject-well-past-72-characters"
    git("checkout", "-qb", side)
    (repo / "a.md").write_text("a\n")
    git("add", "-A")
    git("commit", "-qm", "a")
    git("checkout", "-q", "-")
    r = git("merge", "--no-ff", "--no-edit", side, CLAUDECODE="1")
    assert r.returncode == 0, r.stdout + r.stderr
    r = git("revert", "--no-edit", "HEAD^2", CLAUDECODE="1")    # 'Revert "a"' with git's own body
    assert r.returncode == 0, r.stdout + r.stderr
    assert git("log", "--format=%s", "-2").stdout.splitlines() == ['Revert "a"', f"Merge branch '{side}'"]


# --- pre-push: the checks run once per tree, inside a Butler's `tests` limit ---

def test_a_push_runs_the_checks_once_for_the_same_files(tmp_path):
    repo, web, git, _ = _repo(tmp_path)
    (repo / "bridge" / "miniapp" / "web" / "node_modules").mkdir()
    log, py = tmp_path / "py.log", tmp_path / "bin" / "python3"
    py.write_text('#!/bin/sh\necho "$*" >> "$PY_LOG"\ncase "$*" in *pytest*) exit "${FAKE_PYTEST_RC:-0}";; esac\n')
    py.chmod(py.stat().st_mode | stat.S_IEXEC)
    git("init", "-q", "--bare", str(tmp_path / "origin.git"))
    git("remote", "add", "origin", str(tmp_path / "origin.git"))
    env = {"CLAUDECODE": "1", "HOME": str(tmp_path), "PY_LOG": str(log)}

    def push(**extra):
        log.write_text("")
        r = git("push", "-f", "origin", "HEAD:x", **env, **extra)
        ran = log.read_text().splitlines()
        return r, [l for l in ran if "pytest" in l], [l.split()[-1] for l in ran if "tests_slot.py" in l]

    r, tests, slot = push(FAKE_PYTEST_RC="1")
    assert r.returncode and len(tests) == 1 and slot == ["acquire", "release"]      # a red one gives it back too
    r, tests, slot = push()
    assert r.returncode == 0 and len(tests) == 1 and slot == ["acquire", "release"], r.stderr    # red is never kept
    assert git("commit", "-q", "--amend", "-m", "reworded").returncode == 0
    r, tests, slot = push()
    assert r.returncode == 0 and (tests, slot) == ([], []) and "passed already" in r.stderr
    (repo / "notes.md").write_text("n")
    git("add", "-A"); git("commit", "-qm", "more")
    assert len(push()[1]) == 1


def test_a_push_the_tests_refuse_keeps_their_log_and_only_the_last_few(tmp_path):
    repo, web, git, _ = _repo(tmp_path)
    (repo / "bridge" / "miniapp" / "web" / "node_modules").mkdir()
    py = tmp_path / "bin" / "python3"
    py.write_text('#!/bin/sh\ncase "$*" in *pytest*) ;; *) exit 0;; esac\n'
                  'for log; do case "$log" in *pytest.log) break;; esac; done\n'
                  'printf "E  why\\nERROR tests/test_x.py::test_y\\n1 error in 1s\\n" > "$log"; exit 1\n')
    py.chmod(py.stat().st_mode | stat.S_IEXEC)
    git("init", "-q", "--bare", str(tmp_path / "origin.git"))
    git("remote", "add", "origin", str(tmp_path / "origin.git"))
    kept = repo / ".git" / "mystical-prepush-failed"
    kept.mkdir()
    for i in range(6):
        (kept / f"old-{i}.log").write_text("old")
        os.utime(kept / f"old-{i}.log", (i, i))
    r = git("push", "origin", "HEAD:x", CLAUDECODE="1", HOME=str(tmp_path))
    assert r.returncode and r.stderr.count("ERROR tests/test_x.py::test_y") == 1 and "1 error in 1s" in r.stderr
    path = r.stderr.split("full log: ")[1].split(")")[0]
    with open(path) as f:
        assert "E  why" in f.read()
    assert {p.name for p in kept.iterdir()} == {os.path.basename(path), *(f"old-{i}.log" for i in range(2, 6))}
    assert not list((tmp_path / ".cache").glob("mystical-prepush.*"))


def test_the_push_waits_for_its_butlers_slot_and_never_on_itself():
    asked, says = [], []

    class Bridge(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert self.path == "/local/gateway" and self.headers["X-Gateway-Token"] == "tok"
            asked.append(body["params"]["arguments"])
            out = json.dumps({"content": [{"type": "text", "text": says.pop(0)}]}).encode()
            self.send_response(200); self.end_headers(); self.wfile.write(out)

        def log_message(self, *a):
            pass
    srv = HTTPServer(("127.0.0.1", 0), Bridge)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def run(action, *answers, **env):
        asked.clear(); says[:] = answers
        r = subprocess.run([sys.executable, "-I", os.path.join(HOOKS, "tests_slot.py"), action], capture_output=True, text=True,
                           timeout=60, env={"MYSTICAL_HOOK_TOKEN": "tok",
                                            "MYSTICAL_HOOK_URL": f"http://127.0.0.1:{srv.server_port}/local/hook", **env})
        assert r.returncode == 0, r.stderr
        return [a["action"] for a in asked], r.stderr
    try:
        did, said = run("acquire", "tests: 1 of 1 in use, 0 waiting", "NOT acquired yet: tests is full", "You hold tests.")
        assert did == ["list", "acquire", "acquire"] and "waiting for a free" in said
        assert asked[-1]["name"] == "tests" and asked[-1]["key"] == "pre-push"
        assert run("acquire", "tests: 1 of 1 in use, 0 waiting. Now you hold it")[0] == ["list"]
        assert run("release", "Released tests.")[0] == ["release"]
        assert run("acquire", MYSTICAL_HOOK_TOKEN="")[0] == []       # a terminal
    finally:
        srv.shutdown(); srv.server_close()
    assert run("acquire")[1] == ""                                   # the bridge is gone: the push goes on


def test_use_lock_still_says_what_the_push_reads(monkeypatch):
    from bridge import butler_locks as bl
    row = {"id": 1, "butler": "b", "name": "tests", "session": "s", "state": "waiting"}
    monkeypatch.setattr(bl, "_rows", lambda *a: [])
    monkeypatch.setattr(bl, "acquire", lambda *a: row)
    assert bl.tool({"id": "s"}, {"action": "acquire", "name": "tests"}).startswith("NOT acquired yet")
    held = {"session": "s", "state": "held", "kind": "manual", "key": ""}
    monkeypatch.setattr(bl, "owner", lambda s: {"butler": "b"})
    monkeypatch.setattr(bl, "view", lambda *a, **k: {"locks": [{"name": "tests", "limit": 1, "used": 1, "note": "", "held": [held], "waiting": []}]})
    [line] = bl.tool({"id": "s"}, {"action": "list"}).splitlines()
    assert line.startswith("tests:") and "you hold it" in line
