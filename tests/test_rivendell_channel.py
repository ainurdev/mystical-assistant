"""The Rivendell channel (docs/superpowers/specs/rivendell-channel.md): what the
bridge itself knows about a Rivendell job — the session that ran it, what that
run is doing or came to, the question it is held on — and the state of the link
the job arrived over.

No network and no Claude: workers are driven directly, every Telegram message
lands in the `quiet` fixture, and the store is conftest's temp DB (store.init()
is idempotent, so each helper that needs tables calls it).
Run: python -m pytest tests/test_rivendell_channel.py -v
"""

import base64
import itertools
import json
import socket
import threading
import time
import urllib.error
import urllib.request
import uuid

import pytest

from bridge import config, device_share, device_side, rivendell, runner, state, store, wsutil

_mids = itertools.count(1000)          # Telegram message ids, unique across tests


@pytest.fixture(autouse=True)
def no_real_helper(monkeypatch):
    """device_side reaches sudo and the device-run helper through its own
    defaults, and device_share probes this machine (xcrun, dscl and friends)
    through its own. None of these tests may: the defaults refuse, and one
    reached (on any thread) fails the test."""
    reached = []

    def refuse(argv, **kw):
        reached.append(list(argv))
        raise AssertionError("a command reached sudo from a channel test: %r" % (argv,))
    for f, d in ((device_side.run, (refuse, refuse)), (device_side.stop, (refuse,)), (device_side.sweep, (refuse, refuse)),
                 (device_side.stop_by_owner, (refuse,)), (device_side.resume, (refuse, refuse)),
                 (device_side.helper_alive, (refuse,)),
                 (device_share.developer_dir, (refuse,)), (device_share.device_facts, (refuse,)),
                 (device_share.share_state, (refuse,)), (device_share.handshake_headers, (refuse,)),
                 (device_share.setup_state, (device_share.setup_state.__defaults__[0], refuse))):
        monkeypatch.setattr(f, "__defaults__", d)
    yield
    assert not reached, "a command reached sudo from a channel test: %r" % reached


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    """Every Telegram message a worker or a hook would send, recorded instead of
    sent: {"chat", "text", "kb", "mid", "silent"}. The generic run pings (runner._notify)
    are silenced too. NOTIFY_ENABLE and the Mini App URL are pinned here: the
    bridge exports .env into the shells it hosts, and conftest pins neither."""
    from bridge import telegram
    sent = []

    def send(chat_id, text, reply_markup=None, markdown=True, silent=False):
        sent.append({"chat": chat_id, "text": text, "kb": reply_markup, "mid": next(_mids),
                     "silent": silent})
        return {"message_id": sent[-1]["mid"]}
    monkeypatch.setattr(telegram, "send", send)
    monkeypatch.setattr(telegram, "edit", lambda *a, **k: None)   # a break's "back" rewrite
    monkeypatch.setattr(runner, "_notify", lambda *a, **k: None)
    monkeypatch.setattr(config, "NOTIFY_ENABLE", True)
    monkeypatch.setattr(state, "miniapp_url", None)        # no OPEN SESSION button to count
    from bridge import github
    monkeypatch.setattr(github, "pr_checks", lambda url: None)   # never `gh` over the network
    rivendell._checks_cache.clear()
    yield sent
    # A checks refresh runs on its own thread: none may outlive the stub above.
    _wait_until(lambda: not rivendell._checks_busy)


@pytest.fixture
def workers():
    """The running-worker registry, emptied around the test."""
    store.init()
    rivendell._workers.clear()
    yield rivendell._workers
    rivendell._workers.clear()


@pytest.fixture
def jobs():
    """Jobs a test registers with the runner, dropped again afterwards. A held
    job with a session journals to the store, so its tables must exist."""
    store.init()
    made = []
    yield made
    with runner._jobs_lock:
        for j in made:
            runner._jobs.pop(j.id, None)


def _inst(**kw):
    d = {"id": "ch", "name": "test", "enable": True,
         "api_url": "http://api.example:3001", "token": "rvd_testtoken",
         "ws_url": "", "model": "opus", "workdir": "",
         "review_timeout": 3600, "impl_timeout": 10800}
    d.update(kw)
    return d


def _worker(**kw):
    return rivendell.Worker(_inst(**kw))


def _answering(answer):
    """An _api stand-in that returns a fresh copy of `answer` for every call."""
    return lambda path, payload=None: json.loads(json.dumps(answer))


def _session(origin="rivendell:test", title="Inbox: group meeting action items by client"):
    store.init()
    sid = store.create_session(config.DASH_CHAT_ID, "proj", origin=origin)["id"]
    if title:
        store.rename(sid, title)
    return sid


def _turn(sid, *, status="done", elapsed=60, result=None, error=None, tokens=None):
    """One finished turn on `sid`, with the events a run would have journaled.
    Turn ids are a global primary key, hence the uuid."""
    tid = uuid.uuid4().hex
    store.start_turn(sid, tid, "implement it", None)
    if error:
        store.append_event(sid, tid, {"type": "error", "message": error})
    if result is not None:
        store.append_event(sid, tid, {"type": "result", "result": result})
    store.set_turn_tokens(tid, tokens)
    store.finish_turn(tid, status, None, elapsed)
    return tid


def _tasks(*rids, status="COMPLETED"):
    """A /plugin/tasks answer: one of the user's tasks per request id."""
    return {"projects": [{"id": "p1", "name": "Rivendell", "url": "https://rv/projects/p1"}],
            "tasks": [{"id": f"t{i}", "name": f"Task {i}", "mine": True, "implementation":
                       {"id": rid, "status": status, "createdAt": "2026-10-06T10:00:00Z",
                        "completedAt": None}}
                      for i, rid in enumerate(rids, 1)]}


