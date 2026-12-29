"""What the bridge's own handlers answer about renaming, archiving and reopening a chat.

    python3 -B contract/chatManagement/real_answers.py <a checkout at 89bc66d1 or later>           compare
    python3 -B contract/chatManagement/real_answers.py <that checkout> --write                     record

The sibling of contract/projects/real_answers.py, for the routes behind shared/chatManagement: the real
node port's gate and the real dashboard routes on invented chats, kept in answers.json, to which
chatManagement.check.ts holds the client and the mock. Not real: the signature (the phone is let in by
hand). No agent, no turn and no model runs.

It opens no port, and a connection to anywhere raises. Everything lives in one temp folder: HOME, the
project, the bridge's state. A write anywhere else ends it.
"""

import json
import os
import re
import socket
import sys
import tempfile
import time
from contextlib import closing

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-manage-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
bin_ = os.path.join(home, "bin")
os.makedirs(base)
os.makedirs(bin_)
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
os.makedirs(os.path.join(home, "state"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
os.makedirs(os.path.join(base, "shop"))
sys.path.insert(0, root)
sys.dont_write_bytecode = True

# Before any of the bridge's code runs: whatever this process opens to write, makes, moves or
# removes, and every database, is in the temporary folder. The one exception is answers.json, at the end.
allowed_out = set()
WRITES = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
# Which arguments are paths, and which one holds the open folder each is named from (cleaning up does that).
MOVES = {"os.mkdir": [(0, 2)], "os.remove": [(0, 1)], "os.rmdir": [(0, 1)], "os.truncate": [(0, None)], "sqlite3.connect": [(0, None)],
         "os.rename": [(0, 2), (1, 3)], "os.link": [(0, 2), (1, 3)], "os.symlink": [(1, 2)]}


def _inside(path, itself):
    """`itself`: the call acts on the name and not on what a link there points to."""
    p = os.fsdecode(path)
    p = os.path.join(os.path.realpath(os.path.dirname(p)), os.path.basename(p)) if itself else os.path.realpath(p)
    return p == home or p.startswith(home + os.sep)


def _only_temp(event, a):
    if event == "open":
        touched = a[:1] if a[2] & WRITES or "preview_queue" in str(a[0]) or "bridge.db" in str(a[0]) else ()
    else:
        touched = [os.path.join(os.readlink(f"/proc/self/fd/{a[d]}"), os.fsdecode(a[i])) if d is not None and a[d] not in (-1, None) else a[i]
                   for i, d in MOVES.get(event, ())]
    for p in touched:
        if isinstance(p, (str, bytes, os.PathLike)) and p not in (os.devnull, ":memory:") and os.path.realpath(os.fsdecode(p)) not in allowed_out and not _inside(p, event in MOVES and event not in ("os.truncate", "sqlite3.connect")):
            os.write(2, f"refused, outside the temporary folder: {event} {p!r}\n".encode())
            os._exit(3)


sys.addaudithook(_only_temp)
from bridge import config  # noqa: E402

STATE = os.path.join(home, "state")
assert os.path.realpath(config.BRIDGE_DB) == os.path.join(STATE, "bridge.db"), config.BRIDGE_DB

from bridge import experimental, node_peer, node_trust, store  # noqa: E402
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


# ── chats ───────────────────────────────────────────────────────────────────
def make(title, **k):
    sid = store.create_session(CHAT, "/shop", cwd=os.path.join(base, "shop"), **k)["id"]
    store.rename(sid, title)
    return sid


basket = make("Basket rules", origin="dashboard")
copy = make("From another machine", origin="mirror:" + "9" * 32)
team = make("A teammate's", origin="team:sample")
helper = make("A helper", origin="dashboard")
with closing(store._connect()) as c, c:
    c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (basket, helper))
for n, sid in enumerate((basket, copy, team, helper)):
    store.start_turn(sid, f"{n + 10:032x}", "Look at it", [])
    store.finish_turn(f"{n + 10:032x}", "done", 0.0, 1)

# ── names ───────────────────────────────────────────────────────────────────
ask("a name at work", "POST", f"sessions/{basket}/retitle", {"title": "New"}, "work")
ask("a new name", "POST", f"sessions/{basket}/retitle", {"title": "  Basket and stock rules "})
ask("a name of 81 letters", "POST", f"sessions/{basket}/retitle", {"title": "ü" * 81})
ask("a name for no chat", "POST", "sessions/nowhere/retitle", {"title": "New"})
ask("a name for a teammate's chat", "POST", f"sessions/{team}/retitle", {"title": "New"})
ask("a name for a copy", "POST", f"sessions/{copy}/retitle", {"title": "New"})

# ── out of the lists, and back ──────────────────────────────────────────────
ask("the lists", "GET", "sessions")
ask("an open chat", "GET", f"sessions/{basket}?tail=1")
ask("archived at work", "POST", f"sessions/{basket}/lifecycle", {"lifecycle": "done"}, "work")
ask("archived as done", "POST", f"sessions/{basket}/lifecycle", {"lifecycle": "done"})
row = ask("an archived chat", "GET", f"sessions/{basket}?tail=1")["session"]
assert row["archived"] == 1 and row["lifecycle"] == "done"
assert not store.get_session(helper)["archived"], "lifecycle leaves its helpers"
assert basket not in [s["id"] for s in ask("the lists without it", "GET", "sessions")["sessions"]]
assert basket in [s["id"] for s in ask("the history with it", "GET", "history?archived=1")["sessions"]]
ask("archived as abandoned", "POST", f"sessions/{basket}/lifecycle", {"lifecycle": "abandoned"})
ask("reopened", "POST", f"sessions/{basket}/lifecycle", {"lifecycle": None})
assert store.get_session(basket)["archived"] == 0 and store.get_session(basket)["lifecycle"] is None
ask("a word it doesn't know", "POST", f"sessions/{basket}/lifecycle", {"lifecycle": "finished"})
ask("no such chat", "POST", "sessions/nowhere/lifecycle", {"lifecycle": "done"})
# Why the app never sends this one: the helper goes along, and reopening the chat leaves it there.
ask("the other archive", "POST", f"sessions/{basket}/archive", {})
assert store.get_session(helper)["archived"] == 1
store.set_lifecycle(basket, None)
assert store.get_session(helper)["archived"] == 1, "nothing brings a helper back"

# ── what the review reads ───────────────────────────────────────────────────
ask("what is busy", "GET", "running")
ask("the queue", "GET", f"queue?session={basket}")
experimental.enabled = lambda: False
ask("automations, switched off", "GET", "automations")
ask("a Butler's board, switched off", "GET", f"butler?session={basket}")
experimental.enabled = lambda: True
ask("automations", "GET", "automations")
ask("automations at work", "GET", "automations", None, "work")
ask("the board of a chat that is no Butler", "GET", f"butler?session={basket}")

# ── what archiving does to a wait, and to a check that still runs ───────────
# The bridge's own waits.py, check_waits.py, timed_waits.py and runner status. Stand-ins: the queue only writes
# down what it is given, nobody is notified, and a finished turn is a Job that never had a process.
from bridge import channel, check_waits, queue_manager, runner, timed_waits, waits  # noqa: E402

kept, queued = len(log), []
queue_manager.enqueue = lambda sid, **k: queued.append((sid, k["sent_by"])) or f"q{len(queued)}"
runner.notify_woken = lambda *a, **k: None


def ended(sid, result, ago=0.0):
    """Its newest turn, over, with these last words."""
    job = runner.Job(os.urandom(16).hex(), CHAT, sid)
    job.status, job.result, job.elapsed = "done", result, 3
    job.last_at = time.time() - ago
    with runner._jobs_lock:
        for j in [j for j, x in runner._jobs.items() if x.store_session_id == sid]:
            del runner._jobs[j]
        runner._jobs[job.id] = job
    return job


def status(sid):
    return ask("", "GET", "running")["status"].get(sid) or {}


def waiting_for(target, waiter):
    busy, waits._busy = waits._busy, lambda chat: {target: {"state": "working", "label": "working"}}
    assert waits.add(CHAT, waiter, target, "merge it").startswith("Waiting on")
    waits._busy = busy


def hide(sid, route, on=True):
    ask("", "POST", f"sessions/{sid}/{route}", {"lifecycle": "done"} if route == "lifecycle" else {}) if on \
        else ask("", "POST", f"sessions/{sid}/lifecycle", {"lifecycle": None})


for route in ("lifecycle", "archive"):
    target, waiter = make(f"Waited for, {route}", origin="dashboard"), make(f"Waits, {route}", origin="dashboard")
    # Left alone, the end of the turn wakes the one that waits.
    waiting_for(target, waiter)
    waits.target_ended(ended(target, "All done."))
    assert queued == [(waiter, "mystical:wait")] and not waits.get(waiter), queued
    queued.clear()
    # The route touches no wait. The next look at what is busy, by any screen, throws it away.
    waiting_for(target, waiter)
    assert status(waiter)["on"] == target
    hide(target, route)
    assert waits.get(waiter), "the route itself only writes the chat's row"
    hide(target, route, on=False)
    assert status(waiter)["on"] == target, "reopened before anybody looked: it still waits"
    hide(target, route)
    assert status(waiter) == {} and waits.get(waiter) is None
    hide(target, route, on=False)
    waits.target_ended(ended(target, "All done."))
    assert waits.get(waiter) is None and queued == [], "reopening doesn't bring it back, and nobody is woken or told"
    # A chat that ended on a question hides its own wait for two hours.
    waiting_for(target, waiter)
    ended(waiter, "Shall I also tidy up?")
    assert status(waiter)["state"] == "asking" and "on" not in status(waiter)
    ended(waiter, "Shall I also tidy up?", ago=2 * 3600 + 1)
    assert status(waiter)["on"] == target
    waits.drop(waiter)

    # A check that outlives its call. Left alone, its verdict is the chat's next turn.
    def check(sid, archived):
        cid = check_waits.start(store.get_session(sid), "npm test")
        check_waits.began(cid)
        check_waits.defer(cid)
        if archived:
            hide(sid, route)
        # What gateway_tools._run_checks does when the process is over: the card, then the verdict.
        channel._journal(store.get_session(sid), {"type": "checks", "id": cid, "command": "npm test", "ok": False, "code": 1, "ms": 5000,
                                                  "passed": 1, "failed": 1, "skipped": 0, "new": ["basket"], "known": [], "log": "", "tail": ""})
        assert check_waits.finish(cid, "failed", "1 failed")
        cards = [e for e in ask("", "GET", f"sessions/{sid}?tail=1")["events"] if e["type"] == "checks" and e["id"] == cid]
        return check_waits._d["checks"][cid], cards

    store.start_turn(target, os.urandom(16).hex(), "Run the tests", [])
    rec, cards = check(target, False)
    assert queued == [(target, "mystical:checks-failed")] and len(cards) == 1
    queued.clear()
    rec, cards = check(target, True)
    assert queued == [], "archived: no message, no turn"
    assert len(cards) == 1 and rec["text"] == "1 failed" and rec["state"] == "failed", "the result itself is in the chat"
    hide(target, route, on=False)
    check_waits.resume()                    # and a restart sends only what is marked unsent
    assert rec["delivered"] and queued == [], "marked as delivered, so reopening doesn't send it either"

    # What the phone reads of a busy chat that the list leaves out: rows, and nothing said in it.
    bare = ask("", "GET", f"sessions/{target}?cursor=1000000000000")
    assert bare["events"] == [] and bare["turns"][-1]["started"] and bare["session"]["id"] == target

    # A wait for a time that has come: it is over, and nobody hears.
    for archived in (False, True):
        timed_waits._waits[target] = {"chat_id": CHAT, "kind": "time", "then": "look", "since": time.time() - 9, "at": time.time() - 1, "cwd": base}
        if archived:
            hide(target, route)
        timed_waits._tick()
        assert not timed_waits.pending(target) and queued == ([] if archived else [(target, "mystical:wait")])
        queued.clear()
del log[kept:]
print("effects: either route ends another chat's wait at the next status read, and drops the message of a check; its card stays")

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
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    allowed_out.add(os.path.realpath(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/chatManagement/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + '\n]\n}\n')
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        kept = json.load(f)
    want = kept["answers"]
    off = [a["name"] for a, b in zip(want, json.loads(json.dumps(got))) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
print("isolated: database and queue file resolved to <temp>/state, and this process wrote nowhere else")
sys.stdout.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
