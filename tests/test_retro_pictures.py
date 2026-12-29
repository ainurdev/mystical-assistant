"""The pictures in an exact Retro go as they were added, or nothing does (bridge/retro_pictures.py).
The "pictures" are made-up bytes in the suite's own upload folder; nothing is read by an agent."""

import base64
import hashlib
import json
import os
from contextlib import closing

import pytest

from bridge import butler, config, queue_manager, retro, retro_pictures, store
from bridge.dashboard import server as dash
from tests.test_butler_reply_access import away, board, call, w  # noqa: F401
from tests.test_retro_exact import (_other_input, card, draft, named, ready, seen, send, started, state,  # noqa: F401
                                    told, untouched)

A, B = b"made-up picture A", b"made-up picture B"        # the same length


@pytest.fixture(autouse=True)
def folder(w, monkeypatch):  # noqa: F811
    monkeypatch.setattr(config, "UPLOAD_DIR", os.path.join(config.BASE_PATH, ".bridge_uploads"))
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 8)


def add(b, n, raw=A):
    draft(b, n, add_image="data:image/png;base64," + base64.b64encode(raw).decode())
    return retro.items(retro.latest(b.s["id"])["id"])[n]["images"][-1]


def pictured():
    """An allowed card, an answer, an open item and one set aside, each of the last three with a picture."""
    b = ready()
    draft(b, 1, picks=[1], state="answered")
    paths = [add(b, 1), add(b, 2, B), add(b, 3, b"third")]
    draft(b, 3, later_until="next")
    return b, paths


def copies():
    return [d for d in os.listdir(config.UPLOAD_DIR) if not d.startswith("retro-")]


def read(p):
    with open(p, "rb") as f:
        return f.read()


def test_every_picture_goes_once_as_a_copy_that_later_changes_dont_reach(told):  # noqa: F811
    b, paths = pictured()
    v = seen(b)
    assert v["retro"]["pictures"] == {"count": 3, "limit": 8, "ready": True}
    assert [i.get("pictures") for i in v["items"]] == [None, ["ready"], ["ready"], ["ready"]]
    body = named(b)
    got, code = send(body)
    ids = [i["id"] for i in v["items"]]
    assert code == 200 and got["outcome"] == "sent"
    assert got["pictures"] == {"saved": 3, "sent": 3, "items": {k: 1 for k in ids[1:]}}
    msg, = told
    for p in paths:
        with open(p, "wb") as f:
            f.write(b"changed after")
    assert [read(p) for p in msg["images"]] == [A, B, b"third"] and not set(msg["images"]) & set(paths)
    # Where the turn's own attachments are looked for, and the Butler's record of which item had it.
    assert {os.path.dirname(p) for p in msg["images"]} == {os.path.join(config.UPLOAD_DIR, msg["run_job_id"])}
    result = json.loads(butler.tool(b.s, "butler_retro_result", {}))
    assert [i.get("images") for i in result["items"]] == [None, *[[p] for p in msg["images"]]]
    assert dash._via_owns_upload("owner-phone", msg["images"][0]) and not dash._via_owns_upload("run-phone", msg["images"][0])
    assert "/" not in json.dumps(got["pictures"]) and "run" not in got
    assert send(body) == ({**got, "again": True}, 200) and len(told) == len(copies()) == len(b.job.wrote) == 1


def _bytes(p):
    st = os.stat(p)
    with open(p, "r+b") as f:       # the same file, size and time
        f.write(B)
    os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns))


def _swap(p):
    with open(p + ".new", "wb") as f:
        f.write(B)
    os.replace(p + ".new", p)


def _link(p):
    os.rename(p, p + ".real")
    os.symlink(p + ".real", p)


def _dir(p):
    os.remove(p)
    os.mkdir(p)


@pytest.mark.parametrize("before", [True, False])
@pytest.mark.parametrize("off,word", [(_bytes, "changed"), (_swap, "changed"), (os.remove, "gone"), (_link, "gone"),
                                      (_dir, "gone"), (lambda p: os.truncate(p, 3), "changed")])
def test_a_picture_that_isnt_what_was_added_refuses_the_send_whole(off, word, before, told):  # noqa: F811
    """Off before the phone read it, or between that and the send."""
    b, paths = pictured()
    if before:
        off(paths[0])
    v, body = seen(b), named(b)
    assert v["retro"]["pictures"]["ready"] is not before
    if not before:
        off(paths[0])
    item = v["items"][1]["id"]
    for _ in range(2):
        got, code = send(body)
        assert (code, got["code"], got["items"]) == (409, "pictures", [item])
    untouched(b, told)
    assert not copies() and len(b.job.pending) == 1
    v = seen(b)
    assert v["items"][1]["pictures"] == [word] and v["items"][1]["picks"] == [1]
    # Taken off the draft, the rest goes.
    draft(b, 1, remove_image=0)
    assert send(body)[0]["code"] == "changed"
    assert send(named(b))[0]["pictures"]["sent"] == 2 and len(told) == 1


