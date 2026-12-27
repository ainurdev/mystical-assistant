"""Unit tests for startup auto-resume of restart-interrupted turns.
Run directly: `python tests/test_recovery.py` (or with pytest). Env is set before
importing the package so config picks it up.
"""

import os
import sys
import tempfile

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ["ALLOWED_CHAT_IDS"] = "555"
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import config, queue_manager, recovery, store  # noqa: E402

store.init()

CHAT = 555


@pytest.fixture(autouse=True)
def _no_other_orphans():
    """recover() claims every turn left 'running' in the database a worker's test files share, and other files
    leave some (test_profiles_runner): the first recovery test to run there counted theirs as its own."""
    store.claim_orphaned_turns()


def _orphan(project, *, claude_sid, cwd="/tmp/proj", chat=CHAT, model=None,
            runtime=None, turn_ids=("t",)):
    """A session (optionally carrying a claude_session_id) + one or more 'running'
    turns — i.e. turns a restart left mid-flight."""
    s = store.create_session(chat, project, cwd=cwd)
    if claude_sid:
        store.set_claude_session_id(s["id"], claude_sid)
    for suffix in turn_ids:
        store.start_turn(s["id"], f"{s['id']}-{suffix}", "do the thing", [], model=model,
                         runtime=runtime)
    return s["id"]


class _Rec:
    """Records calls; usable as both the fake runner and the fake notifier."""

    def __init__(self, job="JOB"):
        self.calls = []
        self._job = job

    def __call__(self, chat_id, prompt, images=None, project=None, session_id=None,
                 model=None, **kw):
        self.calls.append({"chat_id": chat_id, "prompt": prompt, "images": images,
                           "project": project, "session_id": session_id, "model": model,
                           "account_slot": kw.get("account_slot"),
                           "runtime": kw.get("runtime"),
                           "native_resume": kw.get("native_resume", False)})
        return self._job


def _recover(run, *, notify=None):
    """Run recovery with a known allowed-chat set, isolating the test from the real
    ALLOWED_CHAT_IDS that leaks into the process env (config parses it once at
    import, so import order across test files would otherwise decide it)."""
    saved = config.ALLOWED_CHAT_IDS
    config.ALLOWED_CHAT_IDS = {CHAT}
    try:
        return recovery.recover(run=run, notify=notify or _Rec())
    finally:
        config.ALLOWED_CHAT_IDS = saved


def test_recover_resumes_dashboard_session_without_telegram():
    """Telegram-free install: ALLOWED_CHAT_IDS is empty and the dashboard's sessions
    are owned by DASH_CHAT_ID, so gating on the set alone skipped every one of them
    and a restart lost the in-flight turn for good."""
    saved_allowed, saved_dash = config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID
    config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID = set(), 0
    try:
        sid = _orphan("dash-only", claude_sid="c-dash", chat=0)
        run = _Rec()
        recovery.recover(run=run, notify=_Rec())
        mine = [c for c in run.calls if c["session_id"] == sid]
        assert len(mine) == 1 and mine[0]["chat_id"] == 0
    finally:
        config.ALLOWED_CHAT_IDS, config.DASH_CHAT_ID = saved_allowed, saved_dash


