"""RETRY of a Retro's message whose turn was cut: its pictures go again as they were, or nothing does
(retro.resend, queue_manager.PreviewQueue.retry). The queue and the start of a turn are the real ones; the
agent, other machines, Telegram, the title helper and the network are blocked before any fixture runs, and
the "pictures" are made-up bytes."""

import json
import os
import socket
import threading
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import butler, config, limits, node_client, node_run, queue_manager, retro, runner, state, store, telegram, titler
from bridge.dashboard import server as dash
from bridge.miniapp import server as mini
from tests.test_butler_reply_access import CHAT, FAR, LIMITED, PEERS, board, call, card, put, w  # noqa: F401
from tests.test_retro_exact import draft, named, send, started, told as _told  # noqa: F401 — the review's stand-ins
from tests.test_retro_pictures import A, B, _bytes, _link, _swap, add


@pytest.fixture(autouse=True, scope="module")
def sealed():
    mp = pytest.MonkeyPatch()

    def no(*a, **k):
        raise AssertionError("reached something with effects")
    for where, name in ((runner, "_run_streaming"), (runner, "_consume_acp"), (node_run, "start"), (node_client, "api"),
                        (telegram, "send"), (socket, "create_connection"), (socket.socket, "connect")):
        mp.setattr(where, name, no)
    mp.setattr(titler, "kick", lambda *a, **k: None)
    real = queue_manager.enqueue        # test_retro_exact's fixture puts a spy there
    yield real
    mp.undo()


@pytest.fixture(autouse=True)
def q(sealed, w, _told, monkeypatch, tmp_path):  # noqa: F811
    m, path = queue_manager, str(tmp_path / "queue.json")
    out = SimpleNamespace(starts=[])

    def boot():
        out.q = m.PreviewQueue(run_fn=m._default_run_fn, steer_fn=m._default_steer, idle_job_fn=lambda sid: None,
                               prefer_steer_fn=m._default_prefer_steer, publish_fn=lambda *a: None, persist_path=path)

    def take(job, prompt, images, cwd, *a):
        got = []
        for p in images:
            with open(p, "rb") as f:
                got.append(f.read())
        out.starts.append((job, prompt, got, list(images)))

    def wait(n):
        end = time.monotonic() + 5
        while len(out.starts) < n and time.monotonic() < end:
            time.sleep(0.01)
        time.sleep(0.05)        # and none more
        assert len(out.starts) == n
        return out.starts[-1]

    def end(status="error"):
        job = out.starts[-1][0]
        job.status = status
        store.finish_turn(job.id, status, None, 1)
        state.release_run(job.store_session_id)
        out.q.notify_job_done(job.store_session_id, job.id, status, None, None, 1, error="the turn broke")
    out.boot, out.wait, out.end = boot, wait, end
    boot()
    monkeypatch.setattr(m, "enqueue", sealed)
    monkeypatch.setattr(m, "get", lambda: out.q)
    monkeypatch.setattr(runner, "_run_streaming", take)
    monkeypatch.setattr(config, "UPLOAD_DIR", os.path.join(config.BASE_PATH, ".bridge_uploads"))
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 8)
    monkeypatch.setattr(limits, "_path", lambda: str(tmp_path / "limits.json"))
    monkeypatch.setattr(limits, "_pending", {})
    monkeypatch.setattr(state, "shutting_down", False)
    yield out
    for job, *_ in out.starts:
        state.release_run(job.store_session_id)


def cut(q, how="error", path="send", pictures=2):
    """A Retro with an answered card, a decision and two pictures, sent, and its turn over."""
    b = started(board("dashboard", card()))
    draft(b, 0, picks=[0], state="answered")
    draft(b, 1, picks=[1], state="answered")
    draft(b, 2, reply="the blue one")
    if pictures:
        add(b, 1), add(b, 2, B)
    b.body = named(b)
    b.got, code = send(b.body, what=path)
    assert code == 200
    b.first = q.wait(1)
    assert b.first[2] == ([A, B] if pictures else [])
    end_it(q, b, how)
    b.item = row(q, b)["id"]
    return b


