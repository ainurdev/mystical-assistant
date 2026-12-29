"""A chat can't kill the app it runs in (bridge/selfguard.py), and a bridge that
is killed anyway comes back under launchd."""
import json
import os
import shutil
import signal
import subprocess
import sys

import pytest

from bridge import gitlevel, runner, selfguard, selfupdate, startup

SCRIPT = gitlevel.__file__
BRIDGE = [(20169, "Python", "/opt/py/Python /Users/me/mystical/claude_telegram_bridge.py")]
PORTS = {8787, 8790, 8791}


def _said(cmd, darwin=True, rows=BRIDGE):
    return selfguard.refusal(cmd, find=lambda: rows, ports_of=lambda pid: PORTS, darwin=darwin)


@pytest.mark.parametrize("cmd", [
    "lsof -ti:5198,5199,8791,8792 | xargs kill",                  # what took the bridge down
    "lsof -ti:5198,5199,8791,8792 2>/dev/null | xargs kill -9",   # and what it grew into
    "kill $(lsof -t -i:8791)",
    "kill -9 `lsof -ti tcp:8790`",
    "pids=$(lsof -nP -iTCP:8791 -sTCP:LISTEN -t); kill $pids",
    "for p in 5198 8791; do lsof -ti:$p | xargs kill; done",
    "npx kill-port 5198 8791",
    "fuser -k 8787/tcp",
    "lsof -ti:8000-9000 | xargs kill",                            # a range that covers ours
    "kill $(netstat -vanp tcp | grep 8791 | awk '{print $9}')",
    'kill "$(lsof -ti:8791)"',
    "PORT=8791; lsof -ti:$PORT | xargs kill",
    'ports="5198 8791"; for p in $ports; do kill $(lsof -ti:$p); done',
    "(lsof -ti:8791 2>/dev/null | xargs kill -9 2>/dev/null || true) &",
    "if lsof -ti:8791 >/dev/null; then kill $(lsof -ti:8791); fi",
    "yarn dlx kill-port 8791",
    "lsof -ti:8791 | xargs -n 1 kill -9",
    "bash -lc 'lsof -ti:8791 | xargs kill'",
    "cd app # tidy up\nlsof -ti:8791 \\\n  | xargs kill\nnpm run dev",
    "echo \"it's stuck\nlsof -ti:8791 | xargs kill",              # an open quote: read roughly
])
def test_a_kill_by_one_of_the_bridges_ports_is_refused(cmd):
    why = _said(cmd)
    assert why and "Mystical's own" in why and "8787, 8790, 8791" in why


@pytest.mark.parametrize("cmd", [
    "lsof -ti:5198,5199,8792 | xargs kill",                       # its own servers only
    "lsof -nP -iTCP:8791 -sTCP:LISTEN",                           # looking is free
    "lsof -ti:5199 | xargs kill; curl -s http://127.0.0.1:8790/local/x",
    "lsof -ti:5199 | xargs kill && curl -s localhost:8790/health",
    "kill 4242",
    "kill -9 $SERVER_PID",
    "tmux kill-session -t 8791",
    "npm run dev -- --port 8791",
    "pkill -f vite",
    "killall node",
    # Words that only mention a kill, or send one to another machine.
    'git commit -m "a chat ran lsof -ti:5198,8791 | xargs kill and took the bridge down"',
    "gh pr create --title x --body 'kill $(lsof -ti:8791) is refused now'",
    "ssh web1 'lsof -ti:8791 | xargs kill -9'",
    'git commit -m "free port 8791" && lsof -ti:5199 | xargs kill',
    "docker exec api kill 20169",
    "trap 'kill $SERVER_PID' EXIT; node server.js --port 8791",
    "command -v kill-port",
])
def test_everything_else_is_let_through(cmd):
    assert _said(cmd) is None


def test_a_kill_of_the_bridges_own_pid_is_refused():
    assert "PID 20169 is Mystical itself" in _said("kill 20169")
    assert _said("kill -9 -- -20169")
    assert _said("sudo kill 20169") and _said("timeout 5 kill -TERM 20169")
    assert _said("echo 20169") is None                            # naming it is not killing it


def test_a_kill_by_name_is_refused_where_it_reaches_the_bridge():
    assert "also matches" in _said("killall Python")
    assert _said("sudo killall -9 Python")
    assert _said("killall python3") is None                       # not its name
    # pkill and pgrep leave out the processes above them on macOS, unless told -a.
    assert _said("pkill -f claude_telegram_bridge") is None
    assert _said("pkill -af claude_telegram_bridge")
    assert _said("pkill -f mystical", darwin=False)
    assert _said("pgrep -f claude_telegram | xargs kill", darwin=False)
    assert _said("pgrep -fi PYTHON | xargs kill -9", darwin=False)
    assert _said("pkill -x python", darwin=False) is None         # exact, and it is Python
    assert _said("pkill -9 -f 'python.*stub-server'", darwin=False) is None


