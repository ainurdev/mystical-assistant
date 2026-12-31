"""Two real desktops to pair the app with, made of a checkout's own code and nothing of yours.

    python3 paired-desktop.py --source CHECKOUT [--control 18793]

Pantry (192.168.77.2) is paired with Cellar (192.168.77.3) and manages it, as a person's laptop
does with the computer under their desk. Both addresses exist only in the network that
`scripts/paired.sh` makes, so nothing here starts outside it.

The sample desktops (src/dev) and the client were written by the same hand, so a screen can pass
over them and fail at a desk. Here the app pairs over its native link with CHECKOUT's own node
port, and its own dashboard handlers, store and runner answer. Give it the version people run:
the one in this branch is older.

Not real, and only this:
  the agent    a stand-in `claude` that speaks the same stream (AGENT below). What it does is
               picked by a word in the prompt: "askone", "asktwo", "askplain", "askprose",
               "askbash", "slowly", "longrun", "midrun", "holdrun".
               It never files a Butler's tasks: the checks do, over the board's own route.
  the way out  a connection to anywhere but these two desktops and the stand-in below raises, Telegram's included.
  the ear      ElevenLabs is tests/fake_elevenlabs.py on loopback, which "hears" SAID whatever the sound. Pantry has a
               key for it and writes out after the end: live words go from the phone itself to an address that has to
               be encrypted, which a stand-in on loopback isn't.
Home, state, projects and logins are an empty temp folder, and PATH has git and openssl alone:
git for the invented projects, without hooks, signing or a remote, and openssl once for each
desktop's own throwaway certificate.
Before anything of the desktop is imported, and until its process is gone, only the threads a case needs
start, and only git, openssl and the stand-in agent do (contract/contained.py). The rest (refreshes, titles, notices, the
mirror's lists, discovery, sweepers) is held, and named on the "fixture:" lines at the end. The two
servers, the agents and every thread are stopped and waited for before the folder goes.
Experimental is on, as it is for anybody with a Butler.

The control port, plain HTTP for the checks. All are Pantry's, or Cellar's with of=cellar:
  /invite?level=admin   a code to pair with, and what it allows
  /asked                every request that came from the phone: method, path, body, status
  /knocks               the last connections to its node port, and how each went
  /desk?path=…&body=…   what the desktop's own page gets from /local/…; POST when there is a body
  /lose?path=REGEX      the next POST like it is done there, and its answer never arrives
  /drop?path=REGEX      the next POST like it leaves the phone and never gets there
  /timings              every request at its node port: when, what, its status and how long it took
  /away?on=1            nobody gets in, as when its network is gone; on=0 ends that
  /home?chat=…          that chat's next turn runs here again, not on the other desktop
  /move?chat=…&to=…     that chat works in another folder now, as after a move there
  /node?chat=…&raw=…    what the chat's row says of its machine, as this very text; none without raw
  /retro?chat=…&items=…     a Retro of that Butler with these items, ready to answer
  /retro-put?chat=…&body=…  somebody answers an item at the desktop, or adds a picture to it. "break": the picture's file changes
  /folder?path=…        a folder made there
  /park?chat=…&cwd=…    the chat stopped at a usage limit, an hour before its reset, and asks what to do
  /parked               the chats that wait for a reset
  /level?to=work        what the phone may do there from now on
"""

from __future__ import annotations

import argparse
import http.client
import http.server
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "tests"))
from fake_elevenlabs import GOOD, Fake  # noqa: E402

SAID = "Count the jars that I said out loud."

