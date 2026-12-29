"""What the bridge's own handlers answer about agent profiles and moving a chat to another agent.

    python3 -B contract/profiles/real_answers.py [a checkout, default this one]       compare
    python3 -B contract/profiles/real_answers.py [a checkout] --write                 record

The sibling of contract/real_answers.py, for the routes behind shared/profiles. The real node
port's gate and the real dashboard routes run on invented chats and profiles, and what they say
is kept in answers.json; profiles.check.ts holds the client and the mock to it. `facts` are
things no answer says, read from the store: what a removed profile leaves on its chats.

Not real: the signature (the phone is let in by hand) and the agent (a turn is a row in the
store; nothing is started). It opens no port and a connection to anywhere raises. HOME, the
projects and the bridge's state are one temporary folder, and PATH is empty, so no login and no
agent of this machine's is found.
"""

import json
import os
import re
import socket
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-profiles-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
for d in ("work/shop", "work/notes", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network
sys.path.insert(0, root)
sys.dont_write_bytecode = True

from bridge import acp_agents, config, experimental, handoff, models, native, node_peer, node_trust, profiles, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

for f in (config.BRIDGE_DB, profiles.PATH, acp_agents.ACCOUNTS_FILE, acp_agents.OPTIONS_FILE, experimental._path()):
    assert os.path.realpath(f).startswith(home + os.sep), f"{f} isn't in the temporary folder"
store.init()
with store._connect() as _c:                # put() below writes rows by hand: only ever in there
    assert os.path.realpath(_c.execute("PRAGMA database_list").fetchone()[2]).startswith(home + os.sep)
CHAT, PHONE = config.DASH_CHAT_ID, "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}, {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5"}]
store.default_disabled_tools = lambda: []
native.refresh = lambda *a, **k: None
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers = path, headers
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    h, u = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box), urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


log, facts = [], {}


def ask(name, method, sub, body=None, level="admin"):
    peer["level"] = level
    box = {}
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if name:
        log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                    **({"sent": body} if body is not None else {}), **box})
    return box.get("body") or {}


write = lambda name, action, level="admin", /, **f: ask(name, "POST", "profiles", {"action": action, **f}, level)  # noqa: E731
move = lambda name, sid, pid, **f: ask(name, "POST", "session/profile", {"session_id": sid, "profile_id": pid, **f})  # noqa: E731
look = lambda name, sid, pid: ask(name, "GET", f"session/handoff?session={sid}&profile={pid}")  # noqa: E731


def chat(title, **k):
    sid = store.create_session(CHAT, "/shop", origin=k.pop("origin", "dashboard"), cwd=os.path.join(base, "shop"), **k)["id"]
    store.set_placeholder_title(sid, title)
    return sid


def put(sid, column, value):
    """What a turn, or another part of the bridge, would have written there: one column of one
    row of `sessions`, in the temporary database."""
    with store._connect() as c:
        c.execute(f"UPDATE sessions SET {column}=? WHERE id=?", (value, sid))


def turn(sid, prompt, answer, runtime=None):
    """A turn that has ended, as the store keeps one."""
    tid = os.urandom(16).hex()
    store.start_turn(sid, tid, prompt, [])
    if runtime:
        with store._connect() as c:
            c.execute("UPDATE turns SET runtime=? WHERE id=?", (runtime, tid))
    store.append_event(sid, tid, {"type": "result", "result": answer, "cost": 0.0, "elapsed": 3, "is_error": False})
    store.finish_turn(tid, "done", 0.0, 3)


# ── the list, and what a first profile does ─────────────────────────────────
ask("no profiles", "GET", "profiles", None, "run")
ask("a new chat without a profile", "POST", "sessions", {"project": "/shop"}, "run")
write("made below admin", "create", "work", name="Careful", mode="default")
careful = write("the first profile", "create", name="Careful", agent="claude", account="", model="claude-haiku-5-5", mode="default", effort="")["profile"]["id"]
ask("the first is the default", "GET", "profiles", None, "run")
ask("a new chat on that default", "POST", "sessions", {"project": "/shop"}, "run")
plain = write("one without a mode", "create", name="Plain", agent="claude", account="", model="", mode="", effort="")["profile"]["id"]
codex = write("one for Codex", "create", name="Codex", agent="codex", account="", model="", mode="ask", effort="")["profile"]["id"]
write("a name that is taken", "create", name="Careful", agent="claude", account="", model="", mode="default", effort="")
write("no name", "create", name=" ", agent="claude", account="", model="", mode="default", effort="")
write("a login nobody has", "create", name="Elsewhere", agent="claude", account="7", model="", mode="default", effort="")
write("a mode nobody has", "create", name="Odd", agent="claude", account="", model="", mode="sometimes", effort="")

