"""What the bridge's own handlers do when a chat is copied, moved or relocated.

    python3 -B contract/chatCopyMove/real_answers.py <a checkout at 89bc66d1 or later>           compare
    python3 -B contract/chatCopyMove/real_answers.py <that checkout> --write                     record

The sibling of contract/chatManagement/real_answers.py: the real node port's gate and the real dashboard routes on
invented chats, kept in answers.json, to which chatCopyMove.check.ts holds the client and the mock. Not real: the
signature (the phone is let in by hand), and that a turn runs (only marked so). No agent, turn, git or model runs.

It opens no port, starts no process, and a connection to anywhere raises. HOME, the projects and the bridge's state are
in one temp folder, and a write anywhere else ends it.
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
tmp = tempfile.TemporaryDirectory(prefix="mystical-copymove-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for d in ("work/shop/.git", "work/kiln/.git", "bin", "state"):   # a folder lists as a project by its .git
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.Popen.__init__ = _nowhere
sys.path.insert(0, root)
sys.dont_write_bytecode = True

# Whatever is opened to write, made, moved or removed, and every database, is in the temp folder, or this ends.
allowed_out = set()
WRITES = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
TOUCH = {"os.mkdir": (0,), "os.truncate": (0,), "sqlite3.connect": (0,), "os.rename": (0, 1), "os.link": (0, 1), "os.symlink": (1,)}


def _only_temp(event, a):
    if event == "open":
        touched = a[:1] if isinstance(a[2], int) and a[2] & WRITES else ()
    else:
        touched = [a[i] for i in TOUCH.get(event, ())]
    for p in touched:
        if isinstance(p, (str, bytes, os.PathLike)) and p not in (os.devnull, ":memory:"):
            real = os.path.realpath(os.fsdecode(p))
            if real not in allowed_out and real != home and not real.startswith(home + os.sep):
                os.write(2, f"refused, outside the temporary folder: {event} {p!r}\n".encode())
                os._exit(3)


sys.addaudithook(_only_temp)
from bridge import config  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(home, "state", "bridge.db"), config.BRIDGE_DB

from bridge import gitlevel, node_peer, node_trust, profiles, rules, state, store, tool_policy  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT = config.DASH_CHAT_ID
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
store.default_disabled_tools = lambda: []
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


def ask(name, method, sub, body=None, level="admin"):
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


n = 9


def make(title, project, prompt="Look at it", **k):
    """A chat whose one turn is over."""
    global n
    n += 1
    sid = store.create_session(CHAT, project, cwd=base + project, **k)["id"]
    store.rename(sid, title)
    store.start_turn(sid, f"{n:032x}", prompt, [])
    store.finish_turn(f"{n:032x}", "done", 0.0, 1)
    return sid


def turns(sid):
    return store.transcript(sid)["turns"]


# ── copying ─────────────────────────────────────────────────────────────────
basket = make("Basket rules", "/shop", origin="dashboard")
store.set_claude_session_id(basket, "a" * 32)
tight = make("With limits of its own", "/shop", origin="dashboard", permission_mode="bypassPermissions")
store.set_claude_session_id(tight, "c" * 32)
store.set_disabled_tools(tight, ["WebFetch"])
tool_policy.set_patterns("chat", ["Bash(git push*)"], None, store.get_session(tight))
rules.set_rule("chat", "destructive", True, None, None, store.get_session(tight))
gitlevel.put("chat", tight, "off")
gitlevel.put("project", "/kiln", "push")
team = make("A teammate's", "/shop", origin="team:sample")
hosted = make("A teammate's run here", "/shop", origin="device-run:sample")
other = make("On another agent", "/shop", origin="dashboard")
before = store.transcript(basket)
ask("copied at work", "POST", f"sessions/{basket}/duplicate", {}, "work")
ask("the chat", "GET", f"sessions/{basket}?tail=1")
ask("the lists", "GET", "sessions")
copy = ask("copied", "POST", f"sessions/{basket}/duplicate", {})["session"]["id"]
ask("the copy", "GET", f"sessions/{copy}?tail=1")
row = store.get_session(copy)
assert store.transcript(basket) == before, "the original stays as it is"
assert row["claude_session_id"] is None and row["fork_from"] == "a" * 32, "only a pointer to the original's history"
assert row["title"] == "Basket rules (copy)"
ask("its Git level", "GET", f"git-level?session={basket}")
ask("a chat with limits of its own", "GET", f"sessions/{tight}?tail=1")
ask("the Git level of that chat", "GET", f"git-level?session={tight}")
free = ask("the chat with limits copied", "POST", f"sessions/{tight}/duplicate", {})["session"]["id"]
ask("the copy without them", "GET", f"sessions/{free}?tail=1")
ask("the Git level of that copy", "GET", f"git-level?session={free}")
row, was = store.get_session(free), store.get_session(tight)
assert row["permission_mode"] == "bypassPermissions" and row["disabled_tools"] is None and row["chat_config"] is None, "every limit of its own is gone"
assert tool_policy.patterns("/shop", was) == ["Bash(git push*)"] and tool_policy.patterns("/shop", row) == []
assert rules.state_of("destructive", "/shop", was)["on"] and not rules.state_of("destructive", "/shop", row)["on"]
second = ask("a copy of a copy nobody wrote in", "POST", f"sessions/{copy}/duplicate", {})["session"]["id"]
row = store.get_session(second)
assert row["claude_session_id"] is None and row["fork_from"] is None and turns(second), "it shows the messages and remembers none"
store.start_turn(basket, "e" * 32, "Go on", [])
state._run_chats[basket] = CHAT
cut = ask("copied during a turn", "POST", f"sessions/{basket}/duplicate", {})["session"]["id"]
del state._run_chats[basket]
store.finish_turn("e" * 32, "done", 0.0, 1)
assert turns(cut)[-1]["status"] == "running", "the copy's turn never ends"
ask("a copy of a teammate's", "POST", f"sessions/{team}/duplicate", {})
ask("a copy of a hosted run", "POST", f"sessions/{hosted}/duplicate", {})
real_agent = profiles.agent_for
profiles.agent_for = lambda s, *a, **k: "codex" if s and s["id"] == other else real_agent(s, *a, **k)
ask("a copy on another agent", "POST", f"sessions/{other}/duplicate", {})
profiles.agent_for = real_agent
ask("a copy of no chat", "POST", "sessions/nowhere/duplicate", {})

# ── moving to another project ───────────────────────────────────────────────
lost = make("Shelf labels", "/greenhouse", f"Look at {base}/greenhouse/a.txt and {base}/greenhouse-old/b.txt", origin="dashboard")
store.set_claude_session_id(lost, "b" * 32)
rows = ask("the lists with a folder gone", "GET", "sessions")["sessions"]
assert {r["id"]: r["missing"] for r in rows}[lost] is True and not {r["id"]: r["missing"] for r in rows}[basket]
ask("the chat whose folder is gone", "GET", f"sessions/{lost}?tail=1")
ask("the projects", "GET", "projects")
ask("the Git level of another project", "GET", "git-level?project=%2Fkiln")
ask("moved at work", "POST", f"sessions/{lost}/move", {"project": "/kiln"}, "work")
ask("moved to no project", "POST", f"sessions/{lost}/move", {"project": "/nowhere"})
state._run_chats[lost] = CHAT
ask("moved during a turn", "POST", f"sessions/{lost}/move", {"project": "/kiln"})
del state._run_chats[lost]
assert store.get_session(lost)["project"] == "/greenhouse"
ask("moved", "POST", f"sessions/{lost}/move", {"project": "/kiln"})
ask("the moved chat", "GET", f"sessions/{lost}?tail=1")
row = store.get_session(lost)
assert row["cwd"] == base + "/kiln" and row["claude_session_id"] == "b" * 32, "the agent's session stays the one it was"
assert turns(lost)[0]["prompt"] == f"Look at {base}/kiln/a.txt and {base}/kiln-old/b.txt", "plain text: the other folder's name changed too"
ask("moved though its folder is there", "POST", f"sessions/{basket}/move", {"project": "/kiln"})
assert store.get_session(basket)["project"] == "/kiln", "the route doesn't ask: only the app stands in front"
ask("a teammate's moved", "POST", f"sessions/{team}/move", {"project": "/kiln"})
ask("a hosted run moved", "POST", f"sessions/{hosted}/move", {"project": "/kiln"})
assert {store.get_session(s)["project"] for s in (team, hosted)} == {"/shop"}

# ── relocating: why the app never sends it ──────────────────────────────────
state._run_chats[basket] = CHAT
dash._worktree_for_branch = lambda *_a: None      # what git says of a worktree that is gone
got = ask("relocated during a turn, to a worktree that is gone", "POST", f"sessions/{basket}/relocate", {"project": "/shop", "branch": "wt/gone"})
del state._run_chats[basket]
assert got["ok"] and got["cwd"] == base + "/shop", "the main folder, and it says ok"
ask("a teammate's relocated", "POST", f"sessions/{team}/relocate", {"project": "/kiln"})
assert store.get_session(team)["cwd"] == base + "/kiln", "it doesn't ask whose chat it is either"
print("effects: a copy only points at the original's history and loses its own limits, a copied turn stays running, a move is plain text, relocate asks nothing")

# ── fixed ids, times and folders ────────────────────────────────────────────
ids: dict = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "last_activity", "said_at"}


from bridge import git  # noqa: E402

OUTSIDE = git.worktree_name(home)    # when the temporary folder is itself in a worktree: that one is nobody's here


def plain(x, key=""):
    if key == "worktree" and x and x == OUTSIDE:
        return ""
    if isinstance(x, dict):
        return {plain(k): plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
    return x


got = [plain(e) for e in log]
for e in got:                    # rows made in one second come in any order
    if isinstance(e["body"], dict) and isinstance(e["body"].get("sessions"), list):
        e["body"]["sessions"].sort(key=lambda r: r["title"])
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    allowed_out.add(os.path.realpath(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/chatCopyMove/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + '\n]\n}\n')
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [a["name"] for a, b in zip(want, json.loads(json.dumps(got))) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
