"""One hop for a Butler: a paired device at run, or one nobody vouches for, never has this machine ask
another one for it, and a guest's Butler never starts work there by itself (butler.here_only,
butler._stays_here). Everything is invented, and tests/inert.py lets nothing start or connect."""

import json
import uuid
from types import SimpleNamespace

import pytest

from bridge import butler, multi_api, node_client, store
from tests.inert import _nothing_reached, inert  # noqa: F401
from tests.test_butler_reply_access import CHAT, FAR, away, board, call, put, w  # noqa: F401

PEERS = [{"id": "admin", "name": "a", "level": "admin", "kind": "mine"},
         {"id": "work", "name": "b", "level": "work", "kind": "mine"},
         {"id": "run", "name": "c", "level": "run", "kind": "mine"},
         {"id": "guest", "name": "d", "level": "run", "kind": "guest"},
         {"id": "off", "name": "e", "level": "admin", "kind": "mine", "network": "off"},
         {"id": "odd", "name": "f", "level": "admin", "kind": "guest"}]     # a kind and a level no pairing gives
STAY = ["run", "guest", "off", "odd", "removed"]
READS = ["butler", "butler/recs", "butler/updates", "butler/retro", "butler/locks"]


@pytest.fixture(autouse=True)
def _peers(w):  # noqa: F811
    w.peers(PEERS)
    for kept in (butler._plans, butler._finished, butler._boards):
        kept.clear()


def read(sid, sub, via):
    return call("GET", f"/local/{sub}?session={sid}", via=via)


# ── a Butler that runs on another machine ────────────────────────────────────

@pytest.mark.parametrize("copy", [False, True], ids=["its turns run there", "a copy"])
def test_a_device_at_run_reads_no_board_another_machine_holds(copy, monkeypatch):
    s, _, calls = away(monkeypatch, {"butler": {"id": "far"}, "retro": None, "tasks": [], "items": [], "x": "theirs"})
    if copy:
        put(s["id"], "origin", f"mirror:{FAR}")
    for via in STAY:
        for sub in (*READS, "butler/followups", "butler/overlap"):
            got, code = read(s["id"], sub, via)
            assert code in (404, 409) and "theirs" not in json.dumps(got), (via, sub)     # 409: overlap says why
        assert call("GET", f"/local/butler?session={s['id']}&summary=1", via=via)[1] == 404
    assert not calls
    for n, via in enumerate(("work", "admin", None), 1):       # as before
        assert all(read(s["id"], sub, via)[0]["x"] == "theirs" for sub in READS), via
        assert len(calls) == n * len(READS)
    assert multi_api.get("butler", {"session": [s["id"]]}, CHAT)[0]["x"] == "theirs"      # the Mini App


def test_nor_by_way_of_a_butler_it_made_here_that_was_moved_there(monkeypatch):
    s, _, calls = away(monkeypatch, {"butler": {"id": "far"}, "x": "theirs"})
    put(s["id"], "origin", "node:guest")
    for sub in (*READS, "butler/followups"):
        assert read(s["id"], sub, "guest")[1] == 404
    assert call("POST", "/local/butler/followup/save", {"session_id": s["id"], "title": "x"}, "guest")[1] == 404
    # A pin is this machine's own. The board it answers with isn't asked for there, and nothing notes it as silent.
    got, code = call("POST", "/local/butler/pin", {"session_id": s["id"], "on": True}, "guest")
    assert code == 200 and got["butler"]["pinned"] and got["tasks"] == [] and "x" not in got
    assert not calls and s["id"] not in butler._boards


def test_a_butler_not_started_there_yet_is_still_the_empty_board(monkeypatch):
    s, _, calls = away(monkeypatch)
    put(s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {}}))
    assert read(s["id"], "butler", "guest")[0]["tasks"] == [] and not calls


# ── a Butler here, with a task on another machine ────────────────────────────