# ── editing ─────────────────────────────────────────────────────────────────
write("", "update", id=careful, style="Explanatory", tools=["WebSearch"])
write("only the mode changed", "update", id=careful, mode="acceptEdits")
write("another agent for a profile", "update", id=careful, agent="codex")
write("an edit of one that's gone", "update", id="p_none", mode="plan")
write("an edit below admin", "update", "run", id=careful, mode="plan")

# ── defaults ────────────────────────────────────────────────────────────────
write("the default picked", "default", id=plain)
write("a default nobody has", "default", id="p_none")
ask("a project's own", "POST", "project/profile", {"project": "/shop", "profile_id": codex})
ask("a project's own below admin", "POST", "project/profile", {"project": "/shop", "profile_id": careful}, "work")
ask("a project's own nobody has", "POST", "project/profile", {"project": "/shop", "profile_id": "p_none"})
ask("a project that isn't there", "POST", "project/profile", {"project": "/nowhere", "profile_id": codex})
ask("the profiles, with defaults", "GET", "profiles", None, "run")
ask("a new chat on the project's own", "POST", "sessions", {"project": "/shop"}, "run")
ask("a project's own taken off", "POST", "project/profile", {"project": "/shop", "profile_id": ""})
ask("", "POST", "project/profile", {"project": "/nowhere", "profile_id": ""})

# ── a chat to another agent ─────────────────────────────────────────────────
fresh = chat("Never ran", profile_id=careful)
ran = chat("Basket rules", profile_id=careful)
turn(ran, "Sort the basket rules", "Sorted 12 rules.")
turn(ran, "And the rounding", "Rounded to cents.")
put(ran, "claude_session_id", "sample-session")
put(ran, "permission_mode", "plan")
ask("one chat", "GET", f"session/brief?session={ran}")
ask("one chat below admin", "GET", f"session/brief?session={ran}", None, "work")
ask("one chat that's gone", "GET", "session/brief?session=nochat")
look("a look with Experimental off", ran, codex)
move("a move with Experimental off", ran, codex)
move("a chat that never ran", fresh, codex)
experimental.set_enabled(True)
look("a look", ran, codex)
look("a look at one that's gone", ran, "p_none")
look("a look at a chat that never ran", chat("Never ran either", profile_id=careful), codex)
job = runner.Job("ab" * 16, CHAT, ran)
job.proc = type("Child", (), {"poll": lambda self: None})()
with runner._jobs_lock:
    runner._jobs[job.id] = job
move("a move while a turn runs", ran, codex, scope="whole")
with runner._jobs_lock:
    runner._jobs.pop(job.id)
job_chat = chat("A job", origin="rivendell:sample", profile_id=careful)
turn(job_chat, "Do the job", "Done.")
look("a look at a job's chat", job_chat, codex)
move("a move of a job's chat", job_chat, codex, scope="whole")
move("moved, the last turns", ran, codex, scope="recent")
facts["what the next turn is told"] = json.loads(store.get_session(ran)["handoff"])
turn(ran, "Check the rounding", "It holds.", "acp:codex")
put(ran, "handoff", None)
look("a look back", ran, careful)
move("moved back", ran, careful, scope="whole")
helper = chat("A helper", profile_id=careful)
turn(helper, "Look around", "Looked.")
put(helper, "parent_session", ran)
look("a look at a helper", helper, codex)
move("a move of a helper", helper, codex, scope="whole")
editor = chat("From the editor", origin="vscode")
put(editor, "claude_session_id", "sample-editor")
look("a look at a chat from the editor", editor, codex)
move("a move of a chat from the editor", editor, codex, scope="whole")

