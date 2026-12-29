"""Work a Butler starts on another machine is asked about again when it starts (bridge/butler_filing.py):
by who filed it, on the pairing they had. The board's real handlers, the real pump and the real start run
here, up to runner.start_streaming_job, which only takes note. Everything is invented."""

import json
import sqlite3
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, butler_filing, butler_locks, butler_recs, multi_api, node_trust, runner, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_one_hop import PEERS, _peers  # noqa: F401
from tests.test_butler_reply_access import CHAT, FAR, board, call, put, w  # noqa: F401

REAL = butler.pump, butler._start       # before tests/inert.py puts its stand-ins in
ADMIN = PEERS[0]


@pytest.fixture
def went(w, monkeypatch):  # noqa: F811
    """The prompts that went out. Nothing starts before a test says pump()."""
    out = []
    monkeypatch.setattr(butler, "_start", REAL[1])
    monkeypatch.setattr(runner, "start_streaming_job",
                        lambda chat, prompt, *a, **k: out.append(prompt) or SimpleNamespace(refusal=None))
    return out


def pump(b):
    REAL[0](b.s["id"])


def column(t, value=...):
    with closing(store._connect()) as c:
        if value is not ...:
            c.execute("UPDATE butler_tasks SET filed=? WHERE id=?", (value, t["id"]))
            c.commit()
        return c.execute("SELECT filed FROM butler_tasks WHERE id=?", (t["id"],)).fetchone()[0]


def bare(origin="dashboard"):
    """A Butler with nothing else on its board that runs."""
    b = board(origin)
    runner._jobs.clear()
    butler._set(b.t["id"], state="done")
    return b


ROW = {"title": "There", "brief": "b", "node": "arda"}


def by_agent(b, via=None):
    butler.tool(b.s, "butler_start", {"tasks": [ROW]})
    return butler.tasks(b.s["id"])[-1]


def by_person(b, via=None):
    assert call("POST", "/local/butler/add", {"session_id": b.s["id"], "tasks": [ROW]}, via)[1] == 200
    return butler.tasks(b.s["id"])[-1]


def by_rec(b, via=None):
    with closing(store._connect()) as c:
        rid = butler_recs._put(c, b.s, "turn", "k", {"title": "There", "brief": "b", "why": "", "flow": "", "after": None,
                                                     "node": FAR, "origin": None, "sources": []})
        c.execute("UPDATE butler_recs SET node=? WHERE id=?", (FAR, rid))
        c.commit()
    assert call("POST", "/local/butler/recs/start", {"session_id": b.s["id"], "ids": [rid]}, via)[1] == 200
    return butler.tasks(b.s["id"])[-1]


def by_retry(b, via=None):
    t = butler.add(b.s, [ROW], by="you")[0]
    for state in ("cancelled", "queued"):
        assert call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": t["id"], "state": state}, via)[1] == 200
    return butler.task(t["id"])


def label(b, t):
    return next(r for r in butler.get(b.s)[0]["tasks"] if r["id"] == t["id"])["label"]


def held(b, t, went):
    pump(b)
    t = butler.task(t["id"])
    return not went and t["state"] == "queued" and not t["session"] and "on hold, needs you" in label(b, t)


# ── who filed it ─────────────────────────────────────────────────────────────

