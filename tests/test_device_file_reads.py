"""Whose attachments and whose checkout a paired device may read, at the routes themselves (dashboard/server.py,
_via_owns_upload and _via_reads_chat). Every folder and file is invented and in memory: `seen` has each one that
was asked about on disk, opened or handed to the sync, so a refusal can be shown to come before any of it."""

import contextlib
import io
import json
import os
import time
import uuid
from contextlib import closing
from types import SimpleNamespace
from urllib.parse import parse_qs

import pytest

from bridge import config, node_sync, runner, store
from bridge.dashboard import server as dash
from tests.test_butler_reply_access import CHAT, PEERS, call, job_for, put, w  # noqa: F401 — w is the fixture
from tests.test_butler_reply_access import ask as question

OTHER = CHAT + 1
TOP, UP, BASE = "/invented", "/invented/up", "/invented/base"
SHOP, THEIRS = BASE + "/shop", BASE + "/.worktrees/shop/private-branch"
WORDS = b"PICTURE-BYTES"
NONE = ({"error": "not found"}, 404)
SYNC = ["status", "snapshot", "bundle", "manifest", "patch", "blob"]


@pytest.fixture(autouse=True)
def disk(w, monkeypatch):  # noqa: F811
    d = SimpleNamespace(files={}, links={}, seen=[], opened=[], synced=[], then=lambda: None)
    real = {n: getattr(os.path, n) for n in ("realpath", "isfile", "isdir")}

    def stand_in(name, answer):
        def f(p, *a, **k):
            if not (isinstance(p, str) and p.startswith(TOP)):
                return real[name](p, *a, **k)
            at = os.path.normpath(p)
            if at not in (UP, BASE):            # this machine's own settings, not what was asked for
                d.seen.append(at)
            return answer(at)
        monkeypatch.setattr(os.path, name, f)
    stand_in("realpath", lambda at: d.links.get(at, at))
    stand_in("isfile", lambda at: at in d.files)
    stand_in("isdir", lambda at: at in (SHOP, THEIRS))

    def opened(p, mode="r"):
        d.opened.append(p)
        return io.BytesIO(d.files[p])
    monkeypatch.setattr(dash, "open", opened, raising=False)
    monkeypatch.setattr(config, "UPLOAD_DIR", UP)
    monkeypatch.setattr(config, "BASE_PATH", BASE)
    for name in SYNC:           # `then`: what happens while git or the hashing is at it
        monkeypatch.setattr(node_sync, name, lambda root, *a, _n=name: d.synced.append((_n, root)) or d.then() or (
            b"BLOB" if _n == "blob" else {"root": root}))
    monkeypatch.setattr(node_sync, "part", lambda i, offset: d.synced.append(("part", i)) or d.then() or b"PART")
    return d


def ask(route, via, /, **qs):
    out = []
    h = dash.Handler.__new__(dash.Handler)
    h.headers, h._t0 = ({"X-Mystical-Via-Node": via} if via else {}), None
    h._json = lambda obj, code=200: out.append((json.loads(json.dumps(obj)), code))
    h._send = lambda data, code, ctype, cache="": out.append((data, code))
    h._get_api("/local/" + route, parse_qs("&".join(f"{k}={v}" for k, v in qs.items())))
    (got,) = out
    return got


def chat(owner=CHAT, origin="dashboard", cwd=THEIRS):
    return store.create_session(owner, "/shop", origin=origin, cwd=cwd)["id"]


def picture(disk, sid, live=False):  # noqa: F811
    tid = uuid.uuid4().hex
    if live:
        runner._jobs[tid] = runner.Job(tid, CHAT, sid)  # noqa: SLF001
    else:
        store.start_turn(sid, tid, "look", ["a.png"])
    p = f"{UP}/{tid}/a.png"
    disk.files[p] = WORDS
    return p


def untouched(disk):  # noqa: F811
    return (disk.seen, disk.opened, disk.synced) == ([], [], [])


