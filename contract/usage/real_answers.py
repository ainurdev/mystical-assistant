"""What the bridge's own handlers answer a phone about usage, and which of them ask a provider.

    python3 -B contract/usage/real_answers.py <a checkout of 89bc66d1>            compare
    python3 -B contract/usage/real_answers.py <a checkout of 89bc66d1> --write    record

It runs the real node port's gate and the real dashboard routes on invented chats, and keeps the
answers in answers.json; usage.check.ts holds the client and the mock to them. `provider_reads` on
each answer is how often the desktop went to read a provider's account for it.

Not real: the signature (the phone is let in by hand), the clock, the list of Claude logins, and
the three functions that would start `claude -p`, `codex app-server` and `kimi web`. Those return
invented figures here and are counted. Every other process, and any connection, raises, so no
account is asked anything. Everything lives in one temp folder, with an empty HOME.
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
tmp = tempfile.TemporaryDirectory(prefix="mystical-usage-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for d in ("work/shop", "work/api", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="Europe/Amsterdam", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))
time.tzset()
NOW = 1798189200.0                          # Friday 25 December 2026, 09:00 UTC, 10:00 there
time.time = lambda: NOW


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
started = []


def _no_process(argv, *_a, **_k):
    started.append(" ".join([os.path.basename(argv[0]), *(argv[1:3] if "claude" in argv[0] else [])]))
    raise FileNotFoundError("this check starts nothing")


subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import accounts, config, node_peer, node_trust, provider_usage, store, usage  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE = config.DASH_CHAT_ID, "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

# ── the providers, invented ─────────────────────────────────────────────────
reads = []
LOGINS = [{"slot": 1, "email": "one@example.com", "alias": "", "disabled": False, "auto_switch": True, "order": 0},
          {"slot": 2, "email": "two@example.com", "alias": "spare", "disabled": False, "auto_switch": True, "order": 1}]
accounts.list_accounts = lambda: [dict(a) for a in LOGINS]
usage.has_token = lambda path: path != accounts.credentials_path(2)


def _claude(path):
    reads.append("claude")
    if path == accounts.credentials_path(2):
        return None
    return {"five_hour": {"utilization": 62, "resets_at": "2026-12-25T16:00:00Z"}, "seven_day": {"utilization": 31, "resets_at": "2026-12-28T08:00:00Z"},
            "limits": [{"kind": "weekly_scoped", "percent": 8, "severity": "normal", "resets_at": None, "scope": {"model": {"display_name": "Fable"}}}],
            "extra_usage": {"is_enabled": True, "used_credits": 1250, "monthly_limit": 5000, "currency": "USD"}}


def _codex(account):
    reads.append("codex")
    return {"ok": True, "limits": {"rateLimits": {"planType": "team", "rateLimitReachedType": "workspace_member_credits_depleted", "credits": {"hasCredits": False, "unlimited": False, "balance": "0"},
                                                  "primary": {"usedPercent": 100, "windowDurationMins": 300, "resetsAt": 1798200000}}}}


usage._fetch = _claude
provider_usage._READ.update(codex=_codex, kimi=lambda account: reads.append("kimi") or {"ok": False, "error": "no usage"})
provider_usage._installed = lambda agent: True
provider_usage.kimi_signed_in = lambda account="": False


# ── chats ───────────────────────────────────────────────────────────────────
def chat(n, project, title, agent_log=None, **more):
    sid = f"{n:032x}"
    row = {"id": sid, "chat_id": CHAT, "project": project, "title": title, "origin": "dashboard", "created": NOW - 9000, "updated": NOW - 60,
           "archived": 0, "cwd": base + project, "claude_session_id": agent_log, **more}
    insert("sessions", row)
    return sid


def insert(table, row):
    with store._connect() as c:
        c.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


def turn(sid, n, ago, elapsed, tok=None, status="done"):
    t = dict(zip(("tok_in", "tok_out", "tok_cache_w", "tok_cache_r"), tok)) if tok else {}
    insert("turns", {"id": f"{int(sid, 16) * 256 + n:032x}", "session_id": sid, "seq": n, "prompt": "p", "status": status, "started": NOW - ago, "elapsed": elapsed, "cost": 1.25, **t})


LOG = "0a0a0a0a-0000-4000-8000-000000000001"
logged = chat(1, "/shop", "With a log", LOG, ctx_tokens=84000, autocompact="150000")
kept = chat(2, "/shop", "Without a log", ctx_tokens=None)
silent = chat(3, "/api", "Tokens never reported")
unused = chat(4, "/api", "No turn yet")
turn(logged, 1, 7200, 600, (2000, 9000, 30000, 400000))
turn(kept, 1, 86400 + 3600, 1200, (100, 200, 300, 400))
turn(kept, 2, 5400, None, None, "running")
turn(silent, 1, 3 * 86400, 90)
turn(silent, 2, 8 * 86400, 1800)
folder = os.path.join(home, ".claude", "projects", "-work-shop")
os.makedirs(folder)


def at(ago):
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(NOW - ago))


def said(ago, mid, window, out, content):
    return {"type": "assistant", "timestamp": at(ago), "message": {"id": mid, "content": content, "usage": {"input_tokens": 10, "cache_read_input_tokens": window - 1010, "cache_creation_input_tokens": 1000, "output_tokens": out}}}


with open(os.path.join(folder, LOG + ".jsonl"), "w", encoding="utf-8") as f:
    for rec in ({"type": "user", "timestamp": at(7200), "message": {"content": "Look at the basket"}},
                said(7190, "m1", 40000, 500, [{"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "/x/basket.ts"}}]),
                {"type": "user", "timestamp": at(7100), "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "x" * 4000}]}},
                said(7050, "m2", 84000, 700, [{"type": "text", "text": "Done"}])):
        f.write(json.dumps(rec) + "\n")


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(local, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)._get_api(u.path, parse_qs(u.query))


log = []


def ask(name, sub, level="admin"):
    peer["level"] = level
    box, before = {}, len(reads)
    dash._sessions_cache.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(local, box)
    h._handle("GET")
    for t in threading.enumerate():         # what is read behind an answer belongs to it
        if t.name in ("meter-behind", "agent-meter"):
            t.join(10)
    log.append({"name": name, "level": level, "path": "/node/api/" + sub, **box, "provider_reads": len(reads) - before})
    return box.get("body")


for lv in ("run", "work"):
    for name, sub in (("the chats", "sessions?project=%2Fshop"), ("a chat with a log", f"sessions/{logged}/meter"), ("the kept turns", f"sessions/{kept}/breakdown"), ("this week", "report"), ("the limits", "provider-usage")):
        ask(f"{name} at {lv}", sub, lv)
ask("this week", "report")
ask("last week", "report?back=1")
ask("no log", f"sessions/{kept}/meter")
ask("tokens never reported", f"sessions/{silent}/breakdown")
ask("no turn yet", f"sessions/{unused}/breakdown")
ask("a chat that isn't there", "sessions/" + "f" * 32 + "/meter")
ask("a route it doesn't have", "usage-nothing")
assert not reads, "only the limits may read a provider"
ask("the limits, first time", "provider-usage")
ask("the limits, right after", "provider-usage")
usage._cache[accounts.credentials_path(1)]["ts"] -= 400     # six minutes later
ask("the limits, old by now", "provider-usage")
assert [e["provider_reads"] for e in log if e["name"].startswith("the limits, ")] == [3, 0, 1], [e["provider_reads"] for e in log]
# The chat list's own: which MCP servers there are, once while it doesn't know. The app reads that list anyway.
assert set(started) <= {"git", "no-claude mcp list"}, started


def fixed(x):
    if isinstance(x, dict):
        return {k: fixed(v) for k, v in x.items()}
    if isinstance(x, list):
        return [fixed(v) for v in x]
    return re.sub(re.escape(home), "/home/you", x) if isinstance(x, str) else x


ROW = ("id", "title", "project", "node", "origin", "ctx_tokens", "ctx_window", "autocompact", "agent", "account", "slot")
for e in log:                               # the rest of a row is another part's to record
    if "sessions" in (e["body"] if isinstance(e["body"], dict) else {}):
        e["body"] = {"sessions": [{k: r.get(k) for k in ROW} for r in sorted(e["body"]["sessions"], key=lambda r: r["id"])]}
got = json.loads(json.dumps(fixed(log)))
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/usage/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"now": %d,\n"answers": [\n' % NOW)
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)["answers"]
    off = [a["name"] for a, b in zip(want, got) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says; only the limits read a provider")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
