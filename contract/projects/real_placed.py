"""Where a phone's message to an existing chat goes, as the desktop's own code has it.

    python3 -B contract/projects/real_placed.py <a checkout>       compare
    python3 -B contract/projects/real_placed.py <a checkout> --write

The sibling of real_answers.py, for chats whose turns run on another paired machine, came back
from one, are only copied from one, or work in a folder inside a checkout or outside the projects
folder. The real node port's gate, dashboard routes, session rows, runner.start_streaming_job,
queue and node_run run on invented rows in one temp folder. Not real: the phone's signature, the
other machine (every call to it is written down and answered here) and the agent (a turn on the
desktop itself is refused after its folder is worked out, which is written down). A prompt that arrives at the other machine is also given
to the real run route here, as that machine's own, to see where it runs there. placed.json keeps
what came of it, and placed.check.ts holds the phone to it. Give it the desktop's version that is
to be compared: the bridge in this checkout can be older.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-placed-")
home = os.path.realpath(tmp.name)
base, bin_, STATE = (os.path.join(home, n) for n in ("work", "bin", "state"))
for d in (base, bin_, STATE):
    os.makedirs(d)
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base, BRIDGE_DB=os.path.join(STATE, "bridge.db"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="", EXPLAIN_COMMANDS_ENABLE="0",
    MYSTICAL_UX_DIR=os.path.join(home, "ux"), GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com")


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.path.insert(0, root)
sys.dont_write_bytecode = True


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def repo(path, sub=""):
    os.makedirs(os.path.join(path, sub))
    with open(os.path.join(path, sub, "a.txt"), "w", encoding="utf-8") as f:
        f.write("a\n")
    git(path, "init", "-q")
    git(path, "add", ".")
    git(path, "commit", "-q", "-m", "start")


shop, notes = os.path.join(base, "shop"), os.path.join(home, "elsewhere", "notes")
repo(shop, "packages/till")
repo(notes, "drafts")
tidy = os.path.join(base, ".worktrees", "shop", "tidy")
git(shop, "worktree", "add", "-q", "-b", "wt/tidy", tidy)

from bridge import config  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(STATE, "bridge.db"), config.BRIDGE_DB
from bridge import cmdexplain, node_client, node_peer, node_run, node_trust, queue_manager, roots, runner, state, store, titler  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE, OTHER = config.DASH_CHAT_ID, "f0" * 16, "0e" * 16
ME = node_trust.node_id()
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
paired = {OTHER: {"id": OTHER, "name": "Laptop"}}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
node_trust.remote = lambda nid: paired.get(nid)
node_trust.remotes = lambda: list(paired.values())
store.default_disabled_tools = lambda: []
titler.kick = lambda *a, **k: None
cmdexplain.claim = lambda job, card: card
runner._announce_end = lambda *a, **k: None
sent, ran_in, folder_there = [], [], {"gone": False}


def api(node, method, path, body=None, **k):
    """The other machine. It takes a prompt, unless that names a folder that is gone there (its own _run)."""
    if method == "POST" and path == "/local/run":
        sent.append({"to": "the other machine" if node == OTHER else node, "session": body["session_id"], "project": body["project"], "cwd": body.get("cwd"), "prompt": body["prompt"].split("\n")[-1]})
        if body.get("cwd") and folder_there["gone"]:
            raise node_client.NodeError(f"its folder {body['cwd']} is gone there", 410)
        return {"job_id": "9" * 32, "session_id": body["session_id"]}
    if path == f"/local/run/{'9' * 32}/steer":
        sent.append({"to": "the turn that runs on the other machine", "turn": "9" * 32, "prompt": body["text"]})
        return {}
    if path == "/local/run/" + "9" * 32:
        return {"status": "done", "events": [], "pending": [], "next_cursor": 0, "now": time.time()}
    return {}


node_client.api = api
real_context = runner._finalize_run_context


def context(session, project_dir, **k):
    out = real_context(session, project_dir, **k)
    ran_in.append(out[1])
    raise RuntimeError("no agent here")


runner._finalize_run_context = context


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def ask(method, sub, body=None, level="admin"):
    """The phone's request, through the port's own gate."""
    from urllib.parse import parse_qs, urlparse
    peer["level"], box = level, {}
    dash._sessions_cache.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""

    def forward(m, local, b, _p):
        d, u = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box), urlparse(local)
        if m == "GET":
            d._get_api(u.path, parse_qs(u.query))
        else:
            d._post_api(u.path, json.loads(b or b"{}"))

    h._forward = forward
    h._handle(method)
    return box


def desktop(path, body, via=None):
    """The managing desktop's own page (no `via`), or a prompt another machine passes on."""
    box = {}
    dash._sessions_cache.clear()
    _handler(dash.Handler, path, {"X-Mystical-Via-Node": via} if via else {}, box)._post_api(path, body)
    return box


