"""Two invented desktops for sendPlace.check.ts and queueRows.check.ts: HUB, which the phone is paired with, and FAR, which HUB is paired with.

    python3 -B contract/projects/real_send.py <a checkout>       one command a line in, one answer a line out

The checkout's own node port gate (real signatures), dashboard routes, run_target, runner and node_run, in one process on
one temp folder and database. Not real: the wire between the two (a call within this process), and the agent, a child that
only writes down the folder and branch it was started in, what it was told, and the mode and model the desktop put on Claude's
command line for it. So `ran` is where a message really went,
whatever was answered. In the background only what a turn, its end, a check's word and the queue need runs (contract/contained.py); git makes
the invented projects, without hooks, signing or a remote. A checkout from before the two routes is the older desktop: it is asked as it is.
"""

import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types as types_
import uuid
from urllib.parse import parse_qs, urlparse

root = os.path.abspath(sys.argv[1])
tmp = tempfile.TemporaryDirectory(prefix="mystical-send-")
home = os.path.realpath(tmp.name)
assert os.listdir(home) == []
base, bin_, STATE, LOG = (os.path.join(home, n) for n in ("work", "bin", "state", "ran"))
for d in (base, bin_, STATE, os.path.join(home, "no-template")):
    os.makedirs(d)


def login(email):
    """An invented one: the address a desktop knows its login by."""
    with open(os.path.join(home, ".claude.json"), "w", encoding="utf-8") as f:
        json.dump({"oauthAccount": {"emailAddress": email}} if email else {}, f)


