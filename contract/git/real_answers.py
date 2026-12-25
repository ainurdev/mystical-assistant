"""What the bridge's own Git routes answer, with nothing behind them that could do anything.

    python3 -B contract/git/real_answers.py [a checkout, default this one]       compare
    python3 -B contract/git/real_answers.py [a checkout] --write                 record

The sibling of contract/real_answers.py, for the routes behind shared/git. The node port's
gate, the dashboard's routes, their choice of a folder and git.py's own reading of git's
output are the real ones. Git and gh are not: `git` and `gh` below play them, from fixed
text. Starting any program raises, and so does a connection. So no repository, remote or
account is touched, not even an invented one. `ran` in each answer lists the commands the
bridge wanted to run that change something, and in which folder: that is what shows where a
write would have landed.

Also not real: the signature (the phone is let in by hand), the matching of moved files
(_moves reads blobs), the model behind a commit message, and Telegram.
"""

import json
import os
import re
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-git-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "no-programs"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"), GIT_LEVEL_FILE=os.path.join(home, "git-level.json"))
os.makedirs(os.path.join(home, "state"))


def _nothing(*a, **_k):
    raise OSError(f"this check starts nothing and goes nowhere: {a[:1]}")


socket.socket.connect = socket.socket.connect_ex = _nothing
socket.create_connection = socket.getaddrinfo = _nothing


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


# Two plain folders that look like a checkout and its worktree. No git made them.
shop = os.path.join(base, "shop")
tree = os.path.join(base, ".worktrees", "shop", "fix-rounding")
put(os.path.join(shop, ".git", "HEAD"), "ref: refs/heads/main\n")
put(os.path.join(tree, ".git"), f"gitdir: {shop}/.git/worktrees/fix-rounding\n")
put(os.path.join(tree, "notes.txt"), "one\ntwo\n")
put(os.path.join(tree, "src", "round.ts"), "x\n")
os.symlink("src/round.ts", os.path.join(tree, "link.ts"))
sys.path.insert(0, root)

from bridge import config, git as g, github, node_peer, node_trust, prstatus, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

subprocess.run = subprocess.Popen = subprocess.check_output = subprocess.call = _nothing
store.init()
CHAT = config.DASH_CHAT_ID
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "work", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

# ── git, played ─────────────────────────────────────────────────────────────
C1, C2, C3 = "a1" * 20, "b2" * 20, "c3" * 20
WHEN = "1798189200"
MOVED = "src/rules/cents.ts"
gone_tree = False
script = {}           # first word -> (rc, out, err), for a write that goes wrong
ran = []
READS = {"rev-parse", "status", "diff", "worktree", "for-each-ref", "log", "show", "rev-list", "merge-base", "remote", "ls-files", "merge-tree", "name-rev", "symbolic-ref", "cat-file"}
STATE = {
    tree: "\n".join([
        "# branch.oid " + C2, "# branch.head fix/rounding", "# branch.upstream origin/fix/rounding", "# branch.ab +1 -2",
        "1 M. N... 100644 100644 100644 1 2 src/basket.ts", "1 MM N... 100644 100644 100644 1 2 src/round.ts",
        "1 .D N... 100644 100644 000000 1 1 src/cents.ts", "? notes.txt", "? " + MOVED]) + "\n",
    shop: "# branch.oid " + C1 + "\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n"}
FMT = {C1: ("Start", ""), C2: ("fix: round once", C1)}


