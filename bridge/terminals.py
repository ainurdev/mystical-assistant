"""Interactive terminals: the right rail's TERMINALS and the file window's drawer,
one registry of PTYs, keyed by id.

A terminal here is the user's own, not an agent's. It runs their login shell
($SHELL, else the account's), started as a login shell (argv0 "-zsh", what
login(1) and macOS's Terminal do), so the profile and rc files run as they do
in a terminal on the desktop: the prompt (starship), the plugins
(zsh-autosuggestions), the PATH they build. Its other end is xterm.js over a
websocket (term_stream.py), so line editing, curses apps, colour and the
alternate screen all work.

Its environment is the desktop session's, not the bridge's (user_env). The
bridge is a service: run.sh loads .env into it (the bot token, the dashboard
token) and systemd adds its bookkeeping (INVOCATION_ID, JOURNAL_STREAM). None of
that belongs in a shell you type into, so it is dropped, and on Linux the user
manager's environment, which the desktop imports (DISPLAY, WAYLAND_DISPLAY,
XDG_*, SSH_AUTH_SOCK), fills in, so `xdg-open` and `wl-copy` work from it. PATH
is the session's, then the bridge's entries it lacks. TERM and COLORTERM say
what is on the other end; LANG gets a UTF-8 default when nothing set one
(launchd sets none, and a C locale breaks every wide glyph of a prompt).

Where it starts: a project's checkout (the branch's worktree, which the caller
resolves) or home. A project's virtualenv goes first on PATH, as `activate`
would, minus the prompt. Home never gets one.

When it starts: one opened for a window (the dashboard's, `wait`) forks at once
but holds the shell back until that window says its size (resize), or for
START_WAIT. A shell draws its first prompt and runs its rc files at the size it
starts with, and xterm.js knows its own only once it is on screen: started at
the guess, zsh's end-of-line mark and whatever the rc files print (a banner)
wrap at the wrong width and stay on screen. The child also sets back what Python
ignores (SIGPIPE, SIGXFSZ), as subprocess does: an ignored signal survives
exec, and a shell that keeps it (bash) hands it to every command, so `yes |
head -1` would print "Broken pipe".

Detached is not dead. Closing a tab only drops its socket; a terminal ends when
its shell does (exit, Ctrl+D) or when it is killed (TERMINALS' ×, the drawer's).
There is no idle reaper (there was one, at 30 minutes): the rail lists every
terminal, so none is lost out of sight. The last REPLAY bytes of output are kept
and replayed to a new attachment, so a tab opened again shows its screen rather
than nothing. That is not history: a terminal is the bridge's child and ends
with it (a restart, ⟳ go-live).

Who may touch one (may): this machine's dashboard, every terminal. A paired
device coming through the node port (node_peer.py) only the ones it opened
(`owner` "node:<device>"), as with a chat (dashboard/server.py _via_owns),
unless it is one of the owner's own devices at admin.

Only the reader thread closes a PTY's master: close() wakes it through a pipe
rather than closing the fd under it, and every other use of the fd holds
_fd_lock and checks it is still open. A read or write on a closed fd number can
land on whatever file the threaded server opened under that number next.

Same trust boundary as the rest of the dashboard (a caller who can drive Claude
here can already run shell commands). Stdlib only; Unix only (a PTY): the
Windows bridge runs in WSL, where home is the WSL home.
"""

import fcntl
import os
import pty
import pwd
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import threading
import time
import uuid

from bridge.browser import rel