def _wait_until(pred, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if pred():
            return
        time.sleep(0.01)
    raise AssertionError("condition not met within timeout")


# --- Task 1: every run is filed under its request ------------------------------

def test_sessions_are_found_by_their_request_ref(workers):
    a, b, again = _session(), _session(), _session()
    store.set_ref(a, "ch:r-find-1")
    store.set_ref(b, "ch:r-find-2")
    assert store.sessions_for_refs(["ch:r-find-1", "ch:r-find-2", "ch:nope"]) == {
        "ch:r-find-1": a, "ch:r-find-2": b}
    assert store.sessions_for_refs([]) == {}
    # A catch-up after a restart re-claims an IN_PROGRESS request and runs it in
    # a new session; the card must open the one that did the work it now shows.
    store.set_ref(again, "ch:r-find-1")
    assert store.sessions_for_refs(["ch:r-find-1"]) == {"ch:r-find-1": again}
    sid = _session()
    _worker()._track("r-track", "impl", "acme/app", sid, label=None, link=None)
    assert store.sessions_for_refs(["ch:r-track"]) == {"ch:r-track": sid}


# --- Task 2: a question pauses the job's clock ---------------------------------

class _Waiting:
    """A live job that never ends on its own; `pending` is what it is held on."""

    def __init__(self):
        self.status, self.pending, self.interrupted = "running", [], False
        self.exited = threading.Event()
        self.store_session_id = None

    def interrupt(self):
        self.interrupted = True


def test_a_question_pauses_the_jobs_wall_clock(monkeypatch):
    """Review focus 3. A run held on AskUserQuestion is waiting on a person: its
    kind's timeout must not fail it while they think (the hang watchdog already
    reads a pending question that way — runner._watchdog)."""
    monkeypatch.setattr(rivendell, "_POLL_INTERVAL", 0.02)
    job = _Waiting()
    job.pending = [{"request_id": "q1", "kind": "question"}]
    out = []
    t = threading.Thread(target=lambda: out.append(_worker()._wait_job(job, 0.2)), daemon=True)
    t.start()
    time.sleep(0.6)                       # three timeouts' worth, all of it waiting on you
    assert out == [] and not job.interrupted
    job.pending = []                      # answered: the clock runs again
    t.join(3)
    assert out == [(False, "run timed out after 0.2s")] and job.interrupted


def test_a_question_pauses_a_batchs_clock_up_to_the_cap(monkeypatch):
    """A batch's clock (_wait_queue) pauses while a turn is held, and the pause
    is capped at _HELD_MAX like a job's."""
    from bridge import queue_manager
    from bridge.queue_manager import PreviewQueue
    q = PreviewQueue(run_fn=lambda item: "job-q", persist_path=None)
    monkeypatch.setattr(queue_manager, "_instance", q)
    monkeypatch.setattr(rivendell, "_POLL_INTERVAL", 0.02)
    monkeypatch.setattr(rivendell, "_HELD_MAX", 0.5)
    monkeypatch.setattr(rivendell, "_held", lambda sid: True)
    q.enqueue("sess-held", text="step", prompt="do it", images=[], model="opus", effort=None,
              permission_mode="bypassPermissions", width=0, sel=[], surface="rivendell",
              chat_id=config.DASH_CHAT_ID, project="/repo", label="step · 1/1", link=None,
              ref="ch:b-held")
    out = []
    t = threading.Thread(target=lambda: out.append(
        _worker()._wait_queue("sess-held", "ch:b-held", 0.2)), daemon=True)
    t.start()
    time.sleep(0.3)
    assert out == [], "a turn waiting on a person must not run the batch's clock out"
    t.join(3)
    assert out and out[0][0] is False and out[0][1].startswith("nobody answered in")


# --- Task 3: what a card knows about its run -----------------------------------

class _Stdin:
    def __init__(self):
        self.lines = []

    def write(self, s):
        self.lines.append(s)

    def flush(self):
        pass


class _Proc:
    """Enough of a Popen for Job.respond: a stdin to answer on, and alive."""

    def __init__(self):
        self.stdin = _Stdin()

    def poll(self):
        return None


def _use(tid, name, inp):
    return {"type": "assistant",
            "message": {"content": [{"type": "tool_use", "id": tid, "name": name, "input": inp}]}}


def _tool_result(tid, tool_use_result):
    return {"type": "user", "tool_use_result": tool_use_result,
            "message": {"content": [{"type": "tool_result", "tool_use_id": tid,
                                     "content": [{"type": "text", "text": "ok"}]}]}}


COLOUR = [{"question": "Items with no meeting: group them under “No client”, or leave them out?",
           "header": "No meeting", "multiSelect": False,
           "options": [{"label": "Under “No client”", "description": ""},
                       {"label": "Leave them out", "description": ""}]}]


def _held_job(questions=COLOUR, sid=None):
    """A job held on an AskUserQuestion, as runner._handle_control_request leaves it."""
    j = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID, sid)
    j.proc = _Proc()
    runner._handle_control_request(j, {"request_id": "q1", "request": {
        "subtype": "can_use_tool", "tool_name": "AskUserQuestion",
        "input": {"questions": questions}}})
    return j


def test_the_task_tools_are_the_runs_todo_list():
    """claude 2.1.280 offers no TodoWrite in -p mode; a run plans with
    TaskCreate/TaskUpdate (shapes captured from the CLI on 2026-10-06). A
    deleted task leaves the count; a TodoWrite list still counts."""
    j = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID)
    runner._handle_event(j, _use("u1", "TaskCreate", {"subject": "alpha", "description": "a"}))
    runner._handle_event(j, _tool_result("u1", {"task": {"id": "1", "subject": "alpha"}}))
    runner._handle_event(j, _use("u2", "TaskCreate", {"subject": "beta", "description": "b"}))
    runner._handle_event(j, _tool_result("u2", {"task": {"id": "2", "subject": "beta"}}))
    runner._handle_event(j, _use("u3", "TaskUpdate", {"taskId": "1", "status": "in_progress"}))
    runner._handle_event(j, _use("u4", "TaskUpdate", {"taskId": "1", "status": "completed"}))
    assert j.task_status == {"1": "completed", "2": "pending"}
    assert rivendell.live_view(j)["live"]["todos"] == {"done": 1, "total": 2}
    j.task_status["3"] = "deleted"
    assert rivendell.live_view(j)["live"]["todos"] == {"done": 1, "total": 2}
    old = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID)
    old.todos = [{"content": "a", "status": "completed"}, {"content": "b", "status": "pending"}]
    assert rivendell.live_view(old)["live"]["todos"] == {"done": 1, "total": 2}


def test_live_view_names_the_latest_action_or_the_question():
    j = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID)
    runner._handle_event(j, _use("u1", "Read", {"file_path": "a.ts"}))
    runner._handle_event(j, _use("u2", "Edit", {"file_path": "frontend/src/routes/tasks/$id.tsx"}))
    v = rivendell.live_view(j)
    assert v["live"] == {"line": "Edit: frontend/src/routes/tasks/$id.tsx", "steps": 2, "todos": None}
    assert v["ask"] is None
    held = _held_job()
    ask = rivendell.live_view(held)["ask"]
    assert (ask["job_id"], ask["request_id"], ask["header"], ask["simple"]) == (
        held.id, "q1", "No meeting", True)
    assert ask["options"] == ["Under “No client”", "Leave them out"]
    assert ask["question"] == COLOUR[0]["question"] and ask["at"] > 0
    # A richer question (several, or multi-select) is not buttons.
    two = COLOUR + [{"question": "And the rest?", "header": "Rest", "options": [{"label": "x"}]}]
    assert rivendell.live_view(_held_job(two))["ask"]["simple"] is False
    assert rivendell.live_view(_held_job([{**COLOUR[0], "multiSelect": True}]))["ask"]["simple"] is False


def test_result_view_reads_the_pr_time_tokens_and_outcome_off_the_session():
    sid = _session()
    _turn(sid, elapsed=2280,
          result="Branch feat/x. PR: https://github.com/acme/app/pull/128 — opened.",
          tokens={"in": 1000, "out": 200, "cache_w": 500, "cache_r": 1_000_000})
    v = rivendell._result_view(sid)
    assert (v["pr"]["number"], v["pr"]["url"]) == (128, "https://github.com/acme/app/pull/128")
    assert v["wall_s"] == 2280 and v["tokens"] == {"in": 1_001_500, "out": 200}
    assert v["outcome"] is None
    failed = _session()
    _turn(failed, status="error", elapsed=1260, error="⏱️ No output for 30 min — killed as hung.")
    assert rivendell._result_view(failed)["outcome"]["label"] == "KILLED AS HUNG"
    assert rivendell._result_view(_session()) is None, "no turns, no result"