def end_it(q, b, how):
    if how == "error":
        return q.end()
    # Held after a restart: boot recovery fails the item that sent the turn (#173's queue_manager.drop_cut).
    job = q.starts[-1][0]
    runner._jobs.pop(job.id, None)
    state.release_run(job.store_session_id)
    store.finish_turn(job.id, "interrupted", None, 1)
    q.boot()
    if hasattr(q.q, "drop_cut"):
        assert q.q.drop_cut(b.s["id"], job.id, "Not carried on by itself.")
    else:
        it, = q.q._q[b.s["id"]]["items"]
        it.status, it.error = "failed", "Not carried on by itself."
        q.q._cut.clear()


def row(q, b):
    return q.q.snapshot(b.s["id"])["items"][-1]


def retry(b, via=None):
    return call("POST", "/local/queue/retry", {"session_id": b.s["id"], "item_id": b.item}, via)


def runs():
    return {d for d in os.listdir(config.UPLOAD_DIR) if not d.startswith("retro-")}


def held(q, b, *words, before=None):
    """Nothing went: the item is failed as it was, says why, and no copy is left behind."""
    n, had = len(q.starts), runs() if before is None else before
    got, code = retry(b)
    assert code == 409 and got["why"] == "pictures" and all(x in got["error"] for x in words), got
    assert "butler_retro_result" in got["error"] and row(q, b)["error"] == got["error"] and row(q, b)["status"] == "failed"
    assert len(q.starts) == n and runs() == had
    assert json.loads(retro.result(b.s, {}))["items"], "the review is still there"


@pytest.mark.parametrize("how", ["error", "held"])
@pytest.mark.parametrize("path", ["send", "submit"])
def test_retry_sends_the_same_pictures_once_and_nothing_else_again(how, path, q):
    b = cut(q, how, path)
    assert retry(b)[1] == 200
    job, prompt, got, paths = q.wait(2)
    assert got == [A, B] and prompt == b.first[1] and job.id != b.first[0].id
    # Its own turn, whose folder they are in: the chat shows them, and a paired device of the owner's may.
    assert {os.path.dirname(p) for p in paths} == {os.path.join(config.UPLOAD_DIR, job.id)}
    assert dash._via_owns_upload("owner-phone", paths[0]) and retro.upload_owner(job.id) == b.s["id"]
    # A second tap while it runs, and after it: nothing more.
    retry(b)
    q.end("done")
    assert retry(b)[1] == 409
    q.wait(2)
    assert len(b.job.wrote) == 1 and len(retro.decisions(b.s["id"])) == 1, "the review's own actions aren't done again"
    if path == "send":
        now, code = send(b.body)
        assert code == 200 and now.pop("delivery")["state"] == "unsure", "sent again from this machine's screen"
        assert now == {**{k: v for k, v in b.got.items() if k != "delivery"}, "again": True}, "the first receipt stands"


def test_retry_can_fail_and_be_retried_also_over_a_restart(q):
    b = cut(q)
    for n in (2, 3):
        assert retry(b)[1] == 200
        assert q.wait(n)[2] == [A, B]
        end_it(q, b, "held" if n == 2 else "error")
    ids = {s[0].id for s in q.starts}
    assert len(ids) == 3 == len(runs()) and all(retro.upload_owner(i) == b.s["id"] for i in ids)


def test_two_taps_at_once_are_one_turn(q, monkeypatch):
    b, real, both, got = cut(q), retro.resend, threading.Barrier(2, timeout=5), []

    def together(*a):
        out = real(*a)
        both.wait()
        return out
    monkeypatch.setattr(retro, "resend", together)
    ts = [threading.Thread(target=lambda: got.append(q.q.retry(b.s["id"], b.item))) for _ in range(2)]
    [t.start() for t in ts]
    [t.join(10) for t in ts]
    assert sorted(map(str, got)) == ["None", "gone"] and q.wait(2)[2] == [A, B] and len(runs()) == 2