# A runaway guard, not a working limit: the rail lists them all, each one a
# shell and a thread.
MAX_TERMS = 32
# Output kept for the next attachment to replay (a reopened tab's screen).
REPLAY = 256 * 1024
# How long a shell opened for a window waits for that window's size before it
# starts at the size it was opened with. A window says it as soon as its socket
# opens, a paired machine's through the relay: well under this.
START_WAIT = 3.0
# Signals a key sends (Ctrl+C, Ctrl+\, Ctrl+Z): ignored while a shell waits to
# start, so a key pressed then neither ends it nor stops it.
_KEY_SIGNALS = (signal.SIGINT, signal.SIGQUIT, signal.SIGTSTP)
# Back to their defaults before the exec: what Python ignores, the keys' signals,
# and the two that end a terminal (close() sends SIGHUP).
_DEFAULT_SIGNALS = (signal.SIGPIPE, signal.SIGXFSZ, signal.SIGHUP, signal.SIGTERM) + _KEY_SIGNALS

# Websocket close codes a client acts on (term_stream.py sends them).
EXITED = 4001   # the shell ended: exit, Ctrl+D, or killed
UNREACHABLE = 4002  # the paired machine it is on didn't answer
REFUSED = 4003  # not this device's terminal, or its access doesn't include terminals
GONE = 4004     # no such terminal (the bridge restarted since, or it ended)

_terms: "dict[str, Term]" = {}
_lock = threading.Lock()

# What a service carries that a shell of yours doesn't: systemd's and launchd's
# bookkeeping, the directory the service was started in, the depth of the
# shell that started it, and the markers of a Claude Code session.
_SERVICE = {
    "INVOCATION_ID", "JOURNAL_STREAM", "MANAGERPID", "MANAGERPIDFDID", "SYSTEMD_EXEC_PID",
    "MEMORY_PRESSURE_WATCH", "MEMORY_PRESSURE_WRITE", "NOTIFY_SOCKET", "WATCHDOG_PID",
    "WATCHDOG_USEC", "LISTEN_PID", "LISTEN_FDS", "LISTEN_FDNAMES", "XPC_SERVICE_NAME",
    "XPC_FLAGS", "PWD", "OLDPWD", "SHLVL", "_", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT",
    "TERM_PROGRAM_VERSION", "VIRTUAL_ENV", "PYTHONHOME",
}
# Never dropped, even when .env names them: without these a shell is broken.
_KEEP = {"PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TZ", "TMPDIR"}
_DOTENV = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def _rel(path: str) -> str:
    try:
        return rel(path)
    except Exception:  # noqa: BLE001
        return path


def venv_dir(cwd: str) -> str:
    """The project's virtualenv directory name, or "" when it has none. Same two
    conventions fmt.py already looks for when resolving project-local tools."""
    for name in (".venv", "venv"):
        if os.path.isfile(os.path.join(cwd, name, "bin", "python")):
            return name
    return ""


def login_shell() -> str:
    """The user's shell: $SHELL (systemd and launchd set it from the account),
    else the account's own, else /bin/sh."""
    for sh in (os.environ.get("SHELL") or "", _account_shell()):
        if sh and os.path.isabs(sh) and os.access(sh, os.X_OK):
            return sh
    return "/bin/sh"


def _account_shell() -> str:
    try:
        return pwd.getpwuid(os.getuid()).pw_shell or ""
    except (KeyError, OSError):
        return ""


def home_dir() -> str:
    return os.path.realpath(os.path.expanduser("~"))


def _dotenv_keys(path: str = "") -> set:
    """The names run.sh loaded from .env: the bridge's settings and secrets."""
    keys = set()
    try:
        with open(path or _DOTENV, encoding="utf-8", errors="replace") as f:
            for line in f:
                m = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
                if m:
                    keys.add(m.group(1))
    except OSError:
        pass
    return keys - _KEEP


_ESC = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b", "f": "\f", "v": "\v",
        "e": "\x1b", "E": "\x1b", "\\": "\\", "'": "'", '"': '"', "?": "?"}


