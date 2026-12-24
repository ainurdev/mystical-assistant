"""Automatic Butler updates in the prompt queue: shown, counted and nobody's to change
(QueueItem.refusal, bridge/queue_manager.py), through the queue and through both servers.

Run: python -m pytest tests/test_queue_automatic.py -q"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import butler, config, queue_manager, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402
from bridge.miniapp import server as mini  # noqa: E402
from bridge.queue_manager import ROW_OPS, PreviewQueue  # noqa: E402

CHAT = 555
NEWS = "[mystical] A task of yours moved:\n\n#14 “Fix the login” [stopped]\n   plan 4/5"


class Runs:
    """The runner: starts what it's given unless busy, and keeps what it started or was steered."""

    def __init__(self, busy=True):
        self.busy, self.ran, self.steered, self.stopped = busy, [], [], []

    def run(self, it):
        if self.busy:
            return None
        self.ran.append(it.prompt)
        return f"job{len(self.ran)}"

    def steer(self, sid, text, images, **_who):
        self.steered.append(text)
        return True


def make(path=None, busy=True):
    r = Runs(busy)
    return PreviewQueue(run_fn=r.run, steer_fn=r.steer, interrupt_fn=r.stopped.append, persist_path=path), r


def put(q, text, sid="b", **kw):
    return q.enqueue(sid, **{**dict(text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                                    width=0, sel=[], surface="dashboard", chat_id=CHAT, project="/p"), **kw})


def news(q, sid="b", **kw):
    return put(q, NEWS, sid, **{"sent_by": butler.FOLLOW_SENT_BY, "sent_why": "task #14 moved, and this Butler follows it", **kw})


def rows(q, sid="b"):
    return q.snapshot(sid)["items"]


def every_op(q, iid, other, sid="b"):
    """Each thing a person can ask of one row -> why it was refused."""
    return {"steer": q.steer(sid, iid)[1], "move": q.move(sid, iid, "elsewhere"), "remove": q.remove(sid, iid),
            "rewrite": q.edit(sid, iid, "x"), "bump": q.bump(sid, iid), "reorder": q.reorder(sid, iid, other),
            "cancel": q.cancel(sid, iid), "retry": q.retry(sid, iid)}


def test_the_sender_makes_a_row_automatic_never_its_words():
    assert queue_manager._FOLLOW_LAST == butler.FOLLOW_SENT_BY
    q, _ = make()
    news(q)
    for by in (None, "dashboard", "miniapp", "telegram", "mystical:wait", "mystical:butler", "mystical:nudge"):
        put(q, NEWS, sent_by=by)
    auto, *others = rows(q)
    assert auto["automatic"] is True and auto["can"] == [] and auto["text"] == NEWS
    assert all(r["automatic"] is False and [op for op in r["can"] if op != "rewrite"] == ["steer", "move", "remove", "bump", "reorder"]
               for r in others)
    assert ["rewrite" in r["can"] for r in others] == [True] * 4 + [False] * 3      # words Mystical wrote aren't yours to edit


def test_a_row_without_a_label_says_why_it_was_sent():
    q, _ = make()
    news(q)
    news(q, label="#14 “Fix the login” stopped")
    put(q, "mine")
    assert [r["label"] for r in rows(q)] == ["Task #14 moved, and this Butler follows it", "#14 “Fix the login” stopped", None]


@pytest.mark.parametrize("state", ["queued", "running", "done", "failed"])
def test_every_change_to_it_is_refused_in_every_state(state):
    q, r = make(busy=state == "queued")
    iid = news(q)
    if state in ("done", "failed"):
        q.notify_job_done("b", "job1", state, "", 0, 1)
    r.busy = True
    mine = put(q, "mine")
    before = rows(q)
    assert before[0]["status"] == state
    assert set(every_op(q, iid, mine).values()) == {"automatic"}
    assert rows(q) == before and not r.steered and not r.stopped and "elsewhere" not in q.sessions()


def test_can_names_exactly_the_ops_that_work():
    """A row offers what the server takes, in every state, a batch's step too."""
    for state in ("queued", "running", "done", "failed"):
        for ref in (None, "w:1"):
            for op in ROW_OPS:
                q, r = make(busy=state == "queued")
                iid = put(q, "mine", ref=ref)
                if state in ("done", "failed"):
                    q.notify_job_done("b", "job1", state, "", 0, 1)
                r.busy = True
                other = put(q, "other")
                can = op in rows(q)[0]["can"]
                why = every_op_one(q, op, iid, other)
                assert (why in (None, "steered", "started")) == can, (state, ref, op, why)


def every_op_one(q, op, iid, other):
    return {"steer": lambda: q.steer("b", iid)[1], "move": lambda: q.move("b", iid, "elsewhere"),
            "rewrite": lambda: q.edit("b", iid, "x"), "reorder": lambda: q.reorder("b", iid, other)}.get(
                op, lambda: getattr(q, op)("b", iid))()


