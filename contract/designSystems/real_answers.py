"""What the bridge's own handlers answer a phone about a project's design system.

    python3 -B contract/designSystems/real_answers.py <a tree of 89bc66d1> <an empty folder>            compare
    python3 -B contract/designSystems/real_answers.py <a tree of 89bc66d1> <an empty folder> --write    record

It runs the real node port's gate and the real dashboard routes over an invented repository, with a
real worktree, in the folder given and with HOME there. systems.check.ts holds the client and the mock
to answers.json. It deletes nothing: give it a fresh folder each time.

Not real: the signature (the phone is let in by hand) and the web page that was linked, whose text is
written here. Only git may start, on the invented repository; every other process and every connection raises.
"""

import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import types

here = os.path.dirname(os.path.abspath(__file__))
root, home = (os.path.realpath(a) for a in [a for a in sys.argv[1:] if a != "--write"])
assert os.path.isdir(home) and not os.listdir(home), "give an empty folder"
GIT = shutil.which("git")
for d in ("work", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
base = os.path.join(home, "work")
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=base,
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:INVENTED", DASH_TOKEN="invented", ALLOWED_CHAT_IDS="555",
    GIT_LEVEL_FILE=os.path.join(home, "state", "git-level.json"), MYSTICAL_UX_DIR=os.path.join(home, "ux"), MCP_SERVERS="",
    GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull, GIT_CEILING_DIRECTORIES=home, GIT_ALLOW_PROTOCOL="none")


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


class OnlyGit(subprocess.Popen):
    def __init__(self, args, *a, **k):
        if not (isinstance(args, (list, tuple)) and args and args[0] == "git" and not k.get("shell")):
            raise FileNotFoundError("this check starts nothing but git")
        super().__init__([GIT, *args[1:]], *a, **k)


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.Popen = OnlyGit
sys.path.insert(0, root)


def put(path, text):
    full = os.path.join(base, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)


def git(where, *a):
    subprocess.run(["git", "-C", os.path.join(base, where), "-c", "user.name=You", "-c", "user.email=you@example.com", *a], check=True, capture_output=True)


put("shop/DESIGN.md", "# Shop\n\nIt should feel: calm, plain.\n\n## Avoid\n\n- Purple gradients\n")
put("shop/docs/styleguide.md", "# Older rules\n")
put("shop/src/app.css", ":root { --accent: #2f6f5e; --ground: #faf8f4; --ink: #1d1d1b; --radius: 8px; --font-body: Georgia, serif; }\n")
put("shop/tailwind.config.ts", "export default {}\n")
put("shop/src/components/Basket.tsx", "export const Basket = () => null;\n")
put("shop/design-system/till/tokens.css", ":root { --till: #112233; }\n")
put("shop/.claude/skills/shop-brand/SKILL.md", "# Brand\n")
put("kit/DESIGN.md", "# Kit\n")
put("kit/tokens.css", ":root { --kit: #445566; }\n")
put("notes/readme.md", "notes\n")
for name in ("shop", "notes"):
    git(name, "init", "-q", "-b", "main")
    git(name, "add", "-A")
    git(name, "commit", "-q", "-m", "first")
git("shop", "worktree", "add", "-q", "-b", "try-it", os.path.join(base, "trees", "try-it"))
put("trees/try-it/DESIGN.md", "# Only in the worktree\n\nIt should feel: loud.\n")

from bridge import aifeatures, config, design_audit, design_system, experimental, node_peer, node_trust, paths, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

design_system.time = types.SimpleNamespace(time=lambda: 1798185600.0)
WEB = "https://design.example.com/kit/DESIGN.md?key=INVENTED"
design_system._fetch = lambda url: "# From the web\n\nUse one accent.\n"
store.init()
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None


def chat(project, folder):
    return store.create_session(config.DASH_CHAT_ID, project, cwd=folder)["id"]


shop, tree, notes = chat("/shop", os.path.join(base, "shop")), chat("/shop", os.path.join(base, "trees", "try-it")), chat("/notes", os.path.join(base, "notes"))
lost, gone = chat("/shop", os.path.join(base, "trees", "removed")), chat("/removed", os.path.join(base, "removed"))
NAMES = {shop: "0" * 30 + "a1", tree: "0" * 30 + "a2", notes: "0" * 30 + "a3", lost: "0" * 30 + "a4", gone: "0" * 30 + "a5"}


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    return h


def _forward(method, local, body, box):
    from urllib.parse import parse_qs, urlparse
    u = urlparse(local)
    h = _handler(dash.Handler, local, {"X-Mystical-Via-Node": PHONE, "X-Dash-Token": config.DASH_TOKEN, "Host": f"127.0.0.1:{config.DASH_PORT}", "Content-Length": str(len(body))}, box)
    if method == "GET":
        return h._get_api(u.path, parse_qs(u.query))
    h.rfile = io.BytesIO(body)
    h.do_POST()


