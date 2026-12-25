"""What the bridge's own handlers answer a phone about a project's next steps.

    python3 -B contract/nextSteps/real_answers.py <a checkout of 89bc66d1> [--write]

The real node port's gate, the real dashboard routes and the real bridge/nextup.py, in one temp
folder with an empty HOME. It compares with answers.json, or writes it. Not real: the signature (the
phone is let in by hand), git, GitHub and the agent, whose answers are invented here. A look runs when
this file says so and not on a thread. Every process and every connection raises. The temp folder
(under TMPDIR) stays.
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
home = os.path.realpath(tempfile.mkdtemp(prefix="mystical-next-"))
for d in ("work/shop", "work/notes", "bin", "state"):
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

from bridge import aifeatures, config, git, github, nextup, node_peer, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
NOW, PHONE = 1798185600.0, "f0" * 16
clock = [NOW]
time.time = lambda: clock[0]
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

# git, GitHub and the agent, all invented.
repos = {os.path.join(home, "work", n): f"{n}-head" for n in ("shop", "notes")}
git.is_repo = lambda cwd: cwd in repos
git.head_sha = lambda cwd: repos[cwd]
git.main_checkout = lambda cwd: cwd
git.worktrees = lambda cwd: []
git.status = lambda cwd: {"branch": "main", "ahead": 1, "behind": 0, "dirty": 0, "files": []}
github.issues = lambda cwd: {"open_count": 1, "slug": None, "issues": [
    {"number": 12, "title": "/invented issue", "labels": [], "updated": "2026-12-01T00:00:00Z"}]}
calls, says = [], ['[{"title": "Round gift cards", "why": "They round up.", "effort": "small", "evidence": "gift.ts"}]']


def _agent(_prompt, cwd, _chat, _timeout):
    calls.append(os.path.basename(cwd))
    return says[0]


nextup._agent = _agent
waiting = []


class Later:
    """In place of the dashboard's thread: runs when `run` is called."""

    def __init__(self, target, args=(), daemon=None):
        self.go = lambda: target(*args)

    def start(self):
        waiting.append(self.go)


dash.Thread = Later


def run():
    while waiting:
        waiting.pop(0)()


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj).replace(home, "/home/you")))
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


def ask(name, method, query="", body=None, level="admin"):
    peer.update(level=level)
    box, sent, before = {}, json.dumps(body).encode() if body is not None else b"", len(calls)
    h = _handler(node_peer._Handler, "/node/api/next" + query, {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: sent
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    assert len(calls) == before, "an agent ran inside the request"
    log.append({"name": name, "level": level, "method": method, "path": "next" + query, **({"sent": body} if body is not None else {}), **box})


SHOP = "?project=%2Fshop&kind=next"
for lv in ("run", "work"):
    ask(f"read at {lv}", "GET", SHOP, level=lv)
    ask(f"look at {lv}", "POST", body={"project": "/shop", "kind": "next"}, level=lv)
assert not waiting
ask("off", "GET", SHOP)
aifeatures.set_enabled("nextup", True)
ask("never looked", "GET", SHOP)
ask("look", "POST", body={"project": "/shop", "kind": "next"})
nextup._refreshing.add((config.DASH_CHAT_ID, "/shop", "next"))
ask("while it looks", "GET", SHOP)
nextup._refreshing.clear()
run()
ask("after a look", "GET", SHOP)
ask("reading again changes nothing", "GET", SHOP)
ask("another project", "GET", "?project=%2Fnotes&kind=next")
clock[0] += 60
ask("look when nothing changed", "POST", body={"project": "/shop", "kind": "next"})
run()
says[0] = ""                                # the agent fails: facts in its place, and a slash first
clock[0] += 60
ask("look that will fail", "POST", body={"project": "/shop", "kind": "next"})
run()
ask("after a failed look", "GET", SHOP)
nextup._refresh_one(config.DASH_CHAT_ID, "/notes", "next")
aifeatures.set_enabled("nextup", False)
ask("switched off with a list", "GET", SHOP)
ask("a kind it hasn't got", "GET", "?project=%2Fshop&kind=invented")
facts = {"agent runs": calls}
assert calls == ["shop", "shop", "shop", "notes"], calls    # also when nothing had changed

file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/nextSteps/real_answers.py from the bridge\'s own code. Do not edit.",\n"facts": %s,\n"answers": [\n' % json.dumps(facts))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n}\n")
    print(f"wrote {len(log)} answers")
else:
    with open(file, encoding="utf-8") as f:
        kept = json.load(f)
    want = kept["answers"]
    assert kept["facts"] == facts and want == log, "other answers than recorded: " + str([a["name"] for a, b in zip(want, log) if a != b] or "their number")
    print(f"ok: {len(log)} answers are what {root} says")
sys.stdout.flush()
os._exit(0)      # the bridge's own threads would hold the process