def test_yours_in_the_same_queue_still_move_and_go_first():
    q, r = make()
    n = news(q)
    a, b = put(q, "[mystical] is how I start this"), put(q, "second")
    assert q.edit("b", a, "changed") is None and q.bump("b", b) is None
    assert q.reorder("b", a, n) is None and q.remove("b", b) is None
    assert q.move("b", a, "elsewhere") is None
    put(q, "third")
    r.busy = False
    q.kick_session("b")
    assert r.ran == ["third"]
    q.notify_job_done("b", "job1", "done", "", 0, 1)
    q.notify_job_done("b", "job2", "done", "", 0, 1)
    q.notify_job_done("b", "job3", "done", "", 0, 1)
    assert r.ran == ["third", NEWS]          # once, exactly as it was written


def test_pausing_the_chat_and_clearing_what_finished_stay_yours():
    q, r = make()
    q.pause("b")
    news(q)
    r.busy = False
    q.kick_session("b")
    assert not r.ran
    q.resume("b")
    q.notify_job_done("b", "job1", "failed", "stopped", 0, 1)      # Stop on the running turn
    q.clear_done("b")
    assert r.ran == [NEWS] and rows(q) == []


def test_a_restart_keeps_it_read_only_and_runs_it_once(tmp_path):
    path = str(tmp_path / "q.json")
    q, _ = make(path)
    iid = news(q, label="#14 “Fix the login” stopped")
    put(q, NEWS)
    q2, r2 = make(path)
    auto, typed = rows(q2)
    assert (auto["id"], auto["automatic"], auto["can"], auto["label"]) == (iid, True, [], "#14 “Fix the login” stopped")
    assert typed["automatic"] is False and "remove" in typed["can"]
    assert q2.backfill("b", 0) == [q2.snapshot("b")]               # what the stream opens with says the same
    assert q2.remove("b", iid) == "automatic"
    r2.busy = False
    q2.kick()
    for n in (1, 2, 3):
        q2.notify_job_done("b", f"job{n}", "done", "", 0, 1)
    assert r2.ran == [NEWS, NEWS]                                  # yours, then the Butler's: one each
    # One a restart cut follows the turn that carries it on, and isn't sent again.
    q3, r3 = make(path, busy=False)
    news(q3, "c")
    q4, r4 = make(path, busy=False)
    assert q4.adopt("c", "job1", "carried") and rows(q4, "c")[0]["can"] == []
    q4.notify_job_done("c", "carried", "done", "", 0, 1)
    assert r4.ran == []


def test_clearing_updates_takes_only_the_completed_ones_of_one_chat():
    """The Mini App's first button cleared a chat's every finished row, in every chat: your own
    failed prompts went with the updates, and with them the words to retry."""
    q, r = make(busy=False)
    want = {}
    for sid in ("b", "c"):
        for i, (add, state) in enumerate([(news, "done"), (news, "failed"), (put, "done"), (put, "failed")]):
            iid = add(q, sid=sid) if add is news else put(q, f"mine {i}", sid)
            q.notify_job_done(sid, f"job{len(r.ran)}", state, "", 0, 1)
            want[sid, i] = iid
        r.busy = True
        news(q, sid)
        r.busy = False
    other = rows(q, "c")
    q.clear_updates("b")
    left = rows(q, "b")
    assert [x["id"] for x in left[:3]] == [want["b", 1], want["b", 2], want["b", 3]]
    assert [(x["automatic"], x["status"]) for x in left] == [(True, "failed"), (False, "done"), (False, "failed"), (True, "queued")]
    assert rows(q, "c") == other
    r.busy = True
    assert q.retry("b", want["b", 3]) is None and rows(q, "b")[2]["status"] == "queued" and rows(q, "b")[2]["text"] == "mine 3"
    seq = q.snapshot("b")["seq"]
    q.clear_updates("b")
    assert q.snapshot("b")["seq"] == seq        # nothing to clear: nothing published


# --- through the servers -----------------------------------------------------------------

@pytest.fixture
def live(monkeypatch):
    q, r = make()
    monkeypatch.setattr(queue_manager, "_instance", q)
    monkeypatch.setattr(butler, "user_spoke", lambda *a, **k: None)
    store.init()
    return q, r, store.create_session(CHAT, "/p", cwd=config.BASE_PATH)["id"]


