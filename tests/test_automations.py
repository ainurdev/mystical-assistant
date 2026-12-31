"""Automations: what fires them, what they check, and what they run with."""
import os
import stat
import subprocess
import threading
import time

import pytest

from bridge import automations as au, config, experimental, multi_api, runner, store


class Job:
    def __init__(self):
        self.status, self.result, self.refusal = "running", "All good.\nmore", None


@pytest.fixture
def world(tmp_path, monkeypatch):
    base = tmp_path / "base"
    proj = base / "shop"
    proj.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(proj)], check=True)
    monkeypatch.setattr(config, "BASE_PATH", str(base))
    monkeypatch.setattr(au, "_path", lambda: str(tmp_path / "auto.json"))
    monkeypatch.setattr(au, "_mem", {})
    monkeypatch.setattr(au, "WATCH_S", 0.01)
    monkeypatch.setattr(experimental, "_path", lambda: str(tmp_path / "experimental.json"))
    monkeypatch.setattr(experimental, "_cache", None)
    monkeypatch.setattr(config, "TOKEN", "")
    experimental.set_enabled(True)
    store.init()
    runs = []

    def start(chat_id, prompt, images, **kw):
        job = Job()
        runs.append({"prompt": prompt, "job": job, **kw})
        return job
    monkeypatch.setattr(runner, "start_streaming_job", start)
    return {"proj": str(proj), "runs": runs}


def timer(**kw):
    return {"kind": "timer", "every": 10, "check": {"kind": "none"}, **kw}


def make(**kw):
    return au.save({"name": "Weather", "prompt": "Check it", "project": "/shop", "trigger": timer(), **kw})


def finish(world, i=-1):
    world["runs"][i]["job"].status = "done"
    deadline = time.time() + 3
    while time.time() < deadline and any(m.get("job") for m in au._mem.values()):
        time.sleep(0.02)
    with au._lock:        # the watcher lets the job go first and saves the run after, in one hold of this
        pass


def test_refusals_say_what_to_change(world):
    """Each refusal names what to change: one case per check save makes."""
    for change, word in [
        ({"name": " "}, "name"), ({"prompt": ""}, "should do"), ({"project": ""}, "project"),
        ({"project": "../.."}, "project"), ({"project": "/nope"}, "project"),
        ({"trigger": {"kind": "soon"}}, "when"), ({"trigger": timer(every=0)}, "1 minute"),
        ({"trigger": timer(check={"kind": "command"})}, "command"), ({"trigger": timer(check={"kind": "script"})}, "script"),
        ({"trigger": timer(check={"kind": "script", "script": "/etc/x.sh"})}, "outside"),
        ({"trigger": {"kind": "daily", "count": 0}}, "48"),
        ({"trigger": {"kind": "daily", "count": 2, "start": "18:00", "end": "09:00"}}, "after"),
        ({"trigger": {"kind": "daily", "count": 1, "start": "25:00"}}, "time like"),
        ({"trigger": {"kind": "once"}}, "date and time"), ({"trigger": {"kind": "once", "at": "soon"}}, "isn't a date"),
        ({"trigger": {"kind": "once", "at": "2030-02-30T09:00"}}, "isn't a date"),
        ({"trigger": {"kind": "once", "at": "2020-01-01T09:00"}}, "gone by"),
        ({"trigger": {"kind": "path", "paths": []}}, "watch"), ({"trigger": {"kind": "path", "paths": ["/etc"]}}, "outside"),
        ({"trigger": {"kind": "telegram", "command": "two words"}}, "one word"),
        ({"trigger": {"kind": "telegram", "command": "new"}}, "already"),
    ]:
        with pytest.raises(au.Refused, match=word):
            make(**change)
    # A telegram command is only used once.
    make(trigger={"kind": "telegram", "command": "standup"})
    with pytest.raises(au.Refused, match="already uses"):
        make(trigger={"kind": "telegram", "command": "/standup"})


def _at(h, m=0):
    return au._local_day_start(time.time()) + h * 3600 + m * 60


