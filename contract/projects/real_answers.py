"""What the bridge's own handlers answer about projects, worktrees and workspaces.

    python3 -B contract/projects/real_answers.py [a checkout, default this one]       compare
    python3 -B contract/projects/real_answers.py [a checkout] --write                 record

The sibling of contract/real_answers.py, for the routes behind shared/projects. It runs the
real node port's gate and the real dashboard routes on invented repositories, with the real
git, and keeps the answers in answers.json; projects.check.ts holds the client and the mock
to them. Not real: the signature (the phone is let in by hand) and the agent (a prompt
records the folder its turn would run in, by the bridge's own rule, and starts nothing).

It opens no port, and a connection to anywhere raises. Everything lives in one temp folder:
HOME, the projects, the bridge's state. PATH holds git and nothing else, and git reads no
configuration of this machine's.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-projects-")
home = os.path.realpath(tmp.name)
base = os.path.join(home, "work")
bin_ = os.path.join(home, "bin")
os.makedirs(base)
os.makedirs(bin_)
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL", "TZ")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
WHEN = "2026-12-25T09:00:00Z"
os.environ.update(
    HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_AUTHOR_DATE=WHEN,
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com", GIT_COMMITTER_DATE=WHEN)
os.makedirs(os.path.join(home, "state"))


def _no_network(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _no_network
socket.create_connection = socket.getaddrinfo = _no_network


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


shop = os.path.join(base, "shop")
put(os.path.join(shop, "basket.txt"), "empty\n")
put(os.path.join(shop, ".gitignore"), ".env\n.mystical/\n")
git(shop, "init", "-q")
git(shop, "add", ".")
git(shop, "commit", "-q", "-m", "start")
git(shop, "branch", "fix/rounding")
put(os.path.join(shop, ".env"), "SAMPLE=1\n")
os.makedirs(os.path.join(base, "labs", "drafts"))
sys.path.insert(0, root)
sys.dont_write_bytecode = True

# Before any of the bridge's code runs: whatever this process opens to write, makes, moves or
# removes, and every database, is in the temporary folder. The one exception is answers.json, at the end.
allowed_out = set()
WRITES = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
# Which arguments are paths, and which one holds the open folder each is named from (cleaning up does that).
MOVES = {"os.mkdir": [(0, 2)], "os.remove": [(0, 1)], "os.rmdir": [(0, 1)], "os.truncate": [(0, None)], "sqlite3.connect": [(0, None)],
         "os.rename": [(0, 2), (1, 3)], "os.link": [(0, 2), (1, 3)], "os.symlink": [(1, 2)]}


def _inside(path, itself):
    """`itself`: the call acts on the name and not on what a link there points to."""
    p = os.fsdecode(path)
    p = os.path.join(os.path.realpath(os.path.dirname(p)), os.path.basename(p)) if itself else os.path.realpath(p)
    return p == home or p.startswith(home + os.sep)


def _only_temp(event, a):
    if event == "open":
        touched = a[:1] if a[2] & WRITES or "preview_queue" in str(a[0]) or "bridge.db" in str(a[0]) else ()
    else:
        touched = [os.path.join(os.readlink(f"/proc/self/fd/{a[d]}"), os.fsdecode(a[i])) if d is not None and a[d] not in (-1, None) else a[i]
                   for i, d in MOVES.get(event, ())]
    for p in touched:
        if isinstance(p, (str, bytes, os.PathLike)) and p not in (os.devnull, ":memory:") and os.path.realpath(os.fsdecode(p)) not in allowed_out and not _inside(p, event in MOVES and event not in ("os.truncate", "sqlite3.connect")):
            os.write(2, f"refused, outside the temporary folder: {event} {p!r}\n".encode())
            os._exit(3)


sys.addaudithook(_only_temp)
from bridge import config  # noqa: E402

STATE = os.path.join(home, "state")
assert os.path.realpath(config.BRIDGE_DB) == os.path.join(STATE, "bridge.db"), config.BRIDGE_DB

from bridge import node_peer, node_trust, runner, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
CHAT = config.DASH_CHAT_ID
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
store.default_disabled_tools = lambda: []
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None
ran_in = []


def start(chat_id, prompt, image_paths, project=None, job_id=None, session_id=None, **k):
    """No agent. Where the turn would have run is what the bridge itself works out."""
    _s, cwd, _m = runner._finalize_run_context(store.get_session(session_id), project, permission_mode=None, origin="dashboard")
    ran_in.append(cwd)
    return type("Job", (), {"id": job_id, "store_session_id": session_id})()


runner.start_streaming_job = start


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
    u = urlparse(local)
    if method == "GET":
        h._get_api(u.path, parse_qs(u.query))
    else:
        h._post_api(u.path, json.loads(body or b"{}"))


log = []


def ask(name, method, sub, body=None, level="work"):
    peer["level"] = level
    box = {}
    dash._sessions_cache.clear()            # what do_POST does before every write
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: json.dumps(body).encode() if body is not None else b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub,
                **({"sent": body} if body is not None else {}), **box})
    return box.get("body")


# ── projects and folders ────────────────────────────────────────────────────
ask("the projects", "GET", "projects", None, "run")
ask("a folder", "GET", "projects?dir=%2Flabs", None, "run")
ask("a folder that isn't there", "GET", "projects?dir=%2Fnowhere", None, "run")

# ── worktrees ───────────────────────────────────────────────────────────────
ask("the worktrees at run", "GET", "git/worktrees?project=%2Fshop", None, "run")
ask("the worktrees", "GET", "git/worktrees?project=%2Fshop")
ask("the branches", "GET", "git/branches?project=%2Fshop")
ask("the worktrees of no project", "GET", "git/worktrees?project=%2Fnowhere")
ask("a worktree at run", "POST", "git/worktree", {"project": "/shop", "branch": "wt/tidy", "parent": "main", "create": True}, "run")
tidy = ask("a new worktree", "POST", "git/worktree", {"project": "/shop", "branch": "wt/tidy", "parent": "main", "create": True})["path"]
assert os.path.isfile(os.path.join(tidy, ".env")), "it carries the project's .env"
ask("a branch that is open already", "POST", "git/worktree", {"project": "/shop", "branch": "wt/tidy", "parent": "main", "create": True})
ask("the main checkout's own branch", "POST", "git/worktree", {"project": "/shop", "branch": "main", "parent": "main", "create": True})
ask("a branch that exists", "POST", "git/worktree", {"project": "/shop", "branch": "fix/rounding", "parent": "main", "create": True})
rounding = ask("a worktree on a branch that exists", "POST", "git/worktree", {"project": "/shop", "branch": "fix/rounding", "parent": "main", "create": False})["path"]
ask("a worktree with no branch", "POST", "git/worktree", {"project": "/shop", "branch": "", "parent": "main", "create": True})
ask("the worktrees, three of them", "GET", "git/worktrees?project=%2Fshop")

# ── chats in a folder ───────────────────────────────────────────────────────
there = ask("a chat in a worktree", "POST", "sessions", {"project": "/shop", "cwd": tidy}, "run")["session"]
assert there["cwd"] == tidy
main = ask("a chat in the main checkout", "POST", "sessions", {"project": "/shop"}, "run")["session"]
assert main["cwd"] == shop
ask("a chat in a worktree that isn't there", "POST", "sessions", {"project": "/shop", "cwd": tidy + "-gone"}, "run")
ask("a chat in a project that isn't there", "POST", "sessions", {"project": "/nowhere"}, "run")
ask("the project's chats", "GET", "sessions?project=%2Fshop")

# ── the state of a worktree, and taking one away ────────────────────────────
ask("a clean worktree", "GET", "git?project=%2Fshop&branch=wt%2Ftidy")
put(os.path.join(rounding, "notes.txt"), "not committed\n")
ask("a changed worktree", "GET", "git?project=%2Fshop&branch=fix%2Frounding")
gone = ask("the state of a branch with no worktree", "GET", "git?project=%2Fshop&branch=wt%2Fnowhere")
assert gone["branch"] == "main", "the desktop answers with the main checkout instead"
from bridge import git as g  # noqa: E402
was, g._porcelain = g._porcelain, lambda cwd: None
ask("a state git couldn't read", "GET", "git?project=%2Fshop&branch=wt%2Ftidy")
g._porcelain = was
ask("removing the main checkout", "POST", "git/worktree/remove", {"project": "/shop", "path": shop, "archive": True})
ask("removing a folder from elsewhere", "POST", "git/worktree/remove", {"project": "/shop", "path": "/etc", "archive": True})
store.start_turn(there["id"], "a" * 32, "work", [])
ask("removing one a turn works in", "POST", "git/worktree/remove", {"project": "/shop", "path": tidy, "archive": True})
store.finish_turn("a" * 32, "done", 0.0, 1)
put(os.path.join(tidy, ".mystical", "note.md"), "scratch\n")
ask("a prompt that names its folder", "POST", "run", {"session_id": there["id"], "project": "/shop", "prompt": "Tidy", "cwd": tidy}, "run")
ask("a worktree removed", "POST", "git/worktree/remove", {"project": "/shop", "path": tidy, "archive": True})
assert not os.path.exists(tidy)
ask("removed again", "POST", "git/worktree/remove", {"project": "/shop", "path": tidy, "archive": True})
ask("a prompt to a chat whose folder is gone", "POST", "run", {"session_id": there["id"], "project": "/shop", "prompt": "Tidy"}, "run")
ask("the same prompt, naming its folder", "POST", "run", {"session_id": there["id"], "project": "/shop", "prompt": "Tidy", "cwd": tidy}, "run")
assert ran_in == [tidy, shop], ran_in       # without its folder named, it runs in the main checkout
ask("a changed worktree removed all the same", "POST", "git/worktree/remove", {"project": "/shop", "path": rounding, "archive": True})
assert not os.path.exists(rounding), "remove is always forced: only the phone stands in front of it"
ask("the branches after", "GET", "git/branches?project=%2Fshop")

# ── new projects ────────────────────────────────────────────────────────────
ask("a new project at run", "POST", "projects/create", {"kind": "new", "name": "Garden"}, "run")
ask("a new project", "POST", "projects/create", {"kind": "new", "name": "Garden"})
ask("a new project whose name is taken", "POST", "projects/create", {"kind": "new", "name": "Garden"})
ask("a folder that is no repository", "POST", "projects/create", {"kind": "folder", "path": "labs/drafts"})
ask("the same folder, agreed to", "POST", "projects/create", {"kind": "folder", "path": "labs/drafts", "confirmed": True})
ask("a folder no device may open", "POST", "projects/create", {"kind": "folder", "path": "/"})
ask("a clone that fails", "POST", "projects/create", {"kind": "clone", "url": "https://git.example.com/sample/none.git"})
ask("a clone of no address", "POST", "projects/create", {"kind": "clone", "url": "not an address"})
ask("a place to talk", "POST", "projects/create", {"kind": "chat", "name": "Reading"})

# ── workspaces ──────────────────────────────────────────────────────────────
ask("the workspaces below admin", "GET", "workspaces")
ask("the workspaces", "GET", "workspaces", None, "admin")
one = {"id": "default", "name": "Default", "image": None}
two = {"id": "w-sample01", "name": "Client work", "image": None}
ask("a workspace added", "POST", "workspaces", {"workspaces": [one, two], "assign": {}}, "admin")
ask("a workspace with no name", "POST", "workspaces", {"workspaces": [one, {**two, "name": " "}], "assign": {}}, "admin")
ask("the desktop opens on another", "POST", "workspaces/prefs", {"last": "w-sample01"}, "admin")
ask("the desktop opens on one that isn't there", "POST", "workspaces/prefs", {"last": "w-nowhere1"}, "admin")
ask("opening on another below admin", "POST", "workspaces/prefs", {"last": "default"})
ask("the workspaces, two of them", "GET", "workspaces", None, "admin")
ask("a route nobody has", "GET", "git/no-such-route")

# ── a place to talk: a project that is no repository ────────────────────────
from bridge import newproject  # noqa: E402

TALK = "/.mystical-chats/general-chat"
newproject.ensure_general()                    # what the bridge does when it starts
assert not os.path.exists(os.path.join(base, TALK[1:], ".git"))
ask("a repository of the same name", "POST", "projects/create", {"kind": "new", "name": newproject.GENERAL})
ask("the projects, with places to talk", "GET", "projects", None, "run")
ask("the worktrees of a place to talk", "GET", "git/worktrees?project=%2F.mystical-chats%2Fgeneral-chat")
ask("the branches of a place to talk", "GET", "git/branches?project=%2F.mystical-chats%2Fgeneral-chat")
ask("a worktree of a place to talk", "POST", "git/worktree", {"project": TALK, "branch": "wt/say-hello", "parent": "", "create": True})
talk = ask("a chat in a place to talk", "POST", "sessions", {"project": TALK}, "run")["session"]
assert talk["cwd"] == os.path.join(base, TALK[1:])
ran_in.clear()
ask("its first prompt", "POST", "run", {"session_id": talk["id"], "project": TALK, "prompt": "Say hello"}, "run")
assert ran_in == [talk["cwd"]], ran_in
ask("that chat, opened again", "GET", f"sessions/{talk['id']}?tail=1")
ask("a chat in a place to talk that isn't there", "POST", "sessions", {"project": "/.mystical-chats/nowhere"}, "run")
ask("a chat outside the projects folder", "POST", "sessions", {"project": "/.mystical-chats/../../.."}, "run")
assert not os.path.exists(os.path.join(base, ".mystical-chats", "nowhere")), "nothing is made for a folder that isn't there"

# ── where a prompt runs when its folder changes ─────────────────────────────
from bridge import queue_manager, relevance  # noqa: E402

QUEUE = os.path.join(STATE, "preview_queue.json")
assert os.path.realpath(queue_manager.get()._path) == QUEUE and not os.path.exists(QUEUE), queue_manager.get()._path

ran = {}
answered, log = log, []          # these are kept as folders, not as answers


def tree(branch):
    path = os.path.join(base, ".worktrees", "shop", branch)
    git(shop, "worktree", "add", "-q", "-b", branch, path)
    ask("", "POST", "sessions", {"project": "/shop", "cwd": path}, "run")
    return path, log[-1]["body"]["session"]["id"]


def gone(path):
    git(shop, "worktree", "remove", "--force", path)


def after(name, do, status=200):
    ran_in.clear()
    do()
    assert not log or log[-1]["status"] == status, log[-1]
    ran[name] = ["the main checkout" if p == shop else "its own folder" if p and p.startswith(os.path.join(base, ".worktrees")) else p for p in ran_in]


def send(sid, cwd=None):
    ask("", "POST", "run", {"session_id": sid, "project": "/shop", "prompt": "Tidy", **({"cwd": cwd} if cwd else {})}, "run")


def q(op, sid, **more):
    ask("", "POST", f"queue/{op}", {"session_id": sid, **more}, "admin")
    return log[-1]["body"]


at, sid = tree("a")
ask("", "GET", f"sessions/{sid}?tail=1")
assert log[-1]["status"] == 200 and log[-1]["body"]["session"]["cwd"] == at and not log[-1]["body"]["session"].get("node")
ask("", "GET", f"sessions/{sid}?tail=1", None, "run")
assert log[-1]["status"] == 403
after("a prompt that names its folder", lambda: send(sid, at))
gate = relevance.gate
relevance.gate = lambda *a, **k: gone(at)      # the folder goes while the desktop's own check runs, after its 410
after("a prompt that names its folder, removed during the relevance check", lambda: send(sid, at))
relevance.gate = gate
after("a prompt that names its folder, gone before", lambda: send(sid, at), 410)
at, sid = tree("b")
store.set_cwd(sid, shop)                       # as a move at the desktop does
after("a prompt that names its old folder, the chat moved to the main one", lambda: send(sid, at))
store.set_cwd(sid, at)
git(at, "checkout", "-q", "-b", "other")
after("a prompt that names its folder, on another branch now", lambda: send(sid, at))
gone(at)
os.makedirs(at)
after("a prompt that names its folder, a plain folder now", lambda: send(sid, at))
os.rmdir(at)
after("queue/enqueue, the folder gone", lambda: q("enqueue", sid, text="Tidy", project="/shop"))
queue_manager.cancel(sid, queue_manager.snapshot(sid)["items"][0]["id"])
after("queue/retry, the folder gone", lambda: q("retry", sid, item_id=queue_manager.snapshot(sid)["items"][0]["id"]))
at, sid = tree("c")
q("pause", sid)
item = q("enqueue", sid, text="Tidy", project="/shop")["item_id"]
gone(at)
after("queue/resume, queued while the folder was there", lambda: q("resume", sid))
at, sid = tree("d")
q("pause", sid)
item = q("enqueue", sid, text="Tidy", project="/shop")["item_id"]
gone(at)
for other in [k for k in queue_manager.get()._q if k != sid]:
    queue_manager.get()._q[other]["items"].clear()
queue_manager.get()._save()
queue_manager._instance = None                 # the bridge starts again and reads its file
assert os.path.realpath(queue_manager.get()._path) == QUEUE and os.path.exists(QUEUE)
queue_manager.get()._q[sid]["paused"] = False
after("a restart, queued while the folder was there", queue_manager.get().kick)
_, free = tree("e")
ask("", "POST", "sessions", {"project": "/shop"}, "run")
main_chat = log[-1]["body"]["session"]["id"]
q("pause", main_chat)
item = q("enqueue", main_chat, text="Tidy", project="/shop")["item_id"]
after("queue/move to a chat whose folder is gone", lambda: q("move", main_chat, item_id=item, to=sid) if queue_manager.get()._q[sid]["items"].clear() is None else None)
after("queue/enqueue in the main checkout", lambda: (q("resume", main_chat), q("enqueue", main_chat, text="Tidy", project="/shop")))
log = answered

# ── fixed ids, times and folders ────────────────────────────────────────────
ids: dict = {PHONE: PHONE}
TIMES = {"at", "now", "created", "updated", "started", "asked", "fetched_at"}


def plain(x, key=""):
    if isinstance(x, dict):
        return {plain(k): plain(v, k) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v, key) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool) and key in TIMES and x > 1e9:
        return 1798189200
    if isinstance(x, str):
        x = x.replace(base, "/home/you/work").replace(home, "/home/you")
        x = re.sub(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", lambda m: ids.setdefault(m[0], f"{len(ids):032x}"), x)
        # git's own version decides its words, so a clone that failed keeps only the bridge's.
        return re.sub(r"(git clone failed:).*", r"\1 (git's words)", x)
    return x


got = [plain(e) for e in log]
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    allowed_out.add(os.path.realpath(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/projects/real_answers.py from the bridge\'s own handlers. Do not edit.",\n"answers": [\n')
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + '\n],\n"ran": ' + json.dumps(ran, indent=1) + "\n}\n")
    print(f"wrote {len(got)} answers from {root}")
else:
    with open(file, encoding="utf-8") as f:
        kept = json.load(f)
    want = kept["answers"]
    assert kept.get("ran") == ran, f"prompts run elsewhere than recorded: {ran}"
    off = [a["name"] for a, b in zip(want, json.loads(json.dumps(got))) if a != b]
    assert not off and len(want) == len(got), f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are what {root} says")
print("isolated: database and queue file resolved to <temp>/state, and this process wrote nowhere else")
sys.stdout.flush()
tmp.cleanup()    # its own temp folder, which _exit would leave
os._exit(0)      # the bridge's own threads would hold the process
