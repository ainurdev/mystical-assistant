"""An older version, back on this database, passes words to a task that was done or failed and so sets it to work
again, and knows nothing of `attempt`. A rule in the database gives the row its new name (store._WOKEN_ATTEMPT): a
button from before can't end that work, and it stays the same attempt. The statements are the ones those versions
send; the board's handlers, pump, start and queue are the real ones. Each test has a new database file, and nothing
here takes anything out of one. Everything is invented."""

import json
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, config, experimental, node_client, node_trust, runner, store
from bridge.dashboard import server as dash
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_attempt import ALL, act, shown
from tests.test_butler_filing import bare, pump, went  # noqa: F401
from tests.test_butler_one_hop import PEERS
from tests.test_butler_reply_access import CHAT, FAR, ME
from tests.test_butler_tell import HERE, filed, q, started, state, tell  # noqa: F401

WAKE = "UPDATE butler_tasks SET state='running',told=NULL,updated=? WHERE id=?"
OLD = {"no look first": WAKE, "if it is as read": WAKE + " AND state=?"}
RETRY = "UPDATE butler_tasks SET state='queued',session=NULL,started=NULL,told=NULL,cleared=0,after=NULL,updated=? WHERE id=?"


@pytest.fixture(autouse=True)
def w(monkeypatch, tmp_path):
    """The state this machine has, all of it new. `named` keeps each name a row got after it was filed."""
    own = tmp_path / "own"
    own.mkdir()
    (tmp_path / "base" / "shop").mkdir(parents=True)
    monkeypatch.setattr(config, "BRIDGE_DB", str(own / "bridge.db"))
    monkeypatch.setattr(config, "BASE_PATH", str(tmp_path / "base"))
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(own))
    monkeypatch.setattr(experimental, "_path", lambda: str(own / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    store.init()
    experimental.set_enabled(True)
    (own / "nodes.json").write_text(json.dumps({
        "id": ME, "name": "gondor", "access": {"who": "invited", "telegram": False, "port": 9123, "reach": "lan"},
        "policy": {"v": node_trust.POLICY, "reach": "lan"},
        "peers": [{"network": "lan", "secret": "s", "paired": 1.0, **p} for p in PEERS],
        "remotes": [{"id": FAR, "name": "arda", "host": "192.0.2.1", "port": 1, "level": "admin", "secret": "s"}]}))
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(runner, "bridge_status", lambda chat: {})
    monkeypatch.setattr(butler, "pump", lambda b: 0)
    monkeypatch.setattr(butler, "_publish", lambda b: None)

    def api(*a, **k):
        raise AssertionError("nothing here may reach another machine")
    monkeypatch.setattr(node_client, "api", api)
    sql("CREATE TABLE named(id, attempt)")
    sql("CREATE TRIGGER t_named AFTER UPDATE OF attempt ON butler_tasks WHEN NEW.attempt IS NOT OLD.attempt "
        "BEGIN INSERT INTO named VALUES(NEW.id,NEW.attempt); END")


def sql(statement, *args):
    with closing(store._connect()) as c:
        got = c.execute(statement, args)
        return [tuple(r) for r in got.fetchall()] if got.description else got.rowcount


def named():
    return sql("SELECT * FROM named")


def raw():
    with closing(store._connect()) as c:
        return {r["id"]: dict(r) for r in c.execute("SELECT * FROM butler_tasks")}


def wake(t, how="no look first"):
    assert sql(OLD[how], time.time(), t["id"], *([butler.task(t["id"])["state"]] if " AND " in OLD[how] else [])) == 1


@pytest.mark.parametrize("name", ["", "from before", "woken before"])
@pytest.mark.parametrize("how", OLD)
@pytest.mark.parametrize("was", ["done", "failed"])
def test_older_buttons_are_stale_and_nothing_else_changed(was, how, name, q, monkeypatch):  # noqa: F811
    monkeypatch.setattr(time, "time", lambda: 1000.0)
    b = bare()
    other, t = started(b, HERE, was), started(b, HERE)
    q.live(t["session"])
    if name == "from before":
        sql("UPDATE butler_tasks SET attempt=NULL WHERE id=?", t["id"])
    if name == "woken before":
        butler._set(t["id"], state=was)
        assert tell(b, t) and "." in shown(b, t)["attempt"]
    seen = shown(b, t)
    butler._set(t["id"], state=was)
    over, before, had = shown(b, t), raw(), len(named())
    wake(t, how)
    after = raw()
    row, new = after.pop(t["id"]), after and shown(b, t)["attempt"]
    assert row == {**before[t["id"]], "state": "running", "told": None, "attempt": new}
    assert after == {k: v for k, v in before.items() if k != t["id"]} and other["id"] in after
    assert named()[had:] == [(t["id"], new)] and butler._base(row) == butler._base(before[t["id"]])
    assert new.count(".") == 1 and seen["attempt"] == over["attempt"] != new
    for to in ALL:
        assert act(b, seen, to)[1] == 409
    fresh = {**seen, "attempt": new}
    for who in ("work", "run", "guest", "nobody"):          # the name lets nobody in
        assert act(b, fresh, "cancelled", who)[1] == 404
    assert raw()[t["id"]] == row and not q.stopped and not butler._attempts(t["id"])
    assert act(b, fresh, "cancelled", "admin")[1] == 200 and q.stopped == [t["session"]]


def test_a_wake_and_a_retry_each_give_one_name(q):  # noqa: F811
    """No statement is both: one ends in running, the other in queued."""
    b = bare()
    t = started(b, HERE, "done")
    names, at = [butler.task(t["id"])["attempt"]], 0

    def got():
        nonlocal at
        now = named()
        assert len(now) == at + 1
        at += 1
        names.append(now[-1][1])
        assert butler.task(t["id"])["attempt"] == names[-1]
    wake(t)
    got()
    butler._set(t["id"], state="failed")
    assert sql(RETRY, time.time(), t["id"]) == 1
    got()
    assert "." not in names[-1] and names[-1] != butler._base({"id": "", "attempt": names[-2]})
    pump(b)
    butler._set(t["id"], state="failed")
    wake(t)
    got()
    assert names[-1].startswith(names[-2] + ".")
    butler._set(t["id"], state="done")
    assert tell(b, t)                                       # this version's own: one name, its own
    got()
    assert names[-1].startswith(names[-3] + ".") and len(set(names)) == 5
    state(b, t, "failed")
    state(b, t, "queued")
    got()


def test_nothing_ordinary_gives_one(q):  # noqa: F811
    b = bare()
    first = filed(b, HERE)
    dep = filed(b, {**HERE, "after": first["id"]})
    pump(b)
    butler._set(first["id"], note="n", state="running")     # at work already
    for to in ("done", "failed", "done"):
        state(b, first, to)
    pump(b)
    state(b, dep, "cancelled")
    for _ in range(3):
        store.init()                                        # Mystical starts again
    assert butler.task(dep["id"])["session"] and not named()


def test_a_database_with_the_first_rule_gets_this_one_beside_it(q, monkeypatch):  # noqa: F811
    def rules():
        return dict(sql("SELECT name,sql FROM sqlite_master WHERE name IN ('butler_next_attempt','butler_woken_attempt')"))
    monkeypatch.setattr(config, "BRIDGE_DB", config.BRIDGE_DB + ".2")
    with monkeypatch.context() as mp:
        mp.setattr(store, "_WOKEN_ATTEMPT", "SELECT 1")
        store.init()
        b = bare()
        t = started(b, HERE, "done")
        seen, first = shown(b, t), rules()
        wake(t)
        assert list(first) == ["butler_next_attempt"] and shown(b, t)["attempt"] == seen["attempt"]
    was = raw()
    store.init()
    both = rules()
    store.init()
    assert set(both) == {"butler_next_attempt", "butler_woken_attempt"} and rules() == both and raw() == was
    assert both["butler_next_attempt"] == first["butler_next_attempt"]
    butler._set(t["id"], state="done")
    wake(t)
    assert act(b, seen, "cancelled")[1] == 409


def test_a_start_under_way_and_queued_words_go_on(q, monkeypatch):  # noqa: F811
    b = bare()
    t, stopped = filed(b, HERE), []
    monkeypatch.setattr(butler, "_stop_chat", stopped.append)

    def start(chat, prompt, *a, **k):
        butler._set(t["id"], state="done")
        wake(t)
        return SimpleNamespace(refusal=None)
    monkeypatch.setattr(runner, "start_streaming_job", start)
    pump(b)
    now = butler.task(t["id"])
    assert (now["state"], now["note"]) == ("running", "") and now["session"] and len(named()) == 1 and not stopped
    store.start_turn(now["session"], "r1", "p", None)
    q.busy = True
    assert tell(b, t)                                       # bound to this chat, and waits
    butler._set(t["id"], state="done")
    wake(t)
    q.busy = False
    q.q.notify_job_done(now["session"], "gone", "done", "", None, None)
    assert [x[0] for x in q.ran] == [now["session"]] and len(named()) == 2
