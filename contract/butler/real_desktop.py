"""The bridge's own Butler behind its own node port, for real.check.ts to talk to.

    python3 -B contract/butler/real_desktop.py [a checkout, default this one]

The mock in this folder was written by the hand that wrote the client, so the two agreeing
proves little. This answers one JSON line with one JSON line: `ask` goes through the real gate
(node_peer._Handler._handle) and the real dashboard routes, on an invented Butler; anything
else in `do` is what somebody does at the desktop, by the code that does it there.

Real: the level check, whose chat it is, the board, its cards, updates, recommendations,
follow-ups, Retro, the job's snapshot. Not real: the signature (the phone is let in by hand),
the agent (a job with a stand-in process that takes what is written to it) and the model behind
the Retro's reviewer, which finds nothing. Which folder either is given is the bridge's own choice.

`busy` gives a Butler the desktop's own queue and start of a turn as well, where the bridge holds a Retro's message to what
it was sent for. Only the agent's process isn't there: `over` says how a turn ended, `handed` that the agent has its message.

A Butler whose turns run on another machine lives here too, behind the same store: what is `away`
can only be found while that other machine is the one asked (`there`), as over the real wire.

It opens no port, and a connection to anywhere, or a process, raises. HOME, the state and the projects are an
empty temp folder and PATH is empty, so nothing of this machine's Mystical is read or found.
"""

import contextlib
import json
import os
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-butler-")
base = os.path.realpath(os.path.join(tmp.name, "work"))
shop = os.path.join(base, "shop")
for d in (shop, os.path.join(base, "notes", ".git"), os.path.join(tmp.name, "bin"), os.path.join(tmp.name, "state")):
    os.makedirs(d)
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=tmp.name, PATH=os.path.join(tmp.name, "bin"), TMPDIR=tmp.name, BASE_PATH=base,
    BRIDGE_DB=os.path.join(tmp.name, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(tmp.name, "accounts"),
    CLAUDE_BIN=os.path.join(tmp.name, "no-claude"), CODEX_HOME=os.path.join(tmp.name, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(tmp.name, "ux"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network


class _NoProcess(subprocess.Popen):
    """PATH is empty already. A program named by its whole path isn't started either."""

    def __init__(self, *_a, **_k):
        raise FileNotFoundError("this check starts nothing")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


subprocess.Popen = _NoProcess
os.system = os.fork = os.posix_spawn = os.posix_spawnp = _no_process
out, sys.stdout = sys.stdout, sys.stderr     # what the bridge prints isn't an answer
sys.path.insert(0, root)

from bridge import (butler, butler_recs, chatplan, check_waits, config, council, experimental, node_client, node_peer, node_run,  # noqa: E402
                    node_trust, retro, runner, store)
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT = config.DASH_CHAT_ID
PHONE, OTHER, HERE = "f0" * 16, "0e" * 16, "5d" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
# This desktop as the other machine knows it, once a Retro passed on to there is to be held (`busy`).
STUDIO, passes = {"id": HERE, "name": "Studio", "kind": "mine", "level": "admin", "network": "both"}, [False]
on = {"experimental": True}
experimental.enabled = lambda: on["experimental"]
store.default_disabled_tools = lambda: []
runner.notify_awaiting = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer) if peer else None
node_trust.peer = lambda dev: dict(peer) if peer and dev == PHONE else dict(STUDIO) if dev == HERE and passes[0] else None
node_trust.touch_peer = lambda *a, **k: None
node_trust.node_id = lambda: HERE
node_trust.own_addresses = lambda: {}
node_trust.read = lambda: {"remotes": [{"id": OTHER, "name": "Attic"}], "peers": [], "name": "Studio"}
butler.DEBOUNCE_S = 3600.0       # a Butler's own check-in would start a turn nobody asked for here
reviewers = []


def _reviewer(cwd):
    """Where the model that makes a Retro is started, and what it finds in there."""
    real = os.path.realpath(cwd)
    reviewers.append({"cwd": real, "files": os.listdir(real),
                      "in_projects": real == base or real.startswith((base + os.sep, os.path.join(os.path.realpath(tmp.name), "trees") + os.sep))})
    return json.dumps({"items": [], "keep": []})


runner.run_blocking = lambda chat_id, prompt, *a, cwd=None, **k: (_reviewer(cwd), None, None, False)
council.seat_agent = lambda agent, acct, prompt, cwd, *a, **k: {"ok": True, "text": _reviewer(cwd)}


class Child:
    """Stands where the agent's process would: it takes what is written, and does nothing."""

    def __init__(self):
        self.stdin, self.closed, self.got = self, False, []

    def write(self, s): self.got.append(s)
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


begun = []         # the chats that got a turn


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, **k):
    if runner.live_job(session_id):
        return None
    job = runner.Job(job_id or os.urandom(16).hex(), chat_id, session_id)
    job.proc, job.cwd = Child(), project or shop
    begun.append(session_id)
    if there:
        away.add(session_id)
    with runner._jobs_lock:
        runner._jobs[job.id] = job
    store.start_turn(session_id, job.id, prompt, image_paths)
    return job


_real_start = runner.start_streaming_job
turns = {}          # of a Butler with the desktop's queue: its turns so far, (job, prompt, pictures)


def _start(*a, **k):
    return _real_start(*a, **k) if k.get("session_id") in turns else start(*a, **k)


runner.start_streaming_job = _start
runner._run_streaming = lambda job, prompt, images, *a: turns[job.store_session_id].append((job, prompt, list(images)))
runner._ensure_journal_thread = lambda: None
# Events go to the store at once, by the bridge's own writer, not when its thread gets to them.
runner._journal_q = type("Now", (), {"put": staticmethod(runner._journal_one)})


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._send = lambda data, code=200, ctype="", cache="": box.update(status=code, body=None)
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    h, u = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box), urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


