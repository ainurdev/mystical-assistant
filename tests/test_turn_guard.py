"""conftest's _turn_ends_stay_in_their_test blames a leaked turn on the test that started it.

Run in a pytest of its own, on two throwaway tests: the guard speaks at a test's teardown, so a
test in this process could only see it by failing."""
import os
import subprocess
import sys
import time

from bridge import limits

TESTS = os.path.dirname(os.path.abspath(__file__))

LEAK = '''
from bridge import config, goals, store

store.init()


def _set_a_goal():
    sid = store.create_session(555, "/leak", cwd=config.BASE_PATH)["id"]
    goals.create(sid, "ship it")
    goals.kick(sid)


def test_leaves_a_turn():
    _set_a_goal()


def test_stubs_the_kick(monkeypatch):
    monkeypatch.setattr(goals, "kick", lambda sid: False)
    _set_a_goal()


def test_comes_later():
    pass
'''


def test_the_test_that_leaves_a_turn_running_is_the_one_that_fails(tmp_path):
    (tmp_path / "test_leak.py").write_text(LEAK)
    out = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "conftest", "-p", "no:cacheprovider", "test_leak.py"],
        cwd=tmp_path, env={**os.environ, "PYTHONPATH": TESTS}, capture_output=True, text=True).stdout
    assert "ERROR test_leak.py::test_leaves_a_turn - " in out, out
    assert "this test started a real turn, which died and resumed itself" in out and "goals.kick" in out, out
    assert "3 passed, 1 error" in out, out       # the two others are not blamed


def test_a_parked_sessions_timer_is_armed_but_never_fires(monkeypatch):
    monkeypatch.setattr(limits, "_timer", None)
    monkeypatch.setattr(limits, "_fire_at", None)
    limits._arm_locked(time.time())
    assert limits._timer is not None and not limits._timer.is_alive()
