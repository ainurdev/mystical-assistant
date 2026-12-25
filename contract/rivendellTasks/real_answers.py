"""What the bridge's own handlers answer a phone about Rivendell tasks, and what each answer makes them ask Rivendell.

    python3 -B contract/rivendellTasks/real_answers.py [a checkout of 89bc66d1]            compare
    python3 -B contract/rivendellTasks/real_answers.py [a checkout of 89bc66d1] --write    record

`answers.json` holds requests in order, through the real node port's gate and the real dashboard routes.
`asked` is what went to Rivendell for each: that is the proof that the list reaches past a project no board
links, and that the branch's task doesn't. rivendellTasks.check.ts plays the same against the mock.

Not real: Rivendell, which is the few made-up answers below; the signature (the phone is let in by hand);
the clock. No connection is possible, no agent exists, the only process it can start is git, in repositories
it made (`gh` is refused, so an issue comes back without its words), and everything lives in one temporary
folder with an empty HOME. No real setting, token, chat or task is read.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root = os.path.abspath(args[0]) if args else os.path.dirname(os.path.dirname(here))
tmp = tempfile.TemporaryDirectory(prefix="mystical-rivendell-tasks-")
home = os.path.realpath(tmp.name)
base, bin_ = os.path.join(home, "work"), os.path.join(home, "bin")
for d in (base, bin_, os.path.join(home, "state")):
    os.makedirs(d)
os.symlink(shutil.which("git"), os.path.join(bin_, "git"))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
WHEN = "2026-12-20T09:00:00Z"
os.environ.update(
    TZ="UTC", HOME=home, PATH=bin_, TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), ACCOUNTS_DIR=os.path.join(home, "accounts"),
    CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:TESTTOKEN", ALLOWED_CHAT_IDS="555", DASH_TOKEN="test", MCP_SERVERS="",
    EXPLAIN_COMMANDS_ENABLE="0", MYSTICAL_UX_DIR=os.path.join(home, "ux"),
    GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="none",
    GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="init.defaultBranch", GIT_CONFIG_VALUE_0="main",
    GIT_AUTHOR_NAME="Sample", GIT_AUTHOR_EMAIL="sample@example.com", GIT_AUTHOR_DATE=WHEN,
    GIT_COMMITTER_NAME="Sample", GIT_COMMITTER_EMAIL="sample@example.com", GIT_COMMITTER_DATE=WHEN)
time.tzset()
clock = [1798189200.0]                      # 25 December 2026, 09:00 UTC
time.time = lambda: clock[0]


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
_popen = subprocess.Popen


class _GitOnly(_popen):
    def __init__(self, cmd, *a, **k):
        if not isinstance(cmd, (list, tuple)) or os.path.basename(str(cmd[0])) != "git":
            raise FileNotFoundError("this check starts nothing but git")
        super().__init__(cmd, *a, **k)


subprocess.Popen = _GitOnly
sys.path.insert(0, root)
sys.dont_write_bytecode = True

from bridge import config, integrations, node_peer, node_trust, rivendell, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None

# ── A made-up Rivendell ──────────────────────────────────────────────────────
RV = "https://rivendell.example"


def task(n, name, key, board, **more):
    return {"id": f"t-{n}", "key": key, "name": name, "htmlUrl": f"https://board.example/tasks/{n}", "url": f"{RV}/projects/p-shop/board?task={n}",
            "projectName": board, "column": None, "dueDate": None, "priority": None, "assignees": [], "mine": False, "implementation": None, **more}


SHOP = {"projects": [{"id": "p-shop", "name": "Sample shop", "url": f"{RV}/projects/p-shop"}], "tasks": [
    task(12, "Let a basket hold ten things", "SHOP-12", "Shop board", column="In progress", dueDate="20261224", priority="high", mine=True, assignees=[{"id": "u1", "name": "Robin"}]),
    task(13, "Say when a voucher has run out", "SHOP-13", "Shop board", column="Backlog", mine=True),
    task(14, "Round the totals", None, "Shop board", implementation={"id": "r-1", "status": "COMPLETED", "createdAt": WHEN, "completedAt": WHEN})]}
BANK = {"projects": [{"id": "p-bank", "name": "Somebody else's bank", "url": f"{RV}/projects/p-bank"}],
        "tasks": [task(90, "A task of another project", "BANK-1", "Bank board", mine=True)]}
REPOS = {"sample/shop": SHOP, "other/bank": BANK}
DETAILS = {
    "t-12": {"description": "A basket stops at nine.\n\nMake it ten.", "tasklistName": "Basket", "createdBy": {"name": "Robin"}, "createdAt": WHEN, "estimateMinutes": 90, "tags": [{"name": "till", "color": "#abc"}]},
    "t-13": {"description": "The spec stays in https://github.com/sample/shop/issues/43", "tasklistName": "Vouchers"},
    "t-14": {"description": "See https://github.com/other/bank/issues/7", "tasklistName": None}}
asked, down = [], [None]


def api(path, payload=None, *_a, **_k):
    asked.append(path if payload is None else f"{path} {json.dumps(payload.get('params') or payload, sort_keys=True)}")
    if down[0]:
        raise OSError(down[0])
    if path.startswith("/plugin/tasks?repository="):
        return json.loads(json.dumps(REPOS.get(path.split("=", 1)[1], {"projects": [], "tasks": []})))
    if path == "/plugin/projects":
        return [{"id": "p-shop", "repositories": ["sample/shop"]}, {"id": "p-bank", "repositories": ["other/bank"]}]
    if path == "/mcp":
        name, given = payload["params"]["name"], payload["params"]["arguments"]
        if name == "get_task":
            got = DETAILS.get(given["taskId"])
            return {"result": {"isError": got is None, "content": [{"text": json.dumps(got) if got else "Task not found."}]}}
        if name == "get_todolist":
            return {"result": {"content": [{"text": json.dumps({"generatedAt": WHEN, "progress": {"total": 2, "done": 0}, "items": [
                {"id": "i1", "title": "Vouchers first", "priority": "high", "done": False, "links": [{"type": "TASK", "id": "t-13", "label": "SHOP-13", "url": None}]},
                {"id": "i2", "title": "A crash at the till", "priority": "low", "done": False, "links": [{"type": "SENTRY_ISSUE", "id": "s1", "label": "TILL-1", "url": "https://errors.example/1"}]}]})}]}}
    raise AssertionError(f"nothing here may ask {path}")


worker = rivendell.Worker({"id": "c-work", "name": "Work", "url": RV, "token": "made-up", "enabled": True})
worker._api, worker.status = api, "connected"

shop, tree = os.path.join(base, "shop"), os.path.join(base, ".worktrees", "shop", "feat-SHOP-12-basket")


def git(at, *a):
    subprocess.run(["git", "-C", at, *a], check=True, capture_output=True)


for name, remote in (("shop", "sample/shop"), ("notes", "sample/notes"), ("plain", None)):
    d = os.path.join(base, name)
    os.makedirs(d)
    with open(os.path.join(d, "README.md"), "w", encoding="utf-8") as f:
        f.write(f"# {name}\n")
    git(d, "init", "-q")
    git(d, "add", ".")
    git(d, "commit", "-q", "-m", "start")
    if remote:
        git(d, "remote", "add", "origin", f"git@github.com:{remote}.git")
git(shop, "worktree", "add", "-q", "-b", "feat/SHOP-12-basket", tree)

MAIN, WORK, NOTES, PLAIN, LOST = (f"7a5c{n:x}".ljust(32, "0") for n in (1, 2, 3, 4, 9))
for sid, title, project, cwd in ((MAIN, "Plan the basket", "/shop", shop), (WORK, "Bigger baskets", "/shop", tree),
                                 (NOTES, "Sort the notes", "/notes", os.path.join(base, "notes")), (PLAIN, "No remote", "/plain", os.path.join(base, "plain"))):
    with store._connect() as c:
        row = {"id": sid, "chat_id": config.DASH_CHAT_ID, "project": project, "title": title, "origin": "dashboard",
               "created": clock[0], "updated": clock[0], "archived": 0, "cwd": cwd}
        c.execute(f"INSERT INTO sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE}, box)
    u = urlparse(local)
    assert method == "GET", "this phone only reads"
    h._get_api(u.path, parse_qs(u.query))


log = []


def ask(name, sub, level="admin"):
    peer["level"] = level
    clock[0] += 1
    box = {}
    asked.clear()
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: b""
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle("GET")
    if sub.startswith("sessions/") and box.get("status") == 200:
        s = box["body"]["session"]
        box["body"] = {"session": {k: s.get(k) for k in ("id", "title", "project", "origin", "node", "cwd")}}
    if isinstance(box.get("body"), dict):       # a commit's name isn't the same across versions of git
        for w in box["body"].get("worktrees", []):
            w["head"] = "0" * 10
    log.append({"name": name, "level": level, "path": "/node/api/" + sub, "asked": list(asked), **box})


LIST, STATE = "rivendell/tasks?project=", "rivendell/taskstate?project=%2Fshop&branch="
DETAIL, TODO = "rivendell/task?instance_id=c-work&task_id=", "rivendell/todolist?instance_id=c-work&project_id=p-shop"
rivendell._workers.clear()
here_now = [False]
integrations.installed = lambda pid: here_now[0]      # Settings, Integrations: the real switch would start the connections
ask("the list with the Rivendell integration off", LIST + "%2Fshop")
here_now[0] = True
ask("the list with no connection on", LIST + "%2Fshop")
rivendell._workers["c-work"] = worker
for lv in ("run", "work"):
    for name, sub in (("the list", LIST + "%2Fshop"), ("the branch's task", STATE + "main"), ("a task", DETAIL + "t-12"), ("the todolist", TODO)):
        ask(f"{name} at {lv}", sub, lv)
ask("the branch's task", STATE + "feat%2FSHOP-12-basket")
ask("the task of a branch without one", STATE + "main")
ask("the branch's task where nothing is linked", "rivendell/taskstate?project=%2Fnotes&branch=main")
ask("the list", LIST + "%2Fshop")
ask("the list where nothing is linked", LIST + "%2Fnotes")
ask("the list without a remote", LIST + "%2Fplain")
ask("the list of a project that isn't there", LIST + "%2Fgone")
ask("a task", DETAIL + "t-12")
ask("a task with its spec in this repository", DETAIL + "t-13")
ask("a task with its spec elsewhere", DETAIL + "t-14")
ask("a task that isn't there", DETAIL + "t-99")
ask("a task of a connection that is off", "rivendell/task?instance_id=c-gone&task_id=t-12")
ask("the todolist", TODO)
down[0] = "made-up silence"
ask("the list, last known", LIST + "%2Fshop")
ask("a task, with Rivendell away", DETAIL + "t-12")
worker._last_tasks.clear()
ask("the list, with Rivendell away", LIST + "%2Fshop")
worker.status, worker.status_detail = "auth_error", "HTTP 401"
ask("the list, with the token refused", LIST + "%2Fshop")

# Two connections that use the same id and key for different tasks, then a link that goes away.
CLUB = {"projects": [{"id": "p-club", "name": "Book club", "url": f"{RV}/projects/p-club"}], "tasks": [task(12, "Buy more chairs", "SHOP-12", "Club board")]}


def club_api(path, payload=None, *_a, **_k):
    asked.append(path if payload is None else f"{path} {json.dumps(payload.get('params') or payload, sort_keys=True)}")
    if path == "/mcp" and payload["params"]["name"] == "get_task":
        return {"result": {"content": [{"text": json.dumps({"description": "Six of them."})}]}}
    assert path == "/plugin/tasks?repository=sample/shop", path
    return json.loads(json.dumps(CLUB))


down[0], worker.status, worker.status_detail = None, "connected", ""
club = rivendell.Worker({"id": "c-club", "name": "Club", "url": RV, "token": "made-up", "enabled": True})
club._api, club.status = club_api, "connected"
rivendell._workers["c-club"] = club
ask("the list of two connections", LIST + "%2Fshop")
ask("the branch's task, with two connections", STATE + "feat%2FSHOP-12-basket")
ask("a task of the other connection", "rivendell/task?instance_id=c-club&task_id=t-12")
del rivendell._workers["c-club"]
REPOS["sample/shop"] = {"projects": [], "tasks": []}
ask("the list after its link went away", LIST + "%2Fshop")
ask("the branch's task after the link went away", STATE + "feat%2FSHOP-12-basket")
for name, chat in (("a chat", MAIN), ("a chat in a worktree", WORK), ("a chat that isn't there", LOST)):
    ask(name, f"sessions/{chat}?tail=1")
ask("the checkouts", "git/worktrees?project=%2Fshop")

text = "[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in log) + "\n]\n"
text = text.replace(home, "/home/you")
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write(text)
else:
    with open(file, encoding="utf-8") as f:
        assert f.read() == text, "other than recorded"
print(f"{'wrote' if '--write' in sys.argv else 'ok:'} {len(log)} entries from {os.path.basename(root)}")
sys.stdout.flush()
tmp.cleanup()
os._exit(0)      # the bridge's own threads would hold the process
