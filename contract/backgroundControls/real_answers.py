"""What the bridge's own code answers a phone about a chat's background commands.

    python3 -B contract/backgroundControls/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/backgroundControls/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate, the real dashboard routes and the real runner.Job in one temp folder
with an empty HOME and invented chats. backgroundControls.check.ts holds the client and the mock to
answers.json. `rests_on` holds what the words on the phone rest on, asked of the runner's own functions.

Not real: the signature (the phone is let in by hand), the agent's program (an object that notes what is
written to it) and the commands (words in the program's own `task_started` lines). Every process and
every connection raises, and is counted.
"""

import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-background-")
home = os.path.realpath(tmp.name)
for d in ("work/shop", "bin", "state", ".claude", ".mystical"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=os.path.join(home, "work"),
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), GIT_LEVEL_FILE=os.path.join(home, "state", "git-level.json"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:INVENTED", DASH_TOKEN="invented", ALLOWED_CHAT_IDS="555", NOTIFY_ENABLE="0",
    MYSTICAL_UX_DIR=os.path.join(home, "ux"), MCP_SERVERS="")
time.tzset()
went = []


def _nowhere(*_a, **_k):
    went.append("connection")
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    went.append("process")
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
os.kill = os.killpg = _no_process
sys.path.insert(0, root)

from bridge import config, goals, machine, native_activity, node_peer, node_trust, queue_manager, runner, state, store, titler  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB).startswith(home + os.sep), "the database isn't in the temp folder"
store.init()
PHONE, OWNER = "f0" * 16, 555
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
machine.list_running = lambda: []                         # nothing of this machine's own processes
machine.live_session_ids = lambda: []
native_activity.snapshot = lambda: {}
titler.kick = lambda *a, **k: None


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN, "Host": f"127.0.0.1:{config.DASH_PORT}", "Content-Length": str(len(body))}, box)
    if method == "GET":
        return h._get_api(u.path, parse_qs(u.query))
    h.rfile = io.BytesIO(body)
    h.do_POST()


log = []


def ask(name, method, sub, body=None, level="admin", keep=None):
    """`keep` cuts the answer to what the phone reads of it."""
    peer.update(level=level)
    box, raw = {}, json.dumps(body).encode() if body is not None else b""
    before = went.count("connection")
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    got = box.get("body")
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}),
                "status": box.get("status"), "body": keep(got) if keep and box.get("status") == 200 else got, "connections": went.count("connection") - before})
    return got


class Child:
    """The agent's program, as far as a Job knows it: something that takes lines and can be ended."""
    def __init__(self, job):
        self.job, self.lines, self.stdin, self.pid, self.code = job, [], self, 0, None

    def write(self, line):
        self.lines.append(json.loads(line))

    def flush(self):
        pass

    def poll(self):
        return self.code

    def terminate(self):
        self.code = 0
        state.release_run(self.job.store_session_id)
        self.job.exited.set()

    kill = terminate


ids = {}


def chat(name, commands, *, origin="dashboard", answered=False):
    """A chat with a turn that started these commands, told the way the agent's program tells it."""
    sid = store.create_session(OWNER, "/shop", cwd=os.path.join(home, "work/shop"), origin=origin)["id"]
    store.rename(sid, name)
    job = runner.Job(f"{len(ids) + 1:032x}", OWNER, sid)
    store.start_turn(sid, job.id, "Build it", [], model=None, runtime=None)
    job.proc = Child(job)
    runner._register(job)
    state.acquire_run(sid, OWNER)
    for tid, kind, text, command in commands:
        job.bash_cmds[f"use_{tid}"] = (command,)
        runner._note_background(job, {"subtype": "task_started", "task_id": tid, "task_type": kind, "tool_use_id": f"use_{tid}", "description": text})
    if answered:
        job.status = "done"
    ids[name] = sid
    return job


def ends(job, tid, status):
    runner._note_background(job, {"subtype": "task_notification", "task_id": tid, "status": status, "summary": ""})


def snap(b):
    return {k: b.get(k) for k in ("status", "events", "next_cursor", "pending", "waiting", "exited", "noted") if k in b}


def answer(name, job, body, level="admin"):
    ask(name, "POST", f"run/{job.id}/respond", body, level=level, keep=snap)


def stop(tid):
    return {"request_id": f"bg:{tid}", "behavior": "deny"}


