"""What the bridge's own handlers do when a phone reads a Git level, and what a write would reach.

    python3 -B contract/gitLevels/real_answers.py <a checkout at 89bc66d1 or later> <an empty folder>            compare
    python3 -B contract/gitLevels/real_answers.py <that checkout> <an empty folder> --write                      record

The sibling of contract/settings/real_answers.py: the real node port's gate and the real dashboard routes on invented
chats, kept in answers.json, to which gitLevels.check.ts holds the client and the mock. Not real: the signature (the phone
is let in by hand). No agent, turn, git or model runs.

It opens no port, starts no process, and a connection to anywhere raises. HOME, the projects, the levels and the bridge's
state are in the folder given, which it leaves behind, and a write anywhere else ends it.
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
for d in ("work/shop/.git", "work/kiln/.git", "bin", "state"):   # a folder lists as a project by its .git
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
LEVELS_FILE = os.path.join(home, "git-level.json")
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"), GIT_LEVEL_FILE=LEVELS_FILE,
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

from bridge import butler, experimental, gitlevel, node_client, node_peer, node_run, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

assert gitlevel._file() == LEVELS_FILE
store.init()
CHAT, PHONE, OTHER, THIRD = config.DASH_CHAT_ID, "f0" * 16, "e1" * 16, "9" * 32
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
store.default_disabled_tools = lambda: []
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
node_trust.node_id = lambda: "a" * 32
pushed = []
node_run.push_git_level = lambda *a, **k: pushed.append(1)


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
# Of a row this only needs whose chat it is and where it runs; the rest is the recorded chats' own business.
ROW = ("id", "title", "project", "origin", "node", "mirror", "butler", "butler_of", "agent", "device", "team")


def ask(name, method, sub, body=None, level="admin", kind="mine"):
    peer.update(level=level, kind=kind)
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    got = box.get("body")
    if isinstance(got, dict) and isinstance(got.get("session"), dict):
        box["body"] = {"session": {k: got["session"][k] for k in ROW if k in got["session"]}}
    if sub == "projects":
        box["body"] = {k: got[k] for k in ("projects", "names")}
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return box["body"]


def make(title, project="/shop", **k):
    sid = store.create_session(CHAT, project, cwd=base + project, **k)["id"]
    store.rename(sid, title)
    return sid


def field(sid, name, value):
    with sqlite3.connect(config.BRIDGE_DB) as c:
        c.execute(f"UPDATE sessions SET {name}=? WHERE id=?", (json.dumps(value), sid))


def sets(scope, key, level, **more):
    return {"scope": scope, "key": key, "level": level, **more}


plain_chat = make("Tidy the basket", origin="dashboard")
mine = make("Started on this phone", origin=f"node:{PHONE}")
others = make("Started on another device", origin=f"node:{OTHER}")
away = make("Runs on another machine", origin="dashboard")
field(away, "node", {"id": THIRD, "project": {THIRD: "/shop"}, "remote": {THIRD: "b" * 32}})
copy = make("Listed from another machine", origin=f"mirror:{THIRD}")
team = make("A teammate's words", origin="team:7")
field(team, "team", {"from": "Robin", "note": "invented"})
hosted = make("A hosted run", origin="device-run:c1")
boss = make("Butler for the shop", origin="dashboard")
field(boss, "butler", {"by": "you"})
task, task2 = make("Sort the shelves", origin="butler"), make("Count the jars", origin="butler")
with sqlite3.connect(config.BRIDGE_DB) as c:
    for i, t in enumerate((task, task2), 1):
        c.execute("INSERT INTO butler_tasks (id,butler,seq,title,state,session,created,updated) VALUES (?,?,?,?,?,?,1,1)", (f"{i:032x}", boss, i, f"Task {i}", "running", t))

ask("the projects", "GET", "projects")
for name, sid in (("a chat", plain_chat), ("this phone's chat", mine), ("another device's chat", others), ("a chat that runs elsewhere", away), ("a copy", copy),
                  ("a teammate's chat", team), ("a hosted run", hosted), ("a Butler", boss), ("a Butler's task", task)):
    ask(name, "GET", f"session/brief?session={sid}")
ask("a chat at work", "GET", f"session/brief?session={plain_chat}", level="work")
ask("no chat", "GET", "session/brief?session=nochat")

# ── reading ────────────────────────────────────────────────────────────────
ask("nothing picked", "GET", f"git-level?session={plain_chat}")
ask("read at work", "GET", f"git-level?session={plain_chat}", level="work")
ask("read at run", "GET", f"git-level?session={mine}", level="run")
gitlevel.put("machine", None, "off")
ask("the desktop's", "GET", f"git-level?session={plain_chat}")
gitlevel.put("project", "/shop", "commit")
ask("its project's", "GET", f"git-level?session={plain_chat}")
ask("a project", "GET", "git-level?project=%2Fshop")
ask("a project without one", "GET", "git-level?project=%2Fkiln")
assert ask("a copy's level", "GET", f"git-level?session={copy}")["level"] == "commit", "the copy's machine was asked after all"

# ── setting ────────────────────────────────────────────────────────────────
before = gitlevel.load()
ask("set for a chat", "POST", "git-level", sets("chat", plain_chat, "push", session=plain_chat))
ask("the chat's own", "GET", f"git-level?session={plain_chat}")
assert gitlevel.load() == {**before, "chats": {plain_chat: "push"}}, "one scope, and nothing else"
ask("taken away from a chat", "POST", "git-level", sets("chat", plain_chat, None, session=plain_chat))
assert gitlevel.load() == before
ask("set for a project", "POST", "git-level", sets("project", "/kiln", "ask", project="/kiln"))
assert gitlevel.load() == {**before, "projects": {"/shop": "commit", "/kiln": "ask"}}
ask("taken away from a project", "POST", "git-level", sets("project", "/kiln", None, project="/kiln"))
assert gitlevel.load() == before
ask("no such level", "POST", "git-level", sets("chat", plain_chat, "merge", session=plain_chat))
ask("another chat at work", "POST", "git-level", sets("chat", plain_chat, "push", session=plain_chat), level="work")
ask("a project at work", "POST", "git-level", sets("project", "/shop", "push", project="/shop"), level="work")
ask("a project as a guest", "POST", "git-level", sets("project", "/shop", "push", project="/shop"), level="run", kind="guest")
assert gitlevel.load() == before
# Why the app looks first: the route takes a chat it doesn't have, and a guest's own chat goes past a desktop set to off.
ask("a chat that isn't there", "POST", "git-level", sets("chat", "nochat", "push", session="nochat"))
ask("this phone's chat as a guest", "POST", "git-level", sets("chat", mine, "push", session=mine), level="run", kind="guest")
# A copy's level is set here, where nothing asks for it.
ask("set for a copy", "POST", "git-level", sets("chat", copy, "off", session=copy))
gitlevel.put("chat", task2, "off")
ask("set for a Butler", "POST", "git-level", sets("chat", boss, "push", session=boss))
assert {k: v for k, v in gitlevel.load()["chats"].items() if k in (task, task2)} == {task: "push", task2: "push"}, "a Butler's goes over its tasks'"
ask("taken away from a Butler", "POST", "git-level", sets("chat", boss, None, session=boss))
assert not {task, task2} & set(gitlevel.load()["chats"]), "and takes theirs away"

# ── why the app writes nothing: what else a write reaches ───────────────────
def _nobody(*_a, **_k):
    raise node_client.NodeError("no answer")


node_client.api = _nobody
experimental.enabled = lambda: True


def with_tasks(owner, *own):
    """Tasks of that chat, each with a level of its own."""
    sids = [make(f"Task {i} of {owner[:6]}", origin="butler") for i, _ in enumerate(own)]
    with sqlite3.connect(config.BRIDGE_DB) as c:
        for i, t in enumerate(sids, 1):
            c.execute("INSERT INTO butler_tasks (id,butler,seq,title,state,session,created,updated) VALUES (?,?,?,?,?,?,1,1)", (f"{owner[:28]}{i:04x}", owner, i, f"Task {i}", "done", t))
    for t, level in zip(sids, own):
        gitlevel.put("chat", t, level)
    return sids


def levels(*sids):
    return [gitlevel.load()["chats"].get(s) for s in sids]


def row(sid):
    return store.get_session(sid)


def refused(sid):
    try:
        butler.elevate(row(sid))
    except butler.Refused:
        return True
    return False


# A former Butler's own level is all a write changes, until somebody makes it one again.
former = make("Once a Butler", origin="dashboard")
f1, f2 = with_tasks(former, "off", "commit")
ask("a former Butler", "GET", f"session/brief?session={former}")
ask("set for a former Butler", "POST", "git-level", sets("chat", former, "push", session=former))
assert levels(former, f1, f2) == ["push", "off", "commit"]
butler.elevate(row(former))
assert levels(former, f1, f2) == ["push", "off", "commit"], "the change of role alone moves no level"
ask("taken away from a Butler again", "POST", "git-level", sets("chat", former, None, session=former))
assert levels(former, f1, f2) == [None, None, None], "taking its own away takes theirs"

# The last instant: at the phone's last read an ordinary chat without tasks, and at the write a Butler with one.
for level in ("push", None):
    late = make("Ordinary until just now", origin="dashboard")
    gitlevel.put("chat", late, "ask")
    assert ask("ordinary at the last read" if level else "ordinary at the last read, to take away", "GET", f"session/brief?session={late}")["session"]["butler"] is False
    butler.elevate(row(late))
    l1, = with_tasks(late, "off")
    ask("set a moment later" if level else "taken away a moment later", "POST", "git-level", sets("chat", late, level, session=late))
    assert levels(late, l1) == [level, level], "the row is asked after the save, and nothing in the request can stop it"

# No kind of chat is sure never to be one. A task's chat is refused, but not its old one once the task is started again.
assert refused(task)
butler._set(butler.task_of(task)["id"], session=None)      # what butler.update does with "queued"
assert not refused(task) and butler.is_butler(row(task))
# A helper is refused here, and not while it is set to run on another machine. Back here it still is one.
helper = store.create_member(row(plain_chat), name="A helper", cwd=base + "/shop", profile_id=None, permission_mode=None, member={"name": "A helper"})["id"]
assert refused(helper)
field(helper, "node", {"id": THIRD, "project": {THIRD: "/shop"}, "remote": {}})
assert butler.post("butler/elevate", {}, row(helper))[1] == 200
store.set_node(helper, None)
h1, = with_tasks(helper, "off")
ask("set for a helper", "POST", "git-level", sets("chat", helper, "push", session=helper))
assert levels(helper, h1) == ["push", "push"]

# A project's level is followed here, and never written over a chat's or a task's own: the one bounded part.
gitlevel.put("chat", task2, "off")
was = gitlevel.load()["chats"]
for level in ("push", None, "commit"):
    ask({"push": "a Butler's project", None: "a Butler's project, taken away", "commit": "a Butler's project again"}[level], "POST", "git-level", sets("project", "/shop", level, project="/shop"))
    assert gitlevel.load()["chats"] == was
assert [gitlevel.resolve(s, "/shop") for s in (boss, task2)] == [("commit", "project"), ("off", "chat")]
# But it goes along with a turn on another machine, for chats too that the list of the project leaves out.
old, stored = make("Archived, and runs elsewhere", origin="dashboard"), make("Old, and runs elsewhere", origin="dashboard")
for s in (old, stored):
    field(s, "node", {"id": THIRD, "project": {THIRD: "/shop"}, "remote": {THIRD: "c" * 32}})
store.archive(old)
with sqlite3.connect(config.BRIDGE_DB) as c:
    c.execute("UPDATE sessions SET updated=1 WHERE id=?", (stored,))
box = {}
_forward("GET", "/local/sessions?project=%2Fshop", None, box)
listed = {r["id"] for r in box["body"]["sessions"]}
assert away in listed and not {old, stored} & listed, "the list isn't all"
assert [node_run.git_level(row(s)) for s in (away, old, stored)] == ["commit"] * 3, "they take the project's level along all the same"

# The other machine, days later. This desktop stands in for it, with a chat that the phone's desktop started there.
there = make("Runs here for another device", origin=f"node:{PHONE}")


def turn_with(level):
    """A turn arrives with the level that holds where it came from. No words: no turn, only what comes before it."""
    box = {}
    peer.update(level="admin", kind="mine")
    _forward("POST", "/local/run", json.dumps({"session_id": there, "project": "/shop", "git_level": level}), box)
    assert box == {"status": 400, "body": {"error": "empty prompt"}}, box


turn_with("ask")
assert levels(there) == ["ask"]
# Now the phone would set "push" over there, read an ordinary chat without tasks, and be done. The rest happens here, later.
butler.elevate(row(there))
t1, = with_tasks(there, "off")
turn_with("ask")
assert levels(there, t1) == ["ask", "off"], "the same level again replaces nothing"
turn_with("push")
assert levels(there, t1) == ["push", "push"], "the change does, whenever its turn comes"
assert not pushed, "a phone's change was sent to a running turn on another machine after all"
with open(LEVELS_FILE, "w", encoding="utf-8") as f:
    f.write("{ damaged")
ask("a damaged file", "GET", f"git-level?session={plain_chat}")
print("effects: a chat's write goes over a Butler's tasks, by what it is after the save; a project's replaces no chat's own here, and does where a turn takes it; no push to a turn on another machine; a copy's machine isn't asked")

# ── fixed ids ──────────────────────────────────────────────────────────────
ids: dict = {PHONE: PHONE, OTHER: OTHER, THIRD: THIRD}


def plain(x):
    if isinstance(x, dict):
        return {plain(k): plain(v) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    return re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x) if isinstance(x, str) else x


got = json.loads(json.dumps([plain(e) for e in log]))
file = os.path.join(here, "answers.json")
code = 0
if "--write" in sys.argv:
    allowed_out.add(os.path.realpath(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/gitLevels/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