def test_claim_and_recover_resume_each_eligible_turn_once():
    sid = _orphan("clp", claude_sid="c-1", model="opus")
    rows = store.claim_orphaned_turns()
    mine = [r for r in rows if r["session_id"] == sid]
    assert len(mine) == 1
    r = mine[0]
    assert r["claude_session_id"] == "c-1" and r["chat_id"] == CHAT
    assert r["cwd"] == "/tmp/proj" and r["model"] == "opus" and r["prompt"] == "do the thing"
    # No longer running, and a second claim doesn't re-yield it.
    assert sid not in store.running_session_ids(CHAT)
    assert all(x["session_id"] != sid for x in store.claim_orphaned_turns())
    # An eligible turn resumes.
    sid = _orphan("rez", claude_sid="c-2", cwd="/tmp/rez", model="sonnet")
    run, notify = _Rec(), _Rec()
    n = _recover(run, notify=notify)
    assert n == 1
    assert len(run.calls) == 1
    call = run.calls[0]
    assert call["chat_id"] == CHAT and call["session_id"] == sid
    # model=None: the run reads the session's own (a switch made mid-turn
    # included), not the "sonnet" this turn started on.
    assert call["project"] == "/tmp/rez" and call["model"] is None
    # A Claude turn carries itself on: no nudge goes in, the row holds the marker.
    assert call["prompt"] == recovery.CONTINUED and call["native_resume"] is True
    assert call["images"] == []
    # Bell only by default: the resumed turn's DONE or FAILED is the news.
    from bridge import notices
    assert notify.calls == []
    assert (notices.feed()[0]["kind"], notices.feed()[0]["subject"]) == ("resumed", sid)
    # One that died before Claude init is skipped.
    sid = _orphan("nosid", claude_sid=None)          # died before Claude init
    run = _Rec()
    n = _recover(run)
    assert n == 0 and run.calls == []
    assert sid not in store.running_session_ids(CHAT)  # still flipped to error
    # Back-to-back restarts each resume the interrupted turn — no cooldown skip (every boot-resume traces to a
    # human restarting the bridge, so it can't loop).
    sid = _orphan("warm", claude_sid="c-4")
    run = _Rec()
    assert _recover(run) == 1
    store.start_turn(sid, f"{sid}-again", "still going", [])   # next restart hits it too
    assert _recover(run) == 1
    assert [c["session_id"] for c in run.calls] == [sid, sid]
    # Another chat's is skipped.
    sid = _orphan("foreign", claude_sid="c-5", chat=999)  # 999 not in ALLOWED_CHAT_IDS
    run = _Rec()
    n = _recover(run)                                     # allowed set forced to {555}
    assert n == 0 and run.calls == []
    assert sid not in store.running_session_ids(999)
    # Two running turns on one session resume once.
    sid = _orphan("dup", claude_sid="c-6", turn_ids=("a", "b"))  # two running turns
    run = _Rec()
    n = _recover(run)
    assert n == 1 and len(run.calls) == 1 and run.calls[0]["session_id"] == sid
    # Switched off: flipped, never resumed.
    sid = _orphan("off", claude_sid="c-7")
    run = _Rec()
    saved = config.AUTO_RESUME
    config.AUTO_RESUME = False
    try:
        n = _recover(run)
    finally:
        config.AUTO_RESUME = saved
    assert n == 0 and run.calls == []
    assert sid not in store.running_session_ids(CHAT)  # claim still ran (UI hygiene)


def test_recover_resumes_an_agent_turn_on_its_agent_session():
    """A Kimi/Codex turn a restart cut off: it has no claude_session_id, only the
    agent's own, and resumes through its profile (no slot, no runtime)."""
    sid = _orphan("agent-rez", claude_sid=None, runtime="acp:kimi")
    store.set_session_field(sid, "agent_session_id", "kimi-session-1")
    nosid = _orphan("agent-early", claude_sid=None, runtime="acp:kimi")   # died before session/new
    run = _Rec()
    _recover(run)
    mine = [c for c in run.calls if c["session_id"] in (sid, nosid)]
    assert [c["session_id"] for c in mine] == [sid]
    assert mine[0]["prompt"] == recovery.NUDGE
    assert mine[0]["account_slot"] is None and mine[0]["runtime"] is None


CMD = {"type": "background", "id": "b1", "state": "running", "kind": "command",
       "text": "Wait for room", "command": "until ./free.sh; do sleep 45; done"}
ANSWER = {"type": "result", "result": "A background check wakes me."}


def _ended(state):
    return {"type": "background_done", "id": "b1", "state": state, "text": ""}


def _waiting(project, events):
    """A turn the restart left 'running' with these events in its transcript."""
    sid = _orphan(project, claude_sid=f"c-{project}")
    for i, ev in enumerate(events):
        store.append_event(sid, f"{sid}-t", ev)
    return sid


def test_a_chat_whose_background_command_the_restart_stopped_is_told():
    """Its turn had answered, so there is nothing for Claude Code to carry on: it hears what was
    stopped, as a prompt, and the answered turn stays done (2026-12-27: nobody told it, and four
    tasks waited behind it)."""
    for name, events in (("open", [CMD, ANSWER]), ("stopped", [CMD, ANSWER, _ended("stopped")])):
        sid = _waiting(f"bg-{name}", events)
        run = _Rec()
        _recover(run)
        call, = [c for c in run.calls if c["session_id"] == sid]
        assert not call["native_resume"] and CMD["command"] in call["prompt"] and "restart" in call["prompt"]
        assert store.transcript(sid)["turns"][0]["status"] == "done"


def test_a_turn_cut_while_it_worked_still_carries_itself_on():
    """No answer yet, or a finished command had already woken it: the turn itself was cut."""
    for name, events in (("busy", [CMD]),
                         ("woken", [CMD, ANSWER, _ended("completed"), {"type": "text", "text": "Now I push"}])):
        sid = _waiting(f"cut-{name}", events)
        run = _Rec()
        _recover(run)
        call, = [c for c in run.calls if c["session_id"] == sid]
        assert call["native_resume"] and call["prompt"] == recovery.CONTINUED


