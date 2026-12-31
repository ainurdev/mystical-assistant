"""Windows from inside WSL (bridge/wsl.py): a call into Windows gets an interop socket that
answers, and a machine's temperature comes from Windows' own thermal zone.

The Asus (2026-12-31): its bridge is a systemd service with no WSL_INTEROP, so every .exe it
started printed nothing and returned at once, with the same call working from an ssh session.
Run: python -m pytest tests/test_wsl.py -q"""

import os
import subprocess

import pytest

from bridge import wsl


def _sockets(tmp_path, *names):
    """Files named like WSL's sockets, the first the oldest."""
    for i, name in enumerate(names):
        p = tmp_path / name
        p.write_text("")
        os.utime(p, (1_000 + i, 1_000 + i))
    return str(tmp_path)


def test_a_call_into_windows_gets_a_socket_that_answers(monkeypatch, tmp_path):
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    run_dir = _sockets(tmp_path, "7_interop", "11_interop", "20_interop")
    only = lambda live: (lambda p: p.endswith(live))                        # noqa: E731

    # None named: the newest that answers, not the newest there is.
    got = wsl.windows_env({"PATH": "/bin"}, run_dir=run_dir, alive=only("11_interop"))
    assert got == {"PATH": "/bin", "WSL_INTEROP": f"{run_dir}/11_interop"}
    # Several answer: the newest.
    assert wsl.windows_env({}, run_dir=run_dir, alive=lambda p: True)["WSL_INTEROP"] == f"{run_dir}/20_interop"
    # One named and answering stays, whatever else is there.
    mine = f"{run_dir}/7_interop"
    assert wsl.windows_env({"WSL_INTEROP": mine}, run_dir=run_dir, alive=lambda p: True)["WSL_INTEROP"] == mine
    # One named that is gone or dead gives way.
    dead = f"{run_dir}/3_interop"
    got = wsl.windows_env({"WSL_INTEROP": dead}, run_dir=run_dir, alive=only("20_interop"))
    assert got["WSL_INTEROP"] == f"{run_dir}/20_interop"


def test_with_no_socket_the_environment_is_left_as_it_was(monkeypatch, tmp_path):
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    env = {"PATH": "/bin", "WSL_INTEROP": "/run/WSL/gone"}
    assert wsl.windows_env(env, run_dir=str(tmp_path), alive=lambda p: False) == env
    assert wsl.windows_env({"A": "1"}, run_dir=str(tmp_path / "no-such-dir"), alive=lambda p: True) == {"A": "1"}


def test_what_you_hand_it_is_never_changed_and_outside_wsl_nothing_is(monkeypatch, tmp_path):
    run_dir = _sockets(tmp_path, "11_interop")
    env = {"PATH": "/bin"}
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    got = wsl.windows_env(env, run_dir=run_dir, alive=lambda p: True)
    assert env == {"PATH": "/bin"} and got is not env
    monkeypatch.setattr(wsl, "is_wsl", lambda: False)
    assert wsl.windows_env(env, run_dir=run_dir, alive=lambda p: True) == env


def test_no_environment_given_means_this_processs_own(monkeypatch, tmp_path):
    monkeypatch.setattr(wsl, "is_wsl", lambda: False)
    monkeypatch.setenv("WSL_TEST_MARK", "1")
    assert wsl.windows_env()["WSL_TEST_MARK"] == "1"


