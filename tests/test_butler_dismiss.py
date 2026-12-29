"""Dismissing a Butler from its project title's shortcuts (bridge/butler.py set_dismissed): it hides that
shortcut and nothing else, outlives a reload, and only a message a person sends to that Butler brings it
back. Driven through the routes messages come in by, since a turn starting is no sign of a person."""
import json
import threading
import time
import uuid
from types import SimpleNamespace

import pytest

from bridge import butler, channel, multi_api, node_client, node_mirror, queue_manager, runner, store
from bridge.dashboard import server as dash
from bridge.miniapp import server as mini
from tests.test_butler import CHAT, FakeJob, _no_tasks_left, arda, b  # noqa: F401 — fixtures
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures

LOCAL = (set(), {}, {})


@pytest.fixture(autouse=True)
def _no_butlers_left():
    """The test DB is shared: a pin left here is one more card in test_butler's pins."""
    from contextlib import closing
    yield
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET butler=NULL WHERE butler IS NOT NULL")


@pytest.fixture
def gone(b, monkeypatch):  # noqa: F811
    """A dismissed Butler beside another dismissed one, with the runs, the gate and the queue faked."""
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    for m in (dash, mini):
        monkeypatch.setattr(m.relevance, "gate", lambda *a, **k: None)
    monkeypatch.setattr(queue_manager, "snapshot", lambda sid: {})
    b.taken = True          # whether a run, or a running turn, takes the message
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, session_id=None, **k: SimpleNamespace(
        id="j1", store_session_id=session_id) if b.taken else None)
    monkeypatch.setattr(runner, "steer", lambda sid, text, paths=None, sent_by=None, **k: b.taken)
    other = store.create_session(CHAT, "/shop", cwd=b.world.shop)
    butler.elevate(other)
    b.other = other["id"]
    for sid in (b.s["id"], b.other):
        _dismiss(sid)
    return b


def _dismiss(sid, on=True):
    got, code = multi_api.post("butler/dismiss", {"session_id": sid, "on": on}, CHAT)
    assert code == 200, got


def _row(sid):
    return next(r for r in dash._sessions_payload(CHAT, None)["sessions"] if r["id"] == sid)


def _hidden(sid):
    return bool(_row(sid).get("butler_dismissed"))


def _dash(call, *args, via=None):
    h = dash.Handler.__new__(dash.Handler)
    h.headers = {"X-Mystical-Via-Node": via} if via else {}
    h._t0 = None
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    getattr(h, call)(*args)
    return box["code"]


def _mini(call, *args):
    h = mini.Handler.__new__(mini.Handler)
    box = {}
    h._json = lambda obj, code=200: box.update(obj=obj, code=code)
    getattr(h, call)(CHAT, *args)
    return box["code"]


def test_a_dismissal_hides_only_the_shortcut_and_is_kept(b, monkeypatch):  # noqa: F811
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    sid = b.s["id"]
    butler.set_pin(b.s, True, "AP")
    other = store.create_session(CHAT, "/shop", cwd=b.world.shop)
    butler.elevate(other)
    was = _row(sid)
    _dismiss(sid)
    row = _row(sid)
    assert row.pop("butler_dismissed") is True and row == was, "the chat's own row reads as before"
    assert not _hidden(other["id"])
    m = json.loads(store.get_session(sid)["butler"])      # what a restarted bridge reads
    assert m["dismissed"] and m["pin"] is True and m["name"] == "AP"
    assert [p["id"] for p in butler.pins(CHAT)["butlers"] if p["id"] == sid], "still pinned"
    _dismiss(sid, False)
    assert not _hidden(sid) and butler.meta(store.get_session(sid))["pin"] is True
    plain = store.create_session(CHAT, "/shop", cwd=b.world.shop)
    assert multi_api.post("butler/dismiss", {"session_id": plain["id"], "on": True}, CHAT)[1] == 400


@pytest.mark.parametrize("send", [
    lambda b, sid: _dash("_run", CHAT, {"prompt": "hi", "session_id": sid}),
    lambda b, sid: _dash("_queue", "enqueue", CHAT, {"prompt": "hi", "session_id": sid}),
    lambda b, sid: _dash("_queue", "steer", CHAT, {"text": "hi", "session_id": sid}),
    lambda b, sid: _mini("_api_run", {"prompt": "hi", "session_id": sid}),
    lambda b, sid: _mini("_api_queue_post", {"op": "enqueue", "prompt": "hi", "session_id": sid}),
], ids=["dashboard", "queued", "steered", "miniapp", "miniapp queued"])
def test_a_message_you_send_brings_back_that_butler_only(gone, send):
    sid = gone.s["id"]
    assert _hidden(sid)
    assert send(gone, sid) == 200
    assert not _hidden(sid)
    assert _hidden(gone.other), "the other one stays dismissed"
    _dismiss(sid)
    assert _hidden(sid), "and it can be dismissed again"


