import json
import os

import pytest

from bridge import tickets


def _write(folder, n, title, blocked="None (can start immediately)"):
    with open(os.path.join(folder, f"{n}-x.md"), "w") as f:
        f.write(f"# {n}: {title}\n\n**What to build:** x\n\n**Blocked by:** {blocked}\n\n"
                "**Status:** ready-for-agent\n\n- [ ] ok\n")


def test_parse_numbers_titles_and_none(tmp_path):
    d = str(tmp_path)
    _write(d, "01", "Base")
    _write(d, "02", "Api", "#1")
    _write(d, "03", "Ui", "02 and base")
    _write(d, "04", "Docs", "#02, 3")
    _write(d, "05", "Poly", "None")
    with open(os.path.join(d, "SPEC.md"), "w") as f:      # the spec beside the tickets is no ticket
        f.write("# 1: Problem Statement\n\n**Blocked by:** nothing\n")
    ts = {t.n: t for t in tickets.parse_dir(d)}
    assert sorted(ts) == ["01", "02", "03", "04", "05"]
    assert ts["01"].title == "Base" and ts["01"].blocked_by == ()
    assert ts["02"].blocked_by == ("01",)
    assert ts["03"].blocked_by == ("02", "01")
    assert ts["04"].blocked_by == ("02", "03")
    assert ts["05"].blocked_by == ()


def test_order_lowest_first_and_a_cycle_names_the_loop(tmp_path):
    d = str(tmp_path)
    _write(d, "01", "A")
    _write(d, "02", "B", "05")
    _write(d, "03", "C")
    _write(d, "05", "E", "01")
    assert tickets.order(tickets.parse_dir(d)) == ["01", "03", "05", "02"]
    os.remove(os.path.join(d, "03-x.md"))
    _write(d, "02", "B", "05")
    _write(d, "05", "E", "02")
    with pytest.raises(tickets.TicketError) as e:
        tickets.order(tickets.parse_dir(d))
    assert str(e.value) == "cycle: #02 → #05 → #02"


def test_a_ticket_dir_that_cannot_be_read_names_the_ticket(tmp_path):
    def raises(name, body, match):
        d = tmp_path / name
        d.mkdir()
        _write(str(d), "01", "A")
        with open(d / "02-y.md", "w") as f:
            f.write(body)
        with pytest.raises(tickets.TicketError, match=match):
            tickets.parse_dir(str(d))
    raises("missing", "# 02: B\n\n**Blocked by:** #9\n", "#02 is blocked by #09, which doesn't exist")
    raises("unreadable", "# 02: B\n\n**Blocked by:** (see above)\n", r"#02.*see above")
    raises("duplicate", "# 1: B\n", "two tickets are numbered #01")
    raises("header", "## 2. B\n\n**Blocked by:** None\n", r"02-y\.md has no '# NN: Title' line")


def test_set_json_round_trip(tmp_path):
    d = str(tmp_path / "set")
    os.makedirs(d)
    assert tickets.load(d) == {}
    st = {"slug": "f", "parent_session": "s1", "status": "building", "tickets": {}}
    tickets.save(d, st)
    assert tickets.load(d) == st
    assert not os.path.exists(os.path.join(d, "set.json.tmp"))
    tickets.register(d, "proj", "f")
    assert tickets.sets()[0]["folder"] == d
    assert tickets.summary_for("s1")["slug"] == "f"
    assert tickets.summary_for("nope") is None


def test_owners_maps_ticket_and_merge_sessions_to_the_super_session(tmp_path):
    d = str(tmp_path / "own")
    os.makedirs(d)
    tickets.save(d, {"slug": "own", "parent_session": "sup", "status": "building", "merge_session": "m1",
                     "tickets": {"01": {"status": "done", "session_id": "t1"}, "02": {"status": "running", "session_id": "t2"},
                                 "03": {"status": "queued"}}})
    tickets.register(d, "proj", "own")
    of, counts = tickets.owners()
    assert of["t1"] == of["t2"] == of["m1"] == "sup" and "sup" not in of
    assert counts["sup"] == {"done": 1, "total": 3, "status": "building", "yours": [],
                             "at": next(r["created"] for r in tickets.sets() if r["folder"] == d)}


def test_wrong_shape_files_give_none(tmp_path):
    for body in ("[1]", "not json"):
        d = str(tmp_path / str(len(body)))
        os.makedirs(d)
        with open(os.path.join(d, "set.json"), "w") as f:
            f.write(body)
        assert tickets.load(d) == {}
        tickets.register(d, "p", "s")
        assert tickets.summary_for("zz") is None
        with open(tickets._path(), "w") as f:
            f.write(body)
        assert tickets.summary_for("zz") is None
    with open(tickets._path(), "w") as f:
        json.dump([{"slug": "x"}, 5, {"folder": 3}], f)
    assert tickets.summary_for("zz") is None
    # a bad `created` does not break the summary
    d = str(tmp_path / "cr")
    os.makedirs(d)
    tickets.save(d, {"parent_session": "cr", "slug": "good"})
    with open(tickets._path(), "w") as f:
        json.dump([{"folder": "/nope", "created": "x"}, {"folder": d, "created": None},
                   {"folder": d, "created": 5}], f)
    assert tickets.summary_for("cr")["slug"] == "good"


def _t4(tmp_path, body):
    d = str(tmp_path)
    _write(d, "01", "A")
    _write(d, "03", "C")
    with open(os.path.join(d, "04-x.md"), "w") as f:
        f.write(body)
    return {t.n: t for t in tickets.parse_dir(d)}["04"]


def test_blocked_by_lists_and_empty_labels(tmp_path):
    def t4(body):
        d = tmp_path / str(len(os.listdir(tmp_path)))
        d.mkdir()
        return set(_t4(d, body).blocked_by)
    for line in ("Blocked by: #1, #3", "* blocked by: #1, 03.", "**Blocked by:** #01 (Base), #3 (Ui)."):   # one line
        assert t4(f"# 04: D\n\n{line}\n\n**Status:** ready-for-agent\n") == {"01", "03"}, line
    assert t4("# 04: D\n\n**Blocked by:**\n- #1\n* 3\n\n- #9\n**Status:** x\n") == {"01", "03"}   # a list under it
    assert t4("# 04: D\n\n**Blocked by:**\n1. #1\n2. #3\n") == {"01", "03"}
    assert t4("# 04: D\n\n**Blocked by:** #1 (Base, shared)\n") == {"01"}        # a comma in a parenthetical
    assert t4("# 04: D\n\nstuff\n") == set()                                      # no line: no blockers
    assert t4("# 04: D\n\n**Blocked by:**\n\n**Status:** x\n") == set()          # an empty label: none
    assert t4("# 04: D\n\n**Blocked by:**\n\n- [ ] it works\n- [x] tested\n") == set()   # checkboxes are no blockers
    assert t4("# 04: D\n\n**Blocked by:**\n- #1\n- [ ] it works\n") == {"01"}


# --- the scheduler: BUILD, all at once -----------------------------------------

import atexit  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402
import uuid  # noqa: E402
from types import SimpleNamespace  # noqa: E402

from bridge import aifeatures, config, flowsettings, git, notices, paths, runner, store  # noqa: E402


def _git(cwd, *a):
    assert cwd, "no checkout: git -C '' would act on the repo the tests run in"
    return subprocess.run(["git", "-C", cwd, *a], capture_output=True, text=True, check=True).stdout.strip()


_TEMPLATE = []


def _template_repo():
    """The repo every BuiltSet starts from (master, one commit, a self-ignoring .mystical/),
    built once per process and copied per set: a copytree is a few ms, building is six git runs.
    It holds no worktree and no remote, so a copy needs no re-pointing."""
    if not _TEMPLATE:
        root = tempfile.mkdtemp(prefix="tickets-tpl-")
        atexit.register(shutil.rmtree, root, True)
        main = os.path.join(root, "proj")
        os.makedirs(os.path.join(main, ".mystical"))
        for a in (("init", "-q", "-b", "master"), ("config", "user.email", "t@t"), ("config", "user.name", "t")):
            _git(main, *a)
        with open(os.path.join(main, "README.md"), "w") as f:
            f.write("x\n")
        _git(main, "add", "-A")
        _git(main, "commit", "-qm", "init")
        with open(os.path.join(main, ".mystical", ".gitignore"), "w") as f:
            f.write("*\n")
        _TEMPLATE.append(main)
    return _TEMPLATE[0]


def _reseed():
    """Flow settings read afresh from the switches, as on an install that never set them."""
    flowsettings._cache.clear()   # noqa: SLF001
    if os.path.exists(flowsettings._file()):   # noqa: SLF001
        os.remove(flowsettings._file())   # noqa: SLF001


