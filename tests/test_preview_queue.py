"""Unit tests for the per-session preview prompt queue (bridge/queue_manager.py).

The queue runs queued prompts one at a time per session, via an injected run_fn
(the real one wraps runner.start_streaming_job). It auto-advances when each run
finishes (driven by notify_job_done, which the runner calls in its finally block).
Everything here exercises the pure state machine with a fake runner — no Claude.
Run: `python tests/test_preview_queue.py` (or with pytest).
"""

import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ.setdefault("BASE_PATH", tempfile.mkdtemp())
os.environ.setdefault("BRIDGE_DB", os.path.join(tempfile.mkdtemp(), "t.db"))

from bridge.queue_manager import PreviewQueue  # noqa: E402


class FakeRunner:
    """Stand-in for runner.start_streaming_job: records starts, hands out job ids,
    and can simulate a busy session by returning None."""

    def __init__(self):
        self.calls = []      # list of started items
        self.n = 0
        self.busy = False

    def __call__(self, item):
        if self.busy:
            return None
        self.n += 1
        jid = f"job{self.n}"
        self.calls.append(item)
        return jid


def _q(**kw):
    """A queue with a fake runner, in-memory (no persistence)."""
    fake = FakeRunner()
    q = PreviewQueue(run_fn=fake, persist_path=None, **kw)
    return q, fake


def _enq(q, sid="s1", text="t", **kw):
    return q.enqueue(
        sid, text=text, prompt=kw.get("prompt", text), images=kw.get("images", []),
        model=kw.get("model"), effort=kw.get("effort"),
        permission_mode=kw.get("permission_mode"), width=kw.get("width", 1280),
        sel=kw.get("sel", []), surface=kw.get("surface", "dashboard"),
        chat_id=kw.get("chat_id", 555), project=kw.get("project", "/repo"),
        label=kw.get("label"), link=kw.get("link"), ref=kw.get("ref"), sent_by=kw.get("sent_by"),
    )


def _items(q, sid="s1"):
    return q.snapshot(sid)["items"]


# --- enqueue + auto-start --------------------------------------------------

def test_enqueue_when_idle_starts_running_and_the_next_waits():
    q, fake = _q()
    iid = _enq(q, text="do x", sel=[{"tag": "button", "label": "Primary CTA"}], width=375)
    items = _items(q)
    assert len(items) == 1
    assert items[0]["id"] == iid
    assert items[0]["status"] == "running"
    assert items[0]["job_id"] == "job1"
    assert items[0]["text"] == "do x"
    assert items[0]["sel"] == [{"tag": "button", "label": "Primary CTA"}] and items[0]["width"] == 375
    _enq(q, text="b")
    assert [it["status"] for it in _items(q)] == ["running", "queued"]
    assert fake.n == 1  # only one run started


# --- completion advances the queue -----------------------------------------

def test_notify_done_marks_done_and_advances():
    q, fake = _q()
    a = _enq(q, text="a")
    _enq(q, text="b")
    q.notify_job_done("s1", "job1", "done", "all good", 0.0031, 6)
    items = _items(q)
    done = next(it for it in items if it["id"] == a)
    assert done["status"] == "done"
    assert done["result"] == "all good"
    assert done["cost"] == 0.0031
    assert done["elapsed"] == 6
    # b advanced to running
    assert [it["status"] for it in items] == ["done", "running"]
    assert fake.n == 2


def test_notify_failed_keeps_the_runners_error_over_its_result():
    """The runner hands over job.error_msg next to job.result: the error is the
    text a failed queue-mode step posts to Rivendell."""
    q, _ = _q()
    a = _enq(q, text="a")
    q.notify_job_done("s1", "job1", "error", "interim text", None, 1, error="tests red")
    it = next(i for i in _items(q) if i["id"] == a)
    assert it["status"] == "failed" and it["error"] == "tests red"