@pytest.mark.parametrize("off,word", [(_bytes, "isn't the one"), (_swap, "isn't the one"), (os.remove, "is gone"),
                                      (_link, "is gone")])
def test_a_copy_that_changed_or_went_stops_it(off, word, q):
    b = cut(q)
    off(b.first[3][0])
    held(q, b, word)
    held(q, b, word)


def test_the_drafts_dont_matter_and_a_swapped_path_isnt_followed(q):
    b = cut(q)
    for i in retro.items(b.body["retro"]):
        for p in i["images"]:
            os.remove(p)
    it = q.q._q[b.s["id"]]["items"][-1]
    it.images, it.run_job_id = [os.path.join(config.BASE_PATH, "elsewhere.png")], "f" * 32
    assert retry(b)[1] == 200 and q.wait(2)[2] == [A, B]


def test_lower_limits_and_a_full_disk_stop_it(q, monkeypatch):
    b = cut(q)
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 1)
    held(q, b, "at most 1")
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 8)
    monkeypatch.setattr(config, "UPLOAD_MAX_MB", 0)
    held(q, b, "size limit")
    monkeypatch.setattr(config, "UPLOAD_MAX_MB", 10)
    from bridge import retro_pictures
    monkeypatch.setattr(retro_pictures, "_read", lambda *a: (_ for _ in ()).throw(OSError(28, "full")))
    held(q, b, "couldn't be copied")


def _former(b):
    store.set_session_field(b.s["id"], "butler", None)


def _away(b):
    put(b.s["id"], "node", json.dumps({"id": FAR, "project": {}, "remote": {FAR: "far-butler"}}))


def _elsewhere(b):
    put(b.s["id"], "cwd", config.BASE_PATH)


def _other(b):
    with closing(store._connect()) as c:
        c.execute("UPDATE retros SET butler='another' WHERE id=?", (b.body["retro"],))


@pytest.mark.parametrize("move,word", [(_former, "isn't the Butler"), (_away, "another machine"), (_elsewhere, "another folder"),
                                       (_other, "isn't the Butler")])
def test_another_destination_stops_it(move, word, q):
    b = cut(q)
    move(b)
    got, code = retry(b)
    assert code == 409 and word in got["error"] and row(q, b)["status"] == "failed"
    q.wait(1)


@pytest.mark.parametrize("change", [{"text": "other"}, {"prompt": "other"}])
def test_other_words_than_were_submitted_stop_it(change, q):
    b = cut(q)
    it = q.q._q[b.s["id"]]["items"][-1]
    for k, v in change.items():
        setattr(it, k, it.text.replace("the blue one", v))
    held(q, b, "isn't the one that was submitted")


def test_only_who_may_send_to_the_butler_may_retry(q, w):  # noqa: F811
    from bridge import retro
    b = cut(q)

    def as_it_was():
        with open(q.q._path, encoding="utf-8") as f:
            return q.q.snapshot(b.s["id"]), f.read(), runs(), len(q.starts)
    was = as_it_was()
    assert row(q, b)["error"] == "the turn broke"
    # Who may not touch this queue isn't told that there is such a row, as on its other routes.
    for via in LIMITED:
        assert retry(b, via) == ({"error": "not found"}, 404) and as_it_was() == was, via
    w.peers([{**PEERS[0], "level": "work"}])
    assert retry(b, "owner-phone") == ({"error": "not found"}, 404) and as_it_was() == was
    w.peers(PEERS)
    retro._sending.add(b.body["retro"])         # who may is told why it can't be now
    got, code = retry(b, "owner-phone")
    retro._sending.discard(b.body["retro"])
    assert code == 409 and "still being sent" in got["error"] and as_it_was() == was
    q.wait(1)
    assert retry(b, "owner-phone")[1] == 200 and q.wait(2)[2] == [A, B]