def notice(tid, on):
    return {"request_id": f"bg:{tid}", "behavior": "allow", "answers": [{"header": "notify", "labels": ["on"] if on else []}]}


rests = {}
said = [("t1", "local_bash", "Build the shop", "invented-build --all"), ("t2", "local_monitor", "Watch the log", "invented-watch")]
a = chat("two", said, answered=True)
ask("read", "GET", f"run/{a.id}?cursor=0", keep=snap)
answer("notice on", a, notice("t1", True))
answer("notice on again", a, notice("t1", True))
answer("notice off", a, notice("t1", False))
rests["what a notice tells the agent's program"] = len(a.proc.lines)
answer("stop", a, stop("t1"))
rests["what a stop tells the agent's program"] = [x["request"] for x in a.proc.lines]
answer("stop, a second time before it ended", a, stop("t1"))
rests["a second stop is passed on too"] = len(a.proc.lines) == 2
answer("an id it doesn't know", a, stop("t9"))
ends(a, "t1", "stopped")
ask("read after the stop", "GET", f"run/{a.id}?cursor=0", keep=snap)
answer("stop after it ended", a, stop("t1"))
answer("notice after it ended", a, notice("t1", True))
answer("no request id", a, {"behavior": "deny"})
for lv in ("run", "work"):
    ask(f"read of the desktop's own chat at {lv}", "GET", f"run/{a.id}?cursor=0", level=lv, keep=snap)
    answer(f"stop in the desktop's own chat at {lv}", a, stop("t2"), level=lv)
own = chat("own", said[:1], origin=f"node:{PHONE}")
for lv in ("run", "work"):
    ask(f"read of the phone's own chat at {lv}", "GET", f"run/{own.id}?cursor=0", level=lv, keep=snap)
    answer(f"notice in the phone's own chat at {lv}", own, notice("t1", lv == "run"), level=lv)
again = chat("again", [("t1", "local_bash", "Build the shop", "invented-build --all")])
ends(again, "t1", "completed")
runner._note_background(again, {"subtype": "task_started", "task_id": "t1", "task_type": "local_bash", "description": "Another one"})
answer("an id that came back", again, stop("t1"))
deaf = chat("deaf", said[:1], answered=True)
deaf.proc = None
answer("stop, and its program takes nothing", deaf, stop("t1"))
over = chat("over", said[:1], answered=True)
over.exited.set()
answer("stop in a turn that is over", over, stop("t1"))
ask("no such turn", "POST", "run/" + "e" * 32 + "/respond", stop("t1"))

# ── What a phone can't see, and what starts when a chat gets free ──
hidden = chat("hidden", said[:1], origin=f"node:{PHONE}")
job_queue = queue_manager.get()
took = job_queue.enqueue(ids["hidden"], text="Next", prompt="Next", images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], surface="dashboard",
                         chat_id=OWNER, project=os.path.join(home, "work/shop"))
for lv in ("run", "work", "admin"):
    ask(f"queue of the phone's own chat at {lv}", "GET", f"queue?session={ids['hidden']}", level=lv, keep=lambda b: {"paused": b["paused"], "waiting": [x["status"] for x in b["items"]]})
rests["phone's own chat, queued at the desktop"] = [x["status"] for x in job_queue.snapshot(ids["hidden"])["items"]]
job_queue.withdraw(ids["hidden"], lambda it, _turn: it.id == took)
began = []
freed = queue_manager.PreviewQueue(run_fn=lambda it: None if state.is_running(it.session_id) else began.append(it.text) or "next")
f = chat("freed", said[:1])
more = {"images": [], "model": None, "effort": None, "permission_mode": None, "width": None, "sel": [], "surface": "dashboard", "chat_id": OWNER, "project": "/shop"}
freed.enqueue(ids["freed"], text="Next", prompt="Next", **more)
f.background("t1", stop=True)
ends(f, "t1", "stopped")
f.status = "done"
before = list(began)
grace, runner.BG_SHELL_GRACE = runner.BG_SHELL_GRACE, 0.01
runner._watchdog(f, f.proc)                              # the turn's own end calls the next line, after it gave the slot back
freed.notify_job_done(ids["freed"], f.id, "done", "", 0, 1)
runner.BG_SHELL_GRACE = grace
rests["the last command was stopped, a prompt waited"] = {"before the turn ended": before, "after": began, "no command left": not f.bg_tasks}
queued = []
queue_manager.enqueue = lambda sid, **k: queued.append(k) or {"id": "q"}


