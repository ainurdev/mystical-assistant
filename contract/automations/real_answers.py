"""What the bridge's own handlers answer about automations, waits and notices.

    python3 -B contract/automations/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/automations/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes on an invented project, and
keeps the answers in answers.json; automations.check.ts holds the client and the mock to them.
Not real: the signature (the phone is let in by hand), the clock (it stands still), and the agent
(a stand-in that starts nothing). No schedule runs: the loop that looks for due ones isn't started.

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
import time as real_time
import types

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-automations-")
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
tidy = os.path.join(base, ".worktrees", "shop", "wt-tidy")
git(shop, "worktree", "add", "-q", "-b", "wt/tidy", tidy)
sys.path.insert(0, root)

from bridge import automations as au, autoparse, config, experimental, limits, machine, node_peer, node_trust, queue_manager, runner, store, waits  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
NOW = 1798189200.0      # 2026-12-25 09:00 UTC, 10:00 in Amsterdam
clock = {"now": NOW}
au.time = types.SimpleNamespace(**{k: getattr(real_time, k) for k in ("localtime", "mktime", "strftime", "strptime", "sleep")}, time=lambda: clock["now"])
autoparse._ask_model = lambda *a, **k: None
au.WATCH_S = 0.01
machine.list_running = lambda *a, **k: []
machine.live_session_ids = lambda *a, **k: set()
queued = []
queue_manager.enqueue = lambda sid, **k: queued.append({"sid": sid, **k}) or {"id": "q1", "session": sid}
runner.notify_woken = lambda *a, **k: None
started = []


class Job:
    """In an agent's place."""
    def __init__(self, cwd=None):
        self.cwd = cwd
        self.status, self.result, self.refusal, self.pending, self.tokens = "running", "It is dry until noon.\nMore below.", None, None, {"in": 900, "out": 100}


def _start(chat_id, prompt, images, **kw):
    # The folder is the real runner's own choice; only the agent in it is missing.
    _, cwd, _ = runner._finalize_run_context(store.get_session(kw["session_id"]), kw["project"], permission_mode=kw.get("permission_mode"), origin=kw.get("origin"))
    started.append({"job": Job(cwd), **kw})
    return started[-1]["job"]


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


def finish(status="done"):
    started[-1]["job"].status = status
    until = real_time.time() + 5
    while any(m.get("job") for m in au._mem.values()):
        assert real_time.time() < until, "the stand-in's run never ended"
        real_time.sleep(0.01)
    with au._lock:                          # its watcher writes the row before it lets go
        pass


POSTS = ("save", "toggle", "delete", "run", "test", "preview", "parse", "try", "script")
DAILY = {"kind": "daily", "count": 1, "start": "09:00", "end": "18:00", "days": [0, 1, 2, 3, 4]}
FORM = {"name": "Morning look", "prompt": "Look at the shop", "project": "/shop", "mode": "plan", "chat": "new", "model": "", "trigger": DAILY}

# ── who may ─────────────────────────────────────────────────────────────────
for lv in ("run", "work"):
    ask(f"the list at {lv}", "GET", "automations", None, lv)
    for p in POSTS:
        ask(f"{p} at {lv}", "POST", f"automations/{p}", {}, lv)
    ask(f"what is busy at {lv}", "GET", "running", None, lv)
    ask(f"ending a wait at {lv}", "POST", "sessions/none/wait", {"action": "cancel"}, lv)
    ask(f"notices at {lv}", "GET", "notices", None, lv)
    ask(f"changing notices at {lv}", "POST", "notices", {"op": "read", "ids": []}, lv)
ask("the list with Experimental off", "GET", "automations")
ask("a run with Experimental off", "POST", "automations/run", {"id": "x"})
experimental.set_enabled(True)