def _unquote(v: str) -> str:
    """A value as `systemctl show-environment` prints it: as is, or $'...' with
    C escapes when it holds whitespace or shell characters."""
    if not (len(v) >= 3 and v.startswith("$'") and v.endswith("'")):
        return v
    s, out, i = v[2:-1], bytearray(), 0
    while i < len(s):
        c = s[i]
        if c != "\\" or i + 1 == len(s):
            out += c.encode()
            i += 1
            continue
        n = s[i + 1]
        if n in _ESC:
            out += _ESC[n].encode()
            i += 2
        elif n == "x" and (m := re.match(r"[0-9a-fA-F]{1,2}", s[i + 2:])):
            out.append(int(m.group(0), 16))
            i += 2 + len(m.group(0))
        elif m := re.match(r"[0-7]{1,3}", s[i + 1:]):
            out.append(int(m.group(0), 8) & 0xFF)
            i += 1 + len(m.group(0))
        else:
            out += ("\\" + n).encode()
            i += 2
    return out.decode("utf-8", "replace")


def session_env() -> dict:
    """The desktop session's environment, as the systemd user manager holds it
    (what the desktop imported into it). {} off Linux or without systemd."""
    if not sys.platform.startswith("linux") or not shutil.which("systemctl"):
        return {}
    try:
        out = subprocess.run(["systemctl", "--user", "show-environment"],
                             capture_output=True, text=True, timeout=3)
    except (OSError, subprocess.SubprocessError):
        return {}
    if out.returncode != 0:
        return {}
    env = {}
    for line in out.stdout.splitlines():
        k, sep, v = line.partition("=")
        if sep and _NAME.fullmatch(k):
            env[k] = _unquote(v)
    return env


def _join_path(first: str, then: str) -> str:
    seen, out = set(), []
    for p in (first + os.pathsep + then).split(os.pathsep):
        if p and p not in seen:
            seen.add(p)
            out.append(p)
    return os.pathsep.join(out)


def user_env(cwd: str = "", venv: str = "", base: "dict | None" = None,
             session: "dict | None" = None, dotenv: "set | None" = None) -> dict:
    """The environment a terminal of the user's starts with (the module docstring
    says why). `base`, `session` and `dotenv` are for tests."""
    base = dict(os.environ) if base is None else base
    session = session_env() if session is None else session
    drop = _SERVICE | (_dotenv_keys() if dotenv is None else dotenv - _KEEP)
    env = {k: v for k, v in base.items() if k not in drop}
    sess = {k: v for k, v in session.items() if k not in drop}
    path = _join_path(sess.get("PATH", ""), env.get("PATH", ""))
    env.update(sess)
    if path:
        env["PATH"] = path
    # The bridge runs as a unit with no TERM of its own, and a shell that can't
    # name its terminal writes broken colour (zsh turns %F{238} into \e[3238m).
    # The other end of this PTY is xterm.js.
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env["TERM_PROGRAM"] = "mystical"
    if not any(env.get(k) for k in ("LC_ALL", "LC_CTYPE", "LANG")):
        env["LANG"] = "en_US.UTF-8" if sys.platform == "darwin" else "C.UTF-8"
    if cwd and venv:
        # What `source .venv/bin/activate` does, minus the prompt string.
        env["VIRTUAL_ENV"] = os.path.join(cwd, venv)
        env["PATH"] = os.path.join(cwd, venv, "bin") + os.pathsep + env.get("PATH", "")
    return env


def _clamp(n, lo: int, hi: int, default: int) -> int:
    try:
        return max(lo, min(hi, int(n)))
    except (TypeError, ValueError):
        return default


def _become_shell(cwd: str, go_r: int, go_w: int, shell: str, argv: list, env: dict) -> None:
    """The child's side of Term(), between the fork and the exec: system calls only
    (the fork copied one thread of a threaded server, so no lock, no process, no
    import). A kill ends it while it waits; a key's signal doesn't. The keys'
    signals arrive blocked (Term blocks them across the fork): one typed before
    the ignores below are in place waits, and ignoring it then drops it. Unblocked
    from the start, a Ctrl+\\ sent with the tab's first bytes killed the child
    before it got here (macOS, where the fork's way to here is slow)."""
    for s in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(s, signal.SIG_DFL)
    for s in _KEY_SIGNALS:
        signal.signal(s, signal.SIG_IGN)
    signal.pthread_sigmask(signal.SIG_UNBLOCK, _KEY_SIGNALS)
    os.close(go_w)
    try:
        os.chdir(cwd)
    except OSError:
        pass
    os.read(go_r, 1)                             # go(), or b"" once the bridge is gone
    for s in _DEFAULT_SIGNALS:
        signal.signal(s, signal.SIG_DFL)
    os.execve(shell, argv, env)