# ── removing ────────────────────────────────────────────────────────────────
kept = lambda sid: {k: store.get_session(sid).get(k) for k in ("profile_id", "model", "permission_mode", "effort", "handoff")}  # noqa: E731
stays, falls = chat("On Careful", profile_id=careful), chat("On Codex", profile_id=codex)
turn(stays, "One", "Two.")
turn(falls, "Three", "Four.", "acp:codex")
put(falls, "agent_session_id", "sample-thread")
write("an agent's login after it ran", "update", id=codex, account="other")
ask("", "POST", "project/profile", {"project": "/notes", "profile_id": codex})
ask("the chats that use them", "GET", "history?archived=1")
write("removed below admin", "delete", "work", id=codex)
write("a Codex profile removed", "delete", id=codex)
write("removed twice", "delete", id=codex)
write("a Claude profile removed", "delete", id=careful)
facts["a chat whose Claude profile was removed"] = kept(stays)
facts["a chat whose Codex profile was removed"] = kept(falls)
ask("that chat now", "GET", f"session/brief?session={falls}")
ask("the profiles afterwards", "GET", "profiles", None, "run")
write("the default removed", "delete", id=plain)
ask("none left", "GET", "profiles", None, "run")
write("a word it doesn't know", "copy", id="p_none")

# ── what a review can't see, and what the write doesn't look at ──────────────
experimental.set_enabled(True)
one = write("", "create", name="One", agent="codex", account="", model="", mode="ask", effort="")["profile"]["id"]
two = write("", "create", name="Two", agent="claude", account="", model="", mode="default", effort="")["profile"]["id"]


def unseen(pid, runtime=None):
    """On this profile: a chat the lists show, a helper, and one unused for 40 days."""
    out = {}
    for who in ("listed", "helper", "old"):
        out[who] = chat(who, profile_id=pid)
        turn(out[who], "Do it", "Did it.", runtime)
    put(out["helper"], "parent_session", out["listed"])
    put(out["old"], "updated", time.time() - 40 * 86400)
    return out


def shown(pid):
    return sorted(s["title"] for s in ask("", "GET", "history?archived=1")["sessions"] if s["profile_id"] == pid)


mode_of = lambda sid: ask("", "GET", f"session/brief?session={sid}")["session"]["permission_mode"]  # noqa: E731
on_two, on_one = unseen(two), unseen(one, "acp:codex")
facts["chats on a profile that the history lists"] = {"claude": shown(two), "codex": shown(one)}
write("", "update", id=two, mode="bypassPermissions")
facts["the mode of each after an edit"] = {k: mode_of(v) for k, v in on_two.items()}
late = chat("Looked at before", profile_id=two)
turn(late, "Read the plan", "Read.")
store.append_event(late, store.turns_of(late)[-1]["id"], {"type": "tool", "name": "Bash", "summary": "cat plan-sample.txt"})
store.append_event(late, store.turns_of(late)[-1]["id"], {"type": "tool_done", "output": "sample output of a tool"})
for n in range(6):
    turn(late, f"Step {n}", f"Did {n}.")
look("", late, one)
write("", "update", id=one, mode="full-access")
facts["a move after its profile was edited"] = {k: v for k, v in move("", late, one, scope="recent")["session"].items() if k in ("agent", "permission_mode")}
told, row = handoff.consume(store.get_session(late), os.path.join(base, "shop"), None)
with open(os.path.join(base, "shop", ".mystical", "handoff", f"{late}.md"), encoding="utf-8") as f:
    kept_file = f.read()
move("", late, two, scope="whole")
put(late, "handoff", json.dumps({"from": "claude", "to": "codex", "scope": "whole", "account": ""}))
facts["what a move sends"] = {
    "the last turns: an older prompt goes in the prompt": "Read the plan" in told, "the last turns: an older prompt is in the file": "Read the plan" in kept_file,
    "a tool's output is in the file": "sample output of a tool" in kept_file,
    "the whole chat: a tool's command goes in the prompt": "cat plan-sample.txt" in handoff.consume(store.get_session(late), os.path.join(base, "shop"), None)[0]}
