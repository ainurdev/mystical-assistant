"""How far a desktop's own Git level reaches: why the phone only shows it (GIT_WHY and GIT_LIMITS in shared/settings/words.ts).

    python3 -B contract/settings/git_scope.py <a checkout of 89bc66d1> <an empty folder>

It asks the bridge's own functions and routes about invented chats, with one file of levels for the desktop and one for
the other machine, and ends with an error as soon as one says something else than the app does.

Not real: the signature (the device is let in by hand), and the way between the machines. The level the desktop would send
is asked of `node_run.git_level`, which its start of a turn puts in the body (looked for in the source), and given to the
other machine's own run route without a prompt, which takes the level and then refuses the turn. No turn, agent or git
runs: commands are only words that gitlevel.py judges. It starts no process, a connection raises, and a write outside the
folder ends it. The folder is left behind.
"""

import inspect
import io
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import redirect_stderr

if len(sys.argv) != 3:
    sys.exit(__doc__)
root, home = os.path.abspath(sys.argv[1]), os.path.realpath(sys.argv[2])
if not os.path.isdir(home) or os.listdir(home):
    sys.exit(f"not an empty folder: {home}")
base = os.path.join(home, "work")
for d in ("work/shop/.git", "work/kiln/.git", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
HERE, THERE = os.path.join(home, "levels-here.json"), os.path.join(home, "levels-there.json")
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base, BRIDGE_DB=os.path.join(home, "state", "bridge.db"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    GIT_LEVEL_FILE=HERE, TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
tempfile.tempdir = home


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.Popen.__init__ = _nowhere
sys.path.insert(0, root)
sys.dont_write_bytecode = True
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
            if real != home and not real.startswith(home + os.sep):
                os.write(2, f"refused, outside the folder: {event} {p!r}\n".encode())
                os._exit(3)


sys.addaudithook(_only_here)
from bridge import butler, config, experimental, gitlevel, node_peer, node_run, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(home, "state", "bridge.db") and gitlevel._file() == HERE
store.init()
experimental.enabled = lambda: True
CHAT, DEVICE, THIRD = config.DASH_CHAT_ID, "f0" * 16, "9" * 32
peer = {"id": DEVICE, "name": "Device", "kind": "mine", "level": "admin", "network": "both"}
store.default_disabled_tools = lambda: []
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == DEVICE else None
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
    h, u = _handler(dash.Handler, local, {"X-Mystical-Via-Node": DEVICE}, box), urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))
    return box


def ask(method, sub, body=None):
    """Through the node port's own gate, as a phone does."""
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    assert box["status"] == 200, box
    return box["body"]


def make(title, project="/shop", **k):
    sid = store.create_session(CHAT, project, cwd=base + project, **k)["id"]
    store.rename(sid, title)
    return sid


def column(sid, name, value):
    with sqlite3.connect(config.BRIDGE_DB) as c:
        c.execute(f"UPDATE sessions SET {name}=? WHERE id=?", (value, sid))


def tasks_of(owner, *titles):
    sids = [make(t, origin="butler") for t in titles]
    with sqlite3.connect(config.BRIDGE_DB) as c:
        for i, t in enumerate(sids, 1):
            c.execute("INSERT INTO butler_tasks (id,butler,seq,title,state,session,created,updated) VALUES (?,?,?,?,?,?,1,1)", (f"{owner[:28]}{i:04x}", owner, i, f"Task {i}", "running", t))
    return sids


def on(file):
    os.environ["GIT_LEVEL_FILE"] = file


def own(*sids):
    return [gitlevel.load()["chats"].get(s) for s in sids]


def set_desktop(level):
    """What the phone's control sent until now."""
    on(HERE)
    was = gitlevel.load()
    ask("POST", "git-level", {"scope": "machine", "key": None, "level": level})
    assert gitlevel.load() == {**was, "machine": level}, "one value in the desktop's own file"


# ── 1. On the desktop itself: followed, and nobody's own level is touched ───
plain, held = make("Follows", origin="dashboard"), make("Has its own", origin="dashboard")
kiln = make("Its project has one", "/kiln", origin="dashboard")
boss = make("Butler here", origin="dashboard")
column(boss, "butler", json.dumps({"by": "you"}))
t_free, t_held = tasks_of(boss, "Task without", "Task with its own")
gitlevel.put("chat", held, "off")
gitlevel.put("chat", t_held, "off")
gitlevel.put("project", "/kiln", "commit")
for level in ("push", "off", None, "push"):
    set_desktop(level)
    follows = (level, "machine") if level else ("ask", "default")
    assert [gitlevel.resolve(s, "/shop") for s in (plain, boss, t_free)] == [follows] * 3
    assert [gitlevel.resolve(s, "/shop") for s in (held, t_held)] == [("off", "chat")] * 2
    assert gitlevel.resolve(kiln, "/kiln") == ("commit", "project")
print("ok 1: on that desktop it is inherited; chat, project and task levels stay, also a Butler's tasks'")