login("one@example.com")
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base, BRIDGE_DB=os.path.join(STATE, "bridge.db"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="", EXPLAIN_COMMANDS_ENABLE="0",
    TICKET_RUNS="0", TICKET_APPROVE="0", MINIAPP_TUNNEL="cloudflare", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    **{k: os.path.join(STATE, k.lower()) for k in ("MCP_SHARE_FILE", "SKILL_SHARE_FILE", "MCP_OAUTH_FILE", "TOOL_POLICY_FILE", "GIT_LEVEL_FILE", "RULES_FILE")},
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none", GIT_CEILING_DIRECTORIES=os.path.dirname(home),
    GIT_CONFIG_COUNT="4", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main", GIT_CONFIG_KEY_1="core.hooksPath", GIT_CONFIG_VALUE_1=os.devnull,
    GIT_CONFIG_KEY_2="commit.gpgSign", GIT_CONFIG_VALUE_2="false", GIT_CONFIG_KEY_3="gc.auto", GIT_CONFIG_VALUE_3="0", GIT_TEMPLATE_DIR=os.path.join(home, "no-template"),
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com")
assert os.path.realpath(os.path.expanduser("~")) == home     # before anything of the bridge is imported
out, sys.stdout = sys.stdout, sys.stderr


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from contained import contain  # noqa: E402

box = contain([os.path.join(bin_, "git"), sys.executable], {
    "bridge.runner": None, "bridge.node_run": {"_run", "_resume", "_send_level"}, "bridge.channel": {"on_turn_end"}, "bridge.check_waits": None,
    "bridge.queue_manager": None, "bridge.butler": {"turn_ended"}})
sys.path[0] = root


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def repo(path):
    os.makedirs(os.path.join(path, "packages", "till"))
    with open(os.path.join(path, "packages", "till", "a.txt"), "w", encoding="utf-8") as f:
        f.write("a\n")
    git(path, "init", "-q")
    git(path, "add", ".")
    git(path, "commit", "-q", "-m", "start")
    return path


from bridge import config  # noqa: E402

assert os.path.realpath(config.BRIDGE_DB) == os.path.join(STATE, "bridge.db"), config.BRIDGE_DB
from bridge import acp, aifeatures, check_waits, cmdexplain, design_board, design_proxy, experimental, gateway_tools, gitlevel, goals, models, newproject, notices, node_client, node_peer, node_run, node_trust, profiles, queue_manager, relevance, roots, runner, state, store, titler, transcript_jsonl  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

try:
    from bridge import run_target
except ImportError:
    run_target = None

CHAT, PHONE, HUB, FAR = config.DASH_CHAT_ID, "f0" * 16, "a1" * 16, "b2" * 16

AGENT = """
import json, os, subprocess, sys
told = json.loads(sys.stdin.readline())["message"]["content"]
branch = subprocess.run(["git", "branch", "--show-current"], capture_output=True, text=True).stdout.strip()
with open(sys.argv[1], "a") as f:
    f.write(json.dumps({"mode": sys.argv[2], "model": sys.argv[3], "cwd": os.getcwd(), "branch": branch, "told": told if isinstance(told, str) else [x.get("text", x.get("type")) for x in told]}) + "\\n")
print(json.dumps({"type": "result", "subtype": "success", "result": "The file is left over. Shall I remove it?" if "ASK" in str(told) else "ok", "num_turns": 1, "is_error": False}), flush=True)
"""
mine = {"kind": "mine", "level": "admin", "network": "both", "paired": 1.0}
phone = {"id": PHONE, "name": "Phone", "secret": "s1" * 16, **mine}
hub = {"id": HUB, "name": "Hub", "secret": "s2" * 16, **mine}
remote = {"id": FAR, "name": "Far", "secret": hub["secret"], "fingerprint": "00", "level": "admin", "paired": 1.0}
trust = {"id": HUB, "name": "Hub", "peers": [phone, hub], "remotes": [remote], "access": {"port": 8792}}
net = {"up": True, "old": False, "lose": False}
hooks = {"waiting": None, "last": None, "leaving": None}
between, suggest = [], {"on": False}
named = {}      # a turn's id on FAR -> the one HUB hears: two desktops never share a table, these two do

node_trust.read = node_trust._load = lambda *a, **k: json.loads(json.dumps(trust))
node_trust.touch_peer = lambda *a, **k: None
node_trust.own_addresses = lambda: {}
titler.kick = lambda *a, **k: None
cmdexplain.claim = lambda job, card: card
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}]
store.default_disabled_tools = lambda: []
notices.emit = lambda *a, **k: None
runner._announce_end = runner._notify = runner.notify_awaiting = lambda *a, **k: None
design_proxy.check = lambda url: url     # it would look the name up
runner._ensure_mystical = lambda *a, **k: None
build = runner._base_cmd
node_run.BUSY_RETRY_S = 1
if run_target:
    run_target.STARTED_WAIT_S = 1
settings, carry = runner._one_settings, node_run.carry_images


def inert(*a, **k):
    """The desktop's own command line, without the servers and packs, for what it says of mode and model. It is never run."""
    cmd = build(*a, **{**k, "skip_pack": True})
    return [sys.executable, "-c", AGENT, LOG, *(cmd[cmd.index(x) + 1] if x in cmd else "" for x in ("--permission-mode", "--model"))]


runner._base_cmd = inert


def fire(name):
    todo, hooks[name] = hooks[name], None
    if todo:
        todo()


def last(cmd):
    fire("last")            # the last thing built before the child starts
    return settings(cmd)


def leaving(*a):
    fire("leaving")         # the last thing before HUB's turn goes out to FAR
    return carry(*a)


def related(*_a, **_k):     # the relevance check, up to 25 s of waiting
    fire("waiting")
    return {"related": not suggest["on"], "reason": "Another subject" if suggest["on"] else "", "suggested_title": "Maps" if suggest["on"] else None}


runner._one_settings, node_run.carry_images = last, leaving
relevance.should_check = lambda s, p, force=False: bool(s and (hooks["waiting"] or suggest["on"]) and not force)
relevance.check_relevance = related