def settled(sid):
    until = time.time() + 20
    while state.is_running(sid) and time.time() < until:
        time.sleep(0.02)
    assert not state.is_running(sid), "a turn that doesn't end"


def chat(title, project="/shop", cwd=shop, origin="dashboard"):
    s = store.create_session(CHAT, project, origin=origin, cwd=cwd, permission_mode="default")
    store.rename(s["id"], title)
    return s["id"]


def away(sid, project="/till", session="7" * 32, cwd=None):
    m = node_run.set_node(store.get_session(sid), OTHER, project)
    if session:
        m["remote"][OTHER] = session
    if cwd:
        m["cwd"] = {OTHER: cwd}
    store.set_node(sid, m)
    return sid


cases = {}


def case(name, sid, *, level="admin", body=None):
    """The rows a phone reads for this chat, what its message came to, and where the turn went."""
    row = next((s for s in ask("GET", "sessions")["body"]["sessions"] if s["id"] == sid), None)
    page = ask("GET", f"sessions/{sid}?tail=1", level=level)
    project = (row or store.get_session(sid))["project"]
    from urllib.parse import quote
    trees = ask("GET", "git/worktrees?project=" + quote(project, safe=""))
    sent.clear()
    ran_in.clear()
    try:
        got = ask("POST", "run", {"session_id": sid, "project": project, "prompt": "Go on", "pick_once": True, **(body or {})}, level)
        got = {"status": got["status"], **({"error": got["body"]["error"]} if "error" in got["body"] else {})}
    except RuntimeError:      # the desktop's own turn: its folder is known, and there is no agent
        got = {"status": 200}
        state.release_run(sid)
    settled(sid)
    turns = store.turns_of(sid)
    keep = ("id", "project", "cwd", "work_cwd", "node", "node_project", "mirror", "origin", "butler", "missing")
    errors = [e["message"] for t in turns[-1:] for e in store.events_of_turn(sid, t["id"]) if e.get("type") == "error"]
    cases[name] = {"list": {k: row[k] for k in keep if k in row} if row else None,
                   "page": {"status": page["status"], "body": {"session": {k: v for k, v in page["body"]["session"].items() if k in keep}} if page["status"] == 200 else page["body"]},
                   "trees": {"status": trees["status"], "body": trees["body"]},
                   "run": got, "sent": [dict(x) for x in sent], "ran": list(ran_in), "ended": turns[-1]["status"] if turns and not ran_in else None, **({"said": errors} if errors else {})}


projects = None
roots.add(notes)
outside = "/" + os.path.relpath(notes, base)
case("on the desktop", chat("Here"))
back = away(chat("Came back"))
node_run.set_node(store.get_session(back), "")
case("came back", back)
case("on the other machine", away(chat("There")))
case("on the other machine, a Butler's task", away(chat("A task", cwd=None, origin="butler"), project="/shop"))
helper = away(chat("A helper"), cwd="/home/you/there/.worktrees/till/help")
case("on the other machine, in a folder of its own", helper)
folder_there["gone"] = True
case("on the other machine, its own folder gone there", helper)
folder_there["gone"] = False
case("on the other machine, a folder of the desktop named", away(chat("Named")), body={"cwd": shop})
case("on the other machine, a folder nobody has named", away(chat("Named wrong")), body={"cwd": shop + "/nowhere"})
lost = away(chat("Unpaired"))
paired.clear()
case("on a machine that isn't paired any more", lost)
paired[OTHER] = {"id": OTHER, "name": "Laptop"}
store.upsert_mirror(CHAT, "c" * 32, "/shop", "Theirs", time.time(), time.time(), {"id": OTHER, "project": {OTHER: "/till"}, "remote": {OTHER: "c" * 32}, "mirror": {"node": OTHER, "cursor": 0}})
case("a copy of the other machine's", "c" * 32)
case("on the other machine, at work", away(chat("Not its own")), level="work")
case("on the other machine, made by this phone, at work", away(chat("Its own", origin=f"node:{PHONE}")), level="work")
case("on the other machine, made by this phone, at run", away(chat("Its own, at run", origin=f"node:{PHONE}")), level="run")
till = os.path.join(shop, "packages", "till")
case("a folder inside the project", chat("Inside", cwd=till), body={"cwd": till})
inner = os.path.join(tidy, "packages", "till")
case("a folder inside a worktree", chat("Inside a worktree", cwd=inner), body={"cwd": inner})
case("a folder inside the project, gone", chat("Inside, gone", cwd=till + "-gone"), body={"cwd": till + "-gone"})
case("a folder inside the project, gone and not named", chat("Inside, gone, not named", cwd=till + "-gone"))
case("a project outside", chat("Outside", project=outside, cwd=notes), body={"cwd": notes})
case("a folder inside a project outside", chat("Outside, inside", project=outside, cwd=os.path.join(notes, "drafts")), body={"cwd": os.path.join(notes, "drafts")})
projects = {k: v for k, v in ask("GET", "projects")["body"].items() if k in ("base", "projects")}
with open(roots._file(), "w", encoding="utf-8") as f:
    f.write("[]")