def test_the_record_says_who_really_asked_and_shows_nowhere(went):
    here, theirs = bare(), bare("node:admin")
    dev = {"dev": "admin", "paired": 1.0, "there": None}
    for file, b, via, who in ((by_person, here, None, {"by": "you"}), (by_person, theirs, None, {"by": "you"}),
                              (by_person, here, "admin", {"by": "you", **dev}), (by_rec, here, "admin", {"by": "you", **dev}),
                              (by_rec, theirs, None, {"by": "you"}), (by_retry, here, "admin", {"by": "you", **dev}),
                              (by_retry, theirs, None, {"by": "you"}), (by_agent, here, None, {"by": "agent"}),
                              (by_agent, theirs, None, {"by": "agent", **dev})):
        t = file(b, via)
        assert json.loads(column(t)) == {"node": FAR, "from": [who]}, (file.__name__, via)
        assert "filed" not in t and '"paired"' not in json.dumps(butler.get(b.s)[0])
    assert multi_api.post("butler/add", {"session_id": here.s["id"], "tasks": [ROW]}, CHAT)[1] == 200        # the Mini App
    assert json.loads(column(butler.tasks(here.s["id"])[-1]))["from"] == [{"by": "you"}]
    assert column(butler.add(here.s, [{"title": "Here", "brief": "b"}])[0]) is None


def test_what_a_caller_says_about_it_counts_for_nothing(went):
    b = bare()
    row = {**ROW, "filed": '{"node": "x"}', "by": "you", "from": [{"by": "you"}]}
    assert call("POST", "/local/butler/add", {"session_id": b.s["id"], "tasks": [row], "by": "you", "filed": "x"}, "admin")[1] == 200
    assert json.loads(column(butler.tasks(b.s["id"])[-1]))["from"][0]["dev"] == "admin"


# ── asked again as it starts ─────────────────────────────────────────────────

LATER = {"removed": None, "paired again": {**ADMIN, "paired": 2.0}, "a guest's": {**ADMIN, "kind": "guest", "level": "run"},
         "turned off": {**ADMIN, "network": "off"}}


@pytest.mark.parametrize("later", LATER)
@pytest.mark.parametrize("file,origin,via", [(by_agent, "node:admin", None), (by_person, "node:admin", "admin"),
                                             (by_person, "dashboard", "admin"), (by_rec, "dashboard", "admin"),
                                             (by_retry, "dashboard", "admin")])
def test_a_device_that_may_no_longer_starts_nothing_there(later, file, origin, via, w, went):  # noqa: F811
    b = bare(origin)
    t = file(b, via)
    w.peers([p for p in [LATER[later]] if p])
    assert held(b, t, went)
    w.peers([{**ADMIN, "paired": 3.0}])          # and pairing it again releases nothing
    assert held(b, t, went)


@pytest.mark.parametrize("level", ["run", "work"])
def test_a_lower_level_holds_what_took_admin_and_not_the_agent(level, w, went):  # noqa: F811
    b = bare("node:admin")
    direct, agents = by_person(b, "admin"), by_agent(b)
    w.peers([{**ADMIN, "level": level}])
    pump(b)
    assert len(went) == 1 and butler.task(agents["id"])["state"] == "running" and butler.task(direct["id"])["state"] == "queued"
    w.peers([ADMIN])                             # the same pairing, allowed again
    pump(b)
    assert len(went) == 2


@pytest.mark.parametrize("file,origin,via", [
    (by_person, "dashboard", None), (by_agent, "dashboard", None), (by_rec, "dashboard", None), (by_agent, "telegram", None),
    (by_person, "node:guest", None), (by_person, "node:removed", None), (by_rec, "node:guest", None),
    (by_person, "node:guest", "admin"), (by_agent, "node:run", None), (by_agent, "node:work", None), (by_agent, "node:admin", None)])
def test_who_still_may_starts_it_once(file, origin, via, went):
    b = bare(origin)
    t = file(b, via)
    pump(b)
    pump(b)
    t = butler.task(t["id"])
    assert len(went) == 1 and t["state"] == "running" and store.get_session(t["session"])
    from bridge import node_run
    assert node_run.current(store.get_session(t["session"])) == FAR


def test_the_other_machine_paired_again_is_another_one_for_a_device(monkeypatch, went):
    b = bare()
    t, mine = by_person(b, "admin"), by_person(b)
    real = node_trust.remote
    monkeypatch.setattr(node_trust, "remote", lambda n: {**real(n), "paired": 9.0})
    pump(b)
    assert len(went) == 1 and butler.task(t["id"])["state"] == "queued" and butler.task(mine["id"])["state"] == "running"