def _ask(who, method, path, body=None):
    """One signed request, through the port's gate and the dashboard's handlers."""
    raw, got = json.dumps(body).encode() if body is not None else b"", []
    dash._sessions_cache.clear()
    h = node_peer._Handler.__new__(node_peer._Handler)
    h.path, h.headers = path, node_trust.sign_headers(who["id"], who["secret"], method, path, raw)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._json = lambda obj, code=200: got.append((code, json.loads(json.dumps(obj))))

    def forward(m, local, b, peer):
        d = dash.Handler.__new__(dash.Handler)
        d.path, d.headers, d._t0, d._json = local, {"X-Mystical-Via-Node": peer["id"]}, None, h._json
        u = urlparse(local)
        d._get_api(u.path, parse_qs(u.query)) if m == "GET" else d._post_api(u.path, json.loads(b or b"{}"))
    h._forward = forward
    h._handle(method)
    return got[-1]


def call(node, method, path, body=None, timeout=0, query="", at=None, reach=None):
    """HUB's signed request to FAR."""
    if not node_trust.remote(node):
        raise node_client.NodeError("no such node", 404)
    if not net["up"]:
        raise node_client.NodeError("not answering")
    between.append({"method": method, "path": path})
    if net["old"] and path.startswith("/node/api/send"):
        return 404, b'{"error": "not found"}', "application/json"
    if path == f"/node/api/run/{THERE}/steer":
        return _far_steer(body)
    code, said = _ask(hub, method, path + (f"?{query}" if query else ""), body)
    if net["lose"] and path == "/node/api/send":
        raise node_client.NodeError("the answer was lost")
    text = json.dumps(said)
    for theirs, heard in named.items():
        text = text.replace(theirs, heard)
    return code, text.encode(), "application/json"


node_client.call = call
# Everything that would start an agent, ask a model or leave this process is replaced by now.
store.init()
shop, other, far = (repo(os.path.join(base, n)) for n in ("shop", "other", "far"))
notes = repo(os.path.join(home, "elsewhere", "notes"))
tidy = os.path.join(base, ".worktrees", "shop", "tidy")
git(shop, "worktree", "add", "-q", "-b", "wt/tidy", tidy)
PLACES = {"shop": shop, "till": f"{shop}/packages/till", "tidy": tidy, "tidy till": f"{tidy}/packages/till", "other": other, "far": far, "notes": notes}


class Child:
    """Where a busy turn's agent would be: it keeps what is written, and does nothing."""

    def __init__(self):
        self.stdin, self.got = self, []

    def write(self, s): self.got.append(json.loads(s))
    def flush(self): pass
    def close(self): pass
    def poll(self): return None
    def terminate(self): pass
    kill = terminate


busy_jobs = {}
THERE = "c7" * 16                           # the id a followed turn has on FAR
takes = {"how": "yes", "got": []}           # what a stand-in for Codex, or for FAR, does with words for a running turn


def _far_steer(body):
    """FAR's side of words for a turn HUB follows there. `old 409`: a FAR that has them, and says 409 all the same."""
    how = takes["how"]
    if how != "refused":
        takes["got"].append(body["text"])
    if how == "no answer":
        raise node_client.NodeError("not answering")
    if how in ("refused", "old 409"):
        return 409, b'{"error": "nothing running"}', "application/json"
    return 200, b'{"status": "running", "events": [], "next_cursor": 0, "pending": []}', "application/json"


class Codex:
    """The app server's end of a running Codex turn: it has the words, or refuses them, or has them and says nothing."""
    _closed = False

    def request(self, method, params, _timeout=0):
        assert method == "turn/steer", method
        if takes["how"] == "refused":
            raise acp.AcpError(-32600, "no active turn to steer")
        takes["got"].append(params["input"][0]["text"])
        if takes["how"] == "no answer":
            e = acp.AcpError(-32603, "turn/steer: no answer in 15s")
            e.unanswered = True                 # as acp.Conn.request marks it, on a build that looks at it
            raise e
        return {}