os.utime(roots._file(), (1, 1))
case("a project outside, not allowed any more", chat("Outside, shut", project=outside, cwd=notes), body={"cwd": notes})
case("a project outside, not allowed any more and not named", chat("Outside, shut, not named", project=outside, cwd=notes))

# What waits in the queue: started by the desktop later, wherever the chat is by then.
queued = {}


def later(name, sid, change):
    ask("POST", "queue/pause", {"session_id": sid})
    got = ask("POST", "queue/enqueue", {"session_id": sid, "project": "/shop", "text": "Later"})
    assert got["status"] == 200, got
    change()
    sent.clear()
    ran_in.clear()
    try:
        ask("POST", "queue/resume", {"session_id": sid})
    except RuntimeError:
        pass
    time.sleep(0.1)
    if ran_in:
        state.release_run(sid)
    settled(sid)
    queued[name] = {"item": sorted(k for k in got["body"]["items"][0] if k in ("cwd", "folder", "node", "project")), "sent": [dict(x) for x in sent], "ran": list(ran_in)}


# The chat is changed after the phone's last read: while the desktop's own relevance check runs, or before the prompt gets there.
from bridge import relevance  # noqa: E402

raced, gate = {}, relevance.gate


def race(name, sid, change, body=None):
    sent.clear()
    ran_in.clear()
    relevance.gate = lambda *a, **k: change()
    try:
        got = ask("POST", "run", {"session_id": sid, "project": "/shop", "prompt": "Go on", **(body or {})})["status"]
    except RuntimeError:
        got = 200
        state.release_run(sid)
    relevance.gate = gate
    settled(sid)
    raced[name] = {"status": got, "sent": [dict(x) for x in sent], "ran": list(ran_in)}


r = chat("Raced")
race("on the desktop, on the other machine by then", r, lambda: away(r) and None)
r1 = away(chat("Raced back"))
race("on the other machine, back on the desktop by then", r1, lambda: node_run.set_node(store.get_session(r1), "") and None)
r2 = away(chat("Raced project"))
race("on the other machine, in another project by then", r2, lambda: away(r2, project="/other", session="8" * 32) and None)
r3 = away(chat("Raced unpaired"))
race("on the other machine, not paired by then", r3, lambda: paired.clear())
paired[OTHER] = {"id": OTHER, "name": "Laptop"}

# A turn on the desktop itself, whose folder is another matter by then. The folder was named, and there, when the prompt came in.
late, lost_tree = (os.path.join(base, ".worktrees", "shop", n) for n in ("late", "lost"))
for tree in (late, lost_tree):
    git(shop, "worktree", "add", "-q", "-b", "wt/" + os.path.basename(tree), tree)
roots.add(notes)
r4 = chat("Raced outside", project=outside, cwd=notes)


def take_back():
    with open(roots._file(), "w", encoding="utf-8") as f:
        f.write("[]")
    os.utime(roots._file(), (2, 2))
    assert ask("POST", "run", {"session_id": r4, "project": outside, "prompt": "Go on", "cwd": notes})["status"] == 410, "asked anew it is a no"


