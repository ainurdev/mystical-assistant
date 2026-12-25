"""What the bridge's own handlers answer when a composer asks for commands, files and names.

    python3 -B contract/composerSuggestions/real_answers.py <a checkout at 89bc66d1>            compare
    python3 -B contract/composerSuggestions/real_answers.py <a checkout at 89bc66d1> --write    record

Runs the real node port's gate and the real dashboard routes on one invented repository with a
worktree, and keeps the answers in answers.json; composerSuggestions.check.ts reads them. It also
holds the reasons shared/composerSuggestions/look.ts gives for what it does not ask. Not real: the
signature, the phone is let in by hand. It opens no port, a connection to anywhere raises, and HOME,
the project and the bridge's state are one temp folder.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath([a for a in sys.argv[1:] if a != "--write"][0])
tmp = tempfile.TemporaryDirectory(prefix="mystical-suggest-")
home = os.path.realpath(tmp.name)
base, bin_ = os.path.join(home, "work"), os.path.join(home, "bin")
os.makedirs(base)
os.makedirs(bin_)
os.makedirs(os.path.join(home, "state"))
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    MYSTICAL_UX_DIR=os.path.join(home, "ux"), GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com",
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com")


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.dont_write_bytecode = True
sys.path.insert(0, root)


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


shop, tidy = os.path.join(base, "shop"), os.path.join(base, ".worktrees", "shop", "wt-tidy")
put(f"{shop}/src/basket.ts", "export function addItem() {}\nexport class BasketTotal {}\n")
put(f"{shop}/src/rules/round.ts", "export const roundHalf = 1;\n")
put(f"{shop}/tests/basket.ts", "const basketFixture = 1;\n")
put(f"{shop}/.gitignore", ".env\nout/\n")
put(f"{shop}/.claude/commands/ship.md", "Ship the shop\n")
put(f"{home}/.claude/commands/tidy-up.md", "Tidy what I changed\n")
git(shop, "init", "-q", "-b", "main")
git(shop, "add", ".")
git(shop, "commit", "-q", "-m", "start")
put(f"{shop}/.env", "SAMPLE=1\n")
put(f"{shop}/out/made.js", "1\n")
git(shop, "worktree", "add", "-q", "-b", "wt/tidy", tidy)
put(f"{tidy}/src/tidy.ts", "export function onlyInTidy() {}\n")
put(f"{home}/private/notes.md", "outside\n")

from bridge import config, node_peer, node_trust, store  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB).startswith(home + os.sep), config.BRIDGE_DB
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


def _forward(local, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)._get_api(u.path, parse_qs(u.query))


log = []


def ask(name, sub, level="work", keep=True):
    peer["level"] = level
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(local, box)
    h._handle("GET")
    if keep:
        log.append({"name": name, "level": level, "path": "/node/api/" + sub, **box})
    return box["body"]


ask("the worktrees", "git/worktrees?project=%2Fshop")
assert ask("the top of the main checkout", "files/tree?project=%2Fshop&dir=%2F")["root"] == shop
ask("a folder of the main checkout", "files/tree?project=%2Fshop&dir=src")
assert ask("a folder of the worktree", "files/tree?project=%2Fshop&branch=wt%2Ftidy&dir=src")["root"] == tidy
ask("the main checkout's files", "files/tree?project=%2Fshop&ignored=0")
ask("the worktree's files", "files/tree?project=%2Fshop&branch=wt%2Ftidy&ignored=0")
ask("the main checkout's names", "complete/symbols?project=%2Fshop")
ask("a folder at run", "files/tree?project=%2Fshop&dir=src", "run")
ask("the commands at work", "commands?project=%2Fshop")
cmds = ask("the commands", "commands?project=%2Fshop", "admin")["commands"]
assert {c["scope"] for c in cmds} <= {"project", "user", "plugin", "builtin"}
# The bridge's own long list isn't kept, only one or two of each kind.
want = [c for c in cmds if c["name"] in ("ship", "tidy-up", "compact", "goal")] + [c for c in cmds if c["scope"] == "plugin"][:1]
log[-1]["body"] = {"commands": want}

# Why look.ts doesn't ask these, or asks and then compares the folder.
gone = ask("a folder of a branch with no worktree", "files/tree?project=%2Fshop&branch=wt%2Fgone&dir=src")
assert gone["root"] == shop, "it answers with the main checkout, and says so"
q = "complete/paths?project=%2Fshop&prefix="
assert [p["text"] for p in ask("", q + "~%2Fpriv", keep=False)["paths"]] == ["~/private/"], "any folder of the machine, at work"
lost = ask("", "complete/paths?project=%2Fnowhere&prefix=priv", keep=False)
assert [p["text"] for p in lost["paths"]] == ["private/"] and "root" not in lost, "the home folder for a project it can't find"
other = ask("", "complete/symbols?project=%2Fshop&branch=wt%2Fgone", keep=False)
assert "root" not in other and any(s["name"] == "addItem" for s in other["symbols"]), "the main checkout's names, unsaid"
assert ask("", "commands?project=%2Fshop&branch=wt%2Ftidy", "admin", keep=False)["commands"] == cmds, "a branch changes nothing"

out = json.dumps({"answers": log}, indent=1, ensure_ascii=False).replace(home, "/home/you")
heads = {t["head"]: "c0ffee1234" for t in log[0]["body"]["worktrees"]}
for k, v in heads.items():
    out = out.replace(k, v)
path = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(path, "w", encoding="utf-8") as f:
        f.write(out + "\n")
    print(f"wrote {len(log)} answers")
else:
    with open(path, encoding="utf-8") as f:
        assert json.load(f) == json.loads(out), "the bridge answers otherwise now: record again and look at the difference"
    print(f"ok: {len(log)} answers, as recorded")