def steers(c):
    """What the running turn's own side does with words from now on."""
    takes["how"] = c["how"]


def request(c):
    status, body = _ask(phone, c["method"], c["path"], c.get("body"))
    return {"status": status, "body": body}


def chat(c):
    s = store.create_session(CHAT, c.get("project", "/shop"), cwd=PLACES[c.get("at", "shop")], origin=c.get("origin", "dashboard"), permission_mode=c.get("mode", "default"))
    store.rename(s["id"], c.get("title", "Invented"))
    if c.get("butler"):
        store.set_session_field(s["id"], "butler", json.dumps({"since": 1}))
    return s["id"]


def _away(sid, first=True):
    m = node_run.set_node(store.get_session(sid), FAR, "/far")
    if not first:
        return None
    there = m["remote"].get(FAR) or store.create_session(CHAT, "/far", cwd=far, origin=f"node:{HUB}", permission_mode="default")["id"]
    if store.get_session(sid).get("butler"):
        store.set_session_field(there, "butler", json.dumps({"since": 1}))
    m["remote"][FAR] = there
    store.set_node(sid, m)
    return there


def away(c): return _away(c["chat"], c.get("first", True))


def change(c):
    """What somebody else does meanwhile. With `when`, only once the message is that far."""
    sid, there = c.get("chat"), c.get("there")
    do = {
        "back": lambda: node_run.set_node(store.get_session(sid), ""),
        "sent out": lambda: _away(sid),
        "moved": lambda: store.rehome(sid, "/other", other),
        "moved there": lambda: store.rehome(there, "/other", other),
        "branch": lambda: git(tidy, "checkout", "-qb", "another"),
        "branch back": lambda: git(tidy, "checkout", "-q", "wt/tidy"),
        "branch there": lambda: git(far, "checkout", "-qb", "another"),
        "worktree gone": lambda: git(shop, "worktree", "remove", "--force", tidy),
        "deleted": lambda: store.delete_session(sid),
        "unpaired there": lambda: trust.update(remotes=[]),
        "paired there again": lambda: remote.update(paired=2.0),
        "phone lowered": lambda: phone.update(level="work"),
        "phone paired again": lambda: phone.update(paired=2.0),
        "phone removed": lambda: trust.update(peers=[hub]),
        "moved to tidy": lambda: store.rehome(sid, "/shop", tidy),
        "moved outside": lambda: (roots.add(notes), store.rehome(sid, "~/elsewhere/notes", notes)),
        "phone at run": lambda: phone.update(level="run"),
        "phone at admin": lambda: phone.update(level="admin"),
        "far tells no folder": lambda: hub.update(level="run"),
        "git level": lambda: gitlevel.put("chat", sid, "off"),
        "mode": lambda: store.set_session_field(sid, "permission_mode", c.get("mode", "acceptEdits")),
        "profile": lambda: (store.set_session_field(sid, "permission_mode", None), store.set_session_field(sid, "profile_id", profiles.create({"name": "Loose", "mode": "bypassPermissions"})["id"])),
        "default mode": lambda: setattr(config, "MINIAPP_PERMISSION_MODE", c["mode"]),       # as Settings changes it while it runs
        "model": lambda: store.set_session_field(sid, "model", "opus"),
        "page": lambda: design_board.put(design_board.root_for(store.get_session(sid)), shop, {"board": "till", "pages": [{"name": "Start", "html": "<p>Another till</p>"}]}, sid),
        "login": lambda: login(c.get("email", "two@example.com")),
        "role": lambda: store.set_session_field(sid, "butler", json.dumps({"since": 1})),
        "background": lambda: works({"chat": sid}),
        "comment": lambda: design_board.edit_comments(shop, {"board": "till", "put": {"id": "c1", "page": "Start", "text": "Make it smaller"}}),
        "marks": lambda: design_board.edit_comments(shop, {"board": "till", "put": {"id": "c1", "page": "Start", "kind": "draw", "points": [[5, 5], [80, 80]], "text": c.get("words", "")}}),
        "picture": lambda: picture("other"),
        "another turn": lambda: (types({"chat": sid, "text": "Something else"}), ran({})),
        "slow": lambda: time.sleep(2.5),
        "slow, then branch": lambda: (time.sleep(2.5), git(tidy, "checkout", "-qb", "another")),
        "far away": lambda: net.update(up=False),
        "far older": lambda: net.update(old=True),
        "far loses": lambda: net.update(lose=True),
        "suggests": lambda: suggest.update(on=True),
    }[c["what"]]
    if c.get("when"):
        hooks[c["when"]] = do
    else:
        do()