def test_tasks_carry_each_runs_session_and_view(workers, jobs):
    """OPEN SESSION used to vanish with the run (memory only). A DONE card now
    still knows the session that did the work — after a restart too."""
    done = _session()
    store.set_ref(done, "ch:r-view-done")
    _turn(done, result="https://github.com/acme/app/pull/7")
    live = _session()
    store.set_ref(live, "ch:r-view-live")
    j = _held_job(sid=live)
    runner._register(j)
    jobs.append(j)
    w = _worker()
    w._api = _answering(_tasks("r-view-done", "r-view-live"))
    workers["ch"] = w
    by_rid = {t["implementation"]["id"]: t for t in rivendell.tasks("acme/app")["tasks"]}
    assert by_rid["r-view-done"]["session_id"] == done
    assert by_rid["r-view-done"]["run"]["result"]["pr"]["number"] == 7
    assert by_rid["r-view-live"]["run"]["ask"]["request_id"] == "q1"


# --- Task 4: DONE cards show the PR's checks -----------------------------------

def test_checks_ride_the_pr_and_are_cached_between_polls(monkeypatch):
    """Served from the cache, never fetched on the tab's request thread: a
    missing or stale entry is refreshed behind, and a later poll has it."""
    from bridge import github
    url = "https://github.com/acme/app/pull/31"
    calls = []
    monkeypatch.setattr(github, "pr_checks",
                        lambda u: calls.append(threading.current_thread()) or "pass")
    sid = _session()
    _turn(sid, result=url)
    assert rivendell._result_view(sid)["pr"]["checks"] is None, "not known yet; nobody waits on gh"
    _wait_until(lambda: url in rivendell._checks_cache)
    assert rivendell._result_view(sid)["pr"]["checks"] == "pass"
    assert len(calls) == 1, "one `gh` call per TTL"
    assert calls[0] is not threading.current_thread(), "gh ran off the request thread"
    monkeypatch.setattr(rivendell, "_CHECKS_TTL", 0)
    assert rivendell._result_view(sid)["pr"]["checks"] == "pass", "stale: still served"
    _wait_until(lambda: len(calls) == 2)
    assert "checks" not in rivendell._result_view(sid, checks=False)["pr"]


# --- Task 5: the link's break, flagged once ------------------------------------

def _alerts(quiet):
    return [m["text"] for m in quiet if m["text"].startswith("✕ Rivendell link broken")]


def test_a_rejected_token_alerts_once_per_break(quiet):
    """Review focus 2. The gateway closes a bad token AFTER the 101, so a re-dial
    of a still-bad token passes through "connected": that must not end the
    break, or every TEST LINK would send another message."""
    w = _worker()
    w._set_status("connecting", "ws://x/agent")
    w._set_status("auth_error", "token rejected by gateway (4401 Invalid or revoked token)")
    _wait_until(lambda: len(_alerts(quiet)) == 1)
    assert "4401" in _alerts(quiet)[0] and w.alert_at is not None
    for st in ("connecting", "connected", "auth_error"):          # the re-dial
        w._set_status(st, "token rejected by gateway (4401)")
    assert w.alert_at is not None, "the 101 alone is not recovery"
    time.sleep(0.1)
    assert len(_alerts(quiet)) == 1
    w._recovered()                                     # only a proven link ends the break
    assert w.alert_at is None and w.down_since is None


def test_an_outage_alerts_only_after_the_grace_and_never_quotes_a_dial_url(quiet):
    """Past the grace, a re-dial ("connecting", whose detail is the ws URL — it
    can carry ?token=) is not what alerts: only a failure state is."""
    w = _worker()
    w._set_status("error", "connection refused")
    w._set_status("connecting", "ws://x/agent")
    assert w.alert_at is None and w.down_since is not None
    w.down_since -= rivendell._LINK_GRACE                  # the outage is five minutes old now
    w._set_status("connecting", "wss://rv/agent?token=secret")
    assert w.alert_at is None
    w._set_status("error", "connection refused")
    _wait_until(lambda: len(_alerts(quiet)) == 1)
    assert "Can't reach" in _alerts(quiet)[0]
    assert "secret" not in _alerts(quiet)[0] and "connection refused" in _alerts(quiet)[0]


def test_the_break_message_is_edited_to_back_and_never_rings(quiet, monkeypatch):
    """One message per break: it arrives silent (the link is news, not an ask),
    and coming back rewrites it rather than sending a second one."""
    from bridge import telegram
    edits = []
    monkeypatch.setattr(telegram, "edit", lambda chat, mid, text, *a, **k: edits.append((mid, text)))
    w = _worker()
    w._set_status("auth_error", "token rejected (4401)")
    _wait_until(lambda: w._link_msg is not None)
    [msg] = [m for m in quiet if m["text"].startswith("✕ Rivendell link broken")]
    assert msg["silent"] is True
    w._recovered()
    _wait_until(lambda: edits)
    assert edits[0][0] == msg["mid"] and edits[0][1].startswith("✓ Rivendell link back — ")
    assert "→ back" in edits[0][1] and w._link_msg is None
    w._recovered()                                   # proving itself again edits nothing
    time.sleep(0.05)
    assert len(edits) == 1


def test_a_break_that_ends_quietly_sends_nothing(quiet):
    """Coming back inside the grace sends nothing; switching off ends a flagged
    break; and a late status from a listener still mid-dial when the instance
    was switched off must not reopen a break, or ping, for an instance that is off."""
    w = _worker()
    w._set_status("error", "connection refused")
    w._set_status("connected", "ws://x/agent")
    w._recovered()
    assert w.down_since is None and w.alert_at is None
    stopped = _worker()
    stopped.stop()
    stopped._set_status("connecting", "wss://rv/agent")
    stopped._set_status("auth_error", "token rejected (4401)")
    time.sleep(0.05)
    assert _alerts(quiet) == []
    assert (stopped.status, stopped.down_since, stopped.alert_at) == ("off", None, None)
    flagged = _worker()
    flagged._set_status("auth_error", "token rejected (4401)")
    _wait_until(lambda: len(_alerts(quiet)) == 1)
    flagged.stop()
    assert flagged.alert_at is None and flagged.status_snapshot()["state"] == "off"


def test_a_frame_on_a_new_link_proves_it_and_hello_names_its_features(monkeypatch):
    """Each connection starts without features (what the last one said is
    gone); any frame proves a flagged link; a hello names the features."""
    server, client = socket.socketpair()
    w = _worker()
    w.down_since = w.alert_at = time.time() - 600            # a break, already flagged
    w.features = frozenset({"progress"})                     # what the last connection said
    monkeypatch.setattr(w, "_connect", lambda: (client, client.makefile("rb")))
    monkeypatch.setattr(w, "_catch_up", lambda: 0)
    t = threading.Thread(target=w._listen, daemon=True)
    t.start()
    try:
        _wait_until(lambda: w.status == "connected")
        assert w.alert_at is not None and w.features == frozenset()
        server.sendall(wsutil.encode_frame(
            json.dumps({"type": "hello", "features": ["progress", "ping"]}).encode(), wsutil.OP_TEXT))
        _wait_until(lambda: w.alert_at is None and w.features == frozenset({"progress", "ping"}))
        assert w.status_snapshot()["features"] == ["ping", "progress"]
    finally:
        w.stop()
        t.join(2)
        server.close()