class BuiltSet:
    """A repo whose flow session sits on master with ticket files written by the
    flow, and recorders for the runs, worktrees and notices the scheduler makes.
    Git is real; runs and notices are fakes."""

    def __init__(self, root, monkeypatch, graph):
        self.mp, self.main = monkeypatch, os.path.join(root, "proj")
        shutil.copytree(_template_repo(), self.main, symlinks=True)
        _git(self.main, "update-index", "-q", "--refresh")
        self.flow = store.create_session(1, "proj", cwd=self.main)["id"]
        paths.set_path(self.flow, "build", "new", "claude")
        self.folder = os.path.join(self.main, ".mystical", "tickets", "x")
        os.makedirs(self.folder)
        for n, blocked in graph.items():
            _write(self.folder, n, f"T{n}", blocked or "None")
        self.starts, self.adds, self.kinds = [], [], []
        self.refuse = self.no_turn = False     # the run is refused (busy) / no turn row (cut before it)
        real_add = git.worktree_add

        def add(cwd, path, branch, start="", create=True):
            self.adds.append({"branch": branch, "start": start, "create": create})
            return real_add(cwd, path, branch, start, create)

        def start(chat_id, prompt, image_paths, project=None, session_id=None, origin=None, **kw):
            if self.refuse:
                return None
            self.starts.append({"sid": session_id, "prompt": prompt, "project": project, "origin": origin})
            turn = uuid.uuid4().hex
            if not self.no_turn:
                store.start_turn(session_id, turn, prompt, [])
            paths.on_turn_start(session_id, prompt)
            return SimpleNamespace(id=turn, store_session_id=session_id)

        monkeypatch.setattr(git, "worktree_add", add)
        monkeypatch.setattr(runner, "start_streaming_job", start)
        monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: self.kinds.append(kind))
        monkeypatch.setattr(config, "BASE_PATH", os.path.join(root, "base"))
        monkeypatch.setattr(tickets, "_path", lambda: os.path.join(root, "ticketsets.json"))

    def switch(self, on):
        """The old switches, which an untouched install's flows seed from on their next read."""
        self.mp.setattr(aifeatures, "enabled", lambda key: key in ({"router", "ticketruns"} | ({"ticketapprove"} if on == "approve" else set()) if on else {"router"}))
        _reseed()

    def build(self):
        return tickets.start_build(self.flow)

    @property
    def state(self):
        return tickets.load(self.folder)

    def status(self, n):
        return self.state["tickets"][n]["status"]

    def running(self):
        return sorted(n for n, t in self.state["tickets"].items() if t["status"] == "running")

    def path(self, n):
        return os.path.join(self.folder, f"{n}-x.md")

    def sid(self, n):
        return self.state["tickets"][n]["session_id"]

    def start_calls(self, n):
        return sum(s["sid"] == self.sid(n) for s in self.starts)

    def worktree_add_calls(self, n):
        return [a for a in self.adds if a["branch"] == f"tk/x/{n}-x"]

    def git_log_for(self, n):
        return _git(self.main, "log", "--format=%s", f"tk/x/{n}-x")

    def job(self, n, status="done"):
        return SimpleNamespace(store_session_id=self.sid(n), id=store.latest_turn_id(self.sid(n)), status=status,
                               interrupted=False, runtime=None, chat_id=1, result="",
                               error_msg="claude exited 1" if status == "error" else None)

    def hand_turn(self, n):
        store.start_turn(self.sid(n), uuid.uuid4().hex, "commit what you have", [])

    def end(self, n, status):
        store.finish_turn(store.latest_turn_id(self.sid(n)), status, 0, 1)
        return tickets.after_turn(self.job(n, status))

    def commit(self, n, file=None):
        wt = self.state["tickets"][n]["worktree"]
        assert wt, f"ticket {n} never started: no worktree to commit in"   # "" would commit in the cwd
        with open(os.path.join(wt, file or f"{n}.txt"), "w") as f:
            f.write(n)
        _git(wt, "add", "-A")
        _git(wt, "commit", "-qm", f"ticket {n}")

    def leave(self, n):
        """Work left uncommitted in ticket n's worktree."""
        with open(os.path.join(self.state["tickets"][n]["worktree"], f"{n}-left.txt"), "w") as f:
            f.write(n)

    def finish(self, n, commit=True, file=None):
        if commit:
            self.commit(n, file)
        paths.step_done(self.sid(n), store.latest_turn_id(self.sid(n)))
        return self.end(n, "done")

    def fail(self, n):
        return self.end(n, "error")


@pytest.fixture
def make_set(tmp_path, monkeypatch):
    store.init()

    def make(graph, build=True, on=True):
        s = BuiltSet(str(tmp_path), monkeypatch, graph)
        s.switch(on)
        if build:
            assert s.build() == ""
        return s
    return make


def test_every_ready_ticket_runs_at_once_and_a_dependent_bases_on_its_blocker(make_set):
    s = make_set({"01": None, "02": None, "03": None, "04": "#01"})
    assert s.running() == ["01", "02", "03"]               # no cap
    assert s.state["status"] == "building"                 # APPROVE BEFORE BUILD off: builds at once
    assert s.status("04") == "queued"
    s.finish("01")
    assert s.status("01") == "done" and s.status("04") == "running"
    assert s.state["tickets"]["04"]["base"] == "tk/x/01-x"
    _git(s.main, "merge-base", "--is-ancestor", "tk/x/01-x", "tk/x/04-x")     # raises if 04 isn't built on 01


def test_two_blockers_merge_second_in_and_a_clash_is_the_first_job(make_set):
    s = make_set({"02": None, "03": None, "06": "#02, #03", "07": None, "08": None, "09": "#07, #08"})
    s.finish("02")
    s.finish("03")
    assert s.state["tickets"]["06"]["base"] == "tk/x/02-x"
    assert "Merge branch 'tk/x/03-x'" in s.git_log_for("06")
    assert "First resolve" not in s.starts[-1]["prompt"]
    s.finish("07", file="same.txt")
    s.finish("08", file="same.txt")
    assert s.status("09") == "running"
    assert s.starts[-1]["prompt"].endswith("\nFirst resolve the merge of tk/x/08-x left in this checkout.")


def test_a_ticket_branch_is_named_after_its_file_and_an_existing_one_is_reused(make_set):
    s = make_set({"01": None}, build=False)
    _git(s.main, "branch", "tk/x/01-x")
    for name, head in (("07-usage-bars.md", "# 07: Usage bars"), ("8-Live Board!.md", "# 8: Live board")):
        with open(os.path.join(s.folder, name), "w") as f:
            f.write(f"{head}\n\n**Blocked by:** None\n")
    assert s.build() == ""
    assert [t["branch"] for _, t in sorted(s.state["tickets"].items())] == \
        ["tk/x/01-x", "tk/x/07-usage-bars", "tk/x/08-live-board"]
    assert _git(s.state["tickets"]["07"]["worktree"], "rev-parse", "--abbrev-ref", "HEAD") == "tk/x/07-usage-bars"
    assert s.worktree_add_calls("01")[0]["create"] is False and s.status("01") == "running"


def test_a_set_builds_on_the_branch_the_flow_named(make_set):
    s = make_set({"01": None}, build=False)
    paths.step_done(s.flow, "t0", choice="tickets", branch="fix/NRA-61-login-redirect")
    assert s.build() == ""
    st = s.state
    assert st["feature_branch"] == "fix/NRA-61-login-redirect"
    assert _git(st["feature_checkout"], "rev-parse", "--abbrev-ref", "HEAD") == "fix/NRA-61-login-redirect"
    assert st["tickets"]["01"]["branch"] == "tk/x/01-x"       # tickets stay under their folder's name
    assert s.state["tickets"]["01"]["base"] == "fix/NRA-61-login-redirect"


def test_a_set_made_in_a_folder_with_no_branch_out_reads_against_the_default_branch(make_set):
    s = make_set({"01": None}, build=False)
    _git(s.main, "branch", "fix/old")
    _git(s.main, "checkout", "-q", "--detach")
    assert s.build() == "" and s.state["base"] == "master"


def test_a_set_on_a_branch_that_was_here_already_takes_no_base_from_the_folder(make_set):
    s = make_set({"01": None}, build=False)
    _git(s.main, "branch", "feat/x")                          # cut from something else, a release branch say
    assert s.build() == "" and s.state["feature_branch"] == "feat/x" and s.state["base"] == ""