log = []


def ask(name, method, sub, body=None, level="admin"):
    peer.update(level=level)
    box, raw = {}, json.dumps(body).encode() if body is not None else b""
    h = _handler(node_peer._Handler, "/node/api/" + sub, {}, box)
    h.route, h._gate = "lan", lambda: True
    h._body = lambda cap=0: raw
    h._forward = lambda m, local, b, p: _forward(m, local, b, box)
    h._handle(method)
    if sub.startswith("sessions/") and box["status"] == 200:
        box["body"] = {"session": {k: box["body"]["session"].get(k) for k in ("id", "project", "cwd", "origin", "node")}}
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box})
    return box


def look(name, sid, level="admin"):
    return ask(name, "POST", "chat/design-system", {"session_id": sid}, level)


def drop(name, sid, link_id, level="admin"):
    return ask(name, "POST", "chat/design-system-unlink", {"session_id": sid, "id": link_id}, level)


def files():
    """Everything in the shop and the kit, with its text: a look or an unlink must leave it as it is."""
    out = {}
    for top in ("shop", "kit", "trees"):
        for d, dirs, names in os.walk(os.path.join(base, top)):
            dirs[:] = [x for x in dirs if x != ".git"]
            for n in names:
                with open(os.path.join(d, n), encoding="utf-8", errors="replace") as f:
                    out[os.path.relpath(os.path.join(d, n), base)] = f.read()
    return out


def handed():
    """What design_context gives an agent in the shop, by the marks looked for."""
    text = design_audit.context(os.path.join(base, "shop"))
    return {"its rules": "DESIGN.md:\n# Shop" in text, "older rules": "Older rules" in text, "kit": "Linked design system kit" in text and "# Kit" in text,
            "web": "# From the web" in text, "imported by name": "design-system/: till" in text, "imported text": "--till: #112233" in text}


look("off", shop)
drop("unlink while off", shop, "0" * 16)
experimental.set_enabled(True)
before = files()
kit = design_system.link(os.path.join(base, "shop"), {"source": os.path.join(base, "kit")})[0]["id"]
web = design_system.link(os.path.join(base, "shop"), {"source": WEB})[0]["id"]
saved = design_system._cache_path(web)
for lv in ("run", "work"):
    look(f"look at {lv}", shop, lv)
    drop(f"unlink at {lv}", shop, kit, lv)
main = look("look", shop)["body"]
assert look("look from a worktree", tree)["body"] == main, "a worktree's chat gets the main checkout"
assert look("look where the worktree is gone", lost)["body"] == main
look("look at a project with none", notes)
look("a chat that is gone", "f" * 32)
look("a chat with no folder", gone)
for n, sid in (("where the chat stands", shop), ("where the worktree's chat stands", tree)):
    ask(n, "GET", f"sessions/{sid}?tail=1")
agents = {"before": handed()}
drop("unlink another repository's", notes, kit)
assert look("look after that", shop)["body"] == main
assert os.path.isfile(saved)
drop("unlink the folder", tree, kit)
drop("unlink it again", shop, kit)
look("look after the folder", shop)
drop("unlink the address", shop, web)
assert not os.path.exists(saved), "its saved copy goes"
look("look after both", shop)
agents["after"] = handed()
assert files() == before, "no file changed"

# What one unlink request can reach, when the desktop changed after the phone's last look and before it arrives.
shop_dir, notes_dir, clock = os.path.join(base, "shop"), os.path.join(base, "notes"), [1798185600.0]
design_system.time = types.SimpleNamespace(time=lambda: clock[0])
boundary, KIT = {}, os.path.join(base, "kit")


def linked(where, source, name=None, page=None):
    clock[0] += 60
    if page is not None:
        design_system._fetch = lambda url: page
    return design_system.link(where, {"source": source, **({"name": name} if name else {})})[0]["id"]


def rows(where):
    return [dict(x) for x in design_system._links().get(where, [])]


def arrives(sid, link_id, level="admin"):
    got = drop("", sid, link_id, level)
    log.pop()
    return got["status"]


