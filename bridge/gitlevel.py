"""Whether an agent may commit or push: a level per machine, project and chat.

Four levels, each a step up from the last:
  off     the agent can't commit or push. Refused, no card.
  ask     either one puts an Allow/Deny card in front of you first (Claude's own
          permission prompt, which Mystical draws as a card in the chat and on Telegram).
  commit  commits go through; a push asks.
  push    both go through.
Only commits and pushes are held. Switching and making branches, worktrees, fetch,
pull and stash are never gated: an agent that can't change branch can't do the work.
The nearest level that says anything wins: the chat's, else its project's, else the
machine's, else DEFAULT. You, by hand, are never held: the dashboard's commit and push
buttons and your own terminal don't pass through any of this.

Why a level and not a line in CLAUDE.md: a line is a request the model can forget or
reason its way past, and "some projects yes, some no, some depending on the day" is
no line anyone can write once. The level is enforced where the work actually happens,
in layers, each catching what the one before can't see:

  1. A PreToolUse hook on Bash (`--hook`, wired by runner._git_level_hook; Codex runs
     `--hook-env`, the same check with the chat from its env: bridge/codex_hooks.py). It reads
     the level live from the file on every call, so a switch flipped mid-turn holds
     from the agent's next command. It sees the command before it runs: `git commit`,
     `git push`, `gh pr create`... including through `sh -c`, `env`, `cd x &&` and a
     full path to git, and it refuses `--no-verify` and `core.hooksPath` overrides
     outright below PUSH, since those exist to step around layer 2. A commit or push
     the level grants it answers "allow", so Claude puts up no card of its own as
     well, when nothing else in the command needs one (granted()): a level of PUSH
     that still asked for every `gh pr create` would be a level in name only.
  2. Git's own hooks (`--git`, through bridge/pushgate.py's per-process hooksPath):
     on OFF, pre-commit, pre-merge-commit and pre-push refuse. This is what catches a
     commit from a script, a Makefile, or an agent with no hooks at all (ACP). ASK and
     COMMIT can't be told apart from an approved command here (the card's answer never
     reaches git), so this layer holds OFF only.
  3. The system prompt says the level exists and is enforced (runner._GIT_LEVEL_NOTE),
     so the model doesn't try and then fight the refusal.

shortcut: none of this is a sandbox. The agent runs as you, with your SSH keys; one
set on getting around it (unsetting the env, calling ssh by hand, the GitHub API with
your token) can. Taking push credentials out of a run's environment below PUSH would
close that, at the price of everything else in the chat that needs SSH.

Stdlib only, nothing from bridge/: the hooks run this file as a script under -I.
The one thing beside the level this hook checks is bridge/selfguard.py (loaded by
path, stdlib only too): a command that would kill the bridge itself is refused.
Levels live in one JSON file (GIT_LEVEL_FILE, else ~/.mystical/git-level.json) that
the bridge writes and every hook reads; chats are keyed by the bridge's session id.
"""

import json
import os
import re
import shlex
import sys
import threading

LEVELS = ("off", "ask", "commit", "push")
DEFAULT = "ask"
SCOPES = ("machine", "project", "chat")
_lock = threading.Lock()

# git subcommands that write commits. The level holds commits and pushes, nothing else:
# switching and making branches, worktrees, fetch, stash and pull are the agent's to do.
# Not pull: one that fast-forwards writes no commit of its own, and one that would make a
# merge commit is still held at OFF by layer 2 (pre-merge-commit). `rebase` writes
# commits, so it's here; `reset` is a history edit CLAUDE.md already forbids.
_COMMITS = {"commit", "merge", "cherry-pick", "revert", "am", "rebase"}
_SEP = re.compile(r"&&|\|\||[;|&\n()]")
_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_SHELLS = {"sh", "bash", "zsh", "dash", "fish"}
_WRAPPERS = {"env", "command", "exec", "nohup", "time", "sudo", "xargs", "nice"}


