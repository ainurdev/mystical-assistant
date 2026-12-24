"""Editing your own prompt while it waits in the queue: the words change, nothing else does, and
an edit that can't be kept says so (PreviewQueue.edit, queue_manager.edit_request, both servers).

Run: python -m pytest tests/test_queue_edit.py -q"""

import json
import os
import sys
import threading

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bridge import butler, config, queue_manager, store  # noqa: E402
from bridge.dashboard import server as dash  # noqa: E402
from bridge.miniapp import server as mini  # noqa: E402
from bridge.queue_manager import PreviewQueue  # noqa: E402

CHAT = 555


class Runs:
    """The runner: starts what it's given unless busy, and keeps the prompt and pictures that went."""

    def __init__(self):
        self.busy, self.ran, self.steered = True, [], []

    def run(self, it):
        if self.busy:
            return None
        self.ran.append((it.prompt, it.images))
        return f"job{len(self.ran)}"

    def steer(self, sid, text, images, **_who):
        self.steered.append((text, images))
        return True


def make(path=None):
    r = Runs()
    return PreviewQueue(run_fn=r.run, steer_fn=r.steer, persist_path=path, publish_fn=lambda *_: None), r


def put(q, text, sid="s", **kw):
    return q.enqueue(sid, **{**dict(text=text, prompt=text, images=[], model=None, effort=None, permission_mode=None,
                                    width=0, sel=[], surface="dashboard", chat_id=CHAT, project="/p"), **kw})


def rows(q, sid="s"):
    return q.snapshot(sid)["items"]


def item(q, iid, sid="s"):
    return next(x for x in q._q[sid]["items"] if x.id == iid)  # noqa: SLF001


def test_only_the_words_change():
    q, r = make()
    put(q, "first")
    iid = put(q, "second", images=["/up/1.png"], model="opus", effort="high", permission_mode="plan", width=390,
              sel=[{"tag": "a", "label": "b"}], flow="build", flow_by="you", style="terse", agent=None, run_job_id="r1")
    put(q, "third")
    before = dict(vars(item(q, iid)))
    assert q.edit("s", iid, "second,\n\nbetter", "second") is None
    after = dict(vars(item(q, iid)))
    # `created` is when the words were said (bridge/sender.py), which an edit may move,
    # and an item from before senders is named: its words are yours now
    assert {k for k in after if after[k] != before[k]} - {"created"} == {"text", "prompt", "sent_by"}
    assert after["sent_by"] == "dashboard"
    assert after["prompt"] == after["text"] == "second,\n\nbetter"
    assert [x["text"] for x in rows(q)] == ["first", "second,\n\nbetter", "third"] and rows(q)[1]["files"] == 1
    assert not r.ran and not r.steered      # an edit starts nothing


def test_it_starts_nothing_in_an_idle_chat_whose_queue_is_held():
    q, r = make()
    q.pause("s")
    iid = put(q, "a")
    r.busy = False
    assert q.edit("s", iid, "b", "a") is None and not r.ran and q.snapshot("s")["paused"] is True


def test_what_was_composed_around_your_words_is_kept_and_never_shown():
    q, r = make()
    iid = put(q, "make it blue", prompt="Selected: <button.save>\nViewport: 390\n\nmake it blue\n\nKeep the rest.")
    assert q.edit("s", iid, "make it red\nand larger", "make it blue") is None
    assert "Viewport" not in json.dumps(q.snapshot("s"))
    r.busy = False
    q.kick_session("s")
    assert [p for p, _ in r.ran] == ["Selected: <button.save>\nViewport: 390\n\nmake it red\nand larger\n\nKeep the rest."]


@pytest.mark.parametrize("prompt", ["other words", "go\n\ngo", "let it go", "gopher\n"])
def test_words_that_cant_be_placed_in_the_prompt_arent_editable(prompt):
    q, _ = make()
    iid = put(q, "go", prompt=prompt)
    assert "rewrite" not in rows(q)[0]["can"] and "remove" in rows(q)[0]["can"]
    assert q.edit("s", iid, "stop") == "composed" and item(q, iid).prompt == prompt