def test_a_failed_dial_counts_and_schedules_the_retry(monkeypatch):
    w = _worker()

    def refuse():
        raise ConnectionRefusedError("connection refused")
    monkeypatch.setattr(w, "_connect", refuse)
    t = threading.Thread(target=w._listen, daemon=True)
    t.start()
    try:
        _wait_until(lambda: w.status == "error")
        snap = w.status_snapshot()
        assert snap["attempt"] == 1 and snap["retry_at"] >= snap["since"]
        assert snap["down_since"] is not None and snap["alert_at"] is None
    finally:
        w.stop()
        t.join(2)


def test_tasks_carry_links_and_fall_back_to_stale_cards(workers):
    """A failing instance lists its last good answer as stale. One whose link is
    down is not even asked: its API is most likely down too, and a dead host
    would hold every poll for the HTTP timeout."""
    w = _worker(name="production")
    calls = []
    w._api = lambda path, payload=None: calls.append(path) or _tasks("r-stale-1", "r-stale-2")
    w._set_status("connected", "wss://rv/agent")
    workers["ch"] = w
    out = rivendell.tasks("acme/app")
    (link,) = out["links"]
    assert (link["instance_id"], link["instance"], link["state"]) == ("ch", "production", "connected")
    assert [t["stale"] for t in out["tasks"]] == [False, False]
    w._set_status("auth_error", "token rejected (4401)")
    out = rivendell.tasks("acme/app")
    assert [(t["id"], t["stale"]) for t in out["tasks"]] == [("t1", True), ("t2", True)]
    assert out["errors"][0]["error"] == "token_rejected" and out["projects"]
    asked = len(calls)
    w._set_status("error", "connection refused")
    out = rivendell.tasks("acme/app")
    assert len(calls) == asked, "not asked while its link is down"
    assert [t["stale"] for t in out["tasks"]] == [True, True]
    assert out["errors"][0]["error"] == "unreachable"


# --- Task 6: TEST LINK ----------------------------------------------------------

def _gateway(server, answer):
    """What Rivendell's `ws` does with a client's ping (autoPong, ws 8): echo its
    payload back in a pong, while answer["pings"]. Runs until the socket closes."""
    def run():
        srv = server.makefile("rb")
        while True:
            try:
                f = wsutil.decode_frame(srv)
            except OSError:
                return
            if f is None:
                return
            if f[0] == wsutil.OP_PING and answer["pings"]:
                server.sendall(wsutil.encode_frame(f[1], wsutil.OP_PONG))
    threading.Thread(target=run, daemon=True).start()


def test_test_link_is_a_ping_pong_round_trip(monkeypatch):
    server, client = socket.socketpair()
    w = _worker()
    monkeypatch.setattr(w, "_connect", lambda: (client, client.makefile("rb")))
    monkeypatch.setattr(w, "_catch_up", lambda: 0)
    answer = {"pings": True}
    _gateway(server, answer)
    t = threading.Thread(target=w._listen, daemon=True)
    t.start()
    try:
        _wait_until(lambda: w.status == "connected")
        res = w.test_link()
        assert res["ok"] is True and res["rtt_ms"] is not None and res["detail"] == ""
        assert w.status_snapshot()["last_test"] == res
        answer["pings"] = False
        res = w.test_link(timeout=0.2)
        assert res["ok"] is False and res["detail"] == "no pong in 0.2s"
    finally:
        w.stop()
        t.join(2)
        server.close()


def test_test_link_off_a_live_link():
    """A 4401 is any failure of Rivendell's token check, a database hiccup
    included — and a parked worker never retries on its own: TEST LINK re-dials
    it once. A worker still retrying reports its error."""
    w = _worker(token="bad")
    w._block_on_token("token rejected by gateway (4401)")
    res = w.test_link()
    assert res["ok"] is None and w._blocked_token is None and w._wake.is_set()
    w = _worker()
    w._set_status("error", "connection refused")
    res = w.test_link()
    assert (res["ok"], res["detail"]) == (False, "connection refused")


# --- Task 7: NEEDS YOU over Telegram --------------------------------------------

def _needs_you(quiet):
    _wait_until(lambda: any(m["text"].startswith("◆ Rivendell job needs you") for m in quiet))
    return next(m for m in quiet if m["text"].startswith("◆ Rivendell job needs you"))


def _held_here(jobs, origin="rivendell:test"):
    """A run of `origin` held on COLOUR, registered so runner.live_job finds it."""
    j = _held_job(sid=_session(origin=origin))
    runner._register(j)
    jobs.append(j)
    return j


def _answer_sent(j):
    return json.loads(j.proc.stdin.lines[-1])["response"]["response"]["message"]


def _token(ping):
    return ping["kb"]["inline_keyboard"][0][0]["callback_data"].split(":")[1]


def test_only_a_rivendell_runs_question_pings_with_its_options(quiet, jobs):
    _held_here(jobs, origin="dashboard")              # keeps the generic ping
    _held_here(jobs)
    ping = _needs_you(quiet)
    assert ping["chat"] == config.DASH_CHAT_ID
    buttons = [b for row in ping["kb"]["inline_keyboard"] for b in row]
    assert [b["text"] for b in buttons] == ["Under “No client”", "Leave them out"]
    assert all(len(b["callback_data"].encode()) <= 64 for b in buttons)
    time.sleep(0.1)
    assert len([m for m in quiet if m["text"].startswith("◆ Rivendell")]) == 1


def test_a_tap_answers_the_live_run_once(quiet, jobs):
    """Review focus 1: one question, two surfaces. The second answer must say so,
    and never land on whatever the run asks next."""
    j = _held_here(jobs)
    token = _token(_needs_you(quiet))
    assert rivendell.answer_option(token, 1) == "Leave them out"
    assert j.pending == [] and "Leave them out" in _answer_sent(j)
    other = _held_here(jobs)
    _wait_until(lambda: len([m for m in quiet if m["text"].startswith("◆ Rivendell")]) == 2)
    token = _token([m for m in quiet if m["text"].startswith("◆ Rivendell")][-1])
    assert other.respond("q1", answers=[{"header": "No meeting", "labels": ["Leave them out"]}])
    assert rivendell.answer_option(token, 0) is None


def test_a_text_reply_is_a_free_answer(quiet, jobs):
    j = _held_here(jobs)
    mid = _needs_you(quiet)["mid"]
    _wait_until(lambda: mid in rivendell._ask_msgs)
    assert rivendell.answer_reply(mid, "only the ones from last week") == "only the ones from last week"
    assert "only the ones from last week" in _answer_sent(j)
    assert rivendell.answer_reply(mid, "again") is False         # its question no longer waits
    assert rivendell.answer_reply(-1, "hello") is None           # not a ping: an ordinary prompt


def _tap(data, chat=None, user=None):
    return {"id": "cb9", "data": data,
            "from": {"id": config.DASH_CHAT_ID if user is None else user},
            "message": {"chat": {"id": config.DASH_CHAT_ID if chat is None else chat},
                        "message_id": 7, "text": "◆ Rivendell job needs you"}}