@pytest.mark.parametrize("bad", ["", "{", "[]", '{"node": "%s", "from": []}' % FAR, '{"node": "%s", "from": [{"by": "owner"}]}' % FAR,
                                 '{"node": "%s", "from": [{"by": "you", "dev": ""}]}' % FAR,
                                 '{"node": "elsewhere", "from": [{"by": "you"}]}'])
def test_a_record_that_says_nothing_sure_holds(bad, went):
    b = bare()
    t = by_person(b)
    column(t, bad)
    assert held(b, t, went)


def test_a_task_pointed_at_another_machine_since_holds(went):
    b = bare()
    t = by_person(b)
    butler._set(t["id"], node="c" * 32)
    assert held(b, t, went)


def test_a_grant_taken_back_while_it_starts_sends_nothing(w, went, monkeypatch):  # noqa: F811
    b = bare()
    t = by_person(b, "admin")
    monkeypatch.setattr(butler, "_inherit", lambda *a: w.peers([]))
    monkeypatch.setattr(butler, "queue_follow", lambda *a: None)
    pump(b)
    t = butler.task(t["id"])
    assert not went and t["state"] == "failed" and "may not start work there" in t["note"]


def test_a_removed_pairing_between_the_check_and_the_record_is_not_the_new_one(w, went, monkeypatch):  # noqa: F811
    b, real = bare(), butler._project
    monkeypatch.setattr(butler, "_project", lambda *a: w.peers([{**ADMIN, "paired": 5.0}]) or real(*a))
    t = by_person(b, "admin")
    assert held(b, t, went)


# ── on hold ──────────────────────────────────────────────────────────────────

def test_an_older_task_holds_only_on_a_butler_a_device_made(went):
    for origin, holds in (("node:admin", True), ("node:guest", True), ("dashboard", False), ("telegram", False)):
        went.clear()
        b = bare(origin)
        t = by_person(b)
        column(t, None)
        pump(b)
        assert bool(went) is not holds and column(t) is None, origin
        assert butler.task(t["id"])["state"] == ("queued" if holds else "running")


def test_a_hold_takes_no_slot_and_what_is_behind_it_goes(went, monkeypatch):
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    b = bare("node:admin")
    old = by_person(b)
    column(old, None)
    after = butler.add(b.s, [{"title": "Next", "brief": "b", "after": old["id"]}])[0]
    here = butler.add(b.s, [{"title": "Here", "brief": "b"}])[0]
    pump(b)
    assert [butler.task(t["id"])["state"] for t in (old, after, here)] == ["queued", "waiting", "running"] and len(went) == 1


def test_a_person_releases_exactly_that_one_once(went):
    b = bare("node:guest")
    one, two = by_person(b), by_person(b)
    for t in (one, two):
        column(t, None)

    def set_(state, via=None):
        return call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": one["id"], "state": state}, via)[1]
    assert set_("queued", "guest") == 404                       # not the device it came from
    assert set_("cancelled") == set_("queued") == 200           # Cancel, Run again
    pump(b)
    assert len(went) == 1 and set_("queued") == 400             # it runs: a second tap starts nothing
    pump(b)
    assert len(went) == 1 and butler.task(two["id"])["state"] == "queued" and column(two) is None


def test_a_second_tap_that_read_the_same_row_is_refused(went, monkeypatch):
    b = bare()
    t = by_person(b)
    butler.update(b.s, t["id"], "cancelled")
    seen = butler.task(t["id"])
    butler.update(b.s, t["id"], "queued")
    pump(b)
    monkeypatch.setattr(butler, "find", lambda *a, **k: seen)
    with pytest.raises(butler.Refused, match="just changed"):
        butler.update(b.s, t["id"], "queued")
    pump(b)
    assert len(went) == 1