def runs_out(job, cap=0.01):
    """The real watchdog, on a wait that is over at once."""
    n = len(queued)
    job.bg_cap = cap
    runner._watchdog(job, job.proc)
    for _ in range(100):
        if len(queued) > n:
            break
        time.sleep(0.01)
    got = queued[n:]
    return {"ends": [e["state"] for e in job.events if e["type"] == "background_done"], "over": job.exited.is_set(), "messages": len(got),
            **({"sent_by": got[0]["sent_by"], "surface": got[0]["surface"], "has_the_command": "invented-build --all" in got[0]["text"],
                "mode_or_model_of_its_own": any(got[0][k] for k in ("model", "effort", "permission_mode"))} if got else {})}


rests["the wait runs out, notice off"] = runs_out(chat("runs out", said[:1], answered=True))
j = chat("runs out, on", said, answered=True)
j.background("t1", notify=True)
rests["the wait runs out, notice on for one of two"] = runs_out(j)
j = chat("ended first", said[:1], answered=True)
j.background("t1", notify=True)
ends(j, "t1", "completed")
runner.BG_SHELL_GRACE = 0.01
rests["it ended by itself, notice on"] = runs_out(j)
j = chat("given way", said[:1], answered=True)
j.background("t1", notify=True)
n = len(queued)
rests["a new prompt ends the wait"] = {"ended": runner.end_bg_wait(ids["given way"]), "ends": j.events[-1]["state"], "messages": len(queued) - n}
rests["a new prompt while the agent works"] = runner.end_bg_wait(ids["own"])
j = chat("holds", said[:1], answered=True)
rests["a turn that waits holds its chat"] = state.is_running(ids["holds"]) and j.bg_waiting()
g = chat("goal", said[:1], answered=True)
goals.create(ids["goal"], "Invented goal")
n = len(queued)
went_on = goals.continue_after_turn(g)
rests["a chat gets free with an empty queue and a goal"] = {"goes on": went_on, "surface": queued[-1]["surface"], "sent_by": queued[-1]["sent_by"], "prompts": len(queued) - n}
o = chat("other first", said, answered=True)
ends(o, "t2", "stopped")
took_it = o.background("t1", stop=True)                  # as the phone sent it while t2 still ran
ends(o, "t1", "stopped")
rests["the other one was stopped before this stop arrived"] = {"taken all the same": took_it, "commands left": len(o.bg_tasks), "still waits": o.bg_waiting()}
o = chat("other finished", said, answered=True)
ends(o, "t2", "completed")
rests["the other one finished before this stop arrived"] = {"taken all the same": o.background("t1", stop=True)}
x, y = chat("one turn", said[:1]), chat("another turn", said[:1])
x.background("t1", stop=True)
rests["the same id in two turns"] = {"told": [len(x.proc.lines), len(y.proc.lines)]}
z = chat("twice", said[:1])
runner._note_background(z, {"subtype": "task_started", "task_id": "t1", "task_type": "local_bash", "description": "Newer"})
rests["the same id twice in one turn: what it names"] = [t["text"] for t in z.bg_tasks.values()]
gone_job = z.id
runner._jobs.clear()                                     # as a restart leaves it
ask("stop after a restart", "POST", f"run/{gone_job}/respond", stop("t1"))
rests["the longest wait, in seconds"] = [runner.BG_WAIT_CAP, j.set_bg_cap(999999), j.set_bg_cap(1)]

text = json.dumps(log, ensure_ascii=False).replace(home, "/home/you")
for name, sid in ids.items():
    text = text.replace(sid, "chat_" + "".join(c if c.isalnum() else "_" for c in name))
got = json.loads(text)
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/backgroundControls/real_answers.py from the bridge\'s own handlers. Do not edit.",\n')
        f.write('"rests_on": {\n' + ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in rests.items()) + "\n},\n")
        f.write('"answers": [\n' + ",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, b in zip(want["answers"], got) if a != b] + [k for k, v in rests.items() if want["rests_on"].get(k) != v]
    assert not off and len(want["answers"]) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers and {len(rests)} rules are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