def kept(link_id):
    try:
        with open(design_system._cache_path(link_id), encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


beside, far = linked(shop_dir, os.path.join(base, "kit", "tokens.css")), linked(notes_dir, KIT)
others = lambda: [x for x in rows(shop_dir) if x["id"] == beside] + rows(notes_dir)  # noqa: E731
kit, others_before, before = linked(shop_dir, KIT), others(), files()
was = rows(shop_dir)[-1]
assert linked(shop_dir, KIT, "Kit, once more") == kit
now = rows(shop_dir)[-1]
boundary["the same folder linked again"] = {"same id": now["id"] == was["id"], "what differs": sorted(k for k in now if now[k] != was[k]), "status": arrives(tree, kit),
                                            "left in the shop": len(rows(shop_dir)), "other links as before": others() == others_before, "files as before": files() == before}
boundary["the same folder, another checkout"] = {"same id": far == kit}
kit, twice = linked(shop_dir, KIT), linked(shop_dir, KIT + "/")
boundary["one folder written two ways"] = {"same id": kit == twice, "status": arrives(shop, kit), "agents still get it": "# Kit" in design_audit.context(shop_dir)}
arrives(shop, twice)
kit = linked(shop_dir, KIT)
for name, change, back in (
        ("access lowered", None, None), ("Experimental off", lambda: experimental.set_enabled(False), lambda: experimental.set_enabled(True)),
        ("the chat moved to another repository", lambda: store.rehome(tree, "/notes", notes_dir), lambda: store.rehome(tree, "/shop", os.path.join(base, "trees", "try-it"))),
        ("the worktree is gone", lambda: store.set_cwd(tree, os.path.join(base, "trees", "removed")), lambda: store.set_cwd(tree, os.path.join(base, "trees", "try-it")))):
    held = rows(shop_dir), rows(notes_dir)
    if change:
        change()
    boundary[name] = {"status": arrives(tree, kit, "admin" if change else "work"), "links as before": (rows(shop_dir), rows(notes_dir)) == held}
    if back:
        back()
    if not any(x["id"] == kit for x in rows(shop_dir)):
        kit = linked(shop_dir, KIT)
# An address: the saved copy goes along, and it needn't be the one there was at the review.
web = linked(shop_dir, WEB, page="# First text\n")
linked(shop_dir, WEB, page="# Second text\n")
newer = kept(web)
boundary["the same address linked again"] = {"copy at arrival": newer, "status": arrives(shop, web), "copy after": kept(web)}
web, cache_path = linked(shop_dir, WEB, page="# Third text\n"), design_system._cache_path


def between(link_id):         # the desktop drops the copy after it let go of its lock: somebody links it right then
    design_system._cache_path = cache_path
    linked(shop_dir, WEB, page="# Fourth text\n")
    return cache_path(link_id)


design_system._cache_path = between
boundary["the same address linked while it is taken off"] = {"status": arrives(shop, web), "listed after": any(x["id"] == web for x in rows(shop_dir)), "copy after": kept(web),
                                                             "agents are told": "its saved copy is gone" in design_audit.context(shop_dir)}

# Bold and the design pack (#68's `bold`): the same send with the pack closed and open. No turn is started.
aifeatures.set_enabled("router", True)
with open(os.path.join(home, "state", "flow_settings.json"), "w", encoding="utf-8") as f:
    json.dump({"flows": {"design": {"on": True, "next": False, "steps": {"grill": False}}}}, f)
bold = {}
for on in (False, True):
    aifeatures.set_enabled("designpack", on)
    for lit in (False, True):
        sid = chat("/shop", os.path.join(base, "shop"))
        NAMES[sid] = "0" * 30 + f"b{int(on)}{int(lit)}"[-2:]
        pack = ask("flow", "GET", f"flow?session={sid}")["body"]["pack"]
        log.pop()
        bold[f"pack {'on' if on else 'off'}, Bold {'lit' if lit else 'not lit'}"] = {"pack": pack, "prompt": paths.start_flow(sid, "design", "you", "Make it calmer", lit).split("\n\n")[0]}

text = json.dumps({"agents": agents, "boundary": boundary, "bold": bold, "answers": log})
for sid, name in NAMES.items():
    text = text.replace(sid, name)
text = text.replace(kit, "00000000000000c1").replace(web, "00000000000000c2")
got = json.loads(re.sub(re.escape(home), "/home/you", text))
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/designSystems/real_answers.py from the bridge\'s own handlers over an invented repository. Do not edit.",\n"agents": %s,\n"boundary": %s,\n"bold": %s,\n"answers": [\n' % (json.dumps(got["agents"]), json.dumps(got["boundary"]), json.dumps(got["bold"])))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got["answers"]) + "\n]\n}\n")
    print(f"wrote {len(got['answers'])} answers")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, b in zip(want["answers"], got["answers"]) if a != b]
    assert not off and all(want[k] == got[k] for k in ("agents", "boundary", "bold")) and len(want["answers"]) == len(got["answers"]), f"other answers than recorded: {off or 'agents, boundary, bold or their number'}"
    print(f"ok: {len(got['answers'])} answers are as recorded")
sys.stdout.flush()
os._exit(0)      # the bridge's own threads would hold the process