def works(c):
    """A turn that stays busy, or waits on a question."""
    sid = c["chat"]
    on, runtime = c.get("on", "claude"), None
    if on == "codex":
        job, runtime = runner.AcpJob(os.urandom(16).hex(), CHAT, sid), "acp:codex"
        job.conn, job.turn = Codex(), types_.SimpleNamespace(sid="t", turn_id="u", _lock=threading.Lock(), done=False, closing=False, finished=threading.Event())
    elif on == "far":
        job, runtime = node_run._job_class()(os.urandom(16).hex(), CHAT, sid, node=FAR), f"node:{FAR}"
        job.remote_job = THERE
    else:
        job = runner.Job(os.urandom(16).hex(), CHAT, sid)
        job.proc = Child()
    job.runtime, job.cwd = runtime, store.get_session(sid)["cwd"]
    assert state.acquire_run(sid, CHAT)
    runner._register(job)
    store.start_turn(sid, job.id, "Earlier words", [], permission_mode="default", runtime=runtime)
    busy_jobs[sid] = job
    if c.get("asks"):
        runner._handle_control_request(job, {"type": "control_request", "request_id": "q-1", "request": {
            "subtype": "can_use_tool", "tool_name": "AskUserQuestion",
            "input": {"questions": [{"question": "Which size?", "header": "Size", "multiSelect": False,
                                      "options": [{"label": "Large", "description": ""}, {"label": "Small", "description": ""}]}]}}})
    return job.id


def offer(c):
    """An ended turn whose agent offered a review, by its own tool."""
    experimental.set_enabled(True)
    aifeatures.set_enabled("router", True)
    job = runner.Job(os.urandom(16).hex(), CHAT, None)
    store.start_turn(c["chat"], job.id, "Build the till", [])
    gateway_tools._offer_review(store.get_session(c["chat"]), job, {"title": "Review the till?", "focus": "the till"})
    store.append_event(c["chat"], job.id, job.events[-1])
    store.finish_turn(job.id, "done", 0.0, 3)
    return job.events[-1]["prompt"]


def picture(what):
    """A file that the page only points to."""
    page = next(p for p in design_board.load(shop, "till")["pages"] if p["name"] == "Start")
    with open(os.path.join(os.path.dirname(page["file"]), "till.png"), "wb") as f:
        f.write(what.encode())


def board(c):
    """A design board of this chat's project with one comment on it."""
    experimental.set_enabled(True)
    s = store.get_session(c["chat"])
    at = design_board.root_for(s)
    made = design_board.put(at, s["cwd"], {"title": "Till", "pages": [{"name": "Start", **({"url": c["url"]} if c.get("url") else {"html": '<p>Till</p><img src="till.png">'})}]}, c["chat"])
    if not c.get("url"):
        picture("till")
    design_board.edit_comments(at, {"board": made["id"], "put": {"id": "c1", "page": "Start", **({"kind": "draw", "points": [[1, 1], [9, 9]], "text": c.get("words", "")} if c.get("draw") else {"text": "Make it bigger"})}})
    if c.get("beside"):
        design_board.edit_comments(at, {"board": made["id"], "put": {"id": "c2", "page": "Start", "kind": "draw", "points": [[2, 2], [7, 7]], "text": "Round this off"}})
    return made["id"]