@pytest.mark.parametrize("kind", ["SOCK_SEQPACKET", "SOCK_STREAM"])
def test_a_socket_nobody_listens_on_is_dead(kind):
    import pathlib
    import shutil
    import socket
    import tempfile
    home = tempfile.mkdtemp(dir="/tmp")               # a path that fits a unix socket's name (104 characters on a Mac)
    try:
        tmp_path = pathlib.Path(home)
        live = str(tmp_path / "live")
        try:
            server = socket.socket(socket.AF_UNIX, getattr(socket, kind))
            server.bind(live)
            server.listen(1)
        except OSError:
            pytest.skip(f"this system has no {kind} unix sockets")      # a Mac has no SEQPACKET; WSL's are
        try:
            assert wsl._alive(live) is True                                 # noqa: SLF001
        finally:
            server.close()
        assert wsl._alive(live) is False                                    # noqa: SLF001 (bound once, nobody now)
        assert wsl._alive(str(tmp_path / "never-was")) is False            # noqa: SLF001
        plain = tmp_path / "file"
        plain.write_text("")
        assert wsl._alive(str(plain)) is False                              # noqa: SLF001
    finally:
        shutil.rmtree(home)


# ------- the temperature ---------------------------------------------------------

@pytest.mark.parametrize("text, want", [
    ("3392 339\n", 66.05),                    # tenths of a kelvin: the exact one
    ("3392 339\r\n3012 301\r\n", 66.05),      # several zones: the hottest, and Windows' CRLF
    ("0 339", 65.85),                         # an older Windows says only whole kelvin
    ("3012 301\n0 0\n", 28.05),               # a zone with no reading doesn't hide the others
    ("", None), ("junk", None), ("\n\n", None), ("3392", None),         # a half line is no reading
    ("0 0", None),                            # nothing measured
    ("2732 273", None),                       # 0 °C is no reading of a processor
    ("9999 999", None), ("6000 600", None),   # 327 °C: a made-up value, not a sensor
])
def test_windows_thermal_zones_read_as_celsius_and_the_hottest_wins(text, want):
    got = wsl.zone_temp(text)
    assert got is None if want is None else got == pytest.approx(want, abs=0.06)


def _ps(tmp_path):
    ps = tmp_path / "powershell.exe"
    ps.write_text("")
    return str(ps)


def test_windows_is_asked_in_its_own_shell_through_a_socket_that_answers(monkeypatch, tmp_path):
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    monkeypatch.setattr(wsl, "windows_env", lambda env=None: {"WSL_INTEROP": "/run/WSL/11_interop"})
    seen = {}

    def run(argv, **kw):
        seen.update(argv=argv, **kw)
        return subprocess.CompletedProcess(argv, 0, stdout="3392 339\r\n", stderr="")

    assert wsl.windows_temp(run=run, ps=_ps(tmp_path)) == pytest.approx(66.05, abs=0.06)
    assert seen["argv"][0].endswith("powershell.exe") and "-NoProfile" in seen["argv"]
    assert "-NonInteractive" in seen["argv"]
    assert "ThermalZoneInformation" in seen["argv"][-1]                    # a class name: no translation to undo
    assert seen["env"] == {"WSL_INTEROP": "/run/WSL/11_interop"}
    assert seen["stdin"] is subprocess.DEVNULL                              # a Windows exe reads stdin, and eats what follows
    assert 0 < seen["timeout"] <= 15


@pytest.mark.parametrize("said", [
    subprocess.CompletedProcess([], 1, "3392 339", "boom"), subprocess.CompletedProcess([], 0, "", ""),
    subprocess.TimeoutExpired("powershell", 10), OSError("exec format error")])
def test_a_windows_that_fails_or_is_silent_is_no_reading(monkeypatch, tmp_path, said):
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)

    def run(*_a, **_k):
        if isinstance(said, Exception):
            raise said
        return said
    assert wsl.windows_temp(run=run, ps=_ps(tmp_path)) is None


def test_windows_is_not_asked_outside_wsl_or_without_its_shell(monkeypatch, tmp_path):
    def run(*_a, **_k):
        raise AssertionError("asked")
    monkeypatch.setattr(wsl, "is_wsl", lambda: False)
    assert wsl.windows_temp(run=run, ps=_ps(tmp_path)) is None
    monkeypatch.setattr(wsl, "is_wsl", lambda: True)
    assert wsl.windows_temp(run=run, ps=str(tmp_path / "no-such.exe")) is None
