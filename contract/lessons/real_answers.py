"""What the bridge's own handlers answer the phone's lessons panel: the switch, and a chat's brief.

    python3 -B contract/lessons/real_answers.py <a checkout of 89bc66d1> [--write]

The real node port's gate and the real dashboard routes, in one temp folder with an empty HOME. It compares
with answers.json, or writes it. Not real: the signature (the phone is let in by hand). Every process and every
connection raises. All projects and chats are invented, and there is no lesson: the phone asks for none.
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
tmp = tempfile.TemporaryDirectory(prefix="mystical-lessons-")
home = os.path.realpath(tmp.name)
for d in ("bin", "state", "work/shop/.git", "work/.worktrees/shop/wt"):
    os.makedirs(os.path.join(home, d))
with open(os.path.join(home, "work/.worktrees/shop/wt/.git"), "w") as f:
    f.write("gitdir: /invented/shop/.git/worktrees/wt\n")     # a linked checkout, wherever this folder is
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

from bridge import aifeatures, config, node_peer, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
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
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN,
                                       "Host": f"127.0.0.1:{config.DASH_PORT}", "Content-Length": str(len(body))}, box)
    h.rfile = io.BytesIO(body)
    return h._get_api(u.path, parse_qs(u.query))


log = []


def ask(name, sub, level="admin", keep=lambda b: b):
    peer.update(level=level)
    box = {}
    h = _handler(node_peer._Handler, f"/node/api/{sub}", {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle("GET")
    log.append({"name": name, "level": level, "path": h.path, "status": box["status"],
                "body": keep(box["body"]) if box["status"] == 200 else box["body"]})


# Only the switch, and only what says which project a chat is of: the rest is no part of this.
switch = lambda b: {"features": [{"key": f["key"], "enabled": f["enabled"]} for f in b["features"] if f["key"] == "learn"]}  # noqa: E731
ids = {}
brief = lambda b: {"session": {**{k: b["session"][k] for k in ("project", "origin", "node", "worktree", "work_cwd")}, "id": ids[b["session"]["id"]]}}  # noqa: E731
ask("switch as it ships", "aifeatures", keep=switch)
for lv in ("run", "work"):
    ask(f"switch at {lv}", "aifeatures", lv)
aifeatures.set_enabled("learn", True)
ask("switch on", "aifeatures", keep=switch)

for name, project, cwd, origin in (("main", "/shop", "shop", "dashboard"), ("worktree", "/shop", ".worktrees/shop/wt", "dashboard"), ("team", "/shop", "shop", "team:t1")):
    s = store.create_session(555, project, origin=origin, cwd=os.path.join(home, "work", cwd))
    ids[s["id"]] = f"chat-{name}"
    peer.update(level="admin")
    ask(f"brief of the {name} chat", f"session/brief?session={s['id']}", keep=brief)
    log[-1]["path"] = f"/node/api/session/brief?session=chat-{name}"
ask("brief at work", "session/brief?session=chat-main", "work")
ask("brief of no chat", "session/brief?session=nochat")

file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/lessons/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n}\n")
    print(f"wrote {len(log)} answers")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    assert want == log, "other answers than recorded: " + str([a["name"] for a, b in zip(want, log) if a != b] or "their number")
    print(f"ok: {len(log)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