class Term:
    def __init__(self, cwd: str, project: str = "", cols: int = 80, rows: int = 24, *,
                 owner: str = "", branch: str = "", home: bool = False, wait: bool = False):
        self.id = uuid.uuid4().hex[:12]
        self.cwd = cwd
        self.project = project
        self.branch = branch
        self.home = home
        self.owner = owner
        self.cols = _clamp(cols, 2, 1000, 80)
        self.rows = _clamp(rows, 1, 500, 24)
        self.created = time.time()
        self.alive = True
        self.last_detached = 0.0
        self.venv = "" if home else venv_dir(cwd)
        self.shell = login_shell()
        self._subs: set = set()                  # {(send, on_close)}
        self._subs_lock = threading.Lock()
        self._fd_lock = threading.RLock()
        self._master_closed = False
        self._replay = bytearray()
        # Before the fork: nothing in the child may start a process or take a lock.
        env = user_env(cwd, self.venv)
        argv = ["-" + os.path.basename(self.shell)]
        self._wake_r, self._wake_w = os.pipe()
        go_r, self._go = os.pipe()               # go() writes it: the shell may start
        # Blocked across the fork, so the child can't die of a key before it ignores
        # them (_become_shell); this thread's mask only, and back at once.
        was = signal.pthread_sigmask(signal.SIG_BLOCK, _KEY_SIGNALS)
        try:
            self.pid, self.master = pty.fork()
        except OSError:
            signal.pthread_sigmask(signal.SIG_SETMASK, was)
            for fd in (self._wake_r, self._wake_w, go_r, self._go):
                os.close(fd)
            raise
        if self.pid == 0:                        # child: wait for go(), then become the shell
            try:
                _become_shell(cwd, go_r, self._go, self.shell, argv, env)
            finally:
                os._exit(127)
        signal.pthread_sigmask(signal.SIG_SETMASK, was)
        # The fork leaves it open to every git the bridge starts (git._run), and one that stays up
        # (core.fsmonitor's daemon) kept the shell and its dev server running past a restart.
        os.set_inheritable(self.master, False)
        os.close(go_r)
        self._set_winsize(self.cols, self.rows)
        threading.Thread(target=self._read_loop, daemon=True, name=f"term-{self.id}").start()
        if not wait:
            self.go()
        else:                                    # resize() starts it; no window, this does
            timer = threading.Timer(START_WAIT, self.go)
            timer.daemon = True
            timer.start()

    @property
    def started(self) -> bool:
        return self._go < 0

    def go(self) -> None:
        """Let the shell start, at the size the PTY has now. Once; later calls do nothing."""
        with self._fd_lock:
            fd, self._go = self._go, -1
        if fd < 0:
            return
        try:
            os.write(fd, b"g")
        except OSError:
            pass
        os.close(fd)

    def _set_winsize(self, cols: int, rows: int) -> None:
        with self._fd_lock:
            if self._master_closed:
                return
            try:
                fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
            except OSError:
                pass

    def write(self, data: bytes) -> bool:
        with self._fd_lock:
            if self._master_closed or not self.alive:
                return False
            try:
                view = memoryview(data)
                while view:
                    n = os.write(self.master, view)
                    view = view[n:]
                return True
            except OSError:
                return False

    def wake(self) -> None:
        """End the read loop (close() and the end of the bridge): it closes the master."""
        try:
            os.write(self._wake_w, b"x")
        except OSError:
            pass

    def _close_fds(self) -> None:
        with self._fd_lock:
            if self._master_closed:
                return
            self._master_closed = True
            fds = [self.master, self._wake_r, self._wake_w]
            if self._go >= 0:                    # it ended still waiting to start
                fds.append(self._go)
                self._go = -1
            for fd in fds:
                try:
                    os.close(fd)
                except OSError:
                    pass

    def _keep(self, data: bytes) -> None:
        """Add output to the replay, cut to REPLAY at a line's start, so the
        replay never opens inside an escape sequence or a character."""
        buf = self._replay
        buf += data
        if len(buf) > REPLAY:
            del buf[: len(buf) - REPLAY]
            nl = buf.find(b"\n", 0, 8192)
            if nl >= 0:
                del buf[: nl + 1]

    def _wait(self) -> bool:
        """Block until the master has output (True) or close() woke the loop (False).
        poll on Linux: select can't take an fd past 1024, and a busy bridge has many.
        select elsewhere: macOS's poll doesn't take a tty."""
        if sys.platform.startswith("linux"):
            p = select.poll()
            p.register(self.master, select.POLLIN | select.POLLPRI)
            p.register(self._wake_r, select.POLLIN)
            ready = {fd for fd, _ in p.poll()}
        else:
            ready = set(select.select([self.master, self._wake_r], [], [])[0])
        return self._wake_r not in ready

    def _read_loop(self) -> None:
        while True:
            try:
                if not self._wait():
                    break
            except (OSError, ValueError):
                break
            try:
                data = os.read(self.master, 65536)
            except OSError:
                data = b""
            if not data:
                break
            with self._subs_lock:
                self._keep(data)
                subs = list(self._subs)
            for sub in subs:
                try:
                    ok = sub[0](data)
                except Exception:  # noqa: BLE001
                    ok = False
                if ok is False:                  # a socket that can't take it any more
                    with self._subs_lock:
                        self._subs.discard(sub)
        self.alive = False
        with self._subs_lock:
            subs = list(self._subs)
            self._subs.clear()
        for _, on_close in subs:
            if on_close:
                try:
                    on_close()
                except Exception:  # noqa: BLE001
                    pass
        # The shell exited on its own (exit, Ctrl+D) or was killed: drop it so a
        # reconnect hears GONE, close the master, and reap the child (no zombie).
        with _lock:
            if _terms.get(self.id) is self:
                _terms.pop(self.id, None)
        self._close_fds()
        self._reap()

    def _reap(self) -> None:
        for _ in range(50):
            try:
                pid, _ = os.waitpid(self.pid, os.WNOHANG)
                if pid:
                    return
            except OSError:
                return
            time.sleep(0.02)
        try:
            os.killpg(self.pid, signal.SIGKILL)
        except OSError:
            pass
        try:
            os.waitpid(self.pid, 0)
        except OSError:
            pass

    def attach(self, send, on_close=None, replay: bool = False):
        """Register a sink. With `replay`, the output kept so far goes to it first
        (`send(data, True)`), under the same lock the reader takes to add new output,
        so the sink sees every byte once and in order."""
        sub = (send, on_close)
        with self._subs_lock:
            if not self.alive:
                return None
            if replay:
                try:
                    send(bytes(self._replay), True)
                except Exception:  # noqa: BLE001
                    return None
            self._subs.add(sub)
        self.last_detached = 0.0
        return sub

    def detach(self, sub) -> None:
        with self._subs_lock:
            self._subs.discard(sub)
            empty = not self._subs
        if empty:
            self.last_detached = time.time()

    def attached(self) -> int:
        with self._subs_lock:
            return len(self._subs)

    def foreground(self) -> int:
        """The PTY's foreground process group: the shell at its prompt, else what it runs."""
        if not self._fd_lock.acquire(timeout=0.05):
            return self.pid
        try:
            if self._master_closed:
                return self.pid
            return os.tcgetpgrp(self.master)
        except OSError:
            return self.pid
        finally:
            self._fd_lock.release()


