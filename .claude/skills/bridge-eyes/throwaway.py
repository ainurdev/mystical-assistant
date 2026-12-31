"""A throwaway dashboard to look at: the real bridge code on a port of its own,
with every bit of state (HOME too) in a fresh temp dir and seeded data.

    python3 .claude/skills/bridge-eyes/throwaway.py start [--dist DIR] [--port 8798]
    python3 .claude/skills/bridge-eyes/throwaway.py stop  [--port 8798]
    python3 .claude/skills/bridge-eyes/throwaway.py status [--port 8798]

Two machines paired (nodes, bridge/node_*.py), both on loopback:

    python3 .claude/skills/bridge-eyes/throwaway.py start --port 8797 --node 8796
    python3 .claude/skills/bridge-eyes/throwaway.py start --port 8798 --pair-with 8797

The first is "homelab", a node with its own seed (a project only it has, /demo
too, its own workspaces, chats from an automation, Rivendell and a terminal),
its node port on 8796 open to loopback only (the real check refuses loopback,
so the throwaway swaps it for one that takes only loopback) and no mDNS. The
second pairs with it at start, so it is that node's admin device, as the
user's second laptop is.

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


def start(dist: str | None, port: int, node: int = 0, pair_with: int = 0) -> None:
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
        [sys.executable, os.path.abspath(__file__), "serve", root, dist, str(port),
         str(node), _pair_info(pair_with)],
        # ELEVENLABS_API: a stand-in for voice input (tests/fake_elevenlabs.py), never the real one.
        env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"),
             "ELEVENLABS_API": os.environ.get("ELEVENLABS_API", "http://127.0.0.1:9")},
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


def _pair_info(web_port: int) -> str:
    """The node started on `web_port` by this launcher: its node port and code."""
    if not web_port:
        return ""
    reg = _registry(web_port)
    if not os.path.exists(reg):
        sys.exit(f"no throwaway node on {web_port}: start it first with --node")
    info = json.load(open(reg))
    if not info.get("node"):
        sys.exit(f"the throwaway on {web_port} isn't a node (start it with --node)")
    return json.dumps(info["node"])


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


def serve(root: str, dist: str, port: str, node: str = "0", pair: str = "") -> None:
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
    if int(node or 0):
        info = _seed_node(root, int(node))
        _serve_dash(dist, info)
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
    _git(demo, "remote", "add", "origin", "https://github.com/demo-org/demo.git")
    open(os.path.join(demo, "notes.txt"), "w").write("untracked leftpad notes\n")
    info = {"sessions": ids, "helper": helper["id"], "demo": demo}
    if pair:
        info["paired"] = _pair(json.loads(pair))
    _serve_dash(dist, info)


def _loopback_only() -> None:
    """The node port's source check refuses loopback, always (bridge/node_trust.py);
    two throwaways on one machine talk over it. This process only: loopback is
    taken and nothing else is, and no mDNS goes out on the LAN."""
    from bridge import node_discovery, node_trust

    node_trust.classify = lambda addr: (
        "lan" if str(addr).removeprefix("::ffff:") in ("127.0.0.1", "::1") else "public"
    )

    class _Quiet:
        def start(self):
            return True

        def stop(self):
            pass

    node_discovery.Announcer = _Quiet


def _pair(node: dict) -> dict:
    """Pair this hub with the throwaway node (as Settings ▸ Nodes ▸ PAIR does)."""
    from bridge import node_client

    _loopback_only()
    return node_client.pair("127.0.0.1", int(node["port"]), node["code"], "lan")


def _seed_node(root: str, node_port: int) -> dict:
    """A second machine: "homelab", with chats and projects of its own."""
    import sqlite3

    from bridge import config, node_peer, node_trust, store, workspaces

    _loopback_only()
    node_trust.set_name("homelab")
    node_trust.set_access({"port": node_port})
    code = node_trust.open_pairing("lan", manage=True)["code"]
    # title, project, origin, days old; None = a chat never titled
    seed = [
        ("Nightly backup check", "/homelab-only", "automation", 0),
        ("Fix the router config", "/homelab-only", "dashboard", 0),
        ("Meeting brief: Monday sync", "/.bridge_uploads/meetings", "rivendell:prod", 0),
        ("Demo, carried on at home", "/demo", "dashboard", 0),
        ("Media server notes", "/media-server", "api:api", 0),
        (None, "/media-server", "dashboard", 0),
        # The two a real machine lists by labels rather than project paths: a terminal
        # chat in its home ("~", outside its projects root) and a job in the root ("/").
        ("Tidy the dotfiles", "~", "terminal", 0),
        ("Weekly digest", "/", "rivendell:prod", 0),
    ]
    ids = []
    for title, proj, origin, age in seed:
        cwd = os.path.expanduser(proj) if proj.startswith("~") else config.BASE_PATH + proj
        os.makedirs(cwd, exist_ok=True)
        s = store.create_session(CHAT, proj, origin=origin, cwd=cwd)
        if title:
            store.rename(s["id"], title)
            turn = s["id"][:8] + "t1"
            store.start_turn(s["id"], turn, f"{title}: go", [], model="claude-opus-5-5")
            store.append_event(s["id"], turn, {"type": "text", "text": f"Done on homelab: {title}."})
            store.append_event(s["id"], turn, {"type": "result", "result": "ok"})
            store.finish_turn(turn, "done", 0.01, 3)
            with sqlite3.connect(config.BRIDGE_DB) as c:
                c.execute("UPDATE sessions SET title=? WHERE id=?", (title, s["id"]))
        ids.append(s["id"])
    for proj, files in {
        "/homelab-only": {"README.md": "# homelab only\n", "router.conf": "wan=dhcp\n"},
        "/media-server": {"README.md": "# media server\n"},
        "/demo": {"README.md": "# demo (homelab's copy)\n", "home.txt": "only on homelab\n"},
    }.items():
        d = config.BASE_PATH + proj
        for rel, text in files.items():
            open(os.path.join(d, rel), "w").write(text)
        _git(d, "init", "-q", "-b", "main")
        _git(d, "add", ".")
        _git(d, "commit", "-q", "-m", f"First commit on homelab{proj}")
    _git(config.BASE_PATH + "/demo", "remote", "add", "origin",
         "https://github.com/demo-org/demo.git")
    ids.append(_seed_showcase())
    workspaces.save(
        [{"id": "default", "name": "Default"}, {"id": "w-home", "name": "Home"}],
        {"/homelab-only": "w-home", "/media-server": "w-home"},
    )
    node_peer.start()
    return {"sessions": ids, "node": {"port": node_port, "code": code,
                                      "id": node_trust.node_id(), "name": "homelab"}}


def _png(w: int, h: int, rgb: "tuple[int, int, int]") -> bytes:
    """A flat-colour PNG, stdlib only."""
    import struct
    import zlib

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def _seed_showcase() -> str:
    """A homelab chat with what a turn shows besides words: a picture it showed you
    (show_image), a screenshot a tool took, a chart (show_data), and file names inside
    its project, outside it, and a picture named in prose. What a chat on another machine
    has to draw through that machine."""
    import sqlite3

    from bridge import config, data_views, store

    proj = "/homelab-only"
    s = store.create_session(CHAT, proj, origin="dashboard", cwd=config.BASE_PATH + proj)
    turn = s["id"][:8] + "t1"
    up = os.path.join(config.UPLOAD_DIR, turn)
    os.makedirs(up, exist_ok=True)
    shown, shot = os.path.join(up, "router-ui.png"), os.path.join(up, "shot1.png")
    open(shown, "wb").write(_png(320, 180, (20, 160, 150)))
    open(shot, "wb").write(_png(320, 180, (160, 60, 40)))
    os.makedirs(config.BASE_PATH + proj + "/docs", exist_ok=True)
    open(config.BASE_PATH + proj + "/docs/diagram.png", "wb").write(_png(200, 120, (60, 60, 180)))
    chart, _ = data_views.build({"view": "chart", "kind": "bar", "title": "Router uptime by week",
                                 "x": "week", "series": [{"key": "up", "label": "Uptime %"}],
                                 "rows": [{"week": "W1", "up": 99.1}, {"week": "W2", "up": 97.4},
                                          {"week": "W3", "up": 99.9}]})
    store.start_turn(s["id"], turn, "Show me the router", [], model="claude-opus-5-5")
    for ev in (
        {"type": "tool", "id": "t1", "name": "mcp__verify__Screenshot", "summary": "the router page"},
        {"type": "tool_done", "id": "t1", "images": [shot]},
        {"type": "figure", "kind": "shown", "images": [shown], "caption": "The router's admin page"},
        {**chart, "ref": "v1"},
        {"type": "text", "text": "Changed `router.conf` (line 1) and `docs/diagram.png`; the media "
                                 f"server's notes are in `{config.BASE_PATH}/media-server/README.md`.\n\n"
                                 "![diagram](docs/diagram.png)\n\n[[view:v1]]"},
        {"type": "result", "result": "ok"},
    ):
        store.append_event(s["id"], turn, ev)
    store.finish_turn(turn, "done", 0.01, 3)
    with sqlite3.connect(config.BRIDGE_DB) as c:
        c.execute("UPDATE sessions SET title=? WHERE id=?", ("Show me the router", s["id"]))
    return s["id"]


def _serve_dash(dist: str, info: dict) -> None:
    from bridge import config
    from bridge.dashboard import server as dash

    json.dump(info, open(os.path.join(os.getcwd(), "seed.json"), "w"))
    dash.WEB_DIR = dist
    dash.start()
    print("serving on", config.DASH_PORT, flush=True)
    while True:
        time.sleep(3600)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        serve(*sys.argv[2:7])
        sys.exit()
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("cmd", choices=("start", "stop", "status"))
    ap.add_argument(
        "--dist",
        help="a dashboard web build to serve (default: bridge/dashboard/web/dist)",
    )
    ap.add_argument("--port", type=int, default=8798)
    ap.add_argument("--node", type=int, default=0,
                    help="be a node (homelab) with its node port here, open to loopback")
    ap.add_argument("--pair-with", type=int, default=0,
                    help="pair with the throwaway node started on this web port")
    a = ap.parse_args()
    if a.port in (8787, 8790, 8791) or a.node in (8792,):
        sys.exit("that's a live bridge port")
    {
        "start": lambda: start(a.dist, a.port, a.node, a.pair_with),
        "stop": lambda: stop(a.port),
        "status": lambda: status(a.port),
    }[a.cmd]()