def ask(handler, call):
    h, box = handler.__new__(handler), {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    call(h)
    return box["code"], box["obj"]


def test_the_dashboards_api_refuses_each_op_and_says_why(live):
    q, r, sid = live
    iid, mine = news(q, sid), put(q, "mine", sid)
    before = rows(q, sid)
    for op in ROW_OPS:
        code, got = ask(dash.Handler, lambda h: h._queue(op, CHAT, {
            "session_id": sid, "item_id": iid, "from": iid, "to": mine if op == "reorder" else "new", "text": "x"}))
        assert (code, got["why"]) == (409, "automatic") and "Butler update" in got["error"], op
    assert rows(q, sid) == before and "new" not in q.sessions() and not r.steered


def test_a_prompt_cant_claim_to_be_automatic_through_the_api(live):
    q, _, sid = live
    code, got = ask(dash.Handler, lambda h: h._queue("enqueue", CHAT, {
        "session_id": sid, "prompt": NEWS, "sent_by": butler.FOLLOW_SENT_BY, "automatic": True}))
    assert code == 200 and got["items"][0]["automatic"] is False
    ask(mini.Handler, lambda h: h._api_queue_post(CHAT, {
        "op": "enqueue", "session_id": sid, "prompt": NEWS, "sent_by": butler.FOLLOW_SENT_BY}))
    assert [x["automatic"] for x in rows(q, sid)] == [False, False]


def test_moving_or_editing_your_prompt_that_just_started_says_so(live):
    """It answered 200 and did nothing: the session made for the move stayed, empty."""
    q, r, sid = live
    r.busy = False
    iid = put(q, "mine", sid)
    for op in ("move", "rewrite"):
        code, got = ask(dash.Handler, lambda h: h._queue(op, CHAT, {"session_id": sid, "item_id": iid, "to": "new", "text": "x"}))
        assert (code, got["why"]) == (409, "gone")
    assert ask(dash.Handler, lambda h: h._queue("remove", CHAT, {"session_id": sid, "item_id": iid}))[0] == 200


def test_the_mini_app_shows_it_and_refuses_to_change_it(live):
    q, r, sid = live
    iid, mine = news(q, sid), put(q, "mine", sid, sent_by="miniapp")
    _, got = ask(mini.Handler, lambda h: h._api_queue_get(CHAT))
    (listed,) = [x for x in got["queues"] if x["session_id"] == sid]
    assert [(x["automatic"], "remove" in x["can"]) for x in listed["items"]] == [(True, False), (False, True)]
    for op in ("remove", "bump", "cancel", "retry"):
        code, got = ask(mini.Handler, lambda h: h._api_queue_post(CHAT, {"op": op, "session_id": sid, "item_id": iid}))
        assert (code, got["why"]) == (409, "automatic"), op
    assert ask(mini.Handler, lambda h: h._api_queue_post(CHAT, {"op": "remove", "session_id": sid, "item_id": mine}))[0] == 200
    assert [x["id"] for x in rows(q, sid)] == [iid]


def test_the_mini_app_clears_completed_updates_of_the_chat_asked_and_no_one_elses(live):
    q, r, sid = live
    r.busy = False
    theirs = store.create_session(999, "/p", cwd=config.BASE_PATH)["id"]
    for s in (sid, theirs):
        news(q, s)
        q.notify_job_done(s, f"job{len(r.ran)}", "done", "", 0, 1)
        put(q, "mine", s, sent_by="miniapp")
        q.notify_job_done(s, f"job{len(r.ran)}", "failed", "", 0, 1)
    clear = lambda s: ask(mini.Handler, lambda h: h._api_queue_post(CHAT, {"op": "clear_updates", "session_id": s}))  # noqa: E731
    assert clear(theirs)[0] == 404 and len(rows(q, theirs)) == 2
    assert clear(sid)[0] == 200 and [x["text"] for x in rows(q, sid)] == ["mine"]


def test_only_a_session_nothing_was_put_in_is_archived_as_unused(live, monkeypatch):
    """Eject archived its new session on any error: one whose reply was lost hid a working chat."""
    q, r, sid = live

    def tidy(s):
        return ask(dash.Handler, lambda h: h._post_api(f"/local/sessions/{s}/archive-unused", {}))[0]

    def new():
        return store.create_session(CHAT, "/p", cwd=config.BASE_PATH)["id"]

    def hidden(s):
        return bool(store.get_session(s)["archived"])
    monkeypatch.setattr(dash, "_chat", lambda: CHAT)
    empty, moved, ended, ran, live_one, parent = (new() for _ in range(6))
    iid = put(q, "mine", sid)
    assert q.move(sid, iid, moved) is None                       # waits there
    r.busy = False
    put(q, "x", ended)
    q.notify_job_done(ended, "job1", "failed", "", 0, 1)          # ran and failed: still its row
    store.start_turn(ran, "t-ran", "hi", [])
    store.create_member(store.get_session(parent), name="h", cwd=config.BASE_PATH, profile_id=None,
                        permission_mode="plan", member={"name": "h"})
    from bridge import runner
    monkeypatch.setattr(runner, "live_job", lambda s: object() if s == live_one else None)
    for s in (moved, ended, ran, live_one, parent):
        assert tidy(s) == 409 and not hidden(s)
    assert tidy(empty) == 200 and hidden(empty)
    assert tidy("nope") == 404
