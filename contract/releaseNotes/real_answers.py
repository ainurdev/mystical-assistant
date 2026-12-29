"""What the bridge's own handlers answer a phone that reads release notes, and what that read does.

    python3 -B contract/releaseNotes/real_answers.py <a checkout of 89bc66d1> [--write]

The real node port's gate and the real dashboard route, in one temp folder with an empty HOME and a
clock that stands still. It compares with answers.json, or writes it. Each read must leave the store
as it was, start no process and thread, and try no connection. Not real: the signature (the phone is let in
by hand) and the note of when a device was last seen, which the port makes for every request. All
updates are invented.
"""

import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlparse

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(sys.argv[1])
tmp = tempfile.TemporaryDirectory(prefix="mystical-release-notes-")
home = os.path.realpath(tmp.name)
for d in ("work/mystical", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=os.path.join(home, "work"),
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), GIT_LEVEL_FILE=os.path.join(home, "state", "git-level.json"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="", DASH_TOKEN="invented", ALLOWED_CHAT_IDS="555",
    MYSTICAL_UX_DIR=os.path.join(home, "ux"), MCP_SERVERS="")
time.tzset()

tried = []


def _nowhere(*_a, **_k):
    tried.append("a connection")
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    tried.append("a process")
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import config, node_peer, node_trust, notices, selfupdate, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
selfupdate.REPO = os.path.join(home, "work", "mystical")
NOW, PHONE = 1798185600.0, "f0" * 16
time.time = lambda: NOW
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(local, box):
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN,
                                       "Host": f"127.0.0.1:{config.DASH_PORT}"}, box)
    h._get_api(u.path, parse_qs(u.query))


def _state():
    with sqlite3.connect(config.BRIDGE_DB) as c:
        return list(c.iterdump()), sorted(os.path.join(d, f) for d, _, fs in os.walk(home) for f in fs if "bridge.db" not in f)


log = []
_start = threading.Thread.start


def ask(name, level="admin", sub="changelog"):
    peer.update(level=level)
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(local, box)
    before = _state()
    tried.clear()
    threading.Thread.start = lambda *_a, **_k: tried.append("a thread")
    try:
        h._handle("GET")
    finally:
        threading.Thread.start = _start
    assert not tried, f"{name}: the read tried {tried}"
    assert _state() == before, f"{name}: the read changed something"
    log.append({"name": name, "level": level, "path": sub, **box})


ask("before any update")
notices.emit("done", "chat-1", title="Invented chat", body="invented last words")
notices.emit("updated", "update:" + "b" * 40, title="Invented update", body="Lists — Open faster\nAnswers — Show what you picked",
             meta={"from": "a" * 40, "to": "b" * 40, "commits": 5, "branch": "master", "rest": 3, "url": "https://example.com/compare", "ai": True,
                   "go": ["settings:appearance", None], "when": [None, "a question was answered"],
                   "media": [None, {"still": "invented.webp", "clip": None}]})
notices.emit("coming", "coming", title="Invented waiting update", body="Git — name the branch",
             meta={"from": "b" * 40, "to": "c" * 40, "commits": 1, "branch": "master", "rest": 0, "url": None, "ai": False, "written": NOW - 60})
for lv in ("run", "work", "admin"):
    ask(f"notes at {lv}", lv)
ask("notes again")                          # still unread: reading marked nothing
ask("a route it hasn't got", sub="changelog-invented")
for i in range(60):
    notices.emit("updated", f"update:{i}", title=f"Invented {i}", body="x" * 700, meta={})
ask("more than it sends")
last = log.pop()["body"]["notices"]
limits = {"updates": len(last), "body": len(last[0]["body"])}

file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/releaseNotes/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"limits": %s,\n"answers": [\n' % json.dumps(limits))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n}\n")
    print(f"wrote {len(log)} answers")
else:
    with open(file, encoding="utf-8") as f:
        kept = json.load(f)
    assert kept["limits"] == limits, "other limits than recorded"
    assert kept["answers"] == log, "other answers than recorded: " + str([a["name"] for a, b in zip(kept["answers"], log) if a != b] or "their number")
    print(f"ok: {len(log)} answers are what {root} says, and no read changed, started or reached anything")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