def test_the_check_behind_the_queues_own_refuses_too(q, w, monkeypatch):  # noqa: F811
    """retro.resend asks for itself, whatever let the request in."""
    from bridge.dashboard import server
    b = cut(q)
    monkeypatch.setattr(server, "_via_queues", lambda *a: True)
    had = runs()
    for via in LIMITED:
        got, code = retry(b, via)
        assert code == 409 and "may not" in got["error"] and row(q, b)["error"] == "the turn broke"
    w.peers([{**PEERS[0], "level": "work"}])
    assert retry(b, "owner-phone")[1] == 409 and runs() == had


@pytest.mark.parametrize("move", ["grant", "role"])
def test_a_change_while_it_copies_is_seen(move, q, w, monkeypatch):  # noqa: F811
    from bridge import retro_pictures
    b, real, had = cut(q), retro_pictures.again, runs()
    monkeypatch.setattr(retro_pictures, "again", lambda *a: (
        w.peers([]) if move == "grant" else _former(b), real(*a))[1])
    assert retry(b, "owner-phone")[1] == 409 and runs() == had
    q.wait(1)


@pytest.mark.parametrize("how", ["no files", "no receipt", "no row"])
def test_a_retro_from_before_says_so_instead_of_leaving_them_out(how, q):
    b = cut(q)
    with closing(store._connect()) as c:
        got = json.loads(retro.latest(b.s["id"])["result"])
        got["receipt"].pop("files")
        if how == "no receipt":
            got.pop("receipt")
        c.execute("UPDATE retros SET result=? WHERE id=?", (json.dumps(got), b.body["retro"]))
        if how == "no row":
            c.execute("DELETE FROM retros")
    # Also one an older Mystical already retried, which lost its list.
    q.q._q[b.s["id"]]["items"][-1].images = []
    got, code = retry(b)
    assert code == 409 and "record" in got["error"] and row(q, b)["error"] == got["error"]
    q.wait(1)


def test_a_dashboard_submit_that_left_one_out_isnt_sent_again_as_whole(q):
    b = started(board())
    draft(b, 2, reply="the blue one")
    os.remove(add(b, 1)), add(b, 2, B)
    assert send({"session_id": b.s["id"]}, None, "submit")[0]["outcome"] == "incomplete"
    b.first = q.wait(1)
    q.end()
    b.item = row(q, b)["id"]
    held(q, b, "not all of its pictures")


def test_without_pictures_and_for_any_other_prompt_retry_is_as_before(q):
    b = cut(q, pictures=0)
    _elsewhere(b)
    assert retry(b)[1] == 200 and q.wait(2)[1:3] == (b.first[1], [])
    q.end()
    # Yours, with a picture of its own: words only, as it has always been (not this fix's).
    sid = store.create_session(CHAT, "/shop", cwd=config.BASE_PATH + "/shop")["id"]
    p = os.path.join(config.BASE_PATH, "mine.png")
    with open(p, "wb") as f:
        f.write(A)
    iid = q.q.enqueue(sid, text="look", prompt="look", images=[p], model=None, effort=None, permission_mode=None, width=0,
                      sel=[], surface="dashboard", chat_id=CHAT, project=config.BASE_PATH + "/shop")
    assert q.wait(3)[2] == [A]
    q.end()
    assert q.q.retry(sid, iid) is None and q.wait(4)[1:3] == ("look", [])


def test_the_mini_app_says_why_too(q):
    b = cut(q)
    os.remove(b.first[3][0])
    h, out = mini.Handler.__new__(mini.Handler), []
    h._json = lambda d, code=200: out.append((d, code))
    h._owned_session = lambda chat, sid: store.get_session(sid)
    h._api_queue_post(CHAT, {"op": "retry", "session_id": b.s["id"], "item_id": b.item})
    (got, code), = out
    assert code == 409 and "is gone" in got["error"] and got["items"][-1]["error"] == got["error"]
    assert butler.is_butler(b.s)
    q.wait(1)
