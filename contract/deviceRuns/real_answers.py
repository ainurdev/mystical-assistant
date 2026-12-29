"""What the bridge's own code records and answers about device runs, for a phone that reads it.

    python3 -B contract/deviceRuns/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/deviceRuns/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate, the real dashboard routes, the real run view (device_view) and
the real hand-back (device_ask._tell) on invented runs, and keeps what a phone could read in
answers.json. deviceRuns.check.ts holds the reader and the mock to it.

Not real: the signature (the phone is let in by hand), Rivendell and GitHub (nothing is asked for),
the queue (what would be queued is kept), and the runs: no agent, no Mac, no helper. It opens no
port, and a connection to anywhere raises. Everything lives in one temp folder.
"""

import json
import os
import socket
import sys
import tempfile
import time
from types import SimpleNamespace

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-device-runs-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
os.makedirs(os.path.join(base, "shop"))
os.makedirs(os.path.join(home, "state"))
for k in [k for k in os.environ if k not in ("PATH", "LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, TMPDIR=home, BASE_PATH=base, BRIDGE_DB=os.path.join(home, "state", "bridge.db"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"),
    CODEX_HOME=os.path.join(home, "codex"), TELEGRAM_BOT_TOKEN="", ALLOWED_CHAT_IDS="555",
    DASH_TOKEN="test", MCP_SERVERS="", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none")


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.path.insert(0, root)

from bridge import config, device_ask, device_view, integrations, machine, node_peer, node_trust, queue_manager, rivendell, rivendell_instances, runner, store, team  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
machine.list_running = lambda *a, **k: []
machine.live_session_ids = lambda *a, **k: set()
runner.start_streaming_job = lambda *a, **k: (_ for _ in ()).throw(AssertionError("an agent was asked for"))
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
    h, u = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box), urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


log = []


def ask(name, sub, level="admin", keep=lambda b: b):
    peer["level"] = level
    box = {}
    dash._sessions_cache.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle("GET")
    got = box.get("body")
    if box["status"] == 200:
        box["body"] = keep(got)
    log.append({"name": name, "level": level, "path": "/node/api/" + sub, **box})
    return got


# ── the one route about sharing a Mac ───────────────────────────────────────
integrations._cache = {**integrations.flags(), "rivendell": True}      # installed, with no worker started
SECRET = "sample-token-in-the-address"
iid = rivendell_instances.add_instance(name="team", api_url="http://rivendell.invalid", token="sample", workdir=base,
                                       ws_url=f"wss://rivendell.invalid/agent?token={SECRET}")["id"]
worker = rivendell.Worker(rivendell_instances.get_instance(iid))
rivendell._workers[iid] = worker
worker._set_status("connecting", worker._ws_url())      # as _listen does before each dial
asked = []
device_ask.list_devices = lambda inst: asked.append(inst["id"]) or {"devices": [], "on": 2, "free": 1}
for lv in ("run", "work"):
    ask(f"the devices route at {lv}", "rivendell/devices", lv)
got = ask("the devices route at admin", "rivendell/devices", keep=lambda b: {"fields": sorted(b["instances"][0]), "status": sorted(b["instances"][0]["status"])})
assert SECRET in json.dumps(got), "the devices route no longer carries the address: look at the README's reason again"
assert asked == [iid], "reading it makes a desktop that is no Mac ask Rivendell"
del log[-1]["body"]["status"]

# ── a call ends the same whether it was sent or refused ─────────────────────
assert device_ask.start("", "Try the basket", "SH-12")["id"] is None      # refused, in words only
feed = device_view.Feed(os.path.join(home, "none"))


