"""run_checks under a Butler's `tests` limit: real processes, through the gateway the agents call
(bridge/gateway_tools.py _run_checks, bridge/butler_locks.py, bridge/check_waits.py). The workloads are tiny
shell commands that write down when they start and end."""
import os
import signal
import subprocess
import threading
import time
from types import SimpleNamespace

import pytest

from bridge import butler, butler_locks as locks, channel, check_waits, gateway_tools as gt, runner, state, store
from tests.test_butler_locks import later, until, use, w  # noqa: F401 — fixtures
from tests.test_spinoffs import CHAT, world  # noqa: F401 — fixtures


@pytest.fixture
def k(w, monkeypatch, tmp_path):  # noqa: F811
    """k.run(agent, name, secs) starts a check on a thread; k.log() is [(name, "in" | "out")] in the order it happened."""
    monkeypatch.setattr(gt, "_files_now", lambda cwd: None)     # git between a slot and its launch: these time that gap
    monkeypatch.setattr(check_waits, "_path", lambda: str(tmp_path / "check_waits.json"))
    monkeypatch.setattr(check_waits, "_d", check_waits._blank())
    monkeypatch.setattr(check_waits, "_loaded", True)
    monkeypatch.setattr(gt, "_MCP_S", 0.4)
    monkeypatch.setattr(gt, "_QUEUED_S", 0.05)

    monkeypatch.setattr(channel, "_journal", lambda s, ev: cards.append((s["id"], ev)))
    monkeypatch.setattr(channel, "_reach", lambda chat, target, text, sent_by: said.append((chat["id"], text)) or True)
    log, go, said, cards = tmp_path / "log", tmp_path / "go", [], []
    log.write_text("")
    go.mkdir()
    seen = {}

    def agent(**kw):
        a = w.agent(**kw)
        if a.job:
            a.job.add = lambda ev, sid=a.sid: cards.append((sid, ev))
        return a

    def cmd(name, body="", held=True):
        wait = f"while [ ! -e {go}/{name} ]; do sleep 0.02; done; " if held else ""
        return f"echo {name} in >> {log}; {wait}{body or f'echo {name} says 1 passed'}; r=$?; echo {name} out >> {log}; exit $r"

    def run(a, name, body="", held=True, **kw):
        r = seen[name] = later(use, getattr(a, "tok", a), "run_checks", command=cmd(name, body, held), **kw)
        return r

    def finish(*names):
        for n in names:
            (go / n).write_text("")
    k = SimpleNamespace(w=w, agent=agent, run=run, cmd=cmd, finish=finish, said=said, cards=cards, go=go,
                        log=lambda: [tuple(x.split()) for x in log.read_text().splitlines()])
    k.started = lambda: [n for n, what in k.log() if what == "in"]
    k.limit = lambda n: locks.set_limit(w.b["id"], "tests", n)
    k.lock = lambda: next((x for x in locks.view(w.b["id"])["locks"] if x["name"] == "tests"), {"held": [], "waiting": []})
    k.idle = lambda: not locks._rows() and not gt._procs
    k.state = lambda name: next((r["state"] for r in check_waits._d["checks"].values() if f"echo {name} in" in r["command"]), None)
    k.id = lambda name: next(c for c, r in check_waits._d["checks"].items() if f"echo {name} in" in r["command"])
    yield k
    # Every check may end now. Then nothing of one is left, before anything is stopped or wiped. A slot an
    # agent took by hand (kind 'manual') isn't a check's: some tests end holding one.
    def left():
        return {"processes": [p.pid for p in list(gt._procs)], "slots": [r["key"] for r in locks._rows("kind='check'")],
                "open": [c for c, r in list(check_waits._d["checks"].items()) if r["state"] in check_waits.OPEN]}
    end = time.monotonic() + 60
    while any((still := left()).values()) and time.monotonic() < end:
        finish(*list(seen))
        time.sleep(0.05)
    gt.stop_checks()
    assert not any(still.values()), f"left by a check: {still}"


def most(log):
    n = top = 0
    for _, what in log:
        n += 1 if what == "in" else -1
        top = max(top, n)
    return top


# --- the cap --------------------------------------------------------------------------------

