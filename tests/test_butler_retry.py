"""A Butler's agent tries a task on another machine again: everyone whose words are in it still has to stand
(bridge/butler_filing.py), whether or not it got as far as a chat. The board's real handlers, the Butler's
real tools, the real pump and the real start run here, up to runner.start_streaming_job, which only takes
note. Everything is invented."""

import json

import pytest

from bridge import butler, butler_filing, node_trust, queue_manager, runner, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_filing import LATER, bare, by_person, by_rec, column, pump, say, went  # noqa: F401
from tests.test_butler_one_hop import PEERS, _peers  # noqa: F401
from tests.test_butler_reply_access import FAR, call, w  # noqa: F401

ADMIN, WORK = PEERS[0], PEERS[1]
SECOND = {**ADMIN, "id": "second", "paired": 7.0}
ORIGINS = ["dashboard", "node:work"]        # made here, and by a device of the owner's that still stands
GONE = {**LATER, "at work": {**ADMIN, "level": "work"}, "at run": {**ADMIN, "level": "run"}}


def filed_by_device(b):
    return by_person(b, "admin")


def words_by_device(b):
    t = by_person(b)
    assert say(b, t, "admin")[1] == 200
    return t


def rec_by_device(b):
    return by_rec(b, "admin")


HOW = [filed_by_device, words_by_device, rec_by_device]


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    monkeypatch.setattr(butler, "queue_follow", lambda *a: None)        # a timer of its own


def access(w, *peers):  # noqa: F811
    w.peers([WORK, *[p for p in peers if p]])


def lost_as_it_starts(b, w, *peers):  # noqa: F811
    """The pump takes the task out of the queue, and the device's access changes before its turn starts."""
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(butler, "_inherit", lambda *a: access(w, *peers))
        pump(b)


def ran(b, t):
    """It started, and its Butler says that it failed."""
    pump(b)
    butler.tool(b.s, "butler_task", {"task": t["id"], "state": "failed", "note": "broke"})
    t = butler.task(t["id"])
    assert t["session"] and t["state"] == "failed"
    return t


def again(b, t):
    return butler.tool(b.s, "butler_task", {"task": t["id"], "state": "queued"})


def refused(b, t, went):  # noqa: F811
    """The agent's retry is refused, and nothing at all came of it."""
    def now():
        return butler.task(t["id"]), column(t), butler._attempts(t["id"]), len(store.list_sessions_all(b.s["chat_id"]))
    was, n, said = now(), len(went), ""
    try:
        again(b, t)
    except butler.Refused as e:
        said = str(e)
    pump(b)
    assert went[n:] == [], "the retry went out"
    return now() == was and "for the user to do" in said


def names(t):
    return [x.get("dev") or x["by"] for x in json.loads(column(t))["from"]]


# ── what went out ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("later", GONE)
@pytest.mark.parametrize("origin", ORIGINS)
@pytest.mark.parametrize("how", HOW)
def test_access_lost_as_it_starts_isnt_got_around_by_the_agent(how, origin, later, w, went):  # noqa: F811
    b = bare(origin)
    t = how(b)
    lost_as_it_starts(b, w, GONE[later])
    t = butler.task(t["id"])
    assert t["state"] == "failed" and t["session"] and store.last_turn(t["session"]) is None and not went
    assert refused(b, t, went)
    butler.tool(b.s, "butler_task", {"task": t["id"], "state": "cancelled"})        # nor by ending it first
    assert refused(b, t, went) and not went


@pytest.mark.parametrize("later", GONE)
@pytest.mark.parametrize("origin", ORIGINS)
@pytest.mark.parametrize("how", HOW)
def test_nor_is_access_lost_after_an_attempt_that_ran(how, origin, later, w, went):  # noqa: F811
    b = bare(origin)
    t = ran(b, how(b))
    assert len(went) == 1
    access(w, GONE[later])
    assert refused(b, t, went) and len(went) == 1


