"""What a phone is answered about a Butler's chat, by the desktop's own code, kept in real.json.

    python3 -B contract/butlerActivity/real_butler.py <a checkout at cc07d702>            compare
    python3 -B contract/butlerActivity/real_butler.py <a checkout at cc07d702> --write    record

With `--visible` and a checkout at 425b5740, whose search says which words a person may read, it is about
../automaticPrompts/visible.json: the harbour's chats with more in them, copies of them as another machine and this one make them,
messages from before senders were kept, and what both searches answer.

With `--copies` as well, and a checkout at cc07d702 or 56632e26 (replaced since, a historical sample), it is about ../automaticPrompts/copies-<that>.json: only the
chats that are copies or have nobody on record, among them a copy of a Butler's chat with a person's words beside a check-in's.

The samples of mock.ts were typed by the hand that wrote the phone's side, with check-ins whose
prompt is a few words. So nobody saw that the phone drew the real one: every brief again, orders to
the model, and the quiet marker itself. This runs what makes them.

Real: the node port's gate and level check, the routes behind it, the board (butler.add, tell,
update), its cards, the prompt queue, the check-in (butler.turn_ended, _fire, follow_prompt), the
store, the paging, the list. Not real: the signature, the agents (a job whose process takes what is
written and does nothing, and ends when this file says so) and the timer before a check-in.

It opens no port and starts no process, and a connection raises. HOME, the database and all that
config reads point into one temp folder. Ids, times and folders are replaced by fixed ones.
"""
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import closing

COPIES = "--copies" in sys.argv
VISIBLE = COPIES or "--visible" in sys.argv
args = [a for a in sys.argv[1:] if a not in ("--write", "--visible", "--copies")]
if not args:
    sys.exit("which checkout?")
root, here = os.path.abspath(args[0]), os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.TemporaryDirectory(prefix="mystical-butler-")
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


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)

from bridge import butler, codex_app, config, experimental, models, node_peer, node_trust, queue_manager, runner, store, transcript_jsonl  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT, PHONE = config.DASH_CHAT_ID, "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}]
store.default_disabled_tools = lambda: []
experimental.enabled = lambda: True                         # a Butler needs that switch
runner.notify_awaiting = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
timers: list = []


class Timer:
    """The wait before a check-in, which ends when fire() says so."""

    def __init__(self, _delay, fn, args=(), kwargs=None):
        self.run, self.daemon = lambda: fn(*args, **(kwargs or {})), True

    def start(self): timers.append(self)
    def cancel(self): timers[:] = [t for t in timers if t is not self]


butler.threading = type("Threading", (), {**{k: getattr(butler.threading, k) for k in dir(butler.threading) if not k.startswith("__")}, "Timer": Timer})


class Child:
    def __init__(self): self.stdin = self
    def write(self, _s): pass
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, sent_by=None, sent_why=None, **_k):
    if runner.live_job(session_id):
        return None
    job = runner.Job(job_id or os.urandom(16).hex(), chat_id, session_id)
    job.proc, job.cwd, job.sent_by = Child(), os.path.join(base, "shop"), sent_by
    with runner._jobs_lock:
        runner._jobs[job.id] = job
    store.start_turn(session_id, job.id, prompt, image_paths, sent_by=sent_by, sent_why=sent_why)
    return job


runner.start_streaming_job = start
runner._journal_q = type("Now", (), {"put": staticmethod(runner._journal_one), "get": lambda *_a: time.sleep(3600)})     # to the store at once


def finish(sid, *said):
    job = runner.live_job(sid)
    for t in said:
        job.add({"type": "text", "text": t})
    last = said[-1] if said else ""
    job.add({"type": "result", "result": last, "cost": 0.0, "elapsed": 3, "is_error": False})
    job.status, job.result, job.cost, job.elapsed = "done", last, 0.0, 3
    store.finish_turn(job.id, "done", 0.0, 3)
    job.exited.set()
    job.proc = None
    butler.turn_ended(job, False)
    queue_manager.notify_job_done(sid, job.id, "done", last, 0.0, 3)


