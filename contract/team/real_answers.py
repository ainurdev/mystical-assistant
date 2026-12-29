"""What the bridge's own handlers answer about a chat's agents and their messages.

    python3 -B contract/team/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/team/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes on an invented chat, and keeps the
answers in answers.json; team.check.ts holds the client and the mock to them. Not real: the
signature (the phone is let in by hand), and every agent. A helper here is a row in a database of
its own, a running turn is a stand-in, and what would start or steer an agent is written down as
`got` instead. No agent, no Git repository and no copy of code is made. Every moment is 0.

Entries with no path are the bridge's own functions called here, each with a stand-in for whatever would
start, ask or run Git: when a helper needs a card, what an Allow reaches, and what a hold does.

It opens no port, and a connection to anywhere raises. Everything lives in one temp folder.
"""

import json
import os
import re
import shutil
import socket
import sys
import tempfile
import time as real_time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-team-")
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


shop = os.path.join(base, "shop")
os.makedirs(shop)
sys.path.insert(0, root)

from bridge import channel, experimental, gateway, machine, node_client, node_helpers, node_peer, node_trust, queue_manager, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
machine.list_running = lambda *a, **k: []
machine.live_session_ids = lambda *a, **k: set()
jobs, reached = {}, []


class Job:
    """In a running turn's place."""
    runtime = account_slot = model = None

    def __init__(self, sid, n):
        self.id, self.session_id, self.store_session_id, self.claude_session_id = f"ab{n:02d}" * 8, sid, sid, None
        self.status, self.result, self.refusal, self.pending, self.events = "running", "", None, [], []
        self.started, self.interrupted, self.error_msg, self.texts = 0, False, None, []

    def add(self, e):
        self.events.append(e)

    def interrupt(self):
        self.interrupted = True
        reached.append(["stop", name_of[self.store_session_id]])
        return True


def _no_start(*_a, **_k):
    raise AssertionError("something would have started an agent")


name_of = {}
runner.start_streaming_job = _no_start
runner.live_job = jobs.get
full = set()                                # those whose running turn takes nothing more
runner.steer = lambda sid, text, **k: sid not in full and (reached.append(["steer", name_of[sid], text, k.get("sent_by")]) or True)
runner._notify = lambda *a, **k: None
queue_manager.enqueue = lambda sid, **k: reached.append(["turn", name_of[sid], k["prompt"], k.get("sent_by")])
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
    """`keep`: the only fields of the answer to record. `got`: whom it reached, and how."""
    reached.clear()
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
    if reached:
        log[-1]["got"] = [list(x) for x in reached]
    return got


CHAT = 555
sid = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop, permission_mode="acceptEdits")["id"]
store.rename(sid, "Split the basket rules")
name_of[sid] = "main"


def helper(name, state, write, mode, running=0, copy=None, of=None):
    m = store.create_member(store.get_session(of or sid), name=name, cwd=shop, profile_id=None, permission_mode=mode,
                            member={"name": name, "write": write, "brief": f"{name}: do your part.", "state": state, "agent": "claude",
                                    "account": "", "started": 0, "copy": copy, "short": "aaaa1111"})
    name_of[m["id"]] = name
    if running:
        jobs[m["id"]] = Job(m["id"], running)
    return m["id"]


READS = (f"tree?session={sid}", f"tree?ids={sid}", f"agents?session={sid}", f"agents/activity?session={sid}&agent=agent-x", f"channel?session={sid}",
         f"session/brief?session={sid}", f"git-level?session={sid}", "project/helper?project=%2Fshop", f"team?session={sid}")
WRITES = ("channel/send", "channel/hold", "channel/edit", "channel/stop", "chat/config")
for lv in ("run", "work"):
    for r in READS:
        ask(f"read {r.split('?')[0]} at {lv}", "GET", r, None, lv)
    for w in WRITES:
        ask(f"write {w} at {lv}", "POST", w, {}, lv)
S = {"session_id": sid}
ask("the channel with Experimental off", "GET", f"channel?session={sid}")
ask("a message with Experimental off", "POST", "channel/send", {**S, "to": "main", "text": "x"})
ask("Claude's own agents with Experimental off", "GET", f"agents?session={sid}")
experimental.set_enabled(True)

