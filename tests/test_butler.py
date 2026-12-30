"""The Butler: a chat that starts work in sessions of its own, follows them and passes on their cards."""
import json
import os
import time
from types import SimpleNamespace

import pytest

from bridge import butler, cardbind, chatplan, gateway, multi_api, queue_manager, runner, store
from tests.test_spinoffs import CHAT, runs, world  # noqa: F401 — fixtures


@pytest.fixture(autouse=True)
def _no_tasks_left():
    """The test DB is shared per worker: a task left running here would be started for real by a later
    test's boot recovery (butler.boot). A turn dated ahead (a fast clock, a queued one) would be the newest
    prompt and negative time worked in a later test's totals."""
    yield
    from contextlib import closing
    store.init()
    with closing(store._connect()) as c:
        c.execute("DELETE FROM butler_tasks")
        c.execute("DELETE FROM turns WHERE started>?", (time.time(),))


@pytest.fixture
def b(world, runs, monkeypatch):  # noqa: F811
    """A Butler on /shop, with the follow-up timer, the queue and gh faked."""
    from bridge import limits, spinoff_follow
    sent, timers = [], []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: sent.append({"sid": sid, **kw}) or "q1")

    class Timer:
        def __init__(self, delay, fn, args=()):
            self.fn, self.args, self.daemon = fn, args, False
            timers.append(self)

        def start(self):
            pass

        def cancel(self):
            pass
    monkeypatch.setattr(butler.threading, "Timer", Timer)
    monkeypatch.setattr(spinoff_follow, "_gh_pr", lambda cwd, branch: None)
    monkeypatch.setattr(runner, "bridge_status", lambda chat_id: {})
    monkeypatch.setattr(limits, "parked", lambda: {})
    for d in (butler._pending, butler._timers, butler._asks):
        d.clear()
    real = runner.start_streaming_job

    def start(chat_id, prompt, images, project=None, session_id=None, origin=None, flow=None, flow_by=None, **kw):
        if flow:
            return real(chat_id, prompt, images, project=project, session_id=session_id, origin=origin, flow=flow,
                        flow_by=flow_by, **kw)
        runs.append({"sid": session_id, "prompt": prompt, "project": project, "flow": None, **kw})
        return SimpleNamespace(refusal=None)
    monkeypatch.setattr(runner, "start_streaming_job", start)
    s = store.create_session(CHAT, "/shop", cwd=world.shop)
    butler.elevate(s)

    def fire():
        for t in list(timers):
            t.fn(*t.args)
        timers.clear()
    return SimpleNamespace(s=store.get_session(s["id"]), sent=sent, timers=timers, fire=fire, runs=runs, world=world)


class FakeJob:
    def __init__(self, sid, pending=()):
        self.id, self.store_session_id, self.status = "job" + sid[:6], sid, "running"
        self.pending, self.answered, self.interrupted, self.last_at = list(pending), [], False, time.time()
        self.bg_tasks = {}

    def respond(self, rid, behavior="allow", answers=None, message=None, images=None, expect=None):
        entry = next((p for p in self.pending if p["request_id"] == rid), None)
        if entry is None or not cardbind.fits(self, entry, expect):
            return False
        self.pending = [p for p in self.pending if p["request_id"] != rid]
        self.answered.append((rid, behavior, answers, message))
        return True

    def interrupt(self):
        self.interrupted = True
        return True


def _end(sid, status="done", result="Pushed it."):
    tid = f"t-{os.urandom(4).hex()}"
    store.start_turn(sid, tid, "go", None)
    store.append_event(sid, tid, {"type": "result", "result": result})
    store.finish_turn(tid, status, 0, 1)
    return SimpleNamespace(store_session_id=sid, interrupted=False)


# --- what a Butler is -------------------------------------------------------------

def test_a_chat_becomes_a_butler_and_gets_the_butler_tools_instead_of_becoming_one(b, world):
    names = gateway.tool_names(b.s)
    assert {"butler_start", "butler_tell", "butler_status", "butler_task", "butler_answer"} <= names
    assert "become_butler" not in names
    plain = store.create_session(CHAT, "/shop", cwd=world.shop)
    assert "become_butler" in gateway.tool_names(plain) and "butler_start" not in gateway.tool_names(plain)
    assert "become_butler" not in gateway.tool_names({**plain, "parent_session": b.s["id"]})   # a helper can't
    # A chat can elevate itself through its tool.
    plain = store.create_session(CHAT, "/shop", cwd=world.shop)
    out = gateway._call(plain, "become_butler", {})
    assert "now a Butler" in out["content"][0]["text"]
    assert butler.meta(store.get_session(plain["id"]))["by"] == "agent"
    refused = gateway._call(store.create_session(CHAT, "/shop", cwd=world.shop), "butler_start", {"tasks": []})
    assert refused.get("isError") and "isn't a Butler" in refused["content"][0]["text"]
    # A Butler's run carries its note and no editing tools.
    assert butler.NOTE in runner._compose_system_prompt(butler=True)
    assert butler.NOTE not in runner._compose_system_prompt()
    cmd = runner._base_cmd("hi", CHAT, stream=True, interactive=True, claude_session_id="c" * 8, new_session=True,
                           disabled_tools=["Edit", "Write"], butler=True)
    assert "Edit" in cmd[cmd.index("--disallowedTools") + 1]
    # Nor can it arm a session timer: a Claude cron lives in the process of one turn, which exits when the
    # turn does, so the check it promised ("at 16:34 I'll check…") never ran (Ranker, 2026-12-27).
    assert {"CronCreate", "CronDelete", "CronList"} <= set(butler.DENIED)    # runner adds DENIED to a Butler's run
    assert "CronCreate" in butler.NOTE and "wait_for" in butler.NOTE and "butler_start" in butler.NOTE
    # A task can't be a Butler, nor a helper.
    butler.add(b.s, [{"title": "Fix the voucher", "brief": "x", "flow": "fix"}])
    (t,) = butler.tasks(b.s["id"])
    child = store.get_session(t["session"])
    assert butler.refusal(child) and "Butler's task" in butler.refusal(child)
    assert butler.refusal({**b.s, "parent_session": "x"})


