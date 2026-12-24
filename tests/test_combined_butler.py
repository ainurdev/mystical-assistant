"""Where Butler features meet: a verdict's sender and time on every way into a chat, an edited prompt under a
cancel and a full disk, a recommendation's note beside a limit, one board with all of it, and a card that is
both a paired folder's and a command's. Each feature's own rules are in its own test file.

No CLI runs here: turns, machines and Codex are stand-ins, with dummy logins."""
import time
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (askcmd, butler, butler_locks, butler_overlap, butler_updates, channel, check_waits,
                    node_client, node_peer, node_run, runner, sender, store, tgask, wakes)
from tests.test_butler import _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_butler_follow import _call
from tests.test_butler_recs import NOTE, _no_recs_left, board, item, offered, press, r, save  # noqa: F401 — fixtures
from tests.test_check_cancel import _cancel, _say, q  # noqa: F401 — fixtures
from tests.test_check_waits import _yield, c, far, fresh  # noqa: F401 — fixtures
from tests.test_cmdexplain import SAID, Model, _codex, _job, _sent, boxed, homes, on  # noqa: F401 — fixtures
from tests.test_queue_edit import item as row_of, make, put
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures
from tests.test_wakes import REACH

TEXTS = {"passed": "⧖ Your checks finished. `pytest`: 9 passed.\nFull output: /shop/.mystical/checks-last.log",
         "failed": "⧖ Your checks finished. `pytest`: 2 failed. New failures:\ntests/a.py::one",
         "lost": "⧖ Your checks gave no verdict: `pytest` couldn't run."}


@pytest.fixture
def real(c, q, monkeypatch):  # noqa: F811
    """The task `c` with its real queue and the real channel delivery."""
    monkeypatch.setattr(channel, "_reach", REACH)
    monkeypatch.setattr(runner, "_kept", lambda j: True)
    return SimpleNamespace(c=c, q=q, sid=c.sid, b=c.b)


def _live(real, monkeypatch, sid=None):
    """A turn as runner holds it, its child reading what is written to it."""
    job = runner.Job(f"j{time.time_ns()}", 555, sid or real.sid)
    job.status, job.proc, job._write_stdin = "running", object(), lambda m: True
    store.start_turn(job.store_session_id, job.id, "go", None, sent_by=butler.SENT_BY)
    monkeypatch.setattr(runner, "_jobs", {job.id: job})
    real.q.live[job.id] = job
    return job


# --- a verdict: who and when --------------------------------------------------------------------

@pytest.mark.parametrize("outcome", TEXTS)
@pytest.mark.parametrize("way", ["steered", "queued"])
def test_a_verdict_names_its_outcome_and_time_and_is_never_yours(real, monkeypatch, way, outcome):
    by, t0 = f"mystical:checks-{outcome}", time.time()
    cid = real.c.check()
    if way == "steered":
        job = _live(real, monkeypatch)
        assert check_waits.finish(cid, outcome, TEXTS[outcome])
        ev = job.events[-1]
        assert (ev["type"], ev["sent_by"]) == ("steer", by) and t0 <= ev["said_at"] <= time.time()
        store.append_event(real.sid, job.id, {k: ev[k] for k in ("type", "text", "sent_by", "said_at")})
        assert not check_waits._person_in(job.events)
    else:
        real.q.q.pause(real.sid)
        assert check_waits.finish(cid, outcome, TEXTS[outcome])
        it, = [i for i in real.q.q._q[real.sid]["items"] if i.status == "queued"]
        assert it.sent_by == by and it.created >= t0 and it.refusal("rewrite") == "system"
        real.q.q.resume(real.sid)
        assert real.q.ran[-1].sent_by == by and store.last_turn(real.sid)["sent_by"] == by
    assert wakes.automatic(by) and not wakes.person(by) and not butler.from_user(by, TEXTS[outcome])
    assert not any("Your checks" in x for x in butler_updates.inspect(real.b.s, {"task": "1"})["instructions_latest_first"])
    assert not any("Your checks" in m["text"] for m in _call(real.b, "recall")["human_messages"])
    assert butler.view(real.b.s)["followups"] == {"yours": 0, "agents": 0, "later": 0}


