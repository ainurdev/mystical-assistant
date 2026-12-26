"""What the bridge's own code makes of a view, and what its handlers answer a phone about kept ones.

    python3 -B contract/views/real_answers.py [a checkout]            compare
    python3 -B contract/views/real_answers.py [a checkout] --write    record

`samples.gen.ts` holds invented views as `data_views.build` finished them: what a `data` event holds.
`answers.json` holds the kept views' routes, through the real node port's gate and the real dashboard
routes. views.check.ts holds the client and the mock to both.

Not real: the signature (the phone is let in by hand) and the clock. Every process and connection
raises. Everything lives in one temp folder with an empty HOME, so no chat, setting or file of
anybody's is read. What the phone sends is passed through `phone`, because JavaScript has no 5.0.
"""

import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-views-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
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
time.tzset()
NOW = 1798189200.0                          # 25 December 2026, 09:00 UTC
clock = [NOW]
time.time = lambda: clock[0]
_strftime = time.strftime
time.strftime = lambda fmt, t=None: _strftime(fmt, time.gmtime(clock[0]) if t is None else t)


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import config, data_views, experimental, node_peer, node_trust, saved_views, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE = config.DASH_CHAT_ID, "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

# ── invented views, finished by the desktop's own builder ───────────────────
OLD = "export function total(items: Item[]) {\n  let sum = 0;\n  for (const it of items) sum += it.price;\n  return Math.floor(sum);\n}\n\nexport const vat = 0.21;\nexport const free = 50;\nexport const shipping = 4.95;\nexport const empty = [];\n\nexport default total;\n"
NEW = OLD.replace("Math.floor(sum)", "Math.round(sum * 100) / 100").replace("it.price;", "it.price * it.count;")
MAR = [{"x": "2026-01-25", "amount": 3000, "label": "Salary"}, {"x": "2026-02-01", "amount": -1450, "label": "Rent"}, {"x": "2026-02-25", "amount": 3000, "label": "Salary"}]
SPECS = {
    "costs": {"view": "table", "title": "Costs by project", "caption": "What each project spent in November.", "source": "ledger.csv", "currency": "eur",
              "columns": [{"key": "name", "label": "Project"}, {"key": "cost", "label": "Cost", "type": "money"}, {"key": "hours", "label": "Hours", "type": "number"},
                          {"key": "share", "label": "Share", "type": "percent"}, {"key": "done", "label": "Done", "type": "progress"}, {"key": "due", "label": "Due", "type": "date"}, {"key": "url", "label": "Page", "type": "link"}],
              "rows": [{"name": "Shop 10", "cost": "1.234,56", "hours": 12, "share": 41.25, "done": 80, "due": "2026-12-01", "url": "https://example.com/shop?token=abc#top"},
                       {"name": "shop 9", "cost": -40, "hours": 7.5, "share": 8, "done": 100, "due": "2026-11-20", "url": "javascript:alert(1)"},
                       {"name": "فروشگاه کتاب", "cost": 900, "hours": None, "share": 30.1, "done": 5, "due": None},
                       {"name": "=SUM(A1:A9)", "cost": 0, "hours": 3, "share": 0, "done": None, "due": "2027-01-15"},
                       {"name": "Archive, old; =1+1", "cost": 12.5, "hours": 1, "share": 20.65, "done": 33.3, "due": "2026-12-24"}]},
    "coverage": {"view": "chart", "kind": "bar_horizontal", "title": "Test coverage by folder", "format": "percent", "x": "folder", "series": [{"key": "cov", "label": "Coverage"}],
                 "rows": [{"folder": "bridge/dashboard/web/src/components", "cov": 71.4}, {"folder": "bridge", "cov": 88.2}, {"folder": "shared", "cov": 96}, {"folder": "windows/app", "cov": None}]},
    "builds": {"view": "chart", "kind": "bar", "title": "Builds per day", "x_label": "Day", "y_label": "Builds", "x": "day", "series": [{"key": "ok", "label": "Passed"}, {"key": "bad", "label": "Failed"}],
               "rows": [{"day": d, "ok": a, "bad": b} for d, a, b in (("Mon", 12, 3), ("Tue", 18, 1), ("Wed", 9, 6), ("Thu", 21, 0), ("Fri", 15, 2))], "lines": [{"y": 10, "label": "Goal"}]},
    "change": {"view": "chart", "kind": "bar_stacked", "title": "Money in and out", "format": "money", "currency": "EUR", "x": "m", "series": ["in", "out", "tax"],
               "rows": [{"m": "Oct", "in": 5200, "out": -3100, "tax": -640}, {"m": "Nov", "in": 4100, "out": -3900, "tax": -510}, {"m": "Dec", "in": 6100, "out": -2500, "tax": -800}]},
    "speed": {"view": "chart", "kind": "line", "title": "Start time", "y_label": "Milliseconds", "x": "date", "series": [{"key": "p50", "label": "Median"}, {"key": "p95", "label": "Slowest 5%", "dashed_from": "2026-12-14"}],
              "rows": [{"date": "2026-12-01", "p50": 420, "p95": 910}, {"date": "2026-12-04", "p50": 401, "p95": None}, {"date": "2026-12-14", "p50": 350, "p95": 700}, {"date": "2026-12-20", "p50": 340, "p95": 655}],
              "annotations": [{"x": "2026-12-14", "label": "Lists are read later", "note": "The first screen no longer waits.", "series": "p50"}]},
    "sprint": {"view": "chart", "kind": "burndown", "title": "Sprint 14", "x": "day", "series": [{"key": "left", "label": "Points left"}],
               "rows": [{"day": "Mon", "left": 40}, {"day": "Tue", "left": 36}, {"day": "Wed", "left": 31}, {"day": "Thu", "left": None}, {"day": "Fri", "left": None}]},
    "memory": {"view": "chart", "kind": "area", "title": "Memory in use", "x": "t", "series": ["MB"], "rows": [{"t": f"{h}:00", "MB": v} for h, v in ((9, 210), (10, 260), (11, 240), (12, 390))]},
    "where": {"view": "chart", "kind": "donut", "title": "Where the time went", "x": "what", "series": ["hours"], "rows": [{"what": "Building", "hours": 12.5}, {"what": "Review", "hours": 4}, {"what": "Tests", "hours": 3.5}]},
    "savings": {"view": "chart", "kind": "projection", "title": "The laptop, now or in March", "currency": "EUR", "start": 1200, "from": "2026-01-01", "events": MAR,
                "scenarios": [{"label": "Buy now", "events": [{"x": "2026-01-10", "amount": -1900, "label": "Laptop"}]}, {"label": "Buy in March", "events": [{"x": "2026-03-01", "amount": -1900, "label": "Laptop"}]}]},
    "board": {"view": "kanban", "title": "Release 3", "as_of": "2026-12-20", "columns": [
        {"name": "To do", "limit": 1, "cards": [{"title": "Write the release notes", "key": "SHOP-12", "assignee": "Kim", "due": "2026-12-18", "priority": "high", "tags": ["docs"], "url": "https://example.com/t/12"}, {"title": "نوشتن راهنما", "due": "2027-01-04"}]},
        {"name": "Doing", "cards": []}, {"name": "Done", "limit": 5, "cards": [{"title": "Round the totals", "key": "SHOP-9", "due": "2026-12-01", "note": "Checked against last month's."}]}]},
    "figures": {"view": "stats", "title": "This month", "currency": "EUR", "items": [{"label": "Income", "value": 12400, "format": "money", "delta": 850.5}, {"label": "Orders", "value": "318", "delta": -12},
                                                                                {"label": "Returned", "value": 2.4, "format": "percent", "note": "Of all orders"}, {"label": "Best day", "value": "Friday", "format": "text"}]},
    "checkout": {"view": "diagram", "title": "How an order goes through", "nodes": [
        {"id": "a", "label": "Basket", "shape": "terminal"}, {"id": "b", "label": "Is everything still in stock?", "shape": "decision", "comment": "Asked again here, since a basket can be days old."},
        {"id": "c", "label": "Pay", "note": "One provider", "group": "Payment"}, {"id": "d", "label": "Tell the customer", "group": "Mail"}, {"id": "e", "label": "Send it", "shape": "terminal", "group": "Mail"}],
        "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "c", "label": "yes"}, {"from": "b", "to": "d", "label": "no"}, {"from": "c", "to": "e"}, {"from": "d", "to": "a", "label": "try again"}],
        "clusters": [{"id": "out", "label": "After paying", "nodes": ["e"], "comment": "Runs by itself."}]},
    "plan": {"view": "diagram", "kind": "timeline", "title": "The move", "items": [{"date": "October", "label": "New database", "state": "done"}, {"date": "December", "label": "Both side by side", "state": "now", "note": "Until the totals agree."}, {"date": "January", "label": "Old one off", "state": "next"}]},
    "rounding": {"view": "diff", "title": "How the total is rounded", "files": [{"path": "src/basket.ts", "language": "ts", "old": OLD, "new": NEW,
                 "comments": [{"at": "3:35-3:54", "text": "Counted once per piece now."}, {"at": "4", "side": "old", "text": "This lost up to a cent less than a euro per order."}]},
                 {"path": "src/config.ts", "code": "export const currency = \"EUR\";\n", "start": 12}]},
}
data_views.dt = type("Dates", (), {**{k: getattr(data_views.dt, k) for k in ("datetime", "timezone")},
                                   "date": type("Day", (data_views.dt.date,), {"today": classmethod(lambda cls: cls(2026, 12, 25))})})