def call(name, rid, answer, inp, error=False):
    use = {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": rid, "name": f"mcp__verify__{name}", "input": inp}]}}
    end = {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": rid, "content": [{"type": "text", "text": answer}], "is_error": error}]}}
    return feed.events(use, 1.0) + feed.events(end, 2.0)


REQUEST = {"request": "Log in as sample@example.com and buy one", "task": "SH-12"}
log.append({"name": "calls in a chat", "body": {
    "sent": call("RunOnDevice", "a1", "Sent to Mac mini.\nid: 1", REQUEST),
    "refused": call("RunOnDevice", "a2", "Name a task key", REQUEST),
    "broken": call("RunOnDevice", "a3", "timed out at /home/you/work", REQUEST, True),
    "cancel": call("CancelDeviceRun", "a4", "Stopped the device run.", {}),
    "list": call("ListDevices", "a5", "Mac mini\n1 on, 1 free.", {})}})

# ── what an approval leaves in the chat ──────────────────────────────────────
held, noted = [], []
job = SimpleNamespace(chat_id=1, store_session_id="", id="j", account_slot=None, add_pending=held.append, add=noted.append)
runner.notify_awaiting = lambda *a, **k: None
runner._handle_control_request(job, {"request_id": "p1", "request": {"subtype": "can_use_tool", "tool_name": "mcp__verify__RunOnDevice", "input": REQUEST}})
log.append({"name": "an approval", "body": {"event": noted, "card": [{k: c.get(k) for k in ("request_id", "kind", "tool_name", "summary", "input")} for c in held]}})

# ── what comes back ─────────────────────────────────────────────────────────
queued = []
queue_manager.enqueue = lambda sid, **k: queued.append((sid, k))
device_ask._download = lambda rid, screens: ["/home/you/uploads/1.png"] if screens else []
device_ask._edit_pr = lambda *a: False
device_ask.telegram.send = lambda *a, **k: None
chat = store.create_session(config.DASH_CHAT_ID, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))["id"]
rec = {"instance": iid, "session": chat, "task": "SH-12", "pr": None, "device": None, "started_on": "Mac mini"}
SHOT = [{"index": 1, "url": "https://example.com/1.png"}]
for frame in ({"status": "COMPLETED", "device": {"name": "Mac mini"}, "minutes": 12, "result": "PRIVATE REPORT\nAPI_KEY=sample", "screens": SHOT, "task": {"key": "SH-12"}},
              {"status": "FAILED", "device": {"name": "Sam`s\nMac"}, "error": "PRIVATE ERROR"},
              {"status": "CANCELLED"}):
    device_ask._tell("run-1", {**rec, "started_on": None} if frame["status"] == "CANCELLED" else rec, frame)
rows = []
for n, (sid, k) in enumerate(queued):
    turn = f"{n:032x}"
    store.start_turn(sid, turn, k["prompt"], k["images"], sent_by=k["sent_by"], sent_why=k["sent_why"])
    store.finish_turn(turn, "done", None, 1)
    item = queue_manager.QueueItem(id=f"q{n}", session_id=sid, **{f: k[f] for f in ("chat_id", "project", "text", "prompt", "images", "model", "effort", "permission_mode", "width", "sel", "surface", "sent_by", "sent_why")})
    rows.append(item.public())
log.append({"name": "as queue rows", "body": rows})
ask("the turns that brought reports", f"sessions/{chat}?tail=5", "work",
    keep=lambda b: {"turns": [{k: t.get(k) for k in ("id", "prompt", "sent_by", "attachments", "status")} for t in b["turns"]]})

# ── what a search says of them ───────────────────────────────────────────────
HIT = ("session_id", "title", "kind", "seq", "snippet")
hits = lambda b: {"hits": [{k: h.get(k) for k in HIT} for h in b["hits"]]}
long = rows[0]["text"].replace("PRIVATE REPORT", "PRIVATE " + "words of a long report " * 12 + "needle " + "and more " * 30)
store.start_turn(chat, "f" * 32, long, [], sent_by="mystical:device")
store.finish_turn("f" * 32, "done", None, 1)
ask("a search deep in a report", "chats-search?q=needle", keep=hits)
ask("a search at a report's start", "chats-search?q=run%20you%20sent", keep=hits)
ask("a search at work", "chats-search?q=needle", "work")

# ── the origins a list really has ────────────────────────────────────────────
ME, OTHER, shop = config.DASH_CHAT_ID, "b1" * 16, os.path.join(base, "shop")
SHAPE = ("id", "origin", "device", "team", "mirror")
shapes = lambda b: {"sessions": sorted(({k: r[k] for k in SHAPE if k in r} for r in b["sessions"] if r["id"][:4] in ("aaaa", "bbbb", "cccc", "dddd", "eeee")), key=lambda r: r["id"])}
for n, origin in (("a", "vscode"), ("b", "terminal")):
    store.upsert_native_session(n * 32, ME, "/shop", shop, title="Begun in an editor", origin=origin)
store.create_session(ME, "/shop", session_id="c" * 32, cwd=shop)                 # as dispatch.py "/new" does
ask("a list before a turn from here", "sessions", keep=shapes)
for n in "abc":                                                                 # what every turn goes through
    runner._finalize_run_context(store.get_session(n * 32), shop, permission_mode=None, origin="dashboard")
for n, was in (("d", "bridge"), ("e", None)):                                   # as node_mirror lists another machine's
    store.upsert_mirror(ME, n * 32, "/shop", "Copied", time.time(), time.time(), {"id": OTHER, "project": {OTHER: "/shop"}, "remote": {OTHER: n * 32}, "mirror": {"node": OTHER, "cursor": 0, "linked": [], "origin": was}})
ask("a list after it", "sessions", keep=shapes)
ask("the history after it", "history", keep=shapes)
theirs = store.create_session(ME, "/", session_id="9" * 32, origin=f"device-run:{iid}", cwd=base)
runner._finalize_run_context(theirs, base, permission_mode=None, origin="dashboard")
assert store.get_session("9" * 32)["origin"] == f"device-run:{iid}", "a hosted run can't become an adopted chat"
store.archive("9" * 32)

# ── a teammate's run hosted here ────────────────────────────────────────────
CLAIM = {"prompt": "The request, verbatim:\n---\nPRIVATE ASK\n---", "requester": {"name": "Sam Lee"}, "repository": "sample/shop",
         "commitSha": "0123456789abcdef0123456789abcdef01234567", "pullRequest": {"number": 81}, "task": {"key": "SH-12", "title": "PRIVATE TASK TITLE"}}
runs = {}
for name in ("going", "done", "failed", "stopped", "cancelled"):
    runs[name] = device_view.Run.open(iid, f"00000000-0000-0000-0000-{len(runs):012d}", CLAIM)
    runs[name]._add({"type": "text", "text": "SAMPLE_ENV=private"})
for name, run in runs.items():
    if name != "going":
        run.close(name, {"result": "PRIVATE REPORT"})
kept = device_view.Run.reopen(runs["going"].request)
kept.divider("Mystical restarted 10:00 · this run kept going")
KEEP = ("id", "title", "origin", "device", "archived", "created")
rows_of = lambda b: {"sessions": sorted(({k: r.get(k) for k in KEEP} for r in b["sessions"] if (r["origin"] or "").startswith("device-run:")), key=lambda r: r["device"]["request"])}
for lv in ("work", "admin"):
    ask(f"the chat list at {lv}", "sessions", lv, rows_of)
ask("the chat list at run", "sessions", "run")
ask("what is busy", "running", keep=lambda b: {"status": b["status"]})
ask("a search in a hosted run", "chats-search?q=PRIVATE%20ASK", keep=hits)
raw = ask("a hosted run's chat", f"sessions/{runs['done'].sid}?tail=1", "work", lambda b: {"origin": b["session"]["origin"], "device": type(b["session"]["device"]).__name__})
assert "SAMPLE_ENV=private" in json.dumps(raw["events"]) and "PRIVATE ASK" in json.dumps(raw["turns"]), "its chat is the asker's private work"
assert device_view.REFUSAL == team.refusal(f"device-run:{iid}") and team.refusal("dashboard") is None
# A restart whose helper is gone: ended as failed, by the bridge itself.
assert device_view.orphans(set()) == 1
ask("the chat list after a restart that lost the run", "sessions", keep=lambda b: {"ends": [r["device"]["outcome"] for r in rows_of(b)["sessions"]]})

# ── recorded without what changes from run to run ───────────────────────────
ids = {}


def plain(x):
    if isinstance(x, dict):
        return {plain(k): (0 if k in ("created", "at") else plain(v)) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    if isinstance(x, str):
        x = x.replace(iid, "a0000000").replace(base, "/home/you/work").replace(home, "/home/you")
        for sid in (chat, *(r.sid for r in runs.values())):
            x = x.replace(sid, ids.setdefault(sid, f"{len(ids) + 100:032x}"))
    return x


got = json.loads(json.dumps([plain(e) for e in log]))
assert SECRET not in json.dumps(got) and "SAMPLE_ENV" not in json.dumps(got)
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/deviceRuns/real_answers.py from the bridge\'s own code. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [a["name"] for a, b in zip(want, got) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