def test_a_verdict_in_a_dismissed_butlers_own_chat_brings_it_not_back_and_your_paste_of_it_does(real, monkeypatch):
    sid = real.b.s["id"]
    _live(real, monkeypatch, sid)
    butler.set_dismissed(store.get_session(sid), True)
    for outcome, text in TEXTS.items():
        assert runner.steer(sid, text, sent_by=f"mystical:checks-{outcome}")
    assert butler.meta(store.get_session(sid)).get("dismissed")
    assert butler.from_user("dashboard", TEXTS["passed"]) and sender.who("dashboard", TEXTS["passed"]) == sender.OWNER


def test_a_verdicts_turn_copied_from_another_machine_keeps_its_sender_and_time_on_this_clock(c, far, monkeypatch):  # noqa: F811
    api, now = node_client.api, time.time() - 7200           # its clock is two hours behind
    monkeypatch.setattr(node_client, "api", lambda *a, **k: {
        "now": now, "turns": [{"id": far.rid + "v", "status": "done", "prompt": TEXTS["passed"], "sent_by": "mystical:checks-passed",
                               "said_at": now - 60}],
        "events": [{"seq": 1, "turn_id": far.rid + "v", "type": "steer", "text": "use Paris", "sent_by": "dashboard",
                    "said_at": now - 30}]} if "/sessions/" in a[2] else api(*a, **k))
    assert node_run.take_checks_turn(c.sid, "arda")
    t = store.last_turn(c.sid)
    assert t["sent_by"] == "mystical:checks-passed"
    with closing(store._connect()) as db:
        said, = db.execute("SELECT said_at FROM turns WHERE id=?", (t["id"],)).fetchone()
        steer, = db.execute("SELECT json_extract(payload,'$.said_at') FROM events WHERE turn_id=? AND type='steer'", (t["id"],)).fetchone()
    assert abs(said - (time.time() - 60)) < 5 and abs(steer - (time.time() - 30)) < 5


# --- a queued prompt: rewritten, cancelled around, unsaved --------------------------------------

def test_new_words_are_yours_and_said_now_and_a_full_disk_puts_all_of_it_back(tmp_path, monkeypatch):
    qu, _ = make(str(tmp_path / "q.json"))
    iid = put(qu, "one", prompt="Viewport: 390px\n\none")
    it = row_of(qu, iid)
    it.created, it.sent_why = 1000.0, "before names"
    was = dict(vars(it))
    assert qu.edit("s", iid, "one", "one") is None and vars(it) == was, "saved as it was: said when it was said"

    def full():
        raise OSError("No space left on device")
    with monkeypatch.context() as m:
        m.setattr(qu, "_save", full)
        assert qu.edit("s", iid, "two", "one") == "unsaved" and vars(it) == was
    t0 = time.time()
    assert qu.edit("s", iid, "two", "one") is None
    assert (it.text, it.sent_by, it.sent_why) == ("two", "dashboard", None) and it.created >= t0


@pytest.mark.parametrize("kw", [{"surface": s} for s in ("goal", "council", "wait", "background")] + [
    {"sent_by": x} for x in ("mystical:checks-lost", "mystical:wait", sender.AGENT_BY, butler.SENT_BY)])
def test_what_the_bridge_queued_cant_become_your_words(kw):
    qu, _ = make()
    iid = put(qu, "theirs", **kw)
    was = dict(vars(row_of(qu, iid)))
    assert qu.edit("s", iid, "mine", "theirs") in ("system", "automatic") and vars(row_of(qu, iid)) == was


def test_a_cancel_takes_the_verdict_and_leaves_the_prompt_you_rewrote_into_one(real):
    cid = real.c.check()
    real.q.q.pause(real.sid)
    mine = _say(real.q, real.sid, "look at the log", "dashboard")
    assert real.q.q.edit(real.sid, mine, TEXTS["failed"] + "\n\nfix this", "look at the log") is None
    check_waits.finish(cid, "failed", TEXTS["failed"])
    assert len(real.q.waiting(real.sid)) == 2
    _cancel(real.c)
    assert real.q.waiting(real.sid) == [TEXTS["failed"] + "\n\nfix this"]


# --- the board with all of it -------------------------------------------------------------------