def test_a_set_started_again_after_a_failed_start_keeps_its_base(make_set, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("boom")
    s = make_set({"01": None}, build=False)
    with monkeypatch.context() as m:
        m.setattr(tickets.flowbranch, "carry_and_commit", boom)      # its branch is made by then
        assert s.build() == "boom" and s.state["status"] == "stopped"
    assert s.build() == "" and s.state["base"] == "master"


def test_a_set_approved_after_its_session_moved_on_keeps_the_flows_branch(make_set):
    s = make_set({"01": None}, build=False, on="approve")
    paths.step_done(s.flow, "t0", choice="tickets", branch="feat/usage-bars")
    assert s.build() == "" and s.state["status"] == "approve"
    paths.set_path(s.flow, "fix", "something else", "you")    # the session went on to another flow
    assert tickets.approve(s.folder) == ""
    assert s.state["feature_branch"] == "feat/usage-bars"


def test_a_set_builds_in_the_nested_repo_the_flow_named(make_set):
    s = make_set({"01": None}, build=False)
    code = os.path.join(s.main, "code")
    _git(s.main, "clone", "-q", s.main, code)
    paths.step_done(s.flow, "t0", choice="tickets", branch="feat/usage-bars")
    assert "code" in s.build() and s.state["status"] == "stopped"      # which repo isn't clear: nothing is made
    assert "feat/usage-bars" not in _git(s.main, "branch")
    paths.step_done(s.flow, "t0", repo="code")
    assert s.build() == "" and s.state["feature_branch"] == "feat/usage-bars"
    assert "feat/usage-bars" in _git(code, "branch") and "feat/usage-bars" not in _git(s.main, "branch")
    assert "tk/x/01-x" in _git(code, "branch")


def test_how_a_ticket_ends_is_judged(make_set):
    """One set, one ticket per outcome; 05-08 wait on 01-04."""
    s = make_set({"01": None, "02": None, "03": None, "04": None,
                  "05": "#01", "06": "#02", "07": "#03", "08": "#04"})
    s.fail("01")                                  # an error is a fix, and holds its dependents
    assert s.status("01") == "fix" and s.status("05") == "queued"
    s.leave("02")
    s.finish("02", commit=False)                  # StepDone with work left uncommitted
    assert s.status("02") == "fix" and s.status("06") == "queued"
    assert s.state["tickets"]["02"]["why"] == "StepDone, but uncommitted changes"
    # apex learn-docs #01 (2026-12-01): a design ticket ("No repo code changes", its pick in the
    # git-ignored ticket folder) called StepDone with a clean worktree. Judged fix for want of a
    # commit, it held #02 through two retries, until a third committed a doc just to pass.
    s.finish("03", commit=False)
    assert s.status("03") == "done" and s.status("07") == "running"
    # Its checkout switched to a branch of its own and committed there: its own branch is empty
    # and the tree is clean, yet the work isn't in the set. Done would merge the set without it.
    _git(s.state["tickets"]["04"]["worktree"], "switch", "-qc", "feat/elsewhere")
    s.commit("04")
    s.finish("04", commit=False)
    assert (s.status("04"), s.status("08")) == ("fix", "queued")
    assert s.state["tickets"]["04"]["why"] == "StepDone, but its checkout left its branch"


def test_a_stopped_turn_a_parked_limit_and_other_sessions_move_nothing(make_set, monkeypatch):
    from bridge import limits
    s = make_set({"01": None, "02": None, "03": "#01"})
    s.commit("01")
    paths.step_done(s.sid("01"), store.latest_turn_id(s.sid("01")))
    job = s.job("01")
    job.interrupted = True                        # you pressed Stop: nothing moves by itself
    tickets.after_turn(job)
    assert s.status("01") == "running" and s.status("03") == "queued"
    monkeypatch.setattr(limits, "parked", lambda: {s.sid("02"): {"kind": "limit"}})
    s.fail("02")                                  # a parked limit is no fix
    assert s.status("02") == "running"
    job = SimpleNamespace(store_session_id=s.flow, id="x", status="error", interrupted=False)
    assert tickets.after_turn(job) is False and s.status("02") == "running"   # other sessions are no tickets


def test_boot_judges_turns_that_ended_unheard_and_leaves_a_parked_one_alone(make_set, monkeypatch):
    from bridge import limits
    s = make_set({"01": None, "02": None, "03": None, "04": "#01"})
    s.commit("01")
    paths.step_done(s.sid("01"), store.latest_turn_id(s.sid("01")))
    for n, st in (("01", "done"), ("02", "error"), ("03", "error")):          # ended while nothing listened
        store.finish_turn(store.latest_turn_id(s.sid(n)), st, 0, 1)
    monkeypatch.setattr(limits, "parked", lambda: {s.sid("03"): {"kind": "limit"}})   # 03 hit the limit and parked
    paths._cache.clear()                          # a restart: nothing in memory, set.json and the DB stay
    tickets.boot()
    assert (s.status("01"), s.status("02"), s.status("04")) == ("done", "fix", "running")
    assert s.status("03") == "running"
    assert s.start_calls("01") == s.start_calls("02") == 1      # never a double start


def test_off_starts_nothing_and_a_missing_ticket_file_is_held_not_fatal(make_set):
    s = make_set({"01": None, "04": "#01"}, on=False)        # approved while TICKETS was off
    assert s.running() == [] and not s.starts
    os.remove(s.path("01"))
    s.switch(True)
    tickets.tick(s.folder)
    assert s.status("01") == "missing" and s.status("04") == "queued" and not s.starts


_DONE = ("While you work, run only the tests for the code you touch. When it is done, run the project's full "
         f"suite once, through {tickets._SLOT} (in front of its command, as `{tickets._SLOT} npm test`) and with the "
         "longest timeout the Bash tool allows: it waits while another session's suite runs, so suites don't slow "
         "down or fail each other, and the wait counts toward the timeout. After a fix, rerun only what failed, "
         "then call StepDone.")


def test_first_prompt_title_and_path(make_set):
    s = make_set({"01": None, "02": "#01"})
    t = s.state["tickets"]["01"]
    assert s.starts == [{"sid": t["session_id"], "project": t["worktree"], "origin": "ticket", "prompt":
                         f"/mattpocock-skills:implement {s.path('01')}\n\nThis is ticket #01 of x. Work on branch "
                         "tk/x/01-x in this checkout and commit there. " + _DONE + tickets._REPORT
                         + tickets._elsewhere(s.state, "01")}]
    sess = store.get_session(t["session_id"])
    assert (sess["title"], sess["cwd"], sess["origin"]) == ("#01 T01", t["worktree"], "ticket")
    assert s.state["feature_branch"] == "feat/x" and _git(t["worktree"], "rev-parse", "--abbrev-ref", "HEAD") == "tk/x/01-x"
    f = paths.get(t["session_id"])
    assert (f["path"], f["skill"]) == ("one", "implement")
    # it says where work in another repo goes, and where the whole set stands
    first = s.starts[0]["prompt"]
    assert "another repo" in first and "<repo>/tk-x-01-x" in first and "branch tk/x/01-x" in first
    assert "foreground" in first and f"{tickets._STATUS} x." in first
    s.finish("01")
    assert "start from tk/x/01-x there" in s.starts[-1]["prompt"] and f"{tickets._STATUS} x." in s.starts[-1]["prompt"]


def test_ticket_step_done_starts_no_flow_step(make_set, monkeypatch):
    from bridge import queue_manager
    s = make_set({"01": None})
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append(kw))
    paths.step_done(s.sid("01"), store.latest_turn_id(s.sid("01")))
    monkeypatch.setattr(aifeatures, "enabled", lambda key: True)       # AUTO NEXT STEPS too
    _reseed()
    assert paths.continue_after_turn(s.job("01")) is False and not q


# --- tickets written into a building set (2026-11-17: the NR super session built its new 21-24 itself) ---

def _flow_turn_ends(s, interrupted=False):
    return tickets.after_turn(SimpleNamespace(store_session_id=s.flow, id="t", status="done",
                                              interrupted=interrupted, runtime=None, chat_id=1))


def test_a_ticket_the_flow_writes_into_a_building_set_joins_it(make_set):
    s = make_set({"01": None, "02": "#01"})
    _write(s.folder, "03", "T03", "#01")
    _write(s.folder, "04", "T04")
    _write(s.folder, "02", "T02", "#01, #03")      # not started yet: it may wait for a new one too
    _write(s.folder, "01", "T01", "#04")           # started: its graph stays as approved
    assert _flow_turn_ends(s, interrupted=True) is False and "03" not in s.state["tickets"]   # after a Stop nothing moves
    assert _flow_turn_ends(s) is False             # the flow's session is still no ticket's
    assert s.status("04") == "running" and s.status("03") == "queued"
    assert s.state["tickets"]["03"]["branch"] == "tk/x/03-x"
    assert s.state["tickets"]["02"]["blocked_by"] == ["01", "03"] and s.state["tickets"]["01"]["blocked_by"] == []
    s.finish("01")
    assert s.status("03") == "running" and s.status("02") == "queued"
    s.finish("03")
    assert s.status("02") == "running"


def test_a_new_ticket_built_elsewhere_stays_out_and_its_dependent_says_why_once(make_set):
    s = make_set({"01": None})
    _write(s.folder, "02", "T02")
    with open(s.path("02")) as f:
        body = f.read().replace("ready-for-agent", "done (branch tk/x-02, unpushed)")
    with open(s.path("02"), "w") as f:
        f.write(body)
    _write(s.folder, "03", "T03", "#02")
    before = s.kinds.count("tickets")
    _flow_turn_ends(s)
    _flow_turn_ends(s)
    assert sorted(s.state["tickets"]) == ["01"] and s.kinds.count("tickets") == before + 1


def test_turn_end_reaches_the_scheduler(monkeypatch):
    seen = []
    monkeypatch.setattr(tickets, "after_turn", seen.append)
    job = SimpleNamespace(store_session_id=None, id="t", status="done", interrupted=False, runtime=None, chat_id=1)
    runner._continue_after_turn(job)  # noqa: SLF001
    assert seen == [job]


# --- fix round 1 ----------------------------------------------------------------


def test_a_fix_forgets_its_step_done_and_a_refused_retry_keeps_the_one_you_recorded(make_set):
    s = make_set({"01": None, "02": None, "04": "#01"})
    s.leave("01")
    s.finish("01", commit=False)                   # said done, committed nothing
    assert s.status("01") == "fix" and paths.get(s.sid("01"))["done"] == []
    s.hand_turn("01")                              # it commits half of it, with no new StepDone
    s.commit("01")
    s.end("01", "done")
    assert s.status("01") == "fix" and s.status("04") == "queued"
    s.fail("02")
    s.hand_turn("02")                              # you drive it by hand, and that turn calls StepDone
    paths.step_done(s.sid("02"), store.latest_turn_id(s.sid("02")))
    s.refuse = True                                # ...while it still runs, you tap retry
    assert tickets.retry(s.folder, "02") != ""
    assert s.status("02") == "fix" and paths.get(s.sid("02"))["done"] == ["implement"]


def test_a_merged_set_goes_on_to_retro_and_builds_nothing_again(make_set, monkeypatch):
    from bridge import queue_manager
    s = make_set({"01": None}, build=False)
    for t in ("a", "b", "c"):
        paths.step_done(s.flow, t)                 # grill, spec, tickets: build is next
    assert s.build() == ""
    s.finish("01")
    tickets.save(s.folder, {**s.state, "status": "merged"})      # what the merge session ends with
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append(kw["prompt"]))
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns"))
    _reseed()
    starts = len(s.starts)
    assert paths.advance(s.flow, "merge") is True
    assert q == ["/mattpocock-skills:retro"] and len(s.starts) == starts
    assert s.build() == "x is already merged" and len(s.starts) == starts


def test_boot_fixes_a_ticket_whose_turn_never_began(make_set):
    s = make_set({"01": None}, build=False)
    s.no_turn = True                               # the restart came between its session and its turn
    assert s.build() == ""
    paths._cache.clear()
    tickets.boot()
    assert s.status("01") == "fix" and s.start_calls("01") == 1


# --- MERGE, RETRO, clean-up ----------------------------------------------------

def _merges(s):
    return [x for x in s.starts if x["origin"] == "ticket-merge"]


def _finish_all(s, *ns):
    for n in ns:
        s.finish(n)


def _merge_job(s, status="done"):
    sid = s.state["merge_session"]
    store.finish_turn(store.latest_turn_id(sid), status, 0, 1)
    return SimpleNamespace(store_session_id=sid, id=store.latest_turn_id(sid), status=status, interrupted=False,
                           runtime=None, chat_id=1, result="", error_msg=None)


