"""What the bridge's own handlers answer about flows, parts, council, goals, plans, lists and spin-offs.

    python3 -B contract/flows/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/flows/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes on an invented project, and keeps
the answers in answers.json; flows.check.ts holds the client and the mock to them. Not real: the
signature (the phone is let in by hand) and every agent, reviewer and small model, which are
stand-ins that start nothing. Every moment is recorded as 0.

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
import threading
import time as real_time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-flows-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
bin_ = os.path.join(home, "bin")
os.makedirs(base)
os.makedirs(bin_)
for tool in ("git", "bash", "sh"):
    os.symlink(shutil.which(tool), os.path.join(bin_, tool))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base, TZ="Europe/Amsterdam",
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com",
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com")
real_time.tzset()
os.makedirs(os.path.join(home, "state"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


shop = os.path.join(base, "shop")
os.makedirs(shop)
git(shop, "init", "-q")
git(shop, "commit", "-q", "--allow-empty", "-m", "start")
sys.path.insert(0, root)

from bridge import channel, chatplan, council, experimental, machine, node_peer, node_trust, paths, queue_manager, runner, spinoffs, store, tickets, workrefine, worklist  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
machine.list_running = lambda *a, **k: []
machine.live_session_ids = lambda *a, **k: set()
queue_manager.enqueue = lambda sid, **k: {"id": "q1", "session": sid}
channel.human_message = lambda *a, **k: None
council._spawn = lambda *a, **k: None
workrefine._answer = lambda *a, **k: None
started = []


class Job:
    """In an agent's place."""
    def __init__(self, sid):
        self.id, self.session_id, self.store_session_id, self.claude_session_id = "ab12" * 8, sid, sid, None
        self.status, self.result, self.refusal, self.pending, self.events = "running", "", None, None, []

    def add(self, e):
        self.events.append(e)


def _start(chat_id, prompt, images, project=None, **kw):
    started.append({"prompt": prompt, **kw})
    return Job(kw.get("session_id"))


runner.start_streaming_job = _start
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


def ask(name, method, sub, body=None, level="admin", keep=None):
    """`keep`: the only fields of the answer to record."""
    peer["level"] = level
    box = {}
    dash._sessions_cache.clear()            # what do_POST does before every write
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    got = box.get("body")
    if keep:
        box["body"] = {k: got[k] for k in keep}
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return got



def drop(x, *ks):
    return {k: v for k, v in x.items() if k not in ks}


CHAT = 555
s = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop, permission_mode="acceptEdits")
sid = s["id"]
store.rename(sid, "Split the basket rules")
BRIEF = ("id", "title", "project", "node", "agent", "permission_mode", "model", "effort", "branch", "worktree", "goal", "archived", "profile_id", "account")
READS = (f"session/brief?session={sid}", "flows", f"flow?session={sid}", f"council/{sid}", f"worklist?session={sid}", f"spinoffs?session={sid}", f"git-level?session={sid}", "experimental")
WRITES = ("flow/step", "flow/auto", "flow/review", "flows", "tickets/approve", "tickets/decline", "tickets/build", "tickets/go", "tickets/retry", f"council/{sid}", f"sessions/{sid}/goal", f"sessions/{sid}/goal/act",
          "worklist/add", "worklist/update", "worklist/remove", "worklist/reorder", "worklist/start", "worklist/refine/send", "worklist/refine/accept", "worklist/plan/whole", "worklist/plan/ask", "worklist/plan/sooner",
          "worklist/plan/skip", "worklist/plan/task", "spinoffs/start", "spinoffs/park", "spinoffs/follow", "route")
for lv in ("run", "work"):
    for r in READS:
        ask(f"read {r.split('?')[0].replace(sid, '<id>')} at {lv}", "GET", r, None, lv)
    for w in WRITES:
        ask(f"write {w.replace(sid, '<id>')} at {lv}", "POST", w, {}, lv)
ask("Experimental off", "GET", "experimental")
ask("the list with Experimental off", "GET", f"worklist?session={sid}")
ask("a task with Experimental off", "POST", "worklist/add", {"session_id": sid, "items": [{"title": "x"}]})
ask("spin-offs with Experimental off", "POST", "spinoffs/follow", {"session_id": sid, "card": "x", "on": True})
experimental.set_enabled(True)

# ── the chat, its settings, its goal ────────────────────────────────────────
def brief(name):
    got = ask(name, "GET", f"session/brief?session={sid}")
    log[-1]["body"] = {"session": {k: got["session"][k] for k in BRIEF}}


