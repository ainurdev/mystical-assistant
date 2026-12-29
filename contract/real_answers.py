"""What the bridge's own handlers answer a phone, kept in answers.json.

    python3 -B contract/real_answers.py [a checkout, default this one]          compare
    python3 -B contract/real_answers.py [a checkout] --write                    record

The mock and the client were written by the same hand, so one agreeing with the other
proves little. This runs the real node port's gate (bridge/node_peer.py _handle) and the
real dashboard routes behind it, on invented chats, and contract.check.ts holds both the
client and the mock against what they said.

Real: the level check, whose chat it is, every route, the queue, the search, the store,
the job's snapshot and its cards. Not real: the signature (the phone is let in by hand),
the agent (a job with a stand-in process that only takes what is written to it), and the
model that judges whether a prompt fits its chat (it says no when asked to).

It opens no port, and a connection to anywhere raises. Everything config reads at import
points at an empty temp folder, and PATH is empty, so no agent and no login of this
machine's is found. Ids, times and folders are replaced by fixed ones.
"""

import base64
import json
import os
import re
import socket
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(here)
tmp = tempfile.TemporaryDirectory(prefix="mystical-answers-")
base = os.path.realpath(os.path.join(tmp.name, "work"))
os.makedirs(os.path.join(base, "shop"))
os.makedirs(os.path.join(tmp.name, "bin"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=tmp.name, PATH=os.path.join(tmp.name, "bin"), TMPDIR=tmp.name, BASE_PATH=base,
    BRIDGE_DB=os.path.join(tmp.name, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(tmp.name, "accounts"),
    CLAUDE_BIN=os.path.join(tmp.name, "no-claude"), CODEX_HOME=os.path.join(tmp.name, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(tmp.name, "ux"))
os.makedirs(os.path.join(tmp.name, "state"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.path.insert(0, root)

from bridge import aifeatures, config, experimental, models, node_peer, node_trust, paths, profiles, queue_manager, relevance, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT = config.DASH_CHAT_ID
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}, {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5"}]
store.default_disabled_tools = lambda: []
runner.notify_awaiting = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
relevance.check_relevance = lambda s, prompt: {"related": not prompt.startswith("held"), "reason": "Another subject.", "suggested_title": "Something else"}
relevance.should_check = lambda s, prompt, force=False: not force


class Child:
    """Stands where the agent's process would: it takes what is written, and does nothing."""

    def __init__(self):
        self.stdin = self

    def write(self, _s): pass
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


asked = {}      # what the last run was started with


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, **k):
    if runner.live_job(session_id):
        return None
    asked.clear()
    asked.update({n: k.get(n) for n in ("model", "permission_mode", "effort", "ponytail", "style", "flow", "flow_by", "bold")})
    if k.get("flow"):                       # as runner.start_streaming_job has it, for a Claude turn on this machine
        prompt = paths.start_flow(session_id, k["flow"], k.get("flow_by") or "you", prompt, k.get("bold") or False)
    asked["prompt"] = prompt
    job = runner.Job(job_id or os.urandom(16).hex(), chat_id, session_id)
    job.proc = Child()
    job.cwd = os.path.join(base, "shop")
    with runner._jobs_lock:
        runner._jobs[job.id] = job
    store.start_turn(session_id, job.id, prompt, image_paths)
    return job


runner.start_streaming_job = start
# Events go to the store at once, by the bridge's own writer, not when its thread gets to them.
runner._journal_q = type("Now", (), {"put": staticmethod(runner._journal_one)})


def finish(job_id, result):
    job = runner.get_job(job_id)
    job.add({"type": "result", "result": result, "cost": 0.0, "elapsed": 3, "is_error": False})
    job.status, job.result, job.cost, job.elapsed = "done", result, 0.0, 3
    store.finish_turn(job.id, "done", 0.0, 3)
    job.exited.set()
    job.proc = None
    queue_manager.notify_job_done(job.store_session_id, job.id, "done", result, 0.0, 3)


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._send = lambda data, code=200, ctype="", cache="": box.update(status=code, bytes=[ctype, len(data)])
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


def ask(name, method, sub, body=None, level="admin", keep=True):
    peer["level"] = level
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if keep:
        log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                    **({"sent": body} if body is not None else {}), **box})
    return box.get("body")


def card(job_id, rid, tool="Bash", inp=None, **why):
    runner._handle_control_request(runner.get_job(job_id), {"request_id": rid, "request": {
        "subtype": "can_use_tool", "tool_name": tool, "input": inp or {"command": "npm test"}, **why}})


png = "data:image/png;name=plan.png;base64," + base64.b64encode(
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89").decode()
csv = "data:text/csv;name=budget.csv;base64," + base64.b64encode(b"a,b\n1,2\n").decode()

# ── the core #63 built on: list, send, cards, steer, stop ───────────────────
chat = ask("a new chat", "POST", "sessions", {"project": "/shop", "title": "Basket rules"}, "run")["session"]
cid = chat["id"]
theirs = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))["id"]
ask("a chat of the owner's, below admin", "POST", "run", {"session_id": theirs, "project": "/shop", "prompt": "hello", "pick_once": True}, "work")
ask("nothing to send", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": " "}, "run")
job = ask("a prompt with files", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": "Check the basket", "pick_once": True, "images": [png, csv]}, "run")["job_id"]
ask("a prompt to a busy chat", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": "And another", "pick_once": True}, "run")
runner.get_job(job).add({"type": "text", "text": "Looking at the basket for Größe now."})
card(job, "req-1")
ask("a turn with a permission card", "GET", f"run/{job}?cursor=0", None, "run")
ask("busy chats, one waiting for an answer", "GET", "running")
ask("allowed", "POST", f"run/{job}/respond", {"request_id": "req-1", "behavior": "allow"}, "run")
ask("answered twice", "POST", f"run/{job}/respond", {"request_id": "req-1", "behavior": "allow"}, "run")
card(job, "req-2")
ask("denied with words", "POST", f"run/{job}/respond", {"request_id": "req-2", "behavior": "deny", "message": "Not today"}, "run")
card(job, "req-3", "AskUserQuestion", {"questions": [{"question": "What should an empty basket show?", "header": "Basket", "multiSelect": False,
                                                    "options": [{"label": "A hint", "description": "One line"}, {"label": "Nothing", "description": "Empty"}]}]})
ask("a turn with a question", "GET", f"run/{job}?cursor=5", None, "run")
ask("a question answered", "POST", f"run/{job}/respond", {"request_id": "req-3", "behavior": "allow", "answers": [{"header": "Basket", "labels": ["Nothing"]}]}, "run")
ask("steered with a file", "POST", f"run/{job}/steer", {"text": "Mind the rounding", "unsure": True, "images": [png]}, "run")
ask("steered with no words", "POST", f"run/{job}/steer", {"text": ""}, "run")
ask("too many files", "POST", f"run/{job}/steer", {"text": "x", "images": [csv] * 9}, "run")
config.UPLOAD_MAX_MB, was = 0, config.UPLOAD_MAX_MB
ask("a file too large", "POST", f"run/{job}/steer", {"text": "x", "images": [csv]}, "run")
config.UPLOAD_MAX_MB = was
ask("busy chats", "GET", "running")

# ── the queue ───────────────────────────────────────────────────────────────
one = ask("queued behind a turn", "POST", "queue/enqueue", {"session_id": cid, "text": "First in line", "project": "/shop", "images": [csv]})["item_id"]
two = ask("queued second", "POST", "queue/enqueue", {"session_id": cid, "text": "Second in line", "project": "/shop"})["item_id"]
ask("queued with no words", "POST", "queue/enqueue", {"session_id": cid, "text": "", "project": "/shop", "images": [csv]})
ask("the queue below admin", "GET", f"queue?session={cid}", None, "work")
ask("queueing below admin", "POST", "queue/enqueue", {"session_id": cid, "text": "x", "project": "/shop"}, "run")
ask("the queue", "GET", f"queue?session={cid}")
ask("an edit", "POST", "queue/rewrite", {"session_id": cid, "item_id": two, "text": "Second, reworded", "was": "Second in line"})
ask("the same edit again", "POST", "queue/rewrite", {"session_id": cid, "item_id": two, "text": "Second, reworded", "was": "Second in line"})
ask("an edit of words that changed", "POST", "queue/rewrite", {"session_id": cid, "item_id": two, "text": "Third wording", "was": "Second in line"})
ask("an edit to nothing", "POST", "queue/rewrite", {"session_id": cid, "item_id": two, "text": " ", "was": "Second, reworded"})
save, queue_manager.get()._save = queue_manager.get()._save, lambda: (_ for _ in ()).throw(OSError("disk full"))
ask("an edit the disk refused", "POST", "queue/rewrite", {"session_id": cid, "item_id": two, "text": "Fourth wording", "was": "Second, reworded"})
queue_manager.get()._save = save
ask("moved first", "POST", "queue/reorder", {"session_id": cid, "from": two, "to": one})
ask("a queued prompt sent now", "POST", "queue/steer", {"session_id": cid, "item_id": two})
ask("sent now, but gone", "POST", "queue/steer", {"session_id": cid, "item_id": two})
three = ask("queued third", "POST", "queue/enqueue", {"session_id": cid, "text": "Third in line", "project": "/shop"}, keep=False)["item_id"]
ask("removed", "POST", "queue/remove", {"session_id": cid, "item_id": three})
ask("removed again", "POST", "queue/remove", {"session_id": cid, "item_id": three})
auto = queue_manager.enqueue(cid, text="A task finished", prompt="A task finished", images=[], model=None, effort=None, permission_mode=None,
                             width=0, sel=[], surface="butler", chat_id=CHAT, project=None, sent_by="mystical:butler-follow", sent_why="a task finished")
ask("an automatic row can't go", "POST", "queue/remove", {"session_id": cid, "item_id": auto})
queue_manager.pause(cid)
runner.get_job(job).proc = None              # the turn is ending: nothing can be written to it
ask("sent now, but paused", "POST", "queue/steer", {"session_id": cid, "item_id": one})
queue_manager.resume(cid)
ask("sent now, but the turn takes nothing", "POST", "queue/steer", {"session_id": cid, "item_id": one})
far = store.create_session(CHAT, "/shop", origin="mirror:" + "9" * 32, cwd=os.path.join(base, "shop"))["id"]
ask("a prompt to another machine's chat", "POST", "run", {"session_id": far, "project": "/shop", "prompt": "hello"})
ask("queued into another machine's chat", "POST", "queue/enqueue", {"session_id": far, "text": "hello", "project": "/shop"})
ask("an operation nobody has", "POST", "queue/nope", {"session_id": cid})
runner.get_job(job).proc = Child()

# ── models and settings ─────────────────────────────────────────────────────
ask("the profiles", "GET", "profiles", None, "run")
ask("a model picked", "POST", "session/settings", {"session_id": cid, "model": "claude-haiku-5-5", "pick": "model"}, "run")
ask("a mode picked", "POST", "session/settings", {"session_id": cid, "permission_mode": "plan", "pick": "permission_mode"}, "run")
ask("an effort picked", "POST", "session/settings", {"session_id": cid, "effort": "high", "pick": "effort"}, "run")
ask("an effort nobody has", "POST", "session/settings", {"session_id": cid, "effort": "huge", "pick": "effort"}, "run")
ask("a model nobody has", "POST", "session/settings", {"session_id": cid, "model": "nope", "pick": "model"}, "run")
ask("a mode nobody has", "POST", "session/settings", {"session_id": cid, "permission_mode": "nope", "pick": "permission_mode"}, "run")
ask("settings of the owner's chat, below admin", "POST", "session/settings", {"session_id": theirs, "effort": "low", "pick": "effort"}, "work")

# ── the end of the turn, history, files, search ─────────────────────────────
finish(job, "The basket is right.")
ask("the queue moves on by itself", "GET", f"queue?session={cid}")
ask("a turn that ended", "GET", f"run/{job}?cursor=1000", None, "run")
ask("not running", "POST", f"run/{job}/interrupt", {}, "run")
follow = runner.live_job(cid).id
ask("asked to stop", "POST", f"run/{follow}/interrupt", {}, "run")
if (t := getattr(runner.get_job(follow), "_interrupt_timer", None)):
    t.cancel()
ask("held: it may belong elsewhere", "POST", "run", {"session_id": theirs, "project": "/shop", "prompt": "held subject", "pick_once": True})
ask("the chats", "GET", "sessions", None, "work")
ask("the chats at run", "GET", "sessions", None, "run")
page = ask("a chat from its end", "GET", f"sessions/{cid}?tail=5", None, "work")
shot, sheet = next(t for t in page["turns"] if t["id"] == job)["attachments"]
from urllib.parse import quote  # noqa: E402
ask("a picture read back", "GET", f"attachment?path={quote(shot, safe='')}", None, "run")
ask("a sheet read back", "GET", f"attachment?path={quote(sheet, safe='')}", None, "run")
steered = next(e for e in page["events"] if e["type"] == "steer" and e["images"])["images"][0]
ask("a steered picture read back", "GET", f"attachment?path={quote(steered, safe='')}", None, "run")
ask("a file from elsewhere", "GET", "attachment?path=%2Fetc%2Fpasswd", None, "run")
ask("said in any chat", "GET", "chats-search?q=basket&limit=12")
ask("said in an answer", "GET", "chats-search?q=rounding&limit=12")
ask("said in any chat, two letters", "GET", "chats-search?q=ba")
ask("said in any chat, below admin", "GET", "chats-search?q=basket&limit=12", None, "work")
ask("an answer's letters past ASCII", "GET", f"chats-search?q={quote('Größe')}&limit=12")
ask("said in one chat, switched off", "GET", f"chat-search?session={cid}&q=basket")
experimental.enabled = lambda: True
ask("said in one chat", "GET", f"chat-search?session={cid}&q=basket")
ask("said nowhere", "GET", "chats-search?q=zebrafish&limit=12")
ask("said in no such chat", "GET", f"chat-search?session={'e' * 32}&q=basket")
ask("a route nobody has", "GET", "no-such-route")
store.archive(theirs)
ask("the history", "GET", "history?archived=1")

# ── who may read what ───────────────────────────────────────────────────────
ask("the history at work", "GET", "history?archived=1", None, "work")
ask("the owner's archived chat at work", "GET", f"sessions/{theirs}?tail=1", None, "work")
ask("a chat at run", "GET", f"sessions/{cid}?tail=1", None, "run")

# ── letters past ASCII, in a prompt and in an answer ─────────────────────────
experimental.enabled = lambda: True


def new(**body):
    return ask("", "POST", "sessions", {"project": "/shop", **body}, "run", keep=False)["session"]["id"]


def say(sid, prompt):
    return ask("", "POST", "run", {"session_id": sid, "project": "/shop", "prompt": prompt}, "run", keep=False)["job_id"]


farsi = new(title="Persian")
finish(say(farsi, "سبد خرید را ببین"), 'سبد خرید: the trolley says "empty"')
for name, q in (("Persian, said in a prompt and an answer", "سبد"), ("the answer by its English word", "trolley"),
                ("the answer by words in both", "خرید: the"), ("the answer by its quotation", 'says "empty"')):
    ask(name, "GET", f"chat-search?session={farsi}&q={quote(q, safe='')}")
ask("Persian in any chat", "GET", f"chats-search?q={quote('سبد خرید', safe='')}&limit=12")
experimental.enabled = lambda: False

# ── the mode a new chat starts in, and profiles ─────────────────────────────
config.NEW_SESSION_PERMISSION_MODE, was = "plan", config.NEW_SESSION_PERMISSION_MODE
ask("a new chat, the owner starts them in Plan", "POST", "sessions", {"project": "/shop"}, "run")
config.NEW_SESSION_PERMISSION_MODE = was
# The first profile made is also every project's default from then on.
ask_first = profiles.create({"name": "Careful", "mode": "default", "model": "claude-haiku-5-5"})["id"]
no_mode = profiles.create({"name": "No mode"})["id"]
codex = profiles.create({"name": "Codex", "agent": "codex", "mode": "ask"})["id"]
for name, pid in (("a new chat, its project has a profile", ask_first), ("a new chat, that profile has no mode", no_mode)):
    profiles.set_project_default("/shop", pid)
    ask(name, "POST", "sessions", {"project": "/shop"}, "run")
ask("the profiles, three of them", "GET", "profiles", None, "run")
profiles.set_project_default("/shop", None)
bound = new(title="Which profile")
ask("a profile picked below admin", "POST", "session/profile", {"session_id": bound, "profile_id": ask_first}, "run")
ask("a profile picked", "POST", "session/profile", {"session_id": bound, "profile_id": ask_first})
ask("the profile's own mode picked", "POST", "session/settings", {"session_id": bound, "permission_mode": "default", "pick": "permission_mode"}, "run")
ask("another mode than the profile's", "POST", "session/settings", {"session_id": bound, "permission_mode": "acceptEdits", "pick": "permission_mode"}, "run")
ask("no profile any more", "POST", "session/profile", {"session_id": bound, "profile_id": ""})
ask("a profile nobody has", "POST", "session/profile", {"session_id": bound, "profile_id": "p_none"})
turn = ask("a prompt with a profile", "POST", "run", {"session_id": bound, "project": "/shop", "prompt": "Check the basket", "profile_id": ask_first, "permission_mode": "default"}, "run")["job_id"]
ask("a prompt with a profile nobody has", "POST", "run", {"session_id": bound, "project": "/shop", "prompt": "And this", "profile_id": "p_none"}, "run")
ask("a busy chat's prompt with a profile", "POST", "run", {"session_id": bound, "project": "/shop", "prompt": "And this", "profile_id": no_mode}, "run")
ask("the stored row of a chat with a profile", "GET", f"sessions/{bound}?tail=1", None, "work")
ask("another agent's profile after a turn", "POST", "session/profile", {"session_id": bound, "profile_id": codex})

# ── Bypass picked while cards wait: runner.control_answered ──────────────────
card(turn, "req-1")
card(turn, "req-2", inp={"command": "npm run publish-page"}, matched_ask_rule="Bash(npm run publish-page)")
job_ = runner.get_job(turn)
for name, took in (("refused it", False), ("took it", True)):
    ask("Bypass picked" if not took else "Bypass picked again", "POST", "session/settings", {"session_id": bound, "permission_mode": "bypassPermissions", "pick": "permission_mode"}, "run", keep=not took)
    if not took:
        ask("the cards before the agent answered", "GET", f"run/{turn}?cursor=99", None, "run")
    job_.control_answered(next(k for k, v in job_._controls.items() if v[1] == "bypassPermissions"), took)
    ask(f"the cards after the agent {name}", "GET", f"run/{turn}?cursor={2 if took else 99}", None, "run")

# ── files with a card's answer ───────────────────────────────────────────────
ask("denied with a file", "POST", f"run/{turn}/respond", {"request_id": "req-2", "behavior": "deny", "images": [csv]}, "run")
card(turn, "req-3")
ask("allowed with a file", "POST", f"run/{turn}/respond", {"request_id": "req-3", "behavior": "allow", "images": [csv]}, "run")
card(turn, "req-4", "AskUserQuestion", {"questions": [{"question": "Which page?", "header": "Page", "multiSelect": False,
                                                    "options": [{"label": "This one", "description": "Attached"}, {"label": "None", "description": "Skip"}]}]})
ask("a question answered with a file", "POST", f"run/{turn}/respond",
    {"request_id": "req-4", "behavior": "allow", "answers": [{"header": "Page", "labels": ["This one"]}], "images": [png]}, "run")
finish(turn, "Done.")

# ── the rest of the queue's operations ───────────────────────────────────────
line, other = new(title="A line of prompts"), new(title="Somewhere else")
put = lambda text, **k: ask("", "POST", "queue/enqueue", {"session_id": line, "text": text, "project": "/shop", **k}, keep=False)["item_id"]  # noqa: E731
a, b, c = put("One", images=[csv]), put("Two"), put("Three")
ask("resumed below admin", "POST", "queue/resume", {"session_id": line}, "work")
queue_manager.pause(line)
ask("resumed", "POST", "queue/resume", {"session_id": line})
ask("bumped", "POST", "queue/bump", {"session_id": line, "item_id": c})
ask("bumped, but it runs", "POST", "queue/bump", {"session_id": line, "item_id": a})
ask("moved to another chat", "POST", "queue/move", {"session_id": line, "item_id": c, "to": other})
ask("moved, but gone", "POST", "queue/move", {"session_id": line, "item_id": c, "to": other})
ask("the other chat's queue", "GET", f"queue?session={other}")
ask("cancelled, but it waits", "POST", "queue/cancel", {"session_id": line, "item_id": b})
ran = runner.live_job(line)
ask("cancelled", "POST", "queue/cancel", {"session_id": line, "item_id": a})
if (t := getattr(ran, "_interrupt_timer", None)):
    t.cancel()
finish(ran.id, "")
ask("the next one after a cancel", "GET", f"queue?session={line}")
ask("run again", "POST", "queue/retry", {"session_id": line, "item_id": a})
ask("run again, but it waits", "POST", "queue/retry", {"session_id": line, "item_id": a})

# ── a queue held, and its ended rows cleared ─────────────────────────────────
ask("paused below admin", "POST", "queue/pause", {"session_id": line}, "work")
ask("paused", "POST", "queue/pause", {"session_id": line})
finish(runner.live_job(line).id, "Done.")
ask("paused, and its turn has ended", "GET", f"queue?session={line}")
ask("the ended ones cleared", "POST", "queue/clear-done", {"session_id": line})
ask("cleared below admin", "POST", "queue/clear-done", {"session_id": line}, "work")
told = new(title="A Butler")
queue_manager.enqueue(told, text="A task finished", prompt="A task finished", images=[], model=None, effort=None, permission_mode=None,
                      width=0, sel=[], surface="butler", chat_id=CHAT, project=None, sent_by="mystical:butler-follow", sent_why="a task finished")
finish(runner.live_job(told).id, "Read.")
ask("an automatic update cleared along", "POST", "queue/clear-done", {"session_id": told})

# ── a mode nobody named: the desktop's fallback set to Bypass ────────────────
config.MINIAPP_PERMISSION_MODE, was = "bypassPermissions", config.MINIAPP_PERMISSION_MODE
bare = new(title="Whose mode")
settled = lambda name: ask(name, "POST", "session/settings", {"session_id": bare}, "run")  # noqa: E731
ask("a profile without a mode picked", "POST", "session/profile", {"session_id": bare, "profile_id": no_mode})
ask("off that profile", "POST", "session/profile", {"session_id": bare, "profile_id": ""})
ask("Codex picked", "POST", "session/profile", {"session_id": bare, "profile_id": codex})
ask("off Codex", "POST", "session/profile", {"session_id": bare, "profile_id": ""})
mode = lambda text, **k: {"session_id": bare, "project": "/shop", "prompt": text, "profile_id": no_mode, **k}  # noqa: E731
first = ask("a prompt with that profile and a mode", "POST", "run", mode("Check the basket", permission_mode="default"), "run")["job_id"]
settled("the settings after it started")
ask("", "POST", "session/profile", {"session_id": bare, "profile_id": ""}, keep=False)
ask("", "POST", "session/settings", {"session_id": bare, "permission_mode": "plan", "pick": "permission_mode"}, keep=False)
ask("the same, but busy", "POST", "run", mode("And this", permission_mode="default"), "run")
settled("the settings after it was refused")
finish(first, "Done.")
ask("the same, but held", "POST", "run", mode("held subject", permission_mode="default"), "run")
settled("the settings after it was held")

# ── a mode picked by hand over a Bypass profile, and the next prompts ────────
free = profiles.create({"name": "Hands off", "mode": "bypassPermissions"})["id"]
ask("a Bypass profile picked", "POST", "session/profile", {"session_id": bare, "profile_id": free})
by_hand = {"session_id": bare, "permission_mode": "default", "pick": "permission_mode"}
ask("", "POST", "session/settings", by_hand, "run", keep=False)
plain_ = {"session_id": bare, "project": "/shop", "prompt": "Go on"}
finish(ask("a prompt that keeps the picks", "POST", "run", {**plain_, "pick_once": True}, "run")["job_id"], "Done.")
settled("the settings after a prompt that keeps the picks")
finish(ask("a prompt that says nothing of picks", "POST", "run", plain_, "run")["job_id"], "Done.")
settled("the settings after a prompt that says nothing of picks")
# The profile was made careless since the phone read it as asking first.
ask("", "POST", "session/profile", {"session_id": bare, "profile_id": ""}, keep=False)
profiles.update(ask_first, {"mode": "bypassPermissions"})
ask("a prompt with a profile that changed since", "POST", "run", {**plain_, "profile_id": ask_first, "permission_mode": "default"}, "run")
settled("the settings after a profile that changed since")
config.MINIAPP_PERMISSION_MODE = was

# ── a prompt that starts a flow ──────────────────────────────────────────────
flows = new(title="A flow")
RUN = {"session_id": flows, "project": "/shop", "prompt": "Totals are off by a cent", "pick_once": True}
flow_ = lambda name, level="admin", **k: ask(name, "POST", "run", {**RUN, **k}, level)  # noqa: E731
FIX = {"flow": "fix", "by": "you"}
flow_("a flow while flows are off", **FIX)
aifeatures.set_enabled("router", True)
ask("no flow yet", "GET", f"flow?session={flows}")
ask("the flow below admin", "GET", f"flow?session={flows}", None, "work")
flow_("a flow nobody has", flow="paint", by="you")
flow_("a flow without who picked it", flow="fix")
flow_("a flow with a command", **{**FIX, "prompt": "/compact"})
flow_("Bold without Design", **FIX, bold=True)
flow_("a flow with a model nobody has", **FIX, model="nope")
flow_("a flow with a mode nobody has", **FIX, permission_mode="nope")
flow_("a flow with a style that is no name", **FIX, style="x" * 65)
flow_("a flow that is held", **{**FIX, "prompt": "held subject"})


def began(name, **k):
    """A flow's start, and what its turn was given."""
    out = flow_(name, **k)
    log[-1]["got"] = dict(asked)
    return out["job_id"]


ask("", "POST", "session/settings", {"session_id": flows, "permission_mode": "plan", "pick": "permission_mode"}, "run", keep=False)
PRESET = {"model": "opus", "permission_mode": "bypassPermissions", "effort": "max", "ponytail": "lite", "style": "Concise"}
turn = began("a flow with its preset", **FIX, **PRESET)
settled_ = lambda name: ask(name, "POST", "session/settings", {"session_id": flows}, "run")  # noqa: E731
settled_("the settings after a flow with its preset")
ask("the flow that is open", "GET", f"flow?session={flows}")
flow_("a flow in a busy chat", flow="ship", by="you")
finish(turn, "Done.")
finish(began("the same flow again", **FIX), "Done.")
finish(began("a flow with knobs nobody has", flow="ship", by="you", effort="huge", ponytail="huge"), "Done.")
finish(began("a flow the box guessed", flow="ask", by="guess"), "Done.")
finish(began("Design, Bold, without the design pack", flow="design", by="you", bold=True), "Done.")
ask("the turns that began flows", "GET", f"sessions/{flows}?tail=9", None, "work")
aifeatures.set_enabled("router", None)
moved = new(title="Runs elsewhere")
for name, node in (("a chat whose turns run on another machine", "9" * 32), ("a chat that came back", "")):
    store.set_node(moved, {"id": node, "project": {}, "remote": {"9" * 32: "8" * 32}, "profile": {}})   # as node_run.set_node leaves it
    ask(name, "GET", f"sessions/{moved}?tail=1", None, "work")

# ── cards that start helpers: bridge/gateway.py _delegate and _spawn_on_node ──
import threading  # noqa: E402
import time  # noqa: E402

from bridge import channel, gateway, node_client, node_helpers  # noqa: E402

# The owner's own chat: one a phone made can't send work on to other machines (node_helpers.refusal).
far = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"), permission_mode="default")["id"]
turn = ask("", "POST", "run", {"session_id": far, "project": "/shop", "prompt": "Check the rules", "pick_once": True}, keep=False)["job_id"]
ONE, TWIN = "a7" * 16, "b8" * 16
real_read, there = node_trust.read, {"/other": "/srv/work/other"}
node_trust.read = lambda: {**real_read(), "remotes": [{"id": n, "name": "Attic", "level": "admin"} for n in (ONE, TWIN)]}
node_client.online = lambda *a, **k: True
experimental.enabled, was = lambda: True, experimental.enabled


def attic(_node, method, path, body=None, query="", **k):
    """The one thing the plan asks that machine: where the folder is."""
    assert (method, path) == ("GET", "/local/projects"), path
    from urllib.parse import unquote
    path = there.get(unquote(query.split("dir=", 1)[1]))
    return {"base": "/srv/work", "home": "/srv", "rel": path[len("/srv/work"):] if path else "/", "projects": ["/other"]}


node_client.api = attic
starts = []     # what would have started; no helper does
channel.start = lambda chat, plan: starts.append(["here", len(plan)]) or ["x started on Claude, in this folder, read only."]
node_helpers.start = lambda chat, plan: starts.append([plan["node"], plan["path"], len(plan["tasks"])]) or ["x started on Attic."]
BRIEF = "Read every rule of the basket and list the ones that round. " * 4
TASKS = [{"name": "Rules", "brief": BRIEF}, {"name": "Fix", "brief": "Correct the total.", "write": True}]


def helpers(name, node=ONE, tasks=TASKS):
    """One call of the tool, which waits for its card. Returns the card's id and what ends the wait."""
    starts.clear()
    s, j, out = store.get_session(far), runner.get_job(turn), []
    call = (lambda: gateway._spawn_on_node(s, j, {"node": node, "project": "/other", "tasks": tasks})) if node else (lambda: gateway._delegate(s, j, {"tasks": tasks}))
    t = threading.Thread(target=lambda: out.append(call()), daemon=True)
    t.start()
    while t.is_alive() and not (j.pending and any(e.get("request_id") == j.pending[0]["request_id"] for e in j.events)):
        time.sleep(0.01)
    if name:
        ask(name, "GET", f"run/{turn}?cursor=99")

    def answer(name_, **body):
        ask(name_, "POST", f"run/{turn}/respond", {"request_id": j.pending[0]["request_id"], "cursor": 99, **body})
        t.join(5)
        log[-1]["got"] = {"starts": list(starts), "agent": out[0]["content"][0]["text"]}
    return answer


helpers("a card for helpers on another machine")("helpers on another machine denied", behavior="deny")
helpers("the same card, for another machine of that name", TWIN)("helpers on another machine allowed", behavior="allow")
answer_ = helpers(None)
there["/other"] = "/srv/work/moved"
answer_("allowed, but the folder moved", behavior="allow")
there["/other"] = "/srv/work/other"
helpers("a card for helpers here", None)("helpers here allowed", behavior="allow")
helpers(None)("helpers on another machine allowed for the chat", behavior="allow", answers=[{"header": "scope", "labels": ["chat"]}])
starts.clear()
gateway._spawn_on_node(store.get_session(far), runner.get_job(turn), {"node": ONE, "project": "/other", "tasks": [{"brief": "Rewrite it all.", "write": True}]})
log[-1]["got"]["a later call"] = {"card": bool(runner.get_job(turn).pending), "starts": list(starts)}
starts.clear()
store.set_session_field(far, "chat_config", "{}")
helpers("such a card again")
ask("Bypass picked while helpers wait", "POST", "session/settings", {"session_id": far, "permission_mode": "bypassPermissions", "pick": "permission_mode"})
j_ = runner.get_job(turn)
j_.control_answered(next(k for k, v in j_._controls.items() if v[1] == "bypassPermissions"), True)
time.sleep(1.2)
log[-1]["got"] = {"waits": bool(j_.pending), "starts": list(starts)}
# 139 characters are all there, the new line as a space. 140 and 141 come out the same.
helpers("tasks about as long as a card shows", tasks=[{"name": f"T{n}", "brief": "One.\n" + "a" * (n - 5)} for n in (139, 140, 141)])("those denied", behavior="deny")
# The route goes by the id alone: what a phone sends for a question is a yes to this card.
helpers(None)("helpers answered as if asked a question", behavior="allow", answers=[{"header": "Basket", "labels": ["Nothing"]}])
node_trust.read, experimental.enabled = real_read, was

# ── fixed ids, times and folders ────────────────────────────────────────────
ids: dict = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "last_activity", "said_at", "ended"}


def plain(x, key=""):
    if isinstance(x, dict):
        return {plain(k): plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(quote(base, safe=""), quote("/home/you/work", safe="")).replace(base, "/home/you/work").replace(tmp.name, "/home/you")
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
        x = re.sub(r"\bp_[0-9a-f]{8}\b", lambda m: ids.setdefault(m[0], f"p_{len(ids):08x}"), x)
        x = re.sub(r"\bgw-[0-9a-f]{12}\b", lambda m: ids.setdefault(m[0], f"gw-{len(ids):012x}"), x)
        return re.sub(r"\bq[0-9a-f]{10}\b", lambda m: ids.setdefault(m[0], f"q{len(ids):010x}"), x)
    return x


got = [plain(e) for e in log]
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
