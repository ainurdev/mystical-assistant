"""What a phone's sidebar is answered about Butlers and their tasks, by the desktop's own code, kept in real.json.

    python3 -B contract/butlerRows/real_rows.py <a checkout at cc07d702>            compare
    python3 -B contract/butlerRows/real_rows.py <a checkout at cc07d702> --write    record

Real: the node port's gate and level check, the routes behind it, the list and its older tasks, the
status map, the pins, the workspaces, the board and the store. Not real: the signature, and the agents
(a job whose process does nothing, and that asks or ends when this file says so), nor the queue, which
starts at once here, nor the other machine, whose answers are written below.

It opens no port and starts no process, and a connection raises. HOME, the database and all that
config reads point into one temp folder. Ids, times and folders are replaced by fixed ones.
"""
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import closing

args = [a for a in sys.argv[1:] if a != "--write"]
if not args:
    sys.exit("which checkout?")
root, here = os.path.abspath(args[0]), os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.TemporaryDirectory(prefix="mystical-rows-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for d in ("work/shop/.git", "work/web/.git", "work/attic/.git", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import butler, config, device_ask, experimental, models, node_client, node_mirror, node_peer, node_run, node_trust, queue_manager, runner, store, workspaces  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE = config.DASH_CHAT_ID, "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}]
store.default_disabled_tools = lambda: []
experimental.enabled = lambda: True                         # a Butler needs that switch
runner.notify_awaiting = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None


class Never:
    """The wait before a check-in, which never ends here."""

    def __init__(self, *_a, **_k): self.daemon = True
    def start(self): pass
    def cancel(self): pass


butler.threading = type("Threading", (), {**{k: getattr(butler.threading, k) for k in dir(butler.threading) if not k.startswith("__")}, "Timer": Never})


class Child:
    def __init__(self): self.stdin = self
    def write(self, _s): pass
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, sent_by=None, sent_why=None, **_k):
    if runner.live_job(session_id):
        return None
    job = runner.Job(job_id or os.urandom(16).hex(), chat_id, session_id)
    job.proc, job.cwd, job.sent_by = Child(), base, sent_by
    with runner._jobs_lock:
        runner._jobs[job.id] = job
    store.start_turn(session_id, job.id, prompt, image_paths, sent_by=sent_by, sent_why=sent_why)
    return job


runner.start_streaming_job = start
runner._journal_q = type("Now", (), {"put": staticmethod(runner._journal_one), "get": lambda *_a: time.sleep(3600)})     # to the store at once


def finish(sid, status="done", stopped=False):
    job = runner.live_job(sid)
    job.pending = []
    job.add({"type": "stopped"} if stopped else {"type": "error", "message": "It broke."} if status == "error"
            else {"type": "result", "result": "Done.", "cost": 0.0, "elapsed": 3, "is_error": False})
    job.status, job.result, job.cost, job.elapsed = status, "Done.", 0.0, 3
    store.finish_turn(job.id, status, 0.0, 3)
    job.exited.set()
    job.proc = None


def asks(sid, question):
    runner.live_job(sid).pending = [{"request_id": "r1", "kind": "question", "at": time.time(), "questions": [
        {"question": question, "header": "Pick", "options": [{"label": "Yes"}, {"label": "No"}]}]}]


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._send = lambda data, code=200, ctype="", cache="": box.update(status=code)
    return h


log: dict = {}


def ask(step, *subs):
    """Signed reads of the phone's, from the gate on."""
    from urllib.parse import parse_qs, urlparse
    for sub in subs:
        box: dict = {}
        h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
        h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: b""

        def forward(_method, local, _b, _p, box=box):
            u = urlparse(local)
            _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)._get_api(u.path, parse_qs(u.query))
        h._forward = forward
        dash._sessions_cache.clear()
        h._handle("GET")
        log.setdefault(step, {})[sub] = box


LISTS = ("sessions", "running", "butlers")


def chat(project, title):
    s = store.create_session(CHAT, project, origin="dashboard", cwd=os.path.join(base, project.lstrip("/")))
    store.rename(s["id"], title)
    return s["id"]


def make_butler(project, title):
    sid = chat(project, title)
    butler.elevate(store.get_session(sid))
    return sid