away, there, refuses, loses = set(), [], [None], [False]
copies, crossed = {}, []        # a copy's id here to the row that stands for the chat over there, which has the same id in truth
_get_session = store.get_session
store.get_session = lambda sid, *a, **k: None if sid in away and not there else _get_session(sid, *a, **k)


def _attic(node, method, path, body=None, timeout=0, query=""):
    """node_client.api: the other machine's own routes, which know its own chats."""
    from urllib.parse import parse_qs
    crossed.append([method, path])
    for sid, far in copies.items():
        query, body = query.replace(sid, far), json.loads(json.dumps(body).replace(sid, far))
    if refuses[0] is not None and method == "POST":
        raise node_client.NodeError("not while its update runs", refuses[0])
    box = {}
    h = _handler(dash.Handler, path, {"X-Mystical-Via-Node": HERE} if passes[0] else {}, box)
    there.append(1)
    try:
        if method == "GET":
            h._get_api(path, parse_qs(query))
        else:
            h._post_api(path, body or {})
    finally:
        there.pop()
    if loses[0] and method == "POST":
        raise node_client.NodeError("no answer came back")
    if box["status"] != 200:
        raise node_client.NodeError((box["body"] or {}).get("error") or "no", box["status"])
    said = json.dumps(box["body"])
    for sid, far in copies.items():
        said = said.replace(far, sid)
    return json.loads(said)


node_client.api = _attic