def test_merge_prompt_lists_branches_in_dependency_order(make_set):
    s = make_set({"01": "#03", "02": None, "03": None})
    _finish_all(s, "02", "03")
    assert not _merges(s)                                  # the merge starts once every ticket is done
    assert "build" not in paths.get(s.flow)["done"]        # FLOW shows BUILD running while tickets build
    s.finish("01")
    assert "build" in paths.get(s.flow)["done"]
    (m,) = _merges(s)
    assert m["prompt"] == ("No path for this message.\n\nFirst run the project's full test suite on feat/x as it is, so you "
                           "can tell what already failed from what the merge breaks.\n"
                           "Merge these branches into feat/x, in this order, each with git merge --no-ff: "
                           "tk/x/02-x, tk/x/03-x, tk/x/01-x\nResolve any clash so both tickets' work survives, run the "
                           "project's full test suite, fix what breaks, and commit. End your final reply with what "
                           "failed before the merge and what fails after it. Then call StepDone. "
                           f"Run tests in the foreground. Run each full suite through {tickets._SLOT}, in front of its "
                           "command, with the longest timeout the Bash tool allows.")
    sess = store.get_session(m["sid"])
    assert (sess["title"], sess["origin"], sess["cwd"]) == ("Merge x", "ticket-merge", s.state["feature_checkout"])
    assert (s.state["status"], s.state["merge_session"]) == ("merging", m["sid"])
    assert paths.get(m["sid"])["path"] == "one"
    tickets.tick(s.folder)                                 # starting the merge is idempotent
    tickets.start_merge(s.folder)
    tickets.boot()
    assert len(_merges(s)) == 1


def _merged_set(s):
    s.finish("01")
    s.finish("02")
    st = s.state
    # 01 merges onto the feature branch; 02 does not
    _git(st["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/01-x")
    tickets.save(s.folder, {**st, "status": "merged"})
    return st


def test_cleanup_skips_unmerged(make_set):
    s = make_set({"01": None, "02": None})
    st = _merged_set(s)
    skipped = tickets.cleanup(s.folder)[1]
    assert skipped == ["tk/x/02-x"]
    assert not os.path.isdir(st["tickets"]["01"]["worktree"]) and os.path.isdir(st["tickets"]["02"]["worktree"])
    assert "tk/x/01-x" not in _git(s.main, "branch", "--format=%(refname:short)").split()
    assert tickets.merged_count(s.state) == 0               # 01's branch is gone now


def test_cleanup_waits_for_merged_and_skips_a_dirty_worktree_or_one_at_work(make_set):
    s = make_set({"01": None, "02": None})
    assert tickets.merged_count(s.state) == 0                # running: a fresh branch at the feature tip isn't counted
    _finish_all(s, "01", "02")
    assert tickets.merged_count(s.state) == 0                # done, not merged
    assert sorted(tickets.cleanup(s.folder)[1]) == ["tk/x/01-x", "tk/x/02-x"]       # not merged yet: nothing is touched
    st = s.state
    _merge_for_real(s)
    assert tickets.merged_count(st) == 2
    tickets.save(s.folder, {**st, "status": "merged"})
    with open(os.path.join(st["tickets"]["01"]["worktree"], "wip.txt"), "w") as f:
        f.write("x")
    s.hand_turn("02")                                                  # you typed into the ticket's session
    removed, skipped = tickets.cleanup(s.folder)
    assert (removed, sorted(skipped)) == ([], ["tk/x/01-x", "tk/x/02-x"])
    assert os.path.isdir(st["tickets"]["01"]["worktree"]) and os.path.isdir(st["tickets"]["02"]["worktree"])


def _dpost(path, body, chat=1):
    """POST as the dashboard of `chat` (the sets here are chat 1's)."""
    from bridge.dashboard import server as dash
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    real, dash._chat = dash._chat, lambda: chat
    try:
        h._post_api(path, body)
    finally:
        dash._chat = real
    return box


def test_ticket_endpoints_only_take_registered_folders_of_the_chats_own(make_set, tmp_path, monkeypatch):
    from bridge.dashboard import server as dash
    s = make_set({"01": None})
    for p in ("/local/tickets/retry", "/local/tickets/cleanup", "/local/tickets/go"):
        for body in ({"folder": str(tmp_path), "n": "01"}, {"n": "01"}, {"folder": 5}):
            r = _dpost(p, body)
            assert r["code"] == 404 and "error" in r["obj"]
    assert _dpost("/local/tickets/retry", {"folder": s.folder, "n": "01"})["obj"] == {"text": "#01 is still working"}
    assert _dpost("/local/tickets/retry", {"folder": s.folder, "n": "09"})["obj"] == {"text": "#09 isn't waiting for a retry"}
    assert _dpost("/local/tickets/cleanup", {"folder": s.folder})["obj"] == {"removed": [], "skipped": ["tk/x/01-x"]}
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    monkeypatch.setattr(dash, "_chat", lambda: 1)
    h._get_api("/local/tickets", {})
    (one,) = box["obj"]["sets"]
    assert one["folder"] == s.folder and one["merged"] == 0 and one["status"] == "building"
    assert one["tickets"]["01"]["session"] == "running"
    monkeypatch.setattr(dash, "_chat", lambda: 2)
    h._get_api("/local/tickets", {})
    assert box["obj"] == {"sets": []}
    for p in ("/local/tickets/retry", "/local/tickets/cleanup", "/local/tickets/build"):
        assert _dpost(p, {"folder": s.folder, "n": "01"}, chat=2)["code"] == 404, p


def test_a_retry_whose_turn_records_step_done_at_once_still_finishes(make_set, monkeypatch):
    s = make_set({"01": None})
    s.leave("01")
    s.finish("01", commit=False)
    real = runner.start_streaming_job

    def fast(chat_id, prompt, image_paths, session_id=None, **kw):
        job = real(chat_id, prompt, image_paths, session_id=session_id, **kw)
        s.commit("01")
        paths.step_done(session_id, job.id)       # StepDone before start returns
        return job
    monkeypatch.setattr(runner, "start_streaming_job", fast)
    assert tickets.retry(s.folder, "01") == ""
    assert paths.get(s.sid("01"))["done"] == ["implement"]
    assert s.end("01", "done") and s.status("01") == "done"


def test_a_merge_error_is_fix_and_a_retry_with_fast_step_done_ends_merged(make_set, monkeypatch):
    s = make_set({"01": None})
    s.finish("01")
    sid = s.state["merge_session"]
    tickets.after_turn(_merge_job(s, "error"))
    assert s.state["status"] == "fix"
    real = runner.start_streaming_job

    def fast(chat_id, prompt, image_paths, session_id=None, **kw):
        job = real(chat_id, prompt, image_paths, session_id=session_id, **kw)
        _merge_for_real(s)
        paths.step_done(session_id, job.id)
        return job
    monkeypatch.setattr(runner, "start_streaming_job", fast)
    assert tickets.retry(s.folder, "merge") == ""
    assert s.state["status"] == "merging" and len(_merges(s)) == 2 and s.state["merge_session"] == sid
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"
    assert "Merge these branches" in s.starts[-1]["prompt"]


def test_a_refused_merge_retry_keeps_the_path_state(make_set):
    s = make_set({"01": None})
    s.finish("01")
    sid = s.state["merge_session"]
    paths.step_done(sid, "t1")
    tickets.after_turn(_merge_job(s, "error"))
    s.refuse = True
    assert tickets.retry(s.folder, "merge") == "the bridge refused the run"
    assert paths.get(sid)["done"] == ["merge"] and s.state["status"] == "fix"


def test_a_cycle_stops_the_set_and_its_build_action_builds_it_again(make_set, tmp_path, monkeypatch):
    import time
    s = make_set({"01": None, "02": "#05", "05": "#02"}, build=False)
    assert s.build().startswith("cycle:") and s.kinds == ["tickets"]    # with a notice
    assert s.state["status"] == "stopped" and not s.starts
    at = s.state["flow_at"]
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 100)
    paths.set_path(s.flow, "fix", "a new crash", "claude")      # the flow session moved on
    monkeypatch.setattr(time, "time", real)
    _write(s.folder, "05", "T05")                            # the cycle fixed by hand
    assert _dpost("/local/tickets/build", {"folder": str(tmp_path)})["code"] == 404
    assert _dpost("/local/tickets/build", {"folder": s.folder})["obj"] == {"text": "Building."}
    assert s.state["status"] == "building" and s.running() == ["01", "05"]
    assert s.state["flow_at"] == at                          # it stays with the path it was written for
    assert _dpost("/local/tickets/build", {"folder": s.folder})["obj"] == {"text": "x is already building"}


def _merge_for_real(s):
    """What the merge session does: every ticket branch onto the feature branch."""
    st = s.state
    for t in st["tickets"].values():
        _git(st["feature_checkout"], "merge", "--no-ff", "-m", "m", t["branch"])


def test_an_old_set_leaves_a_new_path_in_its_flow_session_alone(make_set, monkeypatch):
    import time
    from bridge import queue_manager
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append(kw["prompt"]))
    s = make_set({"01": None}, build=False)
    for t in ("a", "b", "c"):
        paths.step_done(s.flow, t)                 # build is next
    assert s.build() == ""
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 100)
    paths.set_path(s.flow, "fix", "a new crash", "claude")      # the flow session moved on
    monkeypatch.setattr(time, "time", real)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns"))
    _reseed()
    s.finish("01")                                 # BUILD done, merge starts
    _merge_for_real(s)
    sid = s.state["merge_session"]
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"
    f = paths.get(s.flow)
    assert (f["path"], f["done"], f["next"]) == ("fix", [], None) and not q


def test_a_merge_step_done_with_a_branch_left_out_is_fix(make_set, monkeypatch):
    s = make_set({"01": None, "02": None})
    _finish_all(s, "01", "02")
    _git(s.state["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/01-x")    # 02 left out
    said = []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append((kind, subject, kw.get("body"))))
    sid = s.state["merge_session"]
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "fix"
    assert said == [("tickets", s.flow, "MERGE called StepDone, but tk/x/02-x isn't merged into feat/x yet.")]