def test_only_the_owners_tap_answers_and_edits_the_ping(monkeypatch):
    """A tap from another chat, or by someone else in the owner's chat (a
    group), or with data that isn't ours answers nothing — and still stops the
    button spinning. Review focus 5: after Remove the buttons outlive the
    plugin; a tap must not reach it."""
    from bridge import dispatch, integrations
    edits, acks, asked = [], [], []
    monkeypatch.setattr(dispatch, "edit", lambda chat, mid, text, kb=None: edits.append(text))
    monkeypatch.setattr(dispatch, "answer_cb", lambda cid, text="": acks.append(text))
    monkeypatch.setattr(rivendell, "answer_option",
                        lambda token, i: asked.append((token, i)) or ("Leave them out" if token == "tok" else None))
    bad = [_tap("rq:tok:0", chat=-100777), _tap("rq:tok:0", user=424242), _tap("rq:tok"), _tap("rq:tok:²")]
    for cb in bad:
        dispatch._question_callback(cb, cb["message"]["chat"]["id"], 7, cb["data"])
    assert asked == [] and len(acks) == len(bad)
    dispatch._question_callback(_tap("rq:tok:1"), config.DASH_CHAT_ID, 7, "rq:tok:1")
    assert asked == [("tok", 1)]
    assert edits[-1] == ("◆ Rivendell job needs you\n\n"
                         "✓ You answered: Leave them out. The run continues.")
    dispatch._question_callback(_tap("rq:gone:0"), config.DASH_CHAT_ID, 7, "rq:gone:0")
    assert acks[-1] == "Already answered." and edits[-1] == "◆ Rivendell job needs you"
    monkeypatch.setattr(integrations, "_cache", {"rivendell": False, "design": True})
    touched = []
    monkeypatch.setattr(rivendell, "resolve_token", lambda t: touched.append(t))
    monkeypatch.setattr(rivendell, "answer_option", lambda t, i: touched.append(t))
    acks.clear()
    dispatch._rivendell_callback(_tap("rv:a:tok"), config.DASH_CHAT_ID, 7, "rv:a:tok")
    dispatch._question_callback(_tap("rq:tok:1"), config.DASH_CHAT_ID, 7, "rq:tok:1")
    assert acks == ["Rivendell isn't installed."] * 2 and touched == []


def test_only_the_owners_reply_to_a_ping_is_an_answer(monkeypatch):
    """A reply to a ping never becomes a prompt. Review focus 4: replying to an
    ordinary bot message keeps meaning "do this"; so does someone else's reply
    in the owner's chat (a group), and any reply once Rivendell is removed."""
    from bridge import dispatch, integrations
    started, edits, asked = [], [], []
    monkeypatch.setattr(dispatch.tglive, "start", lambda *a, **k: started.append(a[2]))
    monkeypatch.setattr(dispatch, "send", lambda *a, **k: None)
    monkeypatch.setattr(dispatch, "edit", lambda chat, mid, text, kb=None: edits.append((mid, text)))
    monkeypatch.setattr(rivendell, "answer_reply",
                        lambda mid, text: asked.append(mid) or ("only last week" if mid == 41 else None))
    store.init()
    ping = {"message_id": 41, "text": "◆ Rivendell job needs you"}
    dispatch.on_message({"chat": {"id": 555}, "from": {"id": 555},     # conftest's allowed chat
                         "text": "only last week", "reply_to_message": ping})
    assert started == []
    assert edits == [(41, "◆ Rivendell job needs you\n\n"
                          "✓ You answered: only last week. The run continues.")]
    dispatch.on_message({"chat": {"id": 555}, "text": "fix the header",
                         "reply_to_message": {"message_id": 42, "text": "✅ Claude finished"}})
    assert started == ["fix the header"]
    asked.clear()
    dispatch.on_message({"chat": {"id": config.DASH_CHAT_ID}, "from": {"id": 424242},
                         "text": "leave them out", "reply_to_message": ping})
    assert asked == [] and started[-1] == "leave them out"
    monkeypatch.setattr(integrations, "_cache", {"rivendell": False, "design": True})
    dispatch.on_message({"chat": {"id": 555}, "from": {"id": 555}, "text": "after remove",
                         "reply_to_message": ping})
    assert asked == [] and started[-1] == "after remove"


def test_a_group_chat_is_never_the_owner(tmp_path):
    """DASH_CHAT_ID falls back to the lowest allow-listed PRIVATE chat: a group
    (negative id) as the owner would let any member answer for you. Read in a
    fresh interpreter, as config freezes at import."""
    import os
    import subprocess
    import sys
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    code = "from bridge import config; print(config.DASH_CHAT_ID)"

    def owner(allowed):
        env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path),
               "ALLOWED_CHAT_IDS": allowed}
        return subprocess.run([sys.executable, "-c", code],
                              env=env, cwd=root, capture_output=True, text=True, timeout=60).stdout.strip()
    assert owner("-1001234,777,555") == "555"
    assert owner("-1001234") == "0"


# --- Task 8: one "job done" ping per job ----------------------------------------

def _done_pings(quiet):
    return [m for m in quiet if m["text"].startswith(("✓ Rivendell job", "✕ Rivendell job"))]


def test_a_finished_or_failed_job_pings_once_with_its_pr_and_time(quiet, workers):
    ok_sid, ok_rid = _session(), uuid.uuid4().hex
    store.set_ref(ok_sid, f"ch:{ok_rid}")
    _turn(ok_sid, elapsed=38 * 60, result="Opened https://github.com/acme/app/pull/128")
    bad_sid, bad_rid = _session(), uuid.uuid4().hex
    store.set_ref(bad_sid, f"ch:{bad_rid}")
    _turn(bad_sid, status="error", elapsed=21 * 60, error="⏱️ No output for 30 min — killed as hung.")
    w = _worker()
    sent = []
    w._api = lambda path, payload=None: sent.append(payload) or {}
    w._post_result("implementation-requests", ok_rid, True, "summary")
    w._post_result("implementation-requests", bad_rid, False, "run killed after 1800s of silence")
    done, failed = _done_pings(quiet)
    assert done["text"].startswith("✓ Rivendell job done")
    assert done["text"].splitlines()[1:] == ["Inbox: group meeting action items by client",
                                             "rivendell · test · PR #128 · 38m"]
    assert done["kb"]["inline_keyboard"][0][0] == {
        "text": "Open PR ↗", "url": "https://github.com/acme/app/pull/128"}
    assert failed["text"].startswith("✕ Rivendell job failed")
    assert failed["text"].splitlines()[2] == "rivendell · test · KILLED AS HUNG · 21m"
    # A job that never ran here pings nothing; an error longer than Rivendell
    # takes is cut.
    w._post_result("implementation-requests", uuid.uuid4().hex, False, "x" * 6000)
    assert len(_done_pings(quiet)) == 2 and len(sent[-1]["error"]) == 5000


def test_a_rivendell_session_skips_the_generic_turn_pings(monkeypatch):
    notes = []
    monkeypatch.setattr(runner, "_notify", lambda chat, text, kb=None, **kw: notes.append(text))
    runner.notify_turn_done(config.DASH_CHAT_ID, _session(), False)
    assert notes == []
    runner.notify_turn_done(config.DASH_CHAT_ID, _session(origin="dashboard"), False)
    assert len(notes) == 1


# --- Task 14: progress feed -------------------------------------------------------

