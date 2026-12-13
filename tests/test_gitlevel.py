"""bridge/gitlevel.py: who may commit or push, and the two layers that hold it."""
import json
import os
import subprocess
import sys

import pytest

from bridge import gitlevel, pushgate, runner

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "bridge", "gitlevel.py")


@pytest.fixture(autouse=True)
def fresh(monkeypatch, tmp_path):
    monkeypatch.setenv("GIT_LEVEL_FILE", str(tmp_path / "git-level.json"))
    monkeypatch.setattr(pushgate, "_DIR", str(tmp_path / "githooks"))


def test_nothing_set_is_ask():
    assert gitlevel.resolve("s1", "/p") == ("ask", "default")


def test_the_nearest_scope_wins_and_clearing_hands_it_up():
    gitlevel.put("machine", None, "off")
    assert gitlevel.resolve("s1", "/p") == ("off", "machine")
    gitlevel.put("project", "/p", "commit")
    assert gitlevel.resolve("s1", "/p") == ("commit", "project")
    assert gitlevel.resolve("s2", "/other") == ("off", "machine")
    gitlevel.put("chat", "s1", "push")
    assert gitlevel.resolve("s1", "/p") == ("push", "chat")
    gitlevel.put("chat", "s1", None)
    assert gitlevel.resolve("s1", "/p") == ("commit", "project")
    st = gitlevel.state("s1", "/p")
    assert st["machine"] == "off" and st["project"] == "commit" and st["chat"] is None


@pytest.mark.parametrize("bad", [("nope", "k", "off"), ("chat", "k", "maybe"), ("chat", "", "off")])
def test_bad_puts_say_why(bad):
    with pytest.raises(ValueError):
        gitlevel.put(*bad)


@pytest.mark.parametrize("cmd,need", [
    ("git status", None),
    ("git log --oneline | head", None),
    ("git commit -m 'x'", "commit"),
    ("cd sub && git add . && git commit -am wip", "commit"),
    ("/usr/bin/git -C repo commit -m x", "commit"),
    ("GIT_AUTHOR_NAME=x env git commit -m y", "commit"),
    ("git merge feature", "commit"),
    ("git push -u origin main", "push"),
    ("git commit -m x && git push", "push"),
    ("gh pr create --fill", "push"),
    ("gh pr view 3", None),
    ("bash -c 'git push origin main'", "push"),
    ("sh -c \"cd x; git commit -m y\"", "commit"),
    ("echo 'git push is denied'", None),
    ("grep -rn 'git commit' docs/", None),
    # the level holds commits and pushes only: branch work is the agent's
    ("git pull", None),
    ("git pull --rebase origin main", None),
    ("git fetch --all", None),
    ("git switch -c feat/x", None),
    ("git checkout -b feat/x", None),
    ("git checkout main", None),
    ("git branch feat/y", None),
    ("git worktree add ../wt -b feat/z", None),
    ("git stash && git pull && git stash pop", None),
])
def test_what_a_command_needs(cmd, need):
    assert gitlevel.needs(cmd)[0] == need


@pytest.mark.parametrize("cmd", [
    "git commit --no-verify -m x", "git commit -nm x", "git push --no-verify",
    "git -c core.hooksPath=/dev/null commit -m x", "git config core.hooksPath .hooks",
])
def test_stepping_around_the_hooks_is_seen(cmd):
    assert gitlevel.needs(cmd)[1] is True


def test_the_levels_answer():
    assert gitlevel.hook_answer("off", "git commit -m x")[0] == "deny"
    assert gitlevel.hook_answer("off", "git push")[0] == "deny"
    assert gitlevel.hook_answer("ask", "git commit -m x")[0] == "ask"
    assert gitlevel.hook_answer("commit", "git commit -m x")[0] == "allow"
    assert gitlevel.hook_answer("commit", "git push")[0] == "ask"
    assert gitlevel.hook_answer("push", "git push")[0] == "allow"
    assert gitlevel.hook_answer("off", "git status") is None
    assert gitlevel.hook_answer("off", "git pull") is None
    assert gitlevel.hook_answer("off", "git switch -c feat/x") is None
    assert gitlevel.hook_answer("off", "git pull --no-verify")[0] == "deny"
    assert gitlevel.hook_answer("commit", "git commit --no-verify -m x")[0] == "deny"
    assert gitlevel.hook_answer("push", "git commit --no-verify -m x")[0] == "allow"


def _hook(session, project, cmd):
    return subprocess.run([sys.executable, "-I", SCRIPT, "--hook", session, project],
                          input=json.dumps({"tool_input": {"command": cmd}}), capture_output=True, text=True,
                          env={**os.environ}, timeout=20)


