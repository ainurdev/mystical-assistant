"""What the bridge's own code answers about Rivendell jobs, for a phone that asks.

    python3 -B contract/rivendellJobs/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/rivendellJobs/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate, the real dashboard routes and the real queue policy
(bridge/rivendell.py Worker) on invented requests, and keeps the answers in answers.json;
rivendellJobs.check.ts holds the reader and the mock to them.

Not real: the signature (the phone is let in by hand), Rivendell (`_api` is a stand-in that says
whether a claim is taken), and the agent (`_run_accepted` is held, or its run starts nothing). No
worker is started, so nothing dials. It opens no port, and a connection to anywhere raises.
Everything lives in one temp folder.
"""

import json
import os
import re
import socket
import sys
import tempfile
import time
import urllib.error

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-rivendell-jobs-")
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

from bridge import integrations, machine, node_peer, node_trust, rivendell, rivendell_fixes, rivendell_instances, runner, store  # noqa: E402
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


def ask(name, method, sub, body=None, level="admin", keep=None):
    """`keep` cuts the answer down to what is recorded."""
    peer["level"] = level
    box = {}
    dash._sessions_cache.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    got = box.get("body")
    if keep and box["status"] == 200:
        box["body"] = keep(got)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return got


def queue(name, level="admin"):
    return ask(name, "GET", "rivendell/queue", None, level)


# ── who may ─────────────────────────────────────────────────────────────────
queue("the queue, without the plugin")
integrations._cache = {**integrations.flags(), "rivendell": True}      # installed, with no worker started
for lv in ("run", "work"):
    queue(f"the queue at {lv}", lv)
    ask(f"a yes at {lv}", "POST", "rivendell/queue", {"op": "accept", "instance_id": "x", "key": "y"}, lv)
queue("an empty queue")

# ── two connections, one of them busy ───────────────────────────────────────
made = [rivendell_instances.add_instance(name=n, api_url="http://rivendell.invalid", token="sample", workdir=base)["id"]
        for n in ("team", "studio")]
team, other = (rivendell.Worker(rivendell_instances.get_instance(i)) for i in made)
rivendell._workers.update({w.id: w for w in (team, other)})
api, claims, results, ran = [], {}, [], []


def _api(path, payload=None, headers=None, method=None):
    api.append(path)
    rid = path.split("/")[3]
    if path.endswith("/prompt") and claims.get(rid) == "taken":
        raise urllib.error.HTTPError(path, 409, "taken by another bridge", None, None)
    if path.endswith("/result"):
        results.append({"request": rid, **payload})
    return {}


real_run = rivendell.Worker._run_accepted
for w in (team, other):
    w._api = _api
    w._find_checkout = lambda slug: os.path.join(base, "shop") if slug == "sample/shop" else None
    w._run_accepted = lambda item: ran.append(item["key"])      # accepted, and held where the agent would start


def arrives(w, frame):
    key = w._handle_message(json.dumps(frame).encode())
    w._apply_policy(key)
    time.sleep(0.05)            # its run and its ack are threads
    return key


PR = {"id": "pr-1", "number": 81, "title": "Round the totals", "repositoryFullName": "sample/shop", "htmlUrl": "https://example.com/pull/81"}
first = arrives(team, {"type": "pr-review-request", "requestId": "r1", "pullRequest": PR})
queue("a lone job of your own: it started, and isn't listed yet")
assert ran == ["review:r1"]


def runs_in(w, key, slug, facts=None):
    """What _run_* does once the claim came through: a chat, filed under its request."""
    kind, _, rid = key.partition(":")
    sid = w._new_session(os.path.join(base, "shop"))
    w._track(rid, kind, slug, sid, None, None)
    return sid


r1 = runs_in(team, first, "sample/shop")
held = arrives(team, {"type": "task-implementation-request", "requestId": "i1", "task": {"id": "t1", "name": "Free delivery bar"}, "repository": {"fullName": "sample/shop"}})
offer = arrives(team, {"type": "pr-review-request", "requestId": "r2", "offered": True, "pullRequest": {**PR, "number": 82}})
arrives(team, {"type": "meeting-brief-request", "requestId": "b1", "meeting": {"name": "Weekly", "url": "https://example.com/m"}})
arrives(other, {"type": "changelog-request", "requestId": "c1", "project": {"name": "Shop"}})
arrives(team, {"type": "task-implementation-request", "requestId": "i9", "task": {"name": "Elsewhere"}, "repository": {"fullName": "sample/nowhere"}})
assert ran == ["review:r1", "meeting-brief:b1", "changelog:c1"], ran   # a brief never waits, the other connection was idle, no checkout is refused
queue("one runs, one waits its turn, one is a teammate's")