@pytest.mark.parametrize("origin", ORIGINS)
def test_a_retry_keeps_everyone_and_asks_about_them_until_it_starts(origin, w, went):  # noqa: F811
    access(w, ADMIN, SECOND)
    b = bare(origin)
    t = words_by_device(b)
    assert say(b, t, "second")[1] == 200
    agent = "agent" if origin == "dashboard" else "work"
    t = ran(b, t)
    for n in (2, 3):                                    # again and again
        again(b, t)
        assert names(t) == ["you", "admin", "second", agent]
        t = ran(b, t)
        assert len(went) == n
    again(b, t)                                         # accepted, and then one of them goes
    for left in ([ADMIN], [SECOND]):
        access(w, *left)
        pump(b)
        assert len(went) == 3 and butler.task(t["id"])["state"] == "queued"
    butler.tool(b.s, "butler_task", {"task": t["id"], "state": "cancelled"})
    assert refused(b, t, went)
    access(w, ADMIN, SECOND)                            # the same pairings, allowed again
    again(b, t)
    lost_as_it_starts(b, w, ADMIN)
    assert butler.task(t["id"])["state"] == "failed" and refused(b, t, went) and len(went) == 3


@pytest.mark.parametrize("origin", ORIGINS)
def test_the_same_pairing_again_lets_the_agent_retry_once_and_a_new_one_doesnt(origin, w, went):  # noqa: F811
    b = bare(origin)
    t = words_by_device(b)
    lost_as_it_starts(b, w)
    access(w, {**ADMIN, "paired": 3.0})
    assert refused(b, t, went)
    access(w, ADMIN)
    again(b, t)
    pump(b)
    pump(b)
    assert len(went) == 1 and "NEW" in went[0]
    with pytest.raises(butler.Refused, match="running"):
        again(b, t)
    pump(b)
    assert len(went) == 1


@pytest.mark.parametrize("chat", [True, False])
@pytest.mark.parametrize("change", ["another", "gone", "paired again"])
def test_the_machine_it_was_for_is_asked_about_too(change, chat, w, went, monkeypatch):  # noqa: F811
    b = bare()
    t = words_by_device(b)
    if chat:
        t = ran(b, t)
    else:
        butler.tool(b.s, "butler_task", {"task": t["id"], "state": "cancelled"})
    real = node_trust.remote
    if change == "another":
        butler._set(t["id"], node="c" * 32)
    else:
        monkeypatch.setattr(node_trust, "remote", lambda n: None if change == "gone" else {**real(n), "paired": 9.0})
    assert refused(b, t, went)


def test_a_refused_retry_takes_no_slot_and_leaves_the_others_alone(w, went, monkeypatch):  # noqa: F811
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    b = bare()
    t = ran(b, words_by_device(b))
    after = butler.add(b.s, [{"title": "After", "brief": "b", "after": t["id"]}])[0]
    here = butler.add(b.s, [{"title": "Here", "brief": "b"}])[0]
    access(w)
    with pytest.raises(butler.Refused):
        again(b, t)
    pump(b)
    assert [butler.task(x["id"])["state"] for x in (t, after, here)] == ["failed", "waiting", "running"]
    assert butler.task(after["id"])["after"] == t["id"] and len(went) == 2


def test_words_to_a_task_that_never_ran_dont_start_it_there(w, went, monkeypatch):  # noqa: F811
    sent = []
    monkeypatch.setattr(runner, "steer", lambda *a, **k: False)
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **k: sent.append(sid) or "q")
    b = bare()
    t = words_by_device(b)
    lost_as_it_starts(b, w)
    with pytest.raises(butler.Refused, match="for the user to do"):
        butler.tool(b.s, "butler_tell", {"task": t["id"], "text": "go on"})
    assert not sent and butler.task(t["id"])["state"] == "failed"
    assert say(b, t)[1] == 200 and len(sent) == 1         # a person's own words go


