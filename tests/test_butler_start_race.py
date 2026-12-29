"""A task that is cancelled and run again while its first start is still under way (butler._start): what that start
does stays with its own attempt. The board's real handlers, the real pump and the real start run here, two of them
at once where it says so, up to the turn itself, which only takes note. Everything is invented."""

import os
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_activity, butler_filing, butler_locks, flowbranch, node_run, paths, queue_manager,
                    runner, store)
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import ROW, bare, pump, went  # noqa: F401
from tests.test_butler_one_hop import _peers  # noqa: F401
from tests.test_butler_reply_access import FAR, call, job_for, w  # noqa: F401
from tests.test_butler_tell import HERE, filed, state

REAL_START = node_run.start         # before tests/inert.py puts its stand-in in
ROWS = pytest.mark.parametrize("row", [HERE, ROW], ids=["here", "there"])
SPOTS = ["looked at", "taken", "chat", "bound", "last look", "turn", "turn is up"]


@pytest.fixture
def s(went, monkeypatch):  # noqa: F811
    """`at` a spot, `do` happens once, in the middle of the first start."""
    p = SimpleNamespace(at="", do=None, chats=[], sent=[], stopped=[], cards=[], news=[], refuse="")

    def spot(name):
        if p.at == name and p.do:
            do, p.do = p.do, None
            do()

    def around(where, name, before="", after=""):
        real = getattr(where, name)

        def go(*a, **k):
            spot(before)
            got = real(*a, **k)
            if name == "create_session":
                p.chats.append(got["id"])
            spot(after)
            return got
        monkeypatch.setattr(where, name, go)

    def start(chat, prompt, *a, session_id=None, **k):
        spot("turn")
        why, p.refuse = p.refuse, ""
        if why:
            return SimpleNamespace(refusal=why)
        store.start_turn(session_id, "r-" + session_id, prompt, None, sent_by=butler.SENT_BY)
        j = job_for(session_id)
        j.pending, j.refusal = [], None
        j.interrupt = lambda: p.stopped.append(session_id) or setattr(j, "status", "done") or True
        p.sent.append((session_id, prompt))
        spot("turn is up")
        return j
    around(butler, "_start", before="looked at")
    around(butler, "_inherit", before="bound")
    around(butler.store, "create_session", before="taken", after="chat")
    monkeypatch.setattr(runner, "start_streaming_job", start)
    real_brief = butler_locks.brief
    monkeypatch.setattr(butler_locks, "brief", lambda *a, **k: spot("last look") or real_brief(*a, **k))
    q = queue_manager.PreviewQueue(lambda it: None, publish_fn=lambda *a: None, steer_fn=lambda *a, **k: False)
    monkeypatch.setattr(queue_manager, "get", lambda: q)
    monkeypatch.setattr(butler, "queue_follow", lambda b, tid, why: p.news.append(why))
    monkeypatch.setattr(butler_activity, "note", lambda b, action, t, said="", **k: p.cards.append((action, t.get("session"))))
    return p


def again(b, t, on):
    """Cancel, Run again, and that one's own start when `on`."""
    def do():
        state(b, t, "cancelled")
        state(b, t, "queued")
        if on:
            pump(b)
    return do


def spanned(s, b, t, spot, do):  # noqa: F811
    seen = []
    s.chats.clear()                 # the Butler's own
    s.at, s.do = spot, lambda: do() or seen.append((butler.task(t["id"]), len(s.sent), list(s.cards)))
    pump(b)
    assert seen, "it never got there"
    return seen[0]


@pytest.mark.parametrize("on", [False, True], ids=["pending", "running"])
@pytest.mark.parametrize("spot", SPOTS)
@ROWS
def test_nothing_of_it_reaches_the_next_attempt(row, spot, on, s):  # noqa: F811
    b = bare()
    t = filed(b, row)
    now, sent, cards = spanned(s, b, t, spot, again(b, t, on))
    assert butler.task(t["id"]) == now                          # its chat, slot, state and note are its own
    assert now["state"] == ("running" if on else "queued") and bool(now["session"]) == on
    assert not now["note"]
    mine = [x for x, _ in s.sent if x != now["session"]]
    assert len(mine) == (spot in ("turn", "turn is up")) and s.stopped == mine      # one that had gone out is stopped
    assert s.cards == cards and not s.news
    for sid in {*s.chats} - {now["session"]}:
        assert butler._task_before(sid)["id"] == t["id"]        # its chat stays with the task, as an earlier attempt
    for sid in mine:                                            # and how its turn ends is no news
        butler.turn_ended(runner.get_job(next(j.id for j in runner._jobs.values() if j.store_session_id == sid)), False)
    assert butler.task(t["id"]) == now and not s.news
    pump(b)
    done = butler.task(t["id"])
    assert done["state"] == "running" and not done["note"] and [x for x, _ in s.sent].count(done["session"]) == 1


@pytest.mark.parametrize("spot", SPOTS)
@ROWS
def test_a_start_that_fails_then_fails_nobody_elses(row, spot, s):  # noqa: F811
    b = bare()
    t = filed(b, row)

    def do():
        again(b, t, True)()
        s.refuse = "no login"
    now, sent, cards = spanned(s, b, t, spot, do)
    assert butler.task(t["id"]) == now and now["state"] == "running" and s.cards == cards and not s.news
    assert now["session"] not in s.stopped