def git(cwd, *a, timeout=8, env=None, errors=None):
    a = list(a)
    while a and a[0] in ("--no-optional-locks", "-c", "--literal-pathspecs"):
        a = a[2:] if a[0] == "-c" else a[1:]
    cmd, rest = a[0], a[1:]
    there = cwd == tree
    if cmd == "branch" and rest[0].startswith("--merged"):
        return 0, "main\n", ""
    if cmd not in READS:
        ran.append({"in": cwd, "git": a})
        return script.pop(cmd, (0, {"commit": "[fix/rounding d4d4d4d] words\n 1 file changed\n", "push": "To origin\n"}.get(cmd, ""), ""))
    line = " ".join(a)
    if line == "rev-parse --is-inside-work-tree":
        return 0, "true\n", ""
    if line == "rev-parse --git-common-dir":
        return 0, os.path.join(shop, ".git") + "\n", ""
    if line == "rev-parse --abbrev-ref HEAD":
        return 0, ("fix/rounding" if there else "main") + "\n", ""
    if line == "rev-parse --abbrev-ref origin/HEAD":
        return 0, "origin/main\n", ""
    if cmd == "rev-parse":
        return 0, C2 + "\n", ""
    if cmd == "status":
        return 0, STATE[cwd], ""
    if cmd == "worktree":
        out = f"worktree {shop}\nHEAD {C1}\nbranch refs/heads/main\n\n"
        return 0, out + ("" if gone_tree else f"worktree {tree}\nHEAD {C2}\nbranch refs/heads/fix/rounding\n\n"), ""
    if cmd == "for-each-ref":
        if "%(refname:short) %(objectname)" in line:
            return 0, f"origin/main {C1}\norigin/fix/rounding {C1}\n", ""
        if "%(committerdate:unix)" in line:
            return 0, f"fix/rounding\t{WHEN}\torigin/fix/rounding\tahead 1, behind 2\t{C2}\tfix: round once\nmain\t{WHEN}\torigin/main\t\t{C1}\tStart\n", ""
        return 0, "fix/rounding\nmain\n", ""
    if cmd == "log":
        if "%H" in line and "--all" in line:
            return 0, f"{C2}\x1f{C1}\x1fSample\x1f{WHEN}\x1fHEAD -> fix/rounding\x1ffix: round once\n{C1}\x1f\x1fSample\x1f{WHEN}\x1forigin/main, main\x1fStart\n", ""
        if "HEAD..@{u}" in line:
            return 0, f"c3c3c3c\t{WHEN}\tTidy the readme\n", ""
        return (0, f"b2b2b2b\t{WHEN}\tfix: round once\n", "") if there and "..HEAD" in line else (0, "", "")
    if cmd == "show":
        if "-s" in a:
            return 0, "\x1f".join([C2, C1, "Sample", "sample@example.com", WHEN, "Sample", WHEN, "HEAD -> fix/rounding", "fix: round once", "Only at the end.\n"]) + "\n", ""
        if "--name-status" in a:
            return 0, "M\0src/round.ts\0", ""
        if "--numstat" in a:
            return 0, "1\t1\tsrc/round.ts\0", ""
        return 0, "diff --git a/src/round.ts b/src/round.ts\n--- a/src/round.ts\n+++ b/src/round.ts\n@@ -1 +1 @@\n-a\n+b\n", ""
    if cmd == "diff":
        if "--numstat" in a:
            return 0, ("2\t0\tsrc/basket.ts\0" + "1\t1\tsrc/round.ts\0" if "--cached" in a else "3\t0\tsrc/round.ts\0" + "0\t4\tsrc/cents.ts\0") if there else "", ""
        if "--name-only" in a:
            return 0, "", ""
        if "--cached" in a:
            return (1 if there else 0), "", ""
        path = a[-1]
        return 0, f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-a\n+b\n", ""
    if cmd == "rev-list":
        if "--parents" in a:
            return 0, f"{C2} {C1}\n", ""
        return 0, ("0\t1\n" if "--left-right" in a else "1\n"), ""
    if cmd == "merge-tree":
        return 1, "tree\0src/round.ts\0", ""
    if cmd == "ls-files":
        return 0, "\0".join(p for p in a[a.index("--") + 1:] if p != "notes.txt") + ("\0" if "-z" in a else "\n"), ""
    if cmd == "remote":
        return 0, "git@github.com:example/shop.git\n", ""
    if cmd == "merge-base":
        return 0, C1 + "\n", ""
    return 1, "", ""


