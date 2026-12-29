"""What the bridge's own handlers answer a phone about design boards.

    python3 -B contract/designBoards/real_answers.py [a checkout]            compare
    python3 -B contract/designBoards/real_answers.py [a checkout] --write    record

`answers.json` holds requests and nothing else, in order, through the real node port's gate and the real
dashboard routes, each with the method it was asked by: contract/parity/check.py counts every row there as
a route that was asked. The files that were written between them are in `setup.json`, each with the
name of the request it came before. boards.check.ts plays the two together against the mock.

Not real: the signature (the phone is let in by hand), the clock, and the look-up of an
address a page is given. Every process and connection
raises. Everything lives in one temp folder with an empty HOME, so no chat, setting or file of
anybody's is read. Hashes and the time of a comment are the desktop's own and compared by kind only.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import types
import urllib.parse

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-boards-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
shop = os.path.join(base, "shop")
for d in ("work/shop/designs", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
time.tzset()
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

from bridge import aifeatures, config, design_audit, design_board, design_proxy, experimental, node_peer, node_trust, relevance, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
design_proxy.check = lambda url: url         # it would look the name up

made, bare, lost = (f"{n:x}".rjust(32, "d") for n in (1, 3, 9))
for sid, title, project, cwd in ((made, "Design the checkout", "/shop", shop), (bare, "No folder", "@none", base + "/gone")):
    with store._connect() as c:
        row = {"id": sid, "chat_id": config.DASH_CHAT_ID, "project": project, "title": title, "origin": "dashboard",
               "created": clock[0], "updated": clock[0], "archived": 0, "cwd": cwd}
        c.execute(f"INSERT INTO sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _dash(local, body, box, headers, method="POST"):
    url = urllib.parse.urlsplit(local)
    h = _handler(dash.Handler, local, headers, box)
    if method == "GET":
        h._get_api(url.path, urllib.parse.parse_qs(url.query))
    else:
        h._post_api(url.path, json.loads(body or b"{}"))


log, setup, waiting = [], [], []


def ask(name, sub, body, level="admin", method="POST"):
    assert name not in [e["name"] for e in log], name       # setup.json goes by the name
    setup.extend({"before": name, **w} for w in waiting)
    waiting.clear()
    peer["level"] = level
    clock[0] += 1
    box = {}
    h = _handler(node_peer._Handler, "/node/api/chat/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode()
    h._forward = lambda m, local, b, p: _dash(local, b, box, {"X-Mystical-Via-Node": PHONE}, m)
    h._handle(method)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/chat/" + sub, "sent": body, **box})
    return box.get("body")


def write(file, html):
    with open(os.path.join(shop, file), "w", encoding="utf-8") as f:
        f.write(html)
    waiting.append({"write": file, "html": html})


for page in ("basket", "pay", "gone"):
    write(f"designs/{page}.html", f"<h1>{page} one</h1>")
design_board.put(shop, shop, {"title": "Checkout ideas", "pages": [
    {"name": "Basket", "file": "designs/basket.html", "direction": "One page"}, {"name": "Pay now", "file": "designs/basket.html"},
    {"name": "Pay, now!", "file": "designs/pay.html"}, {"name": "Gone", "file": "designs/gone.html"},
    {"name": "Running", "url": "http://localhost:5173/basket"}]}, made)
os.remove(os.path.join(shop, "designs/gone.html"))
waiting.append({"write": "designs/gone.html", "html": None})

B, me = "checkout-ideas", {"session_id": made}
ALL = (("the boards", "design-boards", me), ("a board", "design", {**me, "board": B}),
       ("a version", "design-version", {**me, "board": B, "page": "Basket", "version": 1}),
       ("no change", "design-comments", {**me, "board": B, "drop": "nothing"}))
for lv in ("run", "work"):
    for name, sub, body in ALL:
        ask(f"{name} at {lv}", sub, body, lv)
experimental.set_enabled(False)
for name, sub, body in ALL:
    ask(f"{name}, Experimental off", sub, body)
experimental.set_enabled(True)
for name, sub, body in ALL:
    ask(name, sub, body)
    ask(f"{name}, for a chat that isn't there", sub, {**body, "session_id": lost})
    ask(f"{name}, without a folder", sub, {**body, "session_id": bare})
have = ask("a page", "design", {**me, "board": B, "page": "Basket"})["hash"]
ask("the same page again", "design", {**me, "board": B, "page": "Basket", "have": have})
write("designs/basket.html", "<h1>basket two</h1>")
ask("the page after a change", "design", {**me, "board": B, "page": "Basket", "have": have})
ask("an old version", "design-version", {**me, "board": B, "page": "Basket", "version": 1})
ask("a version nobody kept", "design-version", {**me, "board": B, "page": "Basket", "version": 40})
for turn in ("once", "twice"):
    ask(f"one of two pages with one key, {turn}", "design", {**me, "board": B, "page": "Pay now"})
    ask(f"the other of two pages with one key, {turn}", "design", {**me, "board": B, "page": "Pay, now!"})
ask("a page whose file is gone", "design", {**me, "board": B, "page": "Gone"})
ask("a page at an address", "design", {**me, "board": B, "page": "Running"})
ask("a page that isn't there", "design", {**me, "board": B, "page": "Nowhere"})
ask("a board that isn't there", "design", {**me, "board": "nothing"})
ask("a board by a path", "design", {**me, "board": "../../x"})
one = {"id": "p1", "kind": "comment", "page": "Basket", "text": "Larger", "x": 0, "y": 0, "status": "open", "selector": "h1", "about": 'h1 "basket two"', "path": ""}
draw = {"id": "d1", "kind": "draw", "page": "Basket", "text": "", "x": 4.26, "y": 9, "status": "open", "points": [[1, 2], [3.5, 4]], "at": 5}
ask("a comment", "design-comments", {**me, "board": B, "put": one})
ask("the same comment again", "design-comments", {**me, "board": B, "put": {**one, "text": "Much larger"}})
ask("a drawing", "design-comments", {**me, "board": B, "put": draw})
ask("mark one", "design-comments", {**me, "board": B, "sent": ["p1", "nothing"]})
ask("the boards with a mark", "design-boards", me)
ask("remove one", "design-comments", {**me, "board": B, "drop": "p1"})
ask("comment on a board that isn't there", "design-comments", {**me, "board": "nothing", "put": one})


# ── What a sent message leaves behind, for sends.json ──
# The routes, runner.steer and the store are the real ones. Not real: the guard that asks a model, and
# the start of the agent. In its place the turn's row is written, with what the route handed over.
store.set_permission_mode(made, "bypassPermissions")      # switched there after the review
sends, live, taken = [], [], []
relevance.gate = lambda *a, **k: None


def _start(chat, prompt, paths, project, job_id=None, session_id=None, sent_by=None, **k):
    if live:
        return None
    store.start_turn(session_id, job_id, prompt, paths, permission_mode=runner._finalize_run_context(store.get_session(session_id), project, permission_mode=k.get("permission_mode"), origin=None)[2], sent_by=sent_by)
    job = types.SimpleNamespace(id=job_id, store_session_id=session_id, status="running", proc=True, cwd=shop,
                                followup=False, _write_stdin=lambda m: taken.append(m) or True,
                                add=lambda e: store.append_event(session_id, job_id, e), snapshot=lambda cursor=0: {})
    live.append(job)
    runner._jobs[job_id] = job
    return job


def _end():
    runner._jobs.pop(live.pop().id)


runner.start_streaming_job = _start


def say(name, sub, body, phone=True):
    peer["level"] = "admin"
    clock[0] += 1
    box = {}
    _dash("/local/" + sub, json.dumps(body), box, {"X-Mystical-Via-Node": PHONE} if phone else {})
    sends.append({"name": name, "status": box["status"], "answer": sorted(box["body"]) if box["status"] == 200 else box["body"]})
    return box["body"]


words = {"pick_once": True, "permission_mode": "acceptEdits", "project": "/shop", "prompt": "  Same words\n(Feedback reference ref-0001)\n", "session_id": made}
first = say("a phone's prompt", "run", words)
assert first["session_id"] == made
say("the same while it runs", "run", words)
say("a phone's words into the turn", f"run/{first['job_id']}/steer", {"text": " Same words "})
say("the dashboard's words into the turn", f"run/{first['job_id']}/steer", {"text": "Same words"}, False)
_end()
say("words into a turn it has let go of", f"run/{first['job_id']}/steer", {"text": "Same words"})
say("the same prompt at the dashboard", "run", {k: v for k, v in words.items() if k != "permission_mode"}, False)
_end()
box = {}
_dash(f"/local/sessions/{made}?tail=5", b"", box, {"X-Mystical-Via-Node": PHONE}, "GET")
sends.append({"name": "how the chat reads", "the chat's own mode": store.get_session(made)["permission_mode"], "status": box["status"],
              "turns": [{k: t.get(k, "(not there)") for k in ("prompt", "sent_by", "permission_mode")} for t in box["body"]["turns"]],
              "steers": [{k: e.get(k, "(not there)") for k in ("text", "sent_by")} for e in box["body"]["events"] if e["type"] == "steer"]})
assert len(taken) == 2


# ── A critique, for critique.json ──
# The route, the memory of answers and the job are the real ones. Not real: the job's thread, which is held
# until `finish`, and inside it the browser and the model. `runs` counts how often one was started, each of
# which would use tokens. `before` is what happened at the desktop right before the request.
critic, held, runs = [], [], [0]
SAYS = {"verdict": "Calm, but the total is hard to find.", "fixes": [{"severity": "P1", "heuristic": "Visibility of system status", "where": "The total", "fix": "Set it larger."}]}


class _Held:
    def __init__(self, target, args, daemon):
        self.go = lambda: target(*args)

    def start(self):
        runs[0] += 1
        held.append(self)


def _finish(reply, failed=False):
    runner.run_blocking = lambda *a, **k: (reply, None, None, failed)
    while held:
        held.pop().go()


design_audit.threading = types.SimpleNamespace(Thread=_Held)
design_audit.inspect = lambda root, a: ("390px: no sideways overflow", [])
AT = {"finish": lambda: _finish(json.dumps(SAYS)), "fail": lambda: _finish("no", True), "restart": lambda: (held.clear(), design_audit._critics.clear()),
      "change the page": lambda: write("designs/basket.html", "<h1>basket three</h1>"),
      "critic off": lambda: aifeatures.set_enabled("design_critic", False), "critic on": lambda: aifeatures.set_enabled("design_critic", True),
      "Experimental off": lambda: experimental.set_enabled(False), "Experimental on": lambda: experimental.set_enabled(True)}


def criticise(name, body=None, before=None, level="admin"):
    if before:
        AT[before]()
        waiting.clear()
    ask(f"critique, {name}", "design-critique", {**me, "board": B, "page": "Basket", "fresh": False, **(body or {})}, level)
    critic.append({**log.pop(), "name": name, "before": before, "runs": runs[0]})


criticise("at run", level="run")
criticise("at work", level="work")
criticise("Experimental is off", before="Experimental off")
criticise("a chat that isn't there", {"session_id": lost}, before="Experimental on")
criticise("a chat without a folder", {"session_id": bare})
criticise("a board that isn't there", {"board": "nothing"})
criticise("the critic is off", before="critic off")
criticise("the first look starts one", before="critic on")
criticise("a look while it runs")
criticise("a new one while it runs", {"fresh": True})
criticise("a look when it is done", before="finish")
criticise("a look after the page changed gives the old one", before="change the page")
criticise("a new one", {"fresh": True})
criticise("a look after a restart starts another", before="restart")
criticise("a look after it failed", before="fail")
criticise("a page that isn't there starts one", {"page": "Nowhere"})

assert not waiting
for name, rows in (("answers.json", log), ("setup.json", setup), ("sends.json", sends), ("critique.json", critic)):
    text = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in rows) + "\n]\n"
    assert home not in text
    file = os.path.join(here, name)
    if "--write" in sys.argv:
        with open(file, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        with open(file, encoding="utf-8") as f:
            assert f.read() == text, f"{name}: other than recorded"
    print(f"{'wrote' if '--write' in sys.argv else 'ok:'} {name}, {len(rows)} entries from {root}")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