MAY = [(None, CHAT, "dashboard"), (None, OTHER, "telegram"), ("owner-phone", CHAT, "dashboard"), ("owner-phone", CHAT, "telegram"),
       ("owner-phone", CHAT, "team:x"), ("owner-phone", CHAT, "node:guest-run"), ("guest-run", CHAT, "node:guest-run"),
       ("run-phone", CHAT, "node:run-phone"), ("work-phone", CHAT, "node:work-phone")]
MAY_NOT = [("owner-phone", OTHER, "dashboard"), ("owner-phone", OTHER, "node:owner-phone"), ("guest-run", OTHER, "node:guest-run"),
           ("work-phone", OTHER, "node:work-phone"), ("work-phone", CHAT, "dashboard"), ("guest-admin", CHAT, "dashboard"),
           ("owner-phone", CHAT, "mirror:" + "b" * 32), ("never-paired", CHAT, "node:never-paired")]
GONE = {"removed": lambda w: w.peers([]),  # noqa: F811
        "turned off": lambda w: w.peers([{**p, "network": "off"} for p in PEERS])}


# ── a picture ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("live", [True, False])
@pytest.mark.parametrize("via,owner,origin", MAY)
def test_a_picture_of_a_chat_it_may_read(via, owner, origin, live, disk):
    p = picture(disk, chat(owner, origin), live)
    assert ask("attachment", via, path=p) == (WORDS, 200) and disk.opened == [p]


@pytest.mark.parametrize("live", [True, False])
@pytest.mark.parametrize("via,owner,origin", MAY_NOT)
def test_a_picture_it_may_not_have_is_answered_as_none_before_the_disk_is_asked(via, owner, origin, live, disk):
    p = picture(disk, chat(owner, origin), live)
    for path in (p, os.path.dirname(p) + "/none.png", f"{UP}/{uuid.uuid4().hex}/a.png", TOP + "/elsewhere/a.png",
                 f"{UP}/../elsewhere/a.png", "node:far:" + p, ""):
        assert ask("attachment", via, path=path) == NONE
    assert untouched(disk)


@pytest.mark.parametrize("what", GONE)
@pytest.mark.parametrize("via,origin", [("owner-phone", "dashboard"), ("guest-run", "node:guest-run")])
def test_a_picture_for_a_device_taken_off_since(via, origin, what, w, disk):  # noqa: F811
    p = picture(disk, chat(origin=origin))
    assert ask("attachment", via, path=p)[1] == 200
    disk.seen.clear(), disk.opened.clear()
    GONE[what](w)
    assert ask("attachment", via, path=p) == NONE and untouched(disk)


def test_a_picture_of_a_chat_that_changed_hands_or_went(disk):
    sid, gone = chat(), chat()
    p, q = picture(disk, sid), picture(disk, gone)
    put(sid, "chat_id", OTHER)
    store.delete_session(gone)
    assert ask("attachment", "owner-phone", path=p) == ask("attachment", "owner-phone", path=q) == NONE and untouched(disk)


def test_a_link_counts_by_where_it_leads(disk):
    """CONTINUE HERE links a copy's pictures (team.py), so a link is no refusal by itself."""
    mine, too, theirs = picture(disk, chat()), picture(disk, chat()), picture(disk, chat(OTHER))
    disk.links[mine] = too
    assert ask("attachment", "owner-phone", path=mine) == (WORDS, 200)
    for to in (theirs, TOP + "/elsewhere/a.png"):
        disk.files[to], disk.links[mine] = WORDS, to
        disk.opened.clear()
        assert ask("attachment", "owner-phone", path=mine) == NONE and disk.opened == []


