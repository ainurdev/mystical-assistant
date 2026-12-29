"""What the bridge's own handlers answer a phone about its bell.

    python3 -B contract/notices/real_answers.py <a checkout of 89bc66d1> [--write]

The real node port's gate and the real dashboard routes, in one temp folder with an empty HOME and
a clock that stands still. It compares with answers.json, or writes it. Not real: the signature (the
phone is let in by hand). Every process and every connection raises. All notices are invented.
"""

import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import parse_qs, urlparse

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(sys.argv[1])
tmp = tempfile.TemporaryDirectory(prefix="mystical-notices-")
home = os.path.realpath(tmp.name)
for d in ("work/shop", "bin", "state"):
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


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import config, node_peer, node_trust, notices, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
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


def _forward(method, local, body, box):
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN,
                                       "Host": f"127.0.0.1:{config.DASH_PORT}", "Content-Length": str(len(body))}, box)
    if method == "GET":
        return h._get_api(u.path, parse_qs(u.query))
    h.rfile = io.BytesIO(body)
    h.do_POST()


log = []


def ask(name, method, body=None, level="admin"):
    peer.update(level=level)
    box, sent = {}, json.dumps(body).encode() if body is not None else b""
    h = _handler(node_peer._Handler, "/node/api/notices", {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: sent
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if isinstance(box.get("body"), dict):
        box["body"].pop("prefs", None)      # #79's, and no part of the bell
    log.append({"name": name, "level": level, "method": method, "path": h.path, **({"sent": body} if body is not None else {}), **box})


notices.emit("started", "chat-1", title="Sort the shelves", body="from Telegram")
notices.emit("approve", "chat-1", title="Sort the shelves", body="invented command")
notices.emit("done", "chat-1", title="Sort the shelves", body="invented last words")
notices.emit("team_in", "team:s1", title="Sam sent you a session", body="invented note", meta={"share": "s1", "kind": "session", "session_id": "chat-2"})
notices.emit("updated", "update:abc", title="Invented update")
for lv in ("run", "work"):
    ask(f"read at {lv}", "GET", level=lv)
    ask(f"mark at {lv}", "POST", {"op": "read", "ids": [1]}, lv)
ask("bell", "GET")
ask("bell again", "GET")                    # reading marked nothing
ask("mark two", "POST", {"op": "read", "ids": [3, 4]})
ask("bell after", "GET")                    # one mark, for whoever reads
ask("mark the same again", "POST", {"op": "read", "ids": [3, 4]})
ask("mark one that isn't there", "POST", {"op": "read", "ids": [999]})
ask("mark an empty list", "POST", {"op": "read", "ids": []})
ask("mark what isn't a number", "POST", {"op": "read", "ids": [True, "1", 1.0, None, [1], {"id": 1}]})
ask("mark a word for a list", "POST", {"op": "read", "ids": "1"})
notices.emit("done", "chat-3", title="Came later", body="invented")
ask("mark two old ones after an arrival", "POST", {"op": "read", "ids": [3, 4]})
ask("bell at the end", "GET")               # 1, 2, 5 and the arrival are as they were
ask("mark nothing named", "POST", {"op": "read"})
ask("mark unread", "POST", {"op": "unread", "ids": [3]})

# Every kind it can send, and what it asks of you.
kinds = {k: ("update" if group == "updates" else tier) for k, (group, tier, _) in notices.CATALOG.items()}
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/notices/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"kinds": %s,\n"answers": [\n' % json.dumps(kinds))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n}\n")
    print(f"wrote {len(log)} answers")
else:
    with open(file, encoding="utf-8") as f:
        kept = json.load(f)
    want = kept["answers"]
    assert kept["kinds"] == kinds, "other kinds than recorded"
    assert want == log, "other answers than recorded: " + str([a["name"] for a, b in zip(want, log) if a != b] or "their number")
    print(f"ok: {len(log)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
