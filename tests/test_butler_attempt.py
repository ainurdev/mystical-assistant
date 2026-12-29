"""A board action for the attempt a board showed, and no other (butler/attempt). The old one, butler/task, names only
the task, so a Cancel tapped on an old board ends whatever runs by the time it arrives. The board's real handlers,
the real pump, start and queue run here, up to a turn's start, which only takes note. Everything is invented."""

import json
import time
from contextlib import closing

import pytest

from bridge import butler, butler_locks, multi_api, node_client, node_peer, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import ADMIN, LATER, ROW, bare, pump, went  # noqa: F401
from tests.test_butler_one_hop import PEERS, _peers  # noqa: F401
from tests.test_butler_reply_access import CHAT, FAR, call, card, put, w  # noqa: F401
from tests.test_butler_tell import HERE, filed, q, started, state, tell  # noqa: F401

ENDS = ["cancelled", "done", "failed"]
ALL = [*ENDS, "queued"]
WHO = [None, "admin"]
BEFORE = {**dict.fromkeys(ENDS, "running"), "queued": "failed"}      # what the board offers it for
ROWS = pytest.mark.parametrize("row", [HERE, ROW], ids=["here", "there"])


def shown(b, t, who=None):
    """The task's row, as a board gets it."""
    got, code = call("GET", f"/local/butler?session={b.s['id']}", via=who)
    assert code == 200
    return next(r for r in got["tasks"] if r["id"] == t["id"])


def act(b, row, to, who=None, **kw):
    return call("POST", "/local/butler/attempt", {"session_id": b.s["id"], "task": row["id"], "attempt": row["attempt"],
                                                  "state": to, **kw}, who)


def old(b, row, to, who=None):
    return call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": row["id"], "state": to}, who)


def again(b, t, stage, q):  # noqa: F811
    """Run again by someone else, and how far that attempt got since."""
    if butler.task(t["id"])["state"] in butler.OPEN:
        state(b, t, "cancelled")
    state(b, t, "queued")
    if stage == "pending":
        return butler.task(t["id"])
    pump(b)
    now = butler.task(t["id"])
    q.live(now["session"]).pending = [card()]
    q.busy = True
    if stage == "over":
        butler._set(t["id"], state="failed", note="broke")
    return butler.task(t["id"])


def everything(b, t):
    with closing(store._connect()) as c:
        slots = [tuple(r) for r in c.execute("SELECT * FROM butler_lock_slots WHERE task=?", (t["id"],))]
    now = butler.task(t["id"])
    from bridge import queue_manager
    return now, butler._attempts(t["id"]), slots, queue_manager.get().snapshot(now["session"] or "-")["items"]


@pytest.fixture(autouse=True)
def _nobody_left_in_line():
    """A row left waiting makes the next sweep of a later file's tests arm a timer for it."""
    yield
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_lock_slots WHERE boot='x'")
        c.commit()


def in_line(b, t, sid):
    """It waits for a lock."""
    with closing(store._connect()) as c:
        c.execute("INSERT INTO butler_lock_slots(butler,name,session,task,kind,boot,state,since) VALUES(?,'tests',?,?,'manual',"
                  "'x','waiting',1)", (b.s["id"], sid, t["id"]))
        c.commit()


# ── what the old action does, and still does ─────────────────────────────────

@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ENDS)
@ROWS
def test_the_old_action_ends_whatever_runs_when_it_arrives(row, to, who, q):  # noqa: F811
    b = bare()
    t = started(b, row, "failed")
    seen = shown(b, t, who)
    now = again(b, t, "running", q)
    assert old(b, seen, to, who)[1] == 200
    assert butler.task(t["id"])["state"] == to and butler.task(t["id"])["session"] == now["session"] != seen["session"]
    assert q.stopped == ([now["session"]] if to == "cancelled" else [])


def test_and_starts_a_waiting_or_ended_one_again_but_not_a_running_one(q):  # noqa: F811
    b = bare()
    for stage, code in (("pending", 200), ("over", 200), ("running", 400)):
        t = started(b, HERE, "failed")
        seen = shown(b, t)
        now = again(b, t, stage, q)
        assert old(b, seen, "queued")[1] == code
        assert (butler.attempt_of(butler.task(t["id"])) == butler.attempt_of(now)) == (stage == "running")