# --- tasks ------------------------------------------------------------------------

def test_tasks_start_in_their_own_sessions_and_code_work_gets_its_own_worktree(b, world):
    made = butler.add(b.s, [{"title": "Fix the voucher", "brief": "It drops on return.", "flow": "fix"},
                            {"title": "Release 2.4", "brief": "Switch release branch, pull, tag."}])
    assert [t["state"] for t in made] == ["running", "running"]
    fix, rel = (store.get_session(t["session"]) for t in made)
    assert fix["origin"] == rel["origin"] == "butler" and fix["title"] == "Fix the voucher"
    assert os.path.realpath(fix["cwd"]) != world.shop and ".worktrees" in fix["cwd"]   # its own checkout
    assert os.path.realpath(rel["cwd"]) == world.shop                                    # no code work: the project's own
    first = b.runs[0]
    assert "It drops on return." in first["prompt"] and "wait_for" in first["prompt"] and "chat_plan" in first["prompt"]
    assert first["sent_by"] == butler.SENT_BY and first["flow"] == "fix"
    # The bot never routes your message into a Butler's task.
    t = made[1]
    store.touch_session(t["session"])
    assert store.latest_session(CHAT, "/shop")["id"] != t["session"]
    # Another project is placed by name.
    (t,) = butler.add(b.s, [{"title": "Board sync", "brief": "x", "project": "ainurdev/rivendell"}])
    assert t["project"] == "/ainur/rivendell"
    assert os.path.realpath(store.get_session(t["session"])["cwd"]) == world.riv


def test_a_task_after_another_waits_and_starts_when_that_one_is_done(b):
    first, second = butler.add(b.s, [{"title": "Migrate", "brief": "m"}, {"title": "Backfill", "brief": "b", "after": 1}])
    assert second["state"] == "waiting" and second["session"] is None
    assert "starts after #1" in butler.view_task(second)["label"]
    butler.tell(b.s, "2", "also the docs")                      # telling one that hasn't started adds to its brief
    assert "also the docs" in butler.task(second["id"])["brief"]
    butler.update(b.s, "1", "done", "merged")
    assert butler.task(second["id"])["state"] == "running" and len(b.runs) == 2


def test_more_than_the_running_cap_wait_queued_and_start_as_slots_free(b, monkeypatch):
    monkeypatch.setattr(butler, "MAX_RUNNING", 2)
    made = butler.add(b.s, [{"title": f"Task {i}", "brief": "x"} for i in range(3)])
    assert [t["state"] for t in made] == ["running", "running", "queued"]
    assert butler.view_task(made[2])["label"] == "starts when a slot frees"
    butler.update(b.s, "1", "done")
    assert butler.task(made[2]["id"])["state"] == "running"


def _turn_over(t, status="done"):
    """The task's turn ends as the runner reports it."""
    _end(t["session"], status=status)
    butler.turn_ended(SimpleNamespace(store_session_id=t["session"], id="", status=status, interrupted=False,
                                      events=[], result="", sent_by=butler.SENT_BY), False)


def test_a_task_whose_turn_ended_gives_its_slot_to_the_next_before_the_butler_reviews_it(b, monkeypatch):
    """The cap counted every task not marked done, so ready work sat queued for hours behind ended ones while
    0 to 4 were in a turn (Elvou, 2026-12-26)."""
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    one, two, three = butler.add(b.s, [{"title": x, "brief": "x"} for x in "ABC"])
    assert (two["state"], three["state"]) == ("queued", "queued")
    _turn_over(one)
    assert butler.task(two["id"])["state"] == "running"             # no word from the Butler was needed
    assert butler.task(one["id"])["state"] == "running"             # and it is still the Butler's to judge
    assert butler.task(three["id"])["state"] == "queued"            # one slot, one start


@pytest.mark.parametrize("why", ["a turn", "its checks", "a limit", "an error", "a question"])
def test_a_task_still_at_work_or_about_to_go_on_keeps_its_slot(b, monkeypatch, why):
    from bridge import check_waits
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    one, two = butler.add(b.s, [{"title": x, "brief": "x"} for x in "AB"])
    sid = one["session"]
    if why == "a turn":
        monkeypatch.setattr(runner, "live_job", lambda s: FakeJob(s) if s == sid else None)
    if why == "its checks":
        monkeypatch.setattr(check_waits, "pending", lambda s: {"kind": "checks", "checks": []} if s == sid else None)
    if why in ("a limit", "a question"):
        st = {"a limit": "parked", "a question": "asking"}[why]
        monkeypatch.setattr(runner, "bridge_status", lambda chat: {sid: {"state": st}})
    _turn_over(one, "error" if why == "an error" else "done")
    assert butler.task(two["id"])["state"] == "queued"


def test_a_task_after_another_still_waits_for_the_butlers_done(b):
    first, second = butler.add(b.s, [{"title": "Migrate", "brief": "m"}, {"title": "Backfill", "brief": "b", "after": 1}])
    _turn_over(first)
    assert butler.task(second["id"])["state"] == "waiting"


def test_a_task_that_cant_start_fails_with_why_and_the_butler_hears(b, monkeypatch):
    for rows, said in (([], "at least one"), ([{"title": " "}], "no title"),
                       ([{"title": "a", "project": "nowhere-at-all"}], "No project"),
                       ([{"title": "a", "after": 1}], "earlier task"),
                       ([{"title": "a", "node": "gondor"}], "No paired machine")):
        with pytest.raises(butler.Refused, match=said):
            butler.add(b.s, rows)
    monkeypatch.setattr(runner, "start_streaming_job", lambda *a, **k: SimpleNamespace(refusal="busy machine"))
    (t,) = butler.add(b.s, [{"title": "x", "brief": "y"}])
    t = butler.task(t["id"])
    assert t["state"] == "failed" and "busy machine" in t["note"]
    assert len(b.timers) == 1


