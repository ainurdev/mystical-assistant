"""A long Butler chat opens on something to read, and a read costs what is new, not its history.

The work is counted (rows and bytes), never timed."""
import json

import pytest

from bridge import butler, butler_activity, store, transcript_page
from bridge.dashboard import server as dash
from bridge.miniapp.server import transcript_for, transcript_part
from tests.test_butler import CHAT, _no_tasks_left, b  # noqa: F401
from tests.test_butler_dismiss import _dash, gone  # noqa: F401
from tests.test_spinoffs import runs, world  # noqa: F401

Q, FOLLOW = butler.QUIET, butler.FOLLOW_SENT_BY
CHECK = "check-in words " * 200


def _turn(sid, n, *, by=None, say="Done.", status="done", tail=()):
    tid = f"{sid[:6]}t{n:04d}"
    store.start_turn(sid, tid, f"{CHECK}{n}" if by else f"ask {n}", None, sent_by=by)
    for ev in ({"type": "tool", "id": "b", "name": "Bash", "summary": "ls"},
               {"type": "tool_done", "id": "b", "output": "x" * 2000}, *tail,
               *(({"type": "text", "text": say}, {"type": "result", "result": say}) if say else ())):
        store.append_event(sid, tid, ev)
    if status != "running":
        store.finish_turn(tid, status, None, 3)
    return tid


def _fill(sid, rounds):
    """Per round: one ask of yours, nine check-ins that say nothing, one that does. Then an old
    failure among them, and a question waiting at the end."""
    mine, n = [], 0
    for r in range(rounds):
        mine.append(_turn(sid, n, status="error" if r == 1 else "done", say=f"Answer {r}",
                          tail=[{"type": "error", "message": "API Error: 529 overloaded"}] if r == 1 else ()))
        for k in range(10):
            n += 1
            _turn(sid, n, by=FOLLOW, say=Q if k < 9 else f"News {r}\n\n{Q}")
        mine.append(f"{sid[:6]}t{n:04d}")
        n += 1
    mine.append(_turn(sid, n, say=None, status="running", tail=[
        {"type": "question", "request_id": "q", "questions": [{"question": "Which?", "header": "Pick", "options": []}]}]))
    return mine


@pytest.fixture
def reads(monkeypatch):
    """Every event payload a page read, by seq."""
    seen, real = [], store.event_payloads
    monkeypatch.setattr(store, "event_payloads", lambda sid, seqs: seen.extend(seqs) or real(sid, seqs))
    return seen


def _open(sid, **kw):
    return transcript_for(store.get_session(sid), tail=3, lean=True, **kw)


def test_a_long_chat_opens_on_what_there_is_to_read_whatever_its_length(b, reads):  # noqa: F811
    cost = []
    for rounds in (4, 16):
        sid = store.create_session(CHAT, "/shop", cwd=b.world.shop)["id"]
        shown = _fill(sid, rounds)
        reads.clear()
        page = _open(sid)
        cost.append((len(reads), len(json.dumps(page["events"]))))
        assert {e["turn_id"] for e in page["events"]} == set(shown[-3:]) and page["tail_from"] == shown[-3]
        assert page["events"][-1]["type"] == "question" and page["turns"][-1]["status"] == "running"
        assert len(page["turns"]) == rounds * 11 + 1 and page["has_older"]
        assert next(t for t in page["turns"] if t["status"] == "error")["outcome"]["label"]
    assert cost[0][0] == cost[1][0] and abs(cost[0][1] - cost[1][1]) < 50, "four times the history, the same events read and sent"
    whole = transcript_for(store.get_session(sid), tail=3)
    assert len(json.dumps(page)) * 2 < len(json.dumps(whole))
    # What was left out is a read away, whole.
    prompts = transcript_part(store.get_session(sid), "prompts")["prompts"]
    cut = [t for t in page["turns"] if t.get("prompt_cut")]
    assert cut and all(prompts[t["id"]].startswith(t["prompt"]) and prompts[t["id"]].startswith(CHECK) for t in cut)
    assert transcript_part(store.get_session(sid), "outline")["sums"] == {t["id"]: t["sum"] for t in whole["turns"]}


