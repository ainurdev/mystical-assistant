"""What the bridge's own handlers answer a phone about a chat at a usage limit.

    python3 -B contract/limitRecovery/real_answers.py <a checkout>            compare
    python3 -B contract/limitRecovery/real_answers.py <a checkout> --write    record

It runs the real node port's gate and the real dashboard routes in one temp folder with an empty HOME,
invented logins and invented chats, and keeps the answers in answers.json; limitRecovery.check.ts holds
the client and the mock to them. `rests_on` holds what the words on the phone rest on, asked of the
bridge's own functions: they run up to the start of the agent, which is replaced by a note of the login,
folder and refusal the turn would have had.

Not real: the signature (the phone is let in by hand) and the stopped turns, which are written to the
store as a limit leaves them. Every process and every connection raises, and is counted.
"""

import io
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-limit-")
home = os.path.realpath(tmp.name)
for d in ("work/shop", "trees/refund", "bin", "state", ".claude", ".mystical", "accounts/2", "accounts/3"):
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


def put(path, data):
    with open(os.path.join(home, path), "w", encoding="utf-8") as f:
        json.dump(data, f)


token = {"claudeAiOauth": {"accessToken": "INVENTED", "refreshToken": "INVENTED", "expiresAt": 4102444800000, "subscriptionType": "max"}}
for at, mail in ((".claude", "sam@one.invalid"), ("accounts/2", "work@one.invalid"), ("accounts/3", "old@one.invalid")):
    put(f"{at}/.credentials.json", token)
    put(".claude.json" if at == ".claude" else f"{at}/.claude.json", {"oauthAccount": {"emailAddress": mail}})
put("accounts/accounts.json", {"2": {}, "3": {}})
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
sys.path.insert(0, root)

from bridge import accounts, config, ladder, limits, machine, native_activity, node_peer, node_trust, profiles, queue_manager, runner, state, store, titler  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB).startswith(home + os.sep), "the database isn't in the temp folder"
store.init()
PHONE, OWNER, FAR = "f0" * 16, 555, 4102444800.0          # 1 January 2100: `at` never comes
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
machine.list_running = lambda: []                         # nothing of this machine's own processes
machine.live_session_ids = lambda: []
native_activity.snapshot = lambda: {}
titler.kick = lambda *a, **k: None
limits._arm_locked = lambda at: None                      # no timer
limits.online = lambda: True                              # at a reset the network is there
started, ran = [], []


def _would_run(job, prompt, _images, cwd, *_a):
    how = "account" if "another account" in prompt else "reset" if "limit has reset" in prompt else "queued"
    ran.append(job)
    started.append({"as": how, "login": job.account_slot, "folder": cwd.replace(home, "/home/you"), "refused": bool(job.refusal)})


class _Now:
    """threading.Thread for the runner: what it would run in the background is done at once."""
    def __init__(self, target=None, args=(), **_k):
        self.go = (lambda: target(*args)) if target is _would_run else (lambda: None)

    def start(self):
        self.go()


runner._run_streaming = _would_run
runner.threading = SimpleNamespace(**{**vars(threading), "Thread": _Now})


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


SAID = "You've hit your session limit · resets 4pm (UTC)"


def chat(name, *, more=(), slot=None, profile=None, origin="dashboard", cwd="trees/refund", said=SAID, runtime=None, parked=True):
    """A chat whose turn a limit cut off, as the runner leaves it."""
    s = store.create_session(OWNER, "/shop", cwd=os.path.join(home, cwd), origin=origin)
    sid = s["id"]
    store.rename(sid, name)
    store.set_claude_session_id(sid, sid)
    if profile:
        store.set_session_field(sid, "profile_id", profile)
    tid = f"{len(ids) + 1:032x}"
    store.start_turn(sid, tid, "Fix the refund", [], model=None, runtime=runtime or (f"claude:{slot}" if slot else None))
    for e in more:
        store.append_event(sid, tid, e)
    store.append_event(sid, tid, {"type": "result", "result": said, "cost": 0, "elapsed": 60, "is_error": True})
    store.finish_turn(tid, "error", 0, 60)
    if parked:
        limits.defer(sid, OWNER, os.path.join(home, cwd), None, None, slot=slot, reset_at=FAR - limits.RESET_BUFFER)
    ids[name] = sid
    return sid