# ── two workspaces, a Butler in each, both with a task #1; neither is pinned ─────
workspaces.save([{"id": "default", "name": "Default"}, {"id": "w-client00", "name": "Client"}], {"/web": "w-client00"})
shop, web = make_butler("/shop", "Butler of the shop"), make_butler("/web", "Keep the site going")
butler.set_pin(store.get_session(web), False, name="Web")
plain = chat("/shop", "Tidy the reading list")
row = store.get_session
a1, a2 = butler.add(row(shop), [{"title": "Rounding in the basket", "brief": "Round once."}, {"title": "Receipt in two languages", "brief": "Dutch and English."}])
b1, far = butler.add(row(web), [{"title": "New header", "brief": "One line."}, {"title": "Prices from the shop", "brief": "Read them.", "project": "/shop"}])
kid = lambda t: butler.task(t["id"])["session"]  # noqa: E731
first = kid(a1)
asks(first, "Round up or down?")
ask("asks", *LISTS, "workspaces", "projects")
peer["level"] = "work"
ask("asks, at work", *LISTS, "workspaces")
peer["level"] = "run"
ask("asks, at run", *LISTS)
peer["level"] = "admin"

# ── answered: that task works on ─────────────────────────────────────────────
runner.live_job(first).pending = []
ask("answered", *LISTS)

# ── a task in another workspace than its Butler's asks ─────────────────────────
asks(kid(far), "With tax?")
ask("asks from another workspace", *LISTS)
runner.live_job(kid(far)).pending = []

# ── one failed, one was stopped, one done; and the Butler itself asks ──────────
finish(first, "error")
finish(kid(a2), stopped=True)
finish(kid(b1))
start(CHAT, "What is next?", [], session_id=shop, sent_by="dashboard")
asks(shop, "Shall I file the rest?")
ask("ended", *LISTS)
finish(shop)

# ── #1 again: its earlier chat is no task's any more. And the shop's Butler is pinned ─
butler.update(row(shop), "1", "failed")
butler.update(row(shop), "1", "queued")
butler.pump(shop)
again = kid(a1)
asks(again, "And negative totals?")
butler.set_pin(row(shop), True, name="Shop")
ask("again, pinned", *LISTS)

# ── a month later: two finished tasks are past the list's cutoff ───────────────
finish(again)
butler.update(row(shop), "2", "done")
with closing(store._connect()) as c:
    for sid in (kid(a2), kid(b1), first):
        c.execute("UPDATE sessions SET updated=? WHERE id=?", (time.time() - store.LIST_MAX_AGE_SECS - 86400, sid))
    c.commit()
ask("a month later", *LISTS)

# ── one Butler stepped down, the other archived: their tasks stay or go ────────
butler.step_down(row(shop))
store.archive(web)
ask("no Butler any more", *LISTS)

# ── chats nobody named: the store takes the start of their first message, which here Mystical wrote ─
queue_manager.enqueue = lambda sid, prompt, chat_id, sent_by=None, sent_why=None, **_k: start(chat_id, prompt, [], session_id=sid, sent_by=sent_by, sent_why=sent_why)
NODE = "ab" * 16                                            # another desktop of theirs, paired with this one
node_trust.add_remote({"id": NODE, "name": "Attic", "host": "127.0.0.1", "port": 1, "transport": "lan", "level": "run", "secret": "invented", "fingerprint": "invented"})      # in its own temp home
said_there: dict = {}
node_client.api = lambda _node, _method, path, *_a, **_k: said_there.get(path, {})


def unnamed(origin="dashboard"):
    return store.create_session(CHAT, "/shop", origin=origin, cwd=os.path.join(base, "shop"))["id"]


def checked_in(pin=None, name=""):
    """An empty chat made a Butler at its board. Its first message is Mystical's: its task stopped."""
    sid = unnamed()
    butler.elevate(row(sid))
    if pin is not None:
        butler.set_pin(row(sid), pin, name=name)
    t, = butler.add(row(sid), [{"title": "Count the stock", "brief": "HIDDEN-BRIEF of a client."}])
    finish(kid(t))
    butler._pending[sid] = {t["id"]: "stopped"}
    butler._fire(sid)
    finish(sid)
    return sid, kid(t)