def _file() -> str:
    return os.path.expanduser(os.environ.get("GIT_LEVEL_FILE") or "~/.mystical/git-level.json")


def load() -> dict:
    try:
        with open(_file(), encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    d = d if isinstance(d, dict) else {}
    return {"machine": d.get("machine") if d.get("machine") in LEVELS else None,
            "projects": {k: v for k, v in (d.get("projects") or {}).items() if v in LEVELS},
            "chats": {k: v for k, v in (d.get("chats") or {}).items() if v in LEVELS}}


def resolve(session: "str | None", project: "str | None", d: "dict | None" = None) -> "tuple[str, str]":
    """(level, where it came from: chat | project | machine | default)."""
    d = d if d is not None else load()
    if session and session in d["chats"]:
        return d["chats"][session], "chat"
    if project and project in d["projects"]:
        return d["projects"][project], "project"
    if d["machine"]:
        return d["machine"], "machine"
    return DEFAULT, "default"


def state(session: "str | None", project: "str | None") -> dict:
    """What the switch shows: the level in force, where from, and each scope's own pick."""
    d = load()
    level, source = resolve(session, project, d)
    return {"level": level, "source": source, "levels": list(LEVELS), "default": DEFAULT,
            "machine": d["machine"], "project": d["projects"].get(project or ""),
            "chat": d["chats"].get(session or "")}


def put(scope: str, key: "str | None", level: "str | None") -> dict:
    """Set one scope's pick; None clears it, so the next scope up decides. Raises
    ValueError with a line worth showing."""
    if scope not in SCOPES:
        raise ValueError(f"scope must be one of {', '.join(SCOPES)}")
    if level is not None and level not in LEVELS:
        raise ValueError(f"level must be one of {', '.join(LEVELS)}")
    if scope != "machine" and not (isinstance(key, str) and key and len(key) <= 512):
        raise ValueError(f"a {scope} level needs its key")
    with _lock:
        d = load()
        if scope == "machine":
            d["machine"] = level
        else:
            m = d["projects" if scope == "project" else "chats"]
            if level is None:
                m.pop(key, None)
            else:
                m[key] = level
        path = _file()
        os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, indent=1)
        os.replace(tmp, path)
        return d


def verdict(level: str, need: str) -> str:
    """"allow", "ask" or "deny" for an action needing `need` ("commit" or "push")."""
    if level == "push" or (level == "commit" and need == "commit"):
        return "allow"
    return "deny" if level == "off" else "ask"


def needs(command: str, depth: int = 0) -> "tuple[str | None, bool]":
    """(the most this Bash command needs: "push", "commit" or None, whether it steps
    around git's hooks: --no-verify, -n on commit, a core.hooksPath of its own).

    shortcut: splits on shell separators before quoting, like taskcheck.push_dir, and
    looks one level into `sh -c "..."`. `$(...)`, eval and a script file aren't read:
    layer 2 (git's hooks) is what holds those."""
    need, dodge = None, False

    def up(n):
        nonlocal need
        if n == "push" or need is None:
            need = n

    for seg in _SEP.split(command or ""):
        try:
            toks = shlex.split(seg)
        except ValueError:
            toks = seg.split()
        while toks and (_ASSIGN.match(toks[0]) or os.path.basename(toks[0]) in _WRAPPERS
                        or (toks[0].startswith("-") and len(toks) > 1)):
            toks = toks[1:]
        if not toks:
            continue
        exe = os.path.basename(toks[0])
        if exe in _SHELLS and "-c" in toks[1:] and depth < 2:
            i = toks.index("-c")
            if i + 1 < len(toks):
                n, dg = needs(toks[i + 1], depth + 1)
                if n:
                    up(n)
                dodge = dodge or dg
            continue
        if exe == "gh":
            if toks[1:3] in (["pr", "create"], ["pr", "merge"], ["repo", "sync"], ["release", "create"]):
                up("push")
            continue
        if exe != "git":
            continue
        i = 1
        while i < len(toks) and toks[i].startswith("-"):
            if toks[i] in ("-C", "-c", "--git-dir", "--work-tree") and i + 1 < len(toks):
                if toks[i] == "-c" and toks[i + 1].lower().startswith("core.hookspath"):
                    dodge = True
                i += 1
            elif toks[i].lower().startswith(("-ccore.hookspath", "--config-env")):
                dodge = True
            i += 1
        sub, rest = (toks[i] if i < len(toks) else ""), toks[i + 1:]
        if sub == "push":
            up("push")
        elif sub in _COMMITS:
            up("commit")
        elif sub == "config" and any(a.lower() == "core.hookspath" for a in rest):
            dodge = True
        if sub in ("push", "commit", "merge", "am", "cherry-pick", "revert", "rebase", "pull") and (
                "--no-verify" in rest or (sub == "commit" and any(re.fullmatch(r"-[a-zA-Z]*n[a-zA-Z]*", a) for a in rest))):
            dodge = True
    return need, dodge