def test_the_bash_hook_reads_the_level_live():
    gitlevel.put("project", "/p", "off")
    r = _hook("s1", "/p", "git commit -m x")
    assert r.returncode == 2 and "OFF" in r.stderr
    gitlevel.put("chat", "s1", "ask")                         # flipped mid-turn: the next call sees it
    r = _hook("s1", "/p", "git commit -m x")
    out = json.loads(r.stdout)["hookSpecificOutput"]
    assert r.returncode == 0 and out["permissionDecision"] == "ask"
    gitlevel.put("chat", "s1", "push")
    r = _hook("s1", "/p", "git push")
    out = json.loads(r.stdout)["hookSpecificOutput"]
    assert r.returncode == 0 and out["permissionDecision"] == "allow"


def _repo(tmp_path):
    d = tmp_path / "repo"
    d.mkdir()
    for a in (["init", "-q"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
        subprocess.run(["git", *a], cwd=d, check=True)
    (d / "f").write_text("x")
    subprocess.run(["git", "add", "f"], cwd=d, check=True)
    return d


def test_git_itself_refuses_on_off_even_from_a_script(tmp_path):
    d = _repo(tmp_path)
    gitlevel.put("chat", "s1", "off")
    env = {**os.environ, **pushgate.git_level_env("s1", "/p")}
    r = subprocess.run(["sh", "-c", "git commit -qm x"], cwd=d, env=env, capture_output=True, text=True)
    assert r.returncode != 0 and "OFF" in r.stderr
    gitlevel.put("chat", "s1", "ask")       # ASK and up: git lets it through (the card already asked)
    r = subprocess.run(["git", "commit", "-qm", "x"], cwd=d, env=env, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_a_repo_hook_still_runs_under_ours(tmp_path):
    d = _repo(tmp_path)
    hook = d / ".git" / "hooks" / "pre-commit"
    hook.write_text("#!/bin/sh\necho repo-hook >&2\nexit 1\n")
    hook.chmod(0o755)
    gitlevel.put("chat", "s1", "push")
    env = {**os.environ, **pushgate.git_level_env("s1", "/p")}
    r = subprocess.run(["git", "commit", "-qm", "x"], cwd=d, env=env, capture_output=True, text=True)
    assert r.returncode != 0 and "repo-hook" in r.stderr


def test_a_chat_run_carries_the_hook_and_the_prompt_says_so():
    cmd = runner._base_cmd("hi", 1, stream=True, interactive=True, claude_session_id="c1",
                           git_level=("s1", "/p"))
    settings = json.loads(cmd[cmd.index("--settings") + 1])
    pre = settings["hooks"]["PreToolUse"]
    assert any("gitlevel.py" in h["hooks"][0]["command"] and "s1" in h["hooks"][0]["command"] for h in pre)
    assert "git level" in cmd[cmd.index("--append-system-prompt") + 1]
    plain = runner._base_cmd("hi", 1, stream=True, interactive=True, claude_session_id="c1")
    assert "gitlevel.py" not in " ".join(plain)


@pytest.mark.parametrize("cmd", [
    "git push",
    "git commit -m 'x' && git push origin HEAD",
    "git -C /tmp/r push origin feat/x 2>&1 | tail -3",
    "GH_TOKEN=$(gh auth token -u someone) gh pr create -R a/b --base main --head x --title t --body-file /tmp/b.md",
    "export GH_TOKEN=$(gh auth token -u m) && gh pr merge 633 -R a/b --merge 2>&1 | tail -3",
    "cd /p/apex && GH_TOKEN=$(gh auth token -u m) gh pr merge 617 -R a/b --merge 2>&1 | tail -2; "
    "GH_TOKEN=$(gh auth token -u m) gh pr view 617 -R a/b --json state -q .state",
])
def test_a_granted_level_answers_claudes_prompt_itself(cmd):
    """PUSH means no card of Claude's own for a push or a PR, as long as nothing else in
    the command would want one."""
    assert gitlevel.hook_answer("push", cmd)[0] == "allow"


@pytest.mark.parametrize("cmd", [
    "git push --force", "git push origin +main", "git push origin :old", "git push --delete origin x",
    "git commit --amend -m x && git push", "git push && rm -rf build", "gh pr create $(rm x)",
    "git push > /tmp/o", "FOO=1 git push", "git branch -D x && git push", "sh -c 'git push'",
    "git commit -m x; ./deploy.sh", "git push `whoami`", "gh api -X DELETE repos/a/b && git push",
    "git switch -C main && git push", "git tag -f v1 && git push", "export PATH=/tmp && git push",
])
def test_anything_else_in_the_command_leaves_it_to_claude(cmd):
    """Granted level, but a part of the command the level doesn't speak for: Claude's own
    permission rules decide (None), never an allow on the user's behalf."""
    assert (gitlevel.hook_answer("push", cmd) or ("none",))[0] != "allow"


def test_commit_level_allows_a_commit_and_still_asks_for_a_push():
    assert gitlevel.hook_answer("commit", "git add -A && git commit -m x")[0] == "allow"
    assert gitlevel.hook_answer("commit", "git push")[0] == "ask"
    assert gitlevel.hook_answer("commit", "gh pr create --fill")[0] == "ask"