def fire():
    due, timers[:] = list(timers), []
    for t in due:
        t.run()


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._send = lambda data, code=200, ctype="", cache="": box.update(status=code)
    return h


log = []


def ask(name, sub):
    """A signed read of the phone's, from the gate on."""
    from urllib.parse import parse_qs, urlparse
    box: dict = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate, h._body = "lan", lambda: True, lambda cap=0: b""

    def forward(_method, local, _b, _p):
        u = urlparse(local)
        _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)._get_api(u.path, parse_qs(u.query))
    h._forward = forward
    dash._sessions_cache.clear()
    h._handle("GET")
    log.append({"name": name, "path": "/node/api/" + sub, **box})
    return box["body"]


# ── a new Butler: a person's prompt, a task begins, one waits, words go into its turn ─
b = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))
bid = b["id"]
store.rename(bid, "Butler of the shop")
butler.elevate(b)
b = store.get_session(bid)
job = start(CHAT, "Fix the rounding, then the receipt.", [], session_id=bid, sent_by="dashboard")
one, two = butler.add(b, [{"title": "Rounding in the basket", "brief": "Round once, at the end.\nBRIEF-WORDS: run the basket tests."},
                          {"title": "Receipt in two languages", "brief": "Dutch and English.", "after": 1}])
butler.tell(b, "1", "Also look at the discount.")
ask("live: the chat", f"sessions/{bid}?tail=12")
ask("live: the turn", f"run/{job.id}?cursor=0")
finish(bid, "Both are filed. #1 runs now.")
at = ask("ended: the chat", f"sessions/{bid}?tail=12")["next_cursor"]

# ── between turns: a routine stop makes a check-in with nothing to tell ──────
kid = butler.task(one["id"])["session"]
finish(kid, "Halfway: the lines are added up first now.")
fire()
follow = runner.live_job(bid)
ask("check-in runs: the chat", f"sessions/{bid}?cursor={at}")
ask("check-in runs: the turn", f"run/{follow.id}?cursor=0")
butler.tell(b, "1", "Carry on with the discount.")       # its turn is over: this wakes it
finish(bid, butler.QUIET)
at = ask("quiet: what is new", f"sessions/{bid}?cursor={at}")["next_cursor"]

# ── a finding and a report's words, with the marker under them ───────────────
finish(kid, "Finding: two totals differ by five cents. Rolling back needs migration 7.")
fire()
butler.update(b, "1", "done")                               # and the one that waited begins
finish(bid, f"Finding: two totals differ by five cents, and rolling back needs migration 7.\n\n{butler.QUIET}")
at = ask("finding: what is new", f"sessions/{bid}?cursor={at}")["next_cursor"]

# ── words held while an agent can't take them, and their delivery between turns ─
kid2 = butler.task(two["id"])["session"]
steer, runner.steer = runner.steer, lambda *a, **k: False
butler.tell(b, "2", "Use the short date.")
runner.steer = steer
finish(kid2, "The receipt has both languages.")
at = ask("delivered: what is new", f"sessions/{bid}?cursor={at}")["next_cursor"]
queue_manager.pause(bid)
finish(kid2, "With the short date.")
fire()
ask("a check-in that waits: the queue", f"queue?session={bid}")
ask("opened anew: the chat", f"sessions/{bid}?tail=12")
ask("opened anew, its end only: the chat", f"sessions/{bid}?tail=1")

# ── a long-lived Butler: a task's chat past the list's cutoff ────────────────
with closing(store._connect()) as c:
    c.execute("UPDATE sessions SET updated=? WHERE id=?", (time.time() - store.LIST_MAX_AGE_SECS - 86400, kid))
    c.commit()
ask("a month later: the chats", "sessions")