_WORD = {"commit": "commit", "push": "push"}

# What a command the level grants may hold besides its commit or push, for the level to
# answer Claude's permission prompt itself (granted() below). Read-only or the gated act:
# nothing that deletes, rewrites or runs arbitrary code. Not `git checkout`/`reset`/
# `clean`/`branch -D` (they can discard work), not `gh api` (any call at all).
_SAFE_GIT = {"push", "commit", "add", "status", "log", "diff", "show", "fetch", "pull",
             "switch", "rev-parse", "merge", "remote", "branch", "ls-remote", "rev-list",
             "describe", "tag"}
# per subcommand, the flags that can lose work or rewrite history
_GIT_DANGER = {"commit": {"--amend"}, "switch": {"-C", "--force-create", "-f", "--force", "--discard-changes"},
               "push": {"-f", "--force", "--delete", "-d", "--mirror", "--prune"}}
_SAFE_GH = {("pr", "create"), ("pr", "merge"), ("pr", "view"), ("pr", "list"), ("pr", "checks"),
            ("pr", "status"), ("pr", "diff"), ("run", "view"), ("run", "list"), ("run", "watch"),
            ("repo", "view"), ("auth", "token"), ("auth", "status"), ("release", "view"),
            ("release", "list"), ("issue", "view"), ("issue", "list")}
_SAFE_TOOLS = {"cd", "pushd", "popd", "tail", "head", "grep", "cat", "wc", "jq", "echo",
               "true", "sleep", "pwd", "sort", "uniq", "cut", "tr", "printf"}
_SAFE_VARS = {"GH_TOKEN", "GITHUB_TOKEN", "GH_REPO", "GH_HOST", "GH_PROMPT_DISABLED", "GH_PAGER",
              "PAGER", "GIT_PAGER", "NO_COLOR", "CI"}
_BENIGN_WRAP = {"command", "time", "nice", "nohup", "env"}
_FD_DUP = re.compile(r"\d*>&\d+|\d*>\s*/dev/null")


