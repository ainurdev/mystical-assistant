"""The suite must never write into the repo that started it.

On 2026-12-17 a push ran .githooks/pre-push, which runs this suite; git hands a hook GIT_DIR,
GIT_INDEX_FILE and the like, pytest inherited them, and every `git init`/`git config`/`git
branch` a test aimed at its own temp repo landed in the real checkout instead. Two guards now:
conftest drops those variables at import, and the hook unsets them before starting anything.
Each is checked here against a throwaway "victim" repo, never a real one, and each check first
shows that the leaked environment really would reach the victim, so neither can pass vacuously.
"""

import os
import shutil
import stat
import subprocess
import sys
import tempfile

import pytest

TESTS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(TESTS)
HOOK = os.path.join(ROOT, ".githooks", "pre-push")


def _clean_env(**extra):
    """The test's own env (conftest already cleaned it), with git's global and system config
    kept out so the developer's settings can't change what git does here."""
    home = tempfile.mkdtemp()
    env = {**os.environ, "HOME": home, "GIT_CONFIG_GLOBAL": os.path.join(home, ".gitconfig"),
           "GIT_CONFIG_NOSYSTEM": "1", "XDG_CONFIG_HOME": os.path.join(home, ".config")}
    env.update(extra)
    return env


def _git(d, *args, env=None):
    return subprocess.run(["git", "-C", d, *args], capture_output=True, text=True,
                          env=env or _clean_env(), check=True).stdout


def _victim():
    """A scratch repo standing in for the real checkout, and what it looks like now."""
    d = tempfile.mkdtemp()
    _git(d, "init", "-q", "-b", "master")
    _git(d, "-c", "user.name=v", "-c", "user.email=v@v", "commit", "-q", "--allow-empty", "-m", "v")
    return d


def _state(d):
    return (_git(d, "config", "--local", "--list"),
            _git(d, "for-each-ref", "--format=%(refname)", "refs/heads"))


# What the tests that did the damage do, in a folder of their own.
_PROBE = r"""
import os, subprocess, sys, tempfile
if sys.argv[1] == "conftest":
    import importlib.util
    spec = importlib.util.spec_from_file_location("suite_conftest", sys.argv[2])
    spec.loader.exec_module(importlib.util.module_from_spec(spec))
own = tempfile.mkdtemp()
for args in (["init", "-q"], ["init", "--bare", "-q", "b.git"], ["config", "user.email", "t@t"],
             ["config", "core.hooksPath", ".husky"], ["branch", "junk-from-a-test"]):
    subprocess.run(["git", "-C", own, *args], capture_output=True)
"""


def _leaked(victim):
    """The variables git gives a hook run from `victim`."""
    gd = os.path.join(victim, ".git")
    return {"GIT_DIR": gd, "GIT_INDEX_FILE": os.path.join(gd, "index"), "GIT_WORK_TREE": victim,
            "GIT_COMMON_DIR": gd}


def test_the_probe_does_reach_the_victim_without_conftest():
    victim = _victim()
    before = _state(victim)
    subprocess.run([sys.executable, "-c", _PROBE, "bare"], env=_clean_env(**_leaked(victim)),
                   check=True)
    assert _state(victim) != before, "the leaked env should have reached the victim repo"


def test_conftest_keeps_a_tests_git_calls_out_of_the_repo_that_started_it():
    victim = _victim()
    before = _state(victim)
    env = _clean_env(**_leaked(victim), GIT_OBJECT_DIRECTORY=os.path.join(victim, ".git", "objects"),
                     GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.hooksPath",
                     GIT_CONFIG_VALUE_0="/nonexistent")
    subprocess.run([sys.executable, "-c", _PROBE, "conftest", os.path.join(TESTS, "conftest.py")],
                   env=env, check=True, cwd=ROOT)
    assert _state(victim) == before


def test_conftest_cleared_the_variables_in_this_process():
    leaked = [k for k in os.environ if k in ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE",
                                             "GIT_COMMON_DIR", "GIT_CONFIG_COUNT")]
    assert leaked == []
    assert os.environ["GIT_CEILING_DIRECTORIES"]