def _shell_name(path: str) -> str:
    return os.path.basename(path).lstrip("-")


def _names(pids: "list[int]") -> "dict[int, str]":
    """What each process is called (zsh, vim, npm): /proc on Linux, one ps elsewhere."""
    out: "dict[int, str]" = {}
    if not pids:
        return out
    if os.path.isdir("/proc/self"):
        for p in pids:
            try:
                with open(f"/proc/{p}/comm", encoding="utf-8", errors="replace") as f:
                    out[p] = f.read().strip()
            except OSError:
                pass
        return out
    try:
        res = subprocess.run(["ps", "-o", "pid=,comm=", "-p", ",".join(str(p) for p in pids)],
                             capture_output=True, text=True, timeout=2)
    except (OSError, subprocess.SubprocessError):
        return out
    for line in res.stdout.splitlines():
        pid, _, comm = line.strip().partition(" ")
        if pid.isdigit():
            out[int(pid)] = _shell_name(comm.strip())
    return out


def _mac_cwd(pid: int) -> "str | None":
    """A process's working folder on macOS, which has no /proc: libproc's
    proc_pidinfo(PROC_PIDVNODEPATHINFO) fills a proc_vnodepathinfo, whose first
    member is the cwd's vnode_info_path: a 152-byte vnode_info, then the path
    (MAXPATHLEN). One call, no subprocess (lsof is ~50 ms a terminal per list)."""
    import ctypes
    import ctypes.util
    global _libproc
    if _libproc is None:
        _libproc = ctypes.CDLL(ctypes.util.find_library("proc") or "/usr/lib/libproc.dylib")
    buf = ctypes.create_string_buffer(2 * (152 + 1024))
    if _libproc.proc_pidinfo(pid, 9, ctypes.c_uint64(0), buf, ctypes.sizeof(buf)) <= 0:
        return None
    return buf.raw[152:152 + 1024].split(b"\0", 1)[0].decode("utf-8", "replace") or None


