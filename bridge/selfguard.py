"""A chat can't kill the app it runs in.

26 Dec 2026: a task chat tidied up its own test servers with
`lsof -ti:5198,5199,8791,8792 | xargs kill`. 8791 is the bridge's landing page, so the
bridge went down with every chat in it. Boot recovery resumed the turn, which ran the
same line again, and after a compaction once more with -9.

refusal(command) is asked by gitlevel's PreToolUse hook before every Bash command. It
gives a reason to refuse when the command would kill the bridge:
  by port   a kill beside a port lookup (lsof, fuser, kill-port, netstat, ss) that names
            a port the bridge listens on, alone or inside a range;
  by pid    a kill that names the bridge's PID, or one of its parents';
  by name   killall with the bridge's process name, or pkill / pgrep where they reach
            the processes above them (always on Linux, only with -a on macOS).
The bridge is found by walking up from this hook process, and its ports are read off
that one PID, so nothing here goes stale and nothing is configured. No bridge above
us: no guard.

Only a kill this machine would run counts: the command is read the way the shell reads
it (quotes, pipes, `sh -c`), and the kill has to stand where a command stands. Words
that only mention one (a commit message, an `ssh host "..."` for another machine) are
let through.

shortcut: like the git level, this is no sandbox. `kill $(cat some.pid)` isn't seen. It
stops the honest mistake, and launchd brings the bridge back from the rest
(claude_telegram_bridge.py: a stop nobody asked for exits non-zero).

Stdlib only: gitlevel.py loads this file by path under -I.
"""

import os
import re
import shlex
import subprocess
import sys

# A word that kills, anywhere in the text: the cheap first look, before anything is parsed.
# `tmux kill-session` and friends aren't it: nothing may follow but a space.
_KILL = re.compile(r"(?<![\w.-])(?:kill|pkill|killall|fuser|fkill)(?![\w-])|kill-?port")
_KILLERS = {"kill", "pkill", "killall", "fuser", "fkill", "kill-port", "killport"}
# What turns a port into the PIDs behind it.
_LOOKUP = re.compile(r"(?<![\w.-])(?:lsof|fuser|netstat|ss|fkill)(?![\w-])|kill-?port")
_LOOKUPS = {"lsof", "fuser", "netstat", "ss", "fkill", "kill-port", "killport"}
# A number standing alone, or a range of two (lsof -i:8000-9000).
_NUM = re.compile(r"(?<![\w.])(\d{1,7})(?:-(\d{1,5}))?(?![\w.])")
# An address the command talks to (curl http://127.0.0.1:8790/x) names a port without
# looking up who holds it: left out of the port check.
_URL = re.compile(r"[a-z][a-z0-9+.-]*://\S+|(?<![@\w.-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?/\S*", re.I)
_SEP = re.compile(r"&&|\|\||[;|&\n()`]")
_PUNCT = set("();<>|&")
_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_KEYWORDS = {"do", "then", "else", "elif", "if", "while", "until", "{", "}", "!"}
_WRAPPERS = {"env", "command", "exec", "nohup", "time", "sudo", "doas", "xargs", "nice", "builtin",
             "timeout", "caffeinate", "npx", "bunx", "pnpx", "pnpm", "yarn", "bun"}
_SHELLS = {"sh", "bash", "zsh", "dash", "fish", "ksh"}
# Tools whose words are said or sent somewhere else, never looked up here: a port number
# in a commit message or in a command for another machine isn't a port of ours.
_ELSEWHERE = {"git", "gh", "echo", "printf", "curl", "wget", "ssh", "scp", "rsync", "docker", "kubectl"}
_BRIDGE = re.compile(r"(?:^|[\s/])claude_telegram_bridge\.py(?:\s|$)")
# config.py's own defaults, for a machine where lsof can't say.
_DEFAULT_PORTS = (("MINIAPP_PORT", 8787), ("DASH_PORT", 8790), ("LANDING_PORT", 8791))


def _look(pid: int) -> "tuple[int, str, str] | None":
    """(parent pid, process name, full command line) of one process."""
    try:
        out = subprocess.run(["ps", "-ww", "-o", "ppid=,ucomm=,command=", "-p", str(pid)],
                             capture_output=True, text=True, timeout=4).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    bits = out.strip().split(None, 2)
    if len(bits) < 3 or not bits[0].isdigit():
        return None
    return int(bits[0]), bits[1], bits[2]