def test_two_at_a_time_and_the_rest_in_order(k):
    k.limit(2)
    agents = [k.agent() for _ in range(5)]
    names = [f"c{i}" for i in range(5)]
    calls = []
    for i, (a, n) in enumerate(zip(agents, names)):
        calls.append(k.run(a, n))
        until(lambda: len(locks._rows()) == i + 1)
    until(lambda: sorted(k.started()) == ["c0", "c1"])               # two at once: either may write first
    until(lambda: all(c.out for c in calls))                        # every tool call is over: the verdicts come as messages
    assert len(k.started()) == 2                                    # nobody early
    assert [x["session"] for x in k.lock()["waiting"]] == [a.sid for a in agents[2:]]
    assert [x["position"] for x in k.lock()["waiting"]] == [1, 2, 3]
    for i, n in enumerate(["c1", "c0", "c2", "c3", "c4"]):          # each end lets exactly the next one in
        k.finish(n)
        until(lambda: (n, "out") in k.log() and len(k.started()) == min(5, 3 + i))
    until(k.idle)
    assert k.started()[2:] == names[2:] and most(k.log()) == 2
    print("\nORDER", k.log(), "\nMOST AT ONCE", most(k.log()))
    until(lambda: len(k.said) == 5)
    for a, n in zip(agents, names):                                 # each its own verdict, once
        (text,) = [t for sid, t in k.said if sid == a.sid]
        assert k.state(n) == "passed" and "1 passed" in text
        path = text.split("Full output: ")[1].split("\n")[0]
        assert open(path).read() == f"{n} says 1 passed\n"


def test_no_limit_waits_for_nobody_and_a_plain_chat_never_does(k):
    names = [f"c{i}" for i in range(4)]
    for n in names:
        k.run(k.agent(), n)
    until(lambda: sorted(k.started()) == names)
    assert butler.view(k.w.b).get("locks") is None and "Limits" not in butler.status_text(k.w.b)
    k.limit(1)                                                      # counted from before the limit: over it, nobody stopped
    assert (k.lock()["used"], k.lock()["over"]) == (4, 3)
    from bridge import gateway
    plain = store.create_session(CHAT, "/shop", cwd=k.w.world.shop)
    k.run(gateway.issue(plain["id"]), "plain")
    until(lambda: "plain" in k.started())
    other = k.w.agent(of=k.w.boss())                                # another Butler's task
    k.run(other, "other")
    until(lambda: "other" in k.started())
    k.finish(*names, "plain", "other")
    until(k.idle)