# ── the exact one ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("kept", [True, False], ids=["", "from before"])
@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ALL)
@pytest.mark.parametrize("stage", ["pending", "running", "over"])
@ROWS
def test_an_old_board_touches_nothing_of_the_next_attempt(row, stage, to, who, kept, q, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, row, BEFORE[to])
    if not kept:
        with closing(store._connect()) as c:
            c.execute("UPDATE butler_tasks SET attempt=NULL WHERE id=?", (t["id"],))
            c.commit()
    seen = shown(b, t, who)
    now = again(b, t, stage, q)
    if stage != "pending":
        butler._set(t["id"], state="running")
        assert tell(b, t)                                   # waits in the queue
        in_line(b, t, now["session"])
        if stage == "over":
            butler._set(t["id"], state="failed")
    was, cards = everything(b, t), len(q.cards)
    monkeypatch.setattr(butler, "pump", lambda *a: pytest.fail("looked for work"))
    monkeypatch.setattr(butler, "_publish", lambda *a: pytest.fail("told the boards"))
    got, code = act(b, seen, to, who, note="n")
    assert code == 409 and got["stale"] is True and "look at it again" in got["error"]
    assert everything(b, t) == was and len(q.cards) == cards and not q.stopped


@pytest.mark.parametrize("to", ALL)
def test_attempts_that_look_the_same_are_told_apart(to, q, monkeypatch):  # noqa: F811
    """Never started, run again in the same instant: every other field is as it was."""
    monkeypatch.setattr(time, "time", lambda: 1000.0)
    b = bare()
    t = filed(b, HERE)
    seen = shown(b, t)
    state(b, t, "queued")
    new = shown(b, t)
    assert {k for k in new if new[k] != seen[k]} == {"attempt"}
    butler._retried.clear()                                 # Mystical started again
    assert act(b, seen, to)[1] == 409 and shown(b, t) == new
    assert act(b, new, to)[1] == (409 if to == "queued" else 200)


def test_the_board_names_the_attempt_whose_row_it_shows(q, monkeypatch):  # noqa: F811
    """Finished rows are kept between reads."""
    monkeypatch.setattr(time, "time", lambda: 1000.0)
    b = bare()
    t = started(b, HERE, "failed")
    seen = shown(b, t)
    again(b, t, "over", q)
    new = shown(b, t)
    assert new["attempt"] != seen["attempt"] and new["session"] == butler.task(t["id"])["session"] != seen["session"]


# ── the same attempt ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ENDS)
@ROWS
def test_it_reaches_its_own_attempt_whatever_turn_that_has_by_now(row, to, who, q):  # noqa: F811
    b = bare()
    t = filed(b, row)
    seen = shown(b, t, who)
    pump(b)                                                 # it started since
    store.init()                                            # and Mystical started again
    sid = butler.task(t["id"])["session"]
    q.live(sid)
    butler._set(t["id"], note="another turn")
    got, code = act(b, seen, to, who, note="as I said")
    row = next(r for r in got["tasks"] if r["id"] == t["id"])
    assert code == 200 and (row["state"], row["note"], row["attempt"]) == (to, "as I said", seen["attempt"])
    assert q.stopped == ([sid] if to == "cancelled" else [])


@pytest.mark.parametrize("was", ["failed", "cancelled"])
@ROWS
def test_run_again_starts_one_attempt_however_often_it_arrives(row, was, q):  # noqa: F811
    b = bare()
    t = started(b, row, was)
    seen = shown(b, t)
    got, code = act(b, seen, "queued")
    new = next(r for r in got["tasks"] if r["id"] == t["id"])
    assert code == 200 and new["state"] == "queued" and new["attempt"] != seen["attempt"]
    assert act(b, seen, "queued")[1] == 409 and shown(b, t)["attempt"] == new["attempt"]
    assert butler._attempts(t["id"]) == [t["session"]]
    pump(b)
    assert act(b, new, "queued")[1] == 409                  # it runs


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ENDS)
@pytest.mark.parametrize("was", ENDS)
def test_an_attempt_that_is_over_stays_as_it_ended(was, to, who, q):  # noqa: F811
    """The same attempt all along. Mark done on a cancelled task would start what waits for it."""
    b = bare()
    t = started(b, HERE)
    dep = filed(b, {**HERE, "after": t["id"]})
    seen = shown(b, t, who)
    assert act(b, seen, was, who)[1] == 200
    then = butler.task(t["id"]), butler.task(dep["id"])["state"], list(q.stopped)
    got, code = act(b, seen, to, who, note="late")          # also the same one twice
    assert code == 409 and got["stale"] is True and f"is {was} now" in got["error"]
    pump(b)
    assert (butler.task(t["id"]), then[1], q.stopped) == then
    assert butler.task(dep["id"])["state"] == ("running" if was == "done" else "waiting")