samples, notes = {}, {}
for n, (key, spec) in enumerate(SPECS.items()):
    ev, said = data_views.build(spec)
    samples[key], notes[key] = {**ev, "ref": f"v{n + 1}"}, said

# ── chats that drew some of them ────────────────────────────────────────────
drew, bare, lost = (f"{n:032x}" for n in (1, 2, 9))


def insert(table, row):
    with store._connect() as c:
        c.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


for sid, title, cwd in ((drew, "Close the month", base + "/shop"), (bare, "No folder", base + "/gone")):
    insert("sessions", {"id": sid, "chat_id": CHAT, "project": "/shop", "title": title, "origin": "dashboard", "created": NOW - 900, "updated": NOW - 60, "archived": 0, "cwd": cwd})
    insert("turns", {"id": sid[::-1], "session_id": sid, "seq": 1, "prompt": "p", "status": "done", "started": NOW - 800, "elapsed": 9})
for n, key in enumerate(("costs", "coverage", "plan")):
    insert("events", {"session_id": drew, "turn_id": drew[::-1], "seq": n * 2 + 3, "type": "data", "payload": json.dumps(samples[key]), "ts": NOW - 700 + n})


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


def phone(x):
    """As it is after JavaScript read and wrote it: a whole number has no ".0"."""
    if isinstance(x, dict):
        return {k: phone(v) for k, v in x.items()}
    if isinstance(x, list):
        return [phone(v) for v in x]
    return int(x) if isinstance(x, float) and x.is_integer() else x


