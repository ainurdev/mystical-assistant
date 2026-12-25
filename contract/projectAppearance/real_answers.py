"""What the bridge's own handlers answer a phone about how a project looks.

    python3 -B contract/projectAppearance/real_answers.py <a tree of 89bc66d1> <an empty folder>            compare
    python3 -B contract/projectAppearance/real_answers.py <a tree of 89bc66d1> <an empty folder> --write    record

It runs the real node port's gate and the real dashboard routes over invented projects in the
folder given, with HOME there, and keeps the answers in answers.json; appearance.check.ts holds
the client and the mock to them. It deletes nothing: give it a fresh folder each time.

Not real: the signature (the phone is let in by hand) and git, whose list of tracked files is
written here. Every process and every connection raises.
"""

import base64
import io
import json
import os
import re
import socket
import struct
import subprocess
import sys
import time
import zlib

here = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if a != "--write"]
root, home = (os.path.realpath(a) for a in args)
assert os.path.isdir(home) and not os.listdir(home), "give an empty folder"
for d in ("work/shop/art", "work/notes", "work/labs/shop", "bin", "state"):
    os.makedirs(os.path.join(home, d))
for k in [k for k in os.environ if k not in ("LANG", "LC_ALL")]:
    del os.environ[k]                       # a developer's shell carries the live bridge's settings
os.environ.update(
    TZ="UTC", HOME=home, PATH=os.path.join(home, "bin"), TMPDIR=home, BASE_PATH=os.path.join(home, "work"),
    BRIDGE_DB=os.path.join(home, "state", "bridge.db"), BRIDGE_STATE_DIR=os.path.join(home, "state"),
    ACCOUNTS_DIR=os.path.join(home, "accounts"), CLAUDE_BIN=os.path.join(home, "no-claude"), CODEX_HOME=os.path.join(home, "codex"),
    TELEGRAM_BOT_TOKEN="12345:INVENTED", DASH_TOKEN="invented", ALLOWED_CHAT_IDS="555",
    GIT_LEVEL_FILE=os.path.join(home, "state", "git-level.json"), MYSTICAL_UX_DIR=os.path.join(home, "ux"), MCP_SERVERS="")
time.tzset()


def _nowhere(*_a, **_k):
    raise OSError("this check goes nowhere")


def _no_process(*_a, **_k):
    raise FileNotFoundError("this check starts nothing")


socket.socket.connect = socket.socket.connect_ex = _nowhere
socket.create_connection = socket.getaddrinfo = _nowhere
subprocess.run = subprocess.Popen = subprocess.check_output = _no_process
sys.path.insert(0, root)


def png(side, shade):
    part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))  # noqa: E731
    rows = b"".join(b"\0" + bytes([shade, 90, 160]) * side for _ in range(side))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(rows, 9)) + part(b"IEND", b"")


def put(path, data):
    with open(os.path.join(home, "work", path), "wb") as f:
        f.write(data)