def test_only_what_a_person_typed_is_editable():
    q, _ = make()
    for by, surface, why in [(None, "dashboard", None), ("dashboard", "dashboard", None), ("miniapp", "miniapp", None),
                             (None, "goal", "system"), (None, "council", "system"), (None, "channel", "system"), ("you", "channel", "system"),
                             (None, "retro", "system"), ("mystical:wait", "wait", "system"), ("mystical:butler", "carry-on", "system"),
                             ("browser", "browser", "system"), (butler.FOLLOW_SENT_BY, "carry-on", "automatic")]:
        iid = put(q, "[mystical] words", sent_by=by, surface=surface)
        assert ("rewrite" in rows(q)[-1]["can"]) == (why is None), (by, surface)
        assert q.edit("s", iid, "[mystical] mine", "[mystical] words") == why, (by, surface)
        assert rows(q)[-1]["text"] == ("[mystical] words" if why else "[mystical] mine")
    step = put(q, "Step 2", prompt="Step 2\nThe whole hidden brief", sent_by="mystical:job", ref="w:1")
    assert q.edit("s", step, "x") == "batch" and item(q, step).prompt.endswith("hidden brief")


def test_an_edit_made_from_other_words_writes_nothing():
    q, _ = make()
    iid = put(q, "one")
    assert q.edit("s", iid, "theirs", "one") is None
    seq = q.snapshot("s")["seq"]
    assert q.edit("s", iid, "mine", "one") == "changed"
    assert q.edit("s", iid, "theirs", "one") is None        # its reply was lost and it's sent again
    assert rows(q)[0]["text"] == "theirs" and q.snapshot("s")["seq"] == seq
    assert q.edit("s", iid, "mine", "theirs") is None and rows(q)[0]["text"] == "mine"


def test_one_that_started_was_removed_or_waits_elsewhere_is_gone():
    q, r = make()
    a, b, c = put(q, "a"), put(q, "b"), put(q, "c")
    r.busy = False
    q.kick_session("s")
    q.remove("s", b)
    q.move("s", c, "t")
    assert [q.edit("s", i, "x") for i in (a, b, c, "nope", "")] == ["gone"] * 5
    assert [p for p, _ in r.ran] == ["a", "c"]
    waits = put(q, "d", "t")
    assert q.edit("s", waits, "x", "d") == "gone" and q.edit("t", waits, "x", "d") is None


def test_a_prompt_with_a_flow_cant_become_a_command():
    q, _ = make()
    iid, plain = put(q, "build it", flow="build", flow_by="you"), put(q, "hi")
    assert q.edit("s", iid, "/compact") == "flow" and rows(q)[0]["text"] == "build it"
    assert q.edit("s", plain, "/compact") is None


def test_edited_then_steered_or_run_it_goes_once_with_its_pictures():
    q, r = make()
    a, b = put(q, "a", images=["/up/a.png"]), put(q, "b", images=["/up/b.png"])
    assert q.edit("s", a, "a2", "a") is None and q.edit("s", b, "b2", "b") is None
    assert q.steer("s", b) == (True, "steered")
    r.busy = False
    q.kick_session("s")
    q.notify_job_done("s", "job1", "done", "", 0, 1)
    assert r.steered == [("b2", ["/up/b.png"])] and r.ran == [("a2", ["/up/a.png"])]