def test_a_started_note_is_there_once_beside_the_limits(r):  # noqa: F811
    butler_locks.set_limit(r.s["id"], "tests", 2, "at most two suites")
    rec, = offered(r, item(r, "First"))
    save(r, rec["id"], "old words")
    save(r, rec["id"], NOTE, 1)
    for _ in range(2):
        assert press(r, rec["id"])[1] == 200
    t, = board(r)
    prompt = next(x["prompt"] for x in r.runs if x["sid"] == t["session"])
    assert prompt.count(NOTE) == 1 and "old words" not in prompt and prompt.count("Locks set now: tests, 2 at a time") == 1


def test_one_board_says_the_wait_the_limit_the_overlap_and_what_you_owe(c, monkeypatch):  # noqa: F811
    s = c.b.s
    cid, = _yield(c)
    butler_locks.set_limit(s["id"], "tests", 2)
    with closing(store._connect()) as db:
        turn, seq, said = db.execute("SELECT turn_id,seq,json_extract(payload,'$.result') FROM events WHERE session_id=? "
                                     "AND type='result'", (c.sid,)).fetchone()
    _call(c.b, "checkpoint", kind="handoff", source=f"{turn}:{seq}", quote=said, topic="Try the voucher", consequence="It stays off.")
    monkeypatch.setattr(butler_overlap, "text", lambda *a, **k: "⚠ #1 and #2 may overlap: cart.py")
    v = butler.view(s)
    row, = v["tasks"]
    assert row["live"] == "waiting" and row["wait"]["checks"][0]["id"] == cid
    assert v["followups"]["yours"] == 1 and v["locks"]
    said = butler.status_text(s)
    at = [said.index(x) for x in ("Waiting for checks", "may overlap", "Limits:")]
    assert at == sorted(at)


def test_a_paired_device_at_run_reaches_each_features_routes():
    for path in ("butler", "butler/locks", "butler/followups", "butler/overlap", "butler/recs", "butler/updates", "locks/calls"):
        assert node_peer.allowed("run", "GET", path), path
    for path in ("checks/cancel", "locks/answer", "butler/locks", "butler/recs/note", "butler/recs/start",
                 *(f"butler/followup/{x}" for x in ("save", "defer", "resolve", "reopen"))):
        assert node_peer.allowed("run", "POST", path), path
    for path in ("butler/followup/drop", "butler/recs/propose", "butler/overlap", "queue/rewrite"):
        assert not node_peer.allowed("run", "POST", path), path


# --- cards --------------------------------------------------------------------------------------

FOLDER = "looker, on gondor\nFolder: /srv/projects/blu"
TARGET = {"machine": "gondor", "path": "/srv/projects/blu", "how": "explicit"}


def _paired_card(**kw):
    return {"request_id": "r1", "kind": "permission", "tool_name": "spawn_on_node", "summary": "Start looker on gondor in /srv/projects/blu",
            "detail": FOLDER, "target": TARGET, "input": {}, **kw}


def test_a_paired_folder_is_shown_whole_allowed_from_telegram_and_never_explained(on):  # noqa: F811
    m = on.use(Model())
    job = _job(on)
    card = _paired_card()
    job.add_pending(card)
    job.add({"type": "permission", **{k: v for k, v in card.items() if k not in ("kind", "input")}})
    time.sleep(0.1)
    p, = job.snapshot(0)["pending"]
    assert not m.prompts and "explain" not in p and p["target"] == TARGET
    html, _, options, _ = tgask.message("Build", card, "tok", None)
    assert FOLDER in html and options == ["Allow", "Deny"]
    assert askcmd.wants(card) == f"asks: {card['summary']}?", "helpers on a machine, not a command to run"
    long = _paired_card(detail=FOLDER + "x" * tgask.SHOWN)
    assert tgask.message("Build", long, "tok", None)[2] == ["Deny"], "what can't all be seen isn't allowed from here"


@boxed
def test_codex_is_never_asked_to_renew_or_sign_in(tmp_path, monkeypatch, homes):
    """Beside what the sandbox holds it to (test_cmdexplain.py): nothing here asks for it either."""
    _codex(tmp_path, monkeypatch, homes, turn=[{"delta": SAID}])
    sent = _sent(tmp_path)
    assert sent["account/read"] == {"refreshToken": False} and not [x for x in sent if x and x.startswith("account/login")]