def test_ticket_and_merge_sessions_run_claude_whatever_the_projects_default(make_set, monkeypatch):
    from bridge import profiles
    monkeypatch.setattr(profiles, "project_default", lambda project: "kimi-p")
    monkeypatch.setattr(profiles, "get", lambda pid: {"id": pid, "agent": "kimi"} if pid == "kimi-p" else None)
    s = make_set({"01": None})
    assert store.get_session(s.sid("01"))["profile_id"] is None
    s.finish("01")
    assert store.get_session(s.state["merge_session"])["profile_id"] is None


def test_turning_tickets_or_skill_paths_on_resumes_the_sets(monkeypatch):
    import threading
    booted = threading.Event()
    monkeypatch.setattr(aifeatures, "set_enabled", lambda key, on: None)   # nothing persisted
    monkeypatch.setattr(tickets, "boot", booted.set)
    _dpost("/local/aifeatures", {"key": "autopick", "enabled": True})
    _dpost("/local/aifeatures", {"key": "ticketruns", "enabled": False})
    assert not booted.wait(0.2)
    for key in ("ticketruns", "router"):
        booted.clear()
        assert _dpost("/local/aifeatures", {"key": key, "enabled": True})["obj"]["ok"] is True
        assert booted.wait(5), key


def test_build_takes_the_folder_this_flow_wrote(make_set):
    s = make_set({"01": None}, build=False)
    store.append_event(s.flow, "t-tk", {"type": "tool", "name": "Write", "summary": s.path("01")})
    other = os.path.join(s.main, ".mystical", "tickets", "y")    # newer, from another session
    os.makedirs(other)
    _write(other, "01", "Not ours")
    os.utime(os.path.join(other, "01-x.md"), (2e9, 2e9))
    assert s.build() == "" and s.state["status"] == "building"
    assert tickets.load(other) == {}


def test_racing_boots_open_one_merge_session(make_set, monkeypatch):
    import threading
    s = make_set({"01": None})
    s.finish("01")
    tickets.save(s.folder, {**s.state, "merge_session": ""})
    before = len(_merges(s))
    gate, real = threading.Barrier(2), tickets.load

    def load(folder):
        st = real(folder)
        if st.get("status") == "merging" and not st.get("merge_session"):
            try:
                gate.wait(0.5)   # both boots read "no merge session" before either acts
            except threading.BrokenBarrierError:
                pass
        return st
    monkeypatch.setattr(tickets, "load", load)
    ts = [threading.Thread(target=tickets.boot) for _ in range(2)]
    [t.start() for t in ts]
    [t.join(10) for t in ts]
    assert len(_merges(s)) == before + 1                   # boot opens the merge a restart cut before its session
    assert s.state["merge_session"] and s.state["status"] == "merging"


# --- a merge turn, or a turn a restart left unheard, that ended to wait on a background command ---

def _carry_ons(monkeypatch):
    """What the scheduler queues as carry-ons: (session, prompt, surface)."""
    from bridge import queue_manager
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append((sid, kw["prompt"], kw["surface"])))
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"items": []})
    return q


def test_a_merge_turn_that_ends_without_step_done_is_told_to_carry_on_twice(make_set, monkeypatch):
    q = _carry_ons(monkeypatch)
    s = make_set({"01": None})
    s.finish("01")
    sid = s.state["merge_session"]
    said = []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append((kind, subject)))
    for _ in range(4):
        tickets.after_turn(_merge_job(s))          # "The full suite is still running; I'll report once it finishes."
        store.start_turn(sid, uuid.uuid4().hex, "carry on", [])
    assert s.state["status"] == "merging"
    assert [x[0] for x in q] == [sid] * 2 and q[0][2] == "carry-on"
    assert "foreground" in q[0][1] and "finish the merge" in q[0][1]
    assert said == [("tickets", sid)]              # carry-ons spent: it says once that it waits on you
    tickets.after_turn(_merge_job(s, "error"))
    assert tickets.retry(s.folder, "merge") == ""
    tickets.after_turn(_merge_job(s))
    assert len(q) == 3                             # a retry is a new run: its carry-ons are back


def test_boot_tells_a_ticket_that_ended_unheard_without_step_done_to_carry_on(make_set, monkeypatch):
    q = _carry_ons(monkeypatch)
    s = make_set({"01": None, "02": None})
    for n in ("01", "02"):
        store.finish_turn(store.latest_turn_id(s.sid(n)), "done", 0, 1)
    store.append_event(s.sid("02"), store.latest_turn_id(s.sid("02")), {"type": "stopped"})   # your Stop moves nothing
    paths._cache.clear()
    tickets.boot()
    assert [x[0] for x in q] == [s.sid("01")] and "finish the ticket" in q[0][1]
    assert s.running() == ["01", "02"] and s.start_calls("01") == 1
    tickets.boot()
    tickets.boot()
    assert len(q) == 2                             # NUDGES per run, however many restarts


def test_boot_tells_a_merge_that_ended_unheard_without_step_done_to_carry_on(make_set, monkeypatch):
    q = _carry_ons(monkeypatch)
    s = make_set({"01": None})
    s.finish("01")
    sid = s.state["merge_session"]
    store.finish_turn(store.latest_turn_id(sid), "done", 0, 1)    # the telegram-widgets merge, 2026-11-11
    paths._cache.clear()
    tickets.boot()
    assert [x[0] for x in q] == [sid] and s.state["status"] == "merging" and len(_merges(s)) == 1
    store.append_event(sid, store.latest_turn_id(sid), {"type": "stopped"})
    tickets.boot()
    assert len(q) == 1                             # after your Stop nothing moves by itself
    store.start_turn(sid, uuid.uuid4().hex, "go on", [])
    store.finish_turn(store.latest_turn_id(sid), "error", 0, 1)
    tickets.boot()
    assert s.state["status"] == "fix"              # an error that ended unheard is judged at boot


# --- AUTO-START off: a set waits for Approve & build ---------------------------

def test_approve_before_build_waits_and_starts_nothing(make_set):
    s = make_set({"01": None, "02": "#01"}, on="approve")
    assert s.state["status"] == "approve" and s.starts == [] and s.adds == []
    assert {t["status"] for t in s.state["tickets"].values()} == {"queued"}
    assert s.state["feature_branch"] == "" and tickets.sets()
    assert _git(s.main, "branch", "--format=%(refname:short)") == "master"
    assert s.build() == "" and s.state["status"] == "approve"   # asked again: still waiting, still nothing started
    tickets.boot()                                              # boot leaves it alone
    s.switch(True)                                              # AUTO-START on while it waits counts for later sets only
    assert s.build() == "" and s.state["status"] == "approve" and s.starts == []


@pytest.mark.parametrize("graph,waits", [({"01": None}, False), ({"01": None, "02": "#01"}, True)])
def test_a_tasks_one_part_starts_without_asking_and_two_wait(make_set, graph, waits):
    from contextlib import closing
    s = make_set(graph, build=False, on="approve")
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET origin='work' WHERE id=?", (s.flow,))
        c.commit()
    assert s.build() == ""
    assert (s.state["status"] == "approve") is waits and bool(s.starts) is not waits


def test_approve_validates_and_builds(make_set, tmp_path):
    s = make_set({"01": None, "02": "#01"}, on="approve")
    assert _dpost("/local/tickets/approve", {"folder": str(tmp_path)})["code"] == 404
    assert _dpost("/local/tickets/approve", {"folder": s.folder}, chat=2)["code"] == 404
    assert _dpost("/local/tickets/approve", {"folder": s.folder})["obj"] == {"text": "Building."}
    assert s.state["status"] == "building" and s.state["feature_branch"] and s.running() == ["01"]
    assert tickets.approve(s.folder) == "x is already building"


_EMIT = notices.emit   # the feed itself; BuiltSet swaps in a recorder


def test_a_waiting_set_needs_you_until_approved_and_rings_once(make_set, monkeypatch):
    s = make_set({"01": None, "02": "#01"}, build=False, on="approve")
    monkeypatch.setattr(notices, "emit", _EMIT)
    waits = lambda: [(n["kind"], n["verb"], n["body"]) for n in notices.needs({}) if n["session_id"] == s.flow]  # noqa: E731
    assert s.build() == ""
    assert waits() == [("tickets_wait", "PARTS", "2 parts wait for your approval")]
    assert s.build() == ""                                  # built again while it waits: no second ring
    assert [r["kind"] for r in notices.feed() if r["subject"] == s.flow] == ["tickets_wait"]
    assert tickets.approve(s.folder) == ""
    assert waits() == []


def test_a_waiting_set_outlives_its_notice(make_set):
    s = make_set({"01": None}, on="approve")               # the recorder: no feed row, as once it is a day old
    [n] = [n for n in notices.needs({}) if n["session_id"] == s.flow]
    assert (n["kind"], n["body"]) == ("tickets_wait", "1 part waits for your approval")
    assert n["at"] == tickets.sets()[0]["created"]          # when it began to wait, from the set itself
    asking = {s.flow: {"state": "awaiting", "kind": "question", "label": "which one?"}}
    assert [n["kind"] for n in notices.needs(asking) if n["session_id"] == s.flow] == ["question"]   # one row a session
    store.set_lifecycle(s.flow, "abandoned")                # gone from the sidebar: gone from the bell too
    assert [n for n in notices.needs({}) if n["session_id"] == s.flow] == []


def test_not_now_stops_a_waiting_set_and_build_makes_it_wait_again(make_set):
    s = make_set({"01": None}, on="approve")
    assert _dpost("/local/tickets/decline", {"folder": s.folder})["obj"] == {"text": "Stopped."}
    assert s.state["status"] == "stopped" and "error" not in s.state and s.starts == []   # set aside, not failed
    assert [n for n in notices.needs({}) if n["session_id"] == s.flow] == []
    assert tickets.decline(s.folder) == "x is already stopped"
    assert s.build() == "" and s.state["status"] == "approve"