g._run = git
g._moves = lambda cwd, entries: {MOVED: {"old": "src/cents.ts", "add": 1, "del": 0}} if cwd == tree else {}
g._moved_diff = lambda cwd, old, new: f"diff --git a/{old} b/{new}\nrename from {old}\nrename to {new}\n"
PR = {"number": 12, "title": "Round once", "state": "OPEN", "url": "https://github.com/example/shop/pull/12", "baseRefName": "main", "headRefName": "fix/rounding", "headRefOid": C2,
      "additions": 3, "deletions": 1, "mergeable": "MERGEABLE", "reviewDecision": "CHANGES_REQUESTED",
      "statusCheckRollup": [{"name": "test", "workflowName": "CI", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://ci.example.com/1", "startedAt": "2026-12-25T08:00:00Z", "completedAt": "2026-12-25T08:01:00Z"},
                            {"name": "lint", "workflowName": "CI", "status": "COMPLETED", "conclusion": "SUCCESS", "startedAt": "2026-12-25T08:00:00Z", "completedAt": "2026-12-25T08:01:00Z"}],
      "latestReviews": [{"author": {"login": "sample"}, "authorAssociation": "MEMBER", "state": "CHANGES_REQUESTED", "submittedAt": "2026-12-25T08:02:00Z", "body": "Round at the end."}]}
has_pr = False
gh_made = (0, "https://github.com/example/shop/pull/12\n", "")


def gh(*a, cwd=None, timeout=15):
    if a[0] == "git":
        where, a = a[2], a[3:]
        if a[0] == "remote":
            return 0, "git@github.com:example/shop.git\n", ""
        ran.append({"in": where, "git": list(a)})
        return script.pop("pr push", (0, "", ""))
    if a[1:3] == ("pr", "create"):
        ran.append({"in": "github", "gh": list(a[1:])})
        return gh_made
    if a[1:3] == ("issue", "list"):
        return 0, json.dumps([{"number": 7, "title": "Totals are off by a cent", "url": "https://github.com/example/shop/issues/7", "updatedAt": "2026-12-24T08:00:00Z", "labels": [{"name": "bug", "color": "d73a4a"}], "body": "Buy three."}]), ""
    if a[1:3] == ("pr", "view"):
        return (0, json.dumps(PR), "") if has_pr else (1, "", "no pull requests found")
    return (0, "2\n", "") if a[1] == "api" and "--jq" in a else (1, "", "")


github._run = gh
prstatus._gh = lambda *a, timeout=20: gh("gh", *a)
prstatus._pings = lambda *a, **k: []
runner.run_blocking = lambda chat, prompt, **k: ("```\nfix: round once\n```", None, 0, False)


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
    u = urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


log = []


def ask(name, method, sub, body=None, level="work"):
    peer["level"] = level
    box = {}
    ran.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box, **({"ran": json.loads(json.dumps(ran))} if ran else {})})
    return box.get("body")


KEY = "/.worktrees/shop/fix-rounding"
Q = "?project=%2F.worktrees%2Fshop%2Ffix-rounding"
P = {"project": KEY}

ask("Git at run", "GET", "git/worktrees?project=%2Fshop", None, "run")
ask("a write at run", "POST", "git/push", P, "run")
ask("the checkouts", "GET", "git/worktrees?project=%2Fshop")
ask("the state", "GET", "git" + Q)
ask("the ledger", "GET", "git/ledger" + Q)
ask("what comes in", "GET", "git/incoming" + Q)
ask("a file's diff", "GET", "git/diff" + Q + "&path=src%2Fround.ts")
ask("a link's diff", "GET", "git/diff" + Q + "&path=link.ts")
ask("the history", "GET", "git/log" + Q + "&limit=60")
ask("a commit", "GET", "git/show" + Q + "&sha=b2b2b2b2b2&info=1")
ask("a commit that isn't there", "GET", "git/show" + Q + "&sha=nothex&info=1")
ask("a file in a commit", "GET", "git/show" + Q + "&sha=b2b2b2b2b2&path=src%2Fround.ts")
ask("the branches", "GET", "git/branchstatus?project=%2Fshop")