def test_progress_body_is_the_contracts_shape_within_rivendells_bounds():
    j = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID)
    runner._handle_event(j, _use("u1", "Edit", {"file_path": "a.tsx"}))
    j.task_status = {"1": "completed", "2": "pending"}
    assert rivendell.progress_body(j) == {
        "state": "running", "activity": {"kind": "action", "text": "Edit: a.tsx"},
        "todos": {"done": 1, "total": 2}, "step": 1}
    body = rivendell.progress_body(_held_job())
    assert body["state"] == "awaiting_input" and body["activity"]["kind"] == "question"
    assert body["question"] == {"id": "q1", "text": COLOUR[0]["question"], "header": "No meeting",
                                "options": ["Under “No client”", "Leave them out"], "buttons": True}
    big = [{"question": "q" * 3000, "header": "h" * 3000, "multiSelect": False,
            "options": [{"label": f"{i}" + "o" * 600} for i in range(12)]}]
    q = rivendell.progress_body(_held_job(big))["question"]
    assert len(q["text"]) == 2000 and len(q["header"]) == 2000
    assert len(q["options"]) == 10 and all(len(o) == 500 for o in q["options"])


def test_progress_waits_for_the_feature_then_throttles(monkeypatch):
    """Review focus 5: the deployed Rivendell never said "progress" and hears
    nothing; one that did hears a change at most every 10 s — at once when the
    run starts or stops waiting on a person."""
    w = _worker()
    posted = []
    monkeypatch.setattr(w, "_post_progress",
                        lambda kp, rid, body: posted.append((kp, rid, body["state"])) or True)
    j = runner.Job(uuid.uuid4().hex, config.DASH_CHAT_ID)    # session-less: journals nothing
    monkeypatch.setattr(runner, "live_job", lambda sid: j if sid == "sess-p" else None)
    w._running["rp1"] = {"request_id": "rp1", "kind": "impl", "session_id": "sess-p"}
    last = {}
    w._progress_tick(last, 0.0)
    assert posted == []
    w.features = frozenset({"progress"})
    w._progress_tick(last, 0.0)
    assert posted == [("implementation-requests", "rp1", "running")]
    runner._handle_event(j, _use("u1", "Read", {"file_path": "b.ts"}))
    w._progress_tick(last, 5.0)
    assert len(posted) == 1, "changed, but inside the 10 s throttle"
    w._progress_tick(last, 11.0)
    assert len(posted) == 2
    j.add_pending({"request_id": "q9", "kind": "question", "questions": COLOUR})
    w._progress_tick(last, 12.0)
    assert posted[-1][2] == "awaiting_input", "waiting on a person goes out at once"


# --- Task 15: answers from Rivendell ----------------------------------------------

def test_an_answer_from_rivendell_resumes_only_the_question_it_names(jobs):
    w = _worker()
    sid = "sess-" + uuid.uuid4().hex
    j = _held_job(sid=sid)
    runner._register(j)
    jobs.append(j)
    w._running["ra1"] = {"request_id": "ra1", "kind": "impl", "session_id": sid}
    w._handle_message(json.dumps({"type": "job-answer", "requestId": "ra1",
                                  "questionId": "q-old", "answer": {"labels": ["x"]}}).encode())
    assert [p["request_id"] for p in j.pending] == ["q1"], "never misapplied to another question"
    assert w._handle_message(json.dumps({
        "type": "job-answer", "kind": "implementation", "requestId": "ra1", "questionId": "q1",
        "answer": {"labels": ["Leave them out"]}}).encode()) is None
    assert j.pending == [] and "Leave them out" in _answer_sent(j)


# --- Task 16: structured result fields ---------------------------------------------

def test_result_details_ride_only_a_rivendell_that_asked(workers):
    """Review focus 5: the deployed Rivendell 400s any field it doesn't know."""
    sid = _session()
    rid = uuid.uuid4().hex
    store.set_ref(sid, f"ch:{rid}")
    _turn(sid, elapsed=600, result="PR https://github.com/acme/app/pull/9",
          tokens={"in": 10, "out": 5, "cache_w": 0, "cache_r": 85})
    w = _worker()
    sent = []
    w._api = lambda path, payload=None: sent.append(payload) or {}
    w._post_result("implementation-requests", rid, True, "summary")
    assert set(sent[-1]) == {"status", "result", "model"}
    w.features = frozenset({"result-details"})
    w._post_result("implementation-requests", rid, True, "summary")
    d = sent[-1]["details"]
    assert d["sessionId"] == sid and (d["pr"]["number"], d["pr"]["checks"]) == (9, None)
    assert (d["wallSeconds"], d["activeSeconds"], d["tokens"]) == (600, 600, {"in": 95, "out": 5})
    assert d["dashboardUrl"].endswith(f"/?s={sid}") and d["outcome"] is None


# --- R10: what an implementation cost ---------------------------------------------------

def _costed_turn(sid, tokens, cost):
    tid = _turn(sid, result="PR https://github.com/acme/app/pull/9", tokens=tokens)
    store.finish_turn(tid, "done", cost, 60)
    return tid


def test_usage_rides_only_an_implementation_to_a_rivendell_that_asked(workers):
    """Old Rivendell 400s any field it doesn't know, and the new one takes usage
    on an implementation's result only. A turn that reported no cost (or no
    tokens) leaves that counter null; a request that never ran here carries no
    usage at all."""
    sid = _session()
    rid = uuid.uuid4().hex
    store.set_ref(sid, f"ch:{rid}")
    _costed_turn(sid, {"in": 10, "out": 5, "cache_w": 100, "cache_r": 1000}, 0.25)
    _costed_turn(sid, {"in": 20, "out": 7, "cache_w": 0, "cache_r": 3000}, 0.5)
    helper = store.create_member(store.get_session(sid), name="helper", cwd="/tmp", profile_id=None,
                                 permission_mode=None, member={"name": "helper"})
    _costed_turn(helper["id"], {"in": 1, "out": 1, "cache_w": 0, "cache_r": 0}, 0.01)
    w = _worker()
    sent = []
    w._api = lambda path, payload=None: sent.append(payload) or {}
    w._post_result("implementation-requests", rid, True, "summary")
    assert "usage" not in sent[-1], "no hello, today's traffic"
    w.features = frozenset({"implementation-usage"})
    w._post_result("review-requests", rid, True, "review")
    assert "usage" not in sent[-1], "a review's result does not take it"
    w._post_result("implementation-requests", rid, False, "it broke")
    assert sent[-1]["usage"] == {"tokensIn": 31, "tokensOut": 13, "tokensCacheWrite": 100,
                                 "tokensCacheRead": 4000, "costUsd": 0.76}, "a failed run cost too; helpers count"
    unknown = _session()
    unknown_rid = uuid.uuid4().hex
    store.set_ref(unknown, f"ch:{unknown_rid}")
    _turn(unknown, result="done")
    w._post_result("implementation-requests", unknown_rid, True, "summary")
    assert sent[-1]["usage"] == {"tokensIn": None, "tokensOut": None, "tokensCacheWrite": None,
                                 "tokensCacheRead": None, "costUsd": None}
    w._post_result("implementation-requests", uuid.uuid4().hex, False, "prompt fetch failed")
    assert "usage" not in sent[-1]


# --- Task 17: the ping job kind ------------------------------------------------------

def test_a_ping_job_is_answered_without_claude():
    w = _worker()
    calls = []
    w._api = lambda path, payload=None: calls.append((path, payload)) or {}
    assert w._handle_message(json.dumps({"type": "ping-request", "requestId": "p1"}).encode()) is None
    _wait_until(lambda: calls)
    assert calls == [("/plugin/ping-requests/p1/result", {})]