ids = {}
row = lambda *keys: (lambda s: {k: s.get(k) for k in keys})      # noqa: E731
PAGE = ("id", "title", "project", "origin", "cwd", "fallback_policy", "profile_id", "node")
LIST = (*PAGE, "agent", "account")


def page(b):
    return {"session": row(*PAGE)(b["session"]), "turns": [{k: t.get(k) for k in ("prompt", "status", "runtime", "outcome")} for t in b["turns"]]}


def one(name):
    return lambda b: {"sessions": [row(*LIST)(s) for s in b["sessions"] if s["id"] == ids[name]]}


def status(name):
    return lambda b: {"status": {k: v for k, v in b["status"].items() if k == ids[name]}}


def read(what, name):
    sid = ids[name]
    ask(f"{what}: page", "GET", f"sessions/{sid}?tail=1", keep=page)
    dash._sessions_cache.clear()          # the list is kept for a moment there; here it has to be of now
    ask(f"{what}: row", "GET", "sessions?project=/shop", keep=one(name))
    ask(f"{what}: running", "GET", "running", keep=status(name))
    ask(f"{what}: queue", "GET", f"queue?session={sid}")


profiles.create({"name": "Default", "account": ""})
p2 = profiles.create({"name": "On two", "account": "2"})["id"]
p3 = profiles.create({"name": "On three", "account": "3"})["id"]
# ── What a phone reads, and the two answers of the desktop's card it may give ──
a = chat("asked", slot=2, profile=p2)
limits.offer(a, [{"slot": 1, "label": "Account 1 (54% left)"}])
read("asked", "asked")
for lv in ("run", "work"):
    ask(f"running at {lv}", "GET", "running", level=lv)
    ask(f"wait at {lv}", "POST", "notices", {"op": "limit", "session": a}, level=lv)
    ask(f"next at {lv}", "POST", f"sessions/{a}/policy", {"policy": "wait"}, level=lv)
ask("page at run", "GET", f"sessions/{a}?tail=1", level="run")
ask("wait", "POST", "notices", {"op": "limit", "session": a})
read("after wait", "asked")
ask("wait again", "POST", "notices", {"op": "limit", "session": a})
ask("next wait", "POST", f"sessions/{a}/policy", {"policy": "wait"})
dash._sessions_cache.clear()
ask("after next: row", "GET", "sessions?project=/shop", keep=one("asked"))
ask("next, a word it doesn't know", "POST", f"sessions/{a}/policy", {"policy": "never"})
ask("stay stopped", "POST", "notices", {"op": "unpark", "session": a})
read("after stay stopped", "asked")
ask("stay stopped again", "POST", "notices", {"op": "unpark", "session": a})
ask("no such chat", "POST", "notices", {"op": "unpark", "session": "0" * 32})
own = chat("own", origin=f"node:{PHONE}", parked=False)
read("made on a phone", "own")
credits = chat("credits", more=[{"type": "ratelimit", "status": "rejected", "error_code": "credits_required", "resets_at": None, "buy": True}], slot=2, said="Usage credits required", parked=False)
limits.block_credits(credits, 2, True)
read("credits", "credits")
server = chat("server", said="API Error: 529 overloaded", parked=False)
limits.defer_server(server, OWNER, None)
limits._pending[server]["at"] = FAR
read("server error", "server")

# ── What the words rest on ──
rests = {}


def handed(sid, slot):
    """What `Run now on` does, up to the start of the agent."""
    n = len(started)
    took = ladder.take(store.get_session(sid), OWNER, {"kind": "account", "slot": slot, "label": f"account {slot}"}, notify=lambda *a, **k: None)
    state.release_run(sid)
    return {"took": bool(took), "started": started[n:], "still_waits": sid in limits.parked()}