ask("a chat alone", "GET", f"channel?session={sid}")
ask("the chat", "GET", f"session/brief?session={sid}", keep=("session",))
KEEP = ("id", "title", "project", "agent", "account", "model", "permission_mode", "profile_id", "origin", "node", "parent_session",
        "cwd", "work_cwd", "disabled_tools", "overrides")
log[-1]["body"] = {"session": {k: log[-1]["body"]["session"][k] for k in KEEP if k in log[-1]["body"]["session"]}}
ask("no helper profile", "GET", "project/helper?project=%2Fshop")
ask("the chat's Git level", "GET", f"git-level?session={sid}", keep=("level", "source"))
ask("the project's Git level", "GET", "git-level?project=%2Fshop", keep=("level", "source"))

tests = helper("Tests", "running", True, "acceptEdits", 1, {"path": shop})
reader = helper("Reader", "done", False, "plan")
chat = store.get_session(sid)
ask("a team", "GET", f"channel?session={sid}")
ask("a team from its helper", "GET", f"channel?session={tests}", keep=("chat",))
ask("a tree", "GET", f"tree?ids={sid}")
ask("a tree of nothing", "GET", f"tree?ids={reader}")
got = ask("a helper", "GET", f"session/brief?session={tests}")
log[-1]["body"] = {"session": {k: got["session"][k] for k in KEEP if k in got["session"]}}

# ── messages ────────────────────────────────────────────────────────────────
ask("to one at work", "POST", "channel/send", {**S, "to": "Tests", "text": "Try the refunds too."})
ask("to one that is done", "POST", "channel/send", {**S, "to": "reader", "text": "Read it again."})
ask("to main", "POST", "channel/send", {**S, "to": "main", "text": "Go on."})
ask("to lead", "POST", "channel/send", {**S, "to": "lead", "text": "Go on, lead."})
ask("to everyone", "POST", "channel/send", {**S, "to": "all", "text": "Stop at noon."})
ask("to nobody here", "POST", "channel/send", {**S, "to": "Nobody", "text": "x"})
ask("nothing at all", "POST", "channel/send", {**S, "to": "main", "text": "  "})

# ── on hold ─────────────────────────────────────────────────────────────────
ask("held", "POST", "channel/hold", {**S, "held": True})
chat = store.get_session(sid)
a = channel.post(chat, "main", "Tests", "message", "Use the new prices.")
b = channel.post(chat, "Tests", "main", "message", "Which prices?")
ask("yours while it is on hold", "POST", "channel/send", {**S, "to": "Tests", "text": "The new ones."})
ask("a held message changed", "POST", "channel/edit", {**S, "id": a["id"], "body": "Use the old prices."})
ask("a held message dropped", "POST", "channel/edit", {**S, "id": b["id"], "drop": True})
ask("a dropped one changed", "POST", "channel/edit", {**S, "id": b["id"], "body": "x"})
ask("the messages on hold", "GET", f"channel?session={sid}", keep=("config", "messages"))
ask("released", "POST", "channel/hold", {**S, "held": False})
ask("the messages after", "GET", f"channel?session={sid}", keep=("config", "messages"))

# ── limits ──────────────────────────────────────────────────────────────────
ask("without asking", "POST", "chat/config", {**S, "config": {"helpers": "auto"}})
ask("one more at once", "POST", "chat/config", {**S, "config": {"max_agents": 6}})
ask("too many", "POST", "chat/config", {**S, "config": {"max_agents": 21}})
ask("too few messages", "POST", "chat/config", {**S, "config": {"max_hops": 0}})
ask("a word it doesn't know", "POST", "chat/config", {**S, "config": {"helpers": "maybe"}})

# ── the end ─────────────────────────────────────────────────────────────────
ask("everyone stopped", "POST", "channel/stop", {**S})
job = jobs.pop(tests)
reached.clear()
channel.on_turn_end(job)
log.append({"name": "a stopped helper's end", "level": "admin", "method": "", "path": "", "status": 0, "body": {}, "got": [list(x) for x in reached]})
assert reached and reached[0][:2] == ["turn", "main"], reached
ask("nobody to stop", "POST", "channel/stop", {**S})
ask("a merge that can't be", "POST", "channel/merge", {**S, "name": "Reader", "action": "merge"})
ask("a merge of nobody", "POST", "channel/merge", {**S, "name": "Nobody", "action": "merge"})

