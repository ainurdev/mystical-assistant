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

from bridge import acp_agents, config, experimental, models, node_peer, node_trust, queue_manager, relevance, runner, store  # noqa: E402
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


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, **k):
    if runner.live_job(session_id):
        return None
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


def card(job_id, rid, tool="Bash", inp=None):
    runner._handle_control_request(runner.get_job(job_id), {"request_id": rid, "request": {
        "subtype": "can_use_tool", "tool_name": tool, "input": inp or {"command": "npm test"}}})


png = "data:image/png;name=plan.png;base64," + base64.b64encode(
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89").decode()
csv = "data:text/csv;name=budget.csv;base64," + base64.b64encode(b"a,b\n1,2\n").decode()

# ── the core #63 built on: list, send, cards, steer, stop ───────────────────
chat = ask("a new chat", "POST", "sessions", {"project": "/shop", "title": "Basket rules"}, "run")["session"]
cid = chat["id"]
theirs = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))["id"]
ask("a chat of the owner's, below admin", "POST", "run", {"session_id": theirs, "project": "/shop", "prompt": "hello"}, "work")
ask("nothing to send", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": " "}, "run")
job = ask("a prompt with files", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": "Check the basket", "images": [png, csv]}, "run")["job_id"]
ask("a prompt to a busy chat", "POST", "run", {"session_id": cid, "project": "/shop", "prompt": "And another"}, "run")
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
ask("steered with a file", "POST", f"run/{job}/steer", {"text": "Mind the rounding", "images": [png]}, "run")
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
ask("the models", "GET", "state", None, "run")
ask("the profiles", "GET", "profiles", None, "run")
pick = lambda cat, *names: {"category": cat, "type": "select", "options": [{"value": n.lower().replace(" ", "-"), "name": n} for n in names]}  # noqa: E731
acp_agents.remember_options("codex", "", [pick("model", "Demo Large", "Demo Small"), pick("thought_level", "Low", "High")], None)
ask("the other agents", "GET", "acp/agents", None, "run")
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
ask("held: it may belong elsewhere", "POST", "run", {"session_id": theirs, "project": "/shop", "prompt": "held subject"})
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