def bridge(pid: "int | None" = None, look=_look) -> "list | None":
    """The bridge above this process and its parents, nearest first, as
    (pid, name, command) rows; None when this isn't running under one."""
    chain, p = [], pid or os.getpid()
    for _ in range(16):
        row = look(p)
        if not row:
            break
        chain.append((p, row[1], row[2]))
        if row[0] <= 1:
            break
        p = row[0]
    for i, (_p, name, cmd) in enumerate(chain):
        # By name as well: a chat's own claude process carries its whole prompt on the
        # command line, and a prompt may mention this file.
        if name.lower().startswith("python") and _BRIDGE.search(cmd):
            return chain[i:]
    return None


def ports(pid: int) -> set:
    """The TCP ports that process listens on."""
    try:
        out = subprocess.run(["lsof", "-nP", "-a", "-p", str(pid), "-iTCP", "-sTCP:LISTEN", "-Fn"],
                             capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        out = ""
    got = {int(m.group(1)) for m in re.finditer(r"^n.*:(\d+)$", out, re.M)}
    if got:
        return got
    out = set()
    for key, default in _DEFAULT_PORTS:
        try:
            out.add(int(os.environ.get(key) or default))
        except ValueError:
            out.add(default)
    return out


def _tool(words: list) -> "tuple[str, list] | None":
    """(tool, its arguments) of one simple command, past `X=1`, `do`, `sudo`, `xargs -r`
    and the like. Behind a wrapper the tool is the kill wherever it stands
    (`xargs -n 1 kill`, `timeout 5 kill`). Assignments ride along behind the arguments:
    `PORT=8791; lsof -ti:$PORT | xargs kill` names its port there."""
    i, wrapped, set_ = 0, False, []
    while i < len(words):
        w = words[i]
        base = os.path.basename(w)
        if _ASSIGN.match(w):
            set_.append(w)
            i += 1
        elif base in _KEYWORDS:
            i += 1
        elif base in _WRAPPERS:
            wrapped, i = True, i + 1
        elif wrapped and w.startswith("-"):
            i += 1                  # the wrapper's own flags
        else:
            break
    rest = words[i:]
    if not rest:
        return ("", set_) if set_ else None
    if wrapped:
        for j, w in enumerate(rest):
            if os.path.basename(w) in _KILLERS or os.path.basename(w) == "pgrep":
                return os.path.basename(w), rest[j + 1:] + set_
    return os.path.basename(rest[0]), rest[1:] + set_


def _rough(command: str) -> list:
    """The commands of a line the shell's own rules can't split (an open quote, a
    heredoc): cut at every separator, quotes or not. Sees too much rather than too little."""
    out = []
    for seg in _SEP.split(command):
        got = _tool(seg.split())
        if got:
            out.append(got)
    return out


def commands(command: str, depth: int = 0) -> list:
    """Every command this line would run here, as (tool, arguments): through pipes,
    `&&`, `$( )`, backticks, and the string handed to `sh -c` or eval."""
    text = command.replace("\\\n", " ").replace("\n", " ; ").replace("`", " ; ")
    try:
        lex = shlex.shlex(text, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        lex.commenters = ""         # a `#` would swallow the lines folded in behind it
        tokens = list(lex)
    except ValueError:
        return _rough(command)
    out, words = [], []
    for tok in tokens + [";"]:
        if tok and set(tok) <= _PUNCT:
            got = _tool(words)
            words = []
            if not got:
                continue
            out.append(got)
            tool, args = got
            if depth < 3 and tool in _SHELLS:
                for j, a in enumerate(args[:-1]):
                    if re.fullmatch(r"-[A-Za-z]*c", a):
                        out += commands(args[j + 1], depth + 1)
                        break
            elif depth < 3 and tool == "eval":
                out += commands(" ".join(args), depth + 1)
        else:
            words.append(tok)
    return out


def _numbers(text: str) -> list:
    return [(int(m.group(1)), int(m.group(2)) if m.group(2) else None) for m in _NUM.finditer(text)]


def _by_name(cmds: list, rows: list, darwin: bool) -> "str | None":
    """The killall / pkill / pgrep among `cmds` that matches a bridge row, as the words
    to quote back; None when there is none."""
    for tool, args in cmds:
        if tool not in ("killall", "pkill", "pgrep"):
            continue
        valued = set("utc") if tool == "killall" else set("uUgGPtsFd")
        flags, names, skip = "", [], False
        for a in args:
            if skip:
                skip = False
            elif a.startswith("--"):
                skip = a in ("--signal", "--pidfile", "--parent", "--uid", "--euid", "--group", "--terminal")
            elif a.startswith("-") and len(a) > 1:
                body = a[1:]
                if body.isdigit() or (len(body) > 2 and body.isupper()):
                    continue        # a signal: -9, -KILL, -TERM
                flags += body
                skip = body[-1] in valued
            else:
                names.append(a)
        if not names:
            continue
        said = " ".join([tool] + args)
        nocase = "I" in flags or "i" in flags
        if tool == "killall":
            for _p, name, _cmd in rows:
                for n in names:
                    if "m" in flags:
                        hit = _matches(n, name, False, nocase)
                    else:
                        hit = n.lower() == name.lower() if nocase else n == name
                    if hit:
                        return said
            continue
        # pkill and pgrep leave out the processes above them on macOS unless told -a; on
        # Linux they leave out only themselves.
        if darwin and "a" not in flags:
            continue
        for _p, name, cmd in rows:
            if _matches(names[0], cmd if "f" in flags else name, "x" in flags, "i" in flags):
                return said
    return None


def _matches(pattern: str, text: str, whole: bool, nocase: bool) -> bool:
    try:
        rx = re.compile(pattern, re.I if nocase else 0)
    except re.error:
        return pattern in text
    return bool(rx.fullmatch(text) if whole else rx.search(text))


def refusal(command: str, find=bridge, ports_of=ports, darwin: "bool | None" = None) -> "str | None":
    """Why this Bash command is refused, or None to let it be."""
    if not command or not _KILL.search(command):
        return None
    cmds = commands(command)
    kills = [(t, a) for t, a in cmds if t in _KILLERS]
    if not kills:
        return None                 # the word is there, but nothing here runs it
    rows = find()
    if not rows:
        return None
    darwin = sys.platform == "darwin" if darwin is None else darwin
    mine = {p for p, _n, _c in rows if p > 1}
    tail = ("Mystical is the app this chat runs in: killing it stops every chat on this machine. "
            "Stop only the processes you started, by their own PID, and don't retry this another way.")
    # By port: a lookup beside the kill, as a command of its own or inside the kill's
    # arguments (kill "$(lsof -ti:8791)"), and one of our ports among the numbers.
    if any(t in _LOOKUPS for t, _a in cmds) or any(_LOOKUP.search(" ".join(a)) for _t, a in kills):
        held = ports_of(rows[0][0])
        for tool, args in cmds:
            if tool in _ELSEWHERE:
                continue
            for a, b in _numbers(_URL.sub(" ", " ".join(args))):
                hit = sorted(p for p in held if (a <= p <= b if b else p == a))
                if hit:
                    taken = ", ".join(str(p) for p in sorted(held))
                    return (f"Mystical refused this: port {hit[0]} is Mystical's own, so killing whatever "
                            f"listens there kills Mystical. {tail} Leave port {hit[0]} out, and keep your "
                            f"own servers off Mystical's ports ({taken}).")
    for tool, args in kills:
        if tool != "kill":
            continue
        for a in args:
            m = re.fullmatch(r"-?(\d+)", a)
            if m and int(m.group(1)) in mine:
                return f"Mystical refused this: PID {m.group(1)} is Mystical itself. {tail}"
    said = _by_name(cmds, rows, darwin)
    if said:
        return (f"Mystical refused this: `{said[:120]}` also matches Mystical's own process. {tail} "
                "Use the PID of the process you mean, or a pattern only it matches.")
    return None


def main(argv) -> int:
    """`selfguard.py <command>`: say what a command would be told, for a look by hand."""
    why = refusal(" ".join(argv))
    print(why or "let through")
    return 2 if why else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