def ask(method, path, body=None):
    box = {}
    h = _handler(node_peer._Handler, path, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    return box


# ── At the desktop ───────────────────────────────────────────────────────────

def _task(bid, seq):
    return butler.find(bid, f"#{seq}", history=True)


def _job(bid, seq):
    return runner.live_job(_task(bid, seq)["session"])


def make(origin="dashboard", far=False, title="Harbor release", worktree=False, plain=False):
    """A Butler somebody made: `origin` says where, `far` that its turns run on another machine,
    `worktree` that its chat works in a folder of its own. `plain`: a chat that isn't a Butler."""
    passes[0] = False
    cwd = os.path.join(tmp.name, "trees", "harbor") if worktree else shop
    os.makedirs(cwd, exist_ok=True)
    s = store.create_session(CHAT, "/shop", origin=origin, cwd=cwd)
    store.rename(s["id"], title)
    if far:
        node_run.set_node(store.get_session(s["id"]), OTHER, "/shop")
    if not plain:
        butler.elevate(store.get_session(s["id"]), by="you")
    return s["id"]


def copy(machine, origin="dashboard", butler=False):
    """Another machine's chat as this desktop lists it, stored the way node_mirror stores one. `origin`: what it is over there.
    `butler`: that chat is a Butler, and the row here says so as node_mirror has it."""
    import time
    import uuid
    sid, now = uuid.uuid4().hex, time.time()
    store.upsert_mirror(CHAT, sid, "/shop", "Over there", now, now, {
        "id": machine, "project": {machine: "/shop"}, "remote": {machine: sid},
        "mirror": {"node": machine, "cursor": 0, "linked": [], "origin": origin}})
    if butler:
        copies[sid] = far = make(title="Over there")
        away.add(far)
        store.set_session_field(sid, "butler", json.dumps({"since": None, "by": "mirror"}))
    return sid


def over_there(sid):
    """The row of a copy's chat on its own machine."""
    return copies[sid]


def passed_on():
    """What was asked of the other machine so far."""
    return crossed


def send_away(butler_id):
    """Somebody at the desktop picks another machine for its turns."""
    node_run.set_node(store.get_session(butler_id), OTHER, "/shop")


def begin(butler_id, plain=False):
    """Its first turn on the other machine, which makes the Butler, or `plain` the chat, that runs there. Returns that one's id."""
    rid = make(title="Harbor release", plain=plain)
    away.add(rid)
    node_run.remember_remote(butler_id, OTHER, rid)
    return rid


def plan(butler_id, seq, steps):
    """The plan its agent writes with chat_plan."""
    chatplan.tool(store.get_session(_task(butler_id, seq)["session"]), {"action": "set", "steps": steps})


def wait(butler_id, seq, commands, then, held=""):
    """Its agent ended its turn to wait for these checks. `held`: why the last one hasn't begun."""
    s = store.get_session(_task(butler_id, seq)["session"])
    ids = [check_waits.start(s, c) for c in commands]
    for i in ids[:-1] if held else ids:
        check_waits.began(i)
    if held:
        check_waits.queued(ids[-1], held)
    return check_waits.add(s, {"checks": ids, "then": then})


def set_aside(butler_id, title, until):
    """An item of a Retro that is over, put off until then."""
    retro.start(store.get_session(butler_id), "open")
    reviewed()
    rid = retro.latest(butler_id)["id"]
    with retro._c() as c:
        iid = retro._insert(c, rid, 0, {"section": "choices", "kind": "choice", "title": title}, "model")
        c.commit()
    retro.save(store.get_session(butler_id), {"item": iid, "later_until": until})
    retro.dismiss(store.get_session(butler_id))
    return iid


told, tells = [], [True]


from bridge import queue_manager as _queue  # noqa: E402
_real_enqueue = _queue.enqueue


def _enqueue(sid, **kw):
    if not tells[0]:
        raise OSError("the message to the Butler didn't go out")
    told.append({"butler": sid, "text": kw["text"], "images": [os.path.relpath(p, config.UPLOAD_DIR) for p in kw["images"]]})
    return "q"


def review(butler_id, items):
    """A Retro as its reviewer would leave it: what waits on a task now, and these. What it sends is only noted."""
    from bridge import queue_manager
    queue_manager.enqueue = _enqueue
    retro._ping = lambda *a: None
    retro.start(store.get_session(butler_id), "open")
    reviewed()
    rid = retro.latest(butler_id)["id"]
    with retro._c() as c:
        for n, i in enumerate(items):
            retro._insert(c, rid, 100 + n, {"section": "dec", "kind": "choice", **i}, "model")
        c.commit()
    return rid


def _nth(butler_id, n):
    """Its turns, once the queue's thread has begun the nth."""
    import time
    until = time.time() + 10
    while len(turns[butler_id]) < n and time.time() < until:
        time.sleep(0.01)
    time.sleep(0.05)        # and none more
    return turns[butler_id]


def _put(sid, field, value):
    with contextlib.closing(store._connect()) as c:
        c.execute(f"UPDATE sessions SET {field}=? WHERE id=?", (value, sid))
        c.commit()


def _head(cwd, branch):
    with open(os.path.join(cwd, ".git", "HEAD"), "w", encoding="utf-8") as f:
        f.write(f"ref: refs/heads/{branch}\n")


def busy(butler_id, idle=False):
    """It works in a checkout of its own, by the desktop's own queue, and is in a turn (`idle`: in none). A message waits behind that."""
    from bridge import queue_manager, titler
    titler.kick = lambda *a, **k: None
    passes[0] = bool(there)
    cwd = os.path.join(base, f"tidy-{len(turns)}")
    os.makedirs(os.path.join(cwd, ".git"))
    _head(cwd, "main")
    _put(butler_id, "cwd", cwd)
    turns[butler_id] = []
    queue_manager.enqueue = _real_enqueue
    if not idle:
        queue_manager.enqueue(butler_id, text="first", prompt="first", images=[], model=None, effort=None, permission_mode=None,
                              width=0, sel=[], surface="dashboard", chat_id=CHAT, project=shop)
        _nth(butler_id, 1)


def started(butler_id, n=0):
    """What its turns were started with, once there are `n`."""
    return [[prompt, len(images)] for _, prompt, images in _nth(butler_id, n)]


def handed(butler_id):
    """The agent has the message of its newest turn: what the runner notes once it is written."""
    job = _nth(butler_id, 1)[-1][0]
    if getattr(job, "hold", None):
        job.hold.mark("delivered")


def over(butler_id, how="done"):
    """Its turn ended: done, error or interrupted. The queue goes on by itself."""
    from bridge import queue_manager, state
    job = turns[butler_id][-1][0]
    job.status = how
    store.finish_turn(job.id, how, None, 1)
    state.release_run(butler_id)
    queue_manager.notify_job_done(butler_id, job.id, how, None, None, 1)


def moved(butler_id, how):
    """What changes there. branch, main: its folder's. gone, back: the folder. unpaired, paired: this phone, anew."""
    cwd = store.get_session(butler_id)["cwd"]
    if how in ("branch", "main"):
        _head(cwd, "main" if how == "main" else "wt/other")
    elif how in ("gone", "back"):
        os.rename(*((cwd, cwd + ".away") if how == "gone" else (cwd + ".away", cwd)))
    elif how == "paired":
        peer["paired"] = peer.get("paired", 0) + 1


def resend(butler_id):
    """RETRY on the desktop's own screen, of the last message in its queue."""
    from bridge import queue_manager
    q = queue_manager.get()
    return str(q.retry(butler_id, q.snapshot(butler_id)["items"][-1]["id"]))


def draft(butler_id, item, **kw):
    """Somebody answers an item on the dashboard."""
    retro.save(store.get_session(butler_id), {"item": item, **kw})


def picture(butler_id, item, remove=None, off=None):
    """Somebody adds a picture to an item there, or takes one off, or something becomes of its file. Invented bytes, no
    picture. `off`: gone, changed, or unknown (from before a name had the hash of what was added). Where they are now."""
    import base64
    b, had = store.get_session(butler_id), retro._item(item)["images"]
    if off == "gone":
        os.remove(had[-1])
    elif off == "changed":
        with open(had[-1], "wb") as f:
            f.write(b"not a pictura")
    elif off == "unknown":
        to = os.path.join(os.path.dirname(had[-1]), "1-abcdef.png")
        os.rename(had[-1], to)
        with retro._c() as c:
            c.execute("UPDATE retro_items SET images=? WHERE id=?", (json.dumps([*had[:-1], to]), item))
            c.commit()
    elif remove is not None:
        retro.save(b, {"item": item, "remove_image": remove})
    else:
        retro.save(b, {"item": item, "add_image": "data:image/png;base64," + base64.b64encode(b"not a picture").decode()})
    return [os.path.relpath(p, config.UPLOAD_DIR) for p in retro._item(item)["images"]]


def limits(count=8, mb=10):
    """That machine's settings for pictures."""
    config.UPLOAD_MAX_COUNT, config.UPLOAD_MAX_MB = count, mb


def messages(to=True):
    """What reached a Butler so far. `to`: whether the next one does."""
    tells[0] = to
    return told


def decided(butler_id):
    return [d["text"] for d in retro.decisions(butler_id)]


def reviewed():
    """Every run of the Retro's reviewer so far, once none is under way."""
    import time
    until = time.time() + 20
    while retro._workers and time.time() < until:
        time.sleep(0.05)
    return [{**r, "gone": not os.path.exists(r["cwd"])} for r in reviewers]


def folder(butler_id, seq):
    """Where that task's agent was started, under the projects' folder."""
    return "/" + os.path.relpath(_job(butler_id, seq).cwd, base)


def add(butler_id, tasks):
    return [t["id"] for t in butler.add(store.get_session(butler_id), tasks, by="you")]


def card(butler_id, seq, rid, tool="Bash", input=None):  # noqa: A002
    runner._handle_control_request(_job(butler_id, seq), {"request_id": rid, "request": {
        "subtype": "can_use_tool", "tool_name": tool, "input": input or {"command": "npm test"}}})


def say(butler_id, seq, text):
    _job(butler_id, seq).add({"type": "text", "text": text})


def finish(butler_id, seq, result):
    job = _job(butler_id, seq)
    job.add({"type": "result", "result": result, "cost": 0.0, "elapsed": 3, "is_error": False})
    job.status, job.result, job.cost, job.elapsed = "done", result, 0.0, 3
    store.finish_turn(job.id, "done", 0.0, 3)
    job.exited.set()
    job.proc = None
    return job.id


def again(butler_id, seq, prompt="Go on"):
    """Its chat's next turn, as when somebody writes there."""
    return start(CHAT, prompt, [], session_id=_task(butler_id, seq)["session"]).id


def answer(butler_id, seq, rid, behavior="allow", answers=None):
    """Answered on the board there, by butler/respond."""
    return butler.respond(store.get_session(butler_id), {"task": _task(butler_id, seq)["id"], "request_id": rid,
                                                         "behavior": behavior, "answers": answers})[1]


def taken(butler_id, seq):
    """What reached the task's agent, as its process would read it."""
    sid = _task(butler_id, seq)["session"]
    return [json.loads(line) for j in list(runner._jobs.values()) if j.store_session_id == sid and j.proc for line in j.proc.got]


def recommend(butler_id, items):
    from types import SimpleNamespace
    job = SimpleNamespace(id=os.urandom(16).hex(), events=[], add=lambda ev: None, store_session_id=butler_id)
    return [r["id"] for r in butler_recs.propose(store.get_session(butler_id), job, items, strict=False)[0]]


def mode(butler_id, to, seq=0):
    store.set_permission_mode(_task(butler_id, seq)["session"] if seq else butler_id, to)


def set_task(butler_id, seq, state):
    butler.update(store.get_session(butler_id), f"#{seq}", state)


def tell(butler_id, seq, text):
    """The Butler's own message to its task. After the task's end it wakes it."""
    return butler.tell(store.get_session(butler_id), f"#{seq}", text)


def further(butler_id, seq=0, state="", rec=""):
    """A task, in that state and without a chat, or a recommendation, that is for another machine."""
    with contextlib.closing(store._connect()) as c:
        if seq:
            c.execute("UPDATE butler_tasks SET node=?, state=?, session=NULL WHERE butler=? AND seq=?", (OTHER, state, butler_id, seq))
        if rec:
            c.execute("UPDATE butler_recs SET node=? WHERE id=?", (OTHER, rec))
        c.commit()


def attic(refusing, losing=False):
    """The status the other machine turns down every change with, 0 when it isn't reached, None: it takes them. `losing`: does them, and
    its answer is lost."""
    refuses[0], loses[0] = refusing, losing


def begins(butler_id, seq):
    """How often a turn was started for that task, over all its attempts."""
    t = _task(butler_id, seq)
    return sum(begun.count(s) for s in {t["session"], *butler._attempts(t["id"])} if s)


def is_butler(butler_id):
    """What the chat's own row here says."""
    return butler.is_butler(store.get_session(butler_id))


def lock(butler_id, name, note):
    """A limit somebody sets."""
    from bridge import butler_locks
    butler_locks.set_limit(butler_id, name, 1, note, by="you")


def prompt(butler_id, seq):
    """All that its agent was started with."""
    with contextlib.closing(store._connect()) as c:
        return c.execute("SELECT prompt FROM turns WHERE session_id=? ORDER BY started LIMIT 1", (_task(butler_id, seq)["session"],)).fetchone()[0]


def losing(butler_id, seq, how):
    """What becomes of the next answer to that task's request. taken: as it is. refused: it was answered elsewhere. after and
    before: whether it arrived when its machine's answer got lost, which its job tells by neither True nor False. raised: it
    arrived and the call broke."""
    job = _job(butler_id, seq)
    real = job.respond

    def respond(*a, **k):
        tried.append(how)
        if how in ("taken", "after", "raised"):
            real(*a, **k)
        if how == "raised":
            raise TimeoutError("no answer")
        return True if how == "taken" else False if how == "refused" else None
    job.respond = respond


tried = []


def tries():
    """Every answer that was given to such a job."""
    return tried


def role(butler_id, to):
    """What the chat's own row here says, without a word to anybody else."""
    store.set_session_field(butler_id, "butler", json.dumps({"since": 1.0, "by": "you"}) if to == "butler" else None)


def step_down(butler_id):
    butler.step_down(store.get_session(butler_id))


def level(to):
    """This phone's access there, or null: it isn't paired any more."""
    peer.clear()
    if to:
        peer.update(id=PHONE, name="Phone", kind="mine", level=to, network="both")


def switch(to):
    on["experimental"] = to


OPS = {f.__name__: f for f in (ask, make, add, card, say, finish, again, answer, taken, recommend, mode, set_task, step_down, level, switch,
                               begin, plan, folder, reviewed, wait, set_aside, send_away, copy, review, draft, picture, limits, messages, decided, further, attic, is_butler, role, losing, tries, lock, prompt, over_there, passed_on,
                               busy, started, handed, over, moved, resend, begins, tell)}
for line in sys.stdin:
    req = json.loads(line)
    if req.get("butler_id") in away:
        there.append(1)             # somebody at that machine
    try:
        res = {"ok": OPS[req.pop("do")](**req)}
    except Exception as e:  # noqa: BLE001 — a fixture that went wrong fails the check that asked for it
        import traceback
        traceback.print_exc()
        res = {"error": repr(e)}
    there.clear()
    out.write(json.dumps(res) + "\n")
    out.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