def test_a_lower_limit_refuses_before_anything_goes(told, monkeypatch):  # noqa: F811
    b, paths = pictured()
    body = named(b)
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 2)
    got, code = send(body)
    assert (code, got["code"], len(got["items"])) == (409, "picture_limit", 3) and "at most 2" in got["error"]
    assert seen(b)["retro"]["pictures"] == {"count": 3, "limit": 2, "ready": False}
    monkeypatch.setattr(config, "UPLOAD_MAX_COUNT", 8)
    monkeypatch.setattr(config, "UPLOAD_MAX_MB", 0)
    assert send(body)[0]["code"] == "pictures" and seen(b)["items"][1]["pictures"] == ["big"]
    untouched(b, told)
    assert not copies()
    # Dropping the retro asks nothing of its pictures.
    assert send(body, what="drop")[1] == 200 and all(map(os.path.isfile, paths))


def test_a_picture_with_no_record_or_from_elsewhere_isnt_sent_for(told):  # noqa: F811
    b, paths = pictured()
    other, theirs = pictured()
    old = os.path.join(os.path.dirname(paths[0]), "1-abcdef.png")
    os.rename(paths[0], old)
    outside = os.path.join(config.BASE_PATH, os.path.basename(paths[0]))
    with open(outside, "wb") as f:
        f.write(A)
    for path, word in ((old, "unknown"), (theirs[0], "gone"), (outside, "gone")):
        with closing(store._connect()) as c:
            c.execute("UPDATE retro_items SET images=? WHERE id=?", (json.dumps([path]), seen(b)["items"][1]["id"]))
        assert seen(b)["items"][1]["pictures"] == [word] and send(named(b))[0]["code"] == "pictures"
    untouched(b, told)


def test_a_picture_changed_while_it_is_copied_is_the_copy_that_was_checked(told, monkeypatch):  # noqa: F811
    b, paths = pictured()
    body, real = named(b), retro._submit

    def late(*a):
        for p in paths:
            os.remove(p)
        return real(*a)
    monkeypatch.setattr(retro, "_submit", late)
    assert send(body)[1] == 200 and [read(p) for p in told[0]["images"]] == [A, B, b"third"]


def test_a_card_that_went_refuses_and_leaves_no_copies(told):  # noqa: F811
    b, _ = pictured()
    body = named(b)
    _other_input(b)
    assert send(body)[0]["code"] == "cards" and not copies()
    untouched(b, told)


def test_a_full_disk_is_a_refusal(told, monkeypatch):  # noqa: F811
    b, _ = pictured()
    body = named(b)
    real = retro_pictures._read

    def full(chunk):
        raise OSError(28, "full")
    monkeypatch.setattr(retro_pictures, "_read", lambda bid, p, take: real(bid, p, take and full))
    got, code = send(body)
    assert (code, got["code"]) == (409, "pictures") and "couldn't be copied" in got["error"] and not copies()
    assert state(b) == "ready" and not b.job.wrote and not told


def test_a_message_that_may_not_have_gone_is_uncertain_and_not_sent_again(monkeypatch):
    b, _ = pictured()
    tries = []
    monkeypatch.setattr(queue_manager, "enqueue", lambda *a, **k: tries.append(k) or 1 / 0)
    body = named(b)
    got, code = send(body)
    assert code == 200 and (got["told"], got["outcome"], got["pictures"]["saved"], got["pictures"]["sent"]) == (
        False, "uncertain", 3, None)
    assert send(body) == ({**got, "again": True}, 200) and len(tries) == 1
    assert all(map(os.path.isfile, tries[0]["images"])), "the Butler's record names them"


def test_a_retro_without_pictures_goes_as_before(told):  # noqa: F811
    b = ready()
    assert seen(b)["retro"]["pictures"] == {"count": 0, "limit": 8, "ready": True}
    got, code = send(named(b))
    assert code == 200 and got["outcome"] == "sent" and got["pictures"] == {"saved": 0, "sent": 0, "items": {}}
    assert told[0]["images"] == [] and told[0]["run_job_id"].startswith(got["retro"]), "held to where it was sent"


def test_the_dashboards_own_submit_still_leaves_a_missing_one_out_and_now_says_so(told):  # noqa: F811
    b, paths = pictured()
    os.remove(paths[0])
    got, code = send({"session_id": b.s["id"]}, None, "submit")
    assert code == 200 and told[0]["images"] == paths[1:] and "run_job_id" not in told[0]
    assert got["outcome"] == "incomplete" and got["pictures"]["saved"] == 3 and got["pictures"]["sent"] == 2


def test_an_older_machine_says_nothing_of_pictures_and_takes_no_name_made_here(monkeypatch):
    s, _, _ = away(monkeypatch, {"retro": {"id": "r1", "butler": "far-butler", "state": "ready", "exact": "e" * 64},
                                 "items": [{"id": "i1", "ref": {}, "images": ["/x/1-a.png"]}]})
    got = call("GET", f"/local/butler/retro?session={s['id']}", via="owner-phone")[0]
    assert "pictures" not in got["retro"] and "pictures" not in got["items"][0]
    b = started(board())
    r, its = retro.latest(b.s["id"]), retro.items(retro.latest(b.s["id"])["id"])
    before = json.dumps([[r[k] for k in ("id", "butler", "seq", "scope", "state", "lede")],
                         [{k: x for k, x in i.items() if k != "updated"} for i in its]], sort_keys=True, default=str)
    assert retro.exact_of(r, its) != hashlib.sha256(before.encode()).hexdigest()


def test_a_device_that_may_not_send_isnt_told_of_pictures():
    b, _ = pictured()
    v = seen(b, "work-phone")
    assert "pictures" not in v["retro"] and "exact" not in v["retro"] and state(b) == "ready"
