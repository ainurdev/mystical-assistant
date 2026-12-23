"""A Butler made here whose turns run on a paired machine: the cards it leaves between turns come
into its chat here (butler_activity.pull), and what past() costs a Butler with many agents."""
import json
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, butler_activity, node_client, node_mirror, node_trust, pubsub, runner, store, transcript_page
from bridge.dashboard import server as dash
from bridge.miniapp.server import transcript_for
from tests.test_butler import CHAT, _no_tasks_left, b  # noqa: F401
from tests.test_butler_follow import _say
from tests.test_spinoffs import runs, world  # noqa: F401

SKEW = 5000     # the other machine's clock is this far ahead


@pytest.fixture
def pair(b, monkeypatch):  # noqa: F811
    """`far` is the Butler as the other machine has it, `here` the chat it was made in. Both rows
    are in this store; only node_client stands for the network."""
    far = b.s
    here = store.create_session(CHAT, "/demo")
    butler.elevate(here)
    p = SimpleNamespace(here=here["id"], far=far["id"], calls=[], up=True, old=False, level="admin", listed=0, job=None)
    store.set_node(here["id"], {"id": "arda", "project": {"arda": "/demo"}, "remote": {"arda": far["id"]}})
    monkeypatch.setattr(node_trust, "remote", lambda n: {"id": n, "name": n, "level": p.level})
    monkeypatch.setattr(node_trust, "node_id", lambda: "me")
    monkeypatch.setattr(node_client, "online", lambda n: p.up)
    monkeypatch.setattr(butler_activity, "PULL_EVERY", 0)
    monkeypatch.setattr(butler_activity, "_no_cards", {})

    def api(node, method, path, body=None, timeout=15, query=""):
        p.calls.append((method, path, query))
        assert (method, path) == ("GET", "/local/butler"), "only the board's own route"
        if p.old:
            return {"butler": {"id": far["id"]}, "tasks": []}
        got = butler_activity.kept(store.get_session(far["id"]), int(query.split("cards=")[1]))
        return {"now": got["now"] + SKEW, "cards": [{**c, "at": c["at"] + SKEW, "hidden": "x"} for c in got["cards"]]}
    monkeypatch.setattr(node_client, "api", api)
    monkeypatch.setattr(node_mirror, "sync_list", lambda chat, node: setattr(p, "listed", p.listed + 1))

    def note(action="started", said="Do it.", turn=None, **t):
        """The other machine records a card, between turns or in `turn`."""
        runner._drain_journal()
        ev = {"type": butler_activity.TYPE, "id": "a" + str(time.time_ns()), "action": action, "n": 1, "title": "T",
              "session": far["id"], "project": "/theirs", "said": said, **t}
        store.append_event(far["id"], turn or store.latest_turn_id(far["id"]), ev)
        return ev["id"]

    def read(cursor=0, **kw):
        s = store.get_session(p.here)
        butler_activity.pull(s, wait=5)
        return transcript_for(store.get_session(p.here), cursor, **kw)

    def cards(**kw):
        return [e for e in read(**kw)["events"] if e["type"] == butler_activity.TYPE]
    p.note, p.read, p.cards = note, read, cards
    p.t1 = _say(p.here, "first", None, events=[{"type": "text", "text": "One."}])
    _say(p.far, "first", None, events=[{"type": "text", "text": "One."}])
    return p


def _turn(sid, prompt="next"):
    return _say(sid, prompt, None, events=[{"type": "text", "text": "Two."}])


def _last(sid):
    return store.latest_turn_id(sid)


