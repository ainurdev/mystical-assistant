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

  1. A PreToolUse hook on Bash (`--hook`, wired by runner._git_level_hook). It reads
     the level live from the file on every call, so a switch flipped mid-turn holds
     from the agent's next command. It sees the command before it runs: `git commit`,
     `git push`, `gh pr create`... including through `sh -c`, `env`, `cd x &&` and a
     full path to git, and it refuses `--no-verify` and `core.hooksPath` overrides
     outright below PUSH, since those exist to step around layer 2.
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


def hook_answer(level: str, command: str) -> "tuple[str, str] | None":
    """("deny" | "ask", reason) for a Bash command at `level`, or None to let it be."""
    need, dodge = needs(command)
    if dodge and level != "push":
        return "deny", ("Mystical refused this: it steps around git's hooks (--no-verify, -n, or a "
                        "core.hooksPath of its own), and this chat's git level is "
                        f"{level.upper()}. Run it without that.")
    if not need:
        return None
    v = verdict(level, need)
    if v == "allow":
        return None
    if v == "deny":
        return "deny", (f"Mystical refused this {_WORD[need]}: this chat's git level is OFF, so the agent "
                        "doesn't commit or push here. Don't retry it or route around it. Leave the change "
                        "in the working tree and tell the user it's ready; they commit it themselves or "
                        "raise the level from the model menu.")
    return "ask", (f"This chat's git level is {level.upper()}: a {_WORD[need]} needs your OK.")


def _hook(session: str, project: str) -> int:
    """PreToolUse on Bash: deny on stderr with exit 2, ask as Claude's permissionDecision."""
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        return 0
    cmd = str(((payload or {}).get("tool_input") or {}).get("command") or "")
    level, _ = resolve(session or None, project or None)
    got = hook_answer(level, cmd)
    if not got:
        return 0
    kind, why = got
    if kind == "deny":
        print(why, file=sys.stderr)
        return 2
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                                             "permissionDecision": "ask", "permissionDecisionReason": why}}))
    return 0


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
        if argv[:1] == ["--git"] and len(argv) > 1:
            return _git(argv[1])
    except Exception as e:  # noqa: BLE001 - a broken gate says so but never wedges a turn
        print(f"mystical git level: {e!r}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