# ── two devices answer the same one ─────────────────────────────────────────
ask("the first yes", "POST", "rivendell/queue", {"op": "accept", "instance_id": team.id, "key": offer})
ask("the second yes", "POST", "rivendell/queue", {"op": "accept", "instance_id": team.id, "key": offer})
ask("a no after a yes", "POST", "rivendell/queue", {"op": "reject", "instance_id": team.id, "key": offer})
queue("after the first yes: gone from the queue, and no run is listed")

# A yes that another bridge beat: the claim says 409. The answer to the phone was the same.
claims["r3"] = "taken"
team._run_accepted = lambda item: real_run(team, item)
team._drain = lambda: None
late = arrives(team, {"type": "pr-review-request", "requestId": "r3", "offered": True, "pullRequest": {**PR, "number": 83}})
ask("a yes to one that another bridge has", "POST", "rivendell/queue", {"op": "accept", "instance_id": team.id, "key": late})
time.sleep(0.1)
assert not [r for r in results if r["request"] == "r3"] and "/plugin/review-requests/r3/prompt" in api
queue("after another bridge had it: nothing runs, and nothing says why")

# Nobody answers: the held one starts when what ran on its connection ends, and an offer never does.
team._run_accepted = lambda item: ran.append(item["key"])
ran.clear()
still = arrives(team, {"type": "pr-review-request", "requestId": "r4", "offered": True, "pullRequest": {**PR, "number": 84}})
team._untrack("r1")
team._active_runs = 0
del team._drain
team._drain()
time.sleep(0.05)
assert ran == [held], ran
queue("when the running one ended: the held one started by itself, the offer still waits")

# ── how they end, on their chats ────────────────────────────────────────────
team._post_result("review-requests", "r1", True, "Two remarks.")
for rid, key, ok, text in (("i1", held, False, rivendell_fixes.needs_person(2, "https://example.com/pull/81", "npm test: 1 failed")),
                           ("n1", "news:n1", False, "run timed out after 3600s")):
    runs_in(team, key, "sample/shop")
    team._untrack(rid)
    team._post_result("implementation-requests" if rid == "i1" else "news-requests", rid, ok, text)
rivendell._RESULT_RETRIES = ()
u1 = runs_in(team, "deck:d1", "Autumn")
team._untrack("d1")


def _lost(path, payload=None, headers=None, method=None):
    raise urllib.error.URLError("gone")


team._api = _lost
team._post_result("deck-requests", "d1", True, "Ten slides.")
safe = team._new_session(base, untrusted=True)
team._track("h1", "client-health", "Sample client", safe, None, None)
runner.awaiting_input = lambda: [{"session_id": safe, "kind": "question"}]
store_running = store.running_session_ids
store.running_session_ids = lambda chat: [safe]
KEEP = ("id", "title", "project", "origin", "job", "archived")
rows = ask("the chats at work", "GET", "sessions", None, "work",
           keep=lambda b: {"sessions": sorted(({k: r[k] for k in KEEP} for r in b["sessions"]), key=lambda r: json.dumps(r["job"], sort_keys=True))})
ask("the chats at run", "GET", "sessions", None, "run")
ask("one job's chat", "GET", f"sessions/{r1}?tail=1", None, "work",
    keep=lambda b: {"session": {k: b["session"].get(k) for k in ("id", "origin", "job")}, "turns": b["turns"], "events": b["events"], "next_cursor": b["next_cursor"]})
ask("what is busy", "GET", "running", keep=lambda b: {k: b[k] for k in ("jobs", "awaiting", "status")})

# ── recorded without what changes from run to run ───────────────────────────
ids = {}


def plain(x):
    if isinstance(x, dict):
        return {plain(k): (0 if k in ("at", "created_at") else plain(v)) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    if isinstance(x, str):
        if x.startswith("{") and '"kind"' in x:
            return json.dumps(plain(json.loads(x)))
        for i, m in enumerate(made):
            x = x.replace(m, f"{'ab'[i]}{0:07d}")
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        return re.sub(r"\b[0-9a-f]{32}\b", lambda m: ids.setdefault(m[0], f"{len(ids) + 1:032x}"), x)
    return x


got = json.loads(json.dumps([plain(e) for e in log]))
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/rivendellJobs/real_answers.py from the bridge\'s own code. Do not edit.",\n"answers": [\n')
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