def at_reset(sid):
    """The timer, when the limit is over."""
    n = len(started)
    for k in [k for k in limits._pending if k != sid]:
        limits._pending.pop(k)
    for e in limits._pending.values():
        e["at"] = 0
    limits._fire(notify=lambda *a, **k: None)
    state.release_run(sid)
    return {"started": started[n:]}


accounts.disable(3)
rests["run now on a login that is off"] = handed(chat("off", slot=2), 3)
rests["run now on a login nobody has"] = handed(chat("nobody", slot=2), 9)
gone = chat("not waiting", slot=2)
limits.cancel(gone)
rests["run now in a chat that doesn't wait any more"] = handed(gone, 1)
b = chat("moves", slot=2, profile=p2)
handed(b, 1)
rests["run now moves the chat for good"] = {"login_before": "2", "login_after": profiles.effective(store.get_session(b))["account"] or "1 (default)"}
rests["at the reset: its login was turned off meanwhile"] = at_reset(chat("reset off", slot=3, profile=p3))
rests["at the reset: its profile names another login"] = at_reset(chat("reset moved", slot=3, profile=p2))
os.makedirs(os.path.join(home, "trees/gone"))
c = chat("folder", slot=2, cwd="trees/gone")
os.rmdir(os.path.join(home, "trees/gone"))
rests["at the reset: its worktree is gone"] = at_reset(c)
rests["at the reset: it was told to stay stopped"] = (lambda s: (limits.cancel(s), at_reset(s))[1])(chat("stays", slot=2))
q = chat("queue", slot=2, profile=p2)
queue_manager.pause(q)
queue_manager.enqueue(q, text="Next", prompt="Next", images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], surface="dashboard",
                      chat_id=OWNER, project=os.path.join(home, "work/shop"), agent="claude:1")
rests["a waiting prompt says which login it was given"] = "agent" in queue_manager.snapshot(q)["items"][0]
n = len(started)
queue_manager.resume(q)
state.release_run(q)
rests["a waiting prompt given another login"] = {"started": started[n:], "login_after": profiles.effective(store.get_session(q))["account"] or "1 (default)", "chat_still_waits_for_the_reset": q in limits.parked()}
s2 = chat("both", slot=2)
limits.cancel(s2)
n = len(started)
queue_manager.pause(s2)
queue_manager.enqueue(s2, text="Next", prompt="Next", images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], surface="dashboard",
                      chat_id=OWNER, project=os.path.join(home, "work/shop"))
limits.defer(s2, OWNER, None, None, None, slot=2, reset_at=FAR)
ask("", "POST", "notices", {"op": "unpark", "session": s2})
log.pop()
rests["staying stopped starts a waiting prompt"] = len(started) > n
j = runner.Job("ab" * 16, OWNER, chat("phone job", origin=f"node:{PHONE}", parked=False))
j.status, j.result = "error", SAID
rests["a chat made on a phone waits for the reset"] = bool(runner._maybe_auto_resume(j, home, None, None)) or j.store_session_id in limits.parked()
j = runner.Job("ac" * 16, OWNER, chat("codex job", parked=False))
j.status, j.result, j.runtime = "error", SAID, "acp:codex"
rests["a turn on another agent waits for the reset"] = bool(runner._maybe_auto_resume(j, home, None, None)) or j.store_session_id in limits.parked()

# Who made the chat decides, not who sent the prompt: both, the two ways round, through the real routes.


def cut_off(sid, via):
    """A prompt from the phone (the node port) or from the desktop's own page, whose turn then ends at a limit."""
    sent, box = {"session_id": sid, "project": "/shop", "prompt": "Go on", "force": True}, {}
    if via:
        ask("", "POST", "run", sent)
        box = log.pop()
    else:
        h = _handler(dash.Handler, "/local/run", {}, box)
        h._run(OWNER, sent)
    assert box["status"] == 200, box
    j = ran[-1]
    state.release_run(sid)
    j.status, j.result, j.session_id = "error", SAID, "there"
    row = max(store.turns_of(sid), key=lambda t: t["seq"])
    resumed = bool(runner._maybe_auto_resume(j, home, None, None))
    return {"chat_origin": store.get_session(sid)["origin"].split(":")[0], "turn_sent_by": row["sent_by"], "waits": resumed and sid in limits.parked()}