def retro_picture(disk, sid, kind):  # noqa: F811
    """One of a Butler's Retro (retro.upload_owner): on a draft's item, or a copy that a send or its RETRY took."""
    rid, item = uuid.uuid4().hex[:12], uuid.uuid4().hex[:12]
    sent, retried = (rid + uuid.uuid4().hex[12:] for _ in range(2))
    with closing(store._connect()) as c:  # noqa: SLF001
        c.execute("INSERT INTO retros(id,butler,seq,scope,state,result,created,updated) VALUES(?,?,1,'all','open',?,1,1)",
                  (rid, sid, json.dumps({"receipt": {"run": sent, "runs": [retried]}})))
        c.execute("INSERT INTO retro_items(id,retro,ord,section,kind,title,source,updated) VALUES(?,?,1,'a','b','c','d',1)", (item, rid))
        c.commit()
    p = f"{UP}/{ {'draft': 'retro-' + item, 'sent': sent, 'retried': retried}[kind]}/a.png"
    disk.files[p] = WORDS
    return p


KINDS = ["draft", "sent", "retried"]


# Draft only: a picture of a Retro already sent is opened by the later Retro work (retro.upload_owner), which
# isn't in this version. The refusals below hold for every kind.
@pytest.mark.parametrize("kind", ["draft"])
@pytest.mark.parametrize("via,owner,origin", [(None, CHAT, "dashboard"), (None, OTHER, "telegram"), ("owner-phone", CHAT, "dashboard"),
                                              ("owner-phone", CHAT, "team:x"), ("guest-run", CHAT, "node:guest-run")])
def test_a_retros_picture_where_its_butler_may_be_read(via, owner, origin, kind, disk):
    assert ask("attachment", via, path=retro_picture(disk, chat(owner, origin), kind)) == (WORDS, 200)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("via,owner,origin", [("owner-phone", OTHER, "dashboard"), ("guest-run", OTHER, "node:guest-run"),
                                              ("guest-admin", CHAT, "dashboard"), ("work-phone", CHAT, "dashboard")])
def test_a_retros_picture_it_may_not_have(via, owner, origin, kind, disk):
    assert ask("attachment", via, path=retro_picture(disk, chat(owner, origin), kind)) == NONE and untouched(disk)


@pytest.mark.parametrize("what", GONE)
@pytest.mark.parametrize("kind", KINDS)
def test_a_retros_picture_for_a_device_taken_off_since(kind, what, w, disk):  # noqa: F811
    p = retro_picture(disk, chat(), kind)
    GONE[what](w)
    assert ask("attachment", "owner-phone", path=p) == NONE and untouched(disk)


# ── a checkout ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("sub", SYNC)
@pytest.mark.parametrize("via,owner,origin", [c for c in MAY if c[0] not in ("guest-run", "run-phone")])
def test_the_checkout_of_a_chat_it_may_read(via, owner, origin, sub, disk):
    got, code = ask("sync/" + sub, via, project="/shop", session=chat(owner, origin), path="a", base="b")
    assert code == 200 and disk.synced == [(sub, THEIRS)] and (got == b"BLOB" or got["root"] == THEIRS)


@pytest.mark.parametrize("sub", SYNC)
@pytest.mark.parametrize("via,owner,origin", [c for c in MAY_NOT if c[0] not in ("guest-run", "never-paired")])
def test_of_a_chat_it_may_not_read_its_checkout_is_never_named(via, owner, origin, sub, disk):
    """The answer of a chat that isn't there: the project's own checkout, which its level has anyway, or none."""
    sid, none = chat(owner, origin), uuid.uuid4().hex
    for project in ("/shop", ""):
        a, b = (ask("sync/" + sub, via, project=project, session=s, path="a", base="b") for s in (sid, none))
        assert a == b and a[1] == (200 if project else 404) and "private" not in str(a)
    assert {root for _n, root in disk.synced} == {SHOP} and THEIRS not in disk.seen


def test_a_project_without_a_chat_is_read_as_before(disk):
    for via in (None, "owner-phone", "work-phone", "guest-admin"):
        assert ask("sync/status", via, project="/shop") == ({"root": SHOP}, 200)
        assert ask("sync/part", via, id="x") == (b"PART", 200)


