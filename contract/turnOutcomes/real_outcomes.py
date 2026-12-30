"""How a real desktop's store tells a phone that a turn ended.

    python3 -B contract/turnOutcomes/real_outcomes.py <a checkout>            compare
    python3 -B contract/turnOutcomes/real_outcomes.py <a checkout> --write    record

It writes invented turns to a store in a temp folder with an empty HOME, reads them back with
store.transcript, the read behind GET sessions/<id>, and keeps rows and events in answers.json.
turnOutcomes.check.ts holds the reader to them. Nothing is started: every process and connection raises.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
if not args:
    sys.exit("name a checkout")
tmp = tempfile.TemporaryDirectory(prefix="mystical-ended-")
home = os.path.realpath(tmp.name)
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=home,
                  BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
                  UPLOAD_DIR=os.path.join(home, "up"), TELEGRAM_BOT_TOKEN="12345:INVENTED", ALLOWED_CHAT_IDS="555", NOTIFY_ENABLE="0")


def _no(*_a, **_k):
    raise OSError("this check goes nowhere and starts nothing")


socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = _no
subprocess.run = subprocess.Popen = subprocess.check_output = _no
sys.path.insert(0, os.path.abspath(args[0]))

from bridge import config, store  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB).startswith(home + os.sep), "the database isn't in the temp folder"
store.init()


def error(m):
    return {"type": "error", "message": m}


def result(r, bad=True):
    return {"type": "result", "result": r, "cost": 0, "elapsed": 4, "is_error": bad}


TEXT, STOP = {"type": "text", "text": "I read the basket first."}, {"type": "stopped"}
PRIVATE = "PRIVATE-WORDS /home/kim/shop --token=abc"
# name: status, elapsed, runtime, events. elapsed None is a turn that a restart left behind.
CASES = {
    "delivered": ("error", 4, "claude:1", [TEXT, result("All of the basket's rules are listed here.")]),
    "delivered twice": ("error", 4, "claude:1", [TEXT, result(TEXT["text"])]),
    "interrupted": ("error", None, "claude:1", [TEXT]),
    "timeout": ("error", 4, "claude:1", [TEXT, error("⏱️ No output for 30 min — killed as hung.")]),
    "restarted": ("error", None, "claude:1", [TEXT, error(f"claude exited 143 {PRIVATE}")]),
    "agent login": ("error", 4, "acp:codex:2", [error(f"Codex needs a login. {PRIVATE}")]),
    "auth": ("error", 4, "claude:1", [result("Failed to authenticate. API Error: 401 authentication_error")]),
    "no program": ("error", 4, "claude:1", [error("`claude` not found on PATH.")]),
    "limit": ("error", 4, "claude:1", [TEXT, result("You've hit your session limit · resets 3pm")]),
    "credits": ("error", 4, "claude:1", [{"type": "ratelimit", "status": "rejected", "error_code": "credits_required"}, result("You've hit your usage limit")]),
    "overloaded": ("error", 4, "claude:1", [TEXT, result("API Error: 529 Overloaded")]),
    "busy, no limit": ("error", 4, "claude:1", [result("API Error: temporarily limiting requests (not your usage limit reached)")]),
    "context": ("error", 4, "claude:1", [result("Prompt is too long")]),
    "outdated": ("error", 4, "claude:1", [result("Prompt is too long · API Error: 400 Claude Code 2 does not support this model")]),
    "stopped, row failed": ("error", 4, "claude:1", [STOP]),
    "empty": ("error", 4, "claude:1", [TEXT, result("")]),
    "silent": ("error", 0, "claude:1", [result("")]),
    "crashed": ("error", 4, "claude:1", [TEXT, error(f"Traceback: {PRIVATE}")]),
    "crashed, then stopped": ("error", 4, "claude:1", [TEXT, error(PRIVATE), STOP]),
    "failed": ("error", 4, "claude:1", [result("")]),
    "stopped": ("done", 4, "claude:1", [TEXT, STOP]),
    "well": ("done", 4, "claude:1", [TEXT, result("Done.", False)]),
    "connection": ("error", 4, "claude:1", [TEXT, result("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)")]),
}
sid = store.create_session(555, home, origin="dashboard")["id"]
for i, (status, elapsed, runtime, events) in enumerate(CASES.values()):
    tid = f"{i + 1:032x}"
    store.start_turn(sid, tid, "Look at the basket", [], runtime=runtime)
    for e in events:
        store.append_event(sid, tid, e)
    store.finish_turn(tid, status, None, elapsed)
page = store.transcript(sid)
KEEP = ("id", "seq", "status", "elapsed", "runtime", "outcome")
out = []
for name, t in zip(CASES, page["turns"]):
    out.append({"name": name, "body": {"turn": {k: t[k] for k in KEEP if k in t}, "events": [{**e, "at": 0} for e in page["events"] if e["turn_id"] == t["id"]]}})
# A name and a body alone: seen on the desktop, not asked of a route (contract/parity/check.py `recorded`).
said = json.dumps({"about": "Written by contract/turnOutcomes/real_outcomes.py from the bridge's own store. Do not edit.", "answers": out}, ensure_ascii=False, indent=1) + "\n"
path = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(path, "w", encoding="utf-8") as f:
        f.write(said)
    print(f"wrote {len(out)} cases")
else:
    with open(path, encoding="utf-8") as f:
        same = f.read() == said
    print(f"{len(out)} cases, {'the same' if same else 'NOT the same'}")
    sys.exit(0 if same else 1)