def test_a_card_between_turns_there_shows_here_live_and_after_a_reload(pair):
    first = _last(pair.here)
    head = pair.read()["next_cursor"]
    assert pair.cards() == []
    cid = pair.note("delivered", "Use the new link.")
    seen = []
    sub = pubsub.publish
    pubsub_seen = lambda ch, ev: (seen.append((ch, ev.get("id"))), sub(ch, ev))  # noqa: E731
    pubsub.publish = pubsub_seen
    try:
        got = pair.read(cursor=head)      # an idle poll
    finally:
        pubsub.publish = sub
    (c,) = got["events"]
    assert (c["id"], c["action"], c["said"], c["turn_id"]) == (cid, "delivered", "Use the new link.", first)
    assert abs(c["at"] - time.time()) < 5, "in this machine's time"
    assert "hidden" not in c
    assert seen == [(f"session:{pair.here}", cid)]
    assert [x["id"] for x in pair.cards()] == [cid] == [x["id"] for x in pair.cards()], "a reload, twice"
    assert pair.calls[-1][2].endswith(f"cards={store.activity(pair.far, 0, 9)[-1]['seq'] + 1}"), "asks only for what's new"


def test_after_a_later_turn_the_card_is_in_the_turn_it_followed(pair):
    first = _last(pair.here)
    pair.up = False                                   # nobody could ask then
    cid = pair.note()
    assert pair.cards() == []
    time.sleep(0.02)
    _turn(pair.far), _turn(pair.here)
    assert _last(pair.here) != first
    pair.up = True                                    # the machine is back
    (c,) = pair.cards()
    assert (c["id"], c["turn_id"]) == (cid, first)
    page = pair.cards(tail=1)
    assert page == [], "that turn isn't on this page"
    whole = pair.read(tail=1)
    older = pair.read(tail=1, before=whole["oldest_seq"])
    assert [e["id"] for e in older["events"] if e["type"] == butler_activity.TYPE] == [cid]
    assert not older["has_older"]


def test_a_card_that_also_comes_with_its_turn_is_stored_once(pair):
    cid = pair.note()
    ev = {k: v for k, v in store.activity(pair.far, 0, 9)[0].items() if k not in ("seq", "turn", "at")}
    here = _last(pair.here)
    runner._journal_one((pair.here, here, ev))        # as node_run journals it
    assert [c["id"] for c in pair.cards()] == [cid]
    runner._journal_one((pair.here, here, ev))        # and the other way round
    assert [c["id"] for c in pair.cards()] == [cid]


def test_a_running_turns_cards_are_left_to_that_turn(pair, monkeypatch):
    a = pair.note()
    time.sleep(0.02)
    _turn(pair.far)
    pair.note(turn=_last(pair.far))
    real, running = runner.live_job, SimpleNamespace(id=_last(pair.far))
    monkeypatch.setattr(runner, "live_job", lambda sid: running if sid == pair.far else real(sid))
    assert [c["id"] for c in pair.cards()] == [a]
    # over there, not all of it here yet
    monkeypatch.setattr(runner, "live_job", lambda sid: SimpleNamespace(remote_job=running.id) if sid == pair.here else None)
    assert [c["id"] for c in pair.cards()] == [a]
    monkeypatch.setattr(runner, "live_job", real)
    assert len(pair.cards()) == 2


def test_the_link_opens_the_agents_chat_here_or_there_is_none(pair):
    pair.note()
    assert pair.cards()[0]["project"] == store.get_session(pair.far)["project"], "this machine's project, not theirs"
    pair.note(session="gone")
    assert pair.cards()[-1]["session"] == "gone" and pair.listed == 1, "listed at once, so it opens"
    pair.level = "run"
    assert pair.cards()[-1]["session"] is None and pair.cards()[0]["session"]


def test_an_older_or_silent_machine_leaves_the_chat_as_it_was(pair):
    pair.note()
    pair.old = True
    assert pair.cards() == []
    n = len(pair.calls)
    assert pair.cards() == [] and len(pair.calls) == n, "not asked again on every poll"
    butler_activity._no_cards.clear()
    pair.old, pair.up = False, False
    assert pair.cards() == [] and len(pair.calls) == n
    pair.up = True
    assert len(pair.cards()) == 1


