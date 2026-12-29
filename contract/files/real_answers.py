"""What the bridge's own handlers answer about a checkout's files.

    python3 -B contract/files/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/files/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes on invented repositories,
with the real git, and keeps the answers in answers.json; files.check.ts holds the client and
the mock to them. Not real: the signature (the phone is let in by hand).

The last part shows why the phone doesn't use POST files/write: it writes in the main checkout
when the named worktree is gone, over a newer file, and says ok both times. That happens here,
in the temp folder, and nowhere in the app.

It opens no port, and a connection to anywhere raises. Everything lives in one temp folder.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-files-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
bin_ = os.path.join(home, "bin")
os.makedirs(base)
os.makedirs(bin_)
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
WHEN = "2026-12-25T09:00:00Z"
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    GIT_CEILING_DIRECTORIES=home,           # a temporary folder inside a repository is still "without git"
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_AUTHOR_DATE=WHEN,
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com", GIT_COMMITTER_DATE=WHEN)
os.makedirs(os.path.join(home, "state"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


shop = os.path.join(base, "shop")
BASKET = "export const total = (rows: number[]) =>\n  rows.reduce((a, b) => a + b, 0);\n"
put(os.path.join(shop, "src", "basket.ts"), BASKET)
put(os.path.join(shop, "src", "rules", "round.ts"), "export const round = Math.round;\n")
put(os.path.join(shop, "page.html"), "<script>alert(1)</script>\n")
put(os.path.join(shop, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>\n")
put(os.path.join(shop, ".gitignore"), ".env\n")
put(os.path.join(home, "private.txt"), "not in the project\n")
os.symlink("src/basket.ts", os.path.join(shop, "basket-link.ts"))
os.symlink("../../private.txt", os.path.join(shop, "way-out.txt"))
os.symlink("src", os.path.join(shop, "source"))
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082")
for name, raw in (("dot.png", PNG), ("data.bin", b"a\0b"), ("latin.txt", b"caf\xe9\n"), ("windows.txt", b"one\r\ntwo\r\n"),
                  ("limit.txt", b"x" * 1_000_000), ("large.txt", b"x" * 1_000_001)):
    with open(os.path.join(shop, name), "wb") as f:
        f.write(raw)
git(shop, "init", "-q")
git(shop, "add", ".")
git(shop, "commit", "-q", "-m", "start")
put(os.path.join(shop, ".env"), "SAMPLE=1\n")
put(os.path.join(shop, "new.txt"), "not added yet\n")
tidy = os.path.join(base, ".worktrees", "shop", "wt-tidy")
git(shop, "worktree", "add", "-q", "-b", "wt/tidy", tidy)
put(os.path.join(tidy, "src", "basket.ts"), "// tidy\n" + BASKET)
os.makedirs(os.path.join(base, "plain"))
put(os.path.join(base, "plain", "note.txt"), "no git here\n")
sys.path.insert(0, root)

from bridge import node_peer, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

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
    dash._sessions_cache.clear()            # what do_POST does before every write
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return box.get("body")


# ── who may ─────────────────────────────────────────────────────────────────
ask("the desktop", "GET", "projects", None, "run")
ask("a folder at run", "GET", "files/tree?project=%2Fshop&branch=main&dir=%2F", None, "run")
ask("a file at run", "GET", "files/read?project=%2Fshop&branch=main&path=src%2Fbasket.ts", None, "run")
ask("the worktrees", "GET", "git/worktrees?project=%2Fshop")
ask("the worktrees of a folder without git", "GET", "git/worktrees?project=%2Fplain")

# ── folders ─────────────────────────────────────────────────────────────────
ask("the main checkout", "GET", "files/tree?project=%2Fshop&branch=main&dir=%2F")
ask("a folder", "GET", "files/tree?project=%2Fshop&branch=main&dir=src")
ask("a worktree's folder", "GET", "files/tree?project=%2Fshop&branch=wt%2Ftidy&dir=%2F")
ask("a folder that isn't there", "GET", "files/tree?project=%2Fshop&branch=main&dir=nowhere")
ask("a folder outside", "GET", "files/tree?project=%2Fshop&branch=main&dir=..%2F..")
ask("git's own folder", "GET", "files/tree?project=%2Fshop&branch=main&dir=.git")
ask("every file", "GET", "files/tree?project=%2Fshop&branch=main&ignored=0")
ask("a folder without git", "GET", "files/tree?project=%2Fplain&dir=%2F")
ask("a project that isn't there", "GET", "files/tree?project=%2Fnowhere&dir=%2F")

# ── files ───────────────────────────────────────────────────────────────────
ask("a file", "GET", "files/read?project=%2Fshop&branch=main&path=src%2Fbasket.ts")
ask("the same file in a worktree", "GET", "files/read?project=%2Fshop&branch=wt%2Ftidy&path=src%2Fbasket.ts")
for name, path in (("a page", "page.html"), ("a drawing", "logo.svg"), ("a picture", "dot.png"), ("a binary file", "data.bin"),
                   ("a file in another encoding", "latin.txt"), ("a file with Windows lines", "windows.txt"), ("a file at the limit", "limit.txt"), ("a file over the limit", "large.txt"),
                   ("a link", "basket-link.ts"), ("a link that leaves", "way-out.txt"), ("a link to a folder", "source"),
                   ("a file that isn't there", "nowhere.txt"), ("a file outside", "..%2F..%2Fprivate.txt"), ("git's own file", ".git%2FHEAD")):
    ask(name, "GET", f"files/read?project=%2Fshop&branch=main&path={path}")

# A name is a name there and no pattern, and a file that is gone isn't another one.
put(os.path.join(shop, "names", "[id].ts"), "// [id]\n")
put(os.path.join(shop, "names", "i.ts"), "// i\n")
ask("a file with brackets in its name", "GET", "files/read?project=%2Fshop&branch=main&path=names%2F%5Bid%5D.ts")
os.rename(os.path.join(shop, "names", "[id].ts"), os.path.join(shop, "names", "moved.ts"))
ask("the same, moved away", "GET", "files/read?project=%2Fshop&branch=main&path=names%2F%5Bid%5D.ts")
shutil.rmtree(os.path.join(shop, "names"))

# ── words in files ──────────────────────────────────────────────────────────
ask("a search", "GET", "files/grep?project=%2Fshop&branch=main&q=reduce")
ask("a search that finds nothing", "GET", "files/grep?project=%2Fshop&branch=main&q=zebra")
ask("a search at run", "GET", "files/grep?project=%2Fshop&branch=main&q=reduce", None, "run")

# ── what isn't there ────────────────────────────────────────────────────────
SAVE = {"project": "/shop", "root": tidy, "branch": "wt/tidy", "path": "src/basket.ts", "base": "x", "content": "x"}
ask("the safe save, on a desktop without it", "POST", "files/save", SAVE)
ask("the safe save at run", "POST", "files/save", SAVE, "run")

# ── a worktree goes ─────────────────────────────────────────────────────────
git(shop, "worktree", "remove", "--force", tidy)
fell = ask("a file of a worktree that is gone", "GET", "files/read?project=%2Fshop&branch=wt%2Ftidy&path=src%2Fbasket.ts")
assert fell["content"] == BASKET, "the main checkout's file, and nothing in the answer says so"
assert ask("a folder of a worktree that is gone", "GET", "files/tree?project=%2Fshop&branch=wt%2Ftidy&dir=src")["root"] == shop
ask("a search in a worktree that is gone", "GET", "files/grep?project=%2Fshop&branch=wt%2Ftidy&q=reduce")

# ── why files/write isn't used (PRJ-F1, PRJ-F2) ─────────────────────────────
put(os.path.join(shop, "src", "basket.ts"), "// newer\n")
assert ask("today's write, for a worktree that is gone", "POST", "files/write", {"project": "/shop", "branch": "wt/tidy", "path": "src/basket.ts", "content": "// old\n"}) == {"ok": True}
with open(os.path.join(shop, "src", "basket.ts"), encoding="utf-8") as f:
    assert f.read() == "// old\n", "it went to the main checkout, over a newer file"

# ── fixed folders, and long text cut ────────────────────────────────────────
def plain(x):
    if isinstance(x, dict):
        return {k: plain(v) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        return f"{x[:20]}… ({len(x)} characters)" if len(x) > 2000 else x
    return x


got = [plain(e) for e in log]
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/files/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