def granted(command: str) -> bool:
    """Whether every part of this command is either the commit/push the level grants or
    harmless: cd, git and gh reads, tail and the like. Only then does the hook answer
    Claude's permission prompt with "allow" (hook_answer), so a level that says PUSH means
    no card for `git push` or `gh pr create`, while a `rm` or a script chained on behind
    one still gets Claude's own card.

    shortcut: conservative by construction. A pipe into anything off the list, a write
    redirect, a backtick, `sh -c`, xargs or eval, a `git -c`, or an env var off
    _SAFE_VARS, and it is not granted: Claude asks as before. `$(...)` is read as its own
    segments (_SEP splits on parens), so `GH_TOKEN=$(gh auth token -u x) gh pr create`
    is granted, and `$(rm x)` is not."""
    cmd = _FD_DUP.sub(" ", command or "")
    if "`" in cmd or ">" in cmd or "<" in cmd:
        return False
    for seg in _SEP.split(cmd):
        try:
            toks = shlex.split(seg)
        except ValueError:
            return False
        if toks[:1] == ["export"]:
            toks = toks[1:]          # `export GH_TOKEN=$(...)`: the same assignments, kept
            if not toks or not all(_ASSIGN.match(t) for t in toks):
                return False
        while toks and (_ASSIGN.match(toks[0]) or toks[0] in _BENIGN_WRAP):
            if _ASSIGN.match(toks[0]) and toks[0].split("=", 1)[0] not in _SAFE_VARS:
                return False
            toks = toks[1:]
        if not toks or toks == ["$"]:
            continue
        exe = os.path.basename(toks[0])
        if exe in _SAFE_TOOLS:
            if exe in ("tail", "head") and any(a in ("-f", "-F", "--follow") for a in toks[1:]):
                return False
            continue
        if exe == "gh":
            if tuple(toks[1:3]) not in _SAFE_GH:
                return False
            continue
        if exe != "git":
            return False
        i = 1
        while i < len(toks) and toks[i].startswith("-"):
            if toks[i] == "-c" or toks[i].startswith("-c") or toks[i].startswith("--config"):
                return False        # a config of its own: an alias, a hook path, an editor
            if toks[i] in ("-C", "--git-dir", "--work-tree"):
                i += 1
            i += 1
        sub = toks[i] if i < len(toks) else ""
        args = toks[i + 1:]
        if sub not in _SAFE_GIT or any(a in _GIT_DANGER.get(sub, ()) for a in args):
            return False
        if sub == "push" and any(a.startswith(("--force", "+", ":")) for a in args):
            return False            # a force push or a delete, however it's spelled
        if sub == "remote" and args and args[0] not in ("-v", "get-url", "show"):
            return False
        if sub in ("tag", "branch") and not all(
                a.startswith("--list") or a in ("-l", "-a", "-r", "-v", "-vv", "--show-current")
                for a in args):
            return False            # listing only: making or moving one isn't the level's to grant
    return True


def hook_answer(level: str, command: str) -> "tuple[str, str] | None":
    """("deny" | "ask" | "allow", reason) for a Bash command at `level`, or None to let it
    be (Claude's own permission rules decide)."""
    need, dodge = needs(command)
    if dodge and level != "push":
        return "deny", ("Mystical refused this: it steps around git's hooks (--no-verify, -n, or a "
                        "core.hooksPath of its own), and this chat's git level is "
                        f"{level.upper()}. Run it without that.")
    if not need:
        return None
    v = verdict(level, need)
    if v == "allow":
        # The level is the user's yes to this commit or push: say so to Claude, so it
        # doesn't put up its own card for it as well. Only for a command with nothing
        # else in it worth a card (granted); otherwise Claude's own rules decide.
        if granted(command):
            return "allow", f"This chat's git level is {level.upper()}: a {_WORD[need]} goes through."
        return None
    if v == "deny":
        return "deny", (f"Mystical refused this {_WORD[need]}: this chat's git level is OFF, so the agent "
                        "doesn't commit or push here. Don't retry it or route around it. Leave the change "
                        "in the working tree and tell the user it's ready; they commit it themselves or "
                        "raise the level from the model menu.")
    return "ask", (f"This chat's git level is {level.upper()}: a {_WORD[need]} needs your OK.")