# ── the list, the clock ─────────────────────────────────────────────────────
ask("an empty list", "GET", "automations")
ask("the projects", "GET", "projects", keep=("projects", "names", "base"))
ask("the checkouts", "GET", "git/worktrees?project=%2Fshop")
ask("when noon in two days is", "POST", "automations/preview", {"project": "", "trigger": {"kind": "once", "at": "2026-12-27T12:00"}})
ask("when noon in nine days is", "POST", "automations/preview", {"project": "", "trigger": {"kind": "once", "at": "2027-01-03T12:00"}})
ask("when an hour from now is", "POST", "automations/preview", {"project": "", "trigger": {"kind": "daily", "count": 1, "start": "11:00", "end": "11:00"}})
ask("the next times", "POST", "automations/preview", {"project": "/shop", "trigger": DAILY})
ask("a time gone by", "POST", "automations/preview", {"project": "/shop", "trigger": {"kind": "once", "at": "2026-12-24T09:00"}})

# ── making one ──────────────────────────────────────────────────────────────
a = ask("a new one", "POST", "automations/save", {**FORM, "enabled": True})["automation"]
ask("a new one, paused", "POST", "automations/save", {**FORM, "name": "Paused", "enabled": False})
for name, change in (("without a name", {"name": " "}), ("without a prompt", {"prompt": ""}), ("without a project", {"project": ""}),
                     ("in a project that is gone", {"project": "/nowhere"}), ("with no time", {"trigger": {"kind": "daily", "count": 0}}),
                     ("at a time gone by", {"trigger": {"kind": "once", "at": "2026-12-24T09:00"}}), ("with an unknown model", {"model": "nobody"}),
                     ("on one of the bot's own commands", {"trigger": {"kind": "telegram", "command": "help"}}),
                     ("watching outside", {"trigger": {"kind": "path", "paths": ["../../private"]}})):
    ask(f"one {name}", "POST", "automations/save", {**FORM, **change})
quiet = ask("an unknown mode", "POST", "automations/save", {**FORM, "name": "Odd", "mode": "whatever", "chat": "whatever", "enabled": False})["automation"]
assert (quiet["mode"], quiet["chat"]) == ("acceptEdits", "new"), "a mode it doesn't know becomes one that edits files, without a word"
ask("removing that", "POST", "automations/delete", {"id": quiet["id"]})
again = ask("changes to one that is gone", "POST", "automations/save", {"id": "gone00000000", **FORM, "name": "Back again"})["automation"]
assert again["id"] != "gone00000000" and again["enabled"], "a save to a removed one makes a new one, switched on"
ask("removing it again", "POST", "automations/delete", {"id": again["id"]})
off = ask("changes to one that is gone, kept off", "POST", "automations/save", {"id": "gone00000000", **FORM, "name": "Kept off", "enabled": False})["automation"]
assert not off["enabled"], "sent with enabled false, the one it makes is paused"
ask("removing it once more", "POST", "automations/delete", {"id": off["id"]})
ask("removing one that is gone", "POST", "automations/delete", {"id": "gone00000000"})
changes = ask("changes", "POST", "automations/save", {"id": a["id"], **FORM, "prompt": "Look at the shop, twice", "enabled": False})["automation"]
assert changes["enabled"], "a save never turns off one that is there: it doesn't read `enabled` then"

# ── running, pausing ────────────────────────────────────────────────────────
ask("a run", "POST", "automations/run", {"id": a["id"]})
ask("a second run beside it", "POST", "automations/run", {"id": a["id"]})
finish()
ask("after the run", "GET", "automations")
ask("pausing", "POST", "automations/toggle", {"id": a["id"], "on": False})
ask("turning on", "POST", "automations/toggle", {"id": a["id"], "on": True})
ask("turning on one that is gone", "POST", "automations/toggle", {"id": "gone00000000", "on": True})
ask("running one that is gone", "POST", "automations/run", {"id": "gone00000000"})
once = ask("a one-time run", "POST", "automations/save", {**FORM, "name": "Just once", "trigger": {"kind": "once", "at": "2026-12-26T09:00"}})["automation"]
clock["now"] += 2 * 86400
ask("turning on one whose time has gone by", "POST", "automations/toggle", {"id": once["id"], "on": True})
clock["now"] = NOW
ask("removing", "POST", "automations/delete", {"id": once["id"]})

