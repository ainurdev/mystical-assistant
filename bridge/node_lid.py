"""A MacBook node that stays up with its lid closed, only while it's plugged in.

A lid close sleeps a MacBook whatever power assertion is held (Apple's IOPMLib.h:
the system still sleeps for lid close), so node_peer.Awake's `caffeinate -i` can't
keep a closed node up. Two things can: an external display on power (clamshell
mode), or `pmset disablesleep 1`, which turns sleep off altogether. That one is
global and outlives everything: powerd saves it in
/Library/Preferences/com.apple.PowerManagement.plist, so a MacBook left with it
never sleeps again, after a reboot and on battery in a bag too. So it goes on only
while the node wants it (Settings ▸ Nodes' switch on, on AC power, the node port
open) and off again on battery, when the port closes, when the switch goes off and
when the bridge stops: Amphetamine's closed-display mode, done with pmset.

Only root changes it. One sudoers rule, installed once behind the Mac's own
password, lets this account run exactly `/usr/bin/pmset -a disablesleep 0` and
`… 1` without a password, and nothing else: no wildcard, root the only target.
It is written to a temp file in /etc/sudoers.d whose name has a dot (sudo skips
those), owned root:wheel and 0440, checked with `visudo -cf`, then renamed into
place, so sudo never reads half a file; `visudo -c` checks the whole policy after,
and a failure takes ours out again (a sudoers file that doesn't parse stops sudo
for everyone). The rule is inline in the root script, never read from a file this
account could change between the check and the install. Settings ▸ Nodes asks
through osascript's admin prompt (as bridge/device_setup.py does), `mystical lid
on` through sudo in a terminal. Nothing here sees the password. One file per
account, the uid in its name (some account names have a dot).

The crash net. The setting outlives this process, so something else has to put it
back when the bridge can't: a keeper, this file run as `python -I node_lid.py
keep`, in its own session so launchd's stop of the bridge's process group doesn't
take it along. While sleep is off, a marker beside nodes.json (nodes/lid-hold.json)
names the keeper by a token and carries a lease the bridge renews every 10 s. The
keeper puts sleep back when the lease runs out (the bridge died, hung, or didn't
come back from a restart), as soon as the Mac is on battery once the lease has gone
30 s unrenewed, and on SIGTERM (logout, shutdown, a kill). A marker that's gone
means the bridge let go itself; one naming another token means a newer bridge took
over. Either way it leaves without touching anything. A ⟳ re-executes the bridge
in place: Supervisor.stop() hands over (Hold.hand_over) instead of letting go. The
lease grows to cover `claude update` and the next start, and the next image takes
the marker over, so a closed lid never gets a moment to sleep the Mac mid-restart.

Who owns the setting: with the switch on, the bridge does, and it also turns off a
`pmset disablesleep 1` someone typed, on battery (that's the point of the switch).
With it off, the bridge only puts back what the marker says it turned off.

shortcut: a reboot leaves the setting on and the keeper gone. The bridge starts at
login (RunAtLoad) and sets it right on its first tick; a Mac that reboots and never
runs the bridge again keeps sleep off until `sudo pmset -a disablesleep 0`.

Stdlib only at the top level: the keeper runs this file with -I, without bridge/
on its path.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shlex
import signal
import subprocess
import sys
import threading
import time

PMSET = "/usr/bin/pmset"
SUDO = "/usr/bin/sudo"
OSASCRIPT = "/usr/bin/osascript"
RULES = "/etc/sudoers.d"

LEASE = 120.0  # the keeper puts sleep back once the lease runs out unrenewed
RENEW = 10.0
QUIET = 30.0  # unrenewed this long, the keeper reads the power source itself
HAND_OVER = 600.0  # a ⟳: `claude update` (up to 300 s), then the next start
TICK = 5.0
LOOK_EVERY = 60.0  # SleepDisabled read back this often, in case someone typed pmset
RETRY = 60.0  # after sudo said no, or the keeper wouldn't start

PROMPT = (
    "Mystical wants to keep this Mac awake with its lid closed while it's plugged "
    "in. Your password lets it turn sleep off and back on, and nothing else."
)

_USER = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}")
_setup_lock = threading.Lock()


def _account() -> "tuple[str, int]":
    import pwd

    uid = os.getuid()
    return pwd.getpwuid(uid).pw_name, uid


def rule_file(uid: "int | None" = None) -> str:
    return f"{RULES}/mystical-disablesleep-{os.getuid() if uid is None else uid}"


def rule(user: str) -> str:
    if not _USER.fullmatch(user or ""):
        raise ValueError(f"no sudoers rule for an account named {user!r}")
    return f"{user} ALL=(root) NOPASSWD: {PMSET} -a disablesleep 0, {PMSET} -a disablesleep 1"


def install_script(user: str, uid: int) -> str:
    """The root half, one sh line."""
    dest = shlex.quote(rule_file(uid))
    text = " ".join(
        shlex.quote(s)
        for s in (
            "# Mystical: lets this account turn sleep off and back on, and nothing else.",
            "# Settings > Nodes > AWAKE WITH THE LID CLOSED. Delete this file to take it back.",
            rule(user),
        )
    )
    return (
        f"set -e; /bin/mkdir -p -m 0755 {RULES}; "
        f"t=$(/usr/bin/mktemp {RULES}/.mystical.XXXXXX); "
        "trap '/bin/rm -f \"$t\"' EXIT; "
        f"printf '%s\\n' {text} > \"$t\"; "
        '/usr/sbin/chown root:wheel "$t"; /bin/chmod 0440 "$t"; '
        '/usr/sbin/visudo -cf "$t"; '
        f'/bin/mv -f "$t" {dest}; '
        f"/usr/sbin/visudo -c || {{ /bin/rm -f {dest}; exit 1; }}"
    )


def ready() -> bool:
    return os.path.exists(rule_file())


def _last(text: str) -> str:
    lines = [ln.strip() for ln in (text or "").replace("\r", "\n").splitlines() if ln.strip()]
    return lines[-1] if lines else ""


def _sudo_said(r) -> str:
    said = _last(getattr(r, "stderr", "")) or f"exit {getattr(r, 'returncode', '?')}"
    if "password is required" in said:
        return "sudo asks for a password: the one-time step isn't in place"
    return said


def _applescript(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def set_up_with_prompt(run=subprocess.run) -> dict:
    """Settings ▸ Nodes: the rule, behind macOS's own admin-password prompt on this
    Mac's screen. {"ok", "error"}. A cancelled prompt is osascript's error -128."""
    if not _setup_lock.acquire(blocking=False):
        return {"ok": False, "error": "The password prompt is already up on this Mac."}
    try:
        user, uid = _account()
        ask = "do shell script %s with prompt %s with administrator privileges" % (
            _applescript(install_script(user, uid)),
            _applescript(PROMPT),
        )
        try:
            r = run([OSASCRIPT, "-e", ask], capture_output=True, text=True, timeout=300)
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "Nobody answered the password prompt in 5 minutes."}
        except OSError as e:
            return {"ok": False, "error": f"Can't ask for the password: {e}"}
        if r.returncode != 0:
            if "-128" in (r.stderr or ""):
                return {"ok": False, "error": "Cancelled."}
            return {"ok": False, "error": _last(r.stderr) or "It stopped without saying why."}
        return verify(run)
    finally:
        _setup_lock.release()


def set_up_in_terminal(run=subprocess.run) -> dict:
    """`mystical lid on`: the same script through sudo, which asks in the terminal."""
    user, uid = _account()
    try:
        r = run([SUDO, "/bin/sh", "-c", install_script(user, uid)])
    except OSError as e:
        return {"ok": False, "error": str(e)}
    if r.returncode != 0:
        return {"ok": False, "error": "Not set up: sudo or the check said no (above)."}
    return verify(run)


def verify(run=subprocess.run) -> dict:
    """The rule works: sudo runs pmset without a password. -k ignores a password just
    typed in this terminal, which would pass without the rule. It writes the value
    SleepDisabled already has, so nothing changes."""
    have = "1" if look(run)["sleep_off"] else "0"
    try:
        r = run(
            [SUDO, "-n", "-k", PMSET, "-a", "disablesleep", have],
            capture_output=True,
            text=True,
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError) as e:
        return {"ok": False, "error": str(e)}
    if r.returncode == 0:
        return {"ok": True, "error": None}
    said = _sudo_said(r)
    if "password" in said:
        said = (
            "The rule is in place but sudo still asks for a password: /etc/sudoers "
            "has to read /private/etc/sudoers.d (#includedir), as macOS's own does."
        )
    return {"ok": False, "error": said}


def parse_root(text: str) -> dict:
    """IOPMrootDomain's word on the lid and on sleep."""

    def flag(key: str) -> "bool | None":
        m = re.search(r'"%s" = (Yes|No)' % key, text or "")
        return None if m is None else m.group(1) == "Yes"

    closed, sleeps = flag("AppleClamshellState"), flag("AppleClamshellCausesSleep")
    return {
        "lid": closed is not None or sleeps is not None,
        "closed": bool(closed),
        "lid_sleeps": bool(sleeps),  # No with an external display on power (clamshell mode)
        "sleep_off": bool(flag("SleepDisabled")),
    }


