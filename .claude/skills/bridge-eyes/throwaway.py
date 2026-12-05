"""A throwaway dashboard to look at: the real bridge code on a port of its own,
with every bit of state (HOME too) in a fresh temp dir and seeded data.

    python3 .claude/skills/bridge-eyes/throwaway.py start [--dist DIR] [--port 8798]
    python3 .claude/skills/bridge-eyes/throwaway.py stop  [--port 8798]
    python3 .claude/skills/bridge-eyes/throwaway.py status [--port 8798]

`start` prints the URL, the temp dir, and the ids it seeded as JSON, then
returns: the server runs detached, its pid in <dir>/serve.pid, its log in
<dir>/serve.log. `stop` kills that pid and nothing else. Never `pkill -f` a
pattern instead: it matches your own shell's command line and kills it.

Why a launcher rather than starting the bridge by hand: the bridge freezes its
settings at import (bridge/config.py), so the env has to be clean *before* the
first import, or it reads the real ~/.bridge_state, accounts and allow-list.
The server runs under `env -i` with only PATH, and HOME inside the temp dir, so
the user's gitconfig doesn't leak in either.

Seeded, with experimental features on (helpers need them): seven sessions across four projects (one pinned pair of tabs, one old
enough to fall off the list), a helper under the first, and a git project
`/demo` with a commit, an untracked file, a .gitignored build/, a dependency
folder (node_modules/leftpad) and a hidden folder (.github): enough for the
FILES and GIT panels and the tab strip to have something real on them.
"""

import argparse
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
CHAT = 555


def _registry(port: int) -> str:
    """Where `stop` finds a launcher's dir: one file per port, in the real tmp."""
    return os.path.join(tempfile.gettempdir(), f"bridge-eyes-{port}.json")


def start(dist: str | None, port: int) -> None:
    reg = _registry(port)
    if os.path.exists(reg) and _alive(json.load(open(reg))["pid"]):
        sys.exit(
            f"one is already running on {port}; stop it first (stop --port {port})"
        )
    root = tempfile.mkdtemp(prefix="bridge-eyes-")
    dist = (
        os.path.abspath(dist)
        if dist
        else os.path.join(REPO, "bridge", "dashboard", "web", "dist")
    )
    log = open(os.path.join(root, "serve.log"), "w")
    p = subprocess.Popen(
        [sys.executable, os.path.abspath(__file__), "serve", root, dist, str(port)],
        env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")},
        stdout=log,
        stderr=subprocess.STDOUT,
        cwd=root,
        start_new_session=True,
    )
    open(os.path.join(root, "serve.pid"), "w").write(str(p.pid))
    url = f"http://127.0.0.1:{port}/?skipboot=1"
    for _ in range(100):
        if p.poll() is not None:
            sys.exit(f"it exited; see {root}/serve.log")
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1)
            break
        except OSError:
            time.sleep(0.2)
    else:
        os.killpg(p.pid, signal.SIGTERM)
        sys.exit(f"nothing answered on {port} in 20s; see {root}/serve.log")
    info = {
        "url": url,
        "dir": root,
        "pid": p.pid,
        "port": port,
        "dist": dist,
        **json.load(open(os.path.join(root, "seed.json"))),
    }
    json.dump(info, open(reg, "w"))
    print(json.dumps(info, indent=1))


def stop(port: int) -> None:
    reg = _registry(port)
    if not os.path.exists(reg):
        sys.exit(f"nothing started on {port} by this launcher")
    info = json.load(open(reg))
    if _alive(info["pid"]):
        os.killpg(
            info["pid"], signal.SIGTERM
        )  # its own session: only the server and its children
        for _ in range(50):
            if not _alive(info["pid"]):
                break
            time.sleep(0.1)
    os.remove(reg)
    print(f"stopped {info['pid']}; its state stays in {info['dir']}")


def status(port: int) -> None:
    reg = _registry(port)
    info = json.load(open(reg)) if os.path.exists(reg) else None
    print(
        json.dumps(
            {**info, "alive": _alive(info["pid"])} if info else {"running": False},
            indent=1,
        )
    )


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    try:  # a zombie answers kill 0 too
        return open(f"/proc/{pid}/stat").read().split(")")[-1].split()[0] != "Z"
    except OSError:
        return True


def _git(cwd: str, *args: str) -> None:
    subprocess.run(["git", "-C", cwd, *args], check=True, capture_output=True)