def test_an_answered_turn_with_nothing_out_was_not_waiting():
    from bridge import runner
    assert runner.cut_wait([CMD, _ended("completed"), ANSWER]) == []
    assert runner.cut_wait([CMD, ANSWER, _ended("replaced")]) == []      # your message ended that wait
    assert runner.cut_wait([CMD, ANSWER, _ended("expired")]) == []       # its limit did
    assert runner.cut_wait([CMD, ANSWER, _ended("completed")]) == [{**CMD, "state": "completed"}]


def _queue_with(sid, ref):
    """Swap queue_manager's singleton for an in-memory queue holding one queued
    item in `sid` (its runner never starts one). Returns the restore."""
    saved = queue_manager._instance
    q = queue_manager.PreviewQueue(run_fn=lambda item: None, persist_path=None)
    q.enqueue(sid, text="step", prompt="p", images=[], model=None, effort=None,
              permission_mode=None, width=0, sel=[], surface="rivendell",
              chat_id=CHAT, project="/tmp/proj", ref=ref)
    queue_manager._instance = q
    return lambda: setattr(queue_manager, "_instance", saved)


def test_recover_leaves_a_session_whose_queue_owns_its_next_turn():
    """A Rivendell batch's queue re-runs its killed step after a restart
    (rivendell.Worker._reattach): a nudge on top would run that step twice."""
    sid = _orphan("rv-batch", claude_sid="c-rv")
    restore = _queue_with(sid, "w:r1")
    try:
        run = _Rec()
        assert _recover(run) == 0 and run.calls == []
    finally:
        restore()
    assert sid not in store.running_session_ids(CHAT)  # still flipped (UI hygiene)
    # One holding only composer items is still carried on.
    sid = _orphan("composer", claude_sid="c-cmp")
    restore = _queue_with(sid, None)
    try:
        run = _Rec()
        assert _recover(run) == 1 and [c["session_id"] for c in run.calls] == [sid]
    finally:
        restore()


def test_a_queued_turn_a_restart_cut_runs_once(tmp_path):
    """A queued prompt's turn (a flow step, a composer send) that a restart cut is
    carried on by boot recovery; the queue must not send the same prompt again when
    that turn ends, and must go on to the next item. 2026-11-06: /retro ran twice."""
    sid = _orphan("flow-step", claude_sid="c-flow", turn_ids=("cut",))
    path = str(tmp_path / "queue.json")
    before = queue_manager.PreviewQueue(run_fn=lambda item: f"{sid}-cut", persist_path=path)
    for text in ("/mattpocock-skills:retro", "next"):     # the cut step, then one queued behind it
        before.enqueue(sid, text=text, prompt=text, images=[], model=None, effort=None,
                       permission_mode=None, width=0, sel=[], surface="flow",
                       chat_id=CHAT, project="/tmp/proj")
    busy, started = [True], []

    def run_fn(item):                       # as runner's: None while the session's turn runs
        if busy[0]:
            return None
        started.append(item.text)
        return "J"
    q = queue_manager.PreviewQueue(run_fn=run_fn, persist_path=path)   # boot reloads the queue
    saved, queue_manager._instance = queue_manager._instance, q
    try:
        assert _recover(_Rec(job="CONT")) == 1    # the cut turn is carried on...
        q.kick()                                   # ...then boot kicks the queue
        busy[0] = False
        q.notify_job_done(sid, "CONT", "done", "ok", 0, 1)   # the carried-on turn ends
    finally:
        queue_manager._instance = saved
    assert started == ["next"]


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)


def _live_slots(*slots):
    """Make ladder.resolve_agent see these account slots as live logins."""
    saved = recovery.ladder.accounts.list_accounts
    recovery.ladder.accounts.list_accounts = lambda: [
        {"slot": s, "disabled": False} for s in slots]
    return lambda: setattr(recovery.ladder.accounts, "list_accounts", saved)


def test_recover_resumes_on_the_account_the_turn_was_running_on():
    """A restart used to hand every interrupted turn back to the ambient login,
    so a session moved to account 2 silently returned to the account it had
    fled — and died on that account's usage limit all over again."""
    restore = _live_slots(1, 2)
    try:
        sid = _orphan("acct2", claude_sid="c-2", runtime="claude:2")
        run = _Rec()
        assert _recover(run) == 1
        call = next(c for c in run.calls if c["session_id"] == sid)
        assert call["account_slot"] == 2
    finally:
        restore()
    # The account was removed while the bridge was down: resume anyway on the ambient login.
    # The account was removed while the bridge was down: resume anyway rather than lose the turn.
    restore = _live_slots(1)
    try:
        sid = _orphan("acct9", claude_sid="c-9", runtime="claude:9")
        run = _Rec()
        assert _recover(run) == 1
        call = next(c for c in run.calls if c["session_id"] == sid)
        assert call["account_slot"] is None and call["runtime"] is None
    finally:
        restore()