# ── a run mixed up by off and on (AUTO-F7) ──────────────────────────────────
ask("a run to lose", "POST", "automations/run", {"id": a["id"]})
au.toggle(a["id"], False)
lost = au.toggle(a["id"], True)
assert not lost["running"] and lost["runs"][-1]["status"] == "running", "off and on, and the desktop follows it no more"
ask("a run nobody follows", "GET", "automations")
finish_first = started[-1]["job"]
ask("a second run beside a lost one", "POST", "automations/run", {"id": a["id"]})
finish_first.status = "done"
finish()

# ── a draft: test, try, script, a sentence ──────────────────────────────────
TIMER = {"kind": "timer", "every": 60, "check": {"kind": "command", "command": "echo two new; true"}}
ask("a check that says yes", "POST", "automations/test", {"project": "/shop", "trigger": TIMER})
ask("a check that says no", "POST", "automations/test", {"project": "/shop", "trigger": {**TIMER, "check": {"kind": "command", "command": "echo false"}}})
ask("a check without its script", "POST", "automations/test", {"project": "/shop", "trigger": {**TIMER, "check": {"kind": "script", "script": "nowhere.sh"}}})
ask("a draft run once", "POST", "automations/try", FORM)
finish()
ask("a chat for a script", "POST", "automations/script", {"project": "/shop", "description": "Is there new stock?", "path": "scripts/stock.sh"})
ask("a sentence", "POST", "automations/parse", {"text": "Every weekday at 9, look at the commits. Don't change anything.", "project": "/shop"})
ask("a sentence without a time", "POST", "automations/parse", {"text": "Look at the commits", "project": ""})

# ── waits ───────────────────────────────────────────────────────────────────
one = store.create_session(config.DASH_CHAT_ID, "/shop", origin="dashboard", cwd=tidy, permission_mode="plan")
two = store.create_session(config.DASH_CHAT_ID, "/shop", origin="dashboard", cwd=shop, permission_mode="plan")
store.rename(one["id"], "Merge the basket")
store.rename(two["id"], "Tidy the basket")


def wait():
    with waits._lock:
        waits._load_locked()
        waits._waits[one["id"]] = {"on": two["id"], "title": "Tidy the basket", "then": "merge it", "since": NOW, "chat_id": config.DASH_CHAT_ID}


wait()
ask("a chat that waits", "GET", "running", keep=("status",))
ask("where that chat works", "GET", f"sessions/{one['id']}?tail=1", keep=("session",))
ask("going on now", "POST", f"sessions/{one['id']}/wait", {"action": "resume"})
ask("going on when it doesn't wait", "POST", f"sessions/{one['id']}/wait", {"action": "resume"})
wait()
ask("ending the wait", "POST", f"sessions/{one['id']}/wait", {"action": "cancel"})
ask("an unknown word for it", "POST", f"sessions/{one['id']}/wait", {"action": "x"})
ask("a wait of no chat", "POST", "sessions/none/wait", {"action": "cancel"})

# ── a schedule that goes on in a worktree's chat, and the worktree goes ─────
# The real save, toggle, tick, fire and folder choice; the agent is the stand-in, and the clock is moved by hand.
kept = ask("one that goes on in a chat", "POST", "automations/save", {**FORM, "name": "Goes on", "chat": "same", "trigger": {**DAILY, "start": "11:00", "days": []}})["automation"]
au._update(kept["id"], session_id=one["id"])            # as after a run in that chat
ask("turning it on beside its worktree", "POST", "automations/toggle", {"id": kept["id"], "on": True})
for other in au._load():
    if other["id"] != kept["id"]:
        au._update(other["id"], enabled=False)