# --- a ticket that works in a second repo -------------------------------------

def _other_repo(s, n, commit=True, name="other"):
    """A second repo, as Rivendell beside Mystical: its own main checkout and the
    worktree a ticket session makes there by the prompt's convention."""
    root = os.path.dirname(s.main)
    other = os.path.join(root, name)
    os.makedirs(other)
    for a in (("init", "-q", "-b", "main"), ("config", "user.email", "t@t"), ("config", "user.name", "t")):
        _git(other, *a)
    with open(os.path.join(other, "a.txt"), "w") as f:
        f.write("a\n")
    _git(other, "add", "-A")
    _git(other, "commit", "-qm", "init")
    wt = git.worktree_path_for(other, f"tk/x/{n}-x")
    os.makedirs(os.path.dirname(wt), exist_ok=True)
    _git(other, "worktree", "add", "-q", "-b", f"tk/x/{n}-x", wt, "main")
    if commit:
        with open(os.path.join(wt, f"{n}.txt"), "w") as f:
            f.write(n)
        _git(wt, "add", "-A")
        _git(wt, "commit", "-qm", f"ticket {n} in {name}")
    return other


def test_work_in_another_repo_counts_once_committed(make_set):
    s = make_set({"01": None, "02": "#01", "03": None})
    other = _other_repo(s, "01")
    s.finish("01", commit=False)                  # nothing in this repo: the work is in the other one
    assert s.status("01") == "done" and s.status("02") == "running"
    assert s.state["tickets"]["01"]["repos"] == [other]
    third = _other_repo(s, "03", commit=False, name="third")
    with open(os.path.join(git.worktree_path_for(third, "tk/x/03-x"), "half.txt"), "w") as f:
        f.write("x")
    s.finish("03", commit=False)                  # left uncommitted there
    assert s.status("03") == "fix" and s.state["tickets"]["03"]["repos"] == []   # an empty branch is no work


def test_merge_covers_the_other_repos_and_waits_for_them(make_set, monkeypatch):
    s = make_set({"01": None, "02": None})
    other = _other_repo(s, "02")
    s.finish("01")
    s.finish("02")
    (m,) = _merges(s)
    assert f"Then in {other}: merge tk/x/02-x into feat/x" in m["prompt"]
    _git(s.state["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/01-x")
    _git(s.state["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/02-x")
    said = []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append(kw.get("body")))
    sid = s.state["merge_session"]
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "fix"             # the other repo's branch isn't merged there yet
    assert said == [f"MERGE called StepDone, but tk/x/02-x in {other} isn't merged into feat/x yet."]
    _git(other, "branch", "feat/x", "tk/x/02-x")
    st = s.state
    st["status"] = "merging"
    tickets.save(s.folder, st)
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"


# --- a ticket turn that ends waiting on a background command -----------------

def test_a_turn_that_ends_without_step_done_is_told_to_carry_on_twice(make_set, monkeypatch):
    from bridge import queue_manager
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append((sid, kw["prompt"], kw["surface"])))
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"items": [{"status": "queued"}]})
    s = make_set({"01": None, "02": None, "03": None})
    s.end("02", "done")                           # no carry-on with your message queued
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"items": []})   # the Stop alone holds it back
    job = s.job("03")
    job.interrupted = True
    tickets.after_turn(job)
    assert q == []
    for _ in range(3):
        s.hand_turn("01")
        s.end("01", "done")                       # "I'll report once the suite finishes", then nothing
    assert s.status("01") == "running"
    assert [x[0] for x in q] == [s.sid("01")] * 2 and q[0][2] == "carry-on"
    assert "foreground" in q[0][1]


# --- a set that stalls says so, and carries on when asked ---------------------

def _quiet_queue(monkeypatch, items=()):
    from bridge import queue_manager
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: None)
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {"items": list(items)})


def test_a_fix_says_why_and_a_retry_is_a_new_turn_told_it(make_set, monkeypatch):
    s = make_set({"01": None, "02": None, "04": "#01"})
    said = []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append((kind, subject, kw.get("body"))))
    s.leave("01")
    s.finish("01", commit=False)
    s.fail("02")
    assert said == [("tickets", s.flow, "#01 T01 needs a fix: StepDone, but uncommitted changes. #04 waits for it. "
                                        "Retry it in PARTS."),
                    ("tickets", s.flow, "#02 T02 needs a fix: its turn failed. Retry it in PARTS.")]
    assert s.state["tickets"]["02"]["why"] == "its turn failed"
    s.refuse = True                                # a turn of yours runs in it: the session never hears this retry
    assert tickets.retry(s.folder, "02") == "the bridge refused the run"
    assert s.state["tickets"]["02"]["why"] == "its turn failed"
    s.refuse = False
    tickets.retry(s.folder, "02")
    assert "why" not in s.state["tickets"]["02"]              # running again: the old reason is gone
    assert "\nIt came back because: its turn failed.\n" in s.starts[-1]["prompt"]   # and the session is told it
    tickets.retry(s.folder, "01")                  # a new turn in its own session
    assert s.status("01") == "running" and s.start_calls("01") == 2 and paths.get(s.sid("01"))["done"] == []
    assert s.starts[-1]["prompt"] == (f"No path for this message.\n\nTry this ticket again: {s.path('01')}\n"
                                      "It came back because: StepDone, but uncommitted changes.\n"
                                      "Work on branch tk/x/01-x in this checkout and commit there. " + _DONE
                                      + tickets._REPORT + tickets._elsewhere(s.state, "01"))
    s.finish("01")
    assert s.status("01") == "done" and s.status("04") == "running"


def test_a_ticket_left_waiting_or_stopped_carries_on_when_asked(make_set, monkeypatch):
    _quiet_queue(monkeypatch)
    s = make_set({"01": None, "02": "#01", "03": None})
    assert tickets.retry(s.folder, "01") == "#01 is still working" and s.start_calls("01") == 1
    s.end("01", "done")                            # ended without StepDone: the slot waits on you
    assert s.status("01") == "running"
    assert tickets.retry(s.folder, "01") == ""
    assert s.start_calls("01") == 2 and s.status("01") == "running"
    assert s.starts[-1]["prompt"].startswith(f"No path for this message.\n\nCarry on with this ticket: {s.path('01')}\n")
    s.finish("01")
    assert s.status("01") == "done" and s.status("02") == "running"
    store.finish_turn(store.latest_turn_id(s.sid("03")), "stopped", 0, 1)
    job = s.job("03", "stopped")
    job.interrupted = True                         # you pressed Stop
    tickets.after_turn(job)
    assert tickets.retry(s.folder, "03") == "" and s.start_calls("03") == 2


def test_no_carry_on_while_something_is_queued_or_parked(make_set, monkeypatch):
    from bridge import limits
    _quiet_queue(monkeypatch, [{"status": "queued"}])
    s = make_set({"01": None})
    s.end("01", "done")
    assert tickets.retry(s.folder, "01") == "#01 has a message queued; it runs next" and s.start_calls("01") == 1
    _quiet_queue(monkeypatch)
    monkeypatch.setattr(limits, "parked", lambda: {s.sid("01"): {"kind": "limit"}})
    assert tickets.retry(s.folder, "01") == "#01 is paused and resumes by itself"
    assert s.start_calls("01") == 1
    monkeypatch.setattr(limits, "parked", lambda: {})
    s.refuse = True                                # a turn of yours began in it meanwhile
    assert tickets.retry(s.folder, "01") == "the bridge refused the run"
    assert s.status("01") == "running" and "why" not in s.state["tickets"]["01"]   # still waiting, no fix


def test_a_merge_left_waiting_carries_on_when_asked(make_set, monkeypatch):
    _quiet_queue(monkeypatch)
    s = make_set({"01": None})
    s.finish("01")
    sid = s.state["merge_session"]
    assert tickets.retry(s.folder, "merge") == "the merge is still working" and len(_merges(s)) == 1
    tickets.after_turn(_merge_job(s))              # ended without StepDone: it waits on you
    assert s.state["status"] == "merging"
    assert tickets.retry(s.folder, "merge") == ""
    assert len(_merges(s)) == 2 and s.state["merge_session"] == sid and s.state["status"] == "merging"
    _merge_for_real(s)
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"


def test_summaries_mark_what_waits_on_you(make_set, monkeypatch):
    _quiet_queue(monkeypatch)
    s = make_set({"01": None, "02": None})
    one = tickets.summaries()[0]
    assert (one["tickets"]["01"]["stalled"], one["merge_stalled"]) == (False, False)
    s.end("01", "done")
    assert tickets.summaries()[0]["tickets"]["01"]["stalled"] is True
    assert tickets.summaries()[0]["tickets"]["02"]["stalled"] is False
    s.finish("01")
    s.finish("02")
    assert tickets.summaries()[0]["merge_stalled"] is False                 # the merge turn runs
    tickets.after_turn(_merge_job(s))
    assert tickets.summaries()[0]["merge_stalled"] is True


# --- a ticket that names its repo -------------------------------------------

def _bare_repo(path):
    os.makedirs(path)
    for a in (("init", "-q", "-b", "main"), ("config", "user.email", "t@t"), ("config", "user.name", "t")):
        _git(path, *a)
    with open(os.path.join(path, "a.txt"), "w") as f:
        f.write("a\n")
    _git(path, "add", "-A")
    _git(path, "commit", "-qm", "init")
    return path


def _repos_line(s, n, line):
    with open(s.path(n), "a") as f:
        f.write(f"\n**Repos:** {line}\n")