_libproc = None


def _cwd_now(t: Term) -> str:
    """Where the shell is now: /proc on Linux, libproc on macOS, else where it started."""
    try:
        if sys.platform == "darwin":
            return _mac_cwd(t.pid) or t.cwd
        return os.readlink(f"/proc/{t.pid}/cwd")
    except (OSError, AttributeError):
        return t.cwd


def tilde(path: str, home: str = "") -> str:
    home = home or home_dir()
    if path == home:
        return "~"
    if path.startswith(home + os.sep):
        return "~" + path[len(home):]
    return path


# ── who may touch one ────────────────────────────────────────────────────────


def owner_for(via: "str | None") -> str:
    return f"node:{via}" if via else ""


def may(t: "Term | dict | None", via: "str | None") -> bool:
    """Whether a request may see, use or kill this terminal: always from this
    machine; through the node port, only the device's own, unless it is one of
    the owner's own devices at admin (dashboard/server.py _via_owns says why)."""
    if t is None:
        return False
    if not via:
        return True
    owner = t["owner"] if isinstance(t, dict) else t.owner
    if owner == owner_for(via):
        return True
    from bridge import node_trust
    p = node_trust.peer(via) or {}
    return p.get("kind") == "mine" and p.get("level") == "admin"


def get(tid: str) -> "Term | None":
    with _lock:
        return _terms.get(tid)


# ── the registry ─────────────────────────────────────────────────────────────


