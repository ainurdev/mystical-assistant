"""An older version, back on this database for a while, starts a task again and knows nothing of `attempt`. A rule in
the database gives the new attempt its own (store._NEXT_ATTEMPT), so a board from before can't end it. The statements
are the ones those versions send; the board's handlers, pump and start are the real ones. Each test has a database
file of its own. Everything is invented."""

import time
from contextlib import closing

import pytest

from bridge import butler, config, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_attempt import ALL, act, shown
from tests.test_butler_filing import bare, pump, went  # noqa: F401
from tests.test_butler_one_hop import _peers  # noqa: F401
from tests.test_butler_reply_access import w  # noqa: F401
from tests.test_butler_tell import HERE, filed, q, started, state  # noqa: F401

RETRY = "UPDATE butler_tasks SET state='queued',session=NULL,started=NULL,told=NULL,cleared=0,after=NULL,updated=?"
OLD = {"no look first": RETRY + " WHERE id=?", "if it is as read": RETRY + " WHERE id=? AND state=? AND updated=?"}
BEFORE = """CREATE TABLE butler_tasks (id TEXT PRIMARY KEY, butler TEXT NOT NULL, seq INTEGER NOT NULL, title TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '', project TEXT, node TEXT, flow TEXT, after TEXT, state TEXT NOT NULL, session TEXT,
  note TEXT NOT NULL DEFAULT '', told TEXT, cleared INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, started REAL,
  updated REAL NOT NULL)"""


@pytest.fixture(autouse=True)
def own(w, monkeypatch, tmp_path):  # noqa: F811
    """A database file from before `attempt`, opened by this version. `named`: each name a row got after it was filed."""
    monkeypatch.setattr(config, "BRIDGE_DB", str(tmp_path / "own" / "bridge.db"))
    (tmp_path / "own").mkdir()
    with closing(store._connect()) as c:
        c.execute(BEFORE)
        c.execute("INSERT INTO butler_tasks(id,butler,seq,title,state,created,updated) VALUES('t0','x',1,'Old','failed',1,1)")
        was = dict(c.execute("SELECT * FROM butler_tasks").fetchone())
        store.init()
        assert dict(c.execute("SELECT * FROM butler_tasks").fetchone()) == {**was, "filed": None, "attempt": None}
        c.execute("CREATE TABLE named(id, attempt)")
        c.execute("CREATE TRIGGER t_named AFTER UPDATE OF attempt ON butler_tasks WHEN NEW.attempt IS NOT OLD.attempt "
                  "BEGIN INSERT INTO named VALUES(NEW.id,NEW.attempt); END")


def named():
    with closing(store._connect()) as c:
        return [tuple(r) for r in c.execute("SELECT * FROM named")]


def older(how, t):
    now = butler.task(t["id"])
    with closing(store._connect()) as c:
        return c.execute(OLD[how], (time.time(), now["id"], *((now["state"], now["updated"]) if " AND " in OLD[how] else ()))).rowcount


def raw():
    with closing(store._connect()) as c:
        return {r["id"]: dict(r) for r in c.execute("SELECT * FROM butler_tasks")}


@pytest.mark.parametrize("kept", [True, False], ids=["", "no name yet"])
@pytest.mark.parametrize("how", OLD)
@pytest.mark.parametrize("was", ["waiting", "queued", "failed", "cancelled", "done"])
def test_its_retry_makes_older_boards_stale_and_changes_nothing_else(was, how, kept, q, monkeypatch):  # noqa: F811
    monkeypatch.setattr(time, "time", lambda: 1000.0)
    b = bare()
    first = filed(b, HERE)
    t = filed(b, {**HERE, "after": first["id"]} if was == "waiting" else HERE)
    if was not in ("waiting", "queued"):
        butler._set(first["id"], state="done")
        pump(b)
        butler._set(t["id"], state=was)
    if not kept:
        with closing(store._connect()) as c:
            c.execute("UPDATE butler_tasks SET attempt=NULL WHERE id=?", (t["id"],))
    seen, before, had = shown(b, t), raw(), len(named())
    assert older(how, t) == 1                               # that version counts what it changed
    after = raw()
    new = after[t["id"]].pop("attempt")
    want = {**before[t["id"]], "state": "queued", "session": None, "started": None, "told": None, "cleared": 0, "after": None}
    want.pop("attempt")
    assert after.pop(t["id"]) == want and after == {k: v for k, v in before.items() if k != t["id"]}
    assert named()[had:] == [(t["id"], new)] and new != seen["attempt"]
    fresh = shown(b, t)
    if was == "queued":                                     # nothing else tells the two apart
        assert {k for k in fresh if fresh[k] != seen[k]} == {"attempt"}
    pump(b)
    now = butler.task(t["id"])
    assert now["state"] == "running" and shown(b, t)["attempt"] == fresh["attempt"]
    for to in ALL:
        assert act(b, seen, to)[1] == 409
    assert butler.task(t["id"]) == now and not q.stopped
    assert act(b, fresh, "cancelled")[1] == 200 and butler.task(t["id"])["state"] == "cancelled"


def test_nothing_but_a_retry_gives_one(q):  # noqa: F811
    b = bare()
    first = filed(b, HERE)
    dep = filed(b, {**HERE, "after": first["id"]})
    refs = [butler.task(x["id"])["attempt"] for x in (first, dep)]
    pump(b)
    butler._set(first["id"], note="n", brief="more")
    state(b, first, "done")
    pump(b)                                                 # the one that waited: queued, then started
    store.init()
    store.init()                                            # Mystical starts again
    assert butler.task(dep["id"])["state"] == "running" and not named()
    assert [butler.task(x["id"])["attempt"] for x in (first, dep)] == refs
    state(b, dep, "failed")
    state(b, dep, "queued")                                 # this version's own retry: one name, its own
    assert [n[0] for n in named()] == [dep["id"]] and shown(b, dep)["attempt"] == named()[0][1]


def test_setting_it_up_again_changes_nothing(q):  # noqa: F811
    b = bare()
    t = started(b, HERE, "failed")
    seen, was = shown(b, t), raw()
    for _ in range(3):
        store.init()
    with closing(store._connect()) as c:
        rules = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='butler_tasks'")]
    assert sorted(rules) == ["butler_next_attempt", "butler_uncancelled_attempt", "butler_woken_attempt", "t_named"]
    assert raw() == was and not named()
    assert older("no look first", t) == 1 and len(named()) == 1 and act(b, seen, "cancelled")[1] == 409