race("in a project outside, not allowed any more by then", r4, take_back, {"project": outside, "cwd": notes})
r5 = chat("Raced checkout", cwd=late)
race("in a worktree, in another checkout by then", r5, lambda: store.set_cwd(r5, shop), {"cwd": late})
r6 = chat("Raced removed", cwd=lost_tree)
race("in a worktree, removed by then", r6, lambda: git(shop, "worktree", "remove", "--force", lost_tree), {"cwd": lost_tree})
r7 = chat("Raced branch", cwd=late)
race("in a worktree, on another branch by then", r7, lambda: git(late, "checkout", "-q", "-b", "wt/other"), {"cwd": late})
r8 = away(chat("Raced, came back"))
node_run.set_node(store.get_session(r8), "")
race("came back, on the other machine again by then", r8, lambda: away(r8) and None)

# A chat whose turn runs. What each action comes to, and whose it is.
busy = {}


def live(sid):
    tid = os.urandom(16).hex()
    store.start_turn(sid, tid, "Work", [], runtime=f"node:{OTHER}")
    j = node_run._job_class()(tid, CHAT, sid, node=OTHER)
    j.remote_job, j.remote_sid = "9" * 32, "7" * 32
    assert state.acquire_run(sid, CHAT)
    runner._register(j)
    return j


def act(name, do):
    sent.clear()
    ran_in.clear()
    got = do()
    body = got["body"]
    busy[name] = {"status": got["status"], **({"error": body["error"]} if body.get("error") else {}), "sent": [dict(x) for x in sent], "ran": list(ran_in),
                  "queue": [i["status"] for i in body["items"]] if "items" in body else None}
    return body


def over(j, sid):
    queue_manager.pause(sid)
    j.status = "done"
    j.exited.set()
    state.release_run(sid)


for who, sid in (("a task", away(chat("Busy task", origin="butler"))), ("a Butler", away(chat("Busy Butler")))):
    if who == "a Butler":
        store.set_session_field(sid, "butler", json.dumps({"since": 1, "by": "you"}))
    j = live(sid)
    act(f"{who}, the phone's plain send", lambda: ask("POST", "run", {"session_id": sid, "project": "/shop", "prompt": "Go on"}))
    assert not queue_manager.snapshot(sid)["items"], "a busy desktop queues nothing by itself"
    act(f"{who}, the phone adds to that turn", lambda: ask("POST", f"run/{j.id}/steer", {"text": "Also this"}))
    act(f"{who}, the phone changes its machine while it runs", lambda: ask("POST", "nodes", {"action": "session_node", "session_id": sid, "node": ""}))
    act(f"{who}, the managing desktop changes its machine while it runs", lambda: desktop("/local/nodes", {"action": "session_node", "session_id": sid, "node": ""}))
    got = act(f"{who}, queued on the managing desktop", lambda: desktop("/local/queue/enqueue", {"session_id": sid, "project": "/shop", "text": "Later"}))
    if who == "a task":
        act("a task, a queued prompt sent into the turn there", lambda: desktop("/local/queue/steer", {"session_id": sid, "item_id": got["item_id"]}))
    over(j, sid)
    act(f"{who}, the phone adds to a turn that is over", lambda: ask("POST", f"run/{j.id}/steer", {"text": "Too late"}))


# A copy of the other machine's chat, busy there: its queue is the managing desktop's, and what it sends names no folder.
def git_gone(path):
    git(shop, "worktree", "remove", "--force", path)


q = away(chat("Queued there"))
later("on the other machine", q, lambda: None)
queue_manager.pause("c" * 32)
desktop("/local/queue/enqueue", {"session_id": "c" * 32, "project": "/shop", "text": "Later"})
sent.clear()
desktop("/local/queue/resume", {"session_id": "c" * 32})
settled("c" * 32)
queued["a copy, from the managing desktop's own queue"] = {"item": [], "sent": [dict(x) for x in sent], "ran": []}
q = away(chat("Queued, came back"))
later("on the other machine, back on the desktop by then", q, lambda: node_run.set_node(store.get_session(q), ""))
q = away(chat("Queued, another place"))
later("on the other machine, in another project by then", q, lambda: away(q, project="/other", session="8" * 32))
q = away(chat("Queued, folder gone there"), cwd="/home/you/there/.worktrees/till/help")
folder_there["gone"] = True
later("on the other machine, its own folder gone by then", q, lambda: None)
folder_there["gone"] = False
q = chat("Queued in a worktree", cwd=tidy)
later("in a worktree, gone by then", q, lambda: git_gone(tidy))