@pytest.mark.parametrize("first", ["cancelled", None])
def test_the_butler_itself_releases_none(first, went):
    b = bare("node:admin")
    t = by_person(b)
    column(t, None)
    if first:
        butler.tool(b.s, "butler_task", {"task": t["id"], "state": first})
    with pytest.raises(butler.Refused, match="for the user to do"):
        butler.tool(b.s, "butler_task", {"task": t["id"], "state": "queued"})
    pump(b)
    assert not went and column(t) is None


def test_a_devices_words_in_a_waiting_task_need_its_say_too(w, went):  # noqa: F811
    b = bare("node:admin")
    told, plain = by_person(b), by_person(b)
    butler.tool(b.s, "butler_tell", {"task": told["id"], "text": "and this"})
    call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": plain["id"], "text": "mine"})
    w.peers([])
    pump(b)
    assert len(went) == 1 and "mine" in went[0] and butler.task(told["id"])["state"] == "queued"


# ── new words in a task nothing says who filed ───────────────────────────────

OLD = {"by": "unknown"}


def old(origin="dashboard"):
    """A Butler with a queued task for another machine from before the record."""
    b = bare(origin)
    t = by_person(b)
    column(t, None)
    return b, t


def say(b, t, via=None, text="NEW"):
    return call("POST", "/local/butler/tell", {"session_id": b.s["id"], "task": t["id"], "text": text}, via)


def test_a_devices_new_words_are_its_own_and_who_filed_it_stays_unknown(went):
    b, t = old()
    assert say(b, t, "admin")[1] == say(b, t, "admin", "AGAIN")[1] == 200
    dev = {"by": "you", "dev": "admin", "paired": 1.0, "there": None}
    assert json.loads(column(t)) == {"node": FAR, "from": [OLD, dev]}
    assert say(b, t, None, "MINE")[1] == 200 and json.loads(column(t))["from"] == [OLD, dev]
    pump(b)
    pump(b)
    assert len(went) == 1 and all(x in went[0] for x in ("NEW", "AGAIN", "MINE"))


@pytest.mark.parametrize("later", [*LATER, "at work", "at run"])
def test_they_dont_go_out_once_the_device_may_not(later, w, went):  # noqa: F811
    b, t = old()
    plain = by_person(b)
    column(plain, None)
    assert say(b, t, "admin")[1] == 200
    now = LATER[later] if later in LATER else {**ADMIN, "level": later[3:]}
    w.peers([now] if now else [])
    pump(b)
    kept = butler.task(t["id"])
    assert kept["state"] == "queued" and not kept["session"] and "on hold, needs you" in label(b, t) and "NEW" in kept["brief"]
    # The other old one has no new words in it: it goes as it did.
    assert len(went) == 1 and butler.task(plain["id"])["state"] == "running" and column(plain) is None
    w.peers([ADMIN if later not in ("removed", "paired again") else {**ADMIN, "paired": 3.0}])
    pump(b)
    assert len(went) == (1 if later in ("removed", "paired again") else 2)


def test_a_hold_from_new_words_takes_no_slot(w, went, monkeypatch):  # noqa: F811
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    b, t = old()
    say(b, t, "admin")
    here = butler.add(b.s, [{"title": "Here", "brief": "b"}])[0]
    w.peers([])
    pump(b)
    assert butler.task(t["id"])["state"] == "queued" and butler.task(here["id"])["state"] == "running" and len(went) == 1


@pytest.mark.parametrize("change", ["paired again", "gone", "another"])
def test_new_words_are_for_the_machine_they_were_said_about(change, monkeypatch, went):
    b, t = old()
    say(b, t, "admin")
    real = node_trust.remote
    if change == "another":
        butler._set(t["id"], node="c" * 32)
    else:
        monkeypatch.setattr(node_trust, "remote", lambda n: None if change == "gone" else {**real(n), "paired": 9.0})
    assert held(b, t, went)


