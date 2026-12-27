"""A desktop to ask questions from: the bridge's own handlers, over stdin and stdout.

    python3 -B contract/questions/desktop.py [a checkout, default this one]

questions.check.ts starts it and puts the phone's real client on the other end. The mock desktop is
written by the hand that wrote the client, so a question it asks proves little: here the agent's own
lines go through runner._handle_event, _handle_control_request and gateway._ask_user, and every answer
to the phone is the node port's (bridge/node_peer.py _handle) and the dashboard's routes behind it.

Not real: the signature (the phone is let in by hand), and the agent (a stand-in process that keeps
what is written to it; its lines come from the check). As contract/real_answers.py it opens no port, a
connection to anywhere raises, no process starts, and all state is one temp folder with an empty HOME.

One JSON object a line, in both directions: {"n", "do", ...} and {"n", "ok"} or {"n", "error"}.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
from urllib.parse import parse_qs, urlparse

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-questions-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for d in ("work/shop/.git", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
out, sys.stdout = sys.stdout, sys.stderr    # what the bridge prints is not an answer


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import butler, config, experimental, gateway, git, models, node_peer, node_run, node_trust, queue_manager, relevance, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}]
store.default_disabled_tools = lambda: []
runner.notify_awaiting = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
relevance.should_check = lambda *a, **k: False
git._run = lambda *a, **k: (128, "", "no repository")     # the invented folders are none
try:
    from bridge import run_target
    run_target.outcome = lambda *a, **k: True             # Child is there at once
except ImportError:
    pass


class Child:
    """Stands where the agent's process would: it keeps what is written, and does nothing."""

    def __init__(self):
        self.stdin, self.got = self, []

    def write(self, s): self.got.append(json.loads(s))
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


ran = {"on": None}    # what the row of the next turn says ran it


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, **_k):
    if runner.live_job(session_id):
        return None
    job = runner.Job(job_id or os.urandom(16).hex(), chat_id, session_id)
    job.proc, job.cwd = Child(), os.path.join(base, "shop")
    with runner._jobs_lock:
        runner._jobs[job.id] = job
    store.start_turn(session_id, job.id, prompt, image_paths, runtime=ran["on"])
    return job


real_start, runner.start_streaming_job = runner.start_streaming_job, start
# Events go to the store at once, by the bridge's own writer, not when its thread gets to them.
runner._journal_q = type("Now", (), {"put": staticmethod(runner._journal_one)})


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _route(method, local, body, headers, box):
    h, u = _handler(dash.Handler, local, headers, box), urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