# On the machine that runs it: the worktree of that chat is gone when the prompt gets there.
arrived = {}
for name, named in (("its folder named", True), ("no folder named", False)):
    there = chat("From the other", cwd=tidy, origin=f"node:{OTHER}")
    ran_in.clear()
    try:
        got = desktop("/local/run", {"session_id": there, "project": "/shop", "prompt": "Go on", "force": True, **({"cwd": tidy} if named else {})}, OTHER)
    except RuntimeError:
        got = {"status": 200, "body": {}}
        state.release_run(there)
    arrived[name] = {"status": got["status"], **({"error": got["body"]["error"]} if "error" in got["body"] else {}), "ran": list(ran_in)}

# A chat stopped at a usage limit: its card answered with Wait, not answered, or kept stopped. Then the reset comes.
from bridge import limits, wakes  # noqa: E402

waited, limits._arm_locked = {}, lambda target: None   # no timer: the reset is played below
limits.online = lambda: True                           # and the network is there then
wakes.cut_since = lambda *a, **k: False


def parked(sid):
    e = limits.parked().get(sid)
    return {"kind": e["kind"], "slot": e["slot"], "in": round(e["at"] - e["since"], -2), "offer": bool(e["offer"])} if e else {}


def reset(name, sid, op=None, change=None):
    assert limits.defer(sid, CHAT, shop, slot=1, reset_at=time.time() + 3600)
    limits.offer(sid, [{"kind": "account", "slot": 2, "label": "Account 2"}])
    was = parked(sid)
    got = ask("POST", "notices", {"op": op, "session": sid}) if op else None
    now = parked(sid)
    if change:
        change()
    sent.clear()
    ran_in.clear()
    for e in limits._pending.values():
        e["at"] = 0
    limits._fire(notify=lambda *a, **k: None)     # its real start; a turn here ends at the folder, as above
    if ran_in:
        state.release_run(sid)
    settled(sid)
    waited[name] = {"status": got["status"] if got else None, "before": was, "after": now, "ran": list(ran_in), "sent": [dict(x) for x in sent]}


def came_back(title):
    sid = away(chat(title))
    node_run.set_node(store.get_session(sid), "")
    return sid


for who, make in (("on the desktop", lambda: chat("Limit")), ("came back", lambda: came_back("Limit, back")), ("a folder inside the project", lambda: chat("Limit, inside", cwd=till))):
    reset(f"{who}, answered Wait", make(), "limit")
    reset(f"{who}, not answered", make())
    reset(f"{who}, kept stopped", make(), "unpark")
w = came_back("Limit, away again")
reset("came back, away again by the reset, not answered", w, change=lambda: away(w))
w = chat("Limit, gone", cwd=till)
reset("a folder inside the project, gone by the reset, not answered", w, change=lambda: shutil.rmtree(till))

ids = {ME: "d" * 32, PHONE: PHONE, OTHER: OTHER}


def plain(x):
    if isinstance(x, dict):
        return {plain(k): plain(v) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"(?<![0-9a-f])([0-9a-f]{32})(?![0-9a-f])", lambda m: m[0] if len(set(m[0])) < 3 else ids.setdefault(m[0], f"{len(ids):032x}"), x)
        return re.sub(r"^[0-9a-f]{10}$", "1111111111", x)
    return x


got = plain({"desktop": ME, "phone": PHONE, "other": OTHER, "projects": projects, "cases": cases, "queued": queued, "raced": raced, "busy": busy, "arrived": arrived, "waited": waited})
file = os.path.join(here, "placed.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        json.dump({"about": "Written by contract/projects/real_placed.py from the bridge's own code. Do not edit.", **got}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print(f"wrote {len(cases)} chats and {len(queued)} queued prompts")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    want.pop("about")
    off = [k for k in want if want[k] != got.get(k)]
    assert not off, f"not as recorded: {off}: {[n for k in ('cases', 'queued', 'raced', 'busy', 'arrived', 'waited') for n in want[k] if want[k][n] != got[k].get(n)]}"
    print(f"ok: {len(cases)} chats and {len(queued)} queued prompts as recorded")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)