def _self_guard(cmd: str) -> "str | None":
    """bridge/selfguard.py's answer for this command. It sits beside this file and
    is loaded by path, since -I leaves the script's folder off sys.path. A guard that
    can't load or breaks never holds a command."""
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "mystical_selfguard", os.path.join(os.path.dirname(os.path.abspath(__file__)), "selfguard.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod.refusal(cmd)
    except Exception:  # noqa: BLE001
        return None


def _hook(session: str, project: str) -> int:
    """PreToolUse on Bash: deny on stderr with exit 2, ask as Claude's permissionDecision
    (or, with MYSTICAL_GIT_ASK=card, a Mystical card this hook waits on)."""
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        return 0
    cmd = ((payload or {}).get("tool_input") or {}).get("command") or ""
    if isinstance(cmd, list):       # Codex may state a command as its argv
        cmd = shlex.join(str(c) for c in cmd)
    cmd = str(cmd)
    # Before the level: a kill aimed at the bridge itself, by port, PID or name.
    why = _self_guard(cmd)
    if why:
        print(why, file=sys.stderr)
        return 2
    level, _ = resolve(session or None, project or None)
    got = hook_answer(level, cmd)
    if not got:
        return 0
    kind, why = got
    if kind != "deny" and os.environ.get("MYSTICAL_GIT_ASK") == "card":
        if kind == "allow":
            return 0          # an agent that reads only a deny: nothing to say
        kind, why = _card(cmd, why, str((payload or {}).get("cwd") or ""))
        if kind == "allow":
            return 0
    if kind == "deny":
        print(why, file=sys.stderr)
        return 2
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                                             "permissionDecision": kind, "permissionDecisionReason": why}}))
    return 0


CARD_WAIT = 3500   # under the hook's own timeout (codex_hooks.GIT_CHECK_TIMEOUT)


def _card(cmd: str, why: str, cwd: str = "") -> "tuple[str, str]":
    """ASK for an agent whose hooks can't answer "ask" (Codex refuses that decision and
    runs the command as if no hook spoke): the bridge shows an Allow/Deny card and this
    hook waits for it (gateway.hook's git_ask), as a blocking gateway tool does. No
    gateway reachable, or no answer: refused, since ASK must never turn into a yes."""
    tok, url = os.environ.get("MYSTICAL_HOOK_TOKEN"), os.environ.get("MYSTICAL_HOOK_URL")
    no = (f"Mystical refused this: {why} It couldn't show the card here, so leave the change in the "
          "working tree and tell the user it's ready; they commit it themselves or raise the level.")
    if not tok or not url:
        return "deny", no
    import urllib.error
    import urllib.request
    req = urllib.request.Request(url, method="POST", data=json.dumps(
        {"event": "PreToolUse", "git_ask": {"command": cmd, "reason": why, "cwd": cwd}}).encode(),
        headers={"Content-Type": "application/json", "X-Gateway-Token": tok})
    try:
        with urllib.request.urlopen(req, timeout=CARD_WAIT) as r:
            ans = json.load(r)
    except (urllib.error.URLError, OSError, ValueError):
        return "deny", no
    if ans.get("allow") is True:
        return "allow", ""
    return "deny", str(ans.get("block") or no)


def _git(hook: str) -> int:
    """A git hook (pre-commit, pre-merge-commit, pre-push): OFF refuses."""
    session, project = os.environ.get("MYSTICAL_GIT_SESSION"), os.environ.get("MYSTICAL_GIT_PROJECT")
    if not session and not project:
        return 0
    level, _ = resolve(session, project)
    if level != "off":
        return 0
    what = "push" if hook == "pre-push" else "commit"
    print(f"mystical: this chat's git level is OFF, so the agent doesn't {what} here "
          "(raise it from the model menu)", file=sys.stderr)
    return 1


def main(argv) -> int:
    try:
        if argv[:1] == ["--hook"]:
            return _hook(*(argv[1:3] + ["", ""])[:2])
        if argv[:1] == ["--hook-env"]:
            # The same check, with the chat from the env pushgate.git_level_env sets: a
            # hook whose command never changes, so Codex's trust in it holds (its trust is
            # per command hash: bridge/codex_hooks.py).
            if not (os.environ.get("MYSTICAL_GIT_SESSION") or os.environ.get("MYSTICAL_GIT_PROJECT")):
                return 0
            return _hook(os.environ.get("MYSTICAL_GIT_SESSION") or "", os.environ.get("MYSTICAL_GIT_PROJECT") or "")
        if argv[:1] == ["--git"] and len(argv) > 1:
            return _git(argv[1])
    except Exception as e:  # noqa: BLE001 - a broken gate says so but never wedges a turn
        print(f"mystical git level: {e!r}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
