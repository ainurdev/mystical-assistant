"""An older version, back on this database, looks a done or failed task up to pass it words, and writes running after
someone cancelled it. The task then works again under the name it had, so a button from before all that would act on it,
and its Done starts what waits for it. A rule in the database gives the row a new name (store._UNCANCELLED_ATTEMPT).
It is about the name alone: the task still runs, as that version left it. The statement is the one those versions send;
the board's handlers, pump, start and queue are the real ones. Each test has a new database file. Everything is invented."""

import time

import pytest

from bridge import butler, config, queue_manager, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_attempt import ALL, ENDS, act, shown
from tests.test_butler_filing import bare, pump, went  # noqa: F401
from tests.test_butler_tell import HERE, filed, q, started, state, tell  # noqa: F401
from tests.test_butler_woken_older import RETRY, named, raw, sql, w, wake  # noqa: F401


def late(t, was="failed"):
    """The words found it over, the cancel came, and then their write."""
    butler._set(t["id"], state=was)
    butler._set(t["id"], state="cancelled")
    wake(t)


@pytest.mark.parametrize("to", ENDS)
@pytest.mark.parametrize("name", ["", "from before", "woken before"])
@pytest.mark.parametrize("was", ["done", "failed"])
def test_older_buttons_do_nothing_and_a_new_one_works(was, name, to, q, monkeypatch):  # noqa: F811
    monkeypatch.setattr(time, "time", lambda: 1000.0)
    b = bare()
    t = started(b, HERE)
    dep = filed(b, {**HERE, "after": t["id"]})
    if name == "from before":
        sql("UPDATE butler_tasks SET attempt=NULL WHERE id=?", t["id"])
    if name == "woken before":
        butler._set(t["id"], state=was)
        assert tell(b, t) and "." in shown(b, t)["attempt"]
    q.busy = True
    assert tell(b, t)                                       # waits in the queue
    if name != "woken before":                              # there, the words' own turn runs
        q.live(t["session"])

    def line():
        return queue_manager.get().snapshot(t["session"])["items"]
    seen, words, out, had = shown(b, t), line(), (list(q.went), list(q.ran)), len(named())
    assert words
    butler._set(t["id"], state=was)
    butler._set(t["id"], state="cancelled")
    before = raw()
    wake(t)
    after, new = raw(), shown(b, t)["attempt"]
    assert after == {**before, t["id"]: {**before[t["id"]], "state": "running", "told": None, "attempt": new}}
    assert named()[had:] == [(t["id"], new)] and new != seen["attempt"] and new.count(".") == 1
    assert butler._base(after[t["id"]]) == butler._base(before[t["id"]])
    for x in ALL:
        assert act(b, seen, x)[1] == 409
    fresh = {**seen, "attempt": new}
    for who in ("work", "run", "guest", "nobody"):          # the name lets nobody in
        assert act(b, fresh, to, who)[1] == 404
    assert act(b, fresh, "queued")[1] == 409                # it runs
    pump(b)
    assert raw() == after and line() == words and (q.went, q.ran) == out and not q.stopped
    assert not butler.task(dep["id"])["session"]
    assert act(b, fresh, to, "admin")[1] == 200 and butler.task(t["id"])["state"] == to
    pump(b)
    assert bool(butler.task(dep["id"])["session"]) == (to == "done")
    assert q.stopped == ([t["session"]] if to == "cancelled" else [])


def test_each_way_back_to_work_gives_one_name_and_nothing_else_does(q):  # noqa: F811
    b = bare()
    t, at = started(b, HERE), 0

    def got(n):
        nonlocal at
        now = named()
        assert len(now) == at + n and len({x[1] for x in now}) == len(now)
        at += n
        if n:
            assert butler.task(t["id"])["attempt"] == now[-1][1]
    got(0)                                                  # filed and started
    late(t)
    got(1)
    wake(t)                                                 # at work already
    for _ in range(3):
        store.init()                                        # Mystical starts again
    got(0)
    butler._set(t["id"], state="cancelled")
    butler._set(t["id"], state="done")
    got(0)
    wake(t)                                                 # an older version's words, with no cancel in between
    got(1)
    butler._set(t["id"], state="failed")
    assert tell(b, t)                                       # this version's words
    got(1)
    state(b, t, "cancelled")
    got(0)
    state(b, t, "queued")                                   # this version's Run again
    got(1)
    pump(b)
    assert butler.task(t["id"])["state"] == "running"
    butler._set(t["id"], state="cancelled")
    got(0)
    assert sql(RETRY, time.time(), t["id"]) == 1            # an older version's
    got(1)
    pump(b)
    got(0)


def test_a_database_with_the_two_rules_gets_this_one_and_keeps_its_rows(q, monkeypatch):  # noqa: F811
    def rules():
        return dict(sql("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'butler%'"))
    monkeypatch.setattr(config, "BRIDGE_DB", config.BRIDGE_DB + ".2")
    with monkeypatch.context() as mp:
        mp.setattr(store, "_UNCANCELLED_ATTEMPT", "SELECT 1")
        store.init()
        b = bare()
        t = started(b, HERE)
        dep = filed(b, {**HERE, "after": t["id"]})
        seen, two = shown(b, t), rules()
        late(t)
        assert set(two) == {"butler_next_attempt", "butler_woken_attempt"} and shown(b, t)["attempt"] == seen["attempt"]
    was = raw()
    store.init()
    three = rules()
    store.init()
    assert rules() == three and raw() == was                # a row from before the rule keeps its name
    assert set(three) - set(two) == {"butler_uncancelled_attempt"} and {k: three[k] for k in two} == two
    late(t)
    assert act(b, seen, "done")[1] == 409
    pump(b)
    assert not butler.task(dep["id"])["session"]
