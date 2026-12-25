"""What the bridge's own handlers answer a phone about a project's docs.

    python3 -B contract/projectDocs/real_answers.py [a checkout of 89bc66d1]            compare
    python3 -B contract/projectDocs/real_answers.py [a checkout of 89bc66d1] --write    record

`answers.json` holds requests in order, through the real node port's gate and the real dashboard
routes, and between them what changed on disk. projectDocs.check.ts plays the same against the mock.

Not real: the signature (the phone is let in by hand), the clock, and the ids of comments, which are
counted here. The only process it can start is git, in repositories it made. No connection is possible,
no agent exists, and everything lives in one temporary folder with an empty HOME, so no chat, setting,
document or file of anybody's is read. A chat's page is cut down to the fields the phone reads.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-docs-")
home = os.path.realpath(tmp.name)
base, bin_ = os.path.join(home, "work"), os.path.join(home, "bin")
for d in (base, bin_, os.path.join(home, "state")):
    os.makedirs(d)
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
WHEN = "2026-12-20T09:00:00Z"
os.environ.update(
    TZ="UTC", HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CEILING_DIRECTORIES=home,           # a temporary folder inside a repository is still "without git"
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_AUTHOR_DATE=WHEN,
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com", GIT_COMMITTER_DATE=WHEN)
time.tzset()
clock = [1798189200.0]                      # 25 December 2026, 09:00 UTC
time.time = lambda: clock[0]


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
_popen = subprocess.Popen


class _GitOnly(_popen):
    def __init__(self, cmd, *a, **k):
        if not isinstance(cmd, (list, tuple)) or os.path.basename(str(cmd[0])) != "git":
            raise FileNotFoundError("this check starts nothing but git")
        super().__init__(cmd, *a, **k)


subprocess.Popen = _GitOnly
sys.path.insert(0, root)
sys.dont_write_bytecode = True

from bridge import config, experimental, node_peer, node_trust, project_docs, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
count = [0]


class _Id:
    def __init__(self):
        count[0] += 1
        self.hex = f"{count[0]:032x}"[::-1]


project_docs.uuid = type("uuid", (), {"uuid4": _Id})

log = []
shop, tree = os.path.join(base, "shop"), os.path.join(base, ".worktrees", "shop", "wt-checkout")


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def there(name, body):
    """Something done at the desktop between two requests: seen, not asked, so it has no route and no status."""
    log.append({"name": name, "body": body})


def put(at, path, text, note=True):
    full = os.path.join(at, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)
    os.utime(full, (clock[0], clock[0]))
    if note:
        there("a file written at the desktop", {"write": full, "text": text if len(text) < 5000 else f"{text[0]} x {len(text)}"})


README = "# Shop\n\nA small shop, made up for a check.\n\nRun it with `make shop`.\n"
SETUP = "---\ntitle: Getting set up\n---\n\n# Ignored heading\n\nInstall **the** [tools](../tools.md) first.\nThen run it.\n\n## Next\n\nThen run it.\n"
put(shop, "README.md", README, False)
put(shop, "docs/guides/setup.md", SETUP, False)
put(shop, "docs/specs/2026-11-02-basket.md", "# Basket rules\n\nDate: 2026-11-02\n\nA basket keeps ten things.\n", False)
put(shop, "docs/fiche-é.md", "# Accents\n", False)
put(shop, "src/notes.md", "stray notes\n", False)
put(shop, "src/basket.py", "TEN = 10\n", False)
git(shop, "init", "-q")
git(shop, "add", ".")
git(shop, "commit", "-q", "-m", "start")
git(shop, "worktree", "add", "-q", "-b", "wt/checkout", tree)
put(tree, "README.md", "# Shop, as the worktree has it\n", False)
put(tree, "docs/only-here.md", "# Only in the worktree\n", False)
put(shop, ".mystical/private.md", "# Not listed\n", False)
os.makedirs(os.path.join(base, "plain"))

MAIN, WORK, BARE, PLAIN, LOST = (f"{n:x}".rjust(32, "e") for n in (1, 2, 3, 4, 9))
for sid, title, project, cwd in ((MAIN, "Tidy the docs", "/shop", shop), (WORK, "Checkout page", "/shop", tree),
                                 (BARE, "No folder", "/shop", base + "/gone"), (PLAIN, "No git", "/plain", base + "/plain")):
    with store._connect() as c:
        row = {"id": sid, "chat_id": config.DASH_CHAT_ID, "project": project, "title": title, "origin": "dashboard",
               "created": clock[0], "updated": clock[0], "archived": 0, "cwd": cwd}
        c.execute(f"INSERT INTO sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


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


def ask(name, method, sub, body=None, level="admin"):
    peer["level"] = level
    clock[0] += 1
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if sub.startswith("sessions/") and box.get("status") == 200:
        s = box["body"]["session"]
        box["body"] = {"session": {k: s.get(k) for k in ("id", "title", "project", "origin", "node", "cwd")}}
    if isinstance(box.get("body"), dict) and len(str(box["body"].get("text"))) > 5000:
        t = box["body"]["text"]
        box["body"] = {"text": f"{t[0]} x {len(t)}"}
    if isinstance(box.get("body"), dict):       # a commit's name follows from the clock, but not across versions of git
        for w in box["body"].get("worktrees", []):
            w["head"] = "0" * 10
        for p in (box["body"].get("generated") or {}).get("pages", []):
            if p.get("commit"):
                p["commit"] = "0" * 7
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box})
    return box.get("body")


def docs(name, sub, body, chat=MAIN, level="admin"):
    return ask(name, "POST", "chat/" + sub, {"session_id": chat, **body}, level)


ALL = (("the list", "docs", {}), ("a document", "doc-read", {"path": "README.md"}), ("the comments", "doc-comments", {}))
for lv in ("run", "work"):
    for name, sub, body in ALL:
        docs(f"{name} at {lv}", sub, body, level=lv)
experimental.set_enabled(False)
for name, sub, body in ALL:
    docs(f"{name}, Experimental off", sub, body)
experimental.set_enabled(True)
for name, sub, body in ALL:
    docs(name, sub, body)
    docs(f"{name}, for a chat that isn't there", sub, body, LOST)
    docs(f"{name}, without a folder", sub, body, BARE)
    docs(f"{name}, for a chat in a worktree", sub, body, WORK)
docs("the list, without git", "docs", {}, PLAIN)
for name, chat in (("a chat", MAIN), ("a chat in a worktree", WORK), ("a chat that isn't there", LOST)):
    ask(name, "GET", f"sessions/{chat}?tail=1")
ask("the checkouts", "GET", "git/worktrees?project=%2Fshop")
ask("the checkouts, without git", "GET", "git/worktrees?project=%2Fplain")
docs("only in the worktree", "doc-read", {"path": "docs/only-here.md"}, WORK)
docs("a file nobody listed", "doc-read", {"path": ".mystical/private.md"})
docs("a file that isn't a document", "doc-read", {"path": "src/basket.py"})
docs("a way out", "doc-read", {"path": "../plain/x.md"})
docs("a document that is gone", "doc-read", {"path": "docs/gone.md"})
docs("a page before there are any", "doc-read", {"id": "setup"})
put(shop, "docs/long.md", "é" * (400 * 1024 + 5))
docs("a document over the limit", "doc-read", {"path": "docs/long.md"})
docs("the list with a new file", "docs", {})

# What an agent's tools write, called directly: no agent runs.
project_docs.outline(shop, {"title": "Shop", "pages": [
    {"title": "How orders flow", "group": "Core", "summary": "From basket to door", "sources": ["src/basket.py"]},
    {"id": "setup", "title": "Setup", "group": "Start"}]})
project_docs.write_page(shop, {"id": "how-orders-flow", "markdown": "# Orders\n\nA basket becomes an order.\n\n```view\n{\"view\": \"table\", \"title\": \"Limits\", \"columns\": [{\"key\": \"a\"}], \"rows\": [{\"a\": \"ten\"}]}\n```"})
there("the pages written at the desktop", {"generated": True})
docs("the list with pages", "docs", {})
docs("a page", "doc-read", {"id": "how-orders-flow"})
docs("a page nobody wrote yet", "doc-read", {"id": "setup"})
docs("a page that isn't there", "doc-read", {"id": "nowhere"})
put(shop, "src/basket.py", "TEN = 12\n")
docs("the list with an old page", "docs", {})

docs("an empty comment", "doc-comments", {"put": {"path": "README.md", "text": "  "}})
docs("a comment on something else", "doc-comments", {"put": {"path": "src/basket.py", "text": "x"}})
docs("a comment", "doc-comments", {"put": {"path": "README.md", "text": " Say which make ", "quote": "Run  it with make shop."}})
docs("the same comment again", "doc-comments", {"put": {"path": "README.md", "text": "Say which make", "quote": "Run it with make shop."}})
docs("a comment from the worktree's chat", "doc-comments", {"put": {"page": "how-orders-flow", "text": "Add returns"}}, WORK)
first = docs("the comments now", "doc-comments", {})["comments"][0]["id"]
docs("other words", "doc-comments", {"edit": {"id": first, "text": "Say which make it needs"}})
docs("no words", "doc-comments", {"edit": {"id": first, "text": " "}})
docs("other words for one that is gone", "doc-comments", {"edit": {"id": "nope", "text": "x"}})
docs("remove one that is gone", "doc-comments", {"drop": "nope"})
docs("remove one", "doc-comments", {"drop": first})

text = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n"
text = text.replace(home, "/home/you")
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write(text)
else:
    with open(file, encoding="utf-8") as f:
        assert f.read() == text, "other than recorded"
print(f"{'wrote' if '--write' in sys.argv else 'ok:'} {len(log)} entries from {os.path.basename(root)}")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