moved, counted = checked_in()
pinned, _ = checked_in(True)
short, _ = checked_in(False, "Stock")
report = unnamed()
device_ask._tell("r1", {"session": report}, {"status": "COMPLETED", "device": {"name": "HIDDEN-DEVICE"}, "result": "HIDDEN-REPORT"})
finish(report)
copy = store.duplicate(moved)["id"]                         # the desktop files a copy's name as one that was given
# A task on another machine: there it is a chat without a name, and its first message has the orders behind the brief.
far_task, = butler.add(row(afar := checked_in(False, "Afar")[0]), [{"title": "Paint it", "brief": "Two coats.", "node": NODE}])
there = unnamed(f"node:{NODE}")
start(CHAT, store.last_turn(kid(far_task))["prompt"], [], session_id=there, sent_by="mystical:butler")
finish(there)
# A chat that moved to another machine brings what was said before in front of its next message.
talk = unnamed()
start(CHAT, "Is the kettle on?", [], session_id=talk, sent_by="dashboard")
finish(talk)
went = unnamed(f"node:{NODE}")
start(CHAT, node_run.catch_up(row(talk), NODE, None, has_session=False) + "And the tea?", [], session_id=went, sent_by="dashboard")
finish(went)
# Somebody's own words, which hold the same.
quoted = unnamed()
start(CHAT, "Why does it say \u201c[mystical] A task of yours moved\u201d?", [], session_id=quoted, sent_by="dashboard")
finish(quoted)
given = chat("/shop", "Reply to: The device run you sent finished late")
alike = chat("/shop", "[mystical] notes")
named_task, = butler.add(row(afar), [{"title": "[mystical] in the log: drop it", "brief": "One line."}])
# And both kinds as another machine's, which this desktop copies into its own list.
briefs = [dash._session_brief(row(x)) for x in (moved, kid(named_task))]
mirrored, mirrored_task = "cd" * 16, "ce" * 16
said_there["/local/sessions"] = {"sessions": [{**b, "id": i, "origin": o} for b, i, o in zip(briefs, (mirrored, mirrored_task), ("dashboard", "butler"))]}
node_mirror.sync_list(CHAT, NODE, local={})
ask("named by a first message", *LISTS)

# ── the same ones opened, and out of the lists: the archived list's rows have no `job`, `butler` or `mirror` ─
ARCHIVED = (moved, copy, report, there, went, quoted, given, alike, named_sid := kid(named_task), mirrored)
ask("opened", *(f"sessions/{sid}" for sid in ARCHIVED))
for sid in ARCHIVED:
    store.set_lifecycle(sid, "done")
ask("archived", "history?archived=1", "sessions", f"session/brief?session={mirrored}", *(f"sessions/{sid}" for sid in ARCHIVED))     # a mirrored row there says too little, so the phone asks
log["archived"]["history?archived=1"]["body"]["sessions"].sort(key=lambda r: (r["title"], r["origin"]))      # a copy has its original's times, and then their ids decided
for step in ("opened", "archived"):         # only what names them: what was said there is no part of this
    for sub, box in log[step].items():
        if sub.startswith("sessions/"):
            box["body"].update(turns=[], events=[])

# ── fixed ids, times and folders ─────────────────────────────────────────────
ids: dict = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "last_activity", "said_at", "ended", "since", "last"}
DROP = {"seen", "watched", "styling", "external", "self", "marks", "roots"}      # what the sidebar never reads, and differs by machine


def fixed(x, key=""):
    if isinstance(x, dict):
        return {fixed(k): fixed(v, k) for k, v in x.items() if k not in DROP}
    if isinstance(x, list):
        return [fixed(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200 - (31 * 86400 if x < time.time() - 86400 else 0)
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"\b1[789]\d{8}\.\d+\b", "1798189200", x)
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
        return re.sub(r"\b([aqt])([0-9a-f]{10}|[0-9a-f]{7})\b", lambda m: ids.setdefault(m[0], f"{m[1]}{len(ids):0{len(m[2])}x}"), x)
    return x


names = fixed({"shop": shop, "web": web, "plain": plain, "one": first, "two": kid(a2), "header": kid(b1), "prices": kid(far), "again": again})
got = {step: {fixed(sub): fixed(a) for sub, a in subs.items()} for step, subs in log.items()}
names |= fixed({"moved": moved, "counted": counted, "pinned": pinned, "short": short, "report": report, "copy": copy, "there": there, "went": went, "talk": talk,
               "quoted": quoted, "given": given, "alike": alike, "logged": named_sid, "mirrored": mirrored, "mirroredTask": mirrored_task, "afar": afar})     # after the rest, so that the earlier steps keep their ids
target = os.path.join(here, "real.json")
if "--write" in sys.argv:
    with open(target, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/butlerRows/real_rows.py from the desktop\'s own code at cc07d702. Invented content. Do not edit.",\n"ids": %s,\n"steps": {\n' % json.dumps(names))
        f.write(",\n".join(f"{json.dumps(step)}: {{\n" + ",\n".join(f"  {json.dumps(sub)}: {json.dumps(a, ensure_ascii=False)}" for sub, a in subs.items()) + "\n}" for step, subs in got.items()) + "\n}\n}\n")
    print(f"wrote {len(got)} steps")
else:
    with open(target, encoding="utf-8") as f:
        want = json.load(f)
    off = [f"{step}: {sub}" for step, subs in got.items() for sub, a in subs.items() if json.loads(json.dumps(a)) != want["steps"].get(step, {}).get(sub)]
    if off or names != want["ids"]:
        print(f"other answers than recorded: {off or 'their ids'}")
        sys.stdout.flush()
        os._exit(1)
    print(f"ok: {len(got)} steps are what this checkout says")
sys.stdout.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