def create(cwd: str, project: str = "", cols: int = 80, rows: int = 24, *,
           owner: str = "", branch: str = "", home: bool = False, wait: bool = False) -> dict:
    """Start a shell in `cwd`, tagged with `project` (the drawer lists a
    project's) and `branch`. `home`: it was asked for in the home folder.
    `wait`: a window is about to show it, and its shell starts at the size that
    window says (resize), or after START_WAIT at `cols` × `rows`."""
    with _lock:
        if len(_terms) >= MAX_TERMS:
            return {"error": f"{MAX_TERMS} terminals are open: close one first"}
    try:
        t = Term(cwd, project, cols, rows, owner=owner, branch=branch, home=home, wait=wait)
    except Exception as e:  # noqa: BLE001
        return {"error": f"couldn't start a shell: {e}"}
    with _lock:
        _terms[t.id] = t
    return {"id": t.id, "project": project, "branch": branch, "home": home, "cwd": cwd,
            "cwd_rel": "" if home else _rel(cwd), "venv": t.venv, "shell": _shell_name(t.shell)}


def info(project: "str | None" = None, via: "str | None" = None) -> list:
    """Live terminals, oldest first; with `project`, only those tagged with it.
    Each says what runs in it now (`title`: its foreground program) and where
    its shell is (`where`, ~ for home)."""
    with _lock:
        terms = [t for t in _terms.values() if t.alive]
    terms = [t for t in terms if (project is None or t.project == project) and may(t, via)]
    terms.sort(key=lambda t: t.created)
    fg = {t.id: t.foreground() for t in terms}
    names = _names(sorted(set(fg.values())))
    home = home_dir()
    peers: "dict[str, str]" = {}
    mine = owner_for(via)
    out = []
    for t in terms:
        by = ""
        # Who opened it, when that isn't whoever asks: a device sees its own as its own.
        if t.owner.startswith("node:") and t.owner != mine:
            dev = t.owner[len("node:"):]
            if dev not in peers:
                from bridge import node_trust
                peers[dev] = str((node_trust.peer(dev) or {}).get("name") or "another device")
            by = peers[dev]
        now = _cwd_now(t)
        out.append({
            "id": t.id, "project": t.project, "branch": t.branch, "home": t.home,
            "cwd": t.cwd, "cwd_rel": "" if t.home else _rel(t.cwd),
            # Waiting to start, its process is still a copy of the bridge's.
            "where": tilde(now, home), "title": (t.started and names.get(fg[t.id])) or _shell_name(t.shell),
            "shell": _shell_name(t.shell), "cols": t.cols, "rows": t.rows,
            "created": t.created, "alive": t.alive, "venv": t.venv,
            "attached": t.attached(), "by": by,
        })
    return out


def attach(tid: str, send, on_close=None, replay: bool = False):
    """Register a sink for this terminal's output. Returns a token for detach()."""
    t = get(tid)
    return t.attach(send, on_close, replay) if t else None


def detach(tid: str, sub) -> None:
    t = get(tid)
    if t and sub is not None:
        t.detach(sub)


def write(tid: str, data: bytes) -> bool:
    t = get(tid)
    return bool(t) and t.write(data)


def resize(tid: str, cols: int, rows: int) -> bool:
    t = get(tid)
    if not t:
        return False
    t.cols, t.rows = _clamp(cols, 2, 1000, t.cols), _clamp(rows, 1, 500, t.rows)
    t._set_winsize(t.cols, t.rows)
    t.go()                                       # the first size a window says starts its shell
    return True


def close(tid: str, via: "str | None" = None) -> dict:
    """Kill a terminal: SIGHUP to its process group, as a terminal window
    closing does, then the read loop closes the master and reaps the shell."""
    with _lock:
        t = _terms.get(tid)
        if not t or not may(t, via):
            return {"ok": False, "error": "no such terminal"}
        _terms.pop(tid, None)
    t.alive = False
    try:
        os.killpg(t.pid, signal.SIGHUP)
    except OSError:
        pass
    t.wake()
    return {"ok": True}


def _sweep_loop() -> None:
    """A terminal whose loop died without dropping it (it shouldn't) leaves the list."""
    while True:
        time.sleep(60)
        with _lock:
            dead = [tid for tid, t in _terms.items() if not t.alive]
        for tid in dead:
            close(tid)


threading.Thread(target=_sweep_loop, daemon=True, name="term-sweep").start()