NATIVE = "\n".join(json.dumps({"timestamp": "2026-01-01T00:00:00Z", "uuid": f"u{n}", "type": who, "message": {"role": who, "content": said}}) for n, (who, said) in enumerate((
    ("user", "Build the till"),
    ("assistant", [{"type": "tool_use", "id": "t1", "name": "mcp__mystical__offer_review", "input": {"title": "Review the till?", "focus": "the till"}}]),
    ("user", [{"type": "tool_result", "tool_use_id": "t1", "content": "The button will appear after your final answer."}]),
    ("assistant", [{"type": "text", "text": "Built."}]))))


def editors(c):
    """An editor's chat. Its transcript is invented and only in memory, where the desktop would look for the editor's file. What is in
    it is what the desktop's own reader makes of NATIVE, or, with `like`, all that another chat here shows: no reader gives that."""
    sid, native = chat({"origin": "vscode"}), str(uuid.uuid4())
    store.set_claude_session_id(sid, native)
    if c.get("like"):
        got = store.transcript(c["like"])
        full = {k: got[k] for k in ("turns", "events", "next_cursor")}
    else:
        transcript_jsonl.open = lambda *_a, **_k: io.StringIO(NATIVE)
        try:
            full = transcript_jsonl._parse_full("in memory")
        finally:
            del transcript_jsonl.open
    transcript_jsonl.find_transcript = lambda x: "in memory" if x == native else None
    transcript_jsonl.parse_jsonl = lambda _path, cursor=0, sidechain=False: {**full, "events": [e for e in full["events"] if e["seq"] >= cursor]}
    return {"chat": sid, "events": [[e["type"], e.get("name")] for e in full["events"]]}


def marked(_c): return [x["status"] for x in design_board.comments(shop, "till")]


def said_to(c):
    job = busy_jobs[c["chat"]]
    return {"got": job.proc.got if isinstance(job.proc, Child) else takes["got"], "pending": len(job.pending)}


def over(c):
    job = busy_jobs[c["chat"]]
    store.finish_turn(job.id, "done", 0.0, 3)
    job.status = "done"
    state.release_run(c["chat"])
    job.exited.set()


def ends(c):
    """The same, as the runner says it: the queue hears of it and goes on."""
    over(c)
    queue_manager.notify_job_done(c["chat"], busy_jobs[c["chat"]].id, "done", "ok", None, 1)


def answers(c):
    """The turn has answered, and its process stays up for something in the background. The queue looks at once, as the runner has it do."""
    job = busy_jobs[c["chat"]]
    job.bg = {"b1": {"kind": "agent"}}
    job.status = "done"
    queue_manager.kick_session(c["chat"])


def lines(c):
    """The whole queue as it is on that desktop, whoever looks."""
    return [{k: i.get(k) for k in ("id", "status", "text", "automatic", "files", "device_why")} for i in queue_manager.snapshot(c["chat"])["items"]]


def queues(c):
    """Queued at the desktop, or by a Butler with `auto`."""
    s = store.get_session(c["chat"])
    return queue_manager.enqueue(c["chat"], text=c["text"], prompt=c["text"], images=[], model=None, effort=None, permission_mode=None, width=0, sel=[],
                                 surface="dashboard", chat_id=CHAT, project=s["cwd"], sent_by="mystical:butler-follow" if c.get("auto") else "dashboard")


def rewrites(c):
    """Somebody at the desktop edits a row that waits."""
    return queue_manager.get().edit(c["chat"], c["item"], c["text"], sent_by="dashboard")


def types(c):
    """Somebody at the desktop, in the same chat."""
    runner.start_streaming_job(CHAT, c["text"], [], session_id=c["chat"], project=store.get_session(c["chat"])["cwd"], sent_by="dashboard")


