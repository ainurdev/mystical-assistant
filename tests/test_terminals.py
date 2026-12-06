"""Terminals (bridge/terminals.py, bridge/term_stream.py): the user's own shell in
a PTY, the environment it starts with, how it ends, the replay a reopened tab
gets, who may touch one, the websocket that carries it, and the same stream from
a paired machine through a real node port.

The PTY tests run /bin/sh (as a login shell, the way the user's own shell runs),
never the user's zsh and its rc files: those are slow and differ per machine.
Run: python -m pytest tests/test_terminals.py -q"""

import json
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import textwrap
import threading
import time
import types

import pytest

from bridge import config, node_client, node_trust, term_stream, terminals, wsutil
from bridge.dashboard import server as dash

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(autouse=True)
def sh(monkeypatch, tmp_path):
    """Every terminal here is /bin/sh, at a home of its own, with no desktop session
    and a .env that names the bridge's secrets."""
    home = tmp_path / "home"
    home.mkdir()
    env = tmp_path / "dotenv"
    env.write_text("export DASH_TOKEN=x\nTELEGRAM_BOT_TOKEN=y\n# OLD=1\nPATH=/nope\n")
    monkeypatch.setenv("SHELL", "/bin/sh")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("INVOCATION_ID", "systemd-unit-id")
    monkeypatch.setattr(terminals, "_DOTENV", str(env))
    monkeypatch.setattr(terminals, "session_env", lambda: {})
    yield home
    for t in terminals.info():
        terminals.close(t["id"])


class Sink:
    """What a websocket would be sent: output as it comes, and the end."""

    def __init__(self):
        self.out = bytearray()
        self.kept = []
        self.ended = threading.Event()

    def send(self, data, kept=False):
        if kept:
            self.kept.append(bytes(data))
        else:
            self.out += data
        return True

    def end(self):
        self.ended.set()

    def text(self):
        return plain(self.out)


# What a terminal shows, without its escape sequences: the OSC marks a login
# profile prints (systemd's OSC 3008 on a recent distro), bracketed paste, colour.
_ESC = re.compile(rb"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[()][0-9A-Za-z]|\x1b[=>]|\r")


def plain(raw) -> str:
    return _ESC.sub(b"", bytes(raw)).decode("utf-8", "replace")