rests["made on the desktop, prompted from a phone"] = cut_off(chat("theirs", slot=2, parked=False), True)
rests["made from a phone, prompted on the desktop"] = cut_off(chat("ours", origin=f"node:{PHONE}", parked=False), False)
copied = store.duplicate(ids["ours"])["id"]
store.set_claude_session_id(copied, copied)
rests["a copy of a chat made from a phone"] = cut_off(copied, False)
# Going on by itself switched off: no new wait, and one that stands goes on all the same.
standing = chat("standing", slot=2)
config.AUTO_RESUME = False
rests["switched off there: a new limit"] = cut_off(chat("switched off", slot=2, parked=False), True)["waits"]
rests["switched off there: a chat that waits already"] = at_reset(standing)
config.AUTO_RESUME = True
# A late "wait": all it writes, on a newer limit and in a chat that doesn't wait.
late = chat("late", slot=2)
limits.offer(late, [{"slot": 1, "label": "Account 1"}])
first = limits.parked_entry(late)["since"]
limits.defer(late, OWNER, None, None, None, slot=2, reset_at=FAR)
limits.offer(late, [{"slot": 3, "label": "Account 3"}], "why")
store.set_fallback_policy(late, "ask")


def writes(sid):
    n, was, r = len(started), limits.parked_entry(sid), store.get_session(sid)
    bell = len(store.list_notices(0, 200))
    ask("", "POST", "notices", {"op": "limit", "session": sid})
    said, now, then = log.pop()["body"], limits.parked_entry(sid), store.get_session(sid)
    with open(limits._path(), encoding="utf-8") as f:
        assert json.load(f).get(sid) == now, "the file says the same"
    return {"answer": said, "changed_in_the_wait": sorted(k for k in (was or {}) if was[k] != now[k]), "waits": now is not None, "started": len(started) - n,
            "changed_in_the_chat": sorted(k for k in r if r[k] != then[k]), "notices": len(store.list_notices(0, 200)) - bell}


assert limits.parked_entry(late)["since"] > first
rests["a late wait on a newer limit"] = writes(late)
limits.cancel(late)
rests["a late wait in a chat that was stopped"] = writes(late)
# A limit lets the next prompt in the queue start, whether the chat waits or not.
for name, origin in (("waits", "dashboard"), ("phone", f"node:{PHONE}")):
    s3 = chat(f"next {name}", slot=2, origin=origin, parked=False)
    queue_manager.pause(s3)
    queue_manager.enqueue(s3, text="Next", prompt="Next", images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], surface="dashboard",
                          chat_id=OWNER, project=os.path.join(home, "work/shop"))
    queue_manager.get()._q[s3]["paused"] = False
    n = len(started)
    queue_manager.notify_job_done(s3, "none", "error", SAID, 0, 1)
    state.release_run(s3)
    rests[f"the limit's turn ends with a prompt in the queue: {'made on the desktop' if name == 'waits' else 'made from a phone'}"] = {"started": len(started) - n}

text = json.dumps(log, ensure_ascii=False).replace(home, "/home/you")
for name, sid in ids.items():
    text = text.replace(sid, re.sub(r"\W", "_", f"chat_{name}"))
text = re.sub(r'"(since|created)": \d{9,}(\.\d+)?', r'"\1": 1000000', text)
text = re.sub(r'("at": )(?!4102444800)\d{9,}(\.\d+)?', r"\g<1>1000000", text)
text = re.sub(r"retrying in \d+ min", "retrying in 9 min", text)
got = json.loads(text.replace(p2, "p_two").replace(p3, "p_three"))
extra = {"rests_on": rests}
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/limitRecovery/real_answers.py from the bridge\'s own handlers. Do not edit.",\n')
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
