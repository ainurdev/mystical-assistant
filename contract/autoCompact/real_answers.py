"""What the bridge's own handlers do when a phone reads and sets where a chat compacts by itself.

    python3 -B contract/autoCompact/real_answers.py <a checkout at 89bc66d1> <an empty folder>            compare
    python3 -B contract/autoCompact/real_answers.py <that checkout> <an empty folder> --write             record

The sibling of contract/gitLevels/real_answers.py (#117): the real node port's gate and the real dashboard routes on invented
chats, kept in answers.json, to which autoCompact.check.ts holds the client and the mock. Not real: the signature (the phone
is let in by hand). No agent, turn, compaction, git or model runs; the command line a turn would get is only built.

It opens no port, starts no process, and a connection to anywhere raises. HOME, the project and the bridge's state are in the
folder given, which it leaves behind, and a write anywhere else ends it.
"""

import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
if len(args) != 2:
    sys.exit(__doc__)
root, home = os.path.abspath(args[0]), os.path.realpath(args[1])
if not os.path.isdir(home) or os.listdir(home):
    sys.exit(f"not an empty folder: {home}")
base = os.path.join(home, "work")
for d in ("work/shop/.git", "bin", "state"):   # a folder lists as a project by its .git
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
tempfile.tempdir = home


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.Popen.__init__ = _nowhere
sys.path.insert(0, root)
sys.dont_write_bytecode = True

# Whatever is opened to write, made, moved or linked, and every database, is in that folder, or this ends.
allowed_out = set()
WRITES = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
TOUCH = {"os.mkdir": (0,), "os.truncate": (0,), "sqlite3.connect": (0,), "os.rename": (0, 1), "os.link": (0, 1), "os.symlink": (1,), "os.remove": (0,)}


def _only_here(event, a):
    if event == "open":
        touched = a[:1] if isinstance(a[2], int) and a[2] & WRITES else ()
    else:
        touched = [a[i] for i in TOUCH.get(event, ())]
    for p in touched:
        if isinstance(p, (str, bytes, os.PathLike)) and p not in (os.devnull, ":memory:"):
            real = os.path.realpath(os.fsdecode(p))
            if real not in allowed_out and real != home and not real.startswith(home + os.sep):
                os.write(2, f"refused, outside the folder: {event} {p!r}\n".encode())
                os._exit(3)


sys.addaudithook(_only_here)
from bridge import config  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(home, "state", "bridge.db"), config.BRIDGE_DB

from bridge import node_peer, node_trust, profiles, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE, THIRD = config.DASH_CHAT_ID, "f0" * 16, "9" * 32
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
store.default_disabled_tools = lambda: []
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
node_trust.node_id = lambda: "a" * 32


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
# Of a row this only needs whose chat it is, where it runs, on which login, and how full it is.
ROW = ("id", "title", "project", "origin", "node", "mirror", "butler", "agent", "account", "profile_id", "slot", "fallback_policy", "device", "team", "ctx_tokens", "ctx_window", "autocompact")


def ask(name, method, sub, body=None, level="admin"):
    peer.update(level=level)
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    got = box.get("body")
    if isinstance(got, dict) and isinstance(got.get("session"), dict):
        box["body"] = {"session": {k: got["session"][k] for k in ROW if k in got["session"]}}
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return box["body"]


def make(title, **k):
    sid = store.create_session(CHAT, "/shop", cwd=base + "/shop", **k)["id"]
    store.rename(sid, title)
    return sid


def field(sid, name, value):
    with sqlite3.connect(config.BRIDGE_DB) as c:
        c.execute(f"UPDATE sessions SET {name}=? WHERE id=?", (value, sid))


def everything():
    """Every row of every table."""
    with sqlite3.connect(config.BRIDGE_DB) as c:
        c.row_factory = sqlite3.Row
        names = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '%fts%' ORDER BY name")]
        return {n: [dict(r) for r in c.execute(f'SELECT * FROM "{n}"')] for n in names}


def only_the_point(before, sid):
    """Whether that one column of that one chat is all that differs."""
    now = everything()
    for r in (*before["sessions"], *now["sessions"]):
        if r["id"] == sid:
            r["autocompact"] = None
    return before == now


def flag(sid):
    """What a turn of this chat would hand to Claude."""
    cmd = runner._base_cmd("hi", CHAT, stream=True, interactive=True, autocompact=store.get_autocompact(sid), disabled_tools=[])
    return cmd[cmd.index("--autocompact") + 1] if "--autocompact" in cmd else None


def sets(name, sid, value, **k):
    before = everything()
    out = ask(name, "POST", f"sessions/{sid}/autocompact", {"autocompact": value}, **k)
    assert only_the_point(before, sid), f"{name}: something else was saved too"
    return out


