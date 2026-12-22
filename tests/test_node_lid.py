"""AWAKE WITH THE LID CLOSED (bridge/node_lid.py): the sudoers rule and the script that
installs it, sleep turned off only while wanted, the hand-over across a ⟳, and the
keeper that turns sleep back on when the bridge can't.
Run: python -m pytest tests/test_node_lid.py -q"""

import json
import os
import signal
import subprocess
import sys
import time

import pytest

from bridge import node_lid

OK = subprocess.CompletedProcess


class Mac:
    """ioreg, pmset and sudo, as node_lid asks them."""

    def __init__(self, sleep_off=False, closed=False, ac=True, sudo_ok=True):
        self.sleep_off, self.closed, self.ac, self.sudo_ok = sleep_off, closed, ac, sudo_ok
        self.calls = []

    def __call__(self, cmd, **kw):
        cmd = list(cmd)
        self.calls.append(cmd)
        if cmd[0] == "ioreg":
            yes = lambda b: "Yes" if b else "No"  # noqa: E731
            return OK(cmd, 0, f'"AppleClamshellState" = {yes(self.closed)}\n"AppleClamshellCausesSleep" = Yes\n'
                              f'"SleepDisabled" = {yes(self.sleep_off)}\n', "")
        if cmd == ["pmset", "-g", "ps"]:
            return OK(cmd, 0, f"Now drawing from '{'AC' if self.ac else 'Battery'} Power'", "")
        if cmd == ["pmset", "sleepnow"]:
            return OK(cmd, 0, "Sleeping now...", "")
        assert cmd[0] == node_lid.SUDO and cmd[-4:-1] == [node_lid.PMSET, "-a", "disablesleep"], cmd
        if not self.sudo_ok:
            return OK(cmd, 1, "", "sudo: a password is required\n")
        self.sleep_off = cmd[-1] == "1"
        return OK(cmd, 0, "", "")

    def sudo(self):
        return [c[-1] for c in self.calls if c[0] == node_lid.SUDO]

    def slept(self):
        return ["pmset", "sleepnow"] in self.calls


class Keepers:
    def __init__(self, fail=False):
        self.made, self.fail = [], fail

    def __call__(self, cmd, **kw):
        if self.fail:
            raise OSError("no python")
        k = Keeper(cmd, kw, 99990 - len(self.made))
        self.made.append(k)
        return k


class Keeper:
    def __init__(self, cmd, kw, pid):
        self.cmd, self.kw, self.pid, self.code = cmd, kw, pid, None

    def poll(self):
        return self.code

    def terminate(self):
        self.code = -15

    def wait(self, timeout=None):
        return self.code

    def kill(self):
        self.code = -9


@pytest.fixture
def clock():
    t = [1000.0]
    return t


def _hold(tmp_path, mac, keepers, clock):
    return node_lid.Hold(run=mac, popen=keepers, path=str(tmp_path / "lid-hold.json"), clock=lambda: clock[0])


def _marker(tmp_path):
    return json.loads((tmp_path / "lid-hold.json").read_text())


# ── the rule ─────────────────────────────────────────────────────────────────


def test_the_rule_lets_this_account_run_pmset_disablesleep_and_nothing_else():
    assert node_lid.rule("erfan") == (
        "erfan ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0, /usr/bin/pmset -a disablesleep 1"
    )
    for bad in ("", "two words", "a,b", "x:y", "-x", "ALL=(ALL)", "a\nb"):
        with pytest.raises(ValueError):
            node_lid.rule(bad)
    assert node_lid.rule_file(501) == "/etc/sudoers.d/mystical-disablesleep-501"
    assert "." not in os.path.basename(node_lid.rule_file(501)), "sudo skips a sudoers.d name with a dot"