@pytest.mark.parametrize("spot", SPOTS)
@ROWS
def test_a_cancel_alone_leaves_nothing_running(row, spot, s):  # noqa: F811
    b = bare()
    t = filed(b, row)
    spanned(s, b, t, spot, lambda: state(b, t, "cancelled"))
    now = butler.task(t["id"])
    assert now["state"] == "cancelled" and s.stopped == [x for x, _ in s.sent]
    assert len(s.sent) == (spot in ("turn", "turn is up")) and not s.news and not [c for c in s.cards if c[0] == "started"]
    assert not s.sent or now["session"] == s.sent[0][0]


@pytest.mark.parametrize("spot", SPOTS[1:])
def test_one_marked_done_meanwhile_isnt_started_and_one_that_runs_goes_on(spot, s):  # noqa: F811
    b = bare()
    t = filed(b, HERE)
    spanned(s, b, t, spot, lambda: state(b, t, "done"))
    assert butler.task(t["id"])["state"] == "done" and not s.stopped
    assert len(s.sent) == (spot in ("turn", "turn is up"))


@ROWS
def test_words_that_wake_it_while_it_starts_are_for_the_same_attempt(row, s, monkeypatch):  # noqa: F811
    """Marked done and told more just as its turn went out: that turn goes on."""
    b = bare()
    t = filed(b, row)
    monkeypatch.setattr(queue_manager, "enqueue", queue_manager.get().enqueue)
    monkeypatch.setattr(runner, "steer", lambda *a, **k: False)

    def do():
        state(b, t, "done")
        assert call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": t["id"], "text": "more"})[1] == 200
    spanned(s, b, t, "turn is up", do)
    now = butler.task(t["id"])
    assert (now["state"], now["note"], [now["session"]]) == ("running", "", [x for x, _ in s.sent]) and not s.stopped


@ROWS
def test_a_start_nobody_interrupts_is_as_before(row, s):  # noqa: F811
    b = bare()
    one, two = filed(b, row), filed(b, row)
    s.at, s.do = "looked at", lambda: butler_filing.add_words(one, "b and this", {"by": "you"}, 5.0)
    pump(b)
    rows = [butler.task(t["id"]) for t in (one, two)]
    assert [(r["state"], r["note"], r["attempt"]) for r in rows] == [("running", "", t["attempt"]) for t in (one, two)]
    assert [x for x, _ in s.sent] == [r["session"] for r in rows] and "b and this" in s.sent[0][1]
    assert [c for c in s.cards if c[0] == "started"] == [("started", r["session"]) for r in rows] and not s.stopped
    s.refuse = "no login"
    bad = filed(b, row)
    pump(b)
    bad = butler.task(bad["id"])
    assert bad["state"] == "failed" and "no login" in bad["note"] and s.news == ["didn't start"]


def test_the_next_attempt_gets_the_worktree_with_nobody_in_it(s, monkeypatch, tmp_path):  # noqa: F811
    """Both attempts have one branch by the task's title, so the first may not work on there."""
    b = bare()
    s.at = "-"
    os.makedirs(os.path.join(butler.config.BASE_PATH, "shop", ".git"))
    made, kept = [], []

    def ensure(*a, fresh):
        made.append(1)
        if len(made) == 1:
            s.do()
        return "fix/here", str(tmp_path)
    monkeypatch.setattr(flowbranch, "ensure_feature_branch", ensure)
    monkeypatch.setattr(flowbranch, "title_slug", lambda title: "here")     # a process of its own
    monkeypatch.setattr(paths, "set_branch", lambda sid, branch: kept.append(sid))
    t = filed(b, {**HERE, "flow": "fix"})
    s.do = again(b, t, True)
    pump(b)
    now = butler.task(t["id"])
    assert kept == [now["session"]] == [x for x, _ in s.sent] and not s.stopped


@pytest.mark.parametrize("on", [False, True], ids=["pending", "running"])
def test_the_turn_for_another_machine_is_told_to_stop_before_it_goes(on, s, monkeypatch):  # noqa: F811
    """The real start of such a turn, but for the thread that calls the machine: it asks stop_asked itself."""
    b = bare()
    t = filed(b, ROW)
    jobs = []
    monkeypatch.setattr(node_run, "_run", lambda job, *a: None)
    monkeypatch.setattr(runner, "_ensure_journal_thread", lambda: None)
    from bridge import titler
    monkeypatch.setattr(titler, "kick", lambda *a: None)

    def start(chat, prompt, images, session_id=None, sent_by=None, sent_why=None, **k):
        jobs.append(REAL_START(chat, store.get_session(session_id), prompt, images, job_id=None, model=None, effort=None,
                               permission_mode=None, sent_by=sent_by, sent_why=sent_why))
        if len(jobs) == 1:
            again(b, t, on)()
        return jobs[-1]
    monkeypatch.setattr(runner, "start_streaming_job", start)
    pump(b)
    now = butler.task(t["id"])
    assert jobs[0].node == FAR and jobs[0].stop_asked and jobs[0].store_session_id != now["session"]
    assert len(jobs) == 1 + on and not any(j.stop_asked for j in jobs[1:])
    assert not on or (now["state"], now["note"], now["session"]) == ("running", "", jobs[1].store_session_id)