def test_the_old_action_still_changes_how_one_ended(q):  # noqa: F811
    b = bare()
    t = started(b, HERE)
    dep = filed(b, {**HERE, "after": t["id"]})
    state(b, t, "cancelled")
    state(b, t, "done")
    pump(b)
    assert butler.task(dep["id"])["state"] == "running"


@pytest.mark.parametrize("was", ["waiting", "queued", "running", "done"])
def test_only_a_failed_or_cancelled_one_is_run_again(was, q):  # noqa: F811
    b = bare()
    t = started(b, HERE, was)
    was = butler.task(t["id"])
    assert act(b, shown(b, t), "queued")[1] == 409 and butler.task(t["id"]) == was


def test_a_cleared_task_is_run_again_and_nothing_else(q):  # noqa: F811
    b = bare()
    t = started(b, HERE, "failed")
    seen = shown(b, t)
    call("POST", "/local/butler/clear", {"session_id": b.s["id"]})
    for to in ENDS:
        assert act(b, seen, to)[1] == 409
    assert act(b, seen, "queued")[1] == 200 and butler.task(t["id"])["state"] == "queued"


# ── set to work again, the same attempt ──────────────────────────────────────

@pytest.mark.parametrize("kept", [True, False], ids=["", "from before"])
@pytest.mark.parametrize("by", [None, "admin", "agent"])
@pytest.mark.parametrize("to", ALL)
@pytest.mark.parametrize("was", ["done", "failed"])
@ROWS
def test_a_button_from_before_doesnt_end_work_that_was_taken_up_again(row, was, to, by, kept, q):  # noqa: F811
    """Ended, then words woke it. What an old board sends, a second time too, is about the work that had ended."""
    b = bare()
    t = started(b, row)
    if not kept:
        with closing(store._connect()) as c:
            c.execute("UPDATE butler_tasks SET attempt=NULL WHERE id=?", (t["id"],))
    seen = shown(b, t)
    assert act(b, seen, was)[1] == 200
    over = shown(b, t)
    assert over["attempt"] == seen["attempt"] and act(b, over, was)[1] == 409
    q.busy = True
    assert tell(b, t, by, "one more thing")
    store.init()
    now = everything(b, t)
    assert now[0]["state"] == "running" and (now[0]["session"], now[1]) == (t["session"], []) and len(now[3]) == 1
    for old_board in (seen, over):
        got, code = act(b, old_board, to)
        assert (code, got["stale"]) == (409, True)
    assert everything(b, t) == now and not q.stopped
    q.busy = False
    q.q.notify_job_done(t["session"], "gone", "done", "", None, None)
    assert [x[0] for x in q.ran] == [t["session"]]          # the words still go, into the same chat
    new = shown(b, t)
    assert new["attempt"] not in (seen["attempt"], over["attempt"]) and tell(b, t, by, "and this")
    assert shown(b, t)["attempt"] == new["attempt"]         # it was at work already
    assert act(b, new, to)[1] == (409 if to == "queued" else 200)       # tapped on the board as it is now
    assert butler.task(t["id"])["state"] == ("running" if to == "queued" else to)


def test_run_again_on_a_failure_from_before_the_words_isnt_for_the_next_one(q):  # noqa: F811
    b = bare()
    t = started(b, HERE, "failed")
    seen = shown(b, t)
    assert tell(b, t)
    state(b, t, "failed")
    assert act(b, seen, "queued")[1] == 409 and butler.task(t["id"])["state"] == "failed"
    assert act(b, shown(b, t), "queued")[1] == 200 and butler._attempts(t["id"]) == [t["session"]]


@pytest.mark.parametrize("how", ["refused", "into a turn"])
def test_words_that_dont_wake_it_leave_its_name(how, q):  # noqa: F811
    b = bare()
    t = started(b, HERE, "cancelled" if how == "refused" else "done")
    seen, q.took = shown(b, t), lambda: True
    assert tell(b, t) is (how != "refused") and shown(b, t)["attempt"] == seen["attempt"]


# ── right before the change ──────────────────────────────────────────────────

def right_before(monkeypatch, t, do):
    """`do` happens once everything was looked at, before the change takes the task's lock."""
    real, todo = butler._one, [do]

    def one(tid):
        if tid == t["id"] and todo:
            todo.pop()()
        return real(tid)
    monkeypatch.setattr(butler, "_one", one)


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ALL)
@ROWS
def test_an_attempt_that_is_replaced_meanwhile_isnt_mixed_up(row, to, who, q, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, row, BEFORE[to])
    seen, new = shown(b, t, who), []
    right_before(monkeypatch, t, lambda: new.append(again(b, t, "running", q)))
    got, code = act(b, seen, to, who)
    assert (code, got.get("stale")) == (409, True) and [butler.task(t["id"])] == new and not q.stopped


