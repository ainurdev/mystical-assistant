"""What the bridge's own handlers answer when a chat becomes a Butler and stops being one, and what that leaves alone.

    python3 -B contract/butlerSetup/real_answers.py <source at 89bc66d1> <an empty folder>             compare
    python3 -B contract/butlerSetup/real_answers.py <source at 89bc66d1> <an empty folder> --write     record

The sibling of contract/projects/real_answers.py: the real node port's gate and the real dashboard
routes on invented chats, kept in answers.json, to which butlerSetup.check.ts holds the client and
the mock. Real: the signature, the device's network and level, the forwarding and its headers, the
dashboard's host and token checks, and the route. Not real: TLS, the port's rate gate and the socket
between the two. No agent, turn or model runs, no port opens, and a connection to anywhere raises.
HOME, the project and the bridge's state live in the folder given, which stays; a write anywhere else
is refused and fails the check.
"""

import json
import os
import re
import socket
import sys
import time
from contextlib import closing
from copy import deepcopy
from http.client import HTTPMessage
from io import BytesIO

here = os.path.dirname(os.path.abspath(__file__))
root, home = (os.path.realpath(a) for a in [a for a in sys.argv[1:] if a != "--write"][:2])
assert os.path.isdir(home) and not os.listdir(home), "the second argument is an empty folder"
base, STATE = os.path.join(home, "work"), os.path.join(home, "state")
for d in (os.path.join(base, "shop"), STATE, os.path.join(home, "bin")):
    os.makedirs(d)
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(STATE, "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.path.insert(0, root)
sys.dont_write_bytecode = True
answers = os.path.join(here, "answers.json")
WRITES = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND


strays = []


def _only_here(event, a):
    p = a[0] if (event == "open" and a[2] & WRITES) or event in ("os.mkdir", "os.remove", "os.rename", "sqlite3.connect") else None
    if isinstance(p, (str, bytes, os.PathLike)) and p not in (os.devnull, ":memory:"):
        p = os.path.realpath(os.fsdecode(p))
        if not p.startswith(home + os.sep) and not (p == answers and "--write" in sys.argv):
            strays.append(f"{event} {p}")      # also when something catches the error
            raise PermissionError(f"outside the folder given: {p}")


sys.addaudithook(_only_here)
from bridge import butler, config, experimental, gitlevel, node_peer, node_trust, prompt_pack, queue_manager, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(STATE, "bridge.db"), config.BRIDGE_DB
store.init()
CHAT, PHONE, SECRET = config.DASH_CHAT_ID, "f0" * 16, "invented-for-this-check"
store.default_disabled_tools = lambda: []
started = []
runner.start_streaming_job = lambda *a, **k: started.append(a)
queue_manager.enqueue = lambda *a, **k: started.append((a, k))
log = []


def pair(level, kind="mine", network="lan"):
    """The phone's record, as pairing leaves it in nodes.json."""
    d = node_trust.read()
    d["peers"] = [{"id": PHONE, "name": "Phone", "kind": kind, "level": level, "network": network, "secret": SECRET}]
    node_trust._save(d)


class Hop:
    """http.client's connection to the dashboard, without the socket: the same headers and body reach
    the dashboard's own front door (host, token) and routes."""

    def __init__(self, *_a, **_k):
        self.status, self.data = 0, b""

    def request(self, method, path, body=None, headers=None):
        h = dash.Handler.__new__(dash.Handler)
        h.path, h.command, h._t0, h.headers, h.rfile = path, method, None, HTTPMessage(), BytesIO(body or b"")
        for k, v in {**(headers or {}), "Content-Length": str(len(body or b""))}.items():
            h.headers[k] = v
        dash._sessions_cache.clear()
        h._json = lambda obj, code=200: self.__dict__.update(status=code, data=json.dumps(obj).encode())
        (h.do_GET if method == "GET" else h.do_POST)()

    def getresponse(self):
        return self

    def read(self):
        return self.data

    def getheader(self, name):
        return "application/json" if name == "Content-Type" else None

    def close(self):
        pass


node_peer.http.client.HTTPConnection = Hop        # the only thing that uses it here


def knock(method, sub, body=None, *, route="lan", secret=SECRET, signed=None):
    """One request at the node port, signed as a phone signs it. The port's TLS and its rate gate aren't here."""
    box, path, data = {}, "/node/api/" + sub, json.dumps(body).encode() if body is not None else b""
    h = node_peer._Handler.__new__(node_peer._Handler)
    h.path, h.headers, h.route, h._gate = path, signed or node_trust.sign_headers(PHONE, secret, method, path, data), route, lambda: True
    h._body = lambda cap=0: data
    h._send = lambda status, raw, _ctype="": box.update(status=status, body=json.loads(raw))
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._handle(method)
    return box


def ask(name, method, sub, body=None, level="admin", kind="mine"):
    pair(level, kind)
    box = knock(method, sub, body)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box})
    return box["body"]


