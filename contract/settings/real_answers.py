"""What the bridge's own handlers answer a phone about its everyday settings.

    python3 -B contract/settings/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/settings/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes in one temp folder with an empty
HOME, and keeps the answers in answers.json; settings.check.ts holds the client and the mock to
them. It also shows why the System settings stay on the desktop: `envsettings` is asked with
invented tokens, and only whether their ends are in the answer is kept.

Not real: the signature (the phone is let in by hand) and the clock. Every process and every
connection raises. The start of waiting ticket work is replaced and counted.
"""

import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-settings-")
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
    TELEGRAM_BOT_TOKEN="12345:INVENTED-ENDS-IN-WXYZ", DASH_TOKEN="invented-ends-in-qrst", ALLOWED_CHAT_IDS="555",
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

from bridge import config, node_peer, node_trust, store, tickets  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
boots = []
tickets.boot = lambda: boots.append(1)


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
    import io
    h.rfile = io.BytesIO(body)
    h.do_POST()


log = []


def ask(name, method, sub, body=None, level="admin", kind="mine", keep=True):
    peer.update(level=level, kind=kind)
    box, raw = {}, json.dumps(body).encode() if body is not None else b""
    before = len(boots)
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    for t in threading.enumerate():
        if t is not threading.main_thread() and getattr(t, "_target", None) is tickets.boot:
            t.join(5)
    if keep:
        log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box, "starts_tickets": len(boots) - before})
    return box


READS = ("notices", "aifeatures", "savers", "git-level", "experimental")
for lv in ("run", "work", "admin"):
    for sub in READS:
        ask(f"{sub} at {lv}", "GET", sub, level=lv)
for sub, body in (("notices", {"op": "prefs", "patch": {"away_min": 9}}), ("aifeatures", {"key": "title", "enabled": True}), ("savers", {"key": "trim_tests", "mode": "on"}), ("git-level", {"scope": "machine", "key": None, "level": "push"})):
    ask(f"write {sub} at work", "POST", sub, body, "work")
prefs = lambda patch: {"op": "prefs", "patch": patch}  # noqa: E731
ask("hours", "POST", "notices", prefs({"quiet": {"from": "23:00", "to": "06:30", "needs": False}}))
ask("hours it can't use", "POST", "notices", prefs({"quiet": {"from": "24:00", "to": "7", "needs": "yes"}}))
ask("away", "POST", "notices", prefs({"away_min": 20}))
ask("away it can't use", "POST", "notices", prefs({"away_min": 500}))
ask("switch on", "POST", "aifeatures", {"key": "title", "enabled": True})
ask("switch off", "POST", "aifeatures", {"key": "title", "enabled": False})
ask("a word for a switch", "POST", "aifeatures", {"key": "title", "enabled": "false"})
ask("no value for a switch", "POST", "aifeatures", {"key": "title"})
ask("no such switch", "POST", "aifeatures", {"key": "nothing", "enabled": True})
ask("a flow switch on", "POST", "aifeatures", {"key": "router", "enabled": True})
ask("a flow switch off", "POST", "aifeatures", {"key": "router", "enabled": False})
ask("saver on trial", "POST", "savers", {"key": "trim_tests", "mode": "trial"})
ask("saver on", "POST", "savers", {"key": "trim_tests", "mode": "on"})
ask("no such saver", "POST", "savers", {"key": "nothing", "mode": "on"})
machine = lambda level: {"scope": "machine", "key": None, "level": level}  # noqa: E731
ask("git push", "POST", "git-level", machine("push"))
ask("git off", "POST", "git-level", machine("off"))
ask("git, no such level", "POST", "git-level", machine("yolo"))
ask("git from a guest", "POST", "git-level", machine("push"), kind="guest")
ask("a route it doesn't have", "GET", "settings-nothing")

ends = {}
for method, body in (("GET", None), ("POST", {"key": "RUN_TIMEOUT", "value": 1800})):
    said = json.dumps(ask("", method, "envsettings", body, keep=False)["body"])
    ends[method] = {"bot_token_end": "WXYZ" in said, "dashboard_token_end": "qrst" in said}

# Rows as they come, without the long texts no phone reads.
for e in log:
    b = e["body"]
    if "features" in b:
        b["features"] = [{k: f[k] for k in ("key", "label", "cost", "parent", "enabled") if k in f} for f in b["features"]]
    if "prefs" in b:
        b["prefs"].pop("events")
got = json.loads(re.sub(re.escape(home), "/home/you", json.dumps(log)))
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/settings/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"envsettings_tells": %s,\n"answers": [\n' % json.dumps(ends))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}; envsettings tells {ends}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, b in zip(want["answers"], got) if a != b]
    assert not off and len(want["answers"]) == len(got) and want["envsettings_tells"] == ends, f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