def test_slots_are_spaced_through_the_day_and_due_once():
    assert au.slots({"start": "09:00", "end": "18:00", "count": 4}) == [540, 720, 900, 1080]
    assert au.slots({"start": "09:00", "end": "18:00", "count": 1}) == [540]
    t = {"start": "09:00", "end": "18:00", "count": 4}
    assert au.due_slot(t, _at(8), _at(8, 59)) is None
    assert au.due_slot(t, _at(8), _at(9, 1)) == _at(9)
    assert au.due_slot(t, _at(9, 1), _at(9, 2)) is None
    assert au.due_slot(t, _at(8), _at(17)) == _at(15)         # a sleep catches up once: only the newest
    # One missed long ago doesn't run.
    t = {"start": "01:00", "end": "01:00", "count": 1}
    assert au.due_slot(t, _at(23) - 86400 * 3, _at(23)) is None


def test_timer_without_a_check_fires_and_waits_for_its_next_turn(world):
    a = make()
    au.tick(time.time() + 5)
    assert not world["runs"]
    au.tick(time.time() + 601)
    deadline = time.time() + 3
    while time.time() < deadline and not world["runs"]:
        time.sleep(0.02)
    assert len(world["runs"]) == 1 and "Check it" in world["runs"][0]["prompt"] and "Nobody is watching" in world["runs"][0]["prompt"]
    assert world["runs"][0]["permission_mode"] == "acceptEdits"
    assert au._load()[0]["id"] == a["id"]
    au.tick(time.time() + 605)                                # not again while it runs, or so soon
    assert len(world["runs"]) == 1
    finish(world)


def test_what_a_check_says(world):
    for command, go in [("exit 0", True), ("exit 1", False), ("echo false", False), ("echo true", True),
                        ("echo hello", True), ("echo true; exit 2", False)]:
        assert au.run_check({"project": "/shop", "trigger": timer(check={"kind": "command", "command": command})})["go"] is go, command


def test_a_script_runs_from_the_project_and_its_words_reach_the_agent_or_it_waits(world):
    path = os.path.join(world["proj"], "check.sh")
    open(path, "w").write("#!/bin/sh\npwd\n")
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
    a = make(trigger=timer(check={"kind": "script", "script": "check.sh"}))
    got = au.run_check(a)
    assert got["go"] and os.path.realpath(world["proj"]) in got["output"]
    au._check_then_fire(a)
    assert "The check printed:" in world["runs"][0]["prompt"]
    finish(world)
    # A script not written yet waits and says so.
    b = make(name="Later", trigger=timer(check={"kind": "script", "script": "later.sh"}))
    assert au.run_check(b)["broken"]
    au._check_then_fire(b)
    assert len(world["runs"]) == 1 and "isn't at later.sh" in row(b)["note"]


def test_a_new_chat_each_run_or_one_that_continues(world):
    a = make()
    s1 = au.fire(a, "x")
    finish(world)
    s2 = au.fire(a, "x")
    finish(world)
    assert s1 != s2 and store.get_session(s1)["title"] == "⏱ Weather" and store.get_session(s1)["cwd"] == world["proj"]
    b = make(name="Same", chat="same")
    s3 = au.fire(next(x for x in au._load() if x["id"] == b["id"]), "x")
    finish(world)
    s4 = au.fire(next(x for x in au._load() if x["id"] == b["id"]), "x")
    finish(world)
    assert s3 == s4


def test_its_permission_mode_and_model_go_on_the_run(world):
    a = make(mode="plan", model="haiku")
    au.fire(a, "x")
    assert world["runs"][0]["permission_mode"] == "plan" and world["runs"][0]["model"] == "haiku"
    finish(world)
    assert make(mode="anything")["mode"] == "acceptEdits"
    with pytest.raises(au.Refused, match="model"):
        make(model="gpt-9")
    au.fire(make(name="Plain"), "x")
    assert world["runs"][1]["model"] is None
    finish(world)