def test_no_bridge_above_means_no_guard():
    assert selfguard.refusal("lsof -ti:8791 | xargs kill", find=lambda: None) is None


def test_the_bridge_is_found_above_the_chat_not_in_its_prompt():
    """A chat's own claude process carries its whole prompt on the command line, and a
    prompt may name the bridge's file: only a Python that runs it is the bridge."""
    table = {
        50: (40, "python3.15", "python3 -I /m/bridge/gitlevel.py --hook s p"),
        40: (30, "2.1.358", "claude -p --append-system-prompt read claude_telegram_bridge.py first"),
        30: (20, "Python", "/opt/py/Python /Users/me/mystical/claude_telegram_bridge.py"),
        20: (1, "bash", "bash run.sh"),
    }
    rows = selfguard.bridge(50, look=table.get)
    assert [r[0] for r in rows] == [30, 20]
    assert selfguard.bridge(50, look={50: (1, "zsh", "zsh")}.get) is None


@pytest.mark.skipif(not (shutil.which("lsof") and shutil.which("ps")), reason="needs lsof and ps")
def test_the_bash_hook_refuses_it_for_real(tmp_path):
    """End to end: a stand-in bridge listening on a port runs the hook the way claude
    does. The hook finds it above itself, reads its port, and refuses the kill."""
    fake = tmp_path / "claude_telegram_bridge.py"
    fake.write_text(
        "import json, socket, subprocess, sys\n"
        "s = socket.socket(); s.bind(('127.0.0.1', 0)); s.listen(1)\n"
        "port = s.getsockname()[1]\n"
        "out = {'port': port}\n"
        "for name, cmd in (('ours', f'lsof -ti:5198,{port} | xargs kill'), ('theirs', 'lsof -ti:1 | xargs kill')):\n"
        "    r = subprocess.run([sys.executable, '-I', sys.argv[1], '--hook', '', ''],\n"
        "                       input=json.dumps({'tool_input': {'command': cmd}}), capture_output=True, text=True)\n"
        "    out[name] = [r.returncode, r.stderr]\n"
        "print(json.dumps(out))\n")
    r = subprocess.run([sys.executable, str(fake), SCRIPT], capture_output=True, text=True,
                       env={**os.environ}, timeout=60)
    out = json.loads(r.stdout)
    code, why = out["ours"]
    assert code == 2 and f"port {out['port']} is Mystical's own" in why
    assert out["theirs"] == [0, ""]


def test_every_chat_is_told_whose_the_ports_are():
    from bridge import config
    assert runner._SELF_NOTE in runner._compose_system_prompt()
    assert str(config.LANDING_PORT) in runner._SELF_NOTE and str(config.DASH_PORT) in runner._SELF_NOTE


def test_a_stray_stop_under_launchd_exits_so_launchd_starts_it_again(monkeypatch):
    """KeepAlive answers only an unsuccessful exit: a bare `kill` that shut the bridge
    down cleanly left Mystical down until somebody noticed. `mystical stop` unloads the
    agent, so it stays stopped whatever the exit; the ⟳ re-execs and never exits."""
    import claude_telegram_bridge as entry
    from bridge import state
    monkeypatch.setattr(state, "shutting_down", False)
    monkeypatch.setattr(entry, "_stop_signal", 0)
    monkeypatch.setattr(selfupdate, "restart_requested", False)
    monkeypatch.setenv("XPC_SERVICE_NAME", startup.BRIDGE_LABEL)
    monkeypatch.setattr(os, "getppid", lambda: 1)
    assert entry._stray_exit() is None                            # nothing stopped it
    with pytest.raises(KeyboardInterrupt):
        entry._on_stop_signal(signal.SIGTERM, None)
    assert entry._stray_exit() == entry.STRAY_STOP_EXIT != 0
    monkeypatch.setattr(selfupdate, "restart_requested", True)    # the ⟳'s own SIGINT
    assert entry._stray_exit() is None
    monkeypatch.setattr(selfupdate, "restart_requested", False)
    monkeypatch.setenv("XPC_SERVICE_NAME", "0")                   # by hand in a terminal: Ctrl+C stops it
    assert entry._stray_exit() is None