@pytest.mark.skipif(not os.path.exists("/usr/sbin/visudo"), reason="needs visudo")
def test_the_root_script_installs_only_what_visudo_passed_and_takes_it_out_when_sudo_breaks(
    tmp_path, monkeypatch
):
    d = tmp_path / "sudoers.d"
    monkeypatch.setattr(node_lid, "RULES", str(d))
    real = node_lid.install_script("someone", 4242)
    # Root's two steps, played by this account: the chown, and `visudo -c` over the whole
    # policy, which only root can read. `visudo -cf` on the new file runs for real.
    script = real.replace('/usr/sbin/chown root:wheel "$t"', ":").replace("/usr/sbin/visudo -c ||", '"$WHOLE" ||')
    assert "/usr/sbin/chown" not in script and '"$WHOLE" ||' in script
    dest = d / "mystical-disablesleep-4242"

    def run(text, whole="true"):
        env = {**os.environ, "WHOLE": whole}
        return subprocess.run(["/bin/sh", "-c", text], env=env, capture_output=True, text=True, timeout=30)

    r = run(script)
    assert r.returncode == 0, r.stderr
    assert oct(dest.stat().st_mode & 0o777) == "0o440"
    assert dest.read_text().splitlines()[-1] == node_lid.rule("someone")
    assert [p.name for p in d.iterdir()] == [dest.name], "the temp file is the one renamed in"
    dest.unlink()
    r = run(script, whole="false")
    assert r.returncode == 1 and not dest.exists(), "a policy that stops parsing takes ours back out"
    broken = script.replace(node_lid.rule("someone"), "someone ALL=(root NOPASSWD")
    r = run(broken)
    assert r.returncode != 0 and list(d.iterdir()) == [], "a rule visudo refuses never goes in"


def test_the_password_prompt_runs_that_script_as_root_and_a_cancel_says_so(monkeypatch):
    mac, asked = Mac(), []

    def run(cmd, **kw):
        if cmd[0] == node_lid.OSASCRIPT:
            asked.append(cmd)
            return OK(cmd, *answer)
        return mac(cmd, **kw)

    monkeypatch.setattr(node_lid, "_account", lambda: ("someone", 4242))
    answer = (0, "", "")
    assert node_lid.set_up_with_prompt(run) == {"ok": True, "error": None}
    ask = asked[0][2]
    assert asked[0][1] == "-e" and ask.startswith("do shell script ") and ask.endswith(" with administrator privileges")
    assert node_lid.rule("someone") in ask and "with prompt" in ask
    # Then sudo runs pmset without a password, -k so a password typed a moment ago
    # doesn't count, writing the value it already has.
    assert mac.calls[-1] == [node_lid.SUDO, "-n", "-k", node_lid.PMSET, "-a", "disablesleep", "0"]
    answer = (1, "", "execution error: User canceled. (-128)")
    assert node_lid.set_up_with_prompt(run) == {"ok": False, "error": "Cancelled."}
    mac.sudo_ok, answer = False, (0, "", "")
    assert "#includedir" in node_lid.set_up_with_prompt(run)["error"], "in place, and sudo still asks"
    with node_lid._setup_lock:
        assert "already up" in node_lid.set_up_with_prompt(run)["error"]


# ── the hold ─────────────────────────────────────────────────────────────────


def test_plugged_in_sleep_goes_off_under_a_keeper_and_unplugged_with_the_lid_shut_it_sleeps(
    tmp_path, clock, monkeypatch
):
    mac, keepers = Mac(closed=True), Keepers()
    h = _hold(tmp_path, mac, keepers, clock)
    seen = []
    real_write = node_lid._write

    def write(path, m):
        seen.append((len(keepers.made), list(mac.sudo())))
        real_write(path, m)

    monkeypatch.setattr(node_lid, "_write", write)
    h.set(True, owner=True)
    monkeypatch.setattr(node_lid, "_write", real_write)
    k = keepers.made[0]
    m = _marker(tmp_path)
    # From the moment sleep can be off, a keeper is watching: marker, keeper, then sudo.
    assert seen == [(0, []), (1, [])]
    assert mac.sudo() == ["1"] and h.held() and mac.sleep_off
    assert k.cmd[:4] == [sys.executable, "-I", os.path.abspath(node_lid.__file__), "keep"]
    assert k.cmd[4:7] == [str(tmp_path / "lid-hold.json"), m["keeper"], "--"]
    assert k.cmd[7:] == [node_lid.SUDO, "-n", node_lid.PMSET, "-a", "disablesleep", "0"]
    assert k.kw["start_new_session"], "launchd stopping the bridge's group doesn't take it along"
    assert m["pid"] == k.pid and m["bridge"] == os.getpid() and m["until"] == 1000 + node_lid.LEASE
    h.set(True, owner=True)
    assert len(keepers.made) == 1 and mac.sudo() == ["1"], "once, not every tick"
    clock[0] += node_lid.RENEW
    h.set(True, owner=True)
    assert _marker(tmp_path)["until"] == clock[0] + node_lid.LEASE, "the lease is renewed"
    h.set(False, owner=True, unplugged=True)
    assert mac.sudo() == ["1", "0"] and not mac.sleep_off and mac.slept()
    assert not (tmp_path / "lid-hold.json").exists() and k.code == -15 and not h.held()
    h.set(False, owner=True, unplugged=True)
    assert mac.sudo() == ["1", "0"], "put back once"


