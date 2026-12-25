"""What the bridge's own code answers for GET sessions/<id>/computer, and what its Stop does.

    python3 -B contract/computerStatus/real_answers.py <checkout of 89bc66d1>            compare
    python3 -B contract/computerStatus/real_answers.py <checkout of 89bc66d1> --write    record

`answers.json`: the status, through the real node port's level gate and the real dashboard route, and the
refusals. `stops.json`: what Stop does to stand-in turns, which is why the phone has none.

Nothing is driven: no app, no screen, no agent. A turn is a small object that writes down "interrupted".
Not real either: the signature (the phone is let in by hand), the clock, and that this is a Mac. Every
process and connection raises, and all files are in one temp folder with an empty HOME, so nobody's chat
or setting is read.
"""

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
tmp = tempfile.TemporaryDirectory(prefix="mystical-computer-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
shop = os.path.join(base, "shop")
for d in ("work/shop", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
clock = [1798189200.0]                      # 25 December 2026, 09:00 UTC
time.time = lambda: clock[0]


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import computer, config, experimental, node_peer, node_trust, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
experimental.set_enabled(False)             # computer use doesn't ask for it
mac = [True]
computer.available = lambda: mac[0]
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

chat, other, mirror, lost = (f"{n:x}".rjust(32, "d") for n in (1, 2, 3, 9))
for sid, title, origin in ((chat, "Tidy the basket", "dashboard"), (other, "Pretend private title", "dashboard"), (mirror, "From elsewhere", "mirror:" + "9" * 32)):
    with store._connect() as c:
        row = {"id": sid, "chat_id": config.DASH_CHAT_ID, "project": "/shop", "title": title, "origin": origin,
               "created": clock[0], "updated": clock[0], "archived": 0, "cwd": shop}
        c.execute(f"INSERT INTO sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


class Turn:
    """A stand-in for runner.Job, as far as computer.py and the interrupt route touch one."""

    def __init__(self, tid, sid):
        self.id, self.store_session_id, self.status, self.did = tid, sid, "running", []
        self.exited = threading.Event()
        turns[tid] = self

    def add(self, e):
        self.did.append(e["state"])

    def interrupt(self):
        if self.status != "running":
            return False
        self.did.append("interrupted")
        self.end()
        return True

    def end(self):
        self.status = "done"
        self.exited.set()

    def snapshot(self, _cursor):
        return {"status": self.status}


turns = {}
runner.get_job = turns.get
runner.live_job = lambda sid: next((t for t in turns.values() if t.store_session_id == sid and t.status == "running"), None)


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def ask(method, sub, body=None, level="admin"):
    """Through the node port's own gate, then the dashboard's own route."""
    peer["level"] = level
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body or {}).encode()

    def forward(_m, local, sent, _p):
        d = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
        if method == "GET":
            d._get_api(local, {})
        else:
            d._post_api(local, json.loads(sent or b"{}"))
    h._forward = forward
    h._handle(method)
    return box


def allow(sid, *apps):
    computer.set_enabled(sid, True)
    computer._grants[sid] = {"apps": [{"name": a, "tier": "full"} for a in apps]}


def drive(sid, tid, n=1):
    """The chat's turn takes the desktop, `n` times, as `n` orders would."""
    t = turns.get(tid) or Turn(tid, sid)
    for _ in range(n):
        assert computer._take_lock(store.get_session(sid), t) is None
    return t


def freed():
    """The bridge's own watcher frees the desktop within a second of the turn's end."""
    for _ in range(500):
        if computer._holder is None:
            return
        time.sleep(0.01)
    raise AssertionError("the desktop is still held")


answers, stops = [], []


def status(name, sid=chat, level="admin"):
    before = ({k: v for k, v in computer._grants.items()}, computer._holder and dict(computer._holder), {k: list(t.did) for k, t in turns.items()})
    got = ask("GET", f"sessions/{sid}/computer", level=level)
    assert before == ({k: v for k, v in computer._grants.items()}, computer._holder, {k: t.did for k, t in turns.items()}), name    # reading changes nothing
    answers.append({"name": name, "method": "GET", "path": "sessions/{id}/computer", "level": level, "chat": {chat: "chat", other: "other", mirror: "mirror", lost: "lost"}[sid], **got})
    return got["body"]


def stop(name, sub, body, reviewed, now):
    """`reviewed`: the turn a person would have looked at. `now`: the one that runs when the request arrives."""
    got = ask("POST", sub, body)
    stops.append({"name": name, "status": got["status"], "answer": got["body"], "reviewed": list(reviewed.did) if reviewed else None,
                  "now": list(now.did) if now else None, "still_allowed": len((computer._grants.get(chat) or {"apps": []})["apps"])})
    return got["body"]


for lv in ("run", "work"):
    status(f"at {lv}", level=lv)
status("a chat that isn't there", lost)
status("switched off, app quiet")
computer.set_enabled(chat, True)
status("switched on, app quiet")
computer._app.update(seen=clock[0], perms={"screen": True, "accessibility": True, "signed": "Pretend Signer"})
status("switched on")
allow(chat, "Pretend Sheets", "Pretend Notes")
status("allowed, not driving")
first = drive(chat, "a" * 32, 3)
seen_first = status("driving")
status("driving, asked at work", level="work")
status("another chat drives", other)
status("a chat of another machine, while one here drives", mirror)
clock[0] += 31
status("driving, app quiet")
clock[0] -= 31
first.end()
freed()
status("the turn ended")
second = drive(chat, "b" * 32, 3)
assert status("another turn drives") == seen_first      # nothing tells the two drives apart
answers.pop()

# ── What Stop does: POST sessions/<id>/computer {"stop": true}, by chat ──
late = stop("Stop, after another turn began to drive", f"sessions/{chat}/computer", {"stop": True}, first, second)
allow(chat, "Pretend Sheets")
third = Turn("c" * 32, chat)
idle = stop("Stop, after the drive ended by itself and a turn runs that doesn't drive", f"sessions/{chat}/computer", {"stop": True}, first, third)
nothing = stop("Stop, with nothing to stop", f"sessions/{chat}/computer", {"stop": True}, None, None)
assert late == idle == nothing                          # the answer doesn't say what it did
third.end()

# ── What stopping the turn does: POST run/<turn>/interrupt, by turn ──
allow(chat, "Pretend Sheets")
fourth = drive(chat, "d" * 32)
stop("The turn's own stop", f"run/{fourth.id}/interrupt", {}, fourth, fourth)
freed()
fifth = drive(chat, "e" * 32)
stop("The turn's own stop, after another turn began", f"run/{fourth.id}/interrupt", {}, fourth, fifth)
assert computer._holder["job"] == fifth.id
ask("POST", f"sessions/{chat}/computer", {"stop": True})

mac[0] = False
status("not a Mac")

for name, rows in (("answers.json", answers), ("stops.json", stops)):
    text = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in rows) + "\n]"
    # contract/parity/check.py reads every answers.json of contract/, by this shape.
    text = f'{{"about": "Written by real_answers.py from the bridge at 89bc66d1.", "answers": {text}}}\n' if name == "answers.json" else text + "\n"
    assert home not in text
    file = os.path.join(here, name)
    if "--write" in sys.argv:
        with open(file, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        with open(file, encoding="utf-8") as f:
            assert f.read() == text, f"{name}: other than recorded"
    print(f"{'wrote' if '--write' in sys.argv else 'ok:'} {name}, {len(rows)} entries from the bridge's own code")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