write("", "delete", id=one)
facts["the agent of each after its Codex profile was removed"] = {k: profiles.effective(store.get_session(v))["agent"] for k, v in on_one.items()}

# A chat from the editor: the bridge brings its transcript in when it is first carried on, and gives it a mode.
three = write("", "create", name="Three", agent="codex", account="", model="", mode="ask", effort="")["profile"]["id"]
os.makedirs(os.path.join(home, ".claude", "projects", "shop"))
for sid, has in (("sample-kept", True), ("sample-lost", False)):
    if has:
        with open(os.path.join(home, ".claude", "projects", "shop", sid + ".jsonl"), "w", encoding="utf-8") as f:
            for i, (kind, words) in enumerate([("user", "Sort the shelves"), ("assistant", [{"type": "text", "text": "Sorted."}])]):
                f.write(json.dumps({"type": kind, "uuid": f"u{i}", "sessionId": sid, "cwd": os.path.join(base, "shop"), "timestamp": "2026-12-01T10:00:00.000Z",
                                    "message": {"role": kind, "id": f"m{i}", "model": "claude-haiku-5-5", "content": words}}) + "\n")
    s = chat(sid, origin="vscode")
    put(s, "claude_session_id", sid)
    runner._adopt_native(store.get_session(s), "dashboard")
    b = ask("", "GET", f"session/brief?session={s}")["session"]
    facts[f"an editor's chat carried on, its transcript {'there' if has else 'gone'}"] = {
        "origin": b["origin"], "permission_mode": b["permission_mode"], "turns": look("", s, three)["turns"],
        "moves": "error" not in move("", s, three, scope="whole")}

# ── one Claude login to another ─────────────────────────────────────────────
experimental.set_enabled(False)
profiles.claude_slot_usable = lambda slot: slot in (1, 2)      # a second login, with nothing behind it
first = write("", "create", name="First login", agent="claude", account="", model="", mode="default", effort="")["profile"]["id"]
second = write("", "create", name="Second login", agent="claude", account="2", model="", mode="default", effort="")["profile"]["id"]
swap = chat("Changes login", profile_id=first)
turn(swap, "Sort the shelves", "Sorted.")
put(swap, "claude_session_id", "sample-swap")
busy = runner.Job("cd" * 16, CHAT, swap)
busy.proc = type("Child", (), {"poll": lambda self: None})()
with runner._jobs_lock:
    runner._jobs[busy.id] = busy
now = move("another Claude login, while a turn runs and with Experimental off", swap, second)["session"]
with runner._jobs_lock:
    runner._jobs.pop(busy.id)
row = store.get_session(swap)
facts["a chat on another Claude login"] = {"account": now["account"], "handoff": row["handoff"], "the same session": row["claude_session_id"] == "sample-swap"}
editors = chat("From the editor, on a profile that asks", origin="vscode", profile_id=first)
before = mode_of(editors)
runner._adopt_native(store.get_session(editors), "dashboard")
facts["the mode of an editor's chat on an asking profile"] = {"before its first message": before, "after it": mode_of(editors)}

seen = {}


def steady(m):
    kind = "p_" if m[0].startswith("p_") else ""
    return seen.setdefault(m[0], f"p_{len(seen):08x}" if kind else f"{len(seen):032x}")


text = json.dumps({"source": "89bc66d1", "answers": log, "facts": facts}, indent=1, ensure_ascii=False, sort_keys=True)
text = re.sub(r"\bp_[0-9a-f]{8}\b|\b[0-9a-f]{32}\b", steady, text)
text = re.sub(r"\b1[789]\d{8}(\.\d+)?\b", "1800000000", text).replace(home, "/home/you") + "\n"
out = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"recorded {len(log)} answers")
    sys.exit()
with open(out, encoding="utf-8") as f:
    old = json.load(f)
new = json.loads(text)
bad = [a["name"] for a, b in zip(new["answers"], old["answers"]) if a != b]
if bad or len(new["answers"]) != len(old["answers"]) or new["facts"] != old["facts"]:
    sys.exit(f"that checkout answers differently: {bad or 'the facts, or the number of answers'}")
print(f"{len(log)} answers and {len(facts)} facts as recorded")