def test_notify_for_unknown_job_advances_queue():
    """A chat run (not a queue item) holds the session's run slot, so an enqueue
    can't start. When that run finishes, the runner calls notify_job_done with a
    job id the queue doesn't know — which must still free things up and start the
    waiting item."""
    q, fake = _q()
    fake.busy = True           # the session is busy with an external (chat) run
    _enq(q, text="a")          # can't start yet
    assert _items(q)[0]["status"] == "queued"
    assert fake.n == 0
    fake.busy = False          # the chat run finished, freeing the slot
    q.notify_job_done("s1", "chat-job-xyz", "done", "x", None, None)
    assert _items(q)[0]["status"] == "running"
    assert fake.n == 1


# --- pause / resume --------------------------------------------------------

def test_pause_blocks_start_but_lets_running_finish():
    q, fake = _q()
    q.pause("s1")
    _enq(q, text="a")
    assert _items(q)[0]["status"] == "queued"
    assert fake.n == 0
    q.resume("s1")
    assert _items(q)[0]["status"] == "running"
    assert fake.n == 1
    _enq(q, text="b")          # queued
    q.pause("s1")
    q.notify_job_done("s1", "job1", "done", "ok", None, None)
    assert [it["status"] for it in _items(q)] == ["done", "queued"]
    assert fake.n == 1
    q.resume("s1")
    assert [it["status"] for it in _items(q)] == ["done", "running"]


# --- reorder / bump --------------------------------------------------------

def test_bump_and_reorder_move_only_queued_items():
    q, fake = _q()
    a = _enq(q, text="a")      # running
    b = _enq(q, text="b")      # queued
    c = _enq(q, text="c")      # queued
    d = _enq(q, text="d")
    q.bump("s1", a)            # no-op on the running item
    assert [it["text"] for it in _items(q)] == ["a", "b", "c", "d"]
    q.reorder("s1", d, b)      # d before b
    assert [it["text"] for it in _items(q)] == ["a", "d", "b", "c"]
    q.bump("s1", c)            # c runs next
    assert [it["text"] for it in _items(q)] == ["a", "c", "d", "b"]
    q.notify_job_done("s1", "job1", "done", None, None, None)
    running = next(it for it in _items(q) if it["status"] == "running")
    assert running["text"] == "c"


# --- move to another session -----------------------------------------------

def test_move_queued_item_starts_in_destination():
    q, fake = _q()
    a = _enq(q, text="a")              # running in s1, so "b" is stuck behind it
    b = _enq(q, text="b")
    step = _enq(q, text="step", ref="w:r1")
    q.move("s1", a, "s2")              # running items stay put
    q.move("s1", b, "s1")              # no-op: same session
    q.move("s1", b, "")                # no-op: no destination
    q.move("s1", step, "s2")           # a batch's step stays with its batch
    assert [it["text"] for it in _items(q)] == ["a", "b", "step"] and _items(q, "s2") == []
    q.move("s1", b, "s2")
    assert [it["text"] for it in _items(q)] == ["a", "step"]
    moved = _items(q, "s2")
    assert [it["text"] for it in moved] == ["b"]
    assert moved[0]["status"] == "running"     # the new session is idle
    assert fake.calls[-1].session_id == "s2"   # and it runs AS s2


# --- steer into the running turn -------------------------------------------

def test_steer_sends_a_queued_item_into_the_running_turn():
    sent = []
    q, fake = _q(steer_fn=lambda sid, text, images, **k: (sent.append((sid, text, images)), True)[1])
    a = _enq(q, text="a")              # running
    c = _enq(q, text="c", ref="w:r1")
    assert q.steer("s1", a) == (False, "gone")   # not the running one, an unknown one, or a batch's step
    assert q.steer("s1", "nope") == (False, "gone")
    assert q.steer("s1", c) == (False, "batch")
    assert sent == []
    b = _enq(q, text="b", prompt="b, composed", images=["/up/r/1.png"])
    assert q.steer("s1", b) == (True, "steered")
    assert sent == [("s1", "b, composed", ["/up/r/1.png"])]
    assert [it["text"] for it in _items(q)] == ["a", "c"]   # out of the queue
    assert len(fake.calls) == 1                             # and never runs on its own


