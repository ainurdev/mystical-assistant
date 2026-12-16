"""The task tab's route (docs/superpowers/specs/rivendell-task-check.md): GET
reads the branch's state for its checkout, POST records NOT A TASK there.
Socket-free via Handler.__new__ (the test_rivendell_tasks_endpoint.py pattern).
What is under test is the wiring: the project and branch resolve to the
checkout, the RIVENDELL TASKS switch hides the tab, and a skip lands on the
branch actually checked out.
Run: python -m pytest tests/test_rivendell_taskstate_endpoint.py -v"""

import os
import subprocess
import sys
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import aifeatures, config, rivendell, taskcheck  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402


def _call(fn, *a):
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    getattr(h, fn)(*a)
    return box


def dget(path):
    u = urlparse(path)
    return _call("_get_api", u.path, parse_qs(u.query))


def dpost(body):
    return _call("_post_api", "/local/rivendell/taskstate", body)


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """A checkout in the workspace on fix/login; task_state echoes the folder it got."""
    d = os.path.join(config.BASE_PATH, tmp_path.name)
    subprocess.run(["git", "init", "-q", "-b", "main", d], check=True)
    subprocess.run(["git", "-C", d, "-c", "user.email=t@t", "-c", "user.name=t",
                    "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    subprocess.run(["git", "-C", d, "checkout", "-q", "-b", "fix/login"], check=True)
    monkeypatch.setattr(rivendell, "task_state", lambda cwd: {"state": "none", "cwd": cwd})
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key == "rvtrack")
    return tmp_path.name, d


def test_get_reads_the_branchs_checkout_only_inside_the_workspace_and_with_the_switch_on(repo, monkeypatch):
    rel, d = repo
    r = dget(f"/local/rivendell/taskstate?project={rel}&branch=fix/login")
    assert r["code"] == 200 and r["obj"]["task"] == {"state": "none", "cwd": d}
    assert dget("/local/rivendell/taskstate?project=../../etc&branch=x")["code"] == 400
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    assert dget(f"/local/rivendell/taskstate?project={rel}&branch=fix/login")["obj"] == {"task": None}


def test_post_records_only_a_skip_of_the_checked_out_branch(repo):
    rel, d = repo
    for body, code in (({"branch": "fix/login", "state": "linked"}, 400),   # only NOT A TASK is the tab's to say
                       ({"branch": "fix/other", "state": "skip"}, 409),     # not the branch checked out there
                       ({"branch": "", "state": "skip"}, 409)):
        assert dpost({"project": rel, **body})["code"] == code, body
        assert taskcheck.read(d) == {}
    r = dpost({"project": rel, "branch": "fix/login", "state": "skip"})
    assert r["code"] == 200 and r["obj"]["task"]["cwd"] == d
    assert taskcheck.read(taskcheck.toplevel(d)) == {"fix/login": "skip"}