@pytest.mark.parametrize("state", ["running", "done"])
def test_a_board_here_stays_readable_without_the_plan_another_machine_keeps(state, monkeypatch):
    b, asked = board(), []
    monkeypatch.setattr(node_client, "api", lambda *a, **k: asked.append(a) or {"plan": {"steps": [{"title": "theirs"}]}})
    from bridge import runner
    runner._jobs.clear()
    put(b.kid, "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: "far-kid"}}))
    butler._set(b.t["id"], state=state, brief="ours")

    def row(via):
        got, code = read(b.s["id"], "butler", via)
        assert code == 200
        return got["tasks"][0]
    for via in ("guest", "run"):
        assert row(via)["brief"] == "ours" and row(via)["plan"] is None
    assert not asked
    for via in (None, "work"):      # not missing for whoever reads next, asked once
        assert row(via)["plan"]["steps"][0]["title"] == "theirs"
    assert len(asked) == 1 and row("guest")["plan"] is None and row(None)["plan"]


@pytest.mark.parametrize("via", ["run", "guest"])
def test_what_run_reads_of_a_board_here_is_as_it_was(via):
    b = board()
    assert all(read(b.s["id"], sub, via)[1] == 200 for sub in READS)
    assert read(b.s["id"], "butler/followups", via)[1] == 404


# ── the Butler's own agent ───────────────────────────────────────────────────

def files(b, **kw):
    butler.tool(b.s, "butler_start", {"tasks": [{"title": "T-" + uuid.uuid4().hex[:6], "brief": "The owner said to.", **kw}]})


@pytest.mark.parametrize("origin", ["node:guest", "node:odd", "node:off", "node:removed", "node:"])
def test_a_butler_nobody_vouches_for_files_no_work_for_another_machine(origin):
    b = board(origin)
    with pytest.raises(butler.Refused, match="can't send work on"):
        files(b, node="arda")
    with pytest.raises(butler.Refused):       # all of a batch, or none
        butler.tool(b.s, "butler_start", {"tasks": [{"title": "One", "brief": "b"}, {"title": "Two", "brief": "b", "node": FAR}]})
    assert len(butler.tasks(b.s["id"])) == 1
    files(b)                                  # work here is its own as ever
    assert [t["node"] for t in butler.tasks(b.s["id"])] == [None, None]


@pytest.mark.parametrize("origin", ["dashboard", "telegram", "node:admin", "node:work", "node:run"])
def test_the_owners_butlers_file_it_as_before(origin):
    b = board(origin)
    files(b, node="arda")
    assert butler.tasks(b.s["id"])[-1]["node"] == FAR


def test_a_pairing_removed_while_the_task_is_prepared_files_nothing(w, monkeypatch):  # noqa: F811
    b, real = board("node:admin"), butler._project
    monkeypatch.setattr(butler, "_project", lambda *a: w.peers([]) or real(*a))
    with pytest.raises(butler.Refused, match="can't send work on"):
        files(b, node="arda")
    assert len(butler.tasks(b.s["id"])) == 1


def test_it_cant_retry_one_there_either_and_can_end_it():
    b = board("node:guest")
    here = b.t
    there = butler.add(b.s, [{"title": "There", "brief": "b", "node": "arda"}], by="you")[0]     # a person filed it
    for t in (here, there):
        butler._set(t["id"], state="failed", session=None)
    with pytest.raises(butler.Refused, match="can't send work on"):
        butler.tool(b.s, "butler_task", {"task": there["id"], "state": "queued"})
    assert butler.task(there["id"])["state"] == "failed"
    butler.tool(b.s, "butler_task", {"task": there["id"], "state": "cancelled"})
    butler.tool(b.s, "butler_task", {"task": here["id"], "state": "queued"})
    assert butler.task(there["id"])["state"] == "cancelled" and butler.task(here["id"])["state"] == "queued"


def test_a_person_who_may_files_it_on_a_guests_board():
    """The one who asks is what counts, not whose Butler it is."""
    b = SimpleNamespace(s=board("node:guest").s)

    def add(via):
        return call("POST", "/local/butler/add", {"session_id": b.s["id"], "tasks": [
            {"title": "T", "brief": "b", "node": "arda"}]}, via)[1]
    assert [add(v) for v in ("guest", "run", "work", "removed")] == [404] * 4
    assert add(None) == add("admin") == 200
    assert multi_api.post("butler/add", {"session_id": b.s["id"], "tasks": [{"title": "T", "brief": "b", "node": "arda"}]}, CHAT)[1] == 200
    assert [t["node"] for t in butler.tasks(b.s["id"])] == [None, FAR, FAR, FAR]