def test_a_keeper_that_died_is_replaced_and_one_that_wont_start_keeps_sleep_on(tmp_path, clock):
    mac, keepers = Mac(), Keepers()
    h = _hold(tmp_path, mac, keepers, clock)
    h.set(True, owner=True)
    keepers.made[0].code = -9
    h.set(True, owner=True)
    assert len(keepers.made) == 2 and _marker(tmp_path)["pid"] == keepers.made[1].pid
    mac2, none = Mac(), Keepers(fail=True)
    h2 = node_lid.Hold(run=mac2, popen=none, path=str(tmp_path / "other.json"), clock=lambda: clock[0])
    h2.set(True, owner=True)
    assert mac2.sudo() == [] and "keeper" in h2.error and not (tmp_path / "other.json").exists()
    h2.set(True, owner=True)
    assert mac2.sudo() == [], "tried again a minute later, not every tick"


def test_with_the_switch_off_only_what_mystical_turned_off_goes_back_on(tmp_path, clock):
    mac = Mac(sleep_off=True)  # someone typed sudo pmset -a disablesleep 1
    h = _hold(tmp_path, mac, Keepers(), clock)
    h.set(False, owner=False)
    h.stop(owner=False)
    assert mac.calls == [], "theirs: not even looked at"
    # A marker a crashed bridge left: Mystical turned it off, so it goes back on.
    (tmp_path / "lid-hold.json").write_text(json.dumps({"keeper": "old", "bridge": 1, "pid": 99999}))
    h.set(False, owner=False)
    assert mac.sudo() == ["0"] and not (tmp_path / "lid-hold.json").exists()
    # The switch on: the bridge owns the setting, someone's pmset included.
    mac2 = Mac(sleep_off=True, ac=False)
    _hold(tmp_path, mac2, Keepers(), clock).set(False, owner=True, unplugged=True)
    assert mac2.sudo() == ["0"]


def test_a_restart_in_place_hands_the_hold_over_with_no_moment_of_sleep(tmp_path, clock):
    mac, keepers = Mac(), Keepers()
    old = _hold(tmp_path, mac, keepers, clock)
    old.set(True, owner=True)
    first = _marker(tmp_path)
    old.hand_over()
    m = _marker(tmp_path)
    assert m["until"] == clock[0] + node_lid.HAND_OVER and keepers.made[0].code is None
    clock[0] += 3
    new = _hold(tmp_path, mac, keepers, clock)  # the next image, same pid
    new.set(True, owner=True)
    m = _marker(tmp_path)
    assert m["keeper"] != first["keeper"] and m["pid"] == keepers.made[1].pid, "its own keeper"
    # The old one, a child of this same pid, sees the new token and leaves; it's waited on.
    assert new._old == keepers.made[0].pid
    new.set(True, owner=True)
    assert new._old == 0
    assert mac.sudo() == ["1"], "sleep was never put back in between, nor set again"
    assert new.held()
    # A real stop afterwards puts it back, read afresh.
    new.stop(owner=True)
    assert mac.sudo() == ["1", "0"] and not (tmp_path / "lid-hold.json").exists()


def test_sudo_saying_no_shows_and_is_asked_again_a_minute_later(tmp_path, clock):
    mac = Mac(sudo_ok=False)
    h = _hold(tmp_path, mac, Keepers(), clock)
    h.set(True, owner=True)
    assert "one-time step isn't in place" in h.error and not h.held()
    h.set(True, owner=True)
    assert mac.sudo() == ["1"]
    clock[0] += node_lid.RETRY
    mac.sudo_ok = True
    h.set(True, owner=True)
    assert mac.sudo() == ["1", "1"] and h.held() and h.error == ""