def test_a_path_listener_sees_changes_settle_once_and_not_its_own(world):
    f = os.path.join(world["proj"], "notes.md")
    open(f, "w").write("a")
    a = make(trigger={"kind": "path", "paths": ["notes.md"]})
    now = time.time()
    au.tick(now)                                              # the first look is the baseline
    au.tick(now + au.POLL_S + 1)
    assert not world["runs"]
    open(f, "w").write("changed a lot")
    au.tick(now + 2 * au.POLL_S + 2)
    assert not world["runs"]                                  # still settling
    au.tick(now + 3 * au.POLL_S + 3 + au.QUIET_S)
    assert len(world["runs"]) == 1 and "notes.md" in world["runs"][0]["prompt"]
    open(f, "w").write("the agent wrote here too")            # during its own run
    finish(world)
    t = now + 4 * au.POLL_S + 4 + au.QUIET_S
    au.tick(t)                                                # looks afresh
    au.tick(t + au.POLL_S + 1)
    au.tick(t + 2 * au.POLL_S + 2 + au.QUIET_S)
    assert len(world["runs"]) == 1 and a["enabled"]


def test_a_noisy_folder_is_capped_per_hour_and_junk_isnt_watched(world):
    os.makedirs(os.path.join(world["proj"], "src"))
    a = make(trigger={"kind": "path", "paths": ["src"]})
    rows = au._load()
    rows[0]["runs"] = [{"at": time.time(), "why": "", "session_id": "s", "status": "done"}] * au.PATH_RUNS_PER_HOUR
    au._save(rows)
    now = time.time()
    au._mem[a["id"]] = {"snapshot": {}, "changed": ["x"], "quiet": now - 60, "polled": 0}
    au._tick_path(au._load()[0], now)
    assert not world["runs"] and "Held" in au._load()[0]["note"]
    # Junk folders aren't watched.
    os.makedirs(os.path.join(world["proj"], "node_modules", "x"))
    open(os.path.join(world["proj"], "node_modules", "x", "a.js"), "w").write("x")
    open(os.path.join(world["proj"], "b.js"), "w").write("x")
    assert [os.path.basename(p) for p in au._snapshot(["."], world["proj"])] == ["b.js"]


def test_a_telegram_command_runs_with_what_you_wrote(world):
    make(trigger={"kind": "telegram", "command": "standup"})
    said = au.on_command(config.DASH_CHAT_ID, "/standup only the bakery")
    assert "running" in said and "only the bakery" in world["runs"][0]["prompt"]
    assert "already running" in au.on_command(config.DASH_CHAT_ID, "/standup")
    finish(world)
    assert au.on_command(config.DASH_CHAT_ID, "/other") is None and au.on_command(config.DASH_CHAT_ID, "hello") is None


def test_only_the_owner_can_fire_or_change_one(world):
    make(trigger={"kind": "telegram", "command": "standup"})
    assert au.on_command(999999, "/standup") is None and not world["runs"]
    assert multi_api.post("automations/toggle", {"id": "x"}, 999999)[1] == 403
    assert multi_api.get("automations", {}, 999999)[1] == 403


def test_off_stays_off_and_on_starts_from_now_and_the_switch_stops_all(world):
    a = make(enabled=False)
    au.tick(time.time() + 9999)
    assert not world["runs"]
    got = au.toggle(a["id"], True)
    assert got["enabled"] and got["last_check"] > time.time() - 5
    make_cmd = make(enabled=False, trigger={"kind": "telegram", "command": "off_one"})
    assert "switched off" in au.on_command(config.DASH_CHAT_ID, "/off_one") and make_cmd["id"]
    # Nothing runs with the experimental switch off.
    experimental.set_enabled(False)
    au.tick(time.time() + 9999)
    assert not world["runs"] and multi_api.post("automations/save", {}, config.DASH_CHAT_ID)[1] == 409
    assert au.on_command(config.DASH_CHAT_ID, "/x") is None


def test_an_agent_has_no_tool_to_make_one():
    from bridge import gateway_tools
    assert not [t for t in gateway_tools.HANDLED if "automation" in t]


def test_drafting_a_script_starts_a_chat_that_saves_when_told(world):
    got = au.write_script({"project": "/shop", "description": "Is AAPL down 3%?", "path": "scripts/check.sh"})
    prompt = world["runs"][0]["prompt"]
    assert got["session_id"] and "AAPL" in prompt and "Only when I say to save it" in prompt and os.path.join("scripts", "check.sh") in prompt
    with pytest.raises(au.Refused, match="outside"):
        au.write_script({"project": "/shop", "description": "x", "path": "/etc/x.sh"})