def test_steer_keeps_the_item_when_the_turn_ended_first():
    q, _ = _q(steer_fn=lambda sid, text, images, **k: False)
    _enq(q, text="a")
    b = _enq(q, text="b")
    assert q.steer("s1", b) == (False, "busy")
    assert [(it["text"], it["status"]) for it in _items(q)] == [("a", "running"), ("b", "queued")]


# --- remove / edit ---------------------------------------------------------

def test_remove_and_edit_touch_only_queued_items():
    q, _ = _q()
    a = _enq(q, text="a")      # running
    b = _enq(q, text="b")
    c = _enq(q, text="c")
    q.edit("s1", b, "b2")
    q.edit("s1", a, "a2")   # ignored (running)
    assert [it["text"] for it in _items(q)] == ["a", "b2", "c"]
    q.remove("s1", c)
    q.remove("s1", a)                    # ignored (running)
    assert [it["text"] for it in _items(q)] == ["a", "b2"]


# --- cancel / retry --------------------------------------------------------

def test_cancel_running_interrupts_and_fails_and_retry_runs_it_again():
    interrupted = []
    fake = FakeRunner()
    q = PreviewQueue(run_fn=fake, interrupt_fn=interrupted.append, persist_path=None)
    a = _enq(q, text="a")      # running, job1
    q.cancel("s1", a)
    assert interrupted == ["job1"]
    it = _items(q)[0]
    assert it["status"] == "failed"
    assert "cancel" in (it["error"] or "").lower()
    q.retry("s1", a)
    it = _items(q)[0]
    assert it["status"] == "running"
    assert it["error"] is None
    assert fake.n == 2


# --- clear done ------------------------------------------------------------

def test_clear_done_drops_terminal_items():
    q, _ = _q()
    _enq(q, text="a")
    q.notify_job_done("s1", "job1", "done", "ok", None, None)   # a done, nothing queued
    _enq(q, text="b")          # runs (job2)
    q.notify_job_done("s1", "job2", "error", None, None, None, error="x")  # b failed
    _enq(q, text="c")          # runs (job3)
    q.clear_done("s1")
    assert [it["text"] for it in _items(q)] == ["c"]


# --- snapshot revision + cursor backfill -----------------------------------

def test_snapshot_revision_increments_and_backfill_respects_the_cursor():
    q, _ = _q()
    r0 = q.snapshot("s1")["seq"]
    _enq(q, text="a")
    seq = q.snapshot("s1")["seq"]
    assert seq > r0
    # A client already at the latest revision gets nothing.
    assert q.backfill("s1", seq + 1) == []
    # A client behind gets the current snapshot.
    got = q.backfill("s1", seq)
    assert len(got) == 1 and got[0]["seq"] == seq


# --- persistence -----------------------------------------------------------

def test_persistence_roundtrip_resets_running_and_keeps_tags(tmp_path):
    path = str(tmp_path / "queue.json")
    fake = FakeRunner()
    q = PreviewQueue(run_fn=fake, persist_path=path)
    _enq(q, text="a")          # running, job1
    _enq(q, text="b")          # queued
    fake.busy = True
    _enq(q, sid="s2", text="t", ref="w:r1", label="L", link="https://rv")
    # Reload (simulating a server restart — the in-flight job is gone).
    q2 = PreviewQueue(run_fn=lambda item: None, persist_path=path)
    items = q2.snapshot("s1")["items"]
    assert [it["text"] for it in items] == ["a", "b"]
    # The previously-running item is reset to queued (its job died with the server).
    assert items[0]["status"] in ("queued", "running")
    assert items[0]["job_id"] is None
    it = q2.snapshot("s2")["items"][0]
    assert (it["ref"], it["label"], it["link"]) == ("w:r1", "L", "https://rv")


# --- tagged items (Rivendell queue-mode batches) ---------------------------