brief("the chat")
ask("the chat's Git level", "GET", f"git-level?session={sid}", keep=("level", "source"))
ask("the project's Git level", "GET", "git-level?project=%2Fshop", keep=("level", "source"))
ask("the flows", "GET", "flows")
ask("a switch", "POST", "flows", {"flow": "fix", "key": "next", "value": False})
ask("a step off", "POST", "flows", {"flow": "fix", "key": "step", "step": "retro", "value": False})
ask("a fixed step off", "POST", "flows", {"flow": "fix", "key": "step", "step": "diagnose", "value": False})
ask("the switch back", "POST", "flows", {"flow": "fix", "key": "next", "value": True})
ask("a flow while they are off", "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "x", "pick_once": True, "flow": "build", "by": "you"})
ask("a command while flows are off", "POST", "route", {"project": "/shop", "text": "Add a coupon field to the basket"})
ask("flows switched on", "POST", "flows", {"key": "on", "value": True})


def kept():
    """Every file the bridge has in this folder, to see that a suggestion leaves none and changes none."""
    return {p: open(p, "rb").read() for d, _, fs in os.walk(home) for f in fs if os.path.isfile(p := os.path.join(d, f))}


n, before = len(started), kept()
ask("a command for something new", "POST", "route", {"project": "/shop", "text": "Add a coupon field to the basket"})
ask("a command for a fault", "POST", "route", {"project": "/shop", "text": "The basket total is broken after a reload"})
ask("no command for these words", "POST", "route", {"project": "/shop", "text": "Good morning, basket"})
assert len(started) == n and kept() == before, "asking for a command did something"
goal = f"sessions/{sid}/goal"
ask("a goal set", "POST", goal, {"objective": "All rules have a test"})
ask("a goal changed", "POST", goal + "/act", {"action": "edit", "objective": "All rules have two tests"})
ask("a goal met", "POST", goal + "/act", {"action": "done"})
ask("a goal kept going", "POST", goal + "/act", {"action": "keep"})
brief("the chat with a goal")
ask("a goal cleared", "POST", goal, {"objective": ""})

# ── a flow, its steps, its parts ────────────────────────────────────────────
ask("no flow", "GET", f"flow?session={sid}")
ask("a step without a flow", "POST", "flow/step", {"session": sid, "to": ""})
RUN = {"session_id": sid, "project": "/shop", "prompt": "Split the rules", "pick_once": True}
ask("a flow without who picked it", "POST", "run", {**RUN, "flow": "build"})
ask("a flow with a command", "POST", "run", {**RUN, "prompt": "/x", "flow": "build", "by": "you"})
ask("Bold without Design", "POST", "run", {**RUN, "flow": "build", "by": "you", "bold": True})
n = len(started)
ask("a flow started", "POST", "run", {**RUN, "flow": "build", "by": "you", "permission_mode": "bypassPermissions", "model": "opus", "effort": "max"})
assert len(started) > n, log[-1]
sent = started[n]
log[-1]["got"] = {k: sent.get(k) for k in ("prompt", "flow", "flow_by", "permission_mode", "model", "effort")}
turn = store.begin_turn(sid, "Split the rules") if hasattr(store, "begin_turn") else ""
paths.claude_path(sid, "build", "It touches every rule.", None, "")
ask("a flow", "GET", f"flow?session={sid}")
ask("its steps held", "POST", "flow/auto", {"session": sid, "on": False})
ask("a step that isn't there", "POST", "flow/step", {"session": sid, "to": "nowhere"})
ask("a step ahead", "POST", "flow/step", {"session": sid, "to": "spec"})
ask("no review to pass", "POST", "flow/review", {"session": sid})
folder = os.path.join(shop, ".scratch", "basket-rules")
os.makedirs(folder)
at = paths.get(sid)["at"]
part = lambda title, status, by=(): {"title": title, "status": status, "blocked_by": list(by), "branch": "", "worktree": "", "session_id": "", "path": ""}  # noqa: E731
st = {"slug": "basket-rules", "parent_session": sid, "flow": "build", "flow_at": at, "checkout": shop, "feature_branch": "", "feature_checkout": "", "status": "approve", "merge_session": "",
      "tickets": {"1": part("Rounding", "queued"), "2": part("Discounts", "yours", ["1"])}}
tickets.save(folder, st)
tickets.register(folder, "/shop", "basket-rules")
ask("parts that wait for a yes", "GET", f"flow?session={sid}")
ask("parts of nobody", "POST", "tickets/approve", {"folder": "/nowhere"})
ask("parts declined", "POST", "tickets/decline", {"folder": folder})
ask("parts declined twice", "POST", "tickets/decline", {"folder": folder})
ask("parts approved too late", "POST", "tickets/approve", {"folder": folder})
ask("a part that isn't yours", "POST", "tickets/go", {"folder": folder, "n": "1"})
ask("a part that needs no other try", "POST", "tickets/retry", {"folder": folder, "n": "1"})
ask("a merge that needs no other try", "POST", "tickets/retry", {"folder": folder, "n": "merge"})
st["tickets"] = {"1": part("Rounding", "running"), "2": part("Discounts", "yours")}
st["status"] = "building"
tickets.save(folder, st)
ask("your part done", "POST", "tickets/go", {"folder": folder, "n": "2"})
ask("the flow skipped", "POST", "flow/step", {"session": sid, "to": ""})

# ── the council ─────────────────────────────────────────────────────────────
ask("no review yet", "GET", f"council/{sid}?full=1")
ask("a word it doesn't know", "POST", f"council/{sid}", {"action": "x"})
ask("rounds before any review", "POST", f"council/{sid}", {"action": "more"})
ask("advice before any review", "POST", f"council/{sid}", {"action": "advice"})

# ── the work list ───────────────────────────────────────────────────────────
W = {"session_id": sid}
ask("tasks added", "POST", "worklist/add", {**W, "items": [{"title": "Round once", "detail": "At the end."}, {"title": "Show the discount"}, {"title": "The coupon is lost"}]})
ask("a task waits", "POST", "worklist/update", {**W, "items": [{"id": "w2", "depends_on": ["w1"]}]})
ask("a waiting task started", "POST", "worklist/start", {**W, "id": "w2", "kind": "build"})
ask("a task moved", "POST", "worklist/reorder", {**W, "ids": ["w3", "w1", "w2"]})
ask("a task that is gone", "POST", "worklist/update", {**W, "items": [{"id": "w99", "title": "x"}]})
ask("a state set by hand", "POST", "worklist/update", {**W, "items": [{"id": "w1", "state": "doing"}]})
n = len(started)
ask("a blocker done", "POST", "worklist/update", {**W, "items": [{"id": "w1", "state": "done"}]})
assert len(started) == n + 1 and started[n]["flow"] == "build", "an edit didn't start the task behind it"
ask("a task started twice", "POST", "worklist/start", {**W, "id": "w2", "kind": "build"})
ask("a started task removed", "POST", "worklist/remove", {**W, "ids": ["w2"]})
ask("a task asked about", "POST", "worklist/refine/send", {**W, "id": "w3", "text": "Which page?"})
ask("a suggestion that isn't there", "POST", "worklist/refine/accept", {**W, "id": "w3", "at": 0})
ask("a task removed", "POST", "worklist/remove", {**W, "ids": ["w1"]})
chatplan._write(os.path.realpath(shop), sid, [{"title": "List the rules", "status": "completed"}, {"title": "Split them", "status": "pending"}], "plan")
got = ask("the list and the plan", "GET", f"worklist?session={sid}")
step = got["plan"]["steps"][1]["id"]
ask("a word about the plan", "POST", "worklist/plan/whole", {**W, "text": "Start with rounding."})
ask("a step sooner", "POST", "worklist/plan/sooner", {**W, "step": step})
ask("a step that is gone", "POST", "worklist/plan/skip", {**W, "step": "nope"})
ask("a step copied", "POST", "worklist/plan/task", {**W, "step": step})

# ── spin-offs ───────────────────────────────────────────────────────────────
spinoffs.offer(store.get_session(sid), Job(sid), {"items": [{"title": "Old coupons work", "why": "Seen on the way.", "brief": "Check the date.", "flow": "fix", "project": "/shop"}, {"title": "Say why", "flow": "build", "after": 1, "project": "/shop"},
                                                            {"title": "Nobody's", "flow": "fix", "project": "elsewhere"}]})
card = ask("the card", "GET", f"spinoffs?session={sid}")["cards"][0]["id"]
C = {**W, "card": card}
ask("a card not followed", "POST", "spinoffs/follow", {**C, "on": False})
ask("a row without the one before", "POST", "spinoffs/start", {**C, "rows": [{"n": 2, "project": "/shop", "flow": "build"}]})
ask("a row without a project", "POST", "spinoffs/start", {**C, "rows": [{"n": 3, "project": "", "flow": "fix"}]})
ask("a row parked", "POST", "spinoffs/park", {**C, "rows": [{"n": 1, "project": "/shop", "flow": "fix"}]})
ask("a row parked twice", "POST", "spinoffs/park", {**C, "rows": [{"n": 1, "project": "/shop", "flow": "fix"}]})

# ── what starts work without anybody's Start ────────────────────────────────
# `got` is what the desktop itself set going, by its own rules. Two projects, one part waiting in each.
other = os.path.join(base, "other")
os.makedirs(other)
git(other, "init", "-q")
git(other, "commit", "-q", "--allow-empty", "-m", "start")
sid2 = store.create_session(CHAT, "/other", origin="dashboard", cwd=other, permission_mode="acceptEdits")["id"]
went = []


def _part(folder, st, n):
    went.append([st["slug"], n])
    st["tickets"][n]["status"] = "running"


tickets._start_ticket = _part


def waiting(slug, chat, where):
    f = os.path.join(where, ".scratch", slug)
    os.makedirs(f, exist_ok=True)
    with open(os.path.join(f, "01-one.md"), "w", encoding="utf-8") as out:
        out.write("# 01: One\n")
    tickets.save(f, {"slug": slug, "parent_session": chat, "flow": "build", "flow_at": 0, "checkout": where, "feature_branch": "", "feature_checkout": "", "status": "building", "merge_session": "",
                     "tickets": {"01": {**part("One", "queued"), "path": os.path.join(f, "01-one.md")}}})
    tickets.register(f, "/" + os.path.basename(where), slug)


def switched(name, body):
    """One switch, with a part waiting in each project. The bridge starts them in a thread of its own."""
    waiting("in-shop", sid, shop)
    waiting("in-other", sid2, other)
    went.clear()
    before = set(threading.enumerate())
    ask(name, "POST", "flows", body)
    for th in set(threading.enumerate()) - before:
        th.join(30)
    log[-1].pop("body")
    log[-1]["got"] = {"started": sorted(went)}


switched("building in parts switched on", {"flow": "build", "key": "tickets", "value": True})
for key in ("next", "approve", "on"):
    switched(f"one flow's {key} switched off", {"flow": "build", "key": key, "value": False})
    switched(f"one flow's {key} switched on", {"flow": "build", "key": key, "value": True})
switched("all flows switched off", {"key": "on", "value": False})
W2 = {"session_id": sid2}
ask("tasks in a row", "POST", "worklist/add", {**W2, "items": [{"title": "First"}, {"title": "Second", "depends_on": ["w1"]}]})
log.pop()
ask("the second started ahead", "POST", "worklist/start", {**W2, "id": "w2", "kind": "fix"})
log.pop()
n = len(started)
ask("the first done with flows off", "POST", "worklist/update", {**W2, "items": [{"id": "w1", "state": "done"}]})
log[-1].pop("body")
log[-1]["got"] = {"started": [x["flow"] for x in started[n:]], "flows_on": paths.on()}
switched("all flows switched on", {"key": "on", "value": True})

# A finished task starts one on another project's list.
n = len(started)
first = worklist.file(shop, {"title": "Before"}, sid, {"session": sid}, [])["id"]
then = worklist.file(other, {"title": "Behind"}, sid, {"session": sid}, [], {"root": shop, "id": first})["id"]
worklist.start(other, then, "fix", sid)
assert len(started) == n, "it didn't wait"
got = ask("a task done that another project waits for", "POST", "worklist/update", {**W, "items": [{"id": first, "state": "done"}]})
log[-1]["body"] = {"then": [x["then"] for x in got["items"] if x["id"] == first][0]}
log[-1]["got"] = {"started": [x["flow"] for x in started[n:]]}

# ── what a flow makes of a prompt, and its steps ───────────────────────────
ask("Fix with its last step again", "POST", "flows", {"flow": "fix", "key": "step", "step": "retro", "value": True})
log.pop()
for fl in ("design", "refactor"):
    ask("parts on", "POST", "flows", {"flow": fl, "key": "tickets", "value": True})
    log.pop()
for fl in ("design", "build", "refactor", "fix", "ship", "ask"):
    kept = paths.start_flow(sid2, fl, "you", "Totals are off")
    ask(f"{fl} started", "GET", f"flow?session={sid2}")
    log[-1]["body"] = {"stations": log[-1]["body"]["flow"]["stations"]}
    log[-1]["got"] = {"prompt": kept}
at = paths.get(sid2)["at"]
kept = paths.start_flow(sid2, "ask", "you", "Totals are off")
ask("the same flow started again", "GET", "experimental")
log[-1].pop("body")
log[-1]["got"] = {"prompt": kept, "replaced": paths.get(sid2)["at"] != at}
ask("flows off again", "POST", "flows", {"key": "on", "value": False})
log.pop()
kept = paths.start_flow(sid2, "fix", "you", "Totals are off")
ask("a flow started while they went off", "GET", "experimental")
log[-1].pop("body")
log[-1]["got"] = {"prompt": kept, "path": paths.get(sid2)["path"]}

# ── the same every time: folders, ids, moments ──────────────────────────────
ids = {}


def plain(x, key=""):
    if isinstance(x, dict):
        return {plain(k): plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and x > 1e9:
        return 0
    if key == "head":
        return "0000000000"
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        return re.sub(r"\b(?:[0-9a-f]{32}|[0-9a-f]{12})\b", lambda m: m[0] if m[0] in (PHONE,) or not re.search(r"\d", m[0]) or m[0].startswith("0000")
                      else ids.setdefault(m[0], f"{len(ids) + 1:0{len(m[0])}x}"), x)
    return x


got = [plain(e) for e in log]
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/flows/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