# ── the keeper ───────────────────────────────────────────────────────────────


def _keep(tmp_path, mac, marker, now=1000.0, power=True, ticks=3):
    path = tmp_path / "lid-hold.json"
    if marker is None:
        path.unlink(missing_ok=True)
    else:
        path.write_text(marker if isinstance(marker, str) else json.dumps(marker))
    paused = []

    def pause(s):
        paused.append(s)
        if len(paused) >= ticks:
            raise TimeoutError("still watching")

    restore = [node_lid.SUDO, "-n", node_lid.PMSET, "-a", "disablesleep", "0"]
    try:
        why = node_lid.keep(str(path), "tok", restore, run=mac, clock=lambda: now, pause=pause, power=lambda: power)
    except TimeoutError:
        why = "watching"
    return why, path.exists()


def test_the_keeper_puts_sleep_back_when_the_bridge_goes_quiet_and_only_then(tmp_path):
    held = {"keeper": "tok", "at": 990.0, "until": 1100.0}
    mac = Mac(sleep_off=True)
    assert _keep(tmp_path, mac, held) == ("watching", True) and mac.sudo() == []
    assert _keep(tmp_path, mac, {**held, "until": 999.0}) == ("lapsed", False) and mac.sudo() == ["0"]
    mac = Mac(sleep_off=True, closed=True)
    # Quiet for 30 s and on battery: back on at once, and a shut lid sleeps it.
    assert _keep(tmp_path, mac, {**held, "at": 960.0}, power=False) == ("battery", False)
    assert mac.sudo() == ["0"] and mac.slept()
    mac = Mac(sleep_off=True)
    assert _keep(tmp_path, mac, {**held, "at": 960.0}, power=True) == ("watching", True), "quiet on power: the lease"
    assert _keep(tmp_path, mac, None) == ("released", False) and mac.sudo() == []
    assert _keep(tmp_path, mac, {**held, "keeper": "newer"}) == ("replaced", True) and mac.sudo() == []
    assert _keep(tmp_path, mac, "{half a fi") == ("lapsed", False), "unreadable: nothing says the bridge is there"
    assert _keep(tmp_path, mac, {**held, "until": "soon"}) == ("lapsed", False), "a lease it can't read too"
    mac = Mac(sleep_off=True, sudo_ok=False)
    assert _keep(tmp_path, mac, {**held, "until": 0}) == ("lapsed", True), "it stays for the bridge to retry"


def _start_keeper(tmp_path, marker):
    path, back = tmp_path / "lid-hold.json", tmp_path / "put-back"
    path.write_text(json.dumps(marker))
    p = subprocess.Popen(
        [sys.executable, "-I", node_lid.__file__, "keep", str(path), "tok", "--",
         sys.executable, "-c", "import sys; open(sys.argv[1], 'w').write('back')", str(back)],
        stdout=subprocess.PIPE, text=True,
    )
    return p, path, back


def test_the_keeper_runs_alone_and_a_kill_while_it_holds_puts_sleep_back(tmp_path):
    p, path, back = _start_keeper(tmp_path, {"keeper": "tok", "at": 0, "until": 0})
    p.communicate(timeout=60)
    assert p.returncode == 0 and back.read_text() == "back" and not path.exists(), "lapsed, as its own process"
    back.unlink()
    p, path, back = _start_keeper(tmp_path, {"keeper": "tok", "at": time.time(), "until": time.time() + 600})
    try:
        assert "lid keeper" in p.stdout.readline()
        p.send_signal(signal.SIGTERM)
        p.communicate(timeout=60)
    finally:
        p.kill()
    assert back.read_text() == "back" and not path.exists(), "a logout or a kill while it held"
    back.unlink()
    p, path, back = _start_keeper(tmp_path, {"keeper": "tok", "at": time.time(), "until": time.time() + 600})
    try:
        assert "lid keeper" in p.stdout.readline()
        path.unlink()  # the bridge let go itself
        p.send_signal(signal.SIGTERM)
        p.communicate(timeout=60)
    finally:
        p.kill()
    assert not back.exists(), "the bridge let go: nothing to put back"
