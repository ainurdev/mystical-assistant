"""What a real desktop answers a phone about pinned messages.

    python3 -B contract/messagePins/real_pins.py <a checkout of 89bc66d1>            compare
    python3 -B contract/messagePins/real_pins.py <a checkout of 89bc66d1> --write    record

The dashboard's own handlers over a store in a temp folder with an empty HOME, asked as a paired device
that is the owner's at full access. All content is invented, and nothing is started: every process and
connection raises. messagePins.check.ts holds the mock to answers.json. It also shows here that an
editor's chat gets other numbers when its file gains a line in the middle, so why such a chat is left out.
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
    sys.exit("name a checkout of 89bc66d1")
tmp = tempfile.TemporaryDirectory(prefix="mystical-pins-")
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

from bridge import config, node_peer, node_trust, store, transcript_jsonl  # noqa: E402
from bridge.dashboard import server  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB).startswith(home + os.sep), "the database isn't in the temp folder"
store.init()
PHONE = "f0" * 16
node_trust.peer = lambda i: {"id": PHONE, "kind": "mine", "level": "admin"} if i == PHONE else None


def ask(method, path, qs=None, body=None):
    h = server.Handler.__new__(server.Handler)
    h.headers = {"X-Mystical-Via-Node": PHONE}
    h._json = lambda data, code=200: [code, json.loads(json.dumps(data))]
    if method == "GET":
        return h._get_api("/local/" + path, {k: [str(v)] for k, v in (qs or {}).items()})
    return h._post_api("/local/" + path, body)


chat = server._chat()
sid = store.create_session(chat, home, origin="dashboard")["id"]
other = store.create_session(chat, home, origin="mirror:" + "9" * 32)["id"]
T = [f"{n:032x}" for n in (0xB1, 0xB2, 0xB3)]
QUESTION = {"type": "question", "request_id": "q1", "questions": [{"header": "Jars", "question": "Which jars go first?", "options": [{"label": "Tall"}, {"label": "Short"}]}]}
TURNS = [
    (T[0], "Sort the shelf", ["a.png"], [{"type": "text", "text": "Sorted."}, {"type": "tool", "name": "Bash", "summary": "ls"}, {"type": "result", "result": "Sorted.", "is_error": False}]),
    (T[1], "Which jars?", [], [QUESTION, {"type": "question_answered", "request_id": "q1", "answers": [{"header": "Jars", "labels": ["Tall"]}]}, {"type": "steer", "text": "Leave the lids"}]),
    (T[2], "Fail as an old desktop kept it", [], [{"type": "text", "text": "Broke."}, {"type": "result", "result": "Broke."}]),
]
for tid, prompt, files, events in TURNS:
    store.start_turn(sid, tid, prompt, files)
    for e in events:
        store.append_event(sid, tid, dict(e))
    store.finish_turn(tid, "done", None, 3)
# Times and folders differ from run to run.
plain = lambda x: json.loads(json.dumps(x).replace(home, "/srv").replace(sid, "CHAT").replace(other, "COPY"))  # noqa: E731
timeless = lambda rows: [{**r, "at": 0} for r in rows] if isinstance(rows, list) else rows  # noqa: E731
steps, out = [], {}


def pin(turn, seq, pinned, session=sid, **more):
    code, body = ask("POST", "message-pins", body={"session_id": session, "turn": turn, "seq": seq, "pinned": pinned, **more})
    steps.append({"name": "pin" if pinned else "unpin", "method": "POST", "path": "/node/api/message-pins", "status": code, "body": body,
                  "turn": turn, "seq": seq, "pinned": pinned, "chat": "CHAT" if session == sid else "COPY"})


for turn, seq in ((T[0], None), (T[0], 0), (T[0], 2), (T[1], 3), (T[1], 5), (T[2], 7), (T[0], 0)):
    pin(turn, seq, True)
pin(T[0], 1, True)       # a tool
pin(T[1], 0, True)       # another turn's event
pin(T[2], 99, True)
pin("nobody", None, True)
pin(T[0], True, True)
pin(T[0], 0, "yes")
pin(T[0], 0, True, session=other)
pin(T[0], 2, False)
pin(T[0], 2, False)      # off stays off
pin("nobody", 4, False)  # and taking off what isn't there is fine
out["answers"] = steps                # the shape contract/parity/check.py reads
code, rows = ask("GET", "message-pins", {"session": sid})
steps.append({"name": "the list", "method": "GET", "path": "/node/api/message-pins?session=CHAT", "status": code, "body": timeless(plain(rows))})
code, rows = ask("GET", "message-pins", {"session": other})
steps.append({"name": "a copy's list", "method": "GET", "path": "/node/api/message-pins?session=COPY", "status": code, "body": rows})
code, page = ask("GET", f"sessions/{sid}", {"cursor": 3, "before": 5, "tail": 200})
out["part"] = [code, [[e["seq"], e["turn_id"], e["type"]] for e in page["events"]], page["next_cursor"], len(page["turns"])]
code, page = ask("GET", f"sessions/{sid}", {"cursor": 10 ** 12})
out["rows"] = [code, page["events"], [[t["id"], t["prompt"], t["status"], t["sent_by"]] for t in page["turns"]]]
# What a page says of its own chat: enough to tell an ordinary one, null included.
said_of = {}
store.set_device(run := store.create_session(chat, home, origin="device-run:a0")["id"], {"by": "Sam"})
for name, s in (("dashboard", sid), ("adopted", store.create_session(chat, home, origin="bridge")["id"]), ("telegram", store.create_session(chat, home, origin=None)["id"]), ("run", run)):
    row = ask("GET", f"sessions/{s}", {"cursor": 10 ** 12})[1]["session"]
    said_of[name] = {k: bool(row[k]) if k != "origin" and row[k] else row[k] for k in ("origin", "device", "team") if k in row}
out["pages"] = said_of
out["levels"] = {lv: [node_peer.allowed(lv, m, "message-pins") for m in ("GET", "POST")] for lv in ("run", "work", "admin")}

# An editor's chat: the numbers are counted anew from its file.
path = os.path.join(home, "native.jsonl")


def native(*says):
    lines = [{"type": "user", "uuid": "11111111-2222-3333-4444-555555555555", "timestamp": "2026-12-25T08:00:00Z", "message": {"role": "user", "content": "Hi"}}]
    lines += [{"type": "assistant", "uuid": f"u{i}", "timestamp": "2026-12-25T08:00:01Z", "message": {"id": f"m{i}", "role": "assistant", "content": [{"type": "text", "text": s}]}} for i, s in enumerate(says)]
    with open(path, "w", encoding="utf-8") as f:
        f.writelines(json.dumps(x) + "\n" for x in lines)
    transcript_jsonl._parse_cache.clear()
    got = transcript_jsonl.parse_jsonl(path)
    return [got["turns"][0]["id"], [[e["seq"], e.get("text")] for e in got["events"]]]


out["editor"] = [native("First.", "Second."), native("First.", "New between.", "Second.")]
said = json.dumps({"desktop": "89bc66d1", **out}, ensure_ascii=False, indent=1) + "\n"
target = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(target, "w", encoding="utf-8") as f:
        f.write(said)
    print(f"wrote {len(steps)} steps")
else:
    with open(target, encoding="utf-8") as f:
        same = f.read() == said
    print(f"{len(steps)} steps, {'the same' if same else 'NOT the same'}")
    sys.exit(0 if same else 1)
