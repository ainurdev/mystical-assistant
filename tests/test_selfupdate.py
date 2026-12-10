"""fetch/incoming/pull against a throwaway clone (no network).
Run: python tests/test_selfupdate.py"""

import os
import shlex
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", "/tmp")
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge import git as g, selfupdate  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402


def _run(cwd, *args):
    subprocess.run(["git", "-C", cwd, *args], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _clone_with_upstream():
    """(origin, clone) — a bare-less origin repo with one commit, plus a clone."""
    origin = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", "-b", "main", origin], check=True)
    _run(origin, "config", "user.email", "t@example.com")
    _run(origin, "config", "user.name", "Tester")
    _run(origin, "config", "commit.gpgsign", "false")
    with open(os.path.join(origin, "a.txt"), "w") as f:
        f.write("one\n")
    _run(origin, "add", "-A")
    _run(origin, "commit", "-qm", "init")
    clone = os.path.join(tempfile.mkdtemp(), "clone")
    subprocess.run(["git", "clone", "-q", origin, clone], check=True)
    _run(clone, "config", "user.email", "t@example.com")
    _run(clone, "config", "user.name", "Tester")
    return origin, clone


def _commit(origin, text, msg):
    with open(os.path.join(origin, "a.txt"), "a") as f:
        f.write(text)
    _run(origin, "add", "-A")
    _run(origin, "commit", "-qm", msg)


def test_up_to_date_has_no_incoming():
    _origin, clone = _clone_with_upstream()
    assert g.fetch(clone)[0] is True
    assert g.status(clone)["behind"] == 0
    assert g.incoming(clone) == []


def test_incoming_lists_new_commits_and_pull_applies_them():
    origin, clone = _clone_with_upstream()
    _commit(origin, "two\n", "feat: second")
    _commit(origin, "three\n", "fix: third")
    assert g.fetch(clone)[0] is True
    assert g.status(clone)["behind"] == 2
    subjects = [c["subject"] for c in g.incoming(clone)]
    assert subjects == ["fix: third", "feat: second"]   # newest first
    assert all(c["sha"] for c in g.incoming(clone))
    ok, _out = g.pull(clone)
    assert ok is True
    assert g.status(clone)["behind"] == 0 and g.incoming(clone) == []


def test_pull_refuses_to_clobber_diverged_history():
    origin, clone = _clone_with_upstream()
    _commit(origin, "two\n", "feat: upstream")
    _commit(clone, "local\n", "feat: local")           # diverged: not a fast-forward
    g.fetch(clone)
    ok, out = g.pull(clone)
    assert ok is False and out                          # git's own message is surfaced


def test_pull_lands_with_a_fetch_running_alongside_it():
    origin, clone = _clone_with_upstream()
    _commit(origin, "two\n", "feat: upstream")
    other = f"git -C {shlex.quote(clone)} fetch -q --upload-pack=git-upload-pack origin"
    # a whole second fetch, after pull's own emptied FETCH_HEAD and before it writes it
    _run(clone, "config", "remote.origin.uploadpack", f"{other} >/dev/null 2>&1; git-upload-pack")
    ok, out = g.pull(clone)
    assert ok is True, out                              # was "Cannot fast-forward to multiple branches"
    assert g.status(clone)["behind"] == 0


def test_fetches_of_one_repo_take_turns():
    origin, clone = _clone_with_upstream()
    _commit(origin, "two\n", "feat: upstream")
    busy, seen = (shlex.quote(os.path.join(clone, ".git", n)) for n in ("busy", "overlap"))
    _run(clone, "config", "remote.origin.uploadpack",
         f"mkdir {busy} 2>/dev/null || touch {seen}; sleep 0.3; rmdir {busy} 2>/dev/null; git-upload-pack")
    results = []
    threads = [threading.Thread(target=lambda: results.append(g.fetch(clone))) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert [ok for ok, _ in results] == [True, True], results
    assert not os.path.exists(os.path.join(clone, ".git", "overlap"))   # both at once: "cannot lock ref"


def test_publish_commits_local_work_and_pushes_it():
    origin, clone = _clone_with_upstream()
    _run(origin, "config", "receive.denyCurrentBranch", "ignore")  # origin isn't bare
    with open(os.path.join(clone, "b.txt"), "w") as f:
        f.write("local work\n")
    selfupdate.REPO = clone
    assert selfupdate.check()["dirty"] == 1
    ok, out = selfupdate.publish("feat: local work")
    assert ok is True, out
    after = selfupdate.check()
    assert after["dirty"] == 0 and after["ahead"] == 0 and after["behind"] == 0


def test_publish_pushes_an_already_committed_branch():
    origin, clone = _clone_with_upstream()
    _run(origin, "config", "receive.denyCurrentBranch", "ignore")
    _commit(clone, "committed\n", "feat: already committed")
    selfupdate.REPO = clone
    assert selfupdate.check()["ahead"] == 1
    ok, out = selfupdate.publish("")          # nothing to commit — push only
    assert ok is True, out
    assert selfupdate.check()["ahead"] == 0


def test_check_counts_a_never_pushed_branch_as_what_a_push_publishes():
    # The live checkout sat a day on a branch with no upstream, and the corner
    # said nothing was waiting to go up while 106 commits were.
    _origin, clone = _clone_with_upstream()
    _run(clone, "checkout", "-qb", "fix/local")
    _commit(clone, "two\n", "feat: two")
    _commit(clone, "three\n", "feat: three")
    selfupdate.REPO = clone
    st = selfupdate.check(fetch=False)
    assert st["ahead"] == 2, st
    assert [c["subject"] for c in st["outgoing"]] == ["feat: three", "feat: two"]
    _run(clone, "remote", "remove", "origin")           # nowhere to push to
    st = selfupdate.check(fetch=False)
    assert st["ahead"] == 0 and st["outgoing"] == [], st


def test_check_names_the_checkout_the_way_sessions_name_projects():
    """FIX WITH CLAUDE starts a session in the bridge's own checkout, so check()
    names it as a project rel — or "" outside BASE_PATH, where none can run."""
    from bridge import config
    _origin, clone = _clone_with_upstream()
    selfupdate.REPO = clone                             # under /tmp, not BASE_PATH
    assert selfupdate.check()["project"] == ""
    inside = os.path.join(config.BASE_PATH, "platform")
    subprocess.run(["git", "clone", "-q", clone, inside], check=True)
    selfupdate.REPO = inside
    assert selfupdate.check()["project"] == "/platform"


def test_restart_endpoint_arms_a_restart():
    """POST /local/restart re-execs the bridge and nothing else — no pull, no
    build. Stubbed: the real one SIGINTs this process."""
    called = []
    saved = selfupdate.restart
    selfupdate.restart = lambda *a, **k: called.append(True)
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    try:
        h._post_api("/local/restart", {})
    finally:
        selfupdate.restart = saved
    assert called == [True]
    assert box["code"] == 200 and box["obj"] == {"ok": True}


def test_update_rebuilds_both_uis_then_restarts():
    """UPDATE pulls, rebuilds the Mini App and the dashboard, then restarts; a
    failed build restarts nothing and says the pull still landed, a refused pull
    builds nothing. Stubbed: no real pull, npm or SIGINT."""
    built, restarts, result = [], [], [(True, "")]

    def build(name, web):
        built.append(name)
        return result[0]

    saved = selfupdate.git.pull, selfupdate._build, selfupdate.restart
    selfupdate.git.pull = lambda repo: (True, "pulled")
    selfupdate._build = build
    selfupdate.restart = lambda *a, **k: restarts.append(True)
    try:
        assert selfupdate.update() == (True, "pulled", True)
        assert built == ["Mini App", "dashboard"] and restarts == [True]
        built.clear(); restarts.clear(); result[0] = (False, "boom")
        ok, out, pulled = selfupdate.update()
        assert built == ["Mini App"] and restarts == []     # the first failure stops it
        built.clear(); selfupdate.git.pull = lambda repo: (False, "refused")
        refused = selfupdate.update()
    finally:
        selfupdate.git.pull, selfupdate._build, selfupdate.restart = saved
    assert ok is False and pulled is True and "Mini App build failed:\nboom" in out
    assert refused == (False, "refused", False) and built == [] and restarts == []


def test_update_endpoint_says_whether_the_pull_landed():
    """The card words its FIX WITH CLAUDE prompt from `pulled`: a build that broke
    after a good pull isn't a refused pull."""
    saved = selfupdate.update
    selfupdate.update = lambda: (False, "pulled\n\ndashboard build failed:\nTS2307", True)
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    try:
        h._post_api("/local/update", {})
    finally:
        selfupdate.update = saved
    assert box["obj"] == {"ok": False, "output": "pulled\n\ndashboard build failed:\nTS2307", "pulled": True}


def _web(lock=True, seen=True):
    """A web app dir with node_modules, and optionally its lockfile and npm's record."""
    web = tempfile.mkdtemp()
    os.mkdir(os.path.join(web, "node_modules"))
    for want, path in ((lock, "package-lock.json"), (seen, os.path.join("node_modules", ".package-lock.json"))):
        if want:
            with open(os.path.join(web, path), "w") as f:
                f.write("{}")
    return web


def _npm(code=0, err=""):
    """A stand-in for subprocess.run that records npm's argv and answers `code`."""
    ran = []

    def run(argv, **kw):
        ran.append(argv[1:3])
        if argv[1:3] == ["run", "build"] and code == 0:      # vite writes its bundle
            out = os.path.join(kw["cwd"], argv[argv.index("--outDir") + 1])
            os.makedirs(out, exist_ok=True)
            open(os.path.join(out, "index.html"), "w").close()
        return subprocess.CompletedProcess(argv, code, "", err)
    return ran, run


def test_build_installs_first_when_a_pull_changed_the_lockfile():
    """A pull that adds a dependency leaves package-lock.json newer than npm's record
    of what it installed, and building against the old node_modules fails on the new
    module (posthog-js, 2026-10-28). Stubbed npm."""
    web = _web()
    lock = os.path.join(web, "package-lock.json")
    seen = os.path.join(web, "node_modules", ".package-lock.json")
    ran, run = _npm()

    def build():
        ran.clear()
        assert selfupdate._build("dashboard", web) == (True, "")
        return list(ran)

    saved = selfupdate.subprocess.run
    selfupdate.subprocess.run = run
    try:
        os.utime(seen, (1000, 1000)); os.utime(lock, (2000, 2000))
        assert build() == [["install"], ["run", "build"]]
        os.utime(seen, (3000, 3000))                        # installed since: just build
        assert build() == [["run", "build"]]
        os.remove(seen)                                     # npm never recorded a tree
        assert build() == [["install"], ["run", "build"]]
        os.remove(lock)                                     # no lockfile to install from
        assert build() == [["run", "build"]]
    finally:
        selfupdate.subprocess.run = saved


def test_a_failed_install_builds_nothing_and_says_so():
    web = _web(seen=False)
    ran, run = _npm(1, "npm ERR! network ETIMEDOUT")
    saved = selfupdate.subprocess.run
    selfupdate.subprocess.run = run
    try:
        ok, out = selfupdate._build("dashboard", web)
    finally:
        selfupdate.subprocess.run = saved
    assert ok is False and out == "npm install failed:\nnpm ERR! network ETIMEDOUT"
    assert ran == [["install"]]                             # no build on a half-installed tree


def test_claude_update_endpoint_arms_the_update_and_a_restart():
    """POST /local/claude/update doesn't install anything itself: it flags the
    update and restarts, and the install runs once the bridge is down."""
    called = []
    saved_restart, saved_flag = selfupdate.restart, selfupdate.claude_update_requested
    selfupdate.restart = lambda *a, **k: called.append(True)
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    try:
        h._post_api("/local/claude/update", {})
        assert selfupdate.claude_update_requested is True
    finally:
        selfupdate.restart = saved_restart
        selfupdate.claude_update_requested = saved_flag
    assert called == [True]
    assert box["code"] == 200 and box["obj"] == {"ok": True}


def test_claude_update_stops_live_claude_children_before_it_runs():
    """The install must not share the machine with running sessions. A child is
    terminated, not job.stop()ped: that would mark its turn user-stopped, and
    boot recovery has to resume it like after any restart."""
    from bridge import runner
    tmp = tempfile.mkdtemp()
    seen = os.path.join(tmp, "seen")
    child = subprocess.Popen(["sleep", "60"])
    fake = os.path.join(tmp, "claude")
    with open(fake, "w") as f:
        f.write(f"#!/bin/sh\n(kill -0 {child.pid} 2>/dev/null && echo alive"
                f" || echo dead) > {seen}\necho \"$@\" >> {seen}\n")
    os.chmod(fake, 0o755)
    job = runner.Job("j-upd", 555)
    job.proc = child
    runner._jobs[job.id] = job
    saved_bin = runner.claude_bin
    runner.claude_bin = lambda: fake
    try:
        selfupdate.run_claude_update()
    finally:
        runner.claude_bin = saved_bin
        runner._jobs.pop(job.id, None)
        child.kill()
    with open(seen) as f:
        assert f.read().split() == ["dead", "update"]
    assert not job.interrupted


def test_a_second_restart_request_arms_nothing(monkeypatch):
    """One restart is already on its way: a second SIGINT would land in the
    middle of the shutdown the first one started."""
    import types
    armed = []

    class Timer:
        def __init__(self, delay, fn):
            armed.append(delay)

        def start(self):
            pass

    monkeypatch.setattr(selfupdate, "threading", types.SimpleNamespace(Timer=Timer))
    monkeypatch.setattr(selfupdate, "restart_requested", False)
    selfupdate.restart()
    selfupdate.restart()
    assert len(armed) == 1 and selfupdate.restart_requested


def test_no_upstream_yields_nothing():
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    assert g.incoming(d) == []
    assert g.outgoing(d) == []


def test_outgoing_lists_unpushed_commits_newest_first():
    """The SHIP panel lists what a push would send: the mirror of incoming().
    A clean tree with commits ahead used to list nothing (files only)."""
    _origin, clone = _clone_with_upstream()
    _commit(clone, "two\n", "feat: second")
    _commit(clone, "three\n", "fix: third")
    assert [c["subject"] for c in g.outgoing(clone)] == ["fix: third", "feat: second"]
    assert all(c["sha"] for c in g.outgoing(clone))
    assert g.incoming(clone) == []
    selfupdate.REPO = clone
    info = selfupdate.check()
    assert info["ahead"] == 2 and info["files"] == []
    assert [c["subject"] for c in info["outgoing"]] == ["fix: third", "feat: second"]


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


def test_a_restart_reads_env_again(tmp_path, monkeypatch):
    """exec keeps the old environment: a ⟳ after an .env edit ran the old BASE_PATH."""
    from bridge import dotenv
    env = tmp_path / ".env"
    env.write_text('# comment\nBASE_PATH="/new/home"\nexport MINIAPP_ENABLE=0\n'
                   "DASH_TOKEN='a b'\nEXTRA=x # trailing note\nnot a line\n", encoding="utf-8")
    for k in ("BASE_PATH", "MINIAPP_ENABLE", "DASH_TOKEN", "EXTRA"):
        monkeypatch.setenv(k, "old")
    dotenv.load(str(env))
    import os
    assert (os.environ["BASE_PATH"], os.environ["MINIAPP_ENABLE"], os.environ["DASH_TOKEN"],
            os.environ["EXTRA"]) == ("/new/home", "0", "a b", "x")
    dotenv.load(str(tmp_path / "missing"))     # no .env: nothing changes
    assert os.environ["BASE_PATH"] == "/new/home"


def test_a_build_cut_off_keeps_the_running_bundle(monkeypatch):
    """vite empties its outDir before it writes: a go-live build the timeout killed
    on a busy machine (load 40, 7 min, 2026-12-11) left dist/ empty, and the app
    sat on "waiting for the bridge". It builds beside dist/ now."""
    web = _web()
    dist = os.path.join(web, "dist")
    os.makedirs(dist)
    open(os.path.join(dist, "index.html"), "w").write("running")

    def slow(argv, **kw):
        if argv[1:3] == ["run", "build"]:
            os.makedirs(os.path.join(kw["cwd"], "dist.next"), exist_ok=True)   # emptied, half written
            raise subprocess.TimeoutExpired(argv, kw["timeout"])
        return subprocess.CompletedProcess(argv, 0, "", "")
    monkeypatch.setattr(selfupdate.subprocess, "run", slow)
    ok, _ = selfupdate._build("dashboard", web)
    assert ok is False
    assert open(os.path.join(dist, "index.html")).read() == "running"
    assert not os.path.exists(os.path.join(web, "dist.next"))

    ran, run = _npm()
    monkeypatch.setattr(selfupdate.subprocess, "run", run)
    assert selfupdate._build("dashboard", web)[0] is True
    assert open(os.path.join(dist, "index.html")).read() == "", "the new bundle swapped in"
    assert sorted(os.listdir(web)) == ["dist", "node_modules", "package-lock.json"]