# ── may a helper start? ─────────────────────────────────────────────────────
def note(name, body):
    log.append({"name": name, "level": "", "method": "", "path": "", "status": 0, "body": body})


def new_chat(*said):
    """A chat whose prompts were these, oldest first."""
    c = store.create_session(CHAT, "/shop", origin="dashboard", cwd=shop, permission_mode="acceptEdits")["id"]
    name_of[c] = "main"
    for n, words in enumerate(said):
        store.start_turn(c, f"{c}-{n}", words, None)
    return c


cards, began = [], []
real_start, real_card = channel.start, gateway._show_card
channel.start = lambda chat, plan: began.append(["here", len(plan)]) or ["x started on Claude, in this folder, read only."]
node_helpers.start = lambda chat, plan: began.append([plan["name"], plan["path"]]) or ["x started on Attic."]
gateway._show_card = lambda job, s, entry, event, on_answer, ask, tappable: cards.append((entry, on_answer)) or {}
ATTIC = "a7" * 16
real_read = node_trust.read
node_trust.read = lambda: {**real_read(), "remotes": [{"id": ATTIC, "name": "Attic", "level": "admin"}]}
node_client.online = lambda *a, **k: True


def _attic(node, method, path, body=None, query="", **k):
    assert (node, method, path) == (ATTIC, "GET", "/local/projects"), path
    key = "/" + real_unquote(query.split("dir=", 1)[1]).strip("/")
    return {"base": "/srv/work", "home": "/srv", "rel": key if key in ("/shop", "/other") else "/", "projects": ["/shop", "/other"]}


from urllib.parse import unquote as real_unquote  # noqa: E402
node_client.api = _attic
LONG = "Read the rules. " * 20
TASK = {"tasks": [{"brief": LONG, "name": "Rules"}]}
PANEL = channel._frame("you", "human", "Use a helper for this.")
PANEL_NO = channel._frame("you", "human", "Don't use a helper.")
WORDS = {"no word of it": ["Fix the total."], "asks for one": ["Use a helper for the tests."], "says no to one": ["Don't use a helper for this."],
         "asked, then the panel says no": ["Use a helper for the tests.", PANEL_NO], "the panel alone asks": ["Fix the total.", PANEL],
         "asked, then another prompt": ["Use a helper for the tests.", "Fix the total."]}


def attempt(chat, there=None, job=None):
    """What one call by the main agent leads to."""
    cards.clear(), began.clear()
    s, job = store.get_session(chat), job or Job(chat, 90)
    if there:
        gateway._spawn_on_node(s, job, {**TASK, "node": "Attic", "project": there})
    else:
        gateway._delegate(s, job, TASK)
    return "card" if cards else "starts" if began else "refused"


table = []
for rule in ("off", "ask", "auto"):
    for what, said in WORDS.items():
        c = new_chat(*said)
        channel.set_config(store.get_session(c), {"helpers": rule})
        table.append({"helpers": rule, "words": what, "here": attempt(c), "there": attempt(c, "/shop")})
note("when a helper asks first", {"table": table})

c = new_chat("Fix the total.")
job = Job(c, 91)
attempt(c, job=job)
entry, answer = cards[0]
note("the card for a helper", {"card": entry, "brief": len(LONG)})
answer(False, "", "")
no = list(began)
answer(True, "turn", "")
turn = [attempt(c, job=job), attempt(c)]
attempt(c)
cards[0][1](True, "chat", "")
note("how far an Allow reaches", {"not now starts": len(no), "the same turn after": turn[0], "the next turn after": turn[1],
                                  "helpers after for this chat": channel.config_for(store.get_session(c))["helpers"], "a later turn": attempt(c), "another machine": attempt(c, "/shop")})
