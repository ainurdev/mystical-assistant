"""The bridge-tests skill's loadtest.py, run as an agent runs it: one burner and a throwaway test.
Each test pins BRIDGE_DB, so the suite slot it takes is its own and never the machine's."""

import os
import re
import signal
import subprocess
import sys
import time

import pytest

TOOL = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    ".claude", "skills", "bridge-tests", "loadtest.py")


def _start(tmp_path, body, *flags):
    test = tmp_path / "test_throwaway.py"
    test.write_text(body)
    return subprocess.Popen(
        [sys.executable, TOOL, "-b", "1", *flags, str(test)], text=True,
        env={**os.environ, "BRIDGE_DB": str(tmp_path / "bridge.db"), "TMPDIR": str(tmp_path)},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def _gone(pid):
    deadline = time.time() + 90
    while time.time() < deadline:
        try:
            os.kill(int(pid), 0)
        except ProcessLookupError:
            return True
        time.sleep(0.05)
    return False


def _kept(out):
    with open(re.search(r"^stopped after .*: (/\S+)$", out, re.M)[1]) as f:
        return f.read()


def _burner(out):
    return re.search(r"^burners: (\d+)$", out, re.M)[1]


def _hung(tmp_path, limit):
    """The script while its run hangs, that run's PID and the limit it has. A busy machine can take all
    of a short limit to start pytest: then once more, with a minute."""
    pid = tmp_path / "pid"
    for limit in (limit, 60):
        pid.unlink(missing_ok=True)
        p = _start(tmp_path, "import os, pathlib, time\n"
                             "def test_hangs():\n"
                             "    pathlib.Path(__file__).with_name('pid').write_text(f'{os.getpid()}.')\n"
                             "    time.sleep(600)\n", "-n", "2", "--limit", str(limit))
        while p.poll() is None:
            if pid.exists() and pid.read_text().endswith("."):
                return p, pid.read_text().rstrip("."), limit
            time.sleep(0.02)
    raise AssertionError(f"the first run never started: {p.communicate()[0]}")


def test_green_runs_exit_zero_and_leave_no_burner_and_no_output(tmp_path):
    p = _start(tmp_path, "def test_ok(): pass\n", "-n", "2")
    out, _ = p.communicate(timeout=180)
    assert p.returncode == 0, out
    assert "run 1/2: green" in out and "run 2/2: green" in out
    assert re.search(r"^0/2 red, load average [\d.]+ [\d.]+ [\d.]+$", out, re.M), out
    assert _gone(_burner(out))
    assert not list(tmp_path.glob("mystical-loadtest-*"))


def test_a_red_run_exits_one_and_keeps_its_output_where_it_says(tmp_path):
    # Red on the second run only: the count is of runs, and one red is enough.
    p = _start(tmp_path, "import pathlib\n"
                         "def test_flaky():\n"
                         "    seen = pathlib.Path(__file__).with_name('seen')\n"
                         "    assert not seen.exists(), 'the second time'\n"
                         "    seen.touch()\n", "-n", "2")
    out, _ = p.communicate(timeout=180)
    assert p.returncode == 1, out
    assert "run 1/2: green" in out and "\n1/2 red" in out
    log = re.search(r"^run 2/2: red .*: (\S+)$", out, re.M)[1]
    with open(log) as f:
        assert "the second time" in f.read()
    assert os.listdir(os.path.dirname(log)) == [os.path.basename(log)]
    assert _gone(_burner(out))


def test_an_id_pytest_cannot_run_stops_at_once_and_is_not_a_red_run(tmp_path):
    p = _start(tmp_path, "x = 1\n", "-n", "3")
    out, _ = p.communicate(timeout=180)
    assert p.returncode == 2, out
    assert "run 2/3" not in out
    assert "no tests ran" in _kept(out)


@pytest.mark.parametrize("sig", [signal.SIGINT, signal.SIGTERM, signal.SIGKILL])
def test_stopped_midway_it_leaves_nothing_running(tmp_path, sig):
    p = _start(tmp_path, "import os, pathlib, subprocess, time\n"
                         "def test_long():\n"
                         "    helper = subprocess.Popen(['sleep', '20'])\n"
                         "    pathlib.Path(__file__).with_name('pid').write_text(f'{os.getpid()} {helper.pid}.')\n"
                         f"    time.sleep({5 if sig == signal.SIGKILL else 60})\n", "-n", "2")
    pid = tmp_path / "pid"
    deadline = time.time() + 90
    while not (pid.exists() and pid.read_text().endswith(".")):
        assert time.time() < deadline, "the first run never started"
        time.sleep(0.02)
    p.send_signal(sig)
    out, _ = p.communicate(timeout=180)
    assert _gone(_burner(out))
    run, helper = pid.read_text().rstrip(".").split()
    assert _gone(run)   # after kill -9 its run ends by itself, and no other starts
    if sig != signal.SIGKILL:
        assert p.returncode == 128 + sig
        assert "0/0 red" in out and "stopped after 0 of 2 runs" in out
        with pytest.raises(ProcessLookupError):   # what the test left behind went with it
            os.kill(int(helper), 0)


def test_the_time_limit_ends_a_hung_run_and_says_what_finished(tmp_path):
    p, _, limit = _hung(tmp_path, 3)
    out, _ = p.communicate(timeout=180)
    assert p.returncode == 2, out
    assert "0/0 red" in out and f"stopped after 0 of 2 runs: {limit} s limit" in out
    assert _gone(_burner(out))
    assert "KeyboardInterrupt" in _kept(out)   # pytest's own word on where it was


def test_a_hung_run_ends_at_the_limit_even_when_the_script_was_killed(tmp_path):
    p, run, _ = _hung(tmp_path, 10)
    p.kill()
    p.communicate(timeout=180)
    assert _gone(run)
