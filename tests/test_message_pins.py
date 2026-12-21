"""Message bookmarks use the original journal, including older and in-flight turns."""
from contextlib import closing

from bridge import store
from bridge.dashboard.server import Handler
from tests.test_spinoffs import CHAT, world  # noqa: F401


def _request(sid, body=None, via=None):
    h = Handler.__new__(Handler)
    h.headers = {"X-Mystical-Via-Node": via} if via else {}
    h._json = lambda data, code=200: (code, data)
    if body is None:
        return h._get_api("/local/message-pins", {"session": [sid]})
    return h._post_api("/local/message-pins", dict(session_id=sid, **body))


def test_distinct_messages_survive_paging_and_restart(world, monkeypatch):
    sid = world.s["id"]
    store.start_turn(sid, "old", "Plan?", ["image.png"])
    events = [{"type": "result", "result": "Draft"},
              {"type": "steer", "text": "Add the migration"},
              {"type": "text", "text": "Migration report"},
              {"type": "result", "result": "Final"}]
    for e in events:
        store.append_event(sid, "old", e)
    pins = [dict(turn="old", seq=i, pinned=True) for i in [None, 0, 1, 2, 3]]
    for pin in pins:
        assert _request(sid, pin)[0] == 200
    store.finish_turn("old", "done", None, None)
    store.start_turn(sid, "latest", "Another turn", None)
    store.init()
    monkeypatch.setattr(store, "transcript", lambda *_: 1 / 0)
    assert _request(sid, pins[1])[0] == 200
    code, rows = _request(sid)
    assert code == 200
    assert [r["text"] for r in rows] == ["Final", "Migration report", "Add the migration", "Draft", "Plan?"]
    assert [r["seq"] for r in rows] == [3, 2, 1, 0, None]
    assert rows[-1]["attachments"][0].endswith("/old/image.png")
    for _ in range(2):
        assert _request(sid, dict(pins[1], pinned=False))[0] == 200
    assert [r["seq"] for r in _request(sid)[1]] == [3, 2, 1, None]
    store.delete_session(sid)
    with closing(store._connect()) as c:
        assert not c.execute("SELECT 1 FROM message_pins WHERE session_id=?", (sid,)).fetchall()


def test_only_messages_in_this_chat(world):
    sid = world.s["id"]
    store.start_turn(sid, "one", "first", None)
    store.append_event(sid, "one", {"type": "thinking", "text": "private"})
    store.append_event(sid, "one", {"type": "text", "text": "update"})
    other = store.create_session(CHAT, "/shop")["id"]
    store.start_turn(other, "two", "other", None)
    foreign = store.create_session(CHAT + 1, "/shop")["id"]
    pin = dict(turn="one", seq=1, pinned=True)
    for wrong in [dict(pin, pinned=1), dict(pin, seq=-1), dict(pin, seq=True), dict(pin, seq=2**63),
                  dict(turn="one", pinned=True), dict(pin, turn=[])]:
        assert _request(sid, wrong)[0] == 400
    for missing in [dict(pin, seq=0), dict(pin, seq=70), dict(pin, turn="two"), dict(pin, turn="two", seq=None)]:
        assert _request(sid, missing)[0] == 404
    assert _request(other, pin)[0] == 404
    assert _request(sid) == (200, [])
    for body in (None, pin):
        assert _request(foreign, body)[0] == 404
        assert _request(sid, body, via="guest")[0] == 404


def test_native_session_uses_its_own_transcript(world, monkeypatch):
    from bridge.miniapp import server
    sid = store.create_session(CHAT, "/shop", origin="terminal")["id"]
    monkeypatch.setattr(server, "transcript_for", lambda s: {
        "turns": [{"id": "native", "prompt": "Hi", "started": 5}],
        "events": [{"turn_id": "native", "seq": 0, "type": "text", "text": "Hello"}],
    })
    for seq in (None, 0):
        assert _request(sid, dict(turn="native", seq=seq, pinned=True))[0] == 200
    assert [r["text"] for r in _request(sid)[1]] == ["Hello", "Hi"]


def test_pinned_question_includes_later_answers_but_never_secret_values(world):
    sid = world.s["id"]
    store.start_turn(sid, "review", "Review", None)
    seq = store.append_event(sid, "review", {
        "type": "question", "request_id": "ask", "questions": [
            {"header": "Keep", "question": "Keep A?", "options": [{"label": "Yes"}]},
            {"header": "Keep", "question": "Keep B?", "options": [{"label": "No"}]},
        ]})
    pin = dict(turn="review", seq=seq, pinned=True)
    assert _request(sid, pin)[0] == 200
    assert "Keep B?" in _request(sid)[1][0]["text"]
    store.append_event(sid, "review", {
        "type": "question_answered", "request_id": "ask", "answers": [
            {"header": "Keep", "labels": ["Yes"], "notes": "Until Friday"},
            {"header": "Keep", "labels": ["No"]},
        ]})
    secret = store.append_event(sid, "review", {"type": "secret_answered", "request_id": "ask", "value": "hidden"})
    assert _request(sid, dict(pin, seq=secret))[0] == 404
    (row,) = _request(sid)[1]
    assert "Yes — Until Friday" in row["text"] and row["text"].endswith("No")
    assert "hidden" not in row["text"]


def test_a_mirrored_pin_keeps_the_attachments_node(world):
    from bridge import node_content
    sid = store.create_session(CHAT, "/shop", origin="mirror:arda")["id"]
    store.start_turn(sid, "remote", "", ["sample.png"])
    seq = store.append_event(sid, "remote", {"type": "steer", "text": "Here", "images": ["/remote/file.png"]})
    for i in [None, seq]:
        assert _request(sid, dict(turn="remote", seq=i, pinned=True))[0] == 200
    steer, prompt = _request(sid)[1]
    assert node_content.unmark(steer["attachments"][0]) == ("arda", "/remote/file.png")
    assert node_content.unmark(prompt["attachments"][0])[0] == "arda"