def test_only_a_butler_made_here_and_run_there_is_asked_about(pair, b):  # noqa: F811
    chat = store.create_session(CHAT, "/demo")
    store.set_node(chat["id"], {"id": "arda", "project": {}, "remote": {"arda": "x"}})
    mirror = {**store.get_session(pair.here), "origin": "mirror:arda"}
    for s in (store.get_session(chat["id"]), mirror, store.get_session(pair.far), None):
        butler_activity.pull(s, wait=5)
    assert pair.calls == []


@pytest.mark.parametrize("via,origin,status", [(None, "dashboard", 200), ("hub", "node:hub", 200),
                                               ("guest", "node:hub", 404), ("guest", "dashboard", 404)])
def test_cards_go_only_to_a_device_that_may_read_the_chat(pair, monkeypatch, via, origin, status):
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    monkeypatch.setattr(dash, "_via", lambda h: via)
    monkeypatch.setattr(node_trust, "peer", lambda v: {"kind": "guest", "level": "run"})
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET origin=? WHERE id=?", (origin, pair.far))
    pair.note()
    out = []
    h = SimpleNamespace(_json=lambda d, code=200: out.append((d, code)))
    dash.Handler._get_api(h, "/local/butler", {"session": [pair.far], "cards": ["0"]})
    (d, code), = out
    assert code == status and (len(d.get("cards") or []) == 1) == (status == 200)
    if status == 200:
        assert set(d) == {"cards", "now"} and all(c["type"] == butler_activity.TYPE for c in d["cards"])


def test_an_older_page_brings_each_card_once_with_its_turn():
    text = lambda seq, t: {"seq": seq, "turn_id": t, "type": "text"}  # noqa: E731
    card = lambda seq, t: {"seq": seq, "turn_id": t, "type": butler_activity.TYPE}  # noqa: E731
    d = {"turns": [{"id": t} for t in "abc"], "events": [text(0, "a"), text(1, "b"), text(2, "c"), card(3, "a"), card(4, "b"), card(5, "c")]}
    got, before = [], None
    for _ in range(3):
        page = transcript_page.tail_slice(d, 1, before)
        got.append([e["seq"] for e in page["events"]])
        before = page["oldest_seq"]
    assert got == [[2, 5], [1, 4], [0, 3]] and not page["has_older"]


def test_history_is_read_once_and_again_only_when_it_changed(b, monkeypatch):  # noqa: F811
    (t,) = butler.add(b.s, [{"title": "One", "brief": "Do it."}])
    runner._drain_journal()
    with closing(store._connect()) as c:
        c.execute("DELETE FROM events WHERE type='butler_activity'")
    _say(b.s["id"], "go", None, events=[{"type": "text", "text": "On it."}])
    time.sleep(0.02)
    store.start_turn(t["session"], "h1" + t["id"], "Do it.", None, sent_by=butler.SENT_BY)
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET started=started-500 WHERE session_id IN (?,?)", (t["session"], b.s["id"]))
        c.execute("UPDATE events SET ts=ts-500 WHERE session_id=?", (b.s["id"],))
    reads = []
    parse = butler_activity._clean
    monkeypatch.setattr(butler_activity, "_clean", lambda x: reads.append(x) or parse(x))

    def got():
        return [(e["action"], e["title"]) for e in transcript_for(store.get_session(b.s["id"]))["events"] if e["type"] == butler_activity.TYPE]
    assert got() == [("started", "One")] and reads
    reads.clear()
    assert got() == [("started", "One")] and not reads
    with closing(store._connect()) as c:
        c.execute("UPDATE butler_tasks SET title='Renamed' WHERE id=?", (t["id"],))
    assert got() == [("started", "Renamed")]


def test_the_cursor_is_kept_with_the_butler(pair):
    pair.note()
    pair.cards()
    m = json.loads(store.get_session(pair.here)["butler"])
    assert list(m["cards"]) == [pair.far]