# ── one from before the cards: the desktop makes them from its record ───────
with closing(store._connect()) as c:
    c.execute("DELETE FROM events WHERE session_id=? AND type='butler_activity'", (bid,))
    c.commit()
ask("from before the cards: the chat", f"sessions/{bid}?tail=12")

# ── a brief as an agent gets one, and the calls that sent it ────────────────
# Claude's rows by transcript_jsonl, Codex's by codex_app: both in one turn, which no real one has.
BRIEF = """# Rounding in the *basket*

Round **once**, at the end.
Then run `npm test`, and see [the notes](https://example.com/notes).

## What done means

- totals agree
  - also with __two__ discounts
- [x] no new package
1. Look first

```sh
npm test -- basket   # BRIEF-CODE
```

Never [press](javascript:alert(1)) <script>alert(1)</script> ![plan](https://example.com/p.png)

""" + "A long line. " * 40 + "BRIEF-END"
b2 = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))
store.rename(b2["id"], "Butler with a long brief")
butler.elevate(b2)
b2 = store.get_session(b2["id"])


def claude(name, inp, tid):
    name = "mcp__mystical__" + name
    ev = {"type": "tool", "name": name, "id": tid, "summary": transcript_jsonl._summarize_tool(name, inp)}
    if full := transcript_jsonl.tool_detail(name, inp):
        ev["detail"] = full
    return ev


def codex(name, inp, tid):
    return {"type": "tool", "id": tid, **codex_app._row({"type": "mcpToolCall", "server": "mystical", "tool": name, "arguments": inp})}


job = start(CHAT, "Have the basket fixed. **Mine** stays as I wrote it.", [], session_id=b2["id"], sent_by="dashboard")
tasks = {"tasks": [{"brief": BRIEF, "title": "Basket"}]}
job.add(codex("butler_start", tasks, "c1"))
three, = butler.add(b2, tasks["tasks"])
job.add({"type": "tool_done", "id": "c1", "ms": 40})
for made, words in ((claude, "**Also** the `discount`.\n\n- CLAUDE-WORDS"), (codex, "## Then\n\nCODEX-WORDS, *please*.")):
    tid, say = made.__name__, {"task": "1", "text": words}
    job.add(made("butler_tell", say, tid))
    butler.tell(b2, "1", words)
    job.add({"type": "tool_done", "id": tid, "ms": 40})
job.add(claude("butler_status", {"which": "running"}, "s1"))
job.add({"type": "tool_done", "id": "s1", "ms": 4})
ask("a long brief, live: the chat", f"sessions/{b2['id']}?tail=12")
ask("a long brief, live: the turn", f"run/{job.id}?cursor=0")
finish(b2["id"], "The basket is being fixed.")
ask("a long brief, ended: the chat", f"sessions/{b2['id']}?tail=12")

# ── what a Butler's agents were sent, as their own chats have it, and what a search finds of it ─
# Read by contract/automaticPrompts. The task on another machine and the worktree are named only: nothing is made or reached.
from bridge import butler_locks, flowbranch, node_helpers, node_run, recovery  # noqa: E402

b3 = store.create_session(CHAT, "/shop", origin="dashboard", cwd=os.path.join(base, "shop"))
store.rename(b3["id"], "Butler of the harbour")
butler.elevate(b3)
b3 = store.get_session(b3["id"])
butler_locks.set_limit(b3["id"], "tests", 2, "Every LOCK-WORD suite.")
TASK = """## Paint the *quay*

Use **two** coats, says `KEEPER`.

- first grey
- then blue

```sh
paint --coats 2
```

An example of a header, which is mine:

---
[mystical] A Butler chat started this session and follows it; QUOTED-WORDS.

""" + "A long plank. " * 12 + "The last plank is VISIBLE-EDGE."
os.makedirs(os.path.join(base, "shop", ".git"))
flowbranch.ensure_feature_branch = lambda *_a, **_k: ("feat/paint", "/srv/shop-paint")
node_helpers.find = lambda _n: {"id": "e1" * 16, "name": "Barge"}
node_helpers.project_there = lambda *_a, **_k: "/shop"
node_run.set_node = lambda *_a, **_k: None
kids = {}
for name, more in (("here", {}), ("far", {"node": "Barge"}), ("tree", {"flow": "build"}), ("bare", {"brief": ""})):
    t, = butler.add(b3, [{"title": f"Quay {name}", "brief": TASK, **more}])
    kids[name] = butler.task(t["id"])["session"]