def test_a_folder_with_no_repo_of_its_own_finds_none_above_the_temp_root():
    lost = tempfile.mkdtemp()
    r = subprocess.run(["git", "-C", lost, "rev-parse", "--git-dir"], capture_output=True,
                       text=True, env=_clean_env())
    assert r.returncode != 0, r.stdout


def test_a_temp_repo_still_finds_itself_from_a_subfolder():
    d = tempfile.mkdtemp()
    _git(d, "init", "-q")
    sub = os.path.join(d, "a", "b")
    os.makedirs(sub)
    top = _git(sub, "rev-parse", "--show-toplevel").strip()
    assert os.path.realpath(top) == os.path.realpath(d)


# --- the hook ------------------------------------------------------------------------------------

_RECORD = """#!/bin/sh
{ echo "cwd=$(pwd)"; env | grep '^GIT_' ; } >> "$RECORD"
exit 0
"""


@pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX shell")
def test_the_pre_push_hook_starts_its_checks_without_gits_repo_variables():
    """Pushes from a linked worktree of a throwaway repo through the real hook, with python3
    and npm stubbed to record the environment they were started with. A worktree, because
    that is where git hands a hook GIT_DIR (.git/worktrees/<name>, whose config is the main
    checkout's): agents push from worktrees, and that is how the 2026-12-17 run did its damage."""
    main = tempfile.mkdtemp()
    for app in ("dashboard", "miniapp"):
        os.makedirs(os.path.join(main, "bridge", app, "web", "node_modules"))
        open(os.path.join(main, "bridge", app, "web", "package.json"), "w").close()
    os.makedirs(os.path.join(main, "tests"))
    open(os.path.join(main, "tests", "test_x.py"), "w").close()
    remote = tempfile.mkdtemp()
    _git(remote, "init", "-q", "--bare")
    _git(main, "init", "-q", "-b", "master")
    _git(main, "add", "-A")
    _git(main, "-c", "user.name=w", "-c", "user.email=w@w", "commit", "-q", "-m", "w")
    _git(main, "remote", "add", "origin", remote)
    work = os.path.join(tempfile.mkdtemp(), "wt")
    _git(main, "worktree", "add", "-q", "-b", "feature", work)
    before = _state(main)

    stubs = tempfile.mkdtemp()
    for name in ("python3", "npm"):
        p = os.path.join(stubs, name)
        with open(p, "w") as f:
            f.write(_RECORD)
        os.chmod(p, os.stat(p).st_mode | stat.S_IEXEC)
    record = os.path.join(stubs, "record.txt")

    # Non-vacuous: a hook that records its own env shows git really does hand it GIT_DIR.
    probe_hooks = tempfile.mkdtemp()
    shutil.copy(os.path.join(stubs, "python3"), os.path.join(probe_hooks, "pre-push"))
    env = _clean_env(PATH=stubs + os.pathsep + os.environ["PATH"], RECORD=record, CLAUDECODE="1")
    subprocess.run(["git", "-C", work, "-c", f"core.hooksPath={probe_hooks}", "push", "-q",
                    "origin", "feature:probe"], env=env, check=True, capture_output=True)
    with open(record) as f:
        assert "GIT_DIR=" in f.read(), "git no longer hands pre-push GIT_DIR; rethink this test"
    os.remove(record)

    hooks = tempfile.mkdtemp()
    shutil.copy(HOOK, os.path.join(hooks, "pre-push"))
    r = subprocess.run(["git", "-C", work, "-c", f"core.hooksPath={hooks}", "push", "-q",
                        "origin", "feature"], env=env, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    with open(record) as f:
        seen = f.read()
    # python3 -c "import xdist", npm twice, pytest once: all with a clean slate.
    assert seen.count("cwd=") >= 3, seen
    for var in ("GIT_DIR=", "GIT_INDEX_FILE=", "GIT_WORK_TREE=", "GIT_COMMON_DIR=",
                "GIT_OBJECT_DIRECTORY=", "GIT_PREFIX=", "GIT_CONFIG_PARAMETERS="):
        assert var not in seen, seen
    assert _state(main) == before
