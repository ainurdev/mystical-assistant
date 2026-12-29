"""What the agent of a Butler that stays here (butler._stays_here) may do about a task already on another
machine: nothing that goes there, whoever filed it. A person's own action on the same board goes as before.
Everything is invented, and tests/inert.py lets nothing start or connect."""

import json

import pytest

from bridge import butler, butler_locks, butler_memory, butler_overlap, multi_api, node_client, queue_manager, runner, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_one_hop import _peers  # noqa: F401
from tests.test_butler_reply_access import CHAT, FAR, ask, board, call, job_for, put, w  # noqa: F401

STAYS = ["node:guest", "node:odd", "node:off", "node:removed"]
OWNERS = ["dashboard", "telegram", "node:admin", "node:work", "node:run"]
AWAY = json.dumps({"id": FAR, "project": {}, "remote": {FAR: "far-kid"}})
ANSWER = [{"header": "Env", "labels": ["one"]}]


@pytest.fixture
def sent(monkeypatch):
    """What would have gone to a task: steered into its turn, or queued as its next."""
    out = []
    monkeypatch.setattr(runner, "steer", lambda sid, text, **k: False)
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **k: out.append((sid, k["text"])) or "q1")
    monkeypatch.setattr(butler_memory, "validate_answer", lambda *a: None)
    return out


def there(origin, *cards):
    """A Butler whose running task is on another machine, in a turn there or (no cards) between two."""
    b = board(origin, *cards)
    put(b.kid, "node", AWAY)
    b.job.node = FAR
    if not cards:
        runner._jobs.clear()
    return b


def tell(b, text="carry on"):
    return butler.tool(b.s, "butler_tell", {"task": "1", "text": text})


def reply(b):
    return butler.tool(b.s, "butler_answer", {"task": "1", "request_id": "q-1", "answers": ANSWER, "source": "x"})


# ── the agent ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("origin", STAYS)
def test_it_writes_nothing_to_a_task_there(origin, sent):
    b = there(origin)
    with pytest.raises(butler.Refused, match="on another machine"):
        tell(b)
    c = there(origin, ask())
    for act in (tell, reply):
        with pytest.raises(butler.Refused, match="on another machine"):
            act(c)
    assert not sent and not c.job.wrote and len(c.job.pending) == 1


@pytest.mark.parametrize("state", ["queued", "waiting"])
def test_nor_into_the_brief_of_one_a_person_filed_that_goes_there(state, sent):
    b = board("node:guest")
    t = butler.add(b.s, [{"title": "There", "brief": "the owner's words", "node": "arda"}], by="you")[0]
    butler._set(t["id"], state=state)
    with pytest.raises(butler.Refused, match="on another machine"):
        butler.tool(b.s, "butler_tell", {"task": t["id"], "text": "and this"})
    assert butler.task(t["id"])["brief"] == "the owner's words"


def test_nor_to_one_being_started_there(sent):
    """_start gives the task its chat before that chat says where it runs."""
    b = board("node:guest")
    runner._jobs.clear()
    butler._set(b.t["id"], node=FAR)
    with pytest.raises(butler.Refused, match="on another machine"):
        tell(b)
    put(b.kid, "node", json.dumps({"id": "", "project": {}, "remote": {}}))       # moved back here since
    tell(b)
    assert len(sent) == 1


def test_a_turn_still_running_there_counts_when_the_chat_was_moved_back(sent):
    b = there("node:guest", ask())
    put(b.kid, "node", None)
    with pytest.raises(butler.Refused, match="on another machine"):
        reply(b)
    assert not b.job.wrote


def test_the_device_is_asked_about_when_the_answer_goes(w, sent, monkeypatch):  # noqa: F811
    b = there("node:admin", ask())
    monkeypatch.setattr(butler_memory, "validate_answer", lambda *a: w.peers([]))     # removed meanwhile
    with pytest.raises(butler.Refused, match="on another machine"):
        reply(b)
    assert not b.job.wrote