# --- the board ----------------------------------------------------------------------

def test_the_board_shows_each_tasks_plan_as_steps_and_its_cards_with_its_session(b, monkeypatch):
    (t,) = butler.add(b.s, [{"title": "Fix the voucher", "brief": "x", "flow": "fix"}])
    child = store.get_session(t["session"])
    from bridge import chat_images
    chatplan._write(chat_images.root_of(child["cwd"]), child["id"], [
        {"title": "Reproduce", "status": "completed"},
        {"title": "Fix", "status": "in_progress", "substeps": [{"title": "patch", "status": "completed"}]},
        {"title": "Push and PR", "status": "pending"}], "tool")
    job = FakeJob(child["id"], [{"request_id": "r1", "kind": "permission", "tool_name": "Bash",
                                 "summary": "git push origin fix/voucher", "input": {"command": "git push"}}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == child["id"] else None)
    v, status = multi_api.get("butler", {"session": [b.s["id"]]}, CHAT)
    assert status == 200
    (row,) = v["tasks"]
    assert row["plan"]["done"] == 1 and row["plan"]["total"] == 3
    assert [x["status"] for x in row["plan"]["steps"]] == ["completed", "in_progress", "pending"]
    assert row["plan"]["steps"][1]["substeps"] == [{"title": "patch", "status": "completed"}]
    assert row["live"] == "needs" and "git push" in row["label"]
    (card,) = row["cards"]
    assert card["request_id"] == "r1" and card["job_id"] == job.id
    assert row["session"] == child["id"] and row["session_title"] == "Fix the voucher"   # the card links to its chat
    assert v["needs"] == 1 and v["counts"]["needs"] == 1
    # Your tap on the board answers the child's card directly.
    body, status = multi_api.post("butler/respond", {"session_id": b.s["id"], "task": t["id"], "request_id": "r1",
                                                     "behavior": "deny", "message": "not that"}, CHAT)
    assert status == 200 and job.answered == [("r1", "deny", None, "not that")]
    _, status = multi_api.post("butler/respond", {"session_id": b.s["id"], "task": t["id"], "request_id": "r1"}, CHAT)
    assert status == 409


def test_the_butler_answers_a_question_never_a_permission_tells_and_cancels(b, monkeypatch):
    (t,) = butler.add(b.s, [{"title": "x", "brief": "y"}])
    job = FakeJob(t["session"], [{"request_id": "p1", "kind": "permission", "tool_name": "Bash"}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    with pytest.raises(butler.Refused, match="no open question"):
        butler.answer(b.s, "1", [{"labels": ["yes"]}])
    job.pending.append({"request_id": "q1", "kind": "question", "questions": [{"question": "Which env?", "header": "Env"}]})
    job.pending[-1]["questions"][0]["options"] = [{"label": "staging"}, {"label": "production"}]
    tid = "choice-" + os.urandom(6).hex()
    store.start_turn(b.s["id"], tid, "#1 use staging", None)
    store.finish_turn(tid, "done", None, None)
    said = butler.answer(b.s, "1", [{"header": "Env", "labels": ["staging"]}], "q1", tid)
    assert "staging" in said and job.answered[0][0] == "q1"
    assert "The Butler answered" in butler.task(t["id"])["note"]
    # Telling a task steers its running turn, or queues its next.
    steered = []
    monkeypatch.setattr(runner, "steer", lambda sid, text, imgs=None, sent_by=None, **k: steered.append(text) or True)
    assert "running turn" in butler.tell(b.s, "1", "use the staging DB")
    assert "use the staging DB" in steered[0]
    monkeypatch.setattr(runner, "steer", lambda sid, text, imgs=None, sent_by=None, **k: False)
    assert "Queued" in butler.tell(b.s, "1", "and the EU region")
    assert b.sent[-1]["sid"] == t["session"] and b.sent[-1]["sent_by"] == butler.SENT_BY
    # Cancel stops its running turn.
    butler.update(b.s, "x", "cancelled")
    assert job.interrupted and butler.task(t["id"])["state"] == "cancelled"


def test_telling_a_task_that_waits_on_its_question_answers_that_question(b, monkeypatch):
    """A turn blocked on its own question card can't read a steer: the Butler's words
    sat behind the card and the child never moved (user segmentation, 2026-12-21)."""
    (t,) = butler.add(b.s, [{"title": "x", "brief": "y"}])
    qs = [{"header": h, "question": h + "?", "options": [{"label": "a"}, {"label": "b"}]}
          for h in ("Failure", "Reference", "Seed", "Full")]
    job = FakeJob(t["session"], [{"request_id": "q1", "kind": "question", "questions": qs},
                                 {"request_id": "p1", "kind": "permission", "tool_name": "Bash"}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    steered = []
    monkeypatch.setattr(runner, "steer", lambda sid, text, imgs=None, sent_by=None, **k: steered.append(text) or True)
    out = butler.tell(b.s, "1", "Try every target; check builds from staging.")
    assert "question" in out and not steered
    ((rid, behavior, answers, _msg),) = job.answered
    assert rid == "q1" and [a["header"] for a in answers] == ["Failure", "Reference", "Seed", "Full"]
    assert "Try every target" in answers[0]["notes"] and all(a["notes"] for a in answers)
    assert [p["request_id"] for p in job.pending] == ["p1"]          # a permission stays yours


def test_becoming_a_butler_gives_it_a_turn_of_its_own_to_start_the_work(b, world):
    """It said it would start sessions, then its turn ended with nothing to start them:
    butler_start only exists from its next turn, and nothing gave it one (2026-12-21, twice)."""
    plain = store.create_session(CHAT, "/shop", cwd=world.shop)
    out = gateway._call(plain, "become_butler", {})["content"][0]["text"]
    assert "next turn" in out
    (q,) = [x for x in b.sent if x["sid"] == plain["id"]]
    assert q["sent_by"] == butler.FOLLOW_SENT_BY and "butler_start" in q["prompt"]
    gateway._call(store.get_session(plain["id"]), "become_butler", {})   # already one: no second turn
    assert len([x for x in b.sent if x["sid"] == plain["id"]]) == 1


def test_a_board_of_finished_tasks_reads_git_for_a_few_of_them_at_a_time(b, monkeypatch):
    """Each board read ran git for every finished task: 54 of them made a read take 4.4 s, polled
    every 4 s, so a card came late and an answered one stayed up (Ranker, 2026-12-23)."""
    from bridge import spinoff_follow
    monkeypatch.setattr(butler, "MAX_RUNNING", 20)
    made = butler.add(b.s, [{"title": f"t{i}", "brief": "y" * 900} for i in range(9)])
    for t in made[1:]:
        butler._set(t["id"], state="done")
    read = []
    monkeypatch.setattr(spinoff_follow, "facts", lambda sid, **kw: read.append(sid) or {"branch": "b-" + sid[:4]})
    live = butler.task(made[0]["id"])["session"]

    def board():
        read.clear()
        return {r["id"]: r for r in butler.view(b.s)["tasks"]}
    rows = board()
    assert live in read and len(read) == 1 + butler.FINISHED_READS
    assert len(rows) == 9 and max(len(r["brief"]) for r in rows.values()) <= butler.BOARD_BRIEF
    for _ in range(3):
        rows = board()
    assert read == [live] and all(r["branch"] for r in rows.values())      # all filled in, then kept
    # A finished task whose session runs again and asks shows its card at once.
    t = butler.task(made[4]["id"])
    job = FakeJob(t["session"], [{"request_id": "q9", "kind": "question", "questions": [{"question": "Which?", "header": "W"}]}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job if sid == t["session"] else None)
    assert [c["request_id"] for c in board()[t["id"]]["cards"]] == ["q9"]
    # One that moves is read again, not served from before.
    butler._set(made[5]["id"], note="reopened")
    assert board()[made[5]["id"]]["note"] == "reopened"


# --- hearing back ---------------------------------------------------------------------

def test_children_that_stop_close_together_make_one_follow_turn_once(b, monkeypatch):
    a, c = butler.add(b.s, [{"title": "A", "brief": "a"}, {"title": "C", "brief": "c"}])
    butler.turn_ended(_end(a["session"], result="Done: PR #4."), resumed=False)
    butler.turn_ended(_end(c["session"]), resumed=False)
    assert len(b.timers) == 1
    b.fire()
    (turn,) = b.sent
    assert turn["sid"] == b.s["id"] and turn["sent_by"] == butler.FOLLOW_SENT_BY
    assert "2 tasks of yours moved" in turn["prompt"] and "#1 “A” [stopped]" in turn["prompt"]
    assert "Done: PR #4." in turn["prompt"]
    assert turn["label"] == "#1 “A” stopped, #2 “C” stopped" and turn["text"] == turn["prompt"]   # what its queue row says
    butler.queue_follow(b.s["id"], a["id"], "again")    # nothing new: told once
    b.fire()
    assert len(b.sent) == 1
    # A child's card reaches its Butler.
    (t,) = butler.add(b.s, [{"title": "x", "brief": "y"}])
    job = FakeJob(t["session"], [{"request_id": "q1", "kind": "question", "questions": [{"question": "Ship it?"}]}])
    monkeypatch.setattr(runner, "live_job", lambda sid: job)
    butler.asked(t["session"], "question", "Ship it?")
    b.fire()
    turn = b.sent[-1]
    assert "ASKS: Ship it? (card q1)" in turn["prompt"]


def test_after_a_restart_running_tasks_are_reported_once_and_queued_ones_start(b, monkeypatch):
    monkeypatch.setattr(butler, "MAX_RUNNING", 1)
    a, c = butler.add(b.s, [{"title": "A", "brief": "a"}, {"title": "C", "brief": "c"}])
    _end(a["session"])
    butler.boot()
    b.fire()
    assert any("#1 “A” [stopped]" in s["prompt"] for s in b.sent)


# --- reachable ----------------------------------------------------------------------

def test_a_message_of_yours_goes_ahead_of_the_butlers_own_follow_turns():
    started = []
    q = queue_manager.PreviewQueue(lambda it: started.append(it.text) or None)   # busy: nothing starts
    kw = dict(images=[], model=None, effort=None, permission_mode=None, width=0, sel=[], surface="x", chat_id=1, project="/")
    q.enqueue("s", text="follow", prompt="follow", sent_by=queue_manager._FOLLOW_LAST, **kw)
    q.enqueue("s", text="mine", prompt="mine", **kw)
    assert started[-1] == "mine"
    # And folds into a running Butler turn; its own turns never steer.
    steered = []
    q = queue_manager.PreviewQueue(lambda it: None, steer_fn=lambda sid, t, i, **k: steered.append(t) or True,
                                   prefer_steer_fn=lambda sid: True)
    kw = dict(images=[], model=None, effort=None, permission_mode=None, width=0, sel=[], surface="x", chat_id=1, project="/")
    q.enqueue("s", text="look at the logs too", prompt="look at the logs too", **kw)
    assert steered == ["look at the logs too"]
    assert q.snapshot("s")["items"][0]["status"] == "done"
    q.enqueue("s", text="news", prompt="news", sent_by=queue_manager._FOLLOW_LAST, **kw)   # its own turns never steer
    assert steered == ["look at the logs too"]


# --- routes, new chats and other machines ----------------------------------------------

def test_the_new_chat_screen_can_make_a_butler_and_any_chat_can_elevate_from_the_board(b, world):
    plain = store.create_session(CHAT, "/shop", cwd=world.shop)
    body, status = multi_api.post("butler/elevate", {"session_id": plain["id"]}, CHAT)
    assert status == 200 and body["butler"]["id"] == plain["id"]
    assert butler.is_butler_id(plain["id"])
    body, status = multi_api.post("butler/step-down", {"session_id": plain["id"]}, CHAT)
    assert status == 200 and not butler.is_butler_id(plain["id"])
    # Its session brief says Butler, and a task links back.
    from bridge.miniapp.server import _session_brief
    (t,) = butler.add(b.s, [{"title": "x", "brief": "y"}])
    assert _session_brief(store.get_session(b.s["id"]))["butler"] is True
    kid = _session_brief(store.get_session(t["session"]))
    assert kid["butler"] is False and kid["butler_of"] == {"butler": b.s["id"], "title": b.s["title"] or "Butler",
                                                          "task": t["id"], "seq": 1}
    # A new Butler gets a placeholder its first turn renames.
    s = store.create_session(CHAT, "/shop", cwd=world.shop)
    butler.elevate(s)
    butler.placeholder(store.get_session(s["id"]))
    got = store.get_session(s["id"])
    assert (got["title"], got["title_source"]) == ("Butler · shop", "auto")   # the titler still names it
    store.rename(s["id"], "Release train")
    butler.placeholder(store.get_session(s["id"]))                            # a name it has stays
    assert store.get_session(s["id"])["title"] == "Release train"


def test_a_butler_on_another_machine_is_asked_there(b, world, monkeypatch):
    from bridge import node_client
    mirror = store.upsert_mirror(CHAT, "abcdef1234567890", "/shop", "Butler", time.time(), time.time(),
                                 {"id": "gondor", "project": {}, "remote": {"gondor": "abcdef1234567890"}})
    assert mirror == "new"
    store.set_session_field("abcdef1234567890", "butler", json.dumps({"by": "mirror"}))
    calls = []

    def api(node, method, path, body=None, timeout=0, query=""):
        calls.append((node, method, path, body, query))
        return {"butler": {"id": "abcdef1234567890"}, "tasks": [{"id": "t1"}]}
    monkeypatch.setattr(node_client, "api", api)
    v, status = multi_api.get("butler", {"session": ["abcdef1234567890"]}, CHAT)
    assert status == 200 and v["tasks"] == [{"id": "t1"}]
    assert calls[-1][:3] == ("gondor", "GET", "/local/butler") and calls[-1][4] == "session=abcdef1234567890"
    multi_api.post("butler/respond", {"session_id": "abcdef1234567890", "task": "t1", "request_id": "r"}, CHAT)
    assert calls[-1][1:3] == ("POST", "/local/butler/respond") and calls[-1][3]["request_id"] == "r"

    def down(*a, **k):
        raise node_client.NodeError("offline", 0)
    monkeypatch.setattr(node_client, "api", down)
    v, status = multi_api.get("butler", {"session": ["abcdef1234567890"]}, CHAT)
    assert status == 503 and v["offline"]


def test_wait_for_takes_a_ci_run(world, monkeypatch):
    from bridge import timed_waits
    monkeypatch.setattr(timed_waits, "_path", lambda: os.path.join(world.base, "waits.json"))
    monkeypatch.setattr(timed_waits, "_ensure_thread", lambda: None)
    monkeypatch.setattr(timed_waits, "_waits", {})      # not left behind: a later test's restart would watch it for good
    s = store.create_session(CHAT, "/shop", cwd=world.shop)
    said = timed_waits.add(s, {"kind": "run", "run": "https://github.com/acme/shop/actions/runs/123/job/9", "then": "report"})
    assert "CI run 123" in said
    w = timed_waits.pending(s["id"])
    assert (w["run"], w["repo"]) == ("123", "acme/shop")
    assert "must be" in timed_waits.add(s, {"kind": "run", "run": "nope", "then": "x"})
    monkeypatch.setattr(timed_waits, "_run_state", lambda w: "success")
    assert timed_waits._done(w) == "CI run 123 finished: success."


def test_a_task_takes_its_butlers_git_level_and_mode(b, world):
    """2026-12-14: a Butler at PUSH on another machine, its tasks new chats there with no level
    of their own: each fell to ASK and every commit and push asked. And its mode likewise."""
    from bridge import gitlevel
    gitlevel.put("chat", b.s["id"], "push")
    store.set_permission_mode(b.s["id"], "bypassPermissions")
    butler.add(b.s, [{"title": "Fix the cart"}])
    t = butler.tasks(b.s["id"])[0]
    assert gitlevel.resolve(t["session"], "/shop")[0] == "push"
    assert store.get_session(t["session"])["permission_mode"] == "bypassPermissions"

    gitlevel.put("chat", b.s["id"], "commit")
    assert butler.sync_levels(b.s["id"]) == 1
    assert gitlevel.resolve(t["session"], "/shop")[0] == "commit", "a later pick on the Butler holds for its tasks"
    gitlevel.put("chat", b.s["id"], None)
    butler.sync_levels(b.s["id"])
    assert gitlevel.load()["chats"].get(t["session"]) is None, "cleared with it: the project's level decides again"
    # A Butler in plan mode doesn't hand plan to its tasks.
    store.set_permission_mode(b.s["id"], "plan")
    butler.add(b.s, [{"title": "Fix the cart"}])
    t = butler.tasks(b.s["id"])[-1]
    assert store.get_session(t["session"])["permission_mode"] != "plan"


# --- pinned Butlers ---

def test_a_pinned_butler_is_a_named_card_with_how_it_stands(b, monkeypatch):
    assert butler.pins(CHAT) == {"butlers": []}                                # a Butler isn't pinned until you pin it
    body, code = butler.post("butler/pin", {"on": True, "name": "  NR   office "}, b.s)
    assert code == 200 and body["butler"]["pinned"] is True and body["butler"]["name"] == "NR office"
    s = store.get_session(b.s["id"])
    assert butler.meta(s)["by"] == "you"               # nothing else in its meta is lost
    a, c2 = butler.add(s, [{"title": "Cut CI cost", "brief": "x"}, {"title": "Fix login", "brief": "y"}])
    job = FakeJob(c2["session"], pending=[{"request_id": "r1", "kind": "question", "questions": [{"question": "Which period?"}]}])
    monkeypatch.setattr(butler, "_job_of", lambda t: job if t["session"] == c2["session"] else None)
    (card,) = butler.pins(CHAT)["butlers"]
    assert card["id"] == s["id"] and card["name"] == "NR office" and card["project"] == "/shop"
    assert card["needs"] == 1 and card["state"] == "ask" and "asks: Which period?" in card["line"]
    assert len(card["segs"]) == 2 and "ask" in card["segs"]
    butler.post("butler/pin", {"on": True, "name": ""}, s)                     # an empty name clears it, the pin stays
    assert butler.pins(CHAT)["butlers"][0]["name"] == ""
    butler.post("butler/pin", {"on": False}, store.get_session(s["id"]))
    assert butler.pins(CHAT) == {"butlers": []}
    assert butler.post("butler/pin", {"on": True}, store.create_session(CHAT, "/shop"))[1] == 400   # not a Butler


def test_a_pinned_butler_wears_an_image_of_its_own(b, monkeypatch, tmp_path):
    import base64
    monkeypatch.setattr(butler, "ICON_DIR", str(tmp_path / "icons"))
    card = lambda: next(c for c in butler.pins(CHAT)["butlers"] if c["id"] == b.s["id"])  # noqa: E731
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 40
    body, code = butler.post("butler/pin", {"on": True, "logo_data": base64.b64encode(png).decode()}, b.s)
    name = body["butler"]["logo"]
    assert code == 200 and name.endswith(".png") and butler.icon(name) == (png, "image/png")
    assert card()["logo"] == name
    s = store.get_session(b.s["id"])
    butler.post("butler/pin", {"on": True, "name": "NR"}, s)                   # a rename leaves the image alone
    assert card()["logo"] == name
    s = store.get_session(b.s["id"])
    assert butler.post("butler/pin", {"on": True, "logo_data": base64.b64encode(b"not a picture").decode()}, s)[1] == 400
    butler.post("butler/pin", {"on": True, "logo_data": ""}, s)                # "" takes it off
    assert card()["logo"] == ""
    assert butler.icon("../../etc/passwd") is None


# --- pinning a Butler that lives on another machine ---

class _Arda:
    """node_client.api as the node 'arda': it lists a Butler of its own and sends its board."""

    def __init__(self, sid):
        self.sid, self.up, self.calls = sid, True, []
        self.board = {"butler": {"id": sid, "title": "apex Butler", "since": 1.0, "by": "you", "busy": False,
                                 "pinned": False, "name": "", "logo": "theirs.png"},
                      "tasks": [{"id": "t1", "seq": 1, "title": "Cut CI cost", "state": "running", "live": "working",
                                 "cards": [], "plan": None, "label": "reading logs"},
                                {"id": "t2", "seq": 2, "title": "Old", "state": "done", "live": "done", "cards": []}],
                      "counts": {}, "needs": 0, "max_running": 6}

    def api(self, node, method, path, body=None, timeout=15, query=""):
        from bridge import node_client
        self.calls.append((node, method, path, body, timeout))
        if not self.up:
            raise node_client.NodeError("offline", 0)
        if path == "/local/sessions":
            now = time.time()
            return {"sessions": [{"id": self.sid, "title": "apex Butler", "project": "/apex", "origin": "dashboard",
                                  "created": now - 100, "updated": now - 50, "archived": 0, "butler": True}]}
        if path == "/local/projects":
            return {"remotes": {}}
        if path == "/local/butler":
            return self.board
        raise AssertionError(f"unexpected {method} {path}")


@pytest.fixture
def arda(b, monkeypatch, tmp_path):
    """This machine paired with 'arda', whose Butler is mirrored here by a real list sync."""
    import uuid
    from bridge import node_client, node_mirror, node_trust
    d = tmp_path / "hub"
    d.mkdir()
    monkeypatch.setattr(node_trust, "state_dir", lambda: str(d))
    monkeypatch.setattr(node_client, "_online", {})
    monkeypatch.setattr(node_mirror, "_listed", {})
    monkeypatch.setattr(node_mirror, "_synced", {})
    monkeypatch.setattr(butler, "ICON_DIR", str(tmp_path / "icons"))
    monkeypatch.setattr(butler, "_boards", {})
    node_trust.add_remote({"id": "arda", "name": "arda", "host": "192.168.1.9", "port": 8792, "transport": "lan",
                           "fingerprint": "f" * 64, "secret": "s" * 64})
    node = _Arda(uuid.uuid4().hex)
    monkeypatch.setattr(node_client, "api", node.api)
    node_mirror.sync_list(CHAT, "arda", local=(set(), {}, {}))
    assert butler.is_butler(store.get_session(node.sid)), "the mirror is a Butler here"
    return node


def test_an_older_nodes_board_gives_its_cards_commands_here(arda):
    """The board and the Retrospective, as code before `cmd` sends them: raw input, cut at 4,000."""
    long = "echo 'a  b'\n" * 60 + "git push"
    def card(**k):
        return {"request_id": "acp-1", "kind": "permission", "tool_name": "Run it", "summary": "clipped", "job_id": "j", **k}
    arda.board["tasks"][0]["cards"] = [
        card(input={"cmd": long}), card(input={"cmd": ["rm", "a b"]}), card(input={"cmd": "x" * 4000}),
        card(input={}), card(input={"filePath": "a.py"}), card(request_id="toolu_1", tool_name="Edit", input={})]
    arda.board["tasks"][0]["label"] = "wants to run clipped"
    v, code = multi_api.get("butler", {"session": [arda.sid]}, CHAT)
    assert v["tasks"][0]["label"] == "wants to run clipped"
    whole, argv, cut, none, file, edit = v["tasks"][0]["cards"]
    assert code == 200 and whole["detail"] == long and whole["cmd"]["complete"]
    assert argv["detail"] == "rm 'a b'" and argv["cmd"]["argv"]
    assert cut["cmd"]["complete"] is False
    assert none["unclear"] is True and "cmd" not in none
    assert file["unclear"] is False and "cmd" not in file
    assert "unclear" not in edit and "cmd" not in edit
    from bridge import askcmd
    # A card that may not be a command isn't said to run, here or in an older board's label.
    old = {"tasks": [{"label": "wants to run clipped", "cards": [card(input={})]}]}
    assert askcmd.board(old)["tasks"][0]["label"] == "wants your OK for clipped"
    job = type("J", (), {"pending": [card(input={})]})()
    assert butler._live({"session": "s"}, {"id": "s"}, {}, job) == ("needs", "wants your OK for clipped")
    job.pending = [card(input={"cmd": "ls"})]
    assert butler._live({"session": "s"}, {"id": "s"}, {}, job) == ("needs", "wants to run clipped")
    item = {"ref": {"request_id": "acp-1"}, "embed": {"card": {"kind": "permission", "tool_name": "Run it", "summary": "c",
                                                              "input": {"cmd": long}}}}
    assert askcmd.board({"items": [item, {"embed": None}]})["items"][0]["embed"]["card"]["detail"] == long


def _pins():
    body, code = multi_api.get("butlers", {}, CHAT)
    assert code == 200
    return body["butlers"]


def test_a_node_butler_is_pinned_here_and_never_asks_its_machine(arda):
    from bridge import node_mirror
    sid = arda.sid
    v, code = multi_api.get("butler", {"session": [sid]}, CHAT)
    assert code == 200 and v["butler"]["pinned"] is False, "the board offers PIN: it says this machine's pin"
    assert v["butler"]["logo"] == "", "its machine's image is no file of ours to serve"
    v, code = multi_api.post("butler/pin", {"session_id": sid, "on": True, "name": "AX"}, CHAT)
    assert code == 200 and v["butler"]["pinned"] is True and v["butler"]["name"] == "AX"
    assert not [c for c in arda.calls if c[1] == "POST"], "a pin is this machine's: nothing is sent there"
    assert butler.meta(store.get_session(sid))["pin"] is True
    (card,) = [c for c in _pins() if c["id"] == sid]
    assert card["remote"] and card["node"] == "arda" and card["name"] == "AX" and not card["offline"]
    assert card["segs"] == ["work"] and card["state"] == "work", "its open tasks, from its machine's board"
    assert card["line"] == "#1 Cut CI cost: reading logs"
    # The next list refresh from arda leaves the pin alone.
    node_mirror.sync_list(CHAT, "arda", local=(set(), {}, {}))
    assert butler.meta(store.get_session(sid)).get("pin") is True
    assert multi_api.get("butler", {"session": [sid]}, CHAT)[0]["butler"]["name"] == "AX"


def test_a_pinned_node_butler_outlives_its_machine_going_quiet(arda, monkeypatch):
    import base64
    from bridge import node_mirror
    sid = arda.sid
    multi_api.post("butler/pin", {"session_id": sid, "on": True}, CHAT)
    assert _pins()[0]["offline"] is False                     # its board read once, kept
    arda.up = False
    monkeypatch.setattr(butler, "_boards", {k: {**v, "tried": 0} for k, v in butler._boards.items()})
    (card,) = [c for c in _pins() if c["id"] == sid]
    assert card["offline"] and card["line"].startswith("Offline, as last seen: #1 Cut CI cost")
    # Named and given an image while that machine doesn't answer: kept here, answered here.
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 40
    v, code = multi_api.post("butler/pin", {"session_id": sid, "on": True, "name": "AX",
                                            "logo_data": base64.b64encode(png).decode()}, CHAT)
    assert code == 200 and v["butler"]["name"] == "AX" and v["butler"]["logo"].endswith(".png")
    assert butler.icon(v["butler"]["logo"]) == (png, "image/png")
    assert node_mirror._list_one(CHAT, "arda") == 0           # a refresh that fails changes nothing
    # Back online, a reload of the list still has it pinned, named, with its image.
    arda.up = True
    node_mirror.sync_list(CHAT, "arda", local=(set(), {}, {}))
    monkeypatch.setattr(butler, "_boards", {})
    (card,) = [c for c in _pins() if c["id"] == sid]
    assert card["name"] == "AX" and card["logo"] == v["butler"]["logo"] and not card["offline"]
    multi_api.post("butler/pin", {"session_id": sid, "on": False}, CHAT)
    assert not [c for c in _pins() if c["id"] == sid]


def test_a_node_butler_that_has_no_session_there_yet_pins_here(b, monkeypatch):
    from bridge import node_run
    s = store.create_session(CHAT, "/shop", cwd=b.world.shop)
    monkeypatch.setattr(node_run, "remote_of", lambda x: ("arda", "/apex") if x.get("id") == s["id"] else None)
    butler.elevate(s)
    v, code = butler.post("butler/pin", {"on": True, "name": "NX"}, store.get_session(s["id"]))
    assert code == 200 and v["butler"]["pinned"] is True and v["butler"]["name"] == "NX"
    (card,) = [c for c in butler.pins(CHAT)["butlers"] if c["id"] == s["id"]]
    assert card["node"] == "arda" and card["line"].startswith("Starts on its machine")


def test_project_shortcuts_keep_old_butlers_only_until_archived(b, monkeypatch):
    from contextlib import closing
    from bridge.dashboard import server
    monkeypatch.setattr(server.native, "refresh", lambda chat: None)
    sid = b.s["id"]
    other = store.create_session(CHAT, "/shop", cwd=b.world.shop)["id"]
    butler.set_pin(b.s, True, "AP")
    with closing(store._connect()) as db:
        db.execute("UPDATE sessions SET updated=? WHERE id IN (?,?)", (time.time() - 86400 * 90, sid, other))

    def listed(project):
        return {r["id"]: r for r in server._sessions_payload(CHAT, project)["sessions"]}

    for project in (None, "/shop"):
        rows = listed(project)
        assert rows[sid]["butler"] and rows[sid]["butler_name"] == "AP"
        assert other not in rows
    with closing(store._connect()) as db:
        db.execute("UPDATE sessions SET archived=1 WHERE id=?", (sid,))
    assert sid not in listed(None)


def test_shortcut_counts_include_archived_and_skip_the_full_board(b, monkeypatch):
    from contextlib import closing
    sid = b.s["id"]
    query = {"session": [sid], "summary": ["1"]}
    monkeypatch.setattr(butler, "get", lambda s: pytest.fail("summary built the full board"))
    assert multi_api.get("butler", query, CHAT + 1)[1] == 404
    assert multi_api.get("butler", query, CHAT) == ({"total": 0, "open": 0, "archived": 0}, 200)
    with closing(store._connect()) as db:
        states = ["running", "queued", "waiting"] + ["done"] * 300
        db.executemany("INSERT INTO butler_tasks(id,butler,seq,title,state,cleared,created,updated) "
                       "VALUES(?,?,?,?,?,?,1,1)", [(sid + str(i), sid, i, "Task", state, int(i > 200))
                                                   for i, state in enumerate(states, 1)])
    assert multi_api.get("butler", query, CHAT) == ({"total": 303, "open": 3, "archived": 103}, 200)


def test_shortcut_counts_on_updated_and_older_nodes(b, monkeypatch):
    from bridge import node_client
    monkeypatch.setattr(butler, "_remote", lambda s: ("arda", "there"))
    summary = {"total": 32, "open": 1, "archived": 30}
    board = {"butler": {"id": "there"}, "health": {"archived": 30},
             "tasks": [{"state": "running"}, {"state": "done"}]}

    def api(node, method, path, query="", **kwargs):
        assert (node, method, path, query) == ("arda", "GET", "/local/butler", "session=there&summary=1")
        return response

    monkeypatch.setattr(node_client, "api", api)
    for response in (summary, board):
        assert butler.task_counts(b.s) == (summary, 200)


def _age(ids, days):
    from contextlib import closing
    with closing(store._connect()) as db:
        db.executemany("UPDATE sessions SET updated=? WHERE id=?", [(time.time() - 86400 * days, i) for i in ids])


def test_old_tasks_of_a_listed_butler_come_apart_from_the_list(b, monkeypatch):
    """A Butler outlives the list's 30 days, so its older task chats do too, in a key only PROJECTS
    reads: every other list, and the Mini App's, keeps its cutoff."""
    from contextlib import closing
    from bridge.dashboard import server
    monkeypatch.setattr(server.native, "refresh", lambda chat: None)
    made = butler.add(b.s, [{"title": t, "brief": "x"} for t in ("Fresh", "Old", "Archived")])
    fresh, old, gone = (t["session"] for t in made)
    plain = store.create_session(CHAT, "/shop", cwd=b.world.shop)["id"]
    _age([old, gone, plain], 45)
    with closing(store._connect()) as db:
        db.execute("UPDATE sessions SET archived=1 WHERE id=?", (gone,))

    got = server._sessions_payload(CHAT, None)
    listed, aside = ({r["id"] for r in got.get(k, [])} for k in ("sessions", "old_tasks"))
    assert {b.s["id"], fresh} <= listed and not {old, gone, plain} & listed
    assert aside == {old}, "not an archived task, nor an ordinary old chat"
    (row,) = got["old_tasks"]
    assert row["butler_of"] == {"butler": b.s["id"], "title": b.s["title"] or "Butler", "task": made[1]["id"], "seq": 2}
    assert row["workspace"] and row["archived"] == 0, "a whole brief, unarchived by nobody"
    assert "old_tasks" not in server._sessions_payload(CHAT, "/shop"), "one project's list has no use for them"

    _age([old], 0)
    got = server._sessions_payload(CHAT, None)
    assert old in {r["id"] for r in got["sessions"]} and "old_tasks" not in got, "in one list, never both"

    _age([old], 45)
    with closing(store._connect()) as db:
        db.execute("UPDATE sessions SET archived=1 WHERE id=?", (b.s["id"],))
    assert "old_tasks" not in server._sessions_payload(CHAT, None), "they go with their Butler"


def test_a_nodes_old_tasks_are_mirrored_with_their_age(arda, monkeypatch):
    from bridge import node_client, node_mirror
    from bridge.dashboard import server
    monkeypatch.setattr(server.native, "refresh", lambda chat: None)
    then, real = time.time() - 86400 * 60, node_client.api

    def api(node, method, path, *a, **kw):
        out = real(node, method, path, *a, **kw)
        if path == "/local/sessions":
            out["old_tasks"] = [{"id": arda.sid + "-t", "title": "Long ago", "project": "/apex", "origin": "butler", "created": then,
                                 "updated": then, "archived": 0, "butler_of": {"butler": arda.sid, "title": "apex", "task": "t7", "seq": 7}}]
        return out
    monkeypatch.setattr(node_client, "api", api)
    node_mirror.sync_list(CHAT, "arda", local=(set(), {}, {}))
    got = server._sessions_payload(CHAT, None)
    assert arda.sid + "-t" not in {r["id"] for r in got["sessions"]}
    (row,) = [r for r in got["old_tasks"] if r["id"] == arda.sid + "-t"]
    assert row["butler_of"]["butler"] == arda.sid and row["butler_of"]["seq"] == 7 and row["mirror"]["node"] == "arda"


def test_a_read_of_the_board_asks_git_little(b, monkeypatch):
    """Every open page reads the board every 4 s. Five git runs a task, the repo's own facts among them each
    time, were 22 programs a read for four tasks and 0.7 s on a busy machine (Sentry: GET /local/butler)."""
    import subprocess
    butler.add(b.s, [{"title": t, "brief": "x", "flow": "fix"} for t in ("One", "Two", "Three")])
    butler.view(b.s)                     # from here on each branch is known
    ran, run = [], subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, *a, **k: (ran.append(tuple(cmd)), run(cmd, *a, **k))[1])
    rows = [r for r in butler.view(b.s)["tasks"] if r["session"]]
    assert len(rows) > 1 and all(r["branch"] and r["base"] and r["own_checkout"] for r in rows)
    shop = [c for c in ran if c[2] == b.world.shop]
    assert len(shop) == len(set(shop)), "what the repo says is asked once"
    assert len(ran) - len(shop) <= 2 * len(rows), "and a task's checkout: its commit, and how far it is"