clock["now"] = NOW + 3600 + 5
au.tick()
assert (started[-1]["session_id"], started[-1]["job"].cwd) == (one["id"], tidy), "with the worktree there, a due run starts in it"
finish()
clock["now"] = NOW + 7200
runner.start_streaming_job = lambda *a, **k: None       # what the real one answers while the chat has a turn
ask("a run now while its chat is busy", "POST", "automations/run", {"id": kept["id"]})
runner.start_streaming_job = _start
assert all(q["surface"] == "wait" for q in queued), "refused, and nothing of it is kept in the queue"
limits._last_tries[one["id"]] = 1                       # not its first time, so no notice of it below
limits.defer(one["id"], config.DASH_CHAT_ID, tidy, reset_at=real_time.time() + 3600)     # a turn there that a usage limit stopped
git(shop, "worktree", "remove", "--force", tidy)        # after it was saved and turned on, all in order
limits.online = lambda: True                            # at the reset the network is there
limits._pending[one["id"]]["at"] = 0
limits._fire()
assert (started[-1]["session_id"], started[-1]["job"].cwd) == (one["id"], shop), "the limit resets: it goes on by itself, in the main checkout"
started[-1]["job"].status = "done"
clock["now"] = NOW + 86400 + 3600 + 5
au.tick()
assert (started[-1]["session_id"], started[-1]["job"].cwd) == (one["id"], shop), "the next due run of the same chat starts in the main checkout"
finish()
after = ask("after its worktree went", "GET", "automations")
row = next(x for x in after["automations"] if x["id"] == kept["id"])
assert row["enabled"] and not row["note"] and row["runs"][-1]["status"] == "done" and shop not in json.dumps(row), "and nothing in the list says so"
au.run_now(kept["id"])
assert started[-1]["job"].cwd == shop, "Run now does the same"
finish()
wait()
waits.resume(one["id"])
assert queued[-1]["sid"] == one["id"] and not [k for k in queued[-1] if "cwd" in k or "folder" in k], "a wait goes on through the queue, which is told no folder"
ask("removing the one that goes on", "POST", "automations/delete", {"id": kept["id"]})
ask("a check says where it runs", "POST", "automations/test", {"project": "/shop", "trigger": {"kind": "timer", "every": 60, "check": {"kind": "command", "command": "pwd"}}})
clock["now"] = NOW

# ── a save on top of somebody else's ────────────────────────────────────────
au._update(a["id"], enabled=True)
ask("a change at the desktop", "POST", "automations/save", {"id": a["id"], **FORM, "prompt": "The owner's words"})
over = ask("a save that never saw it", "POST", "automations/save", {"id": a["id"], **FORM, "prompt": "The phone's words", "enabled": False})["automation"]
assert over["prompt"] == "The phone's words", "no version is asked for: the later save wins, with a 200"

# ── the clocks change (28 March 2027, 02:00 to 03:00) ───────────────────────
clock["now"] = 1806148800.0                             # 27 March, 13:00 there
ask("times a day across the clocks' change", "POST", "automations/preview", {"project": "/shop", "trigger": {**DAILY, "days": []}})
ask("once on the day the clocks change", "POST", "automations/preview", {"project": "/shop", "trigger": {"kind": "once", "at": "2027-03-28T09:00"}})
clock["now"] = NOW
ask("the checkouts without it", "GET", "git/worktrees?project=%2Fshop")

# ── notices ─────────────────────────────────────────────────────────────────
from bridge import notices  # noqa: E402

store.add_notice("done", two["id"], "", "All tests pass.", {})
got = ask("the notices", "GET", "notices")
ask("one read", "POST", "notices", {"op": "read", "ids": [got["notices"][0]["id"]]})
ask("a route changed", "POST", "notices", {"op": "prefs", "patch": {"events": {"done": {"tg": "always"}}}})
ask("quiet hours on", "POST", "notices", {"op": "prefs", "patch": {"quiet": {"on": True}}})
ask("a route it doesn't know", "POST", "notices", {"op": "prefs", "patch": {"events": {"done": {"tg": "sometimes"}}}})
ask("a word it doesn't know", "POST", "notices", {"op": "x"})

# ── the same every time: folders, ids, moments ──────────────────────────────
ids = {}


def plain(x, key=""):
    if isinstance(x, dict):
        # A notice keeps the real clock.
        return {plain(k): 0 if k == "at" and "verb" in x else plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, float) and key not in ("next_at", "upcoming", "next", "now", "at", "last_check", "last_fire", "since") and x > 1e9:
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
        f.write('{\n"about": "Written by contract/automations/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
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