def make(title, **k):
    sid = store.create_session(CHAT, "/shop", cwd=os.path.join(base, "shop"), permission_mode="auto", **k)["id"]
    store.rename(sid, title)
    return sid


plain_chat, theirs, helper, task = make("Basket rules", origin="dashboard"), make("A teammate's", origin="team:sample"), make("A helper", origin="helper"), make("A task", origin="butler")
bot = make("From the bot")
NEW = {"project": "/shop", "butler": True}

ask("no chat, switched off", "GET", "butler?session=", level="run")
ask("a new Butler, switched off", "POST", "sessions", NEW, "run")
ask("made one, switched off", "POST", "butler/elevate", {"session_id": plain_chat})
assert len(store.list_sessions(CHAT, "/shop")) == 5, "a refused Butler leaves no chat"
experimental.set_enabled(True)
ask("no chat, switched on", "GET", "butler?session=", level="run")
new = ask("a new Butler", "POST", "sessions", NEW, "run")["session"]
ask("its board", "GET", f"butler?session={new['id']}", level="run")
ask("a new Butler in no project", "POST", "sessions", {**NEW, "project": "/nowhere"}, "run")
with closing(store._connect()) as c, c:
    c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (plain_chat, helper))
    c.execute("UPDATE sessions SET agent_session_id='sample' WHERE id=?", (plain_chat,))

ask("an ordinary chat's board", "GET", f"butler?session={plain_chat}")
ask("made one", "POST", "butler/elevate", {"session_id": plain_chat})
ask("made one again", "POST", "butler/elevate", {"session_id": plain_chat})
assert prompt_pack.needs_pack(store.get_session(plain_chat)), "an agent is told of its role with the next prompt"
butler.set_pin(store.get_session(plain_chat), True, "Basket", None)
assert butler.meta(store.get_session(plain_chat))["name"] == "Basket"
ask("the lists", "GET", "sessions")
ask("stepped down", "POST", "butler/step-down", {"session_id": plain_chat})
ask("the board after it", "GET", f"butler?session={plain_chat}")
ask("stepped down again", "POST", "butler/step-down", {"session_id": plain_chat})
ask("made one after that", "POST", "butler/elevate", {"session_id": plain_chat})
m = butler.meta(store.get_session(plain_chat))
assert not m.get("pin") and not m.get("name"), "its pin and name are gone for good"

at = time.time()
with closing(store._connect()) as c, c:
    for n, (state, sid) in enumerate((("done", None), ("queued", None), ("running", task))):
        c.execute("INSERT INTO butler_tasks (id, butler, seq, title, project, state, session, created, updated) VALUES (?,?,?,?,?,?,?,?,?)", (f"{n + 160:032x}", plain_chat, n + 1, f"Part {n + 1}", "/shop", state, sid, at, at))
ask("made one of a helper", "POST", "butler/elevate", {"session_id": helper})
ask("made one of a task", "POST", "butler/elevate", {"session_id": task})
ask("made one of no chat", "POST", "butler/elevate", {"session_id": "nowhere"})
# What the app doesn't lean on: the desktop takes all of these.
ask("stepped down with open tasks", "POST", "butler/step-down", {"session_id": plain_chat})
ask("the board it leaves", "GET", f"butler?session={plain_chat}")
assert [t["state"] for t in butler.tasks(plain_chat)] == ["done", "queued", "running"], "its tasks stay as they are"
# BUT-F2. The same signed device, the same chat: a turn in it is refused by whose chat it is, a role isn't.
# So the route has a level, and no owner. The phone's own rules stand in front of its own requests only.
ask("a turn in a teammate's chat, at run", "POST", "run", {"session_id": theirs, "prompt": "Hello"}, "run")
ask("made one of a teammate's chat, at run", "POST", "butler/elevate", {"session_id": theirs}, "run")
ask("stepped down a teammate's chat, as a guest", "POST", "butler/step-down", {"session_id": theirs}, "run", "guest")