def serve(root: str, dist: str, port: str) -> None:
    """The child: set the env, then import the bridge (config reads it at import)."""
    for d in ("home", "state", "base", "ux", "accounts"):
        os.makedirs(f"{root}/{d}", exist_ok=True)
    os.environ.update(
        {
            "HOME": f"{root}/home",
            "BRIDGE_DB": f"{root}/state/bridge.db",
            "BASE_PATH": f"{root}/base",
            "DASH_PORT": port,
            "DASH_TOKEN": "",
            "TELEGRAM_BOT_TOKEN": "",
            "ALLOWED_CHAT_IDS": str(CHAT),
            "DASH_CHAT_ID": str(CHAT),
            "ACCOUNTS_DIR": f"{root}/accounts",
            "MYSTICAL_UX_DIR": f"{root}/ux",
            "CLAUDE_BIN": f"{root}/no-claude",
            "MCP_SERVERS": "",
            "TICKET_RUNS": "0",
            "GIT_AUTHOR_NAME": "Demo",
            "GIT_AUTHOR_EMAIL": "demo@example.invalid",
            "GIT_COMMITTER_NAME": "Demo",
            "GIT_COMMITTER_EMAIL": "demo@example.invalid",
        }
    )
    sys.path.insert(0, REPO)
    import sqlite3
    from bridge import config, experimental, store, tabs

    experimental.set_enabled(True)  # helpers and the agent tree show only with it on
    from bridge import usagesharing

    usagesharing.set_answer(False)  # answered, so its prompt doesn't cover every screenshot

    store.init()
    # title, project, model, permission mode, days old (60 = past the list's 30 days)
    seed = [
        ("Working: tabs in the main area", "/demo", "claude-opus-5-5", "plan", 0),
        ("Needs you: run on other devices", "/demo", "claude-fable-5-2", "default", 0),
        ("Waiting on another session", "/apex", "claude-sonnet-5-5", "dontAsk", 0),
        (
            "Parked until the limit resets",
            "/rivendell",
            "claude-opus-5-5",
            "acceptEdits",
            0,
        ),
        ("Done, not opened yet", "/apex", "claude-sonnet-5-5", "auto", 0),
        (
            "Idle: nothing going on",
            "/rivendell",
            "claude-opus-5-5",
            "bypassPermissions",
            0,
        ),
        (
            "Old session far down history",
            "/a-very-long-project-name-that-cuts",
            "claude-opus-5-5",
            "plan",
            60,
        ),
    ]
    ids = []
    for title, proj, model, mode, age in seed:
        os.makedirs(config.BASE_PATH + proj, exist_ok=True)
        s = store.create_session(CHAT, proj, cwd=config.BASE_PATH + proj)
        store.rename(s["id"], title)
        with sqlite3.connect(config.BRIDGE_DB) as c:
            c.execute(
                "UPDATE sessions SET model=?, permission_mode=?, updated=? WHERE id=?",
                (model, mode, time.time() - age * 86400, s["id"]),
            )
        ids.append(s["id"])
    helper = store.create_member(
        store.get_session(ids[0]),
        name="reviewer",
        cwd=config.BASE_PATH + "/demo",
        profile_id=None,
        permission_mode="plan",
        member={"name": "reviewer"},
    )
    tabs.save(0, [{"session": i, "pinned": n < 2} for n, i in enumerate(ids)], CHAT)
    demo = config.BASE_PATH + "/demo"
    files = {
        "README.md": "# demo\n\nA project to look at.\n",
        "src/app.ts": "export function leftpad(s: string, n: number) {\n  return s.padStart(n);\n}\n",
        "src/main.py": "def main():\n    print('leftpad')\n",
        ".gitignore": "build/\nnode_modules/\n",
        ".github/workflows/ci.yml": "on: push  # leftpad\n",
        "build/out.js": "leftpad();\n",
        "node_modules/leftpad/index.js": "module.exports = function leftpad() {}\n",
    }
    for rel, text in files.items():
        os.makedirs(os.path.dirname(os.path.join(demo, rel)), exist_ok=True)
        open(os.path.join(demo, rel), "w").write(text)
    _git(demo, "init", "-q", "-b", "main")
    _git(demo, "add", "README.md", "src", ".gitignore", ".github")
    _git(demo, "commit", "-q", "-m", "First commit")
    open(os.path.join(demo, "notes.txt"), "w").write("untracked leftpad notes\n")
    json.dump(
        {"sessions": ids, "helper": helper["id"], "demo": demo},
        open(os.path.join(root, "seed.json"), "w"),
    )
    from bridge.dashboard import server as dash

    dash.WEB_DIR = dist
    dash.start()
    print("serving on", config.DASH_PORT, flush=True)
    while True:
        time.sleep(3600)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        serve(*sys.argv[2:5])
        sys.exit()
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("cmd", choices=("start", "stop", "status"))
    ap.add_argument(
        "--dist",
        help="a dashboard web build to serve (default: bridge/dashboard/web/dist)",
    )
    ap.add_argument("--port", type=int, default=8798)
    a = ap.parse_args()
    if a.port in (8787, 8790, 8791):
        sys.exit("that's a live bridge port")
    {
        "start": lambda: start(a.dist, a.port),
        "stop": lambda: stop(a.port),
        "status": lambda: status(a.port),
    }[a.cmd]()