AGENT = r'''
import json, os, sys, time, uuid
args = sys.argv[1:]
def opt(name):
    return args[args.index(name) + 1] if name in args else None
if opt("--input-format") != "stream-json":      # --version, `mcp list`, a one-line helper call
    print("2.1.330 (Claude Code)" if "--version" in args else "")
    sys.exit(0)
sid = opt("--resume") or opt("--session-id") or str(uuid.uuid4())
def out(**d):
    print(json.dumps({**d, "session_id": sid}), flush=True)
def said(*blocks):
    out(type="assistant", message={"id": "msg_" + uuid.uuid4().hex[:12], "role": "assistant", "model": "claude-opus-5-5", "content": list(blocks),
        "usage": {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}})
def state(s):
    out(type="system", subtype="session_state_changed", state=s)
def ask(tool, inp):
    use, rid = "toolu_" + uuid.uuid4().hex[:12], str(uuid.uuid4())
    said({"type": "tool_use", "id": use, "name": tool, "input": inp})
    state("requires_action")
    out(type="control_request", request_id=rid, request={"subtype": "can_use_tool", "tool_name": tool, "input": inp, "tool_use_id": use})
    for line in sys.stdin:
        d = json.loads(line)
        got = d.get("response") or {}
        if d.get("type") == "control_response" and got.get("request_id") == rid:
            break
        if d.get("type") == "control_request" and (d.get("request") or {}).get("subtype") == "interrupt":
            out(type="result", subtype="error_during_execution", is_error=False, num_turns=1, result="", total_cost_usd=0)
            sys.exit(0)
    else:
        sys.exit(0)
    state("running")
    answer = got.get("response") or {}
    out(type="user", message={"role": "user", "content": [{"type": "tool_result", "tool_use_id": use, "content": json.dumps(answer)[:2000]}]})
    return answer
ONE = [{"question": "Which jar should the plum jam go in?", "header": "Jar", "multiSelect": False,
        "options": [{"label": "The tall one", "description": "Holds a litre"}, {"label": "The round one", "description": "Holds half"}]}]
# As agents send them too: more than one, and one without a header.
TWO = [ONE[0], {"question": "Which labels should it have?", "multiSelect": True,
        "options": [{"label": "The year", "description": ""}, {"label": "The orchard", "description": ""}]}]
PLAIN = [{"question": q, "options": [{"label": o, "description": ""} for o in opts]}
         for q, opts in (("Which shelf is it for?", ("Top shelf", "Low shelf")), ("Which cloth covers it?", ("Red cloth", "Blue cloth")))]
for line in sys.stdin:
    d = json.loads(line)
    if d.get("type") != "user":
        continue
    text = json.dumps(d["message"]["content"])
    # What the desktop tells a Butler of its tasks has their words in it. A task's own brief has such a note too.
    if "[mystical]" in text and "A Butler chat started this session" not in text:
        text = ""
    out(type="system", subtype="init", cwd=os.getcwd(), model="claude-opus-5-5", tools=["Bash", "AskUserQuestion"], mcp_servers=[], permissionMode=opt("--permission-mode"))
    state("running")
    said({"type": "text", "text": "Looking at the jars."})
    if "askone" in text or "asktwo" in text or "askplain" in text:
        got = ask("AskUserQuestion", {"questions": TWO if "asktwo" in text else PLAIN if "askplain" in text else ONE})
        end = "You answered: " + json.dumps((got.get("updatedInput") or {}).get("answers") or got.get("message"))
    elif "basketcall" in text:      # the Butler's own call that sends a brief, as its agent makes it
        use = "toolu_" + uuid.uuid4().hex[:12]
        said({"type": "tool_use", "id": use, "name": "mcp__mystical__butler_start", "input": {"tasks": [{"title": "Basket", "brief": "Rounding. INSIDE-CALL"}]}})
        out(type="user", message={"role": "user", "content": [{"type": "tool_result", "tool_use_id": use, "content": "Filed #1."}]})
        end = "The basket is being fixed."
    elif "askprose" in text:        # no card: its last words are the question
        end = "All jars are counted. Should I label the plum jar?"
    elif "askbash" in text:
        got = ask("Bash", {"command": "ls jars", "description": "List the jars"})
        end = "The command was " + ("allowed." if got.get("behavior") == "allow" else "denied.")
    elif "slowly" in text:
        for shelf in ("top", "middle", "bottom"):
            said({"type": "text", "text": "The " + shelf + " shelf is counted."})
            time.sleep(4)
        end = "Every shelf is counted."
    elif "longrun" in text or "midrun" in text or "holdrun" in text:   # holdrun: long enough for a queue to be opened and tried
        time.sleep(240 if "holdrun" in text else 110 if "midrun" in text else 40)
        end = "The long look is over."
    else:
        # Which desktop ran it, too: both have a folder of that name.
        end = "All jars are counted, in " + os.path.basename(os.getcwd()) + ". Counted on " + os.path.basename(os.path.dirname(os.path.abspath(sys.argv[0]))).capitalize() + "."
    said({"type": "text", "text": end})
    out(type="result", subtype="success", is_error=False, num_turns=1, result=end, total_cost_usd=0, duration_ms=5,
        usage={"input_tokens": 10, "output_tokens": 5})
    state("idle")
'''