c = new_chat("Fix the total.")
attempt(c, "/shop")
entry, answer = cards[0]
note("the card for a helper on another machine", {"card": entry})
answer(True, "chat", "")
note("how far an Allow for another machine reaches", {"the same folder": attempt(c, "/shop"), "another folder there": attempt(c, "/other"), "here": attempt(c),
                                                      "helpers": channel.config_for(store.get_session(c))["helpers"]})
channel.start, gateway._show_card, node_trust.read = real_start, real_card, real_read

# ── what a copy takes along ─────────────────────────────────────────────────
top, copy = os.path.join(home, "top"), os.path.join(home, "copy")
FILES = (".env", ".env.local", ".env.example", "notes.txt", "api/.env", "node_modules/x.js")
for f in FILES:
    os.makedirs(os.path.dirname(os.path.join(top, f)), exist_ok=True)
    with open(os.path.join(top, f), "w", encoding="utf-8") as fh:
        fh.write("x")
os.makedirs(copy)
IGNORED = {".env", ".env.local", "notes.txt", "api/.env", "node_modules"}
real_git = channel._git
channel._git = lambda cwd, *a, **k: (0 if a[:2] == ("check-ignore", "-q") and a[2] in IGNORED else 1, "", "")
channel._link_deps(top, copy)
channel._git = real_git
note("what a writer's copy gets", {"there": list(FILES), "ignored": sorted(IGNORED), "got": sorted(os.listdir(copy)), "linked": [x for x in sorted(os.listdir(copy)) if os.path.islink(os.path.join(copy, x))]})


# ── stops, releases and your own words, with and without a hold ─────────────
def state(chat, m):
    return next(x["state"] for x in store.channel_messages(chat, limit=200) if x["id"] == m["id"])


def reach():
    out = [list(x) for x in reached]
    reached.clear()
    return out


def pair():
    c = new_chat("Fix the total.")
    h = helper("Tests", "running", False, "plan", 80, of=c)
    reached.clear()
    return c, h, lambda: store.get_session(c)


for held in (False, True):
    c, h, now = pair()
    channel.set_held(now(), held)
    channel.stop_all(now())
    channel.on_turn_end(jobs.pop(h))
    at_end = reach()
    channel.set_held(now(), False)
    note(f"a stop {'on' if held else 'without'} hold", {"then": at_end, "at the release": reach()})

c, h, now = pair()
channel.set_config(now(), {"max_hops": 1})
one, two = channel.post(now(), "Tests", "main", "message", "One."), channel.post(now(), "main", "Tests", "message", "Two.")
out = {"first": one["state"], "past the limit": two["state"], "held": channel.config_for(now())["held"]}
channel.set_held(now(), False)
three = channel.post(now(), "Tests", "main", "message", "Three.")
out |= {"past the limit, released": state(c, two), "the next one after a release": three["state"], "held again": channel.config_for(now())["held"]}
channel.human_message(now(), "Tests", "Go on.")
channel.set_held(now(), False)
out["the next one after your word"] = channel.post(now(), "Tests", "main", "message", "Four.")["state"]
note("the limit of messages", out)

c, h, now = pair()
a1, a2 = (channel.post(now(), "Tests", "main", "message", "Same.") for _ in range(2))
y1, y2 = (channel.human_message(now(), "Tests", "Same.") for _ in range(2))
note("the same words twice", {"an agent's": [state(c, a1), state(c, a2)], "yours": [state(c, y1), state(c, y2)]})

c, h, now = pair()
channel.set_held(now(), True)
full.add(h)
m = channel.human_message(now(), "Tests", "The new ones.")
out = {"answered": m["state"], "stored": state(c, m)}
full.discard(h)
channel.flush(now())
out["after a turn's end on hold"] = state(c, m)
channel.set_held(now(), False)
note("yours on hold when it can't be taken", {**out, "after the release": state(c, m)})

c, h, now = pair()
channel.set_held(now(), True)
runner.start_streaming_job = lambda *a, **k: began.append("new") or Job("x", 70)
began.clear()
channel.start(now(), channel.plan_tasks(now(), TASK["tasks"])[0])
runner.start_streaming_job = _no_start
note("a new helper on hold", {"started": len(began)})
jobs.clear()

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
        f.write('{\n"about": "Written by contract/team/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