def test_a_message_nothing_took_leaves_it_dismissed(gone):
    sid = gone.s["id"]
    gone.taken = False
    assert _dash("_run", CHAT, {"prompt": "hi", "session_id": sid}) == 409
    assert _dash("_queue", "steer", CHAT, {"text": "hi", "session_id": sid}) == 409
    assert _dash("_run", CHAT, {"prompt": " ", "session_id": sid}) == 400
    assert _hidden(sid)


def test_telegram_brings_it_back(gone, monkeypatch):
    from bridge import notices, tglive
    monkeypatch.setattr(tglive, "_watch", lambda *a, **k: None)
    monkeypatch.setattr(notices, "emit", lambda *a, **k: None)
    monkeypatch.setattr(tglive.telegram, "send", lambda *a, **k: True)
    s = store.get_session(gone.s["id"])
    gone.taken = False
    assert tglive.start(CHAT, s, "hi") is False
    assert _hidden(s["id"]), "refused: still busy"
    gone.taken = True
    assert tglive.start(CHAT, s, "hi") is True
    assert not _hidden(s["id"])


def test_words_written_under_a_card_count_and_a_tapped_answer_does_not(gone, monkeypatch):
    sid = gone.s["id"]
    job = FakeJob(sid, [{"request_id": "q1"}, {"request_id": "q2"}])
    job.takes_notes, job.snapshot = True, lambda cursor=0: {}
    monkeypatch.setattr(runner, "get_job", lambda jid: job)
    tap = [{"header": "Which", "labels": ["A"]}]
    assert _dash("_respond", "j1", {"request_id": "q1", "answers": tap}) == 200
    assert _hidden(sid)
    assert _dash("_respond", "j1", {"request_id": "q2", "answers": [{**tap[0], "notes": "neither, wait"}]}) == 200
    assert not _hidden(sid)


def test_background_work_and_looking_never_bring_it_back(gone):
    """Everything the bridge or an agent does in a Butler, and opening it."""
    sid = gone.s["id"]
    for by in ("mystical:butler-follow", "mystical:wait", "mystical:chat", None):   # None: goals and councils
        tid = uuid.uuid4().hex
        store.start_turn(sid, tid, "[goal] carry on" if by is None else "a task of yours moved", [], sent_by=by)
        store.append_event(sid, tid, {"type": "text", "text": "On it."})
        store.finish_turn(tid, "done", None, 1)
    store.touch_session(sid)
    butler._first_turn(store.get_session(sid))
    multi_api.post("butler/add", {"session_id": sid, "title": "A task from the board"}, CHAT)
    multi_api.get("butler", {"session": [sid]}, CHAT)
    multi_api.post("butler/pin", {"session_id": sid, "on": True, "name": "AP"}, CHAT)
    assert _row(sid)["asked"], "a turn started, which is why `asked` can't be the trigger"
    assert _hidden(sid)
    for text in ("[mystical] A task of yours moved:", "[goal] go on", "[council 1/3] 6.0 of 8.0", "⧖ CI finished",
                 "↺ Retro #2", '[from the chat "x"] hello', channel._frame("reviewer", "result", "done")):
        butler.user_spoke(sid, text)
        assert _hidden(sid), text


def test_a_pin_a_dismissal_and_a_message_at_once_keep_each_other(b):  # noqa: F811
    sid = b.s["id"]
    n, errors = 25, []

    def each(fn):
        try:
            for i in range(n):
                fn(i)
        except Exception as e:  # noqa: BLE001
            errors.append(e)
    todo = [lambda i: butler.set_pin(store.get_session(sid), True, f"N{i}"),
            lambda i: butler.set_dismissed(store.get_session(sid), True),
            lambda i: store.edit_butler(sid, lambda m: m.update(count=m.get("count", 0) + 1))]
    threads = [threading.Thread(target=each, args=(f,)) for f in todo]
    [t.start() for t in threads]
    [t.join() for t in threads]
    m = butler.meta(store.get_session(sid))
    assert not errors and m["count"] == n and m["name"] == f"N{n - 1}" and m["dismissed"] and m["since"]


# --- a Butler on another machine ---

def test_a_mirrored_butler_is_dismissed_here_only(arda, monkeypatch):  # noqa: F811
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    _dismiss(arda.sid)
    assert not [c for c in arda.calls if c[1] == "POST"], "a dismissal is this machine's: nothing is sent there"
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    assert _hidden(arda.sid), "a list refresh keeps it"


def test_a_mirrored_butler_is_back_when_written_to_from_here(arda, gone):  # noqa: F811
    _dismiss(arda.sid)
    assert _dash("_run", CHAT, {"prompt": "hi", "session_id": arda.sid}) == 200
    assert not _hidden(arda.sid) and _hidden(gone.s["id"])