# Who isn't let in at all, with the same body.
ELEVATE = ("POST", "butler/elevate", {"session_id": theirs})
pair("run")
once = node_trust.sign_headers(PHONE, SECRET, "POST", "/node/api/butler/elevate", json.dumps(ELEVATE[2]).encode())
assert knock(*ELEVATE, secret="another")["status"] == 401, "a wrong signature"
assert knock(*ELEVATE, route="tailscale")["status"] == 401, "another network"
assert knock("POST", "butler/elevate", {"session_id": plain_chat}, signed=once)["status"] == 401, "a signature for another body"
assert not butler.is_butler(store.get_session(theirs))
assert knock(*ELEVATE, signed=once)["status"] == 200 and knock(*ELEVATE, signed=once)["status"] == 401, "it counts once"
butler.step_down(store.get_session(theirs))


# ── What a change of role leaves alone ──────────────────────────────────────────────────────────────
def everything_else():
    """All that is stored but this chat's own flag and the note to tell its agent, and what waits for an answer."""
    with closing(store._connect()) as c:
        c.row_factory = None
        out = {}
        for (t,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall():
            cur = c.execute(f'SELECT * FROM "{t}"')
            cols = [d[0] for d in cur.description]
            rows = [dict(zip(cols, r)) for r in cur.fetchall()]
            for r in rows:
                if t == "sessions" and r["id"] == plain_chat:
                    r.pop("butler"), r.pop("chat_config")
            out[t] = sorted(map(repr, rows))
    return deepcopy([out, gitlevel.load(), [(j.id, j.status, j.pending) for j in runner._jobs.values()]])


gitlevel.put("chat", plain_chat, "push")        # picked while it was no Butler
gitlevel.put("chat", task, "ask")
store.set_permission_mode(task, "default")
job = runner.Job("sample-job", CHAT, task)      # its running task waits for an answer
job.status, job.pending = "running", [{"request_id": "sample", "kind": "permission", "tool_name": "Bash", "input": {"command": "true"}, "at": at}]
runner._jobs[job.id] = job
was = everything_else()
assert was[1]["chats"] == {plain_chat: "push", task: "ask"} and any("Part 3" in r for r in was[0]["butler_tasks"])
for name, route in (("a former Butler with tasks made one again", "elevate"), ("and stepped down once more", "step-down")):
    assert "error" not in ask(name, "POST", f"butler/{route}", {"session_id": plain_chat})
    now = everything_else()
    for a, b, what in zip(was, now, ("stored rows", "Git levels", "open approvals")):
        assert a == b, f"{name}: {what} changed: {[k for k in a if a[k] != b[k]] if isinstance(a, dict) else ''}"
# The probe does see it when levels move: a Git level picked for a Butler (#117) goes over its tasks'.
butler.elevate(store.get_session(plain_chat))
butler.sync_levels(plain_chat)
assert everything_else()[1]["chats"][task] == "push"
runner._jobs.clear()

ask("automations", "GET", "automations")
assert started == [], "no turn starts and nothing is queued by any of it"
print("effects: no turn, nothing queued; a refused Butler leaves no chat; pin and name go for good; tasks, their modes and Git levels, and open approvals stay as they are")

ids = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "since"}
ROW = ("id", "title", "project", "origin", "node", "missing", "archived", "agent", "account", "profile_id", "permission_mode", "asked", "updated", "butler", "butler_of", "parent_session", "member", "device", "team", "job", "goal", "mirror")


def tidy(x, key=""):
    if isinstance(x, dict):
        return {k: tidy(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [tidy(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
    return x


def short(e):
    """Only what the client looks at, and what the notes in client.ts rest on."""
    b = dict(e["body"])
    if "session" in b:
        b["session"] = {k: b["session"][k] for k in ROW if k in b["session"]}
    if "sessions" in b:
        b["sessions"] = [{k: r[k] for k in ROW if k in r} for r in b["sessions"]]
    if "tasks" in b:
        b = {**{k: b[k] for k in ("error", "butler", "retro") if k in b}, "tasks": [{k: t[k] for k in ("id", "seq", "state") if k in t} for t in b["tasks"]]}
    return tidy({**e, "body": {k: v for k, v in b.items() if k != "projects"} if e["name"] == "automations" else b})


got = json.loads(json.dumps([short(e) for e in log]))
if "--write" in sys.argv:
    with open(answers, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/butlerSetup/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n' + ",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers")
else:
    with open(answers, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [a["name"] for a, b in zip(want, got) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what the source says")
assert not strays, strays