def test_paging_back_shows_every_turn_once_and_going_back_to_a_place_is_one_read(b):  # noqa: F811
    sid = b.s["id"]
    shown = _fill(sid, 5)
    page = _open(sid)
    got, seqs = [], []
    while True:
        got = list(dict.fromkeys(e["turn_id"] for e in page["events"])) + got
        seqs += [e["seq"] for e in page["events"]]
        if not page["has_older"]:
            break
        page = _open(sid, before=page["oldest_seq"])
    assert got == shown and len(seqs) == len(set(seqs))
    back = _open(sid, upto=shown[1])
    assert list(dict.fromkeys(e["turn_id"] for e in back["events"])) == shown[1:] and back["tail_from"] == shown[1]


def test_a_refresh_sends_what_moved(b, reads):  # noqa: F811
    sid = b.s["id"]
    shown = _fill(sid, 12)
    page = _open(sid)

    def poll(p):
        reads.clear()
        return transcript_for(store.get_session(sid), p["next_cursor"], lean=True, rev=p["turns_rev"])
    same = poll(page)
    assert (same["turns"], same["events"], reads) == ([], [], []) and same["turns_rev"] == page["turns_rev"]
    # The turn ends and a new one starts: its status, and only a new turn's prompt.
    store.append_event(sid, shown[-1], {"type": "result", "result": "ok"})
    store.finish_turn(shown[-1], "error", None, 9)
    new = _turn(sid, 9000, status="running")
    moved = poll(same)
    rows = {t["id"]: t for t in moved["turns"]}
    assert len(rows) <= transcript_page.LEAN_BLOCK and rows[shown[-1]]["status"] == "error" and rows[shown[-1]]["outcome"]
    assert rows[new]["prompt"] == "ask 9000" and rows[shown[-1]]["prompt"] == ""
    # A card joins a check-in the page had left out: it comes with the rest of its turn.
    quiet = page["quiet"][0]
    store.append_event(sid, quiet, {"type": butler_activity.TYPE, "id": "a1", "action": "started", "n": 1, "title": "x"})
    assert [e["type"] for e in poll(moved)["events"]] == ["tool", "tool_done", "text", "result", butler_activity.TYPE]


def test_an_older_client_gets_the_page_it_always_got(b, monkeypatch):  # noqa: F811
    """And a short chat reads the same either way. The page built from stubs, against the whole
    transcript cut down: with cards made from history, a preamble left out, twice for the cache."""
    sid = b.s["id"]
    _fill(sid, 2)
    first = store.transcript(sid)["turns"][0]["id"]
    store.append_event(sid, first, {"type": "log", "src": "hook", "label": "SessionStart:x"})
    store.append_event(sid, first, {"type": "steer", "text": "also this"})
    monkeypatch.setattr(butler_activity, "note", lambda *a, **k: None)
    butler.add(b.s, [{"title": "Fix it", "brief": "Read it."}])
    monkeypatch.setattr(butler_activity, "_evidence", lambda bid, until: [
        (9e12, {"type": butler_activity.TYPE, "id": "p1", "action": "started", "n": 1, "title": "Fix it"})])
    s = store.get_session(sid)
    whole = transcript_page.summarize(butler_activity.past(s, store.transcript(sid)))
    for _ in range(2):
        for tail, before in ((1, None), (3, None), (3, 40), (50, None)):
            page = transcript_for(s, tail=tail, before=before)
            want = transcript_page.tail_slice(whole, tail, before)
            assert {k: page[k] for k in want if k != "session"} == {k: v for k, v in want.items() if k != "session"}
    small = store.create_session(CHAT, "/shop", cwd=b.world.shop)["id"]
    for n in range(3):
        _turn(small, n)
    lean, plain = _open(small), transcript_for(store.get_session(small), tail=3)
    assert lean["events"] == plain["events"] and lean["quiet"] == [] and not lean["has_older"]
    assert [t["prompt"] for t in lean["turns"]] == [t["prompt"] for t in plain["turns"]]


def test_the_parts_take_the_chats_own_check_and_reading_changes_nothing(b, monkeypatch):  # noqa: F811
    sid = b.s["id"]
    _fill(sid, 1)
    path, before = f"/local/sessions/{sid}", store.get_session(sid)
    asks = ({"cursor": ["0"], "tail": ["3"], "lean": ["1"]}, {"part": ["outline"]}, {"part": ["prompts"]})
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    assert [_dash("_get_api", path, dict(q)) for q in asks] == [200] * 3
    assert store.get_session(sid) == before
    monkeypatch.setattr(dash, "_chat", lambda: CHAT + 1)
    assert [_dash("_get_api", path, dict(q)) for q in asks] == [404] * 3
