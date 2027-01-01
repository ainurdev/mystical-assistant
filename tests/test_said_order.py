"""Which of your messages came last goes by when you said them, not by when they ran.

"Dublin" waits in the queue, "no, Paris" goes into the running turn, then Dublin's turn starts: it
ran last and was said first. These go through the real queue, turn start and steer."""
import sqlite3
import time
import uuid
from contextlib import closing
from types import SimpleNamespace

import pytest

from bridge import (butler, butler_continuity, butler_updates, channel, config, node_client, node_mirror, node_run, queue_manager,
                    retro_review, runner, sender, state, store)
from tests.test_butler import CHAT, _no_tasks_left, b  # noqa: F401 — fixtures
from tests.test_butler_dismiss import _dash
from tests.test_butler_follow import _call
from tests.test_sender import FAILED, asked, report  # noqa: F401 — fixtures
from tests.test_spinoffs import runs, world  # noqa: F401 — fixtures

START = runner.start_streaming_job      # the fixtures put a fake in its place
KW = dict(images=[], model=None, effort=None, permission_mode=None, width=None, sel=[], surface="dashboard",
          chat_id=CHAT, project=config.BASE_PATH)


@pytest.fixture
def line(asked, monkeypatch, tmp_path):  # noqa: F811
    """A task whose first turn is running, its queue real and saved to a file. Only the CLI is missing."""
    from bridge import titler
    b, sid = asked, asked.sid
    monkeypatch.setattr(titler, "kick", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_run_streaming", lambda *a, **k: None)
    monkeypatch.setattr(runner, "_jobs", {})
    monkeypatch.setattr(runner, "start_streaming_job", START)
    monkeypatch.setattr(runner.Job, "_write_stdin", lambda self, obj: True)
    path = str(tmp_path / "queue.json")

    def load():
        b.q = queue_manager.PreviewQueue(queue_manager._default_run_fn, steer_fn=queue_manager._default_steer,
                                         persist_path=path)
        monkeypatch.setattr(queue_manager, "_instance", b.q)

    def queue(text, by="dashboard"):
        time.sleep(0.01)
        item = b.q.enqueue(sid, text=text, prompt=text, sent_by=by, **KW)
        if (job := runner.live_job(sid)) is not None:
            job.proc = SimpleNamespace(poll=lambda: 0)
        return item

    def end():
        """The running turn ends, and the queue starts the next one."""
        time.sleep(0.01)
        job = runner.live_job(sid)
        store_events(b)
        job.status = "done"
        state.release_run(sid)
        b.q.notify_job_done(sid, job.id, "done", "", 0, 1)
        if (job := runner.live_job(sid)) is not None:
            job.proc = SimpleNamespace(poll=lambda: 0)

    def steer(text):
        time.sleep(0.01)
        assert _dash("_queue", "steer", CHAT, {"text": text, "session_id": sid}) == 200

    b.load, b.queue, b.end, b.steer = load, queue, end, steer
    load()
    # As a Butler starts its task (butler._start). In the queue such a row needs the attempt that tell() writes on it.
    runner.start_streaming_job(CHAT, "Build it", [], project=config.BASE_PATH, session_id=sid, sent_by=butler.SENT_BY)
    runner.live_job(sid).proc = SimpleNamespace(poll=lambda: 0)
    yield b
    state.release_run(sid)


def store_events(b):
    """The journal thread's work, now."""
    done = []
    runner._ensure_journal_thread()
    runner.journal_then(lambda: done.append(1))
    end = time.time() + 5
    while not done and time.time() < end:
        time.sleep(0.005)
    assert done


def heard(b):
    store_events(b)
    return _call(b, "recall")["human_messages"]


def source(b, text):
    return next(m["source"] for m in heard(b) if m["text"] == text)


def said_first(b, how):
    """Dublin is said first and reaches the agent last."""
    item = b.queue("Dublin")
    b.steer("Paris")
    if how == "steered":
        time.sleep(0.01)
        assert b.q.steer(b.sid, item) == (True, "steered")
        return
    if how == "restored":
        store_events(b)
        b.load()
        runner._jobs.clear()
        state.release_run(b.sid)
        b.q._q[b.sid]["items"] = [it for it in b.q._q[b.sid]["items"] if it.id == item]    # the cut turn's is recovery's
        b.q.kick()
        return
    b.end()


# --- the case itself ---------------------------------------------------------------------------

@pytest.mark.parametrize("reports", [False, True], ids=["", "reports between"])
@pytest.mark.parametrize("how", ["started later", "steered", "restored"])
def test_an_answer_that_waited_does_not_outrank_a_correction_said_after_it(line, how, reports):
    b = line
    if reports:
        chat, real = store.get_session(b.sid), b.steer

        def steer(text):
            channel._reach(chat, chat, report(FAILED), sender.CHECKS_BY)
            real(text)
            channel._reach(chat, chat, report(FAILED), sender.CHECKS_BY)
        b.steer = steer
    said_first(b, how)
    assert [m["text"] for m in heard(b)] == ["Paris", "Dublin"]
    brief = butler_continuity.briefing(b.s, {})["recent_owner_messages"]
    assert [m["excerpt"] for m in brief] == ["Paris", "Dublin"] and "order_unknown" not in str(brief)
    assert butler_updates.inspect(b.s, {"task": "1"})["instructions_latest_first"][:2] == ["Paris", "Dublin"]
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(source(b, "Dublin"))
    b.answer(source(b, "Paris"), "Paris")
    human = [text for _, _, role, text in retro_review._history(b.s, 0, time.time() + 1) if role == "human"]
    assert human == ["Dublin", "Paris"]
    # What ran when is untouched.
    turns = store.turns_of(b.sid)
    if how == "steered":
        steers = [e["text"] for e in store.events_of_turn(b.sid, turns[0]["id"]) if e["type"] == "steer"]
        assert [t for t in steers if not t.startswith("⧖")] == ["Paris", "Dublin"]
    else:
        ran = store.transcript(b.sid)
        paris = next(e for e in ran["events"] if e.get("text") == "Paris")
        dublin = next(t for t in ran["turns"] if t["prompt"] == "Dublin")
        assert dublin["said_at"] < paris["at"] < dublin["started"]


@pytest.mark.parametrize("how", ["started later", "steered"])
def test_a_correction_that_waited_still_wins(line, how):
    b = line
    b.steer("Dublin")
    item = b.queue("Paris")
    if how == "steered":
        assert b.q.steer(b.sid, item)[0]
    else:
        b.end()
    assert [m["text"] for m in heard(b)] == ["Paris", "Dublin"]
    b.answer(source(b, "Paris"), "Paris")
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(source(b, "Dublin"))


def test_moving_an_item_up_changes_no_order_and_rewriting_it_does(line):
    b = line
    b.queue("Dublin")
    paris = b.queue("Paris")
    b.q.bump(b.sid, paris)
    b.end()
    b.end()
    assert [m["text"] for m in heard(b)] == ["Paris", "Dublin"]
    kept = b.queue("Oslo")
    b.steer("Rome")
    assert b.q.edit(b.sid, kept, "Oslo", "Oslo") is None           # opened and saved as it was
    b.end()
    assert heard(b)[0]["text"] == "Rome"
    item = b.queue("Bern")
    b.steer("Kyiv")
    time.sleep(0.01)
    assert b.q.edit(b.sid, item, "Wien", "Bern") is None
    b.end()
    assert [m["text"] for m in heard(b)][:2] == ["Wien", "Kyiv"]


# --- when nobody knows ------------------------------------------------------------------------------

def test_a_row_without_its_time_is_never_shown_to_be_the_last_word(line):
    b = line
    said_first(b, "started later")
    dublin, paris = source(b, "Dublin"), source(b, "Paris")
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET said_at=NULL WHERE id=?", (dublin,))
        c.commit()
    assert [(m["text"], m.get("order_unknown")) for m in heard(b)] == [("Dublin", True), ("Paris", None)]
    assert butler_continuity.briefing(b.s, {})["recent_owner_messages"][0]["order_unknown"]
    with pytest.raises(butler.Refused, match="Nobody recorded"):
        b.answer(dublin)
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(paris, "Paris")
    fact = _call(b, "remember", source=paris, topic="region", kind="decision", quote="Paris")
    with pytest.raises(butler.Refused, match="Nobody recorded"):
        _call(b, "remember", source=dublin, topic="region", kind="decision", quote="Dublin", replaces=fact["id"])
    b.steer("Dublin.")          # said again, it settles it
    b.answer(source(b, "Dublin."))


def test_an_old_reply_alone_in_its_task_still_answers(line):
    b = line
    b.queue("Dublin")
    b.end()
    with closing(store._connect()) as c:
        c.execute("UPDATE turns SET said_at=NULL WHERE session_id=?", (b.sid,))
        c.commit()
    b.answer(source(b, "Dublin"))


def test_a_go_ahead_that_waited_since_before_the_offer_is_no_go_ahead(line):
    from bridge import butler_memory
    b = line
    b.queue("Dublin")
    offered = time.time()
    b.end()
    with closing(store._connect()) as c:
        word = next(butler_memory.sources(c, b.s["id"], query="dublin"))
        assert word["at"] < offered < c.execute("SELECT started FROM turns WHERE id=?", (word["turn"],)).fetchone()[0]


def test_the_column_is_added_to_an_older_database_and_left_empty(tmp_path, monkeypatch):
    path = str(tmp_path / "old.db")
    monkeypatch.setattr(config, "BRIDGE_DB", path)
    store.init()
    with closing(sqlite3.connect(path)) as c:
        c.execute("ALTER TABLE turns DROP COLUMN said_at")
        c.execute("INSERT INTO turns(id,session_id,seq,prompt,status,started) VALUES('old','s',0,'hi','done',5)")
        c.commit()
    store.init()
    store.init()
    with closing(sqlite3.connect(path)) as c:
        assert c.execute("SELECT said_at,started FROM turns").fetchall() == [(None, 5.0)]
        # The code from before this still writes to it.
        c.execute("INSERT INTO turns(id,session_id,seq,prompt,status,started) VALUES('back','s',1,'hi','done',6)")


# --- paired machines -----------------------------------------------------------------------------------

def test_a_forwarded_prompt_and_steer_carry_their_age(monkeypatch):
    sent = []
    monkeypatch.setattr(node_client, "api", lambda node, m, path, body=None, **k: sent.append(body) or {"job_id": "r"})
    job = node_run._job_class()("j" + uuid.uuid4().hex, CHAT, "s", node="arda")
    job.remote_job, job.status, job.said_at = "r", "running", time.time() - 90
    node_run._post_run(job, {"prompt": "Dublin"})
    said = time.time() - 60
    assert job.steer("Dublin", said_at=said) and job.steer("Paris") and job.steer("Rome", said_at=None)
    assert [round(x["said_ago"]) if "said_ago" in x else None for x in sent] == [90, 60, 0, None]
    # Back from there: ours keep this clock's time, one typed there is moved onto it.
    back = [node_run._mirror(job, {"type": "steer", "text": t, "said_at": 5.0}, their_now=15.0).get("said_at")
            for t in ("Dublin", "Rome", "typed there")]
    assert back[0] == said and back[1] is None and abs(time.time() - 10 - back[2]) < 2
    assert "said_at" not in node_run._mirror(job, {"type": "steer", "text": "x", "said_at": 5.0}), "no clock to read it by"


def test_a_machine_takes_the_age_only_from_a_paired_one_and_guesses_nothing(line, monkeypatch):
    from bridge.dashboard import server as dash
    b, got = line, []
    monkeypatch.setattr(dash, "_via_granted", lambda via, sub: True)
    monkeypatch.setattr(dash, "_via_owns", lambda via, s: True)
    monkeypatch.setattr(runner, "get_job", lambda jid: SimpleNamespace(
        id="j", store_session_id=b.sid, status="running", snapshot=lambda cursor=0: {}))
    monkeypatch.setattr(runner, "steer", lambda sid, text, paths=None, **k: got.append(k.get("said_at", "now")) or True)
    for age in (90, None, "90", -5, float("nan"), True):
        _dash("_steer_job", "j", {"text": "x", **({} if age is None else {"said_ago": age})}, via="gondor")
    _dash("_queue", "steer", CHAT, {"text": "x", "session_id": b.sid, "said_ago": 90})
    assert abs(time.time() - 90 - got[0]) < 2 and got[1:] == [None] * 5 + ["now"]
    got.clear()
    monkeypatch.setattr(dash.relevance, "gate", lambda *a, **k: None)
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: got.append(k.get("said_at", "now")))
    for body, via in (({"said_ago": 90}, "gondor"), ({}, "gondor"), ({"said_ago": 90}, None)):
        _dash("_run", CHAT, {"prompt": "x", "session_id": b.sid, **body}, via=via)
    assert abs(time.time() - 90 - got[0]) < 2 and got[1:] == [None, "now"]