def ran(_c):
    """Where agents really started, once every turn is over."""
    for j in list(runner._jobs.values()):
        assert j in busy_jobs.values() or j.exited.wait(20), "a turn that doesn't end"
    if not os.path.exists(LOG):
        return []
    with open(LOG, encoding="utf-8") as f:
        return [{**x, "cwd": os.path.relpath(x["cwd"], base)} for x in map(json.loads, f)]


def general(_c):
    """The folder for chats about nothing in particular: no Git."""
    newproject.ensure_general()
    return newproject.prepare({"kind": "chat"})["rel"]


def goal(c):
    """It asked its person something. Their next message sets it going again, and its nudge waits in the held queue."""
    goals.MAX_ITER = 2
    store.set_claude_session_id(c["chat"], str(uuid.uuid4()))
    goals.create(c["chat"], "ship it")
    goals.mark(c["chat"], goals.BLOCKED, "which key?")
    queue_manager.pause(c["chat"])


def go_on(c):
    """The queue is let go, until nothing is on its way."""
    until = time.time() + 5
    while time.time() < until and not queue_manager.snapshot(c["chat"])["items"]:
        time.sleep(0.02)
    waiting = len(queue_manager.snapshot(c["chat"])["items"])
    queue_manager.resume(c["chat"])
    until, quiet = time.time() + 15, time.time()
    while time.time() < until and time.time() - quiet < 1:      # a turn is over a moment before the next nudge is queued
        if state.is_running(c["chat"]) or any(i["status"] in ("queued", "running") for i in queue_manager.snapshot(c["chat"])["items"]):
            quiet = time.time()
        time.sleep(0.05)
    return {"waited": waiting, "goal": goals.get(c["chat"])["state"]}


def verdict(c):
    """Checks the newest turn on the far machine left behind come through, and the hub fetches what that machine did about it."""
    there, before = c["there"], store.latest_turn_id(c["there"])
    cid = check_waits.start(store.get_session(there), "pytest", before)
    check_waits.began(cid)
    check_waits.defer(cid)
    check_waits.finish(cid, "passed", "Your checks finished. `pytest`: 3 passed.")
    until = time.time() + 10
    while time.time() < until and (store.latest_turn_id(there) == before or state.is_running(there)):
        time.sleep(0.05)
    named[store.latest_turn_id(there)] = uuid.uuid4().hex
    return node_run.take_checks_turn(c["chat"], FAR)


def modes(c): return [t["permission_mode"] for t in store.turns_of(c["chat"])]
def turns(c): return [t["prompt"] for t in store.turns_of(c["chat"])]
def waits(c): return len(queue_manager.get().snapshot(c["chat"]).get("items") or [])
def went(_c): return [x["path"] for x in between if x["method"] == "POST"]
def row(c): return {k: store.get_session(c["chat"]).get(k) for k in ("model", "effort", "permission_mode", "profile_id", "git_level")}
def copy(_c):
    sid = uuid.uuid4().hex
    store.upsert_mirror(CHAT, sid, "/shop", "Theirs", time.time(), time.time(), {"id": FAR, "project": {FAR: "/far"}, "remote": {FAR: sid}, "mirror": {"node": FAR, "cursor": 0}})
    return sid


DO = {f.__name__: f for f in (request, chat, away, change, offer, board, editors, marked, modes, works, steers, said_to, over, ends, answers, lines, queues, rewrites, types, ran, turns, general, goal, go_on, verdict, waits, went, row, copy)}
for line in sys.stdin:
    cmd = json.loads(line)
    try:
        said = {"n": cmd["n"], "ok": DO[cmd["do"]](cmd)}
    except Exception as e:  # noqa: BLE001 - the check reads it
        said = {"n": cmd["n"], "error": repr(e)}
    out.write(json.dumps(said) + "\n")
    out.flush()
end = box.close(runner)
tmp.cleanup()
out.write(json.dumps({"end": end}) + "\n")
out.flush()
os._exit(1 if end["threads left"] or end["children left"] else 0)      # nothing is left to hold it, or it was said