def test_every_device_with_words_in_it_is_asked(w, went):  # noqa: F811
    two = {**ADMIN, "id": "second", "paired": 7.0}
    w.peers([ADMIN, two])
    b, t = old()
    assert say(b, t, "admin")[1] == say(b, t, "second")[1] == 200
    assert [x.get("dev") for x in json.loads(column(t))["from"]] == [None, "admin", "second"]
    for left in ([ADMIN], [two]):
        w.peers(left)
        assert held(b, t, went)
    w.peers([ADMIN, two])
    pump(b)
    assert len(went) == 1


@pytest.mark.parametrize("origin", ["node:admin", "node:guest", "node:removed"])
def test_new_words_release_no_old_task_on_a_butler_a_device_made(origin, w, went):  # noqa: F811
    b, t = old(origin)
    was = label(b, t)
    assert say(b, t, "admin")[1] == 200
    assert held(b, t, went) and label(b, t) == was
    assert [x.get("dev") for x in json.loads(column(t))["from"]] == [None, "admin"]
    if origin == "node:admin":           # nor its own agent's words, or its retry
        butler.tool(b.s, "butler_tell", {"task": t["id"], "text": "agent"})
        with pytest.raises(butler.Refused, match="for the user to do"):
            butler.tool(b.s, "butler_task", {"task": t["id"], "state": "queued"})
        assert held(b, t, went) and [x["by"] for x in json.loads(column(t))["from"]] == ["unknown", "you", "agent"]
    for state in ("cancelled", "queued"):       # a person's Cancel and Run again still does
        assert call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": t["id"], "state": state})[1] == 200
    pump(b)
    assert len(went) == 1 and json.loads(column(t))["from"] == [{"by": "you"}]


@pytest.mark.parametrize("now", [None, {"paired": 5.0}, {"level": "work"}, {"network": "off"}])
@pytest.mark.parametrize("legacy", [True, False])
def test_words_from_a_device_whose_access_ends_as_it_asks_change_nothing(legacy, now, w, went, monkeypatch):  # noqa: F811
    b, t = old()
    if not legacy:
        column(t, butler_filing.record(FAR, {"by": "you"}))
    was, kept, real = butler.task(t["id"]), column(t), butler_filing._there
    monkeypatch.setattr(butler_filing, "_there", lambda n: w.peers([{**ADMIN, **now}] if now else []) or real(n))
    got, code = say(b, t, "admin")
    assert code == 400 and "Nothing was added" in got["error"]
    assert butler.task(t["id"]) == was and column(t) == kept
    pump(b)
    assert len(went) == 1 and "NEW" not in went[0]


@pytest.mark.parametrize("by", ["desktop", "Mini App", "agent"])
def test_words_from_here_leave_an_old_task_as_it_was(by, w, went):  # noqa: F811
    b, t = old()
    if by == "agent":
        butler.tool(b.s, "butler_tell", {"task": t["id"], "text": "NEW"})
    elif by == "desktop":
        assert say(b, t)[1] == 200
    else:
        assert multi_api.post("butler/tell", {"session_id": b.s["id"], "task": t["id"], "text": "NEW"}, CHAT)[1] == 200
    assert column(t) is None
    w.peers([])
    pump(b)
    assert len(went) == 1 and "NEW" in went[0]


def test_a_task_that_starts_as_the_words_come_takes_none(went, monkeypatch):
    b, t = old()
    real = butler_filing._there
    monkeypatch.setattr(butler_filing, "_there", lambda n: pump(b) if not went else real(n))
    assert say(b, t, "admin")[1] == 400
    now = butler.task(t["id"])
    assert len(went) == 1 and "NEW" not in went[0] and now["state"] == "running" and "NEW" not in now["brief"] and column(t) is None