@pytest.mark.parametrize("what", GONE)
@pytest.mark.parametrize("sub", [*SYNC, "part"])
def test_a_checkout_for_a_device_taken_off_since(sub, what, w, disk):  # noqa: F811
    sids = [chat(), chat(origin="node:owner-phone")]
    GONE[what](w)
    for sid in sids:
        assert ask("sync/" + sub, "owner-phone", project="/shop", session=sid, path="a", id="x") == NONE
    assert untouched(disk)


LATE = {**{k: lambda w, sid, _f=f: _f(w) for k, f in GONE.items()},
        "left at work": lambda w, sid: w.peers([{**PEERS[0], "level": "work"}]),
        "another owner's": lambda w, sid: put(sid, "chat_id", OTHER), "deleted": lambda w, sid: store.delete_session(sid)}


@pytest.mark.parametrize("sub,what", [(s, x) for s in SYNC for x in LATE] + [("part", x) for x in GONE])
def test_access_that_goes_while_git_is_at_it_gets_nothing_of_it(sub, what, w, disk):  # noqa: F811
    """A snapshot, bundle or manifest takes up to minutes."""
    sid = chat()
    disk.then = lambda: LATE[what](w, sid)
    assert ask("sync/" + sub, "owner-phone", project="/shop", session=sid, path="a", id="x") == NONE and len(disk.synced) == 1


def test_nor_what_git_said_of_it(w, disk, monkeypatch):  # noqa: F811
    def fails(root):
        GONE["removed"](w)
        raise node_sync.SyncError("git add failed: private-branch")
    monkeypatch.setattr(node_sync, "status", fails)
    assert ask("sync/status", "owner-phone", project="/shop", session=chat()) == NONE


@pytest.mark.parametrize("session", ["", "0" * 32])
def test_nor_the_projects_own(session, w, disk):  # noqa: F811
    disk.then = lambda: GONE["removed"](w)
    assert ask("sync/status", "work-phone", project="/shop", session=session) == NONE and disk.synced == [("status", SHOP)]


def test_a_change_that_isnt_its_own_takes_nothing_away(w, disk):  # noqa: F811
    sid, other = chat(), chat()
    disk.then = lambda: (put(other, "chat_id", OTHER), w.peers([PEERS[0]])) and None
    assert ask("sync/status", "owner-phone", project="/shop", session=sid) == ({"root": THEIRS}, 200)
    disk.then = lambda: (put(sid, "chat_id", OTHER), w.peers([])) and None
    assert ask("sync/status", None, project="/shop", session=sid) == ({"root": THEIRS}, 200)


AGAIN = {"paired": 2.0, "invite": "another"}


@pytest.mark.parametrize("sub", [*SYNC, "part"])
def test_a_device_paired_again_meanwhile_gets_it_only_when_it_asks_again(sub, w, disk):  # noqa: F811
    """The same id and the same access, by another grant (node_trust.pair_finish)."""
    sid = chat()
    disk.then = lambda: w.peers([{**PEERS[0], **AGAIN}])
    asked = lambda: ask("sync/" + sub, "owner-phone", project="/shop", session=sid, path="a", id="x")  # noqa: E731
    assert asked() == NONE and len(disk.synced) == 1
    got, code = asked()
    assert code == 200 and got == {"blob": b"BLOB", "part": b"PART"}.get(sub, {"root": THEIRS})


@pytest.mark.parametrize("now", [{"paired": 2.0}, {"invite": "another"}])
def test_either_mark_of_a_pairing_tells_it_from_the_one_before(now, w, disk):  # noqa: F811
    disk.then = lambda: w.peers([{**PEERS[1], **now}])
    assert ask("sync/status", "work-phone", project="/shop") == NONE
    assert ask("sync/status", "work-phone", project="/shop") == ({"root": SHOP}, 200)


def test_the_same_pairing_with_other_access_that_still_has_it(w, disk):  # noqa: F811
    disk.then = lambda: w.peers([{**PEERS[1], "level": "admin", "network": "both", "name": "renamed", "seen": 9.0}])
    assert ask("sync/status", "work-phone", project="/shop") == ({"root": SHOP}, 200)


# ── a picture that went into a running turn: with an answer, a refusal's note or a message ──