@pytest.mark.parametrize("skew", [-86400, 0, 86400], ids=["slow", "same", "fast"])
def test_a_mirrored_chat_keeps_the_order_whatever_that_clock_says(asked, monkeypatch, skew):  # noqa: F811
    b, sid, there = asked, asked.sid, time.time() + skew
    with closing(store._connect()) as c:
        c.execute("UPDATE sessions SET origin='mirror:arda' WHERE id=?", (sid,))
        c.commit()
    store.set_node(sid, {"node": "arda", "remote": {"arda": sid}, "mirror": {"node": "arda", "cursor": 0}})
    first, second = uuid.uuid4().hex, uuid.uuid4().hex
    turn = {"status": "done", "sent_by": "dashboard"}
    turns = [{**turn, "id": first, "prompt": "Build", "started": there - 90, "said_at": there - 90},
             {**turn, "id": second, "prompt": "Dublin", "started": there - 20, "said_at": there - 60}]
    events = [{"seq": 0, "turn_id": first, "type": "steer", "text": "Paris", "sent_by": "dashboard",
               "said_at": there - 40, "at": there - 40}]
    page = {"turns": turns, "events": events, "next_cursor": 1, "now": there}
    monkeypatch.setattr(node_client, "api", lambda *a, **k: page)
    assert node_mirror.sync(store.get_session(sid), force=True) == 1
    assert [m["text"] for m in _call(b, "recall")["human_messages"]] == ["Paris", "Dublin", "Build"]
    with pytest.raises(butler.Refused, match="newer message"):
        b.answer(second)
    b.answer(f"{first}:0", "Paris")
    # A machine that gives no clock leaves the time out, and out it stays.
    third = {**turn, "id": uuid.uuid4().hex, "prompt": "Dublin", "started": there, "said_at": there}
    page.update(turns=[*turns, third], events=[], now=None)
    node_mirror.sync(store.get_session(sid), force=True)
    assert store.transcript(sid)["turns"][-1]["said_at"] is None