@pytest.mark.parametrize("via", ["guest", "run", "work"])
def test_a_lesser_device_writes_nothing_into_one_that_goes_there(via, went):
    b = bare(f"node:{via}")
    t = by_person(b)
    body = {"session_id": b.s["id"], "task": t["id"], "text": "words"}
    assert call("POST", "/local/butler/tell", body, via)[1] == 404 and butler.task(t["id"])["brief"] == "b"
    here = butler.add(b.s, [{"title": "Here", "brief": "b"}])[0]
    assert call("POST", "/local/butler/tell", {**body, "task": here["id"]}, via)[1] == 200


# ── a limit's words ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("origin,passes", [("node:guest", False), ("dashboard", True), ("node:work", True)])
def test_a_guests_limits_carry_no_words_to_another_machine(origin, passes, went, monkeypatch):
    told = []
    monkeypatch.setattr(butler_locks, "_spawn", lambda fn, *a: fn(*a))
    monkeypatch.setattr(butler_locks, "_tell", lambda sid, text, *a, **k: told.append(text))
    b = bare(origin)
    via = origin.partition(":")[2] or None
    there, here = by_person(b), butler.add(b.s, [{"title": "Here", "brief": "b"}])[0]
    for name in ("tests", "api:odd-words"):
        body = {"session_id": b.s["id"], "name": name, "limit": 1, "note": "SMUGGLED"}
        assert call("POST", "/local/butler/locks", body, via)[1] == 200
    pump(b)
    far, near = went
    assert "tests, 1 at a time" in far
    for words in ("SMUGGLED", "odd-words"):
        assert (words in far) is passes and words in near
    s = store.get_session(butler.task(there["id"])["session"])
    said = butler_locks.tool(s, {"action": "list"})
    assert "tests: " in said and ("SMUGGLED" in said) is passes and ("odd-words" in said) is passes
    assert "SMUGGLED" in butler_locks.tool(store.get_session(butler.task(here["id"])["session"]), {"action": "list"})

    # Announced into a turn there: not a guest's, nor a note it left when the owner sets the limit again.
    job = SimpleNamespace(pending=[], status="running", node=FAR)
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == s["id"] else None)

    def limit(n, via=None, **kw):
        told.clear()
        call("POST", "/local/butler/locks", {"session_id": b.s["id"], "name": "api:new", "limit": n, **kw}, via)
        return " ".join(told)
    assert ("SMUGGLED" in limit(1, via, note="SMUGGLED")) is passes and bool(told) is passes
    limit(None)
    assert "limited `api:new`" in (said := limit(1)) and ("SMUGGLED" in said) is passes
    limit(None)
    assert "the owner's" in limit(1, note="the owner's")


# ── the store ────────────────────────────────────────────────────────────────

def test_an_older_store_gains_an_empty_column_and_keeps_its_rows(tmp_path, monkeypatch):
    db = tmp_path / "old.db"
    with closing(sqlite3.connect(db)) as c:
        c.execute("CREATE TABLE butler_tasks (id TEXT PRIMARY KEY, butler TEXT NOT NULL, seq INTEGER NOT NULL, title TEXT NOT NULL,"
                  " brief TEXT NOT NULL DEFAULT '', project TEXT, node TEXT, flow TEXT, after TEXT, state TEXT NOT NULL, session TEXT,"
                  " note TEXT NOT NULL DEFAULT '', told TEXT, cleared INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, started REAL,"
                  " updated REAL NOT NULL)")
        c.execute("INSERT INTO butler_tasks(id,butler,seq,title,node,state,created,updated) VALUES('t1','b',1,'Old','n','queued',1,2)")
        c.commit()

    def connect():
        c = sqlite3.connect(db, isolation_level=None)
        c.row_factory = sqlite3.Row
        return c
    monkeypatch.setattr(store, "_connect", connect)
    store.init()
    store.init()
    with closing(connect()) as c:
        r = dict(c.execute("SELECT * FROM butler_tasks").fetchone())
    assert r["filed"] is None and (r["id"], r["state"], r["updated"]) == ("t1", "queued", 2)
    assert butler_filing._raw("t1") is None