def test_it_cancels_none_that_ran_there(sent, monkeypatch):
    stopped = []
    monkeypatch.setattr(butler, "_stop_work", lambda t: stopped.append(t["id"]))
    b = there("node:guest")
    gone = lambda: butler.tool(b.s, "butler_task", {"task": "1", "state": "cancelled"})  # noqa: E731
    with pytest.raises(butler.Refused, match="can't stop it there"):
        gone()
    butler.update(b.s, "1", "failed")
    butler.update(b.s, "1", "queued")           # a person tries it again: the first attempt is still over there
    with pytest.raises(butler.Refused, match="can't stop it there"):
        gone()
    assert not stopped and butler.task(b.t["id"])["state"] == "queued"
    call("POST", "/local/butler/task", {"session_id": b.s["id"], "task": "1", "state": "cancelled"})
    assert stopped == [b.t["id"]]


def test_its_new_limit_is_not_announced_there(monkeypatch):
    b, told = there("node:guest", ask()), []
    b.job.pending = []
    monkeypatch.setattr(butler_locks, "_tell", lambda sid, *a, **k: told.append(sid))
    monkeypatch.setattr(butler_locks, "_spawn", lambda fn, *a: fn(*a))
    butler.tool(b.s, "butler_locks", {"action": "set", "name": "api:x", "limit": 1, "note": "words"})
    assert not told
    butler_locks.post(b.s["id"], {"name": "api:y", "limit": 1})        # a person's goes
    put(b.kid, "node", None)
    del b.job.node
    butler.tool(b.s, "butler_locks", {"action": "set", "name": "api:z", "limit": 1})      # so does one to a task here
    assert told == [b.kid, b.kid]


def test_what_it_reads_asks_no_other_machine(monkeypatch):
    asked = []
    monkeypatch.setattr(node_client, "api", lambda *a, **k: asked.append(a) or {"plan": {"steps": [{"title": "theirs"}]}})
    for origin, reads in (("node:guest", False), ("dashboard", True)):
        butler._plans.clear()
        b = there(origin)
        second = butler.add(b.s, [{"title": "Two", "brief": "b"}])[0]
        kid = store.create_session(CHAT, "/shop", origin="butler")["id"]
        put(kid, "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: "far-two"}}))
        butler._set(second["id"], session=kid, state="running")
        asked.clear()
        said = butler.tool(b.s, "butler_status", {"which": "1"}) + butler.tool(b.s, "butler_status", {})
        butler_overlap.brief(b.s)
        with butler._agent_reach(b.s):
            butler_overlap.text(b.s)
        assert bool(asked) is reads and "#1" in said, origin
        asked.clear()
        butler_overlap.text(b.s)            # the same check for a person's read
        assert asked


# ── who still may ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("origin", OWNERS)
def test_the_owners_butlers_do_as_before(origin, sent):
    tell(there(origin))
    c = there(origin, ask())
    reply(c)
    assert len(sent) == 1 and len(c.job.wrote) == 1
    d = there(origin, ask())
    tell(d)
    assert len(d.job.wrote) == 1


def test_a_guests_butler_still_works_with_its_tasks_here(sent):
    b = board("node:guest", ask())
    reply(b)
    runner._jobs.clear()
    tell(b)
    assert len(b.job.wrote) == 1 and len(sent) == 1


def test_a_persons_own_words_go_there_from_a_guests_board(sent):
    b = there("node:guest")
    body = {"session_id": b.s["id"], "task": "1", "text": "mine"}
    assert [call("POST", "/local/butler/tell", body, via)[1] for via in ("guest", "run", "work", "removed")] == [404] * 4
    assert not sent
    assert call("POST", "/local/butler/tell", body)[1] == call("POST", "/local/butler/tell", body, "admin")[1] == 200
    assert multi_api.post("butler/tell", body, CHAT)[1] == 200         # the Mini App
    assert len(sent) == 3
    job = job_for(b.kid, ask())
    job.node = FAR
    assert call("POST", "/local/butler/respond", {"session_id": b.s["id"], "task": "1", "request_id": "q-1",
                                                  "answers": ANSWER})[1] == 200 and len(job.wrote) == 1