@pytest.fixture
def clock(monkeypatch):
    """Moves time.time itself, as save and toggle read the real clock."""
    real, shift = time.time, [0.0]
    monkeypatch.setattr(time, "time", lambda: real() + shift[0])

    def jump_to(when):
        shift[0] = when - real()
    return jump_to


def stamp(when):
    return time.strftime("%Y-%m-%dT%H:%M", time.localtime(when))


def once(hours=1.0, **kw):
    """A one-time automation due in some hours. Returns it and when it's due, to the minute it holds."""
    at = stamp(time.time() + hours * 3600)
    a = make(trigger={"kind": "once", "at": at}, **kw)
    return a, au.once_at(a["trigger"])


def row(a):
    return next(x for x in au._load() if x["id"] == a["id"])


def test_once_waits_runs_one_time_then_switches_itself_off_keeping_its_history(world, clock):
    a, due = once()
    assert a["enabled"] and a["next_at"] == due
    clock(due - 60)
    au.tick()
    assert not world["runs"]
    clock(due)
    au.tick()
    assert len(world["runs"]) == 1 and "one-time run" in world["runs"][0]["prompt"]
    got = au.public(row(a))
    assert not got["enabled"] and got["next_at"] is None and got["running"] and got["note"] == ""
    finish(world)
    clock(due + 600)
    au.tick()
    assert len(world["runs"]) == 1
    runs = row(a)["runs"]
    assert len(runs) == 1 and runs[0]["status"] == "done"


def test_once_asleep_at_its_time_runs_on_waking_only_within_the_catch_up(world, clock):
    a, due = once()
    b, due_b = once(hours=14, name="Later")                  # not yet due when the first catches up
    au.tick(due + au.CATCH_UP_S)                              # the last moment that still counts
    assert len(world["runs"]) == 1 and not row(a)["enabled"]
    finish(world)
    au.tick(due + au.CATCH_UP_S + 5)
    assert len(world["runs"]) == 1
    # Past the catch-up it doesn't run, and says why.
    clock(due_b + au.CATCH_UP_S + 1)
    au.tick()
    got = row(b)
    assert len(world["runs"]) == 1 and not got["enabled"] and "didn't run" in got["note"] and "12 hours" in got["note"]
    au.tick()
    assert len(world["runs"]) == 1


def test_once_run_now_doesnt_use_up_the_scheduled_run(world, clock):
    a, due = once()
    au.run_now(a["id"])
    finish(world)
    got = row(a)
    assert got["enabled"] and au.next_at(got) == due and not got.get("spent")
    clock(due + 1)                                            # even pressed after its time, before a tick sees it
    au.run_now(a["id"])
    finish(world)
    au.tick()
    assert len(world["runs"]) == 3 and "one-time run" in world["runs"][2]["prompt"]
    finish(world)


def test_once_waits_out_a_run_now_that_spans_its_time(world, clock):
    a, due = once()
    au.run_now(a["id"])
    clock(due + 60)
    au.tick()
    assert len(world["runs"]) == 1 and row(a)["enabled"]      # that run is still going
    finish(world)
    au.tick()
    assert len(world["runs"]) == 2
    finish(world)


def test_once_turned_back_on_after_firing_stays_off_until_given_a_later_time(world, clock):
    a, due = once()
    clock(due + 60)
    au.tick()
    finish(world)
    got = au.toggle(a["id"], True)
    assert not got["enabled"] and "gone by" in got["note"] and got["next_at"] is None
    au.tick()
    assert len(world["runs"]) == 1

    later = stamp(time.time() + 3600)
    got = make(id=a["id"], trigger={"kind": "once", "at": later})
    assert got["enabled"] and got["note"] == "" and got["next_at"] == au.once_at(got["trigger"])
    au.tick()
    assert len(world["runs"]) == 1                            # not yet
    clock(got["next_at"])
    au.tick()
    assert len(world["runs"]) == 2 and not row(a)["enabled"]
    finish(world)