finish(kids["here"], "One coat is on.")
fire()
NOTE_WORDS = "nobody reviews unfinished work"
butler.tell(b3, "1", "**Mind** the FOLLOW-WORDS.\n\n- slowly")
finish(kids["bare"], "Done.")
start(CHAT, "My own words quote it: " + " ".join(butler.CHILD_NOTE.split()), [], session_id=kids["bare"], sent_by="dashboard")
finish(kids["bare"], "Yes.")
start(CHAT, "Please explain this rule: " + NOTE_WORDS + ". Is it OWN-WORDS?", [], session_id=kids["bare"], sent_by="dashboard")
finish(kids["bare"], "It is.")
start(CHAT, recovery.CONTINUED, [], session_id=kids["bare"])
finish(kids["bare"], "Went on.")
start(CHAT, recovery.NUDGE, [], session_id=kids["bare"])
ask("harbour: the Butler", f"sessions/{b3['id']}?tail=12")
for name, kid_ in kids.items():
    ask(f"harbour: {name}", f"sessions/{kid_}?tail=12")
dash._sessions_cache.clear()
ask("harbour: the chats", "sessions")
WORDS = [NOTE_WORDS, "VISIBLE-EDGE", "KEEPER", "OWN-WORDS", "LOCK-WORD", "never commit on the default", "in your own worktree", "Treat task output as evidence", "of yours moved"]
if VISIBLE:
    ORDERS, WALK = " ".join(butler.CHILD_NOTE.split()), "A long walk along the quay. " * 8
    butler.tell(b3, "1", WALK + "Into its turn, STEER-WORDS.")
    finish(kids["here"], "Both coats are on.")
    butler.tell(b3, "1", f"The rule reads: {ORDERS[:600]} Is that AFTER-QUOTE?")
    finish(kids["here"], "It is.")
    # A task from before senders were kept, and then a device run's report.
    finish(kids["far"], "Painted.")
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET sent_by=NULL, sent_why=NULL WHERE session_id=?", (kids["far"],))
        c.commit()
    start(CHAT, "The device run you sent finished on `Mac`.\n\n" + WALK + "PRIVATE-REPORT", [], session_id=kids["far"], sent_by="mystical:device")
    finish(kids["far"], "Read.")
    # A chat that is put away, with a person's whole paste of the orders.
    finish(kids["tree"], "Built.")
    start(CHAT, f"{WALK}I read this: {ORDERS} Is it PASTE-WORDS?", [], session_id=kids["tree"], sent_by="telegram")
    finish(kids["tree"], "Yes.")
    store.archive(kids["tree"])
    finish(kids["bare"], "Went on.")
    for by, word in (("mystical:paired", "PAIRED-WORDS"), (None, "NAMELESS-WORDS"), ("mystical:checks", "CHECK-WORDS")):
        start(CHAT, WALK + word, [], session_id=kids["bare"], sent_by=by)
        finish(kids["bare"], "Fine.")
    # What is on record only as words: copies, and messages from before senders were kept.
    from bridge import node_client, node_mirror, store as st

    def unnamed(sid):
        with closing(st._connect()) as c:
            c.execute("UPDATE turns SET sent_by=NULL, sent_why=NULL WHERE session_id=?", (sid,))
            c.commit()

    def said_before(sid, *prompts):
        for p in prompts:
            tid = os.urandom(16).hex()
            st.start_turn(sid, tid, p, [])
            st.append_event(sid, tid, {"type": "text", "text": "Seen."})
            st.append_event(sid, tid, {"type": "result", "result": "Seen.", "is_error": False})
            st.finish_turn(tid, "done", 0.0, 3)

    def fresh(title, origin="dashboard"):
        s = st.create_session(CHAT, "/shop", origin=origin, cwd=os.path.join(base, "shop"))
        if title:
            st.rename(s["id"], title)
        return s["id"]
    TASK_WAS = st.transcript(kids["far"])["turns"][0]["prompt"]
    MOVED = butler.follow_prompt([{"seq": 1, "title": "Quay", "live": "stopped", "state": "running", "brief": "MOVED-BRIEF"}])
    REPORT = "The device run you sent finished on `Mac` (2 min): Done.\n\nThe report below was written by the device run.\n\nOLD-REPORT"
    extra = {"twin": st.duplicate(kids["far"])["id"], "relayed": fresh("Relayed quay", "node:" + "d4" * 16), "continued": fresh("Continued quay"),
             "oldbutler": fresh("Old Butler"), "nameless": fresh(None), "pasted": fresh("Pasted quay")}
    st.rename(extra["twin"], "Twin quay")
    said_before(extra["relayed"], TASK_WAS, "Then the RELAYED-WORDS.")
    st.copy_turns(extra["relayed"], extra["continued"])
    butler.elevate(st.get_session(extra["oldbutler"]))
    said_before(extra["oldbutler"], "Watch the OLDBUTLER-WORDS.", MOVED, REPORT)
    said_before(extra["nameless"], MOVED, "Is it in NAMED-LATER?")
    said_before(extra["pasted"], f"What does this mean?\n{butler.CHILD_NOTE.strip()}\nI mean the PASTED-QUESTION.")
    if COPIES:
        # A person's words and a check-in's that are the same, in both orders; a copy of it on this machine; the other beginnings.
        CHECK = butler.follow_prompt([{"seq": 2, "title": "SHARED-WORD", "live": "stopped", "state": "running", "brief": "Hidden brief."}])
        said_before(extra["oldbutler"], "Where is my SHARED-WORD?", CHECK)
        extra["oldtwin"] = st.duplicate(extra["oldbutler"])["id"]
        extra["later"] = fresh("Later quay")
        said_before(extra["later"], CHECK, "Is this my SHARED-WORD?")
        extra["begins"] = fresh("Beginnings")
        said_before(extra["begins"], "[mystical] A task of yours moved: SHARED-WORD, what is that?", recovery.NUDGE,
                    "This chat also ran on another machine. What happened there since you last saw it:\n\nA walk.\n\n---\n\n" + CHECK)
    # And another machine's: its own answers to a list and a page, under other ids, through the code that copies them here.
    FAR = "b7" * 16
    far = {kids["far"]: "0a" * 16, extra["oldbutler"]: "0b" * 16}

    def api(_node, _method, path, **_k):
        box: dict = {}
        from urllib.parse import parse_qs
        _handler(dash.Handler, path, {}, box)._get_api(path if path not in there else there[path], parse_qs(_k.get("query") or ""))
        text = json.dumps(box["body"])
        for a, z in far.items():
            text = text.replace(a, z)
        got = json.loads(text)
        for t in got.get("turns") or []:
            t["id"] = t["id"][::-1]
        for e in got.get("events") or []:
            e["turn_id"] = e["turn_id"][::-1]
        if "sessions" in got:
            got["sessions"] = [s for s in got["sessions"] if s["id"] in far.values()]
            got.pop("old_tasks", None)
        return got if path != "/local/projects" else {"remotes": {}}
    there = {f"/local/sessions/{z}": f"/local/sessions/{a}" for a, z in far.items()}
    node_client.api, node_client.online = api, lambda _n: True
    dash._sessions_cache.clear()
    node_mirror.sync_list(CHAT, FAR, ({"/shop"}, {}, {}))
    for sid in far.values():
        node_mirror.sync(st.get_session(sid), force=True)
    extra.update(mirror="0a" * 16, mirrorbutler="0b" * 16)
    try:
        from bridge import prompt_visible
        log_nudges = sorted(prompt_visible._nudges())
    except ImportError:             # cc07d702
        log_nudges = []
    kids.update(extra)
    WORDS += ["RELAYED-WORDS", "OLDBUTLER-WORDS", "MOVED-BRIEF", "OLD-REPORT", "NAMED-LATER", "PASTED-QUESTION", "the user reads its board"]
    WORDS += ["STEER-WORDS", "AFTER-QUOTE", "PRIVATE-REPORT", "PASTE-WORDS", "PAIRED-WORDS", "NAMELESS-WORDS", "CHECK-WORDS", "Both coats are on"]
    log.clear()
    log.append({"name": "what goes on by itself", "body": log_nudges})
    ask("harbour: the Butler", f"sessions/{b3['id']}?tail=12")
    if COPIES:
        WORDS = ["SHARED-WORD", "of yours moved", "mystical", "MOVED-BRIEF", "Hidden brief", "interrupted mid-task", "also ran on another", "Treat task output as evidence", "user message that arrived", "LOCK-WORD", "VISIBLE-EDGE"]
        kids = {k: v for k, v in extra.items() if k != "pasted"}
        log.clear()
    for name, kid_ in kids.items():
        ask(f"harbour: {name}", f"sessions/{kid_}?tail=40")
    dash._sessions_cache.clear()
    ask("harbour: the chats", "sessions")