log = []


def ask(name, method, sub, body=None, level="admin"):
    peer["level"] = level
    clock[0] += 1
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    sent = None if body is None else phone(json.loads(json.dumps(body)))
    h._body = lambda cap=0: json.dumps(sent).encode() if sent is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({} if sent is None else {"sent": sent}), **box})
    return box.get("body")


ROUTES = (("kept", "GET", f"saved-views?session={drew}", None), ("drawn", "POST", "chat/views", {"session_id": drew}), ("keep", "POST", "chat/view-save", {"session_id": drew, "view": samples["plan"]}),
          ("remove", "POST", "saved-views/delete", {"session_id": drew, "id": "nothing"}), ("how diffs open", "GET", "view-prefs", None))
for lv in ("run", "work"):
    for name, m, sub, body in ROUTES:
        ask(f"{name} at {lv}", m, sub, body, lv)
experimental.set_enabled(False)
for name, m, sub, body in ROUTES:
    ask(f"{name}, Experimental off", m, sub, body)
experimental.set_enabled(True)
ask("nothing kept", "GET", f"saved-views?session={drew}")
ask("drawn, none kept", "POST", "chat/views", {"session_id": drew})
one = ask("keep a sheet", "POST", "chat/view-save", {"session_id": drew, "view": samples["costs"]})["id"]
two = ask("keep a timeline", "POST", "chat/view-save", {"session_id": drew, "view": samples["plan"]})["id"]
ask("keep the timeline again", "POST", "chat/view-save", {"session_id": drew, "view": samples["plan"]})
ask("kept", "GET", f"saved-views?session={drew}")
ask("drawn, two kept", "POST", "chat/views", {"session_id": drew})
ask("keep no view", "POST", "chat/view-save", {"session_id": drew, "view": {"type": "data", "view": "poem"}})
ask("keep without a folder", "POST", "chat/view-save", {"session_id": bare, "view": samples["plan"]})
ask("keep in a chat that isn't there", "POST", "chat/view-save", {"session_id": lost, "view": samples["plan"]})
ask("drawn by a chat that isn't there", "POST", "chat/views", {"session_id": lost})
ask("kept, for a chat that isn't there", "GET", f"saved-views?session={lost}")
saved_views.MAX_SAVED, was = 3, saved_views.MAX_SAVED
ask("keep one too many", "POST", "chat/view-save", {"session_id": drew, "view": samples["coverage"]})
saved_views.MAX_SAVED = was
ask("remove", "POST", "saved-views/delete", {"session_id": drew, "id": two})
ask("remove again", "POST", "saved-views/delete", {"session_id": drew, "id": two})
ask("remove by a path", "POST", "saved-views/delete", {"session_id": drew, "id": "../../x"})
ask("kept after removing", "GET", f"saved-views?session={drew}")
ask("how diffs open", "GET", "view-prefs")

got = json.loads(json.dumps(log).replace(home, "/home/you"))
texts = {
    "answers.json": '{\n"about": "Written by contract/views/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n'
                    + ",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n",
    "samples.gen.ts": "// Written by contract/views/real_answers.py: invented views, finished by the desktop's own data_views.build.\n// DEVELOPMENT AND TESTS ONLY, as the rest of contract/. Do not edit.\n\n"
                      + "export const SAMPLES = {\n" + "".join(f"  {k}: {json.dumps(phone(v), ensure_ascii=False)},\n" for k, v in samples.items())
                      + "} as const satisfies Record<string, object>;\nexport type SampleName = keyof typeof SAMPLES;\n",
}
assert not re.search(re.escape(home), "".join(texts.values()))
off = []
for name, text in texts.items():
    file = os.path.join(here, name)
    if "--write" in sys.argv:
        with open(file, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        with open(file, encoding="utf-8") as f:
            if f.read() != text:
                off.append(name)
assert not off, f"other than recorded: {', '.join(off)}"
print(f"{'wrote' if '--write' in sys.argv else 'ok:'} {len(got)} answers and {len(samples)} views from {root}")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