def request(c):
    """As the phone's: through the node port's level check, then the dashboard's own route."""
    box: dict = {}
    raw = json.dumps(c["body"]).encode() if c.get("body") is not None else b""
    h = _handler(node_peer._Handler, c["path"], {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: raw
    h._forward = lambda m, local, b, p: _route(m, local, b, {"X-Mystical-Via-Node": PHONE}, box)
    h._handle(c["method"])
    return box


def there(c):
    """As the dashboard on the desktop itself."""
    box: dict = {}
    _route(c["method"], c["path"], json.dumps(c.get("body") or {}).encode(), {}, box)
    return box


def _job(c=None):
    """The newest turn, of one chat if `c` names it."""
    chat = (c or {}).get("chat")
    with runner._jobs_lock:
        return [j for j in runner._jobs.values() if not chat or j.store_session_id == chat][-1]


def butler_chat(c):
    """A Butler made on the desktop, and its running task with a chat of its own: as butler.elevate and butler._start leave them."""
    b = store.create_session(555, "/shop", cwd=os.path.join(base, "shop"))
    store.rename(b["id"], "Shop Butler")
    store.set_session_field(b["id"], "butler", json.dumps({"since": 1.0, "by": "you"}))
    b, pump = store.get_session(b["id"]), butler.pump
    butler.pump = lambda *_a, **_k: None
    try:
        t = butler.add(b, [{"title": "Tidy the basket", "brief": "An invented task."}])[0]
    finally:
        butler.pump = pump
    s = store.create_session(b["chat_id"], "/shop", origin="butler", cwd=b["cwd"])
    store.rename(s["id"], t["title"])
    butler._set(t["id"], session=s["id"], state="running", started=1.0, node=c.get("node") or "")
    return {"butler": b["id"], "task": s["id"]}


def turn(c):
    """A turn the desktop starts by itself, as a Butler's wake-up does."""
    return {"job": start(555, c["prompt"], [], session_id=c["chat"]).id}


def agent(c):
    """One line of Claude's stream-json, as runner._run_streaming hands it on."""
    line = c["line"]
    (runner._handle_control_request if line.get("type") == "control_request" else runner._handle_event)(_job(c), line)


asked: list = []


def ask_user(c):
    """Mystical's own card tool, as an agent with no question tool of its own calls it (Codex: the call waits)."""
    job = _job(c)
    gateway._agent_of = lambda s: "codex"
    threading.Thread(target=lambda: asked.append(gateway._ask_user(store.get_session(job.store_session_id), job, {"questions": c["questions"]})), daemon=True).start()


def runs_on(c):
    """The turns from here on run there, as node_run.start writes it on their rows. None: on this desktop."""
    ran["on"] = c["runtime"]


def moves(c):
    """The chat's own pick of a machine, for its next turn."""
    store.set_node(c["chat"], {"id": c["node"]})


def knows(c):
    """The desktop shows Butlers' boards, and is paired with these machines. Nothing asks them anything."""
    experimental.set_enabled(True)
    read = node_trust.read
    node_trust.read = lambda *a, **k: {**read(*a, **k), "remotes": c["machines"]}


def relayed(c):
    """What the bridge's own code leaves on the rows of turns another machine runs. Only the asking of that machine is left out."""
    node, runs = c["node"], []
    node_run._run = node_run._resume = lambda *a, **k: None
    node_run._their_turn = lambda *a: ("Go", None, None, None, None)
    chat = lambda origin=None: store.create_session(config.DASH_CHAT_ID, "/shop", origin=origin, cwd=os.path.join(base, "shop"))["id"]   # noqa: E731
    row = lambda sid: store.transcript(sid)["turns"][-1]["runtime"]   # noqa: E731
    sent, came, had = chat(), chat(), chat()
    for sid in (sent, came, had):
        store.set_node(sid, {"id": node, "remote": {node: "r-" + sid}})
    real_start(config.DASH_CHAT_ID, "Go", [], project=os.path.join(base, "shop"), session_id=sent)
    ok = node_run.adopt(came, node, "r-" + came, "a" * 32)
    store.start_turn(had, "b" * 32, "Go", [])           # no code writes such a row for that turn: made by hand
    ok = node_run.adopt(had, node, "r-" + had, "b" * 32) and ok
    # That machine's side: a chat this desktop's peer made there, which its own owner sends on.
    there_, pick = chat("node:" + PHONE), {"action": "session_node", "node": node}
    says = [f({"method": "POST", "path": p, "body": {**pick, "session_id": there_}})["status"]
            for f, p in ((request, "/node/api/nodes"), (there, "/local/nodes"))]
    node_run.start = lambda chat_id, session, *a, **k: runs.append(node_run.remote_of(session)[0])
    real_start(config.DASH_CHAT_ID, "Go", [], project=os.path.join(base, "shop"), session_id=there_)
    return {"sent": row(sent), "came": row(came), "had": row(had), "adopted": ok, "peer_and_owner": says, "went_on_to": runs}


def over(c):
    """The process ended, after its result."""
    job = _job(c)
    store.finish_turn(job.id, "done", 0.0, 3)
    job.exited.set()
    queue_manager.notify_job_done(job.store_session_id, job.id, "done", job.result, 0.0, 3)


def level(c): peer["level"] = c["level"]
def heard(c): return {"claude": _job(c).proc.got, "ask_user": asked, "pending": len(_job(c).pending), "turns": store.count_turns(_job(c).store_session_id)}


DO = {f.__name__: f for f in (request, there, butler_chat, turn, agent, ask_user, runs_on, moves, knows, relayed, over, level, heard)}
for line in sys.stdin:
    cmd = json.loads(line)
    try:
        said = {"n": cmd["n"], "ok": DO[cmd["do"]](cmd)}
    except Exception as e:  # noqa: BLE001 - the check reads it
        said = {"n": cmd["n"], "error": repr(e)}
    out.write(json.dumps(said) + "\n")
    out.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