@pytest.mark.parametrize("to", ENDS)
def test_one_that_ends_by_itself_meanwhile_stays_so(to, q, monkeypatch):  # noqa: F811
    """Its start failed, which waits for nobody: after the last look, right before the change."""
    b = bare()
    t = started(b, HERE)
    seen, real = shown(b, t), butler._move

    def move(tid, was, **kw):
        if was == butler.OPEN:
            real(tid, "running", state="failed", note="Didn't start")
        return real(tid, was, **kw)
    monkeypatch.setattr(butler, "_move", move)
    assert act(b, seen, to)[1] == 409
    now = butler.task(t["id"])
    assert (now["state"], now["note"]) == ("failed", "Didn't start") and not q.stopped


@pytest.mark.parametrize("later", [*LATER, "at run"])
@pytest.mark.parametrize("to", ALL)
@ROWS
def test_a_device_that_lost_its_access_meanwhile_changes_nothing(row, to, later, q, w, monkeypatch):  # noqa: F811
    b = bare()
    t = started(b, row, BEFORE[to])
    seen, was = shown(b, t, "admin"), butler.task(t["id"])
    peer = {**LATER, "at run": {**ADMIN, "level": "run"}}[later]
    right_before(monkeypatch, t, lambda: w.peers([peer] if peer else []))
    got, code = act(b, seen, to, "admin")
    if later == "paired again":                             # it may do this now, as before
        assert code == 200
        if to == "queued" and row is ROW:                   # but this was filed under a pairing that is over: it holds
            pump(b)
            assert butler.task(t["id"])["state"] == "queued" and not butler.task(t["id"])["session"]
    else:
        assert code == 404 and butler.task(t["id"]) == was


@pytest.mark.parametrize("to", ["cancelled", "queued"])
def test_an_attempt_started_right_after_it_keeps_its_place_in_line(to, q, monkeypatch):  # noqa: F811
    """The change went through, and the task was started again before what it leaves behind was cleared."""
    b = bare()
    t = started(b, HERE, BEFORE[to])
    in_line(b, t, t["session"])
    real, todo = butler._drop_words, [1]

    def drop(x):
        real(x)
        if todo:
            todo.pop()
            if to == "cancelled":
                state(b, t, "queued")
            pump(b)
            in_line(b, t, butler.task(t["id"])["session"])
    monkeypatch.setattr(butler, "_drop_words", drop)
    monkeypatch.setattr(butler_locks, "_take_back", lambda r: None)
    assert act(b, shown(b, t), to)[1] == 200
    now = butler.task(t["id"])
    assert now["state"] == "running" and [s[3] for s in everything(b, t)[2]] == [now["session"]]


# ── who may, and by way of which machine ─────────────────────────────────────

@pytest.mark.parametrize("origin", ["dashboard", "node:admin", "node:work", "node:run", "node:guest"])
@pytest.mark.parametrize("to", ["cancelled", "queued"])
@ROWS
def test_a_device_may_exactly_what_it_may_with_the_old_one(row, to, origin, q):  # noqa: F811
    b = bare(origin)
    for who in [None, *(p["id"] for p in PEERS), "nobody"]:
        codes = []
        for send in (old, act):
            t = butler.add(b.s, [row], by="you")[0]
            butler._set(t["id"], state="failed" if to == "queued" else "queued")
            codes.append(send(b, {"id": t["id"], "attempt": butler.attempt_of(butler.task(t["id"]))}, to, who)[1])
        assert codes[0] == codes[1], who
    for p in PEERS:
        assert node_peer.allowed(p["level"], "POST", "butler/attempt") is node_peer.allowed(p["level"], "POST", "butler/task")
    assert not node_peer.allowed("run", "POST", "butler/attempts") and not node_peer.allowed("run", "GET", "butler/attempt")


def test_it_says_what_it_needs(q):  # noqa: F811
    b, other = bare(), bare()
    t = started(b, HERE)
    row = shown(b, t)
    for bad in ({"attempt": None}, {"attempt": ""}, {"attempt": 1}, {"task": None}, {"state": None}, {"state": "gone"},
                {"task": "nothing"}):
        assert act(b, row, "cancelled", **bad)[1] == 400, bad
    assert act(b, row, "cancelled", task=str(t["seq"]))[1] == 400       # the id, not a number or a word
    assert act(other, row, "cancelled")[1] == 400
    assert act(b, {**row, "attempt": shown(other, other.t)["attempt"]}, "cancelled")[1] == 409
    assert butler.task(t["id"])["state"] == "running"
    got = multi_api.post("butler/attempt", {"session_id": b.s["id"], "task": t["id"], "attempt": row["attempt"], "state": "done"}, CHAT)
    assert got[1] == 200 and butler.task(t["id"])["state"] == "done"   # the Mini App's way in