def test_send_test_job_is_only_for_a_live_rivendell_that_speaks_ping(workers):
    """A {job: true} for a Rivendell that never said "ping" (today's), or whose
    link is down, gets TEST LINK: never a route it may not have. A test job
    records its round trip; one that never comes back fails."""
    w = _worker()
    calls = []
    reply = {"id": "p", "ok": True, "rttMs": 120}
    w._api = lambda path, payload=None: calls.append(path) or reply
    w._set_status("error", "connection refused")
    workers["ch"] = w
    res = rivendell.test_link("ch", job=True)
    assert calls == [] and "via" not in res and res["detail"] == "connection refused"
    w.features = frozenset({"ping"})
    assert "via" not in rivendell.test_link("ch", job=True) and calls == [], "speaks ping, link down"
    w._set_status("connected", "wss://rv/agent")
    res = rivendell.test_link("ch", job=True)
    assert res["ok"] is True and res["via"] == "job" and res["rtt_ms"] >= 0
    assert w.status_snapshot()["last_test"] == res
    assert calls == ["/plugin/ping-requests"]
    reply["ok"] = False
    assert w.test_job()["ok"] is False


# --- Review: a result Rivendell refuses is not lost ------------------------------

def _http_error(code):
    return urllib.error.HTTPError("http://api.example:3001/x", code, "err", None, None)


class _Clock:
    """rivendell's `time`, with sleep recorded instead of slept (only there:
    patching the time module itself would stall every other thread's waits)."""

    def __init__(self):
        self.slept = []

    def sleep(self, s):
        self.slept.append(s)

    def __getattr__(self, name):
        return getattr(time, name)


def _ran_here(result="PR https://github.com/acme/app/pull/9"):
    """A request id whose run happened here: a session filed under it, one turn."""
    sid, rid = _session(), uuid.uuid4().hex
    store.set_ref(sid, f"ch:{rid}")
    _turn(sid, result=result)
    return rid


def test_a_pr_link_is_only_a_clean_github_url():
    """A link Rivendell's IsUrl would refuse (a space, <>) is no PR at all — it
    would otherwise 400 the whole result once it rides `details`."""
    from bridge import github
    assert github.pr_ref("see https://github.com/acme corp/app/pull/3") is None
    assert github.pr_ref("https://github.com/<owner>/app/pull/3") is None
    assert github.pr_ref("PR: <https://github.com/acme/my.app_2/pull/12>.") == {
        "number": 12, "url": "https://github.com/acme/my.app_2/pull/12"}


def test_refused_extras_are_dropped_and_the_result_resent_at_once(quiet, workers, monkeypatch):
    rid = _ran_here()
    clock = _Clock()
    monkeypatch.setattr(rivendell, "time", clock)
    sent = []

    def api(path, payload=None):
        sent.append(dict(payload))
        if "usage" in payload or "details" in payload:
            raise _http_error(400)
        return {}
    w = _worker()
    w.features = frozenset({"result-details", "implementation-usage"})
    w._api = api
    w._post_result("implementation-requests", rid, True, "summary")
    assert [sorted(k for k in p if k in ("details", "usage")) for p in sent] == [["details", "usage"], []]
    assert clock.slept == [], "the plain result goes at once, no backoff"
    assert len(_done_pings(quiet)) == 1


def test_a_result_that_never_lands_pings_nothing(quiet, workers, monkeypatch):
    """An identical body gets an identical 4xx: backing off only delays the
    failure, so a refused result is not retried; network failures still back
    off. And a result that never landed is no "job done"."""
    rid = _ran_here()
    clock = _Clock()
    monkeypatch.setattr(rivendell, "time", clock)
    calls = []
    errors = {"next": _http_error(409)}

    def api(path, payload=None):
        calls.append(path)
        raise errors["next"]
    w = _worker()
    w._api = api
    w._post_result("implementation-requests", rid, True, "summary")
    assert len(calls) == 1 and clock.slept == []
    errors["next"] = urllib.error.URLError("connection refused")
    w._post_result("implementation-requests", rid, True, "summary")
    assert len(calls) == 2 + len(rivendell._RESULT_RETRIES)
    assert clock.slept == list(rivendell._RESULT_RETRIES)
    assert _done_pings(quiet) == []


# --- Review: a NEEDS YOU question reaches Rivendell even if a beat fails --------

def test_post_progress_says_whether_the_beat_is_settled():
    """Settled = Rivendell has it, or refused this very body (a 4xx: resending
    it can't help). A network or server failure must go again."""
    w = _worker()
    w._api = lambda path, payload=None: {}
    assert w._post_progress("implementation-requests", "r", {}) is True
    for err, settled in ((urllib.error.URLError("down"), False), (_http_error(503), False),
                         (_http_error(400), True)):
        def api(path, payload=None, err=err):
            raise err
        w._api = api
        assert w._post_progress("implementation-requests", "r", {}) is settled, err


def test_a_failed_progress_beat_is_resent(monkeypatch):
    """A run held on a question doesn't change its body, so a beat lost to the
    network was never sent again — the question never reached Rivendell."""
    w = _worker()
    w.features = frozenset({"progress"})
    j = _held_job()                                 # session-less: journals nothing
    monkeypatch.setattr(runner, "live_job", lambda sid: j if sid == "sess-r" else None)
    w._running["rr1"] = {"request_id": "rr1", "kind": "impl", "session_id": "sess-r"}
    replies = iter([urllib.error.URLError("down"), {}])
    posted = []

    def api(path, payload=None):
        posted.append(payload["state"])
        reply = next(replies)
        if isinstance(reply, Exception):
            raise reply
        return reply
    w._api = api
    last = {}
    w._progress_tick(last, 0.0)
    w._progress_tick(last, 1.0)
    assert posted == ["awaiting_input", "awaiting_input"]
    w._progress_tick(last, 2.0)
    assert len(posted) == 2, "landed: the same body isn't sent again"


# --- Review: a question nobody answers can't hold the queue forever --------------

def test_a_question_nobody_answers_fails_the_run(monkeypatch):
    """The pause is capped, summed across the run's questions: past _HELD_MAX
    the run is interrupted and fails, so the instance's queue (_active_runs)
    moves on instead of waiting on an abandoned ask."""
    monkeypatch.setattr(rivendell, "_POLL_INTERVAL", 0.02)
    monkeypatch.setattr(rivendell, "_HELD_MAX", 0.3)
    job = _Waiting()
    out = []
    t = threading.Thread(target=lambda: out.append(_worker()._wait_job(job, 100)), daemon=True)
    t.start()
    job.pending = [{"request_id": "q1", "kind": "question"}]
    time.sleep(0.2)                                   # a first question, answered in time
    job.pending = []
    time.sleep(0.2)
    assert out == [] and not job.interrupted
    job.pending = [{"request_id": "q2", "kind": "question"}]     # the second tips it over
    t.join(3)
    assert out and out[0][0] is False and out[0][1].startswith("nobody answered in")
    assert job.interrupted


# --- device runs: what the handshake tells Rivendell ----------------------------------

_DEVICE = {"id": "7c50be1739dfacbb", "name": "Mahziyar’s MacBook Pro", "os": "macOS", "osVersion": "27.0.1",
           "chip": "M5 Pro", "xcode": "27.0", "iosRuntimes": ["27.0"], "node": "26", "pods": "1.17.0"}
_SET_UP = {"user": True, "helper": True, "claude": True, "wall": True}


def _device(monkeypatch, facts=_DEVICE, setup=_SET_UP):
    """This device is what the arguments say, whatever machine the suite runs on."""
    monkeypatch.setattr(device_share, "device_facts", lambda *a, **k: facts)
    monkeypatch.setattr(device_share, "setup_state", lambda *a, **k: setup)