put("shop/icon.png", png(16, 40))
put("shop/art/logo.png", png(8, 200))
put("shop/art/logo-line.svg", b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8z"/></svg>')
TRACKED = {"shop": ["icon.png", "art/logo.png", "art/logo-line.svg"]}

from bridge import browser, config, git, github, node_peer, node_trust, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402

store.init()
git._run = lambda cwd, *a, **k: (0, "".join(p + "\0" for p in TRACKED.get(os.path.relpath(cwd, config.BASE_PATH), [])), "")
browser.list_projects = lambda *a, **k: ["/labs/shop", "/notes", "/shop"]
github.origin_slug = lambda p: "you/shop" if p.endswith("/work/shop") else None
PHONE = "f0" * 16
peer = {"id": PHONE, "name": "Phone", "kind": "mine", "level": "admin", "network": "both"}
node_trust.verify = lambda *a, **k: dict(peer)
node_trust.peer = lambda dev: dict(peer) if dev == PHONE else None
node_trust.touch_peer = lambda *a, **k: None


def _handler(cls, path, headers, box):
    h = cls.__new__(cls)
    h.path, h.headers, h._t0 = path, headers, None
    h._json = lambda obj, code=200: box.update(status=code, body=json.loads(json.dumps(obj)))
    h._send_image = lambda data, ctype, cache: box.update(status=200, contentType=ctype, base64=base64.b64encode(data).decode())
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
    if sub == "projects" and box["status"] == 200:
        box["body"] = {k: box["body"][k] for k in ("base", "projects", "names", "marks", "remotes", "hidden")}
    log.append({"name": name, "level": level, "method": method, "path": "/node/api/" + sub, **({"sent": body} if body is not None else {}), **box})
    return box


def stored():
    with open(os.path.join(home, "state", "project_config.json"), encoding="utf-8") as f:
        return json.load(f)


def save(name, body, level="admin"):
    return ask(name, "POST", "project/settings", {"project": "/shop", **body}, level)


first = ask("list at run", "GET", "projects", level="run")["body"]
icon = first["marks"]["/shop"]["logo"]
for lv in ("run", "work", "admin"):
    ask(f"logo at {lv}", "GET", f"project-mark/logo/{icon}", level=lv)
    ask(f"pictures at {lv}", "GET", "project-mark/repo?project=%2Fshop", level=lv)
    if lv != "admin":
        save(f"name at {lv}", {"name": "Shop"}, lv)
ask("a logo it hasn't got", "GET", f"project-mark/logo/{'0' * 64}.png")
ask("pictures of nothing", "GET", "project-mark/repo?project=%2Fgone")
save("other settings", {"run_cmd": "npm run invented", "prod_url": "https://shop.example.com", "hidden": True})
save("a name", {"name": "Corner shop"})
save("a long name", {"name": "n" * 61})
save("the folder's name", {"name": ""})
save("a name again", {"name": "Corner shop"})
save("a colour on the picture", {"mark": {"kind": "logo", "repo": "icon.png", "color": "#ff7ad9"}})
save("an icon", {"mark": {"kind": "icon", "icon": "rocket", "color": "var(--acc)"}})
save("another picture", {"mark": {"kind": "logo", "repo": "art/logo.png", "plate": "light"}})
save("a picture it doesn't track", {"mark": {"kind": "logo", "repo": "../notes/x.png"}})
save("a logo it doesn't store", {"mark": {"kind": "logo", "logo": "0" * 64 + ".png"}})
save("a colour it can't use", {"mark": {"kind": "letters", "color": "pink"}})
save("letters", {"mark": None})
ask("list after letters", "GET", "projects")
# Dropped at the desktop's own window. The app never sends this.
mine = save("a dropped logo", {"mark": {"kind": "logo"}, "logo_data": base64.b64encode(png(8, 77)).decode()})["body"]["mark"]["logo"]
ask("the dropped logo", "GET", f"project-mark/logo/{mine}")
save("a colour on the dropped logo", {"mark": {"kind": "logo", "logo": mine, "color": "#7fd8ff"}})
save("an icon over the dropped logo", {"mark": {"kind": "icon", "icon": "anchor"}})
ask("the dropped logo after", "GET", f"project-mark/logo/{mine}")
kept = stored()["/shop"]
ask("a project that is gone", "POST", "project/settings", {"project": "/gone", "name": "x"})
save("a good name with a bad mark", {"name": "Half done", "mark": {"kind": "nothing"}})
ask("list at the end", "GET", "projects")
ask("a git level", "POST", "git-level", {"scope": "project", "key": "/shop", "level": "commit", "project": "/shop"})
before = stored()["/shop"]
save("a name beside a mark and a git level", {"name": "Name alone"})
name_only = {"before": before, "after": stored()["/shop"]}
ask("git level after the name", "GET", "git-level?project=%2Fshop")
ask("list after the name", "GET", "projects")

got = json.loads(re.sub(re.escape(home), "/home/you", json.dumps(log)))
file = os.path.join(here, "answers.json")
if "--write" in sys.argv:
    with open(file, "w", encoding="utf-8") as f:
        f.write('{\n"about": "Written by contract/projectAppearance/real_answers.py from the bridge\'s own handlers over invented projects. Do not edit.",\n"stored": %s,\n"name_only": %s,\n"answers": [\n' % (json.dumps(kept), json.dumps(name_only)))
        f.write(",\n".join(json.dumps(e, ensure_ascii=False) for e in got) + "\n]\n}\n")
    print(f"wrote {len(got)} answers")
else:
    with open(file, encoding="utf-8") as f:
        want = json.load(f)
    off = [a["name"] for a, b in zip(want["answers"], got) if a != b]
    assert not off and len(want["answers"]) == len(got) and want["stored"] == kept and want["name_only"] == name_only, f"other answers than recorded: {off or 'their number'}"
    print(f"ok: {len(got)} answers are as recorded")
sys.stdout.flush()
os._exit(0)      # the bridge's own threads would hold the process