@pytest.fixture
def by_way_of(q, monkeypatch):  # noqa: F811
    """A Butler of this machine's that runs on another, which is this one too: it asks as the device `admin`."""
    b = bare()
    s = store.create_session(CHAT, "/shop", origin="dashboard")
    store.set_session_field(s["id"], "butler", json.dumps({"since": 1, "by": "you"}))
    put(s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: b.s["id"]}}))
    b.far, b.sent, b.lose = s, [], None

    def api(node, method, path, body=None, timeout=0, query=""):
        b.sent.append(path)
        if b.lose and b.lose.unsent:
            raise b.lose
        got, code = call(method, path + ("?" + query if query else ""), body, "admin")
        if b.lose and method == "POST":
            raise b.lose
        if code >= 400:
            raise node_client.NodeError(got["error"], code)
        return got
    monkeypatch.setattr(node_client, "api", api)
    return b


def relay(b, row, to, who=None):
    return call("POST", "/local/butler/attempt", {"session_id": b.far["id"], "task": row["id"], "attempt": row["attempt"],
                                                  "state": to}, who)


@pytest.mark.parametrize("who", WHO)
@pytest.mark.parametrize("to", ALL)
def test_the_machine_that_has_the_task_compares(to, who, by_way_of, q):  # noqa: F811
    b = by_way_of
    t = started(b, HERE, "failed")
    got, _ = call("GET", f"/local/butler?session={b.far['id']}", via=who)
    seen = next(r for r in got["tasks"] if r["id"] == t["id"])
    now = again(b, t, "running", q)
    got, code = relay(b, seen, to, who)
    assert code == 409 and "look at it again" in got["error"] and butler.task(t["id"]) == now and not q.stopped
    if to != "queued":
        assert relay(b, shown(b, t), to, who)[1] == 200 and butler.task(t["id"])["state"] == to


def test_one_hop_as_before(by_way_of):
    b = by_way_of
    t = started(b, HERE)
    for who in ("work", "run", "guest", "off", "nobody"):
        assert relay(b, shown(b, t), "cancelled", who)[1] == 404
    assert not b.sent and butler.task(t["id"])["state"] == "running"


def test_an_answer_that_was_lost_is_said_and_a_second_try_is_harmless(by_way_of):
    b = by_way_of
    t = started(b, HERE, "failed")
    seen = shown(b, t)
    b.lose = node_client.NodeError("the node stopped answering")
    got, code = relay(b, seen, "queued")
    assert code == 504 and got["unknown"] is True and got["node"] == "arda"
    new = butler.task(t["id"])
    assert new["state"] == "queued" and b.sent == ["/local/butler/attempt"]
    b.lose = None
    assert relay(b, seen, "queued")[1] == 409 and butler.task(t["id"]) == new
    b.lose = node_client.NodeError("can't reach it")
    b.lose.unsent = True
    got, code = relay(b, shown(b, t), "cancelled")
    assert code == 503 and "unknown" not in got and butler.task(t["id"]) == new


def test_an_older_machine_refuses_it_and_the_old_action_isnt_tried(by_way_of, monkeypatch):
    """What one says that has no such route: its node port to a device at run or work, its dashboard to one at admin."""
    b = by_way_of
    row = shown(b, started(b, HERE))
    for says, code in (("this device's access (work) doesn't include that", 403), ("No such route.", 404)):
        asked = []

        def api(node, method, path, *a, **k):
            asked.append(path)
            raise node_client.NodeError(says, code)
        monkeypatch.setattr(node_client, "api", api)
        got, said = relay(b, row, "cancelled")
        assert said == code and got["error"] == says and asked == ["/local/butler/attempt"]


# ── kept with the task ───────────────────────────────────────────────────────

def test_a_task_from_before_has_one_too(q):  # noqa: F811
    b = bare()
    t = started(b, HERE, "failed")
    with closing(store._connect()) as c:
        c.execute("UPDATE butler_tasks SET attempt=NULL WHERE id=?", (t["id"],))
    store.init()
    seen = shown(b, t)
    assert seen["attempt"] and act(b, seen, "queued")[1] == 200
    new = shown(b, t)
    assert new["attempt"] not in ("", None, seen["attempt"]) and act(b, seen, "cancelled")[1] == 409
    store.init()
    assert shown(b, t) == new