def test_an_unrelated_resource_and_light_work_go_on(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    k.run(a, "one")
    until(lambda: k.started() == ["one"])
    said = k.run(b, "two")
    until(lambda: said.out)
    assert "waiting for a free `tests` slot" in said.out and "Nothing runs yet" in said.out and k.id("two") in said.out
    locks.set_limit(k.w.b["id"], "api:example.com", 1)
    assert b.use("acquire", "api:example.com").startswith("You hold")
    assert "tests: 1 of 1 in use, 1 waiting" in b.use("list")
    k.finish("one", "two")
    until(lambda: k.started() == ["one", "two"] and not locks._rows("kind='check'"))


def test_one_agents_checks_each_take_a_slot(k):
    k.limit(2)
    a = k.agent()
    for i in range(3):
        k.run(a, f"c{i}")
        until(lambda: len(locks._rows()) == i + 1)
    until(lambda: len(k.started()) == 2)
    time.sleep(0.2)
    assert len(k.started()) == 2 and len(k.lock()["waiting"]) == 1
    k.finish("c0", "c1", "c2")
    until(k.idle)
    assert most(k.log()) == 2


def test_the_limit_is_resized_while_they_wait(k):
    k.limit(1)
    for i in range(4):
        k.run(k.agent(), f"c{i}")
        until(lambda: len(locks._rows()) == i + 1)
    until(lambda: k.started() == ["c0"])
    k.limit(3)
    until(lambda: sorted(k.started()) == ["c0", "c1", "c2"])
    k.limit(1)
    k.finish("c0")
    until(lambda: ("c0", "out") in k.log() and len(k.lock()["held"]) == 2)
    time.sleep(0.2)
    assert len(k.started()) == 3 and k.lock()["over"] == 1
    k.finish("c1", "c2")
    until(lambda: len(k.started()) == 4)
    assert k.log().index(("c3", "in")) > max(k.log().index((n, "out")) for n in ("c1", "c2"))
    k.finish("c3")
    until(k.idle)


# --- waiting for room (wait_until) ------------------------------------------------------------------

@pytest.fixture
def room(k, monkeypatch):
    """room.cmd exits 0 once room.open() was called, and room.asked() counts how often it was tried."""
    monkeypatch.setattr(locks, "ROOM_S", 0.05)
    flag, tries = k.go / "room", k.go / "tries"
    return SimpleNamespace(cmd=f"echo x >> {tries}; [ -e {flag} ] || {{ echo load 14; exit 1; }}",
                           open=lambda: flag.write_text(""), shut=flag.unlink,
                           asked=lambda: len(tries.read_text().split()) if tries.exists() else 0)


def test_a_check_that_waits_for_room_holds_up_nobody_and_keeps_its_place(k, room):
    """2026-12-27: a check slept in its only slot for 21 of 27 minutes, until the laptop was quiet. Three waited."""
    k.limit(1)
    a, b, c = k.agent(), k.agent(), k.agent()
    said = k.run(a, "picky", wait_until=room.cmd)
    until(lambda: said.out)
    assert "Nothing runs yet" in said.out and "`tests` slot" in said.out and k.id("picky") in said.out
    until(lambda: k.lock()["waiting"])
    k.run(b, "two")
    until(lambda: k.started() == ["two"])                           # the slot was free for it
    k.run(c, "three")
    until(lambda: len(k.lock()["waiting"]) == 2)
    room.open()
    until(lambda: [x["position"] for x in k.lock()["waiting"]] == [1, 2])      # back in line, before the later one
    assert k.lock()["waiting"][0]["session"] == a.sid
    k.finish("two")
    until(lambda: k.started() == ["two", "picky"])
    k.finish("picky", "three")
    until(k.idle)
    assert most(k.log()) == 1 and k.state("picky") == "passed"


def test_room_is_looked_at_again_when_the_slot_comes(k, room):
    k.limit(1)
    k.run(k.agent(), "one")
    until(lambda: k.started() == ["one"])
    room.open()
    k.run(k.agent(), "picky", wait_until=room.cmd)
    until(lambda: k.lock()["waiting"])
    room.shut()                                                     # there was room when it asked, not when its turn comes
    k.run(k.agent(), "three")
    until(lambda: len(k.lock()["waiting"]) == 2)
    k.finish("one")
    until(lambda: k.started() == ["one", "three"])
    k.finish("three")
    room.open()
    until(lambda: k.started() == ["one", "three", "picky"])
    k.finish("picky")
    until(k.idle)


def test_a_cancelled_task_that_waits_for_room_never_runs(k, room):
    k.limit(1)
    a = k.agent()
    k.run(a, "picky", wait_until=room.cmd)
    until(lambda: room.asked() > 1)
    a.job.interrupt = lambda: a.job.end("stopped") or True
    butler.update(k.w.b, str(a.seq), "cancelled")
    until(k.idle)
    room.open()
    time.sleep(0.2)
    assert k.started() == [] and k.state("picky") == "cancelled"


def test_room_that_never_comes_is_said_and_gives_the_slot_on(k, room, monkeypatch):
    monkeypatch.setattr(gt, "_ROOM_MAX_S", 0.3)
    k.limit(1)
    k.run(k.agent(), "picky", wait_until=room.cmd)
    until(lambda: k.said)
    assert "load 14" in k.said[0][1] and "didn't pass or fail" in k.said[0][1] and k.state("picky") == "lost"
    said = k.run(k.agent(), "typo", wait_until="/no/such/script")   # no use to ask that for an hour
    until(lambda: said.out)
    assert "/no/such/script" in said.out and "gave no verdict" in said.out
    until(k.idle)
    assert k.started() == []


def test_without_a_butler_it_waits_for_room_too(k, room):
    from bridge import gateway
    plain = store.create_session(CHAT, "/shop", cwd=k.w.world.shop)
    said = k.run(gateway.issue(plain["id"]), "plain", wait_until=room.cmd)
    until(lambda: said.out)
    assert k.started() == [] and "Nothing runs yet" in said.out
    room.open()
    until(lambda: k.started() == ["plain"])
    k.finish("plain")
    until(k.idle)


# --- the slot is the process's ------------------------------------------------------------------

def test_the_slot_outlives_the_call_and_the_turn(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    said = k.run(a, "one")
    until(lambda: said.out)
    assert "still running" in said.out                              # the tool call is over
    a.job.end()                                                     # and so is the turn
    k.run(b, "two")
    until(lambda: k.lock()["waiting"])
    time.sleep(0.2)
    assert k.started() == ["one"]
    k.finish("one")
    until(lambda: k.started() == ["one", "two"])
    k.finish("two")
    until(k.idle)


def test_what_a_check_leaves_behind_keeps_the_slot_but_not_the_verdict(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    k.run(a, "one", f"(while [ ! -e {k.go}/child ]; do sleep 0.02; done) >/dev/null 2>&1 & echo 7 passed", held=False)
    until(lambda: k.state("one") == "passed")                       # told now
    k.run(b, "two", held=False)
    until(lambda: k.lock()["waiting"])
    time.sleep(0.2)
    assert k.started() == ["one"] and len(k.lock()["held"]) == 1    # its child still uses memory
    k.finish("child")
    until(lambda: "two" in k.started())
    until(k.idle)


def test_what_is_left_running_is_ended_only_under_a_limit(k, monkeypatch):
    monkeypatch.setattr(gt, "_CHECK_MAX_S", 0.6)
    monkeypatch.setattr(gt, "_MCP_S", 5)
    body = "sleep 30 >/dev/null 2>&1 & echo $! > {}; echo 1 passed"
    left = {}
    for n, limit in (("free", None), ("capped", 1)):
        k.limit(limit)
        t0 = time.monotonic()
        said = k.run(k.agent(), n, body.format(k.go / f"{n}.pid"), held=False)
        until(lambda: said.out)
        assert "1 passed" in said.out and time.monotonic() - t0 < 0.5       # the answer doesn't wait for it
        until(k.idle)
        left[n] = int((k.go / f"{n}.pid").read_text())
    with pytest.raises(ProcessLookupError):
        os.kill(left["capped"], 0)
    os.kill(left["free"], signal.SIGKILL)                           # it ran on, as without a Butler


def test_a_timeout_ends_the_whole_group_before_the_next_starts(k, monkeypatch):
    monkeypatch.setattr(gt, "_CHECK_MAX_S", 0.5)
    k.limit(1)
    k.run(k.agent(), "one", "sleep 30 & echo $! > " + str(k.go / "pid") + "; wait", held=False)
    until(lambda: (k.go / "pid").exists() and (k.go / "pid").read_text().strip())
    k.run(k.agent(), "two", held=False)
    until(lambda: "two" in k.started())
    with pytest.raises(ProcessLookupError):
        os.kill(int((k.go / "pid").read_text()), 0)
    until(lambda: k.state("one") == "failed")
    until(k.idle)


@pytest.mark.parametrize("body", ["echo 1 failed; false", "kill -9 $$"])
def test_a_failure_or_a_crash_gives_the_slot_on(k, body):
    k.limit(1)
    a = k.agent()
    k.run(a, "one", body)
    until(lambda: k.started() == ["one"])
    k.run(k.agent(), "two", held=False)
    until(lambda: k.lock()["waiting"])
    k.finish("one")
    until(lambda: "two" in k.started())
    until(k.idle)
    until(lambda: (k.state("one"), k.state("two")) == ("failed", "passed"))     # the verdict's own thread


def test_one_that_cant_be_launched_or_read_gives_it_back(k, monkeypatch):
    k.limit(1)
    monkeypatch.setattr(gt, "_MCP_S", 60)       # both calls answer with the outcome itself, never "still running"
    real = subprocess.Popen
    monkeypatch.setattr(gt.subprocess, "Popen", lambda *a, **kw: (_ for _ in ()).throw(OSError("no memory")))
    said = k.run(k.agent(), "one")
    until(lambda: said.out, 60)
    assert "no verdict" in said.out and "no memory" in said.out and k.state("one") == "lost"
    until(k.idle)
    monkeypatch.setattr(gt.subprocess, "Popen", real)
    monkeypatch.setattr(gt, "parse_output", lambda out: 1 / 0)
    said = k.run(k.agent(), "two", held=False)
    until(lambda: said.out, 60)
    assert "no verdict" in said.out
    until(k.idle)


# --- cancelling ----------------------------------------------------------------------------------

def test_a_cancelled_task_leaves_the_line_and_nothing_of_it_runs(k):
    k.limit(1)
    a, b, c = k.agent(), k.agent(), k.agent()
    k.run(a, "one")
    until(lambda: k.started() == ["one"])
    said = k.run(b, "two")
    until(lambda: said.out)
    k.run(c, "three")
    until(lambda: len(k.lock()["waiting"]) == 2)
    b.job.interrupt = lambda: b.job.end("stopped") or True
    butler.update(k.w.b, str(b.seq), "cancelled")
    until(lambda: [x["session"] for x in k.lock()["waiting"]] == [c.sid])
    k.finish("one")
    until(lambda: k.started() == ["one", "three"])
    k.finish("two", "three")
    until(k.idle)
    assert "two" not in k.started() and k.state("two") == "cancelled"
    assert not [t for sid, t in k.said if sid == b.sid] and not [ev for sid, ev in k.cards if sid == b.sid]


def test_a_task_marked_done_while_its_check_waits_isnt_left_waiting(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    k.run(a, "one")
    until(lambda: k.started() == ["one"])
    said = k.run(b, "two")
    until(lambda: said.out)
    check_waits.add(b.s, {"checks": [k.id("two")], "then": "report"})
    assert check_waits.label(check_waits.pending(b.sid)) == "Waiting for a test slot"
    butler.update(k.w.b, str(b.seq), "done")
    until(lambda: k.state("two") == "cancelled")
    assert check_waits.pending(b.sid) is None and not k.lock()["waiting"]
    k.finish("one")
    until(k.idle)


def test_a_running_check_of_a_cancelled_task_keeps_its_slot_until_it_ends(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    said = k.run(a, "one")
    until(lambda: said.out)
    a.job.interrupt = lambda: a.job.end("stopped") or True
    butler.update(k.w.b, str(a.seq), "cancelled")
    k.run(b, "two")
    until(lambda: k.lock()["waiting"])
    time.sleep(0.2)
    assert k.started() == ["one"] and [x["session"] for x in k.lock()["held"]] == [a.sid]
    k.finish("one")
    until(lambda: "two" in k.started())
    until(lambda: k.state("one") == "cancelled")
    assert not [t for sid, t in k.said if sid == a.sid]
    k.finish("two")
    until(k.idle)


def test_cancel_and_a_freed_slot_at_the_same_moment(k):
    """Either it was cancelled and no process ever was, or it ran and says so: never both, never a slot left."""
    k.limit(1)
    ran = 0
    for i in range(24):
        gate = threading.Barrier(2)
        a = k.agent()
        slot = locks.check_slot(a.sid, f"hold{i}")
        k.run(a, f"c{i}")
        until(lambda: k.lock()["waiting"])
        t = [threading.Thread(target=lambda: (gate.wait(), slot.release())),
             threading.Thread(target=lambda: (gate.wait(), time.sleep(i % 8 * 0.002), check_waits.cancel(a.sid)))]
        [x.start() for x in t]
        [x.join(5) for x in t]
        k.finish(f"c{i}")
        until(k.idle)
        assert k.state(f"c{i}") == "cancelled"
        r = check_waits._d["checks"][k.id(f"c{i}")]
        assert (f"c{i}" in k.started()) == bool(r.get("began"))
        assert "verdict" not in r or r.get("began")                 # no result of something that never ran
        ran += bool(r.get("began"))
    assert not k.said and 0 < ran < 24                              # both sides of the race were seen
    print("\nran before the cancel:", ran, "of 24")


def test_a_check_cancelled_before_it_is_in_line_takes_no_place(k, monkeypatch):
    k.limit(1)
    a = k.agent()
    slot = locks.check_slot(a.sid, "hold")
    real = locks._enter

    def enter(*args, **kw):                                         # the cancel lands between the look and the line
        check_waits.cancel(a.sid)
        return real(*args, **kw)
    monkeypatch.setattr(locks, "_enter", enter)
    said = k.run(a, "one")
    until(lambda: said.out)
    assert "cancelled before it started" in said.out and k.started() == []
    assert [r["key"] for r in locks._rows()] == ["hold"]
    slot.release()


# --- down and up again ------------------------------------------------------------------------------

def test_going_down_ends_checks_and_starts_no_waiting_one(k, monkeypatch):
    k.limit(1)
    a, b = k.agent(), k.agent()
    one = k.run(a, "one")
    until(lambda: one.out)
    two = k.run(b, "two")
    until(lambda: two.out)
    monkeypatch.setattr(state, "shutting_down", True)
    gt.stop_checks()
    until(k.idle)
    time.sleep(0.1)
    assert k.started() == ["one"] and k.said == [] and k.cards == []
    monkeypatch.setattr(state, "shutting_down", False)
    check_waits.resume()                                            # the next boot
    assert "while `" in [t for s, t in k.said if s == a.sid][0] and "before `" in [t for s, t in k.said if s == b.sid][0]
    assert (k.state("one"), k.state("two")) == ("lost", "lost")


def test_a_survivor_of_a_restart_keeps_its_slot_and_a_zombie_doesnt(k, monkeypatch):
    k.limit(1)
    a = k.agent()
    p = subprocess.Popen(["sleep", "30"], start_new_session=True)
    slot = locks.check_slot(a.sid, "old")
    slot.launch(lambda: p)
    monkeypatch.setattr(locks, "_BOOT", "after")
    locks.boot()
    assert [r["key"] for r in locks._rows()] == ["old"]
    os.kill(p.pid, signal.SIGKILL)                                  # nobody waits for it, as after an in-place re-exec
    until(lambda: not locks._running({"pid": p.pid, "pid_start": locks._rows()[0]["pid_start"]}))
    locks.boot()
    assert locks._rows() == []
    p.returncode = -9


# --- what is shown ------------------------------------------------------------------------------------

def test_the_board_shows_users_and_the_line_without_the_command(k):
    k.limit(1)
    a, b = k.agent(), k.agent()
    secret = "API_TOKEN=hunter2secret pytest -q tests/private || true; "
    k.run(a, "one", secret + "echo 1 passed")
    until(lambda: k.started() == ["one"])
    said = k.run(b, "two")
    until(lambda: said.out)
    got = butler.view(k.w.b)["locks"]
    (lk,) = got["locks"]
    assert (lk["name"], lk["limit"], lk["used"], lk["over"], lk["lost"]) == ("tests", 1, 1, 0, []) and got["unenforced"] == []
    assert (lk["held"][0]["seq"], lk["held"][0]["label"], lk["held"][0]["kind"]) == (a.seq, "pytest", "check")
    assert (lk["waiting"][0]["seq"], lk["waiting"][0]["label"], lk["waiting"][0]["position"]) == (b.seq, "checks", 1)
    assert "hunter2" not in str(locks.view(k.w.b["id"])) and "private" not in str(locks.view(k.w.b["id"]))
    text = butler.status_text(k.w.b)
    assert "Limits:\ntests: 1 of 1 in use" in text and f"waiting 1: #{b.seq}" in text
    a.use("acquire", "api:x", what="call with token=ghp_" + "a" * 36)
    assert "ghp_" not in str(locks.view(k.w.b["id"]))
    b.job.end()
    check_waits.add(b.s, {"checks": [k.id("two")], "then": "report"})
    row = next(r for r in butler.view(k.w.b)["tasks"] if r["seq"] == b.seq)
    assert (row["live"], row["label"], row["wait"]["checks"][0]["held_up"]) == ("waiting", "Waiting for a test slot", "waiting")
    k.finish("one")
    until(lambda: "two" in k.started())
    row = next(r for r in butler.view(k.w.b)["tasks"] if r["seq"] == b.seq)
    assert row["label"] == "Waiting for checks" and "held_up" not in row["wait"]["checks"][0]
    a.job.end()
    k.finish("two")
    until(k.idle)


def test_baselines_of_checks_that_end_together_dont_undo_each_other(k):
    """checks.json is one file per project: a plain check that ends beside a baseline must not write the old list back."""
    a = k.agent()
    for i in range(6):
        k.run(a, f"b{i}", f"echo FAILED t.py::t{i}; false", baseline=True)
        k.run(a, f"p{i}", "echo 1 passed")
        until(lambda: {f"b{i}", f"p{i}"} <= set(k.started()))
        k.finish(f"b{i}", f"p{i}")
        until(k.idle)
        assert gt._read_checks(k.w.world.shop)["known"] == [f"t.py::t{i}"]
