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


def _hook_env(session, project, cmd):
    """Codex's form (bridge/codex_hooks.py): one fixed command, the chat in the env."""
    env = {**os.environ, "MYSTICAL_GIT_SESSION": session, "MYSTICAL_GIT_PROJECT": project}
    return subprocess.run([sys.executable, "-I", SCRIPT, "--hook-env"],
                          input=json.dumps({"tool_name": "Bash", "tool_input": {"command": cmd}}),
                          capture_output=True, text=True, env=env, timeout=20)


def test_the_codex_hook_reads_the_chat_from_its_env():
    gitlevel.put("project", "/p", "off")
    r = _hook_env("s2", "/p", "git commit -m x")
    assert r.returncode == 2 and "OFF" in r.stderr
    gitlevel.put("chat", "s2", "commit")
    r = _hook_env("s2", "/p", "git push origin HEAD")
    assert r.returncode == 0 and json.loads(r.stdout)["hookSpecificOutput"]["permissionDecision"] == "ask"
    # No chat in the env (a terminal `codex`): it stays out of the way.
    r = subprocess.run([sys.executable, "-I", SCRIPT, "--hook-env"], input=json.dumps(
        {"tool_input": {"command": "git commit -m x"}}), capture_output=True, text=True,
        env={k: v for k, v in os.environ.items() if not k.startswith("MYSTICAL_GIT_")}, timeout=20)
    assert r.returncode == 0 and not r.stdout


def _card_hook(session, cmd, url=None):
    """A Codex turn's git check (MYSTICAL_GIT_ASK=card) with the gateway at `url`, or none."""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("MYSTICAL_HOOK_", "MYSTICAL_GIT_"))}
    env.update({"MYSTICAL_GIT_SESSION": session, "MYSTICAL_GIT_PROJECT": "/p", "MYSTICAL_GIT_ASK": "card"})
    if url:
        env.update({"MYSTICAL_HOOK_URL": url, "MYSTICAL_HOOK_TOKEN": "tok"})
    return subprocess.run([sys.executable, "-I", SCRIPT, "--hook-env"],
                          input=json.dumps({"tool_name": "Bash", "tool_input": {"command": cmd}}),
                          capture_output=True, text=True, env=env, timeout=20)


def test_ask_on_an_agent_that_cant_ask_waits_on_a_card():
    # Codex refuses a hook's permissionDecision "ask" and runs the command anyway, so
    # ASK is a Mystical card the hook waits on (found live: a Codex commit at ASK ran).
    import http.server
    import threading
    seen, answer = [], {}

    class H(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append((self.headers.get("X-Gateway-Token"),
                         json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            out = json.dumps(answer).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/local/hook"
    try:
        gitlevel.put("chat", "c1", "ask")
        answer.update({"allow": True})
        r = _card_hook("c1", "git commit -m x", url)
        assert r.returncode == 0 and not r.stdout, r.stderr
        tok, body = seen[0]
        assert tok == "tok" and body["git_ask"]["command"] == "git commit -m x" and "ASK" in body["git_ask"]["reason"]
        answer.clear()
        answer.update({"block": "The user declined this."})
        r = _card_hook("c1", "git commit -m x", url)
        assert r.returncode == 2 and "declined" in r.stderr
        gitlevel.put("chat", "c1", "push")        # PUSH: no card, and no "allow" Codex would refuse
        r = _card_hook("c1", "git push", url)
        assert r.returncode == 0 and not r.stdout and len(seen) == 2
    finally:
        srv.shutdown()
    gitlevel.put("chat", "c1", "ask")             # no gateway to ask through: never a yes
    r = _card_hook("c1", "git commit -m x")
    assert r.returncode == 2 and "couldn't show the card" in r.stderr


def test_the_gateway_turns_a_git_ask_into_a_permission_card(monkeypatch):
    from bridge import agent_caps, gateway
    shown = []

    def fake_card(job, s, entry, event, on_answer, ask, tappable):
        shown.append(entry)
        return gateway._text(on_answer(*picked))
    monkeypatch.setattr(gateway, "_show_card", fake_card)
    monkeypatch.setattr(runner, "live_job", lambda sid: object())
    monkeypatch.setattr(gateway, "_agent_of", lambda s: "codex")
    monkeypatch.setattr(agent_caps, "caps", lambda a: {"block": True})
    ask = {"command": "git commit -m x", "reason": "This chat's git level is ASK: a commit needs your OK."}
    picked = (True, "", "")
    assert gateway._git_ask({"id": "s"}, ask) == {"allow": True}
    assert shown[0]["kind"] == "permission" and shown[0]["summary"] == "git commit -m x"
    picked = (False, "", "not yet")
    got = gateway._git_ask({"id": "s"}, ask)
    assert "declined" in got["block"] and "not yet" in got["block"]
    monkeypatch.setattr(agent_caps, "caps", lambda a: {"block": False})
    assert "refused" in gateway._git_ask({"id": "s"}, ask)["block"] and len(shown) == 2


def test_a_command_stated_as_argv_is_read_too():
    gitlevel.put("chat", "s3", "off")
    r = _hook("s3", "/p", ["git", "commit", "-m", "x"])
    assert r.returncode == 2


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


def test_an_agents_allow_listed_env_still_reads_this_bridges_level_file(tmp_path):
    # acp_agents.env_for keeps only an allow-list; without GIT_LEVEL_FILE riding along,
    # an agent's hook read ~/.mystical/git-level.json (a live bridge's OFF on a worktree).
    d = _repo(tmp_path)
    gitlevel.put("chat", "s1", "ask")
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), **pushgate.git_level_env("s1", "/p")}
    assert env["GIT_LEVEL_FILE"] == os.environ["GIT_LEVEL_FILE"]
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


def test_a_blocking_agents_card_answer_stays_for_the_waiting_call(monkeypatch):
    # Codex blocks on a gateway card (_show_card waits, then reads the row). answer_card
    # used to drop the row for every ACP job right after answering, so the waiter read
    # nothing and each answer came back "No answer" (a git ASK card, live).
    import threading
    from bridge import gateway

    class Job(runner.AcpJob):
        def __init__(self, runtime):
            self.runtime, self.id, self.chat_id, self.store_session_id = runtime, "j", 1, "s"
            self.pending, self.events, self.status, self.cwd = [], [], "running", "/"

        def add(self, ev):
            self.events.append(ev)
    from bridge import providers
    monkeypatch.setattr(providers, "driver_of", lambda job: type("D", (), {"card_answered": staticmethod(
        lambda job, text: None)}))
    for runtime, kept in (("acp:codex", True), ("acp:kimi", False)):
        job, rid = Job(runtime), f"gw-{runtime}"
        gateway._cards[rid] = {"done": threading.Event(), "answers": None, "text": None,
                               "on_answer": lambda allow, scope, note: "allow" if allow else "no"}
        gateway.answer_card(job, {"request_id": rid, "kind": "permission"}, None, "allow")
        row = gateway._cards.pop(rid, None)
        assert (row is not None and row["text"] == "allow" and row["done"].is_set()) == kept, runtime