ask("stage", "POST", "git/op", {**P, "op": "stage", "paths": ["notes.txt"]})
ask("unstage", "POST", "git/op", {**P, "op": "unstage", "paths": ["src/basket.ts"]})
ask("discard a tracked file", "POST", "git/op", {**P, "op": "discard", "paths": ["src/round.ts"]})
ask("discard a link", "POST", "git/op", {**P, "op": "discard", "paths": ["link.ts"]})
assert log[-1]["ran"][0]["git"][-1] == "src/round.ts", "the file behind the link would go, not the link"
ask("discard a new file", "POST", "git/op", {**P, "op": "discard", "paths": ["notes.txt"]})
assert not os.path.exists(os.path.join(tree, "notes.txt")), "a new file is deleted"
put(os.path.join(tree, "notes.txt"), "one\ntwo\n")
ask("an unknown op", "POST", "git/op", {**P, "op": "burn", "paths": ["notes.txt"]})
ask("commit what is staged", "POST", "git/commit", {**P, "message": "fix: round once"})
ask("commit files", "POST", "git/commit", {**P, "message": "fix: round once", "paths": ["src/round.ts"]})
ask("commit without a message", "POST", "git/commit", {**P, "message": " "})
# What the phone looked at, sent along: every name a guess, and none of them read.
ask("a commit that says what it was reviewed on", "POST", "git/commit", {**P, "message": "fix: round once", "expect": {"branch": "other", "head": "0" * 40, "staged": []}, "head": "0" * 40, "sha": "0" * 40, "mark": "x"})
assert log[-1]["ran"], "it ran all the same"
ask("a push that says what it was reviewed on", "POST", "git/push", {**P, "head": "0" * 40, "sha": "0" * 40, "ref": "refs/heads/other", "expect": {"branch": "other"}})
assert log[-1]["ran"][0]["git"] == ["push"], "and names no branch"
from bridge import gitlevel  # noqa: E402
gitlevel.put("machine", None, "off")
ask("a commit while the agent's level is off", "POST", "git/commit", {**P, "message": "fix: round once"})
ask("a push while the agent's level is off", "POST", "git/push", P)
assert log[-1]["ran"] and log[-2]["ran"], "the level holds the agent, not this route"
gitlevel.put("machine", None, None)
script["commit"] = (124, "", "git timed out")
ask("a commit that took too long", "POST", "git/commit", {**P, "message": "fix: round once"})
script["commit"] = (1, "", "the hook said no\n")
ask("a commit a hook refused", "POST", "git/commit", {**P, "message": "fix: round once"})
ask("a drafted message", "POST", "git/commit-message", {**P, "paths": ["src/round.ts"]})
from bridge import aifeatures  # noqa: E402
was, aifeatures.enabled = aifeatures.enabled, lambda key: False
ask("a drafted message, switched off", "POST", "git/commit-message", {**P, "paths": ["src/round.ts"]})
aifeatures.enabled = was
ask("push", "POST", "git/push", P)
script["push"] = (1, "", "! [rejected] fix/rounding -> fix/rounding (fetch first)\n")
ask("a push the remote refused", "POST", "git/push", P)
ask("fetch", "POST", "git/fetch", P)
ask("pull", "POST", "git/pull", P)
ask("a merge that would clash", "POST", "git/merge-upstream", P)
ask("the base merged in", "POST", "git/update-base", {**P, "base": "main"})
ask("undo", "POST", "git/undo-commit", P)

ask("no pull request", "GET", "github/pr/status?project=%2Fshop&branch=fix%2Frounding&force=1")
ask("open a pull request", "POST", "github/pr", {**P, "head": "fix/rounding", "base": "main", "title": "Round once", "body": "Totals."})
gh_made = (1, "", "GraphQL: something went wrong\n")
ask("a pull request GitHub refused", "POST", "github/pr", {**P, "head": "fix/rounding", "base": "main", "title": "Round once", "body": ""})
has_pr = True
prstatus._cache.clear()
ask("the pull request", "GET", "github/pr/status?project=%2Fshop&branch=fix%2Frounding&force=1")
ask("the issues", "GET", "github/issues?project=%2Fshop")

ask("the agent's level at work", "GET", "git-level?project=%2Fshop")
ask("the agent's level", "GET", "git-level?project=%2Fshop", None, "admin")
sid = store.create_session(CHAT, "/shop", origin=f"node:{PHONE}", cwd=tree)
sid = sid["id"]
ask("where a chat works", "GET", f"git/inspect?session={sid}&summary=1")
ask("what the agent did", "GET", f"git/inspect?session={sid}&receipt=1")
ask("where somebody else's chat works", "GET", "git/inspect?session=" + "0" * 32 + "&summary=1")

# Somebody removes the worktree.
gone_tree = True
os.rename(tree, tree + "-moved")
ask("where that chat works now", "GET", f"git/inspect?session={sid}&summary=1")
ask("a push by project and branch, its worktree gone", "POST", "git/push", {"project": "/shop", "branch": "fix/rounding"})
assert log[-1]["ran"][0]["in"] == shop, "the desktop pushes from the main checkout instead"
ask("a push by the folder's own key, the folder gone", "POST", "git/push", P)
assert "ran" not in log[-1], "nothing ran"
ask("the state by the folder's own key, the folder gone", "GET", "git" + Q)
ask("the proposed checked write", "GET", "git/checked" + Q)
ask("a proposed checked write", "POST", "git/checked", {**P, "do": "push"})
ask("a route nobody has", "GET", "git/no-such-route")

ids: dict = {PHONE: PHONE, "0" * 32: "0" * 32}


def plain(x, key=""):
    if isinstance(x, dict):
        return {k: plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, float) or key == "checked":
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        return re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
    return x


got = [plain(e) for e in log]
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/git/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [a["name"] for a, b in zip(want, json.loads(json.dumps(got))) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