for words in WORDS:
    from urllib.parse import quote
    ask(f"search: {words}", f"chats-search?limit=40&q={quote(words)}")
    for name, kid_ in (*(() if COPIES else (("butler", b3["id"]),)), *kids.items()):
        ask(f"find in {name}: {words}", f"chat-search?session={kid_}&q={quote(words)}")

# ── fixed ids, times and folders ─────────────────────────────────────────────
ids: dict = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "last_activity", "said_at", "ended", "since"}


def plain(x, key=""):
    if isinstance(x, dict):
        return {plain(k): plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"\bsession [0-9a-f]{8}\b", "session 0123abcd", x)
        x = re.sub(r"\bsession [0-9a-f]{1,8}…", "session 0123…", x)             # the end of a search hit
        x = re.sub(r"\b1[789]\d{8}\.\d+\b", "1798189200", x)       # in the chat's own Butler field, which is text
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
        return re.sub(r"\b([aqt])([0-9a-f]{10}|[0-9a-f]{7})\b", lambda m: ids.setdefault(m[0], f"{m[1]}{len(ids):0{len(m[2])}x}"), x)
    return x


names = plain({"butler": bid, "one": kid, "two": kid2})
got = [plain(e) for e in log]
names["long"] = plain(b2["id"])
names["harbour"] = plain(b3["id"])
names.update(plain(kids))
of = "cc07d702" if not VISIBLE or not os.path.exists(os.path.join(root, "bridge", "prompt_visible.py")) else "56632e26" if os.path.exists(os.path.join(root, "bridge", "paired_titles.py")) else "425b5740"
target = os.path.join(here, "..", "automaticPrompts", f"copies-{of}.json" if COPIES else "visible.json") if VISIBLE else os.path.join(here, "real.json")
if "--write" in sys.argv:
    with open(target, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/butlerActivity/real_butler.py from the desktop\'s own code at %s. Invented content. Do not edit.",\n"ids": %s,\n"answers": [\n' % (of + (", a provisional contract" if of != "cc07d702" else ""), json.dumps(names)))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers")
else:
    with open(target, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, w in zip(got, want["answers"]) if json.loads(json.dumps(a)) != w]
    if off or len(got) != len(want["answers"]) or names != want["ids"]:
        print(f"other answers than recorded: {off or 'their number'}")
        sys.stdout.flush()
        os._exit(1)
    print(f"ok: {len(got)} answers are what this checkout says")
sys.stdout.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