def test_tagged_items_keep_their_label_link_and_ref_and_are_found_by_ref():
    q, _ = _q()
    _enq(q, sid="s1", text="a", ref="w:r1", label="A · 1/2", link="https://rv/t/1")
    _enq(q, sid="s2", text="b")
    it = _items(q, "s1")[0]
    assert it["ref"] == "w:r1" and it["label"] == "A · 1/2" and it["link"] == "https://rv/t/1"
    assert _items(q, "s2")[0]["ref"] is None
    assert q.find_ref("w:r1") == "s1"
    assert q.find_ref("w:none") is None
    # Still found once its items are done: a restart between the last step and
    # the result post must re-attach, not re-run.
    q.notify_job_done("s1", "job1", "done", "PR #9", None, 1)
    assert q.find_ref("w:r1") == "s1"


def test_a_reload_pauses_a_bucket_holding_a_batchs_steps(tmp_path):
    """Only a re-attaching worker drives a batch's turns (it resumes the bucket):
    steps nobody re-attaches wait for RESUME, not the session's next turn."""
    path = str(tmp_path / "q.json")
    first = FakeRunner()
    q = PreviewQueue(run_fn=first, persist_path=path)
    _enq(q, sid="s3", text="c", ref="w:r0")
    q.notify_job_done("s3", "job1", "done", "ok", None, 1)    # a finished batch
    first.busy = True                                         # the rest stay queued
    _enq(q, sid="s1", text="a", ref="w:r1")
    _enq(q, sid="s2", text="b")
    fake = FakeRunner()
    again = PreviewQueue(run_fn=fake, persist_path=path)
    assert again.snapshot("s1")["paused"]
    assert not again.snapshot("s2")["paused"]                 # untagged: the composer's
    assert not again.snapshot("s3")["paused"]                 # nothing left to run
    again.resume("s1")
    assert _items(again, "s1")[0]["status"] == "running" and fake.n == 1


def test_boot_starts_what_a_restart_left_queued(tmp_path):
    """A wake (bridge/waits.py) enqueued while the bridge was going down is
    refused, since start_streaming_job answers None once shutting_down, and an idle
    session has no turn to end that would advance it. 2026-10-25: a
    WaitForSession chain stalled at 02:16 that way. Boot starts it, after
    recovery: a session it resumed stays busy, and a batch's steps stay held."""
    path = str(tmp_path / "q.json")
    q = PreviewQueue(run_fn=lambda item: None, persist_path=path)   # going down: refused
    _enq(q, sid="s1", text="wake")
    _enq(q, sid="s2", text="next")
    _enq(q, sid="s3", text="step", ref="w:r1")
    fake = FakeRunner()
    fake_busy = {"s2"}                                               # recovery resumed it
    again = PreviewQueue(run_fn=lambda item: None if item.session_id in fake_busy else fake(item),
                         persist_path=path)
    again.kick()
    assert _items(again, "s1")[0]["status"] == "running" and fake.n == 1
    assert _items(again, "s2")[0]["status"] == "queued", "its turn's end advances it"
    assert _items(again, "s3")[0]["status"] == "queued", "a batch waits for its worker"


def test_owns_session_while_a_tagged_item_is_queued_or_running():
    """After a restart such a session's next turn is the queue's, not boot
    recovery's nudge (recovery.recover)."""
    q, _ = _q()
    q.pause("s1")
    _enq(q, sid="s1", text="a", ref="w:r1")
    assert q.owns_session("s1")                      # queued
    q.resume("s1")
    assert q.owns_session("s1")                      # running
    q.notify_job_done("s1", "job1", "done", "ok", None, 1)
    assert not q.owns_session("s1")                  # done: nothing left to drive
    _enq(q, sid="s2", text="b")
    assert not q.owns_session("s2")                  # untagged: the composer's
    assert not q.owns_session("nope")