# Runs in the desktop's own process, with only what `main` puts in its environment.
DESKTOP = r'''
import json, os, socket, sys, threading, time
host, dash_port, port, ear = os.environ["FIXTURE_HOST"], int(os.environ["DASH_PORT"]), 8792, int(os.environ["ELEVENLABS_API"].rsplit(":", 1)[1])
from contained import contain        # contract/contained.py
# What a case needs: the servers' own, a turn and its end, a turn on the other desktop, a Butler hearing of its tasks, a Retro.
box = contain([os.path.join(os.environ["PATH"], n) for n in ("git", "openssl")] + [os.environ["CLAUDE_BIN"]], {"bridge.runner": None,
    "bridge.node_run": {"_run", "_resume", "_send_level"}, "bridge.channel": {"on_turn_end"}, "bridge.retro": {"_build"},
    "bridge.butler": {"turn_ended", "_fire", "_look_again.<locals>.look", "_remote_board"}})
real = socket.socket.connect
def nowhere(*a, **k): raise OSError("this desktop goes nowhere")
socket.socket.sendto = nowhere                  # discovery's
def connect(self, to):
    if isinstance(to, tuple) and to[:2] in (("127.0.0.1", dash_port), ("127.0.0.1", ear), ("192.168.77.2", port), ("192.168.77.3", port)):
        return real(self, to)
    raise OSError("this desktop goes nowhere")
socket.socket.connect = socket.socket.connect_ex = connect
import re
from bridge import experimental, models, node_discovery, node_peer, node_trust, runner, site_browser, store
node_discovery.Announcer.start = lambda self: False
site_browser.serve_if_used = lambda: None
from bridge.dashboard import server as dash
assert "network" in node_trust.open_pairing.__code__.co_varnames, "a checkout with per-device networks"
store.init()
experimental.set_enabled(True)
models.get_models = lambda: [{"id": "claude-opus-5-5", "label": "Claude Opus 5.5"}, {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5"}]
node_trust._address_toward = lambda target: host if target == "192.0.2.1" else None
node_trust.set_name(os.environ["FIXTURE_NAME"])
dash.start()                                    # as the bridge does, General chat included
asked, lose, drop, away, timings = [], [], [], [], []
def lowered(to):
    return [node_trust.set_peer_access(p["id"], level=to) for p in node_trust.peers() if p.get("name") != "Pantry"]   # the phones', never one desktop's on the other
forward = node_peer._Handler._forward
def noted(self, method, path, body, peer):
    send, row = self._send, {"method": method, "path": path, "body": None if not body else f"{len(body)} bytes of sound" if "/transcribe" in path else json.loads(body)}
    def _send(code, data, ctype="application/json"):
        row["status"] = code
        if code >= 400: row["said"] = data[:300].decode("utf-8", "replace")
        if method == "POST" and lose and re.search(lose[0], path):
            lose.clear()
            row["lost"] = self.close_connection = True
            return
        send(code, data, ctype)
    asked.append(row)
    if method == "POST" and drop and re.search(drop[0], path):     # it left the phone, and the desktop never read it
        drop.clear()
        row["dropped"] = self.close_connection = True
        return
    self._send = _send
    try: forward(self, method, path, body, peer)
    finally: self._send = send
node_peer._Handler._forward = noted
handle = node_peer._Handler._handle
def timed(self, method):
    row = {"at": time.time(), "method": method, "path": self.path.split("?", 1)[0], "status": None, "took": None}
    timings.append(row)
    reply = self.send_response
    def send_response(code, *a, **k): row["status"] = code; reply(code, *a, **k)
    self.send_response = send_response
    try: handle(self, method)
    finally: self.send_response = reply; row["took"] = round(time.time() - row["at"], 2)
node_peer._Handler._handle = timed
peer = node_peer._Server(("::ffff:" + host, port), node_trust.server_context())
route_of = peer.route_of
peer.route_of = lambda source: None if away else route_of(source)
knocks, held, finish = [], set(), peer.finish_request
def finish_request(request, source):
    row = {"at": time.time(), "from": source[0], "open": bool(node_trust.route_open(peer.route_of(source[0]))), "tls": False}
    knocks.append(row)
    shake = request.do_handshake
    def do_handshake(*a, **k):
        try: shake(*a, **k)
        except Exception as e: row["said"] = repr(e)[:160]; raise
        row["tls"] = True
    try: request.do_handshake = do_handshake
    except AttributeError: pass
    held.add(request)
    try: finish(request, source)
    finally:
        held.discard(request); row["took"] = round(time.time() - row["at"], 2)
peer.finish_request = finish_request
def gone(on):
    # A network that is gone answers nothing, also on a connection that was open.
    away[:] = [1] if on else []
    for s in list(held) if on else []:
        try: s.shutdown(socket.SHUT_RDWR)
        except OSError: pass
def retro_of(chat, items):
    # As its reviewer would leave it: the sample agent finds nothing, and these are put in.
    from bridge import retro
    retro.start(store.get_session(chat), "open")
    until = time.time() + 30
    while retro._workers and time.time() < until: time.sleep(0.1)
    rid = retro.latest(chat)["id"]
    with retro._c() as c:
        for n, i in enumerate(items): retro._insert(c, rid, 100 + n, {"section": "dec", "kind": "choice", **i}, "model")
        c.commit()
    return [{"id": i["id"], "title": i["title"]} for i in retro.items(rid)]
def retro_put(chat, body):
    from bridge import retro
    if body.pop("break", 0):
        with open(retro._item(body["item"])["images"][-1], "wb") as f: f.write(b"changed since")
    else: retro.save(store.get_session(chat), body)
    return retro.exact_of(retro.latest(chat), retro.items(retro.latest(chat)["id"])) if hasattr(retro, "exact_of") else None
def raw_node(chat, raw):
    with store._connect() as c: c.execute("UPDATE sessions SET node=? WHERE id=?", (raw or None, chat))
def park(chat, cwd):
    from bridge import limits
    return [limits.defer(chat, 555, cwd, slot=1, reset_at=time.time() + 3600), limits.offer(chat, [{"kind": "account", "slot": 2, "label": "Account 2"}])]
threading.Thread(target=peer.serve_forever, daemon=True).start()
print(json.dumps({"got": "ready"}), flush=True)
for line in sys.stdin:
    try: got = eval(line)
    except Exception as e: got = "raised " + repr(e)
    print(json.dumps({"got": got}, default=str), flush=True)
httpd = dash._httpd
dash.stop(); httpd.server_close()
gone(True)                                      # a phone's waiting read ends now
peer.shutdown(); peer.server_close()
print(json.dumps({"got": box.close(runner)}), flush=True)
'''