def test_a_repos_line_resolves_under_base_path_and_rejects_a_non_repo(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path))
    other = _bare_repo(str(tmp_path / "org" / "other"))
    d = str(tmp_path / "set")
    os.makedirs(d)
    _write(d, "01", "A")
    with open(os.path.join(d, "01-x.md"), "a") as f:
        f.write("\n**Repos:** org/other, `~nobody-here/x`\n")
    with pytest.raises(tickets.TicketError, match="#01 builds in '~nobody-here/x', which is no git repo"):
        tickets.parse_dir(d)
    with open(os.path.join(d, "01-x.md"), "w") as f:
        f.write("# 01: A\n\n**Repos:** org/other\n\n**Blocked by:** None\n")
    assert tickets.parse_dir(d)[0].repos == (other,)


def test_a_ticket_that_names_another_repo_builds_only_there(make_set, monkeypatch):
    s = make_set({"01": None, "02": "#01", "03": None}, build=False)
    other = _bare_repo(os.path.join(os.path.dirname(s.main), "other"))
    _repos_line(s, "01", other)
    _repos_line(s, "02", other)
    assert s.build() == ""
    t = s.state["tickets"]["01"]
    assert t["worktree"] == git.worktree_path_for(other, "tk/x/01-x")
    assert "tk/x/01-x" not in git.branches(s.main)          # no empty branch at home
    assert store.get_session(t["session_id"])["cwd"] == t["worktree"]
    s.finish("01")                                        # commits in its worktree, the other repo
    assert s.status("01") == "done" and s.status("02") == "running"
    _git(other, "merge-base", "--is-ancestor", "tk/x/01-x", "tk/x/02-x")   # 02 builds on 01 there
    s.finish("02")
    s.finish("03")
    (m,) = _merges(s)
    assert "each with git merge --no-ff: tk/x/03-x\n" in m["prompt"]
    assert f"Then in {other}: merge tk/x/01-x, tk/x/02-x into feat/x" in m["prompt"]
    _git(s.state["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/03-x")
    _git(other, "branch", "feat/x", "tk/x/02-x")
    sid = s.state["merge_session"]
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"


def test_a_ticket_or_merge_session_is_never_a_projects_latest_session():
    # A plain bot message carries on the project's latest session: while a set builds, that was a ticket's.
    chat = 777_201
    mine = store.create_session(chat, "/")
    store.create_session(chat, "/", origin="ticket")          # newer
    store.create_session(chat, "/", origin="ticket-merge")    # newest
    assert store.latest_session(chat, "/")["id"] == mine["id"]
    assert store.ensure_session(chat, "/")["id"] == mine["id"]


def test_with_ponytail_on_a_ticket_reviews_its_diff_before_step_done(make_set, monkeypatch):
    s = make_set({"01": None}, build=False)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "ticketruns", "ponytail"))
    _reseed()
    assert s.build() == ""
    assert (
        "While you work, run only the tests for the code you touch. When it is done, review your branch's diff "
        "with the ponytail-review skill, fix what it finds and commit. Then run the project's full suite once, "
        f"through {tickets._SLOT}" in s.starts[0]["prompt"])
    s.leave("01")
    s.finish("01", commit=False)
    tickets.retry(s.folder, "01")
    assert "fix what it finds and commit. Then run the project's full suite once" in s.starts[-1]["prompt"]


# --- REVIEW: the council reads the merged work ---------------------------------

def _said(score, *found):
    """A reviewer's answer; each finding is (sev, file, line)."""
    return {"ok": True, "score": score, "summary": f"says {score}",
            "findings": [{"sev": sv, "file": f, "line": n, "title": f"{sv} at {f}:{n}"} for sv, f, n in found]}


_FIX = ("should", "01.txt", 1)    # something to fix: a round under the bar with nothing in it stops


@pytest.fixture
def reviewed(make_set, monkeypatch):
    """A one-ticket set whose merge session is merging, with REVIEW AFTER MERGE on.
    merged() is its turn ending merged. The council's reviewer, pings and queue are
    fakes: rounds run inline and the one seat answers from `said`. Git is real, so the
    council reads what the merge joined."""
    from bridge import council, queue_manager, waits
    s = make_set({"01": None}, build=False)
    for t in ("a", "b", "c"):
        paths.step_done(s.flow, t)                 # grill, spec, tickets: build is next
    assert s.build() == ""
    s.finish("01")                                 # BUILD done: the merge session opens
    r = SimpleNamespace(s=s, merge=s.state["merge_session"], queued=[], kinds=[], said=[])
    monkeypatch.setattr(council, "_spawn", lambda fn, *a: fn(*a))
    monkeypatch.setattr(council, "settings", lambda: dict(council.DEFAULTS, refute=False, severity_gate=False))   # the loop before R2
    monkeypatch.setattr(council, "seats_for",
                        lambda session, st: {"claude:1": dict(council._seat("on"), agent="claude", label="")})
    monkeypatch.setattr(council, "seat_claude", lambda *a, **k: r.said.pop(0))
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: r.queued.append((sid, kw["prompt"])) or "item-1")
    monkeypatch.setattr(queue_manager, "snapshot",
                        lambda sid: {"items": [{"id": "item-1", "status": "done", "job_id": None}]})
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: r.kinds.append(kw["kind"]))
    monkeypatch.setattr(waits, "target_ended", lambda job: None)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns", "mergereview"))
    _reseed()

    def merged():
        _merge_for_real(s)
        paths.step_done(r.merge, store.latest_turn_id(r.merge))
        return tickets.after_turn(_merge_job(s))

    def fixed():
        """The merge session's fix turn ends: the council reads again."""
        return council.after_turn(SimpleNamespace(id=uuid.uuid4().hex, store_session_id=r.merge, status="done",
                                                  interrupted=False, result="", texts=[], events=[], chat_id=1,
                                                  runtime=None))
    r.merged, r.fixed, r.council = merged, fixed, council
    return r


def test_the_council_reads_the_merged_work_the_merge_session_fixes_it_and_a_pass_starts_retro(reviewed):
    r = reviewed
    r.said = [_said(7.0, _FIX)]
    assert r.merged() is True
    c = r.council.get(r.merge)
    assert (c["status"], c["cwd"]) == ("fixing", r.s.state["feature_checkout"])
    (sid, prompt), = r.queued                          # the fix goes to the merge session, and RETRO waits
    assert sid == r.merge and prompt.startswith("[council 1/5] 7.0 of 9.0")
    f = paths.get(r.s.flow)
    assert f["done"][-1] == "merge" and f["next"] == {"station": "review", "turn_id": "", "started": True}
    assert r.s.state["status"] == "merged"             # the set is merged all the while: clean-up may run
    r.said = [_said(9.4)]
    assert r.fixed() is True                           # round 2 passes: RETRO starts
    assert r.council.get(r.merge)["status"] == "passed" and r.kinds == ["council_passed"]
    assert r.queued[-1] == (r.s.flow, "/mattpocock-skills:retro")
    assert paths.get(r.s.flow)["done"][-2:] == ["merge", "review"]


def test_a_review_that_stops_waits_at_review_until_you_take_it_on(reviewed):
    r = reviewed
    r.said = [_said(7.0, _FIX), _said(6.9, _FIX)]
    r.merged()
    r.fixed()                                          # round 2 scores no better: the council stops
    assert r.council.get(r.merge)["status"] == "stopped" and r.kinds == ["council_stopped"]
    assert [p for sid, p in r.queued if sid == r.s.flow] == []
    assert paths.get(r.s.flow)["next"] == {"station": "review", "turn_id": "", "started": True}
    r.said = [_said(9.2)]
    r.council.act(store.get_session(r.merge), "more")  # "2 more rounds" in the merge session's COUNCIL tab
    r.fixed()
    assert r.council.get(r.merge)["status"] == "passed"
    assert r.queued[-1] == (r.s.flow, "/mattpocock-skills:retro")


def test_a_set_that_went_live_before_its_review_is_still_read(reviewed):
    r = reviewed
    _merge_for_real(r.s)
    _git(r.s.main, "merge", "-q", "--ff-only", "feat/x")       # master holds it already: a push would send nothing
    r.said = [_said(9.5)]
    paths.step_done(r.merge, store.latest_turn_id(r.merge))
    tickets.after_turn(_merge_job(r.s))
    c = r.council.get(r.merge)
    assert r.s.state["base"] == c["base"] == "master" and c["from"] == paths.get(r.s.flow)["at"]
    assert c["status"] == "passed"


@pytest.mark.parametrize("base, upstream, against", (("", "", "master"), ("feat/gone", "", "master"), ("", "master", "")))
def test_a_set_whose_base_is_not_known_or_gone_reads_against_the_default_branch(reviewed, base, upstream, against):
    """Unless its branch follows another, a release branch say: then what a push would send."""
    r = reviewed
    tickets.save(r.s.folder, {**r.s.state, "base": base})
    if upstream:
        _git(r.s.state["feature_checkout"], "branch", "-q", f"--set-upstream-to={upstream}")
    r.said = [_said(9.5)]
    r.merged()
    c = r.council.get(r.merge)
    assert (c["base"], c["status"]) == (against, "passed")


def test_a_set_that_made_nothing_passes_the_review_over_with_a_line(reviewed, monkeypatch):
    r, said = reviewed, []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append((subject, kw.get("body"))))
    _git(r.s.state["tickets"]["01"]["worktree"], "reset", "-q", "--hard", "feat/x")
    paths.step_done(r.merge, store.latest_turn_id(r.merge))
    tickets.after_turn(_merge_job(r.s))
    assert r.council.get(r.merge) is None and said == [(r.s.flow, "REVIEW passed over: nothing to read since master.")]
    assert r.queued == [(r.s.flow, "/mattpocock-skills:retro")]
    assert paths.get(r.s.flow)["done"][-2:] == ["merge", "review"]