def test_an_edit_racing_the_start_is_either_what_ran_or_refused():
    for _ in range(60):
        q, r = make()
        iid = put(q, "old")
        r.busy = False
        got, gate = [], threading.Barrier(2)

        def edit():
            gate.wait()
            got.append(q.edit("s", iid, "new", "old"))

        def start():
            gate.wait()
            q.kick_session("s")
        ts = [threading.Thread(target=f) for f in (edit, start)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        assert [p for p, _ in r.ran] == ["new" if got == [None] else "old"] and got[0] in (None, "gone")


def test_it_is_on_disk_when_it_says_saved_and_undone_when_it_cant_be(tmp_path, monkeypatch):
    path = str(tmp_path / "q.json")
    q, _ = make(path)
    iid = put(q, "one", images=["/up/1.png"])
    assert q.edit("s", iid, "two", "one") is None
    q2, r2 = make(path)
    assert (rows(q2)[0]["text"], item(q2, iid).prompt, item(q2, iid).images) == ("two", "two", ["/up/1.png"])
    seq = q2.snapshot("s")["seq"]

    def full():
        raise OSError("No space left on device")
    monkeypatch.setattr(q2, "_save", full)
    assert q2.edit("s", iid, "three", "two") == "unsaved"
    assert (rows(q2)[0]["text"], item(q2, iid).prompt, q2.snapshot("s")["seq"]) == ("two", "two", seq)
    r2.busy = False
    q2.kick_session("s")
    assert [p for p, _ in r2.ran] == ["two"]


def test_words_edited_while_a_restart_recovers_are_still_sent(tmp_path):
    """Boot recovery follows the turn the restart cut, which had the old words: the item was marked
    as that turn's, and the edit it had just taken was never sent."""
    path = str(tmp_path / "q.json")
    q, r = make(path)
    r.busy = False
    iid = put(q, "old")
    q2, r2 = make(path)
    assert q2.edit("s", iid, "new", "old") is None
    assert q2.adopt("s", "job1", "carried") is False
    r2.busy = False
    q2.kick()
    assert [p for p, _ in r2.ran] == ["new"]


# --- through the servers -----------------------------------------------------------------

@pytest.fixture(params=["dashboard", "miniapp"])
def app(request, monkeypatch):
    """(queue, runs, session, edit(**body) -> (code, reply)) through one of the two apps."""
    q, r = make()
    monkeypatch.setattr(queue_manager, "_instance", q)
    monkeypatch.setattr(butler, "user_spoke", lambda *a, **k: None)
    store.init()
    sid = store.create_session(CHAT, "/p", cwd=config.BASE_PATH)["id"]
    cls = dash.Handler if request.param == "dashboard" else mini.Handler

    def edit(op="rewrite", **body):
        h, box = cls.__new__(cls), {}
        h._json = lambda obj, code=200: box.update(obj=obj, code=code)
        body = {"session_id": sid, **body}
        h._queue(op, CHAT, body) if request.param == "dashboard" else h._api_queue_post(CHAT, {"op": op, **body})
        return box["code"], box["obj"]
    return q, r, sid, edit, request.param


def test_both_apps_save_an_edit_and_answer_with_the_queue(app):
    q, _, sid, edit, _ = app
    iid = put(q, "one", sid)
    code, got = edit(item_id=iid, text="  two\n\nthree ", was="one", prompt="something hidden", model="x", images=[])
    assert code == 200 and got["saved"] == iid and [x["text"] for x in got["items"]] == ["two\n\nthree"]
    assert item(q, iid, sid).prompt == "two\n\nthree" and item(q, iid, sid).model is None


def test_both_apps_refuse_and_say_why(app):
    q, r, sid, edit, _ = app
    iid = put(q, "one", sid)
    news = put(q, "[mystical] news", sid, sent_by=butler.FOLLOW_SENT_BY)
    for body, why in [({"item_id": iid, "text": "x", "was": "other"}, "changed"),
                      ({"item_id": iid, "text": "x"}, "changed"),              # doesn't say what it read
                      ({"item_id": news, "text": "x", "was": "[mystical] news"}, "automatic"),
                      ({"item_id": "nope", "text": "x", "was": "one"}, "gone"), ({"text": "x", "was": "one"}, "gone")]:
        code, got = edit(**body)
        assert (code, got["why"], len(got["items"])) == (409, why, 2) and got["error"], body
    for text in ("", "  \n", None, 5):
        assert edit(item_id=iid, text=text, was="one")[0] == 400
    r.busy = False
    q.kick_session(sid)
    assert edit(item_id=iid, text="x", was="one")[1]["why"] == "gone"
    assert [x["text"] for x in rows(q, sid)] == ["one", "[mystical] news"] and [p for p, _ in r.ran] == ["one"]


def test_the_old_edit_is_gone_so_no_client_can_mistake_it_for_this_one(app):
    q, _, sid, edit, _ = app
    iid = put(q, "one", sid, prompt="Viewport: 390\n\none")
    code, got = edit("edit", item_id=iid, text="x", was="one", prompt="x")
    assert code == 404 and "items" not in got and item(q, iid, sid).prompt == "Viewport: 390\n\none"


def test_a_disk_that_wont_take_it_is_an_error_not_a_save(app, monkeypatch):
    q, _, sid, edit, _ = app
    iid = put(q, "one", sid)
    monkeypatch.setattr(q, "_path", "/nonexistent")
    monkeypatch.setattr(q, "_save", lambda: (_ for _ in ()).throw(OSError("full")))
    code, got = edit(item_id=iid, text="two", was="one")
    assert (code, got["why"], got["items"][0]["text"]) == (500, "unsaved", "one")


def test_an_edit_reaches_only_a_prompt_of_the_chat_it_names(app):
    q, _, sid, edit, which = app
    other = store.create_session(999, "/p", cwd=config.BASE_PATH)["id"]
    theirs = put(q, "theirs", other)
    assert edit(item_id=theirs, text="x", was="theirs")[1]["why"] == "gone"
    if which == "miniapp":
        assert edit(session_id=other, item_id=theirs, text="x", was="theirs")[0] == 404
    assert rows(q, other)[0]["text"] == "theirs"