SENT = {"answer": ("run/{job}/respond", {"request_id": "q-1", "behavior": "allow", "answers": [{"header": "Env", "labels": ["one"]}]}),
        "note": ("run/{job}/respond", {"request_id": "q-1", "behavior": "deny", "message": "no"}),
        "message": ("run/{job}/steer", {"text": "look"}), "queue": ("queue/steer", {"text": "look"})}
STEER = runner.steer        # inert's stand-in comes later; here it writes to a job without a process
KIND = {"answer": "question_answered", "note": "permission_resolved", "message": "steer", "queue": "steer"}


@pytest.fixture
def saved(disk, monkeypatch):
    def save(folder, images):
        paths = [f"{UP}/{folder}/shot{n}.png" for n, _ in enumerate(images, 1)]
        disk.files.update(dict.fromkeys(paths, WORDS))
        return paths

    def clean(folder):
        disk.cleaned.append(folder)
        for p in [p for p in disk.files if p.startswith(f"{UP}/{folder}/")]:
            del disk.files[p]
    disk.cleaned = []
    monkeypatch.setattr(runner, "steer", STEER)
    monkeypatch.setattr(dash, "_save_images", save)
    monkeypatch.setattr(runner, "_cleanup_uploads", clean)
    return disk


def running(sid, way="answer"):
    card = {"request_id": "q-1", "kind": "permission", "at": 1.0, "tool_name": "Bash", "input": {}} if way == "note" else question()
    job = job_for(sid, card)
    job.proc = SimpleNamespace(stdin=None)
    store.start_turn(sid, job.id, "go", [])
    return job


def send(job, way, via):
    route, body = SENT[way]
    return call("POST", "/local/" + route.format(job=job.id), {**body, "session_id": job.store_session_id, "images": ["x"]}, via)


def listed(events, way):
    (ev,) = [e for e in events if e["type"] == KIND[way]]
    return ev["images"]


def over(job):
    """The turn ended and the machine was restarted: what is left is the store's."""
    runner._drain_journal()  # noqa: SLF001
    runner._jobs.clear()  # noqa: SLF001


@pytest.mark.parametrize("via,origin", [(None, "dashboard"), ("owner-phone", "dashboard"), ("owner-phone", "node:guest-run"),
                                        ("guest-run", "node:guest-run")])
@pytest.mark.parametrize("way", SENT)
def test_what_went_in_is_opened_where_its_chat_lists_it(way, via, origin, saved):
    if (way, via) == ("queue", "guest-run"):
        via = None                      # a guest has no queue; it may read what the owner sent into its chat
    job = running(chat(origin=origin), way)
    assert send(job, way, via)[1] == 200
    reader = "guest-run" if origin == "node:guest-run" and via != "owner-phone" else via
    (p,) = listed(ask(f"run/{job.id}", reader)[0]["events"], way)
    assert p.startswith(f"{UP}/{job.id}/") and ask("attachment", reader, path=p) == (WORDS, 200)
    over(job)
    page = ask(f"sessions/{job.store_session_id}", None if reader == "guest-run" else reader)[0]
    assert listed(page["events"], way) == [p] and ask("attachment", reader, path=p) == (WORDS, 200)


@pytest.mark.parametrize("live", [True, False])
@pytest.mark.parametrize("what", ["not its chat", *GONE, "another owner's", "deleted", "a mirror's"])
def test_what_went_in_is_nobody_elses(what, live, w, saved):  # noqa: F811
    job = running(sid := chat())
    assert send(job, "answer", "owner-phone")[1] == 200
    (p,) = saved.files
    if not live:
        over(job)
    if what in GONE:
        GONE[what](w)
    elif what == "deleted":
        store.delete_session(sid)
    elif what != "not its chat":
        put(sid, *(("chat_id", OTHER) if what == "another owner's" else ("origin", "mirror:" + "b" * 32)))
    saved.seen.clear()
    for via in ("work-phone", "guest-admin", "guest-run") if what == "not its chat" else ("owner-phone",):
        assert ask("attachment", via, path=p) == NONE
    assert untouched(saved)