def test_a_merge_session_still_busy_gets_its_review_when_that_turn_ends(reviewed, monkeypatch):
    from bridge import state
    r = reviewed
    monkeypatch.setattr(state, "is_running", lambda sid: True)     # a prompt you queued there started first
    r.merged()
    assert r.council.get(r.merge) is None and not r.queued
    assert paths.get(r.s.flow)["next"] == {"station": "review", "turn_id": "", "started": False}
    monkeypatch.setattr(state, "is_running", lambda sid: False)
    r.said = [_said(9.5)]
    tickets.after_turn(_merge_job(r.s))                            # that turn ends
    assert r.council.get(r.merge)["status"] == "passed"
    assert r.queued == [(r.s.flow, "/mattpocock-skills:retro")]


def test_a_council_run_after_the_flow_moved_on_starts_no_second_retro(reviewed, monkeypatch):
    r = reviewed
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns"))   # the switch is off
    _reseed()
    r.merged()
    assert r.queued == [(r.s.flow, "/mattpocock-skills:retro")] and r.council.get(r.merge) is None
    r.said = [_said(9.5)]
    r.council.start(store.get_session(r.merge), r.s.state["feature_checkout"])     # RUN, by hand
    assert r.council.get(r.merge)["status"] == "passed" and len(r.queued) == 1


def test_tickets_merged_by_hand_pass_the_review_over(make_set, monkeypatch):
    """A set that stopped, built and merged by hand in the flow's own session: there is
    no merge session for a council to sit in, so RETRO follows, as before the step."""
    from bridge import queue_manager
    q = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: q.append((sid, kw["prompt"])))
    s = make_set({"01": None, "02": "#05", "05": "#02"}, build=False)     # a cycle: the set stops
    for t in ("a", "b", "c"):
        paths.step_done(s.flow, t)
    monkeypatch.setattr(aifeatures, "enabled", lambda key: key in ("router", "nextstep", "ticketruns", "mergereview"))
    _reseed()
    assert s.build().startswith("cycle:")
    paths.step_done(s.flow, "built-by-hand")
    assert paths.step_done(s.flow, "merged-by-hand") == "review"
    paths.continue_after_turn(SimpleNamespace(store_session_id=s.flow, id="merged-by-hand", status="done",
                                              interrupted=False, runtime=None, chat_id=1))
    assert q == [(s.flow, "/mattpocock-skills:retro")]
    assert paths.get(s.flow)["done"][-2:] == ["merge", "review"]


def test_a_review_waits_for_a_merge_still_under_way(reviewed):
    """StepDone said early in the flow's own session ends MERGE there before the merge
    session has: REVIEW stays pending, and starts once the set is merged."""
    r = reviewed
    assert paths.step_done(r.s.flow, "early") == "review"
    paths.continue_after_turn(SimpleNamespace(store_session_id=r.s.flow, id="early", status="done",
                                              interrupted=False, runtime=None, chat_id=1))
    assert not r.queued and paths.get(r.s.flow)["next"]["started"] is False
    r.said = [_said(9.5)]
    r.merged()
    assert r.council.get(r.merge)["status"] == "passed"
    assert r.queued == [(r.s.flow, "/mattpocock-skills:retro")]


def test_flow_shows_the_review_and_skip_on_one_that_waits_goes_on_to_retro(reviewed, monkeypatch):
    from bridge.dashboard import server as dash
    monkeypatch.setattr(dash, "_chat", lambda: 1)
    r = reviewed
    h = dash.Handler.__new__(dash.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)

    def flow():
        h._get_api("/local/flow", {"session": [r.s.flow]})
        return box["obj"]
    assert "review" not in flow()["set"]               # merging: no council has anything to say yet
    r.said = [_said(7.0, _FIX), _said(6.9, _FIX)]
    r.merged()
    got = flow()
    assert got["set"]["review"] == {"status": "fixing", "reason": "", "round": 1, "max_rounds": 5}
    assert [st[0] for st in got["flow"]["stations"]][-3:] == ["merge", "review", "retro"]
    assert _dpost("/local/flow/review", {"session": r.s.flow})["obj"] == {"ok": False}     # the merge session is fixing
    assert not [p for sid, p in r.queued if sid == r.s.flow]
    r.fixed()                                          # the council stopped: REVIEW waits on you
    assert flow()["set"]["review"] == {"status": "stopped", "reason": "round 2 didn't raise the score",
                                       "round": 2, "max_rounds": 5}
    assert _dpost("/local/flow/review", {"session": r.s.flow}, chat=2)["code"] == 404      # another chat's flow
    assert _dpost("/local/flow/review", {"session": r.s.flow})["obj"] == {"ok": True}
    assert r.queued[-1] == (r.s.flow, "/mattpocock-skills:retro")
    assert _dpost("/local/flow/review", {"session": r.s.flow})["obj"] == {"ok": False}     # no longer at REVIEW
    assert [p for sid, p in r.queued if sid == r.s.flow] == ["/mattpocock-skills:retro"]


def test_a_review_a_restart_cut_says_so_at_boot(reviewed):
    """The round's thread died with the old process. Nobody may be looking at FLOW or
    the COUNCIL tab, so boot settles it: the notice comes, and REVIEW waits on you."""
    r = reviewed
    r.said = [_said(7.0, _FIX)]
    r.merged()
    store.set_council(r.merge, {**store.get_council(r.merge), "status": "reviewing", "boot": "an earlier boot"})
    tickets.boot()
    c = store.get_council(r.merge)
    assert (c["status"], c["reason"]) == ("stopped", "interrupted by a restart") and r.kinds == ["council_stopped"]
    assert paths.get(r.s.flow)["next"]["station"] == "review"


def _scratch(wt):
    """A ticket's screenshots in its worktree's .mystical/ (which ignores itself)."""
    os.makedirs(os.path.join(wt, ".mystical"))
    for name, text in ((".gitignore", "*\n"), ("shot.png", "png")):
        with open(os.path.join(wt, ".mystical", name), "w") as f:
            f.write(text)


def _branches(s):
    return set(_git(s.main, "branch", "--format=%(refname:short)").split())


def test_a_merged_set_cleans_up_its_ticket_worktrees_and_keeps_their_scratch(make_set):
    s = make_set({"01": None, "02": None})
    _finish_all(s, "01", "02")
    wts = [t["worktree"] for t in s.state["tickets"].values()]
    _scratch(wts[0])
    _merge_for_real(s)
    sid = s.state["merge_session"]
    paths.step_done(sid, store.latest_turn_id(sid))
    tickets.after_turn(_merge_job(s))
    assert s.state["status"] == "merged"
    assert not any(os.path.isdir(w) for w in wts) and not {"tk/x/01-x", "tk/x/02-x"} & _branches(s)
    assert os.path.isfile(os.path.join(s.main, ".mystical", "archive", os.path.basename(wts[0]), ".mystical", "shot.png"))


def test_boot_cleans_up_a_set_merged_before_its_clean_up_ran(make_set):
    s = make_set({"01": None})
    s.finish("01")
    st = s.state
    _git(st["feature_checkout"], "merge", "--no-ff", "-m", "m", "tk/x/01-x")
    tickets.save(s.folder, {**st, "status": "merged"})                # a restart cut it between the two
    tickets.boot()
    assert not os.path.isdir(st["tickets"]["01"]["worktree"]) and "tk/x/01-x" not in _branches(s)


def _yours(s, n):
    """Ticket n's file says it is the user's, with a second open to-do."""
    with open(s.path(n)) as f:
        text = f.read()
    with open(s.path(n), "w") as f:
        f.write(text.replace("ready-for-agent", "ready-for-human") + "- [x] already done\n- [ ] say go\n")


def test_a_status_line_of_yours_reads_in_every_shape():
    for line in ("**Status:** ready-for-human", "Status: ready-for-human", "- **Status**: `ready-for-human`"):
        assert tickets._HUMAN.search(f"# 17: Go\n\n{line}\n"), line
    assert not tickets._HUMAN.search("**Status:** ready-for-agent\n\nready-for-human later")


def test_a_ticket_of_yours_waits_on_you_until_go(make_set, monkeypatch):
    s = make_set({"01": None, "02": "#01", "03": "#02"}, build=False)
    _yours(s, "02")
    said = []
    monkeypatch.setattr(notices, "emit", lambda kind, subject, **kw: said.append((kind, subject, kw.get("body"))))
    assert s.build() == ""
    s.finish("01")
    t = s.state["tickets"]["02"]
    assert (t["status"], t["session_id"], t["worktree"]) == ("yours", "", "")      # no agent, no worktree
    assert [x["sid"] for x in s.starts] == [s.sid("01")] and not s.worktree_add_calls("02")
    assert said == [("tickets_yours", s.flow, "#02 T02 is yours. Tap Go in PARTS once it's done:\n- ok\n- say go")]
    mine = lambda: [(n["kind"], n["verb"], n["body"]) for n in notices.needs({}) if n["session_id"] == s.flow]  # noqa: E731
    assert mine() == [("tickets_yours", "YOURS", "#02 is yours: Go in PARTS once done")]
    assert tickets.retry(s.folder, "02") == "#02 isn't waiting for a retry"      # Retry never hands it to an agent
    tickets.boot()
    assert s.status("02") == "yours" and s.status("03") == "queued"
    assert tickets.go(s.folder, "01") == "#01 isn't waiting on you"
    assert _dpost("/local/tickets/go", {"folder": s.folder, "n": "02"})["obj"] == {"text": "Done."}
    assert (s.status("02"), s.status("03")) == ("done", "running") and mine() == []
    assert s.state["tickets"]["03"]["base"] == "tk/x/01-x"       # #02 has no branch: what it waited on stands in
    assert "start from tk/x/01-x there" in s.starts[-1]["prompt"]
    s.leave("03")
    s.finish("03", commit=False)                                  # #01's commits are not #03's own
    assert s.status("03") == "fix"


def test_a_ticket_of_yours_written_into_a_building_set_waits_on_you(make_set):
    s = make_set({"01": None})
    _write(s.folder, "02", "T02", "#01")
    _yours(s, "02")
    _flow_turn_ends(s)
    assert s.status("02") == "queued"
    s.finish("01")
    assert s.status("02") == "yours" and not s.worktree_add_calls("02")