def test_a_chat_here_running_there_hears_of_a_message_there(arda, b, monkeypatch):  # noqa: F811
    from bridge import node_trust
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    sid, there = b.s["id"], uuid.uuid4().hex
    store.set_node(sid, {"id": "arda", "project": {"arda": "/apex"}, "remote": {"arda": there}, "profile": {}})
    _dismiss(sid)
    row = {"id": there, "title": "x", "project": "/apex", "origin": f"node:{node_trust.node_id()}", "butler": True,
           "created": 1, "updated": 2, "archived": 0, "butler_said": {"": 5.0}}
    monkeypatch.setattr(node_client, "api", lambda n, m, path, *a, **k: {"sessions": [row]} if "sessions" in path else {})
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)
    assert not _hidden(sid)


def test_a_turn_from_a_paired_machine_counts_only_when_typed(gone, monkeypatch):
    sid = gone.s["id"]
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    assert _dash("_run", CHAT, {"prompt": "carry on", "session_id": sid, "auto": True}, via="gondor") == 200
    assert _hidden(sid) and "butler_said" not in _row(sid)
    assert _dash("_run", CHAT, {"prompt": "carry on", "session_id": sid}, via="gondor") == 200
    assert not _hidden(sid) and set(_row(sid)["butler_said"]) == {"gondor"}


def _sync(node, said, monkeypatch):
    """One sync of arda's list, its Butler saying `said` ({source: stamp}, or None: a machine from before)."""
    real = type(node).api

    def api(n, method, path, body=None, timeout=15, query=""):
        got = real(node, n, method, path, body, timeout, query)
        if path == "/local/sessions" and said is not None:
            got["sessions"][0]["butler_said"] = said
        return got
    monkeypatch.setattr(node_client, "api", api)
    node_mirror.sync_list(CHAT, "arda", local=LOCAL)


@pytest.mark.parametrize("skew", [86400, 0, -86400], ids=["fast", "same", "slow"])
def test_a_skewed_clock_neither_repeats_nor_hides_a_message(arda, monkeypatch, skew):  # noqa: F811
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    sid, t = arda.sid, time.time() + skew
    _sync(arda, {"": t}, monkeypatch)
    _dismiss(sid)
    for _ in range(3):
        _sync(arda, {"": t}, monkeypatch)
        assert _hidden(sid), "a message seen before the dismissal is old news, whatever its clock says"
    _sync(arda, {"": t + 0.5}, monkeypatch)
    assert not _hidden(sid), "a new one counts, whatever its clock says"
    _dismiss(sid)
    _sync(arda, {"": t + 0.5}, monkeypatch)
    assert _hidden(sid), "dismissed again: that message is spent"
    _sync(arda, {"": t - 3600}, monkeypatch)
    assert not _hidden(sid), "its clock was set back: still a message not seen before"


def test_each_source_is_followed_apart(arda, monkeypatch):  # noqa: F811
    from bridge import node_trust
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    sid, me = arda.sid, node_trust.node_id()
    _sync(arda, {"": 5.0}, monkeypatch)
    _dismiss(sid)
    _sync(arda, {"": 5.0, me: 9.0}, monkeypatch)
    assert _hidden(sid), "our own message coming back round"
    _sync(arda, {"": 6.0, me: 10.0}, monkeypatch)
    assert not _hidden(sid), "one typed there isn't lost behind a later one of ours"
    _dismiss(sid)
    _sync(arda, {"": 6.0, me: 10.0, "laptop": 1.0}, monkeypatch)
    assert not _hidden(sid), "one from a third machine"


def test_a_machine_from_before_this_leaves_it_dismissed_until_it_can_say(arda, monkeypatch):  # noqa: F811
    monkeypatch.setattr(dash.native, "refresh", lambda chat: None)
    sid = arda.sid
    _dismiss(sid)
    _sync(arda, None, monkeypatch)
    _sync(arda, [time.time() + 99, ""], monkeypatch)      # not a shape we know
    assert _hidden(sid)
    _sync(arda, {"": 1.0}, monkeypatch)                   # updated, then written to
    assert not _hidden(sid)
    _dismiss(sid)
    _sync(arda, None, monkeypatch)
    _sync(arda, {"": 1.0}, monkeypatch)
    assert _hidden(sid), "an answer without it forgets nothing"


def test_what_a_machine_says_is_kept_per_source(gone, monkeypatch):
    sid = gone.s["id"]
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    for via in (None, "gondor"):
        assert _dash("_run", CHAT, {"prompt": "hi", "session_id": sid}, via=via) == 200
    assert set(_row(sid)["butler_said"]) == {"", "gondor"}


def test_a_steer_from_a_paired_machine_counts_only_when_typed(gone, monkeypatch):
    sid = gone.s["id"]
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(runner, "get_job", lambda jid: SimpleNamespace(
        id="j1", store_session_id=sid, status="running", snapshot=lambda cursor=0: {}))
    assert _dash("_steer_job", "j1", {"text": "MCP loaded, carry on", "auto": True}, via="gondor") == 200
    assert _hidden(sid) and "butler_said" not in _row(sid)
    assert _dash("_steer_job", "j1", {"text": "stop, do this"}, via="gondor") == 200
    assert not _hidden(sid)