def repo(folder: str, env: dict) -> None:
    os.makedirs(folder)
    with open(os.path.join(folder, "jars.txt"), "w") as f:
        f.write("plum\nquince\n")
    for args in (["init", "-q", "-b", "main"], ["add", "."], ["commit", "-q", "-m", "Count the jars"]):
        subprocess.run(["git", *args], cwd=folder, env=env, check=True)


class Desktop:
    def __init__(self, source: str, home: str, name: str, host: str, dash: int, ear: str):
        bin_, work = os.path.join(home, "bin"), os.path.join(home, "work")
        for d in (bin_, work, os.path.join(home, "state"), os.path.join(home, "tmp")):
            os.makedirs(d)
        os.makedirs(os.path.join(home, "no-template"))
        for tool in ("git", "openssl"):
            os.symlink(shutil.which(tool), os.path.join(bin_, tool))
        agent = os.path.join(home, "claude")
        with open(agent, "w") as f:
            f.write(f"#!{os.path.realpath(sys.executable)} -I\n{AGENT}")
        os.chmod(agent, 0o700)
        off = {k: "0" for k in ("AUTO_RESUME", "NOTIFY_ENABLE", "TITLE_ENABLE", "RELEVANCE_CHECK", "GRAPH_ENABLE", "RIVENDELL_TRACK", "RIVENDELL_ENABLE",
                                "EXPLAIN_COMMANDS_ENABLE", "MINIAPP_ENABLE", "COMMIT_MSG_AI", "AUTO_SETUP_AI", "LOGO_STYLE_AI", "MERGE_REVIEW")}
        env = {**off, "HOME": home, "PATH": bin_, "SHELL": "/bin/sh", "LANG": "C.UTF-8", "TMPDIR": os.path.join(home, "tmp"),
               "GIT_AUTHOR_NAME": "Sample", "GIT_AUTHOR_EMAIL": "sample@example.test", "GIT_COMMITTER_NAME": "Sample", "GIT_COMMITTER_EMAIL": "sample@example.test",
               "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_TEMPLATE_DIR": os.path.join(home, "no-template"), "GIT_ALLOW_PROTOCOL": "none",
               "GIT_TERMINAL_PROMPT": "0", "GIT_CEILING_DIRECTORIES": os.path.dirname(home), **{k: v for n, (a, b) in enumerate((
                   ("core.hooksPath", os.devnull), ("commit.gpgSign", "false"), ("tag.gpgSign", "false"), ("credential.helper", ""), ("gc.auto", "0")))
                   for k, v in ((f"GIT_CONFIG_KEY_{n}", a), (f"GIT_CONFIG_VALUE_{n}", b))}, "GIT_CONFIG_COUNT": "5", "PYTHONPATH": source + os.pathsep + os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "contract"), "PYTHONDONTWRITEBYTECODE": "1", "BASE_PATH": work, "CLAUDE_BIN": agent,
               "BRIDGE_DB": os.path.join(home, "state", "bridge.db"), "ACCOUNTS_DIR": os.path.join(home, "accounts"), "CODEX_HOME": os.path.join(home, "codex"),
               "MYSTICAL_UX_DIR": os.path.join(home, "ux"), "TELEGRAM_BOT_TOKEN": "12345:MADEUP", "ALLOWED_CHAT_IDS": "555", "MCP_SERVERS": "",
               "DASH_HOST": "127.0.0.1", "DASH_PORT": str(dash), "DASH_TOKEN": "made-up", "FIXTURE_NAME": name, "FIXTURE_HOST": host, "ELEVENLABS_API": ear}
        # Cellar has Pantry's project too, so a task of Pantry's Butler can run there.
        for folder in dict.fromkeys((name.lower(), "pantry")):
            repo(os.path.join(work, folder), env)
        self.name, self.dash, self.lock = name, dash, threading.Lock()
        self.p = subprocess.Popen([sys.executable, "-c", DESKTOP], env=env, cwd=home, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self._line()

    def _line(self):
        while line := self.p.stdout.readline():
            if line.startswith('{"got"'):
                return json.loads(line)["got"]
        raise RuntimeError("the desktop stopped; its words are above")

    def do(self, code: str):
        with self.lock:
            self.p.stdin.write(code + "\n")
            self.p.stdin.flush()
            return self._line()

    def close(self) -> bool:
        """Its servers, agents and threads end first. True when nothing was left, and it says what it had held back."""
        took = self.lock.acquire(timeout=30)
        try:
            self.p.stdin.close()
            late = threading.Timer(70, self.p.kill)
            late.start()
            try:
                said = self._line()
            except RuntimeError:
                said = None
            code = self.p.wait()
            late.cancel()
        finally:
            if took:
                self.lock.release()
        clean = bool(said) and code == 0 and not said["threads left"] and not said["children left"]
        print(f"fixture: {self.name} {'ended by itself, nothing left' if clean else f'DID NOT END CLEANLY, exit {code}'}: {json.dumps(said)}", flush=True)
        return clean

    def page(self, path: str, body: "str | None"):
        c = http.client.HTTPConnection("127.0.0.1", self.dash, timeout=30)
        c.request("POST" if body else "GET", path, body, {"X-Dash-Token": "made-up", "Host": f"127.0.0.1:{self.dash}", "Content-Type": "application/json"})
        r = c.getresponse()
        return {"status": r.status, "body": json.loads(r.read())}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--control", type=int, default=18793)
    a = ap.parse_args()
    with tempfile.TemporaryDirectory(prefix="paired-desktop-") as home:
        ear = Fake(says=(SAID,)).run()
        desks = {}
        for i, name in enumerate(("Pantry", "Cellar")):
            os.makedirs(own := os.path.join(home, name.lower()))
            desks[name.lower()] = Desktop(os.path.abspath(a.source), own, name, f"192.168.77.{i + 2}", a.control + 1 + i, ear.url)
        code = desks["cellar"].do("node_trust.open_pairing('lan', None, manage=True)")["code"]
        got = desks["pantry"].page("/local/nodes", json.dumps({"action": "pair", "host": "192.168.77.3", "port": 8792, "code": code}))
        if got["status"] != 200:
            raise RuntimeError(f"the two desktops didn't pair: {got}")
        for path, body in (("key", {"key": GOOD}), ("", {"set": {"live": False}})):
            got = desks["pantry"].page("/local/dictation" + (path and "/" + path), json.dumps(body))
            if got["status"] != 200:
                raise RuntimeError(f"no voice input: {got}")

        class Control(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                u = urlsplit(self.path)
                q = {k: v[0] for k, v in parse_qs(u.query).items()}
                desk = desks[q.get("of", "pantry")]
                if u.path == "/invite":
                    out = desk.do(f"node_trust.open_pairing('lan', {q.get('level', 'admin')!r}, manage={q.get('level', 'admin') == 'admin'})")
                elif u.path == "/asked":
                    out = desk.do("asked")
                elif u.path == "/knocks":
                    out = desk.do("knocks[-12:] + [{'now': time.time(), 'threads': threading.active_count()}]")
                elif u.path == "/lose":
                    out = desk.do(f"lose.append({q['path']!r})")
                elif u.path == "/node":
                    out = desk.do(f"raw_node({q['chat']!r}, {q.get('raw', '')!r})")
                elif u.path == "/retro":
                    out = desk.do(f"retro_of({q['chat']!r}, {json.loads(q['items'])!r})")
                elif u.path == "/retro-put":
                    out = desk.do(f"retro_put({q['chat']!r}, {json.loads(q['body'])!r})")
                elif u.path == "/folder":
                    out = desk.do(f"os.makedirs({q['path']!r}, exist_ok=True)")
                elif u.path == "/park":
                    out = desk.do(f"park({q['chat']!r}, {q['cwd']!r})")
                elif u.path == "/parked":
                    out = desk.do("__import__('bridge.limits', fromlist=['x']).parked()")
                elif u.path == "/drop":
                    out = desk.do(f"drop.append({q['path']!r})")
                elif u.path == "/timings":
                    out = desk.do("timings")
                elif u.path == "/away":
                    out = desk.do(f"gone({q['on'] == '1'})")
                elif u.path == "/home":
                    out = desk.do(f"__import__('bridge.node_run', fromlist=['x']).set_node(store.get_session({q['chat']!r}), '') and None")
                elif u.path == "/move":
                    out = desk.do(f"store.set_cwd({q['chat']!r}, {q['to']!r})")
                elif u.path == "/level":
                    out = desk.do(f"lowered({q['to']!r})")
                else:
                    out = desk.page(q["path"], q.get("body"))
                data = json.dumps(out).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        class Waited(http.server.ThreadingHTTPServer):
            daemon_threads = False      # so server_close waits for them

        control = Waited(("127.0.0.1", a.control), Control)
        print("ready", flush=True)
        try:
            control.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            signal.signal(signal.SIGTERM, signal.SIG_IGN)       # asked once is enough: this takes a moment
            clean = [d.close() for d in desks.values()]
            control.server_close()
            ear.shutdown()
            ear.server_close()
    return 0 if all(clean) else 1


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    sys.exit(main())