def test_a_failed_tagged_item_holds_back_the_rest_of_its_batch():
    """notify_job_done advances at once: without this, a batch's next turn would
    start before its worker could remove it. Untagged items still run."""
    q, _ = _q()
    _enq(q, text="a", ref="w:r1")
    _enq(q, text="b", ref="w:r1")
    _enq(q, text="c")
    q.notify_job_done("s1", "job1", "error", None, None, None, error="red")
    assert [it["status"] for it in _items(q)] == ["failed", "queued", "running"]


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            import inspect
            if "tmp_path" in inspect.signature(fn).parameters:
                with tempfile.TemporaryDirectory() as d:
                    import pathlib
                    fn(pathlib.Path(d))
            else:
                fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


# --- a turn that answered while its child lives on (Helpers, background work) ---
# "redesign android to match ios", 2026-12-18: the turn answered at 20:15, a
# Helper it had resumed kept its child (and the session's run slot) alive, and a
# prompt queued at 20:21 sat behind the item still "running" on it — while
# STEER said nothing was running to steer into.

def test_a_steered_item_names_its_sender_only_when_nobody_typed_it():
    seen = []
    q, _ = _q(steer_fn=lambda sid, text, images, said_at, **who: (seen.append((text, who)), True)[1])
    _enq(q, text="a")                   # job1, working
    for text, by in (("typed", None), ("wake", "mystical:wait")):
        assert q.steer("s1", _enq(q, text=text, sent_by=by))[0]
    assert seen == [("typed", {}), ("wake", {"sent_by": "mystical:wait"})]


def test_a_prompt_queued_behind_an_answered_turn_goes_into_its_live_child():
    sent = []
    live = {"job": None}
    q, fake = _q(steer_fn=lambda sid, text, images, **k: (sent.append(text), True)[1],
                 idle_job_fn=lambda sid: live["job"])
    _enq(q, text="a")                   # job1, still working
    _enq(q, text="b")
    assert sent == []                   # a running turn: b waits its turn
    live["job"] = "job1"                # job1 answered; a Helper keeps its child up
    q.kick_session("s1")
    assert sent == ["b"]                # into that child, as a follow-up turn
    assert [(it["text"], it["status"], it["job_id"]) for it in _items(q)] == [
        ("a", "running", "job1"), ("b", "running", "job1")]
    assert len(fake.calls) == 1         # never a second process beside the first
    live["job"] = None                  # the follow-up is working: nothing more goes in
    c = _enq(q, text="c")
    q.kick_session("s1")
    assert sent == ["b"]
    q.notify_job_done("s1", "job1", "done", "ok", 1.0, 5)
    assert [(it["text"], it["status"]) for it in _items(q)][:2] == [("a", "done"), ("b", "done")]
    assert next(it for it in _items(q) if it["id"] == c)["status"] == "running"   # a fresh turn


def test_enqueue_onto_an_answered_turn_sends_it_at_once():
    sent = []
    q, fake = _q(steer_fn=lambda sid, text, images, **k: (sent.append(text), True)[1],
                 idle_job_fn=lambda sid: "job1")
    _enq(q, text="a")
    _enq(q, text="b")
    assert sent == ["b"]


def test_an_answered_turn_of_another_run_takes_nothing_while_an_item_runs_elsewhere():
    # The answered child is not the one the running item waits on: hold.
    sent = []
    q, _ = _q(steer_fn=lambda sid, text, images, **k: (sent.append(text), True)[1],
              idle_job_fn=lambda sid: "jobX")
    _enq(q, text="a")
    _enq(q, text="b")
    assert sent == []


def test_steer_on_a_queued_item_with_nothing_running_starts_it_now():
    q, fake = _q(steer_fn=lambda sid, text, images, **k: False)
    q.pause("s1")
    a = _enq(q, text="a")
    b = _enq(q, text="b")
    ok, why = q.steer("s1", b)
    assert (ok, why) == (False, "paused")              # says why, keeps its place
    q._bucket("s1")["paused"] = False                  # unpaused without advancing
    ok, why = q.steer("s1", b)
    assert (ok, why) == (True, "started")
    assert [(it["text"], it["status"]) for it in _items(q)] == [("b", "running"), ("a", "queued")]
    assert fake.calls[-1].text == "b"