# ── 2. What a turn on another machine takes along ───────────────────────────
away = {}
for name, project in (("follows", "/shop"), ("its own", "/shop"), ("its project's", "/kiln"), ("archived", "/shop")):
    away[name] = make(f"Away: {name}", project, origin="dashboard")
    column(away[name], "node", json.dumps({"id": THIRD, "project": {THIRD: project}, "remote": {THIRD: "b" * 32}}))
gitlevel.put("chat", away["its own"], "ask")
column(away["archived"], "archived", 1)
assert {k: node_run.git_level(store.get_session(s)) for k, s in away.items()} == {"follows": "push", "its own": "ask", "its project's": "commit", "archived": "push"}
assert 'body["git_level"] = lvl' in inspect.getsource(node_run), "a turn there no longer takes the level along"
assert not pushed, "a phone's change was sent to a running turn there after all"
print("ok 2: every chat there without a level of its own or its project's takes the desktop's along, an archived one too")

# ── 3. What the other machine does with it ──────────────────────────────────
on(THERE)


def turn(sid, level):
    """The next turn arrives there. Without words: it takes the level, and then refuses the turn."""
    peer.update(kind="guest", level="run")          # the least a desktop needs to run its chats there
    box = _forward("POST", "/local/run", json.dumps({"session_id": sid, "project": "/shop", "git_level": level}), {})
    peer.update(kind="mine", level="admin")
    assert box == {"status": 400, "body": {"error": "empty prompt"}}, box


for level in ("push", "off"):                       # a looser one, and a stricter one just as well
    before = {"push": "off", "off": "commit"}[level]
    for role in ("a chat", "a former Butler", "a Butler"):
        there = make(f"There: {role}, {level}", origin=f"node:{DEVICE}")
        a, b = tasks_of(there, "Set by somebody", "Not set") if role != "a chat" else (make("Next to it", origin="dashboard"), make("And another"))
        for s in (there, a):
            gitlevel.put("chat", s, before)
        if role == "a Butler":
            butler.elevate(store.get_session(there))
        assert own(there, a, b) == [before, before, None], "a role alone moves no level"
        turn(there, level)
        assert own(there, a, b) == ([level] * 3 if role == "a Butler" else [level, before, None]), (role, level)
print("ok 3: there it replaces the chat's own level, and for a Butler the level of every task, set by somebody or not, looser or stricter")

# ── 4. The role is asked when the turn arrives, not when the level was set ──
on(HERE)
set_desktop("ask")
on(THERE)
later = make("A Butler only later", origin=f"node:{DEVICE}")
l1, = tasks_of(later, "Set before")
gitlevel.put("chat", l1, "off")
set_desktop("push")                                 # nothing there is a Butler with this task now
on(THERE)
assert own(l1) == ["off"]
butler.elevate(store.get_session(later))
turn(later, "push")
assert own(l1) == ["push"], "one that became a Butler afterwards takes its tasks along"
print("ok 4: a chat that becomes a Butler there after the change, and before its next turn, takes its tasks along")

# ── 5. What the desktop shows a phone of all this ───────────────────────────
on(HERE)
listed = {r["id"]: r for r in ask("GET", "sessions?project=%2Fshop")["sessions"]}
everywhere = {r["id"] for r in ask("GET", "sessions")["sessions"]}
assert away["follows"] in listed and not listed[away["follows"]].get("butler"), "the row here says nothing of a role there"
assert away["archived"] not in listed and away["archived"] not in everywhere, "an archived chat is listed after all"
said = ask("GET", "git-level")
assert set(said) == {"level", "source", "levels", "default", "machine", "project", "chat", "project_key"}, said
print("ok 5: the row of such a chat shows no role there, an archived one isn't listed, and the level's answer names nobody it reaches")

# ── 6. What a level does for an agent. Words only: nothing of it is run ─────
judge = lambda level, words: (gitlevel.hook_answer(level, words) or ("left alone",))[0]  # noqa: E731
COMMIT, PUSH, AROUND, SCRIPT = "git commit -m x", "git push", "git commit --no-verify -m x", "./release.sh"
said = {lv: [judge(lv, w) for w in (COMMIT, PUSH, AROUND, SCRIPT)] for lv in gitlevel.LEVELS}
assert said == {
    "off": ["deny", "deny", "deny", "left alone"], "ask": ["ask", "ask", "deny", "left alone"],
    "commit": ["allow", "ask", "deny", "left alone"], "push": ["allow", "allow", "allow", "left alone"]}, said
os.environ.update(MYSTICAL_GIT_SESSION=plain, MYSTICAL_GIT_PROJECT="/shop")
hooks = {}
for level in gitlevel.LEVELS:                       # the answer git's own hook gets, for an agent with nothing before its commands
    gitlevel.put("machine", None, level)
    with redirect_stderr(io.StringIO()):
        hooks[level] = [gitlevel._git(h) for h in ("pre-commit", "pre-push")]
assert hooks == {"off": [1, 1], "ask": [0, 0], "commit": [0, 0], "push": [0, 0]}, hooks
print("ok 6: checked per command, ask asks and never refuses; Git's own hooks refuse on never only, and don't tell ask from yes")
sys.stdout.flush()
os._exit(0)      # the bridge's own threads would hold the process
