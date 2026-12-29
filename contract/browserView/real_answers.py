"""What the bridge's own code answers, and does, for POST chat/design-browser.

    python3 -B contract/browserView/real_answers.py <checkout of 89bc66d1>            compare
    python3 -B contract/browserView/real_answers.py <checkout of 89bc66d1> --write    record

`answers.json`: the state answers, through the real node port's gate and the real dashboard route, and the
refusals. `effects.json`: what each op asks of a browser, which is why the phone sends only "state".

There is no browser. `Engine.ensure` writes down that Chromium would have been started, and `Engine.call`
writes down each command. Not real either: the signature (the phone is let in by hand) and the clock.
Every process and connection raises, and all files are in one temp folder with an empty HOME, so nobody's
chat, setting or sign-in is read.
"""

import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-browser-")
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

from bridge import config, design_browser as db, experimental, node_peer, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

effects = []
alive = [False]


def _ensure(self):
    if not alive[0]:
        effects.append("start Chromium")
        alive[0] = True
    return self


def _call(self, method, params=None, session=None, timeout=0):
    effects.append(method + (f" {params['url']}" if (params or {}).get("url") else ""))
    return {"Target.createTarget": {"targetId": "T9"}, "Target.attachToTarget": {"sessionId": "S9"},
            "Runtime.evaluate": {"result": {"value": "about:blank complete"}},
            "Page.captureScreenshot": {"data": base64.b64encode(b"jpeg").decode()}}.get(method, {})


class _Conn:
    closed = False

    def send(self, method, params=None, session=None):
        effects.append(method)


db.Engine.alive = lambda self: alive[0]
db.Engine.ensure = _ensure
db.Engine.call = _call
db.Engine.stop = lambda self: effects.append("stop Chromium")
db.shutil.rmtree = lambda p, **_k: effects.append("delete the project's sign-ins")

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

chat, helper, bare, lost = (f"{n:x}".rjust(32, "d") for n in (1, 2, 3, 9))
for sid, title, project, cwd in ((chat, "Tidy the basket", "/shop", shop), (helper, "Look around", "/shop", shop), (bare, "No folder", "@none", base + "/gone")):
    with store._connect() as c:
        row = {"id": sid, "chat_id": config.DASH_CHAT_ID, "project": project, "title": title, "origin": "dashboard",
               "created": clock[0], "updated": clock[0], "archived": 0, "cwd": cwd}
        c.execute(f"INSERT INTO sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))

with store._connect() as c:
    c.execute("UPDATE sessions SET parent_session=? WHERE id=?", (chat, helper))


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(local, body, box):
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
    h._post_api(local, json.loads(body or b"{}"))


def ask(body, level="admin"):
    """Through the node port's own gate, then the dashboard's own route."""
    peer["level"] = level
    clock[0] += 1
    box = {}
    h = _handler(node_peer._Handler, "/node/api/chat/design-browser", {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode()
    h._forward = lambda m, local, b, p: _forward(local, b, box)
    h._handle("POST")
    return box


answers, did = [], []


def state(name, sid=chat, level="admin"):
    del effects[:]
    got = ask({"session_id": sid, "op": "state"}, level)
    assert not effects, (name, effects)      # reading the state touches no browser
    if "profile" in got["body"]:
        assert got["body"]["profile"] == db.profile_id(shop)
        got["body"]["profile"] = "p-" + "0" * 16        # it comes from the temp folder's name
    answers.append({"name": name, "level": level, "chat": {chat: "chat", helper: "helper", bare: "bare", lost: "lost"}[sid], **got})


def effect(name, body, running):
    del effects[:]
    alive[0] = running
    got = ask({"session_id": chat, **body})
    did.append({"name": name, "sent": body, "status": got["status"], "does": list(effects)})


for lv in ("run", "work"):
    state(f"at {lv}", level=lv)
experimental.set_enabled(False)
state("Experimental off")
experimental.set_enabled(True)
state("a chat that isn't there", lost)
state("without a folder", bare)
state("never opened")


def tab(tid, url, title):
    t = db.Tab(tid, "S-" + tid, url)
    t.title, t.view = title, v
    return t


v = db.view(chat, shop)
v.last_url = "http://localhost:5173/basket"
state("closed, with a last address")
v.set_mode("native", "user")
state("native, and no app shows it")
v.set_mode("stream", "user")
v.tabs = [tab("A1", "https://docs.example.com/guides/checkout/", "Checkout guide"),
          tab("A2", "http://localhost:5173/basket?session=pretend-private#total", "Pretend shop: your basket")]
v.active = v.tabs[1]
state("two tabs")
state("two tabs, asked for a helper", helper)
v.active.loading = True
state("two tabs, loading")
v.active.loading = False
v.set_mode("native", "user")
state("native, no app, two streamed tabs")
v.set_mode("stream", "user")
v.active = None
state("two tabs, none on screen")
v.tabs, v.mode = [], "native"
sub = db.Sub(None, v)
sub.native = sub.attached = True
sub.send = lambda *a, **k: True
v.subs = [sub]
state("native in an app that said nothing yet")
v.native_state = {"url": "https://notes.example.com/today", "title": "Pretend notes", "canBack": True, "canForward": False, "loading": False}
state("native in an app")
v.subs, v.native_state, v.mode = [], {}, None

# ── What the other ops do ──
effect("a picture, with no browser running", {"op": "frame", "seq": 0}, False)
v.tabs, v.casting, v.polled_at = [tab("A1", "https://docs.example.com/", "One"), tab("A2", "https://two.example.com/", "Two")], None, 0.0
v.active = v.tabs[1]
db._engines[shop].tabs = {t.session: t for t in v.tabs}
effect("a picture, with a tab open and nobody watching", {"op": "frame", "seq": 0}, True)
v.casting = v.active
effect("a picture, while a capture runs", {"op": "frame", "seq": 0}, True)
v.engine().conn = _Conn()
effect("a press", {"op": "input", "events": [{"t": "mouse", "type": "down", "x": 1, "y": 1, "button": 0, "buttons": 1}]}, True)
effect("another view", {"op": "mode", "mode": "native"}, True)
v.mode = None
effect("clear", {"op": "clear", "which": "stream"}, True)
state("the state after all that")

for name, rows in (("answers.json", answers), ("effects.json", did)):
    text = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in rows) + "\n]\n"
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