plain_chat, other_chat = make("Tidy the basket", origin="dashboard"), make("Sort the shelves", origin="dashboard")
field(plain_chat, "ctx_tokens", 131000)
field(plain_chat, "model", "opus")
mine = make("Started on this phone", origin=f"node:{PHONE}")
boss, task = make("Butler for the shop", origin="dashboard"), make("Count the jars", origin="butler")
field(boss, "butler", json.dumps({"by": "you"}))
with sqlite3.connect(config.BRIDGE_DB) as c:
    c.execute("INSERT INTO butler_tasks (id,butler,seq,title,state,session,created,updated) VALUES (?,?,1,'Task','running',?,1,1)", ("1" * 32, boss, task))
away = make("Runs on another machine", origin="dashboard")
field(away, "node", json.dumps({"id": THIRD, "project": {THIRD: "/shop"}, "remote": {THIRD: "b" * 32}}))
copy = make("Listed from another machine", origin=f"mirror:{THIRD}")
team = make("A teammate's words", origin="team:7")
field(team, "team", json.dumps({"from": "Robin", "note": "invented"}))
codex = make("On another agent", origin="dashboard", profile_id=profiles.create({"name": "Codex", "agent": "codex"})["id"])

# ── reading ────────────────────────────────────────────────────────────────
for name, sid in (("a new chat", plain_chat), ("this phone's chat", mine), ("a Butler", boss), ("a Butler's task", task), ("a chat that runs elsewhere", away),
                  ("a copy", copy), ("a teammate's chat", team), ("a chat on Codex", codex)):
    ask(name, "GET", f"session/brief?session={sid}")
ask("a chat at work", "GET", f"session/brief?session={plain_chat}", level="work")
ask("no chat", "GET", "session/brief?session=nochat")
assert flag(plain_chat) is None, "nothing set hands Claude nothing"

# The desktop's one number for every chat (Settings, Runs, CONTEXT WINDOW). It is what the meter counts up to, and never reaches Claude.
config.CONTEXT_WINDOW = 640000
ask("nothing set, another context window", "GET", f"session/brief?session={plain_chat}")
assert flag(plain_chat) is None
for value in ("auto", "150000"):
    store.set_autocompact(plain_chat, value)
    ask(f"{value}, another context window", "GET", f"session/brief?session={plain_chat}")
    assert flag(plain_chat) == value
store.set_autocompact(plain_chat, None)
config.CONTEXT_WINDOW = 1000000
# A point that was set before the chat went to another agent, or to another machine: still in the row, and no turn goes by it.
for name, sid in (("a chat on Codex with an old point", codex), ("a chat that runs elsewhere with an old point", away)):
    store.set_autocompact(sid, "150000")
    ask(name, "GET", f"session/brief?session={sid}")
    store.set_autocompact(sid, None)

# ── setting ────────────────────────────────────────────────────────────────
for value in ("100000", "150000", "500000", "1000000", "auto"):
    assert sets(f"set to {value}", plain_chat, value) == {"ok": True, "autocompact": value} and flag(plain_chat) == value
    ask(f"the chat at {value}", "GET", f"session/brief?session={plain_chat}")
assert sets("taken away", plain_chat, None) == {"ok": True, "autocompact": None} and flag(plain_chat) is None
ask("the chat with nothing set", "GET", f"session/brief?session={plain_chat}")
sets("a point as people write it", plain_chat, "150k")
for value in ("99999", "1000001", "soon"):
    sets(f"refused: {value}", plain_chat, value)
assert store.get_autocompact(plain_chat) == "150000", "a refused one changed nothing"
assert sets("a Butler's", boss, "100000")["ok"] and store.get_autocompact(task) is None, "a Butler's reaches no task"
sets("another agent's", codex, "auto")
sets("at work", plain_chat, "auto", level="work")
sets("this phone's chat at run", mine, "auto", level="run")
sets("no such chat", "nochat", "auto")
# Why the app looks first: these are taken, and no turn goes by them.
sets("a copy's", copy, "auto")
sets("one that runs elsewhere", away, "auto")
with open(os.path.join(root, "bridge", "node_run.py"), encoding="utf-8") as f:
    assert "autocompact" not in f.read(), "a turn on another machine takes the point along after all"
assert store.get_autocompact(store.duplicate(plain_chat)["id"]) is None, "a copy of a chat starts with nothing set"
print("effects: one column of one chat, whoever's it is; the next turn's command line has it; a copy's and a far chat's is saved and goes nowhere")

# ── fixed ids ──────────────────────────────────────────────────────────────
ids: dict = {PHONE: PHONE, THIRD: THIRD}


def plain(x):
    if isinstance(x, dict):
        return {plain(k): plain(v) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    return re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x) if isinstance(x, str) else x


got = json.loads(re.sub(r'"p_[0-9a-f]+"', '"p_codex"', json.dumps([plain(e) for e in log])))
file = os.path.join(here, "answers.json")
code = 0
if "--write" in sys.argv:
    allowed_out.add(os.path.realpath(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/autoCompact/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + '\n]\n}\n')
    print(f"wrote {len(got)} answers")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [b["name"] for a, b in zip(want, got) if a != b]
    code = 1 if off or len(want) != len(got) else 0
    print(f"other answers than recorded: {off or 'their number'}" if code else f"ok: {len(got)} answers are as recorded")
sys.stdout.flush()
os._exit(code)      # the bridge's own threads would hold the process