def planted(sid, path, how):
    """The path on an answered card of a chat the phone may read, by each way that isn't an answer taken here."""
    ev, tid = {"type": "question_answered", "request_id": "q-1", "answers": [], "images": [path]}, uuid.uuid4().hex
    if how == "another machine's":              # node_run and node_mirror file what it sent
        store.start_turn(sid, tid, "go", [])
        store.append_event(sid, tid, ev)
    elif how == "a share or an old transcript":
        store.import_transcript(sid, [{"id": tid, "seq": 0, "prompt": "go", "attachments": [], "status": "done", "started": 1.0,
                                       "model": None}], [{**ev, "turn_id": tid, "seq": 0, "ts": 1.0}])
    else:
        planted(sid, path, "another machine's")
        sid = store.duplicate(sid)["id"]
    return sid


@pytest.mark.parametrize("how", ["another machine's", "a share or an old transcript", "a copy"])
def test_a_card_that_lists_it_is_no_proof(how, saved):
    job = running(chat(OTHER))
    assert send(job, "answer", None)[1] == 200
    (theirs,), loose = saved.files, f"{UP}/{uuid.uuid4().hex}/shot1.png"      # the second: as they were saved before
    saved.files[loose] = WORDS
    for path in (theirs, loose):
        sid = planted(chat(), path, how)
        assert listed(ask(f"sessions/{sid}", "owner-phone")[0]["events"], "answer") == [path]
        saved.seen.clear()
        assert ask("attachment", "owner-phone", path=path) == NONE and untouched(saved)


def test_a_copys_card_opens_it_as_long_as_the_first_chat_may_be_read(saved):
    job = running(sid := chat())
    send(job, "answer", None)
    over(job)
    (p,) = listed(ask(f"sessions/{store.duplicate(sid)['id']}", "owner-phone")[0]["events"], "answer")
    assert ask("attachment", "owner-phone", path=p) == (WORDS, 200)
    put(sid, "chat_id", OTHER)
    assert ask("attachment", "owner-phone", path=p) == NONE


def test_a_path_through_its_own_turn_leads_nowhere_else(saved):
    mine, theirs = running(chat()), running(chat(OTHER))
    send(theirs, "answer", None)
    (p,) = saved.files
    saved.seen.clear()
    rest = p.removeprefix(UP + "/")
    assert ask("attachment", "owner-phone", path=f"{UP}/{mine.id}/../{rest}") == NONE
    assert ask("attachment", "owner-phone", path=f"{UP}/{mine.id}x/{rest}") == NONE and untouched(saved)
    saved.links[f"{UP}/{mine.id}/shot1.png"] = p
    assert ask("attachment", "owner-phone", path=f"{UP}/{mine.id}/shot1.png") == NONE and saved.opened == []


@pytest.mark.parametrize("way", ["answer", "message"])
def test_one_that_isnt_taken_goes_and_leaves_the_turns_others(way, saved, monkeypatch):
    job = running(chat())
    other = f"{UP}/{job.id}/mcp-1.png"
    saved.files[other] = WORDS
    if way == "answer":             # another card than the one that is open
        monkeypatch.setitem(SENT, way, (SENT[way][0], {**SENT[way][1], "reply": "0" * 32}))
    else:
        job.proc = None
    assert send(job, way, "owner-phone")[1] == 409
    (folder,) = saved.cleaned
    assert folder.startswith(job.id + "/") and list(saved.files) == [other]


def test_a_message_when_nothing_runs_has_no_turn_to_go_by(saved):
    job = running(chat())
    job.status = "done"
    assert send(job, "queue", "owner-phone")[1] in (200, 409) and not [p for p in saved.files if job.id in p]