# ── a record that can't be read, and none ────────────────────────────────────

@pytest.mark.parametrize("chat", [True, False])
@pytest.mark.parametrize("bad", ["", "{", "[]", "{}", '{"node": "%s"}' % FAR, '{"node": "%s", "from": []}' % FAR,
                                 '{"node": "%s", "from": "you"}' % FAR, '{"node": "%s", "from": ["you"]}' % FAR])
def test_an_unreadable_record_stays_and_takes_no_devices_words(bad, chat, went):  # noqa: F811
    b = bare()
    t = by_person(b)
    if chat:
        t = ran(b, t)
    column(t, bad)
    n = len(went)
    if not chat:
        was = butler.task(t["id"])
        got, code = say(b, t, "admin")
        assert code == 400 and "Nothing was added" in got["error"]
        assert butler.task(t["id"]) == was and column(t) == bad
        pump(b)
        assert len(went) == n
        butler.tool(b.s, "butler_task", {"task": t["id"], "state": "cancelled"})
    assert refused(b, t, went) and column(t) == bad
    call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": t["id"], "state": "queued"})     # a person may
    pump(b)
    assert len(went) == n + 1 and names(t) == ["you"]


def test_a_task_from_before_the_record_is_retried_as_it_was(w, went):  # noqa: F811
    for origin, kept in (("dashboard", ["unknown", "agent"]), ("telegram", ["unknown", "agent"]), ("node:work", ["work"])):
        went.clear()
        b = bare(origin)
        if origin == "node:work":
            first = by_person(b)
            column(first, None)
            butler.tool(b.s, "butler_task", {"task": first["id"], "state": "cancelled"})
            assert refused(b, first, went)          # never started, so it still needs a person
        t = ran(b, by_person(b))
        column(t, None)
        n = len(went)
        again(b, t)
        assert names(t) == kept
        pump(b)
        assert butler.task(t["id"])["state"] == "running" and len(went) == n + 1


# ── who still may ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("origin", ORIGINS)
@pytest.mark.parametrize("chat", [True, False])
def test_the_agent_still_retries_what_everyone_stands_for(chat, origin, w, went):  # noqa: F811
    b = bare(origin)
    for file in (by_person, words_by_device, filed_by_device):
        t = file(b)
        if chat:
            t = ran(b, t)
        else:
            butler.tool(b.s, "butler_task", {"task": t["id"], "state": "cancelled"})
        n = len(went)
        again(b, t)
        pump(b)
        assert len(went) == n + 1 and butler.task(t["id"])["state"] == "running"


@pytest.mark.parametrize("via", [None, "second"])
@pytest.mark.parametrize("origin", [*ORIGINS, "node:guest"])
def test_a_persons_retry_files_it_anew_once(origin, via, w, went):  # noqa: F811
    b = bare(origin)
    t = words_by_device(b)
    lost_as_it_starts(b, w, SECOND)
    body = {"session_id": b.s["id"], "task": t["id"], "state": "queued"}
    assert not went and call("POST", "/local/butler/task", body, "work")[1] == 404
    assert call("POST", "/local/butler/task", body, via)[1] == 200
    pump(b)
    assert call("POST", "/local/butler/task", body, via)[1] == 400
    pump(b)
    assert len(went) == 1 and names(t) == [via or "you"]


def test_a_guests_butler_still_retries_none_there(w, went):  # noqa: F811
    b = bare("node:guest")
    t = by_person(b)
    pump(b)
    butler._set(t["id"], state="failed")
    with pytest.raises(butler.Refused, match="can't send work on"):
        again(b, t)
    assert len(went) == 1


def test_a_task_here_is_retried_as_ever(w, went):  # noqa: F811
    b = bare()
    t = ran(b, butler.add(b.s, [{"title": "Here", "brief": "b"}])[0])
    again(b, t)
    pump(b)
    assert len(went) == 2 and column(t) is None and butler_filing._raw(t["id"]) is None