def test_once_switched_off_stays_off_and_doesnt_run_once_its_time_went_by(world, clock):
    # Switched off by you, it stays off when only rescheduled.
    b, due_b = once(name="Other")
    au.toggle(b["id"], False)
    got = make(id=b["id"], trigger={"kind": "once", "at": stamp(due_b + 7200)})
    assert not got["enabled"]
    assert au.toggle(b["id"], True)["next_at"] == au.once_at(got["trigger"])
    au.toggle(b["id"], False)
    # One whose time went by while off doesn't run when turned on.
    a, due = once()
    au.toggle(a["id"], False)
    clock(due + 60)
    au.tick()
    got = au.toggle(a["id"], True)
    au.tick()
    assert not world["runs"] and not got["enabled"] and "gone by" in got["note"]


def test_once_can_be_edited_after_it_ran_without_running_again(world, clock):
    a, due = once()
    clock(due)
    au.tick()
    finish(world)
    clock(due + 60)
    same = row(a)["trigger"]
    got = make(id=a["id"], trigger=same, name="Renamed")
    au.tick()
    assert got["name"] == "Renamed" and not got["enabled"] and len(world["runs"]) == 1
    with pytest.raises(au.Refused, match="gone by"):
        make(id=a["id"], trigger={"kind": "once", "at": stamp(due - 3600)})
    assert row(a)["trigger"] == same
    # Turned into a timer, a finished once is a clean timer.
    got = make(id=a["id"], trigger=timer())
    assert "spent" not in got and not got["enabled"]
    assert au.toggle(a["id"], True)["enabled"]


def test_once_that_couldnt_start_says_so_and_isnt_retried(world, clock, monkeypatch):
    a, due = once()
    monkeypatch.setattr(runner, "start_streaming_job", lambda *x, **k: None)
    clock(due)
    au.tick()
    got = row(a)
    assert not got["enabled"] and "missed its run" in got["note"] and "busy" in got["note"] and not got["runs"]
    au.tick()
    assert "It missed its run" in row(a)["note"] and row(a)["note"].count("missed") == 1


def test_once_is_local_time(monkeypatch):
    t = {"at": "2030-06-01T09:00"}
    try:
        monkeypatch.setenv("TZ", "UTC")
        time.tzset()
        utc = au.once_at(t)
        monkeypatch.setenv("TZ", "Asia/Tokyo")
        time.tzset()
        assert utc - au.once_at(t) == 9 * 3600
    finally:
        monkeypatch.undo()
        time.tzset()


# --- The pane's data: weekdays, what's coming, what each run said and used -------------------

def _day_with(wday):
    """A local midnight that falls on weekday `wday` (0 is Monday), within the coming week."""
    day = au._local_day_start(time.time())
    while time.localtime(day + 3600).tm_wday != wday:
        day = au._day_after(day)
    return day


def test_a_times_a_day_can_keep_to_some_weekdays(world):
    a = make(trigger={"kind": "daily", "count": 1, "start": "09:00", "end": "09:00", "days": [4, 0, 0]})
    assert a["trigger"]["days"] == [0, 4]
    monday = _day_with(0)
    tuesday = au._day_after(monday)
    t = a["trigger"]
    assert au.due_slot(t, monday, monday + 9 * 3600 + 60) == monday + 9 * 3600
    assert au.due_slot(t, tuesday, tuesday + 9 * 3600 + 60) is None
    assert make(trigger={"kind": "daily", "count": 1, "start": "09:00", "days": list(range(7))})["trigger"].get("days") is None
    with pytest.raises(au.Refused, match="Monday"):
        make(trigger={"kind": "daily", "count": 1, "start": "09:00", "days": [7]})


def test_the_mini_apps_save_keeps_the_weekdays_and_model_it_doesnt_know(world):
    a = make(trigger={"kind": "daily", "count": 1, "start": "09:00", "days": [0, 1]}, model="haiku")
    again = au.save({"id": a["id"], "name": "W", "prompt": "p", "project": "/shop", "trigger": {"kind": "daily", "count": 2, "start": "09:00", "end": "10:00"}})
    assert again["trigger"]["days"] == [0, 1] and again["model"] == "haiku"
    cleared = au.save({"id": a["id"], "name": "W", "prompt": "p", "project": "/shop", "model": "", "trigger": {"kind": "daily", "count": 1, "start": "09:00", "days": []}})
    assert "days" not in cleared["trigger"] and cleared["model"] == ""