@pytest.mark.parametrize("way,over_", [("answer", False), ("answer", True), ("message", True)])
def test_a_late_one_doesnt_touch_its_turns_folder(way, over_, saved):
    """Its age is that folder's own: runner._prune_uploads."""
    job = running(chat())
    job.pending, job.status = [], "done" if over_ else "running"
    assert send(job, way, "owner-phone")[1] == 409
    (folder,) = saved.cleaned
    assert len(folder) == 32 and folder != job.id and saved.files == {}


@pytest.mark.parametrize("theirs", ["../../../elsewhere", "c" * 32])
def test_a_turn_followed_from_another_machine_names_no_folder(theirs, saved):
    """node_run.adopt: its id is what that machine says it is."""
    job = running(chat())
    del runner._jobs[job.id]  # noqa: SLF001
    job.id = job.remote_job = theirs
    runner._jobs[theirs] = job  # noqa: SLF001
    if not store.turn_session(theirs):
        store.start_turn(job.store_session_id, theirs, "go", [])
    put(store.turn_session(theirs), "chat_id", CHAT)
    job.store_session_id = store.turn_session(theirs)
    assert send(job, "answer", None)[1] == 200
    (p,) = saved.files
    folder = p.removeprefix(UP + "/").split("/")
    assert len(folder) == 2 and len(folder[0]) == 32 and folder[0] != theirs


@pytest.mark.parametrize("what", ["no turn", "another chat's"])
def test_a_turn_that_isnt_on_record_as_this_chats_names_none_either(what, saved):
    job = job_for(chat(), question())
    if what == "another chat's":
        store.start_turn(chat(), job.id, "go", [])
    assert send(job, "answer", None)[1] == 200
    (p,) = saved.files
    assert job.id not in p and ask("attachment", "owner-phone", path=p) == NONE


@pytest.mark.parametrize("error", [ValueError, OSError])
@pytest.mark.parametrize("way", ["answer", "message", "queue"])
def test_half_a_save_leaves_nothing(way, error, saved, monkeypatch):
    job = running(chat())
    other = f"{UP}/{job.id}/mcp-1.png"
    saved.files[other] = WORDS

    def fails(folder, images):
        saved.files[f"{UP}/{folder}/shot1.png"] = WORDS
        raise error("the second one")
    monkeypatch.setattr(dash, "_save_images", fails)
    if error is ValueError:
        assert send(job, way, "owner-phone")[1] == 413
    else:
        with pytest.raises(OSError):
            send(job, way, "owner-phone")
    assert list(saved.files) == [other] and not listed_any(job)


def listed_any(job):
    return [e for e in job.events if e.get("images")]


def test_what_no_card_will_list_is_not_put_with_the_turns(saved, monkeypatch):
    """An Allow keeps no pictures on its event."""
    job = running(chat(), "note")
    monkeypatch.setitem(SENT, "note", (SENT["note"][0], {"request_id": "q-1", "behavior": "allow"}))
    assert send(job, "note", "owner-phone")[1] == 200 and not listed_any(job)
    (p,) = saved.files
    assert job.id not in p and ask("attachment", "owner-phone", path=p) == NONE


def test_they_go_with_their_turn_when_its_folder_is_old(saved, monkeypatch):
    old, new = running(chat()), running(chat())
    paths = {j.id: listed((send(j, "answer", None), j.events)[1], "answer")[0] for j in (old, new)}
    age = {old.id: time.time() - (config.UPLOAD_KEEP_DAYS + 1) * 86400, new.id: time.time()}
    entries = [SimpleNamespace(name=n, path=f"{UP}/{n}", is_dir=lambda: True, stat=lambda at=at: SimpleNamespace(st_mtime=at))
               for n, at in age.items()]
    scan, gone = os.scandir, []
    monkeypatch.setattr(os, "scandir", lambda p=".": contextlib.nullcontext(entries) if p == UP else scan(p))
    monkeypatch.setattr(runner.shutil, "rmtree", lambda p, **k: gone.append(p))
    runner._prune_uploads()  # noqa: SLF001
    assert gone == [f"{UP}/{old.id}"] and paths[old.id].startswith(gone[0] + "/") and not paths[new.id].startswith(gone[0] + "/")