def look(run=subprocess.run) -> dict:
    try:
        r = run(
            ["ioreg", "-r", "-d", "1", "-c", "IOPMrootDomain"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        text = getattr(r, "stdout", "") or ""
    except (OSError, subprocess.SubprocessError):
        text = ""
    return parse_root(text)


def on_power(run=subprocess.run) -> bool:
    try:
        r = run(["pmset", "-g", "ps"], capture_output=True, text=True, timeout=5)
        return "'AC Power'" in (getattr(r, "stdout", "") or "")
    except (OSError, subprocess.SubprocessError):
        return False


def marker() -> str:
    from bridge import node_trust

    return os.path.join(node_trust.cert_dir(), "lid-hold.json")


def _read(path: str) -> "dict | None":
    try:
        with open(path, encoding="utf-8") as f:
            m = json.load(f)
    except (OSError, ValueError):
        return None
    return m if isinstance(m, dict) else None


def _write(path: str, m: dict) -> None:
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(m, f)
    os.replace(tmp, path)


def _gone(path: str) -> None:
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


def _sleep_if_closed(run) -> None:
    """Sleep back on doesn't sleep a lid that closed while it was off: macOS looks at
    the lid when it closes, and when the charger comes off, and both may have passed.
    A closed MacBook on battery sleeps, external display or not (clamshell mode
    needs power), so it goes to sleep here as it would have then."""
    if not look(run)["closed"]:
        return
    try:
        run(["pmset", "sleepnow"], capture_output=True, text=True, timeout=15)
        print("[nodes] on battery with the lid closed: sleeping now", flush=True)
    except (OSError, subprocess.SubprocessError) as e:
        print(f"[nodes] on battery with the lid closed, and can't sleep it: {e}", flush=True)


def _end(k) -> None:
    if k is None or k.poll() is not None:
        return
    k.terminate()
    try:
        k.wait(timeout=5)
    except subprocess.TimeoutExpired:
        k.kill()
        k.wait(timeout=5)


class Hold:
    """The bridge's side: sleep off while wanted, the marker, its lease and the keeper.
    node_peer.Awake calls it under its own lock, from the supervisor's tick."""

    def __init__(self, run=subprocess.run, popen=subprocess.Popen, path=None, clock=time.time):
        self._run, self._popen, self._clock = run, popen, clock
        self._path = path  # None: marker(), looked up each time (the state dir can move)
        self._keeper = None
        self._token = ""
        self._renewed = 0.0
        self._seen: "bool | None" = None  # SleepDisabled as last read or set
        self._seen_at = 0.0
        self._retry_at = 0.0
        self._old = 0  # a keeper from before a ⟳: this process's child, reaped once gone
        self._said = ""
        self.error = ""

    @property
    def path(self) -> str:
        return self._path or marker()

    def held(self) -> bool:
        return bool(self._token) and self._seen is True

    def state(self) -> dict:
        return {"held": self.held(), "error": self.error}

    def set(self, want: bool, owner: bool, unplugged: bool = False) -> None:
        """want: sleep off now. owner: the switch is on, so sleep goes back on even
        where something other than this bridge turned it off. unplugged: on battery,
        where a closed MacBook sleeps (_off)."""
        self._reap()
        try:
            if want:
                self._on()
            elif owner or self._token or os.path.exists(self.path):
                self._off(unplugged)
        except OSError as e:  # an unwritable state dir: said, and tried again in a minute
            self._fail(f"can't keep the lid marker: {e}")

    def stop(self, owner: bool) -> None:
        """The bridge stops: sleep back on where it's ours to put back, read afresh
        rather than from a minute ago."""
        self._seen, self._retry_at = None, 0.0
        self.set(False, owner)

    def hand_over(self) -> None:
        """A ⟳: sleep stays off and the keeper stays up, on a lease long enough for the
        next image to take the marker over."""
        if self._token:
            self._lease(self._clock() + HAND_OVER)

    def _sleep_off(self) -> bool:
        now = self._clock()
        if self._seen is None or now - self._seen_at >= LOOK_EVERY:
            self._seen, self._seen_at = look(self._run)["sleep_off"], now
        return self._seen

    def _on(self) -> None:
        now = self._clock()
        m = _read(self.path)
        ours = bool(self._token) and m is not None and m.get("keeper") == self._token
        if not ours or self._keeper is None or self._keeper.poll() is not None:
            if now < self._retry_at:
                return  # the last keeper wouldn't start: no sleep off without one
            if self._token and not ours:
                self._seen = None  # the keeper put sleep back, or the marker went away
            if not self._start(m):
                return
        elif now - self._renewed >= RENEW:
            self._lease(now + LEASE)
        if not self._sleep_off() and now >= self._retry_at and self._pmset(1):
            self._say("[nodes] on power with the node port open: closing the lid won't sleep this Mac")

    def _start(self, old: "dict | None") -> bool:
        """Marker, then keeper, then (in _on) sudo: from the moment sleep can be off, a
        keeper is watching."""
        self._adopt(old)
        _end(self._keeper)
        self._keeper, self._token = None, ""
        now = self._clock()
        token = secrets.token_hex(8)
        m = {"keeper": token, "bridge": os.getpid(), "pid": 0, "since": now, "at": now, "until": now + LEASE}
        _write(self.path, m)
        try:
            k = self._popen(
                [sys.executable, "-I", os.path.abspath(__file__), "keep", self.path, token, "--",
                 SUDO, "-n", PMSET, "-a", "disablesleep", "0"],
                stdin=subprocess.DEVNULL,
                start_new_session=True,
            )
        except OSError as e:
            _gone(self.path)
            self._fail(f"can't start the lid keeper: {e}")
            return False
        self._keeper, self._token, self._renewed = k, token, now
        m["pid"] = k.pid
        _write(self.path, m)
        return True

    def _adopt(self, old: "dict | None") -> None:
        """A marker this process left before a ⟳: its keeper is this process's child
        (exec keeps the pid and the children). It sees the new token or the marker gone
        and leaves, and is reaped here. One from another process (a crash, a reboot)
        isn't ours to wait on: launchd reaps it."""
        if not old or old.get("bridge") != os.getpid() or old.get("keeper") == self._token:
            return
        pid = old.get("pid")
        if isinstance(pid, int) and pid > 0:
            self._old = pid

    def _lease(self, until: float) -> None:
        m = _read(self.path)
        if m is None or m.get("keeper") != self._token:
            return
        now = self._clock()
        m.update(at=now, until=until)
        _write(self.path, m)
        self._renewed = now

    def _off(self, unplugged: bool = False) -> None:
        if self._sleep_off():
            if self._clock() < self._retry_at or not self._pmset(0):
                return  # the marker stays: it's still ours to put back, a minute from now
            self._say("[nodes] sleep back to this Mac's own settings: closing the lid sleeps it")
            if unplugged:
                _sleep_if_closed(self._run)
        self._adopt(_read(self.path))
        _gone(self.path)
        k, self._keeper, self._token = self._keeper, None, ""
        _end(k)  # the marker is gone, so it leaves without touching sleep

    def _pmset(self, value: int) -> bool:
        try:
            r = self._run(
                [SUDO, "-n", PMSET, "-a", "disablesleep", str(value)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            ok, why = r.returncode == 0, "" if r.returncode == 0 else _sudo_said(r)
        except (OSError, subprocess.SubprocessError) as e:
            ok, why = False, str(e)
        if ok:
            self._seen, self._seen_at, self._retry_at, self.error = bool(value), self._clock(), 0.0, ""
            return True
        self._fail(f"can't turn sleep {'off' if value else 'back on'}: {why}")
        return False

    def _fail(self, error: str) -> None:
        self.error = error
        self._retry_at = self._clock() + RETRY
        self._say(f"[nodes] {error}")

    def _reap(self) -> None:
        if not self._old:
            return
        try:
            done, _ = os.waitpid(self._old, os.WNOHANG)
        except ChildProcessError:
            done = self._old
        if done:
            self._old = 0

    def _say(self, line: str) -> None:
        if line != self._said:
            print(line)
            self._said = line


# ── the keeper ───────────────────────────────────────────────────────────────


def _put_back(path: str, token: str, restore: "list[str]", run) -> bool:
    try:
        r = run(restore, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        ok, why = r.returncode == 0, _sudo_said(r)
    except (OSError, subprocess.SubprocessError) as e:
        ok, why = False, str(e)
    if ok:
        m = _read(path)
        if m is None or m.get("keeper") == token:
            _gone(path)
    print("[nodes] lid keeper: sleep back on" if ok else f"[nodes] lid keeper: can't put sleep back: {why}", flush=True)
    return ok


def _mine(path: str, token: str) -> bool:
    """Whether the marker still names this keeper. One there but unreadable counts:
    nothing then says the bridge is still holding, so sleep goes back."""
    try:
        with open(path, encoding="utf-8") as f:
            m = json.load(f)
    except FileNotFoundError:
        return False
    except (OSError, ValueError):
        return True
    return not isinstance(m, dict) or m.get("keeper", token) == token


def _when(m: dict, key: str) -> float:
    """A time from the marker; anything else is the distant past, so a marker that
    lost its lease puts sleep back rather than stopping the keeper."""
    try:
        return float(m.get(key) or 0)
    except (TypeError, ValueError):
        return 0.0


def keep(path: str, token: str, restore: "list[str]", run=subprocess.run, clock=time.time,
         pause=time.sleep, power=None) -> str:
    """The keeper's loop. Returns why it ended."""
    power = power or (lambda: on_power(run))
    while True:
        if not os.path.exists(path):
            return "released"
        if not _mine(path, token):
            return "replaced"
        m = _read(path) or {}
        now = clock()
        if now >= _when(m, "until"):
            _put_back(path, token, restore, run)
            return "lapsed"
        if now - _when(m, "at") >= QUIET and not power():
            if _put_back(path, token, restore, run):
                _sleep_if_closed(run)
            return "battery"
        pause(TICK)


class _Signalled(Exception):
    pass


def _main(argv: "list[str]") -> int:
    if len(argv) < 5 or argv[0] != "keep" or argv[3] != "--":
        print("usage: node_lid.py keep <marker> <token> -- <command that puts sleep back>", file=sys.stderr)
        return 2
    path, token, restore = argv[1], argv[2], argv[4:]
    stops = (signal.SIGTERM, signal.SIGHUP, signal.SIGINT)

    def signalled(signum, frame):
        raise _Signalled()

    for s in stops:
        signal.signal(s, signalled)
    print(f"[nodes] lid keeper {os.getpid()}: sleep goes back on if the bridge goes quiet", flush=True)
    try:
        keep(path, token, restore)
    except _Signalled:
        for s in stops:
            signal.signal(s, signal.SIG_IGN)
        if _mine(path, token):  # the bridge didn't let go: a logout, a shutdown, a kill
            _put_back(path, token, restore, subprocess.run)
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