def until(cond, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def _open(cwd, **kw):
    r = terminals.create(str(cwd), **kw)
    assert "id" in r, r
    s = Sink()
    assert terminals.attach(r["id"], s.send, s.end) is not None
    return r["id"], s


def _run(tid, s, cmd, mark):
    terminals.write(tid, cmd.encode() + b"\n")
    assert until(lambda: mark in s.text()), s.text()[-800:]


# ── the shell and its environment ────────────────────────────────────────────


def test_the_users_shell_starts_as_a_login_shell_in_the_folder_asked(tmp_path):
    d = tmp_path / "proj"
    d.mkdir()
    tid, s = _open(d)
    _run(tid, s, 'echo "zero=$0 here=$(pwd) term=$TERM color=$COLORTERM"', "color=truecolor")
    line = next(x for x in s.text().splitlines() if x.startswith("zero="))
    assert line.startswith("zero=-sh "), "a login shell, so its profile runs"
    assert f"here={os.path.realpath(d)} " in line and "term=xterm-256color" in line


def test_the_bridges_own_variables_stay_out_of_it(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, 'echo "tok=[$DASH_TOKEN] bot=[$TELEGRAM_BOT_TOKEN] unit=[$INVOCATION_ID] done-$((1+1))"', "done-2")
    assert "tok=[] bot=[] unit=[] done-2" in s.text()


def _first_words(tmp_path, monkeypatch, body):
    """A $SHELL that prints something about how it was started, then is /bin/sh."""
    sh = tmp_path / "say-then-sh"
    sh.write_text(f"#!/bin/sh\n{body}\nexec /bin/sh\n")
    sh.chmod(0o755)
    monkeypatch.setenv("SHELL", str(sh))


def test_the_shell_starts_at_the_size_of_the_window_that_shows_it(tmp_path, monkeypatch):
    """Opened for a window, the shell waits for that window's size: its first prompt and
    what its rc files print (zsh's end-of-line mark, a banner) are drawn for the width
    they're shown at, not the guess the terminal was opened with."""
    _first_words(tmp_path, monkeypatch, 'echo "size=$(stty size)"')
    monkeypatch.setattr(terminals, "START_WAIT", 30.0)  # only the size starts it
    tid, s = _open(tmp_path, cols=100, rows=30, wait=True)
    time.sleep(0.3)
    assert "size=" not in s.text(), "nothing runs before the window says its size"
    assert terminals.info()[0]["title"] == "say-then-sh", "a shell still waiting is called by its name"
    terminals.resize(tid, 37, 11)
    assert until(lambda: "size=11 37" in s.text()), s.text()


def test_a_shell_no_window_sizes_starts_anyway(tmp_path, monkeypatch):
    _first_words(tmp_path, monkeypatch, 'echo "size=$(stty size)"')
    monkeypatch.setattr(terminals, "START_WAIT", 0.2)
    tid, s = _open(tmp_path, cols=100, rows=30, wait=True)
    assert until(lambda: "size=30 100" in s.text()), s.text()


def test_keys_pressed_before_the_shell_starts_dont_end_it(tmp_path, monkeypatch):
    """Ctrl+C, Ctrl+\\ and Ctrl+Z reach a shell still waiting as signals to it: they must
    neither end it nor stop it (nor run the bridge's own code in the fork)."""
    _first_words(tmp_path, monkeypatch, 'echo "size=$(stty size)"')
    monkeypatch.setattr(terminals, "START_WAIT", 30.0)
    tid, s = _open(tmp_path, wait=True)
    terminals.write(tid, b"\x03\x1c\x1a")
    time.sleep(0.3)
    terminals.resize(tid, 50, 12)
    assert until(lambda: "size=12 50" in s.text()), s.text()
    _run(tid, s, "echo still-$((2+2))", "still-4")
    assert not s.ended.is_set()


@pytest.mark.skipif(not os.path.isdir("/proc/self"), reason="reads /proc")
def test_commands_in_it_end_on_a_closed_pipe_as_in_a_desktop_terminal(tmp_path, monkeypatch):
    """Python ignores SIGPIPE and SIGXFSZ, an ignored signal survives exec, and a shell
    that keeps it (bash does) hands it to every command: `yes | head -1` would print
    "Broken pipe". The shell starts with both at their defaults."""
    _first_words(tmp_path, monkeypatch, "grep SigIgn /proc/self/status")
    tid, s = _open(tmp_path)
    assert until(lambda: re.search(r"SigIgn:\s*[0-9a-f]+", s.text())), s.text()
    mask = int(re.search(r"SigIgn:\s*([0-9a-f]+)", s.text()).group(1), 16)
    assert not mask & (1 << (signal.SIGPIPE - 1)), f"SIGPIPE ignored: {mask:#x}"
    assert not mask & (1 << (signal.SIGXFSZ - 1)), f"SIGXFSZ ignored: {mask:#x}"


def test_user_env_is_the_sessions_with_the_bridges_paths_after():
    env = terminals.user_env(
        base={"PATH": "/usr/bin:/home/u/.local/bin", "DASH_TOKEN": "t", "SHLVL": "1", "PWD": "/srv",
              "JOURNAL_STREAM": "8:1", "HOME": "/home/u", "LANG": "en_US.UTF-8", "CLAUDECODE": "1"},
        session={"PATH": "/usr/local/bin:/usr/bin", "DISPLAY": ":1", "WAYLAND_DISPLAY": "wayland-1",
                 "DASH_TOKEN": "also-dropped", "INVOCATION_ID": "x"},
        dotenv={"DASH_TOKEN", "PATH"},
    )
    assert env["PATH"] == "/usr/local/bin:/usr/bin:/home/u/.local/bin"
    assert env["DISPLAY"] == ":1" and env["WAYLAND_DISPLAY"] == "wayland-1"
    for gone in ("DASH_TOKEN", "SHLVL", "PWD", "JOURNAL_STREAM", "INVOCATION_ID", "CLAUDECODE"):
        assert gone not in env, gone
    assert env["TERM"] == "xterm-256color" and env["COLORTERM"] == "truecolor"
    assert env["LANG"] == "en_US.UTF-8" and env["HOME"] == "/home/u"


def test_a_locale_is_set_when_nothing_set_one():
    env = terminals.user_env(base={"PATH": "/bin"}, session={}, dotenv=set())
    assert env["LANG"].endswith("UTF-8")
    assert "LANG" not in terminals.user_env(base={"LC_ALL": "C.UTF-8"}, session={}, dotenv=set())


def test_a_project_venv_comes_first_and_home_gets_none(tmp_path):
    proj = tmp_path / "p"
    (proj / ".venv" / "bin").mkdir(parents=True)
    (proj / ".venv" / "bin" / "python").write_text("")
    env = terminals.user_env(str(proj), ".venv", base={"PATH": "/usr/bin"}, session={}, dotenv=set())
    assert env["PATH"].startswith(str(proj / ".venv" / "bin") + os.pathsep)
    assert env["VIRTUAL_ENV"] == str(proj / ".venv")
    r = terminals.create(str(proj), home=True)
    assert r["venv"] == "" and r["home"] is True


@pytest.mark.parametrize("raw, want", [
    ("plain", "plain"),
    ("$'a b'", "a b"),
    ("$'line\\nnext'", "line\nnext"),
    ("$'it\\'s'", "it's"),
    ("$'caf\\303\\251'", "café"),
    ("$'\\x41\\x42'", "AB"),
])
def test_systemd_quoting_is_undone(raw, want):
    assert terminals._unquote(raw) == want


def test_dotenv_names_are_read_but_path_is_kept(tmp_path):
    f = tmp_path / ".env"
    f.write_text("export A=1\nB = 2\n  # C=3\nPATH=/x\nnot a line\n")
    assert terminals._dotenv_keys(str(f)) == {"A", "B"}


# ── how one ends ─────────────────────────────────────────────────────────────


def test_exit_ends_it_says_so_and_it_is_gone(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, "echo ready-$((6*7))", "ready-42")
    terminals.write(tid, b"exit\n")
    assert s.ended.wait(10)
    assert until(lambda: not terminals.info())
    assert terminals.attach(tid, Sink().send) is None
    assert terminals.write(tid, b"x") is False


def test_ctrl_d_ends_it_too(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, "echo ready-$((6*7))", "ready-42")
    # At the prompt again, where the line editor reads ^D as the end (between
    # commands the tty's own line discipline would take it, and drop it).
    assert until(lambda: s.text().rsplit("ready-42", 1)[1].rstrip().endswith("$"))
    time.sleep(0.2)
    terminals.write(tid, b"\x04")
    assert s.ended.wait(10)


def test_detached_is_not_dead_and_kill_ends_it(tmp_path):
    r = terminals.create(str(tmp_path))
    s = Sink()
    sub = terminals.attach(r["id"], s.send, s.end)
    terminals.detach(r["id"], sub)
    time.sleep(0.3)
    assert [t["id"] for t in terminals.info()] == [r["id"]], "a closed tab leaves the shell running"
    pid = terminals.get(r["id"]).pid
    s2 = Sink()
    terminals.attach(r["id"], s2.send, s2.end)
    assert terminals.close(r["id"]) == {"ok": True}
    assert s2.ended.wait(10)
    assert until(lambda: not os.path.exists(f"/proc/{pid}") or _zombie_gone(pid))
    assert terminals.close(r["id"])["ok"] is False


def _zombie_gone(pid):
    try:
        with open(f"/proc/{pid}/stat") as f:
            return f.read().split()[2] != "Z"
    except OSError:
        return True


def test_a_new_attachment_gets_the_screen_so_far(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, "echo first-$((1))-output", "first-1-output")
    late = Sink()
    terminals.attach(tid, late.send, late.end, replay=True)
    assert len(late.kept) == 1 and b"first-1-output" in late.kept[0]
    _run(tid, s, "echo second-$((2))-output", "second-2-output")
    assert until(lambda: b"second-2-output" in late.out)
    assert b"first-1-output" not in late.out, "kept output comes once, as the replay"


def test_the_replay_is_cut_at_a_line_start(monkeypatch):
    monkeypatch.setattr(terminals, "REPLAY", 32)
    t = types.SimpleNamespace(_replay=bytearray())
    terminals.Term._keep(t, b"0123456789\nabcdefghij\nKLMNOPQRST\nuvw")
    assert bytes(t._replay).startswith(b"abcdefghij\n") or bytes(t._replay).startswith(b"KLMNOPQRST\n")
    assert len(t._replay) <= 32


def test_the_list_says_what_runs_and_where(tmp_path, sh):
    tid, s = _open(tmp_path, project="/p", branch="feat")
    _run(tid, s, "echo ready-$((6*7))", "ready-42")
    t = terminals.info()[0]
    assert t["title"] in ("sh", "bash", "dash") and t["project"] == "/p" and t["branch"] == "feat"
    assert t["attached"] == 1 and t["by"] == ""
    _run(tid, s, f"cd {sh} && echo mov$((0))ed", "mov0ed")
    assert until(lambda: terminals.info()[0]["where"] == "~")
    terminals.write(tid, b"sleep 5\n")
    assert until(lambda: terminals.info()[0]["title"] == "sleep")


# ── who may touch one ────────────────────────────────────────────────────────


def test_a_device_sees_and_kills_only_its_own(tmp_path, monkeypatch):
    mine = terminals.create(str(tmp_path), owner="node:dev1")["id"]
    here = terminals.create(str(tmp_path))["id"]
    monkeypatch.setattr(node_trust, "peer", lambda d: {"dev1": {"kind": "mine", "level": "work", "name": "Laptop"},
                                                      "dev9": {"kind": "mine", "level": "admin"}}.get(d))
    assert {t["id"] for t in terminals.info()} == {mine, here}
    assert [t["id"] for t in terminals.info(via="dev1")] == [mine]
    assert {t["id"] for t in terminals.info(via="dev9")} == {mine, here}, "one of your own at admin sees all"
    assert terminals.info()[0]["by"] == "Laptop"
    assert terminals.info(via="dev1")[0]["by"] == "", "a device's own aren't 'opened from' itself"
    assert [t["by"] for t in terminals.info(via="dev9")] == ["Laptop", ""], "another device's are"
    assert terminals.close(here, via="dev1")["ok"] is False
    assert terminals.get(here) is not None
    assert terminals.close(mine, via="dev1")["ok"] is True


# ── the dashboard's routes ───────────────────────────────────────────────────


def _dash(via=None):
    h = dash.Handler.__new__(dash.Handler)
    h.headers = {"X-Mystical-Via-Node": via} if via else {}
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    return h, box


def test_the_routes_open_home_or_a_project_and_list_v2(sh):
    proj = os.path.join(config.BASE_PATH, "termproj")
    os.makedirs(proj, exist_ok=True)
    h, box = _dash()
    h._post_api("/local/terminals", {"home": True, "cols": 90, "rows": 20})
    assert box["obj"]["home"] is True and box["obj"]["cwd"] == os.path.realpath(sh)
    h._post_api("/local/terminals", {"project": "/termproj"})
    assert box["obj"]["cwd"] == os.path.realpath(proj) and box["obj"]["project"] == "/termproj"
    h._post_api("/local/terminals", {"project": "/no/such/project"})
    assert box["code"] == 400
    h._get_api("/local/terminals", {})
    assert box["obj"]["v"] == 2 and len(box["obj"]["terminals"]) == 2


def test_a_device_through_the_node_port_owns_what_it_opens(sh, monkeypatch):
    monkeypatch.setattr(node_trust, "peer", lambda d: {"kind": "mine", "level": "work"})
    h, box = _dash()
    h._post_api("/local/terminals", {"home": True})
    here = box["obj"]["id"]
    h, box = _dash(via="dev1")
    h._post_api("/local/terminals", {"home": True})
    theirs = box["obj"]["id"]
    h._get_api("/local/terminals", {})
    assert [t["id"] for t in box["obj"]["terminals"]] == [theirs]
    h._post_api(f"/local/terminals/{here}/close", {})
    assert box["obj"]["ok"] is False and terminals.get(here)


# ── the websocket ────────────────────────────────────────────────────────────


class Client:
    """The browser's end of a websocket, on a socketpair: masked frames out."""

    def __init__(self, sock):
        self.sock = sock
        self.rfile = sock.makefile("rb")

    def keys(self, text):
        self.sock.sendall(wsutil.encode_frame(b"\x00" + text.encode(), wsutil.OP_BINARY, masked=True))

    def resize(self, cols, rows):
        msg = json.dumps({"type": "resize", "cols": cols, "rows": rows}).encode()
        self.sock.sendall(wsutil.encode_frame(b"\x01" + msg, wsutil.OP_BINARY, masked=True))

    def read_until(self, mark, timeout=10):
        """Frames until the output holds `mark` or a close comes: (output, texts, close code)."""
        self.sock.settimeout(timeout)
        out, texts = bytearray(), []
        while True:
            f = wsutil.decode_frame(self.rfile)
            if f is None:
                return bytes(out), texts, None
            op, payload = f
            if op == wsutil.OP_CLOSE:
                return bytes(out), texts, struct.unpack(">H", payload[:2])[0] if len(payload) >= 2 else None
            if op == wsutil.OP_TEXT:
                texts.append(json.loads(payload))
            elif op == wsutil.OP_BINARY:
                out += payload
                if mark and mark.encode() in out:
                    return bytes(out), texts, None


def test_the_dashboards_socket_upgrade_is_one_webkit_takes(tmp_path, monkeypatch):
    """The dashboard's own server speaks HTTP/1.0, and WebKit (the Linux window's
    WebKitGTK, Safari) drops a websocket whose 101 says HTTP/1.0 (close 1006), where
    Chrome takes it: the upgrade answers HTTP/1.1, and the shell's output follows."""
    from http.server import ThreadingHTTPServer
    srv = ThreadingHTTPServer(("127.0.0.1", 0), dash.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    host = f"127.0.0.1:{srv.server_address[1]}"
    monkeypatch.setattr(dash, "_HOSTS", {host})
    monkeypatch.setattr(dash, "_ORIGINS", {f"http://{host}"})
    tid = terminals.create(str(tmp_path))["id"]
    s = socket.create_connection(("127.0.0.1", srv.server_address[1]), timeout=5)
    try:
        s.sendall((f"GET /local/ws/terminal?id={tid}&token={config.DASH_TOKEN} HTTP/1.1\r\nHost: {host}\r\n"
                   f"Origin: http://{host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                   "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            head += s.recv(1)
        assert head.startswith(b"HTTP/1.1 101 "), head.split(b"\r\n")[0]
        terminals.write(tid, b"echo up-$((3+4))\n")
        got = bytearray()
        end = time.time() + 10
        while b"up-7" not in got and time.time() < end:
            got += s.recv(4096)
        assert b"up-7" in got, bytes(got)
    finally:
        s.close()
        srv.shutdown()
        srv.server_close()


def _served(tid, replay=True, via=None):
    a, b = socket.socketpair()
    th = threading.Thread(target=term_stream.serve, args=(tid, b.makefile("rb"), b),
                          kwargs={"replay": replay, "via": via}, daemon=True)
    th.start()
    return Client(a), th


def test_the_stream_types_replays_resizes_and_says_exited(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, "echo before-$((0))-attach", "before-0-attach")
    c, th = _served(tid)
    out, texts, _ = c.read_until("before-0-attach")
    assert texts == [{"type": "replay"}]
    c.resize(123, 45)
    c.keys("echo typed-$((6*7))\n")
    out, texts, _ = c.read_until("typed-42")
    assert {"type": "live"} in texts
    assert until(lambda: terminals.get(tid).cols == 123)
    c.keys("stty size\n")
    out, _, _ = c.read_until("45 123")
    c.keys("exit\n")
    _, _, code = c.read_until(None)
    assert code == terminals.EXITED
    th.join(5)


def test_the_stream_says_gone_for_a_terminal_that_isnt_or_isnt_yours(tmp_path, monkeypatch):
    c, _ = _served("0123456789ab")
    assert c.read_until(None)[2] == terminals.GONE
    monkeypatch.setattr(node_trust, "peer", lambda d: {"kind": "mine", "level": "work"})
    here = terminals.create(str(tmp_path))["id"]
    c, _ = _served(here, via="dev1")
    assert c.read_until(None)[2] == terminals.GONE


def test_closing_the_tab_detaches_and_the_shell_lives_on(tmp_path):
    tid, s = _open(tmp_path)
    _run(tid, s, "echo ready-$((6*7))", "ready-42")
    c, th = _served(tid)
    c.read_until("ready-42")
    c.sock.shutdown(socket.SHUT_RDWR)   # the page went: its socket closes
    th.join(5)
    assert not th.is_alive() and terminals.get(tid) is not None
    assert terminals.get(tid).attached() == 1, "only the test's own sink is left"


# ── across machines: a real node port in another process ────────────────────

_NODE = textwrap.dedent("""
    import json, os, sys, time, threading
    from bridge import node_trust, node_peer, terminals
    node_trust.source_allowed = lambda addr, reach=None: True   # the test is on loopback
    terminals.session_env = lambda: {}
    node_trust.set_access({"reach": "lan", "level": sys.argv[1]})
    node_trust.set_name("homelab")
    got = node_trust.open_pairing()
    srv = node_peer._Server(("::", 0), node_trust.server_context())
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(json.dumps({"port": srv.server_address[1], "code": got["code"],
                      "id": node_trust.node_id()}), flush=True)
    while not node_trust.peers():
        time.sleep(0.05)
    dev = node_trust.peers()[0]["id"]
    theirs = terminals.create(os.environ["HOME"], owner="node:" + dev)["id"]
    owners = terminals.create(os.environ["HOME"])["id"]
    print(json.dumps({"theirs": theirs, "owners": owners}), flush=True)
    time.sleep(60)
""")


@pytest.fixture
def node_hub(monkeypatch, tmp_path):
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_trust, "_pending", {})
    monkeypatch.setattr(node_trust, "_seen_nonces", {})
    monkeypatch.setattr(node_client, "_online", {})
    procs = []

    def start(level="work"):
        env = dict(os.environ)
        env["BRIDGE_DB"] = str(tmp_path / f"node-{len(procs)}" / "bridge.db")
        os.makedirs(os.path.dirname(env["BRIDGE_DB"]))
        env["PYTHONPATH"] = REPO
        p = subprocess.Popen([sys.executable, "-c", _NODE, level], env=env, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, cwd=REPO)
        procs.append(p)
        line = p.stdout.readline()
        if not line:
            pytest.fail("node didn't start: " + p.stderr.read()[-2000:])
        info = json.loads(line)
        node_client.pair("127.0.0.1", info["port"], info["code"], "lan")
        line = p.stdout.readline()
        while line and not line.startswith("{"):    # its log ("[nodes] paired with ...")
            line = p.stdout.readline()
        info.update(json.loads(line))
        return info

    yield start
    for p in procs:
        p.kill()
        p.wait(5)


def _relayed(node, tid):
    a, b = socket.socketpair()
    th = threading.Thread(target=term_stream.relay, args=(b.makefile("rb"), b, node, tid, True), daemon=True)
    th.start()
    return Client(a), th


def test_a_terminal_on_a_paired_machine_through_the_relay(node_hub):
    n = node_hub("work")
    c, th = _relayed(n["id"], n["theirs"])
    c.keys("echo over-$((40+2))-there\n")
    out, texts, code = c.read_until("over-42-there")
    assert code is None and {"type": "replay"} in texts
    c.keys("exit\n")
    assert c.read_until(None)[2] == terminals.EXITED
    th.join(10)
    assert not th.is_alive()


def test_another_devices_terminal_there_is_refused(node_hub):
    n = node_hub("work")
    c, _ = _relayed(n["id"], n["owners"])
    assert c.read_until(None)[2] == terminals.GONE


def test_a_device_at_run_gets_no_terminal_there(node_hub):
    n = node_hub("run")
    with pytest.raises(node_client.NodeError) as e:
        node_client.open_stream(n["id"], f"/node/term/{n['theirs']}")
    assert e.value.status == 403
    c, _ = _relayed(n["id"], n["theirs"])
    assert c.read_until(None)[2] == terminals.REFUSED


def test_a_machine_that_isnt_there_is_unreachable(node_hub, monkeypatch):
    node_trust.add_remote({"id": "gone", "name": "gone", "host": "127.0.0.1", "port": 1,
                           "transport": "lan", "fingerprint": "f" * 64, "secret": "s" * 64})
    c, _ = _relayed("gone", "0123456789ab")
    assert c.read_until(None)[2] == terminals.UNREACHABLE