def test_upcoming_lists_the_next_days_runs_from_the_trigger(world):
    a = make(trigger=timer(every=360))
    now = time.time()
    got = au.public(au._load()[0], now)["upcoming"]
    assert len(got) == 4 and all(b - x == 21600 for x, b in zip(got, got[1:])) and now < got[0] <= now + 21600 + 5
    d = au.times_between({"trigger": {"kind": "daily", "count": 3, "start": "09:00", "end": "18:00"}}, now, now + 86400)
    assert len(d) == 3 and all(now < x <= now + 86400 for x in d)
    assert au.public(a)["upcoming"] and not au.public({**a, "enabled": False})["upcoming"]
    assert au.times_between({"trigger": {"kind": "path", "paths": ["x"]}}, now, now + 86400) == []
    assert "models" in au.listed() and au.listed()["automations"][0]["upcoming"]


def test_a_run_keeps_what_it_said_what_it_used_and_that_it_asked(world):
    a = make()
    au.fire(a, "x")
    job = world["runs"][0]["job"]
    seen = threading.Event()

    class Asking(list):   # the watcher's check sets `seen`: wait on that, not on a fixed sleep a busy machine outlasts
        def __bool__(self):
            seen.set()
            return True

    job.pending = Asking([{"id": "q"}])
    assert au.public(au._load()[0])["waiting"] is True
    assert seen.wait(30)
    seen.clear()
    assert seen.wait(30)   # a whole watch round saw it, not only public()
    job.tokens = {"in": 100, "out": 20, "cache_w": 0, "cache_r": 1000}
    job.pending = []
    finish(world)
    run = au._load()[0]["runs"][-1]
    assert run["said"] == "All good." and run["tokens"] == 1120 and run["asked"] is True and run["status"] == "done"
    # A run that reported no usage has no tokens rather than zero.
    au.fire(au._load()[0], "x")
    finish(world)
    assert "tokens" not in au._load()[0]["runs"][-1]


def test_an_edit_while_it_runs_doesnt_let_a_second_run_start(world):
    a = make()
    au.fire(a, "x")
    au.save({**a, "prompt": "Check it again"})
    assert au.fire(au._load()[0], "y") is None and len(world["runs"]) == 1
    finish(world)


def test_preview_and_try_a_draft_without_saving_it(world):
    got, code = au.api("automations/preview", {"trigger": timer(every=60)}, config.DASH_CHAT_ID)
    assert code == 200 and len(got["next"]) == 3 and got["next"][1] - got["next"][0] == 3600
    got, code = au.api("automations/preview", {"project": "/shop", "trigger": {"kind": "telegram", "command": "zzz"}}, config.DASH_CHAT_ID)
    assert code == 200 and got["next"] == []
    got, code = au.api("automations/preview", {"trigger": {"kind": "daily", "count": 0}}, config.DASH_CHAT_ID)
    assert code == 400
    got, code = au.api("automations/try", {"name": "Draft", "prompt": "Do it", "project": "/shop", "trigger": timer(), "chat": "same"}, config.DASH_CHAT_ID)
    assert code == 200 and got["session_id"] and au._load() == []
    assert "Do it" in world["runs"][0]["prompt"]
    finish(world)
    got, code = au.api("automations/try", {"name": "", "prompt": "Do it", "project": "/shop", "trigger": timer()}, config.DASH_CHAT_ID)
    assert code == 400 and "name" in got["error"]


def test_parse_is_the_owners_and_answers_with_a_draft(world, monkeypatch):
    from bridge import aifeatures
    monkeypatch.setattr(aifeatures, "enabled", lambda key: False)
    got, code = au.api("automations/parse", {"text": "every 2 hours check the deploy", "project": "/shop"}, config.DASH_CHAT_ID)
    assert code == 200 and got["draft"]["trigger"]["every"] == 120 and got["draft"]["project"] == "/shop" and got["by"] == "rules"
    assert au.api("automations/parse", {"text": ""}, config.DASH_CHAT_ID)[1] == 400
    assert au.api("automations/parse", {"text": "x"}, 999)[1] == 403