def _upgrade_headers(monkeypatch, w=None, **inst):
    """_connect against a fake gateway on a socketpair (the test_rivendell.py
    handshake pattern): the headers of the upgrade request it sent."""
    server, client = socket.socketpair()
    monkeypatch.setattr("socket.create_connection", lambda *a, **k: client)
    w = w or _worker(ws_url="ws://api.example:3001/agent", **inst)
    seen = {}

    def gateway():
        req = b""
        while b"\r\n\r\n" not in req:
            req += server.recv(4096)
        seen["head"] = req.decode().split("\r\n")
        key = next(h.split(": ", 1)[1] for h in seen["head"] if h.lower().startswith("sec-websocket-key"))
        server.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Accept: {wsutil.accept_key(key)}\r\n\r\n").encode())

    t = threading.Thread(target=gateway, daemon=True)
    t.start()
    sock, _rfile = w._connect()
    t.join(5)
    sock.close()
    server.close()
    return dict(h.split(": ", 1) for h in seen["head"][1:] if ": " in h)


def _no_device_headers(h):
    # X-Mystical-Tools (the video tools) is not about devices.
    return not [k for k in h if k.lower() in ("x-mystical-features", "x-mystical-device")]


def test_a_shared_ready_device_says_so_in_the_handshake(monkeypatch):
    """The offer goes only with the upgrade, and the dial remembers whether it
    made one (recheck_device compares against it)."""
    w = _worker(ws_url="ws://api.example:3001/agent")
    _device(monkeypatch)
    h = _upgrade_headers(monkeypatch, w)
    assert h["X-Mystical-Features"] == "device-runs"
    raw = h["X-Mystical-Device"]
    assert json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))) == _DEVICE
    assert h["Authorization"] == "Bearer rvd_testtoken" and h["Upgrade"] == "websocket", "the upgrade is as it was"
    assert w._offered is True
    _device(monkeypatch, setup={**_SET_UP, "user": False})
    h = _upgrade_headers(monkeypatch, w)
    assert _no_device_headers(h) and w._offered is False


# The full not-READY grid (not a Mac, no Xcode, ...) is test_device_share.py's
# test_a_device_that_is_not_ready_says_nothing: here, that the instance's switch
# and a probe that raises reach the upgrade.
def test_any_other_device_sends_neither_header_and_the_link_still_comes_up(monkeypatch):
    _device(monkeypatch)
    h = _upgrade_headers(monkeypatch, share_device=False)
    assert _no_device_headers(h) and h["Authorization"] == "Bearer rvd_testtoken"

    def broken(inst):
        raise RuntimeError("the config went away mid-read")
    monkeypatch.setattr(device_share, "handshake_headers", broken)
    h = _upgrade_headers(monkeypatch)
    assert _no_device_headers(h)
    assert h["Authorization"] == "Bearer rvd_testtoken", "the link still comes up, as a plain one"


# The offer goes only with the upgrade, so a device whose offer changed since the
# dial (Set up, Remove, a probe that failed cold and has since lapsed, a new
# Xcode) redials to say so: at once after Set up or Remove (rivendell.redial,
# from the dashboard), else within a minute (the progress thread).

def _recheck(monkeypatch, offered, status="connected", **inst):
    """recheck_device on a worker in `status` that did (or didn't) offer this
    device at its dial: whether it dropped the link to redial."""
    w = _worker(**inst)
    w.status, w._offered = status, offered
    dropped = []
    monkeypatch.setattr(w, "_drop_connection", lambda: dropped.append(1))
    w.recheck_device()
    return bool(dropped)


def test_a_live_link_redials_when_this_devices_offer_changed(monkeypatch):
    monkeypatch.setattr(device_share, "setup_state", lambda *a, **k: _SET_UP)
    ready = {"on": True}
    monkeypatch.setattr(device_share, "handshake_headers",
                        lambda inst: ["X-Mystical-Features: device-runs"] if ready["on"] else [])
    assert _recheck(monkeypatch, offered=False) is True      # it became READY after the dial
    assert _recheck(monkeypatch, offered=True) is False
    ready["on"] = False
    assert _recheck(monkeypatch, offered=True) is True       # Remove, or the hidden user went

    def broken(inst):
        raise RuntimeError("dscl went away")
    monkeypatch.setattr(device_share, "handshake_headers", broken)
    assert _recheck(monkeypatch, offered=True) is False, "a check that raises keeps the link"


def test_the_device_is_not_probed_when_the_answer_cannot_change(monkeypatch):
    """Only a live link is looked at, since any other dial asks afresh. The 60 s
    look asks only the cheap setup_state while Set up isn't all there: no device
    can be READY without it, and the probe holds the facts' lock for up to 10 s
    a binary — a link that offered the device still redials. A device not
    shared is not even asked about its setup."""
    monkeypatch.setattr(device_share, "handshake_headers", lambda inst: pytest.fail("no probe"))
    monkeypatch.setattr(device_share, "setup_state", lambda *a, **k: {**_SET_UP, "user": False})
    for st in ("off", "connecting", "error", "auth_error"):
        assert _recheck(monkeypatch, offered=True, status=st) is False
    assert _recheck(monkeypatch, offered=False) is False
    assert _recheck(monkeypatch, offered=True) is True
    monkeypatch.setattr(device_share, "setup_state", lambda *a, **k: pytest.fail("sharing is off: nothing to ask"))
    assert _recheck(monkeypatch, offered=False, share_device=False) is False


def test_the_progress_thread_looks_at_the_device_now_and_then(monkeypatch):
    monkeypatch.setattr(rivendell, "_POLL_INTERVAL", 0.01)
    monkeypatch.setattr(rivendell, "_DEVICE_RECHECK", 0.0)
    w = _worker()
    monkeypatch.setattr(w, "recheck_device", w._stop.set)      # the first look ends the loop
    t = threading.Thread(target=w._progress_loop, daemon=True)
    t.start()
    t.join(5)
    assert w._stop.is_set() and not t.is_alive()


def test_api_calls_can_carry_extra_headers(monkeypatch):
    """Device calls add X-Mystical-Device-Id to the bearer; a plain call is as before."""
    seen = []

    class Reply:
        def read(self):
            return b"{}"

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=None: seen.append(req) or Reply())
    w = _worker()
    dev = {"X-Mystical-Device-Id": "7c50be1739dfacbb"}
    w._api("/plugin/device-run-requests/r1/result", {"ok": True}, headers=dev)
    w._api("/plugin/device-run-requests")
    w._api_put_bytes("/plugin/device-run-requests/r1/screens/1", b"png", "application/octet-stream", headers=dev)
    w._api_put_bytes("/plugin/meetings/r2/frame", b"jpg", "image/jpeg")
    with_id, plain_get, put_with_id, plain_put = seen
    for req in (with_id, put_with_id):
        assert req.get_header("X-mystical-device-id") == "7c50be1739dfacbb"
        assert req.get_header("Authorization") == "Bearer rvd_testtoken"
    assert with_id.get_header("Content-type") == "application/json"
    assert put_with_id.get_header("Content-type") == "application/octet-stream"
    for req in (plain_get, plain_put):
        assert req.get_header("X-mystical-device-id") is None
        assert req.get_header("Authorization") == "Bearer rvd_testtoken"
