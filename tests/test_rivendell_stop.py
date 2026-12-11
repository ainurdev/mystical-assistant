"""Rivendell's task-implementation-stop: a run whose task went done or off the board is
interrupted, posts FAILED (Rivendell records CANCELLED), and its worktree goes when
nothing in it is unpushed."""
import json
import subprocess
import threading

from bridge import rivendell, runner, store  # conftest pins the env


class _Job:
    def __init__(self, sid="s-new"):
        self.status, self.result, self.texts, self.error_msg = "done", "the answer", [], None
        self.store_session_id = sid
        self.interrupts = 0

    def interrupt(self):
        self.interrupts += 1
        return True


def _worker():
    w = rivendell.Worker({"id": "t1", "name": "test", "enable": True, "api_url": "http://api",
                          "token": "rvd_t", "ws_url": "", "model": "opus", "workdir": "",
                          "review_timeout": 3600, "impl_timeout": 10800, "ci_wait": 60})
    return w


def _run(monkeypatch, w, during_wait=None, during_claim=None):
    did = {"starts": [], "results": [], "after": [], "job": _Job()}

    def claim(kind, rid):
        if during_claim:
            during_claim()
        return {"repositoryFullName": "acme/app", "prompt": "Build it.", "fixRounds": 2}

    monkeypatch.setattr(w, "_claim", claim)
    monkeypatch.setattr(w, "_find_checkout", lambda slug: "/repo")
    monkeypatch.setattr(w, "_track", lambda *a, **k: None)
    monkeypatch.setattr(w, "_untrack", lambda rid: None)
    monkeypatch.setattr(w, "_report_session", lambda *a: None)
    monkeypatch.setattr(w, "_attach_evidence", lambda sid, wd, rid, text, slug: text)
    monkeypatch.setattr(w, "_start_run", lambda prompt, workdir, **kw: did["starts"].append(kw) or did["job"])
    monkeypatch.setattr(runner, "live_job", lambda sid: did["job"])
    monkeypatch.setattr(w, "_drop_worktree", lambda checkout, sid: "\n\nIts worktree /wt was removed.")

    def wait(job, timeout):
        if during_wait:
            during_wait()
        return True, "the answer"

    monkeypatch.setattr(w, "_wait_job", wait)
    monkeypatch.setattr(w, "_after_implementation",
                        lambda sid, *a: did["after"].append(sid) or (True, "the answer", {"fixRounds": 0}))
    monkeypatch.setattr(w, "_post_result", lambda kind, rid, ok, text, **kw: did["results"].append((ok, text, kw)))
    w._run_implementation("r1", "acme/app")
    return did


def test_the_frame_is_routed_to_the_stop(monkeypatch):
    w, got = _worker(), threading.Event()
    seen = []
    monkeypatch.setattr(w, "stop_implementation", lambda rid, reason: seen.append((rid, reason)) or got.set())
    frame = {"type": "task-implementation-stop", "requestId": "r1", "sessionId": "s-1", "reason": "gone"}
    assert w._handle_message(json.dumps(frame).encode()) is None
    assert got.wait(2) and seen == [("r1", "gone")]


def test_a_running_implementation_is_interrupted_and_posts_failed(monkeypatch):
    w = _worker()
    did = _run(monkeypatch, w, during_wait=lambda: w.stop_implementation("r1", "done"))
    assert did["job"].interrupts == 1
    assert did["after"] == []                       # no CI watch, no fix rounds
    assert did["results"] == [(False, "Stopped: the task is done.\n\nIts worktree /wt was removed.", {})]
    assert w._impls == {}


def test_a_resent_stop_acts_once(monkeypatch):
    w = _worker()

    def twice():
        w.stop_implementation("r1", "gone")
        w.stop_implementation("r1", "gone")

    did = _run(monkeypatch, w, during_wait=twice)
    assert did["job"].interrupts == 1
    assert did["results"][0][1].startswith("Stopped: the task left the board.")


def test_a_stop_during_the_claim_never_starts_a_run(monkeypatch):
    w = _worker()
    did = _run(monkeypatch, w, during_claim=lambda: w.stop_implementation("r1", "done"))
    assert did["starts"] == []
    assert did["results"] == [(False, "Stopped: the task is done.", {})]


def test_a_stop_for_a_run_not_here_answers_failed_and_drops_it_from_the_queue(monkeypatch):
    w, posted = _worker(), []
    w._pending["impl:r9"] = {"kind": "impl", "request_id": "r9"}
    monkeypatch.setattr(w, "_post_result", lambda kind, rid, ok, text, **kw: posted.append((kind, rid, ok, text)))
    w.stop_implementation("r9", "gone")
    assert posted == [("implementation-requests", "r9", False, "Stopped: the task left the board.")]
    assert "impl:r9" not in w._pending


# -- the worktree, with real git --

def _git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


def _repo(tmp_path):
    origin, main = tmp_path / "origin.git", tmp_path / "main"
    _git(tmp_path, "init", "-q", "--bare", str(origin))
    _git(tmp_path, "init", "-q", "-b", "master", str(main))
    for k, v in (("user.email", "t@t"), ("user.name", "t"), ("commit.gpgsign", "false")):
        _git(main, "config", k, v)
    (main / "a.txt").write_text("a\n")
    _git(main, "add", "a.txt")
    _git(main, "commit", "-q", "-m", "a")
    _git(main, "remote", "add", "origin", str(origin))
    _git(main, "push", "-q", "-u", "origin", "master")
    wt = tmp_path / "wt"
    _git(main, "worktree", "add", "-q", "-b", "feat/x", str(wt))
    _git(wt, "push", "-q", "-u", "origin", "feat/x")
    return str(main), wt


def _drop(monkeypatch, main, wt, running=False):
    monkeypatch.setattr(store, "get_session", lambda sid: {"id": sid, "work_cwd": str(wt / "src")})
    monkeypatch.setattr(store, "running_in", lambda path: running)
    return _worker()._drop_worktree(main, "s-1")


def test_a_pushed_worktree_is_removed(tmp_path, monkeypatch):
    main, wt = _repo(tmp_path)
    note = _drop(monkeypatch, main, wt)
    assert "was removed" in note and not wt.exists()


def test_a_worktree_with_uncommitted_work_is_kept(tmp_path, monkeypatch):
    main, wt = _repo(tmp_path)
    (wt / "b.txt").write_text("b\n")
    assert "unpushed work" in _drop(monkeypatch, main, wt) and wt.exists()


def test_a_worktree_with_an_unpushed_commit_is_kept(tmp_path, monkeypatch):
    main, wt = _repo(tmp_path)
    for k, v in (("user.email", "t@t"), ("user.name", "t"), ("commit.gpgsign", "false")):
        _git(wt, "config", k, v)
    (wt / "b.txt").write_text("b\n")
    _git(wt, "add", "b.txt")
    _git(wt, "commit", "-q", "-m", "b")
    assert "unpushed work" in _drop(monkeypatch, main, wt) and wt.exists()


def test_a_worktree_another_run_is_in_is_kept(tmp_path, monkeypatch):
    main, wt = _repo(tmp_path)
    assert "another run" in _drop(monkeypatch, main, wt, running=True) and wt.exists()


def test_a_run_in_the_main_checkout_has_no_worktree_to_remove(tmp_path, monkeypatch):
    main, wt = _repo(tmp_path)
    monkeypatch.setattr(store, "get_session", lambda sid: {"id": sid, "work_cwd": main})
    assert _worker()._drop_worktree(main, "s-1") == ""
