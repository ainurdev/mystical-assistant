"""Following a spin-off: the source chat hears when one stops, the card draws it live, a tool says how it stands."""
import os
import subprocess
from types import SimpleNamespace

import pytest

from bridge import gateway, git, multi_api, queue_manager, spinoff_follow as sf, store, worklist as wl

from tests.test_spinoffs import CHAT, ISSUES, offer, runs, tap, world  # noqa: F401 — fixtures


@pytest.fixture
def follow(world, runs, monkeypatch):  # noqa: F811
    """Two spin-offs started from the card, with the follow turn's queue, timer and gh faked."""
    from bridge import limits, runner
    sent, timers = [], []
    monkeypatch.setattr(queue_manager, "enqueue", lambda sid, **kw: sent.append({"sid": sid, **kw}) or "q1")

    class Timer:
        def __init__(self, delay, fn, args=()):
            self.fn, self.args, self.daemon = fn, args, False
            timers.append(self)

        def start(self):
            pass
    monkeypatch.setattr(sf.threading, "Timer", Timer)
    monkeypatch.setattr(sf, "_gh_pr", lambda cwd, branch: {"number": 12, "url": "https://github.com/x/y/pull/12", "state": "open",
                                                          "draft": False, "checks": {"passed": 3, "failed": 1, "pending": 0}})
    monkeypatch.setattr(runner, "bridge_status", lambda chat_id: {})
    monkeypatch.setattr(limits, "parked", lambda: {})
    for d in (sf._pending, sf._timers, sf._told, sf._asks, sf._prs):
        d.clear()
    offer(world, ISSUES)
    tap(world, "start", [{"n": 1}, {"n": 2}])
    kids = store.spun_off_from(world.s["id"])

    def fire():
        for t in list(timers):
            t.fn(*t.args)
        timers.clear()
    return SimpleNamespace(sent=sent, kids=kids, fire=fire, timers=timers)


def _end(sid, interrupted=False, status="done", result="Pushed it. Tests pass."):
    """A turn of `sid` that ended as the runner leaves it: finished in the store, then announced."""
    tid = f"t-{os.urandom(4).hex()}"
    store.start_turn(sid, tid, "go", None)
    store.append_event(sid, tid, {"type": "result", "result": result})
    store.finish_turn(tid, status, 0, 1)
    return SimpleNamespace(store_session_id=sid, interrupted=interrupted)


def test_each_spin_off_runs_on_its_own_branch_in_its_own_worktree(world, follow):
    a, b = (store.get_session(k) for k in follow.kids)
    assert a["cwd"] != b["cwd"]
    for s in (a, b):
        assert os.path.realpath(s["cwd"]) not in (world.riv, world.shop)     # never the shared checkout
        assert git.current_branch(s["cwd"]) not in ("master", "main")
        assert s["cwd"].startswith(os.path.join(world.base, ".worktrees"))


def test_children_that_stop_close_together_make_one_follow_turn_with_their_facts(world, follow):
    a, b = follow.kids
    cwd = store.get_session(a)["cwd"]
    subprocess.run(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "y"], check=True)
    sf.turn_ended(_end(a), resumed=False)
    sf.turn_ended(_end(b), resumed=False)
    assert len(follow.timers) == 1                     # debounced: one timer for the source chat
    follow.fire()
    (turn,) = follow.sent
    assert turn["sid"] == world.s["id"] and turn["sent_by"] == "mystical:spinoff-follow"
    text = turn["prompt"]
    assert "2 spin-offs from this chat stopped" in text
    assert "Board sync reads a card with no list" in text and "Voucher lost on return" in text
    assert f"branch {git.current_branch(cwd)} in its own worktree" in text
    assert "1 commit ahead of" in text and "PR #12 open (3 passed, 1 failed)" in text
    assert "tell the user in one short line" in text
    assert "Its last message ends: Pushed it. Tests pass." in text
    assert f"session {a} " in text and f"session {b} " in text   # whole ids: the dashboard's tags open them
    sf._queue(a, "again")
    follow.fire()
    assert len(follow.sent) == 1                       # the same stop is told once


def test_a_stop_you_made_or_a_flow_carrying_on_wakes_nobody(world, follow):
    a, _ = follow.kids
    sf.turn_ended(_end(a, interrupted=True), resumed=False)
    sf.turn_ended(_end(a), resumed=True)
    sf.turn_ended(_end(world.s["id"]), resumed=False)  # not a spin-off
    assert not follow.timers and not follow.sent


def test_a_limit_park_and_an_ask_are_news(world, follow, monkeypatch):
    from bridge import limits
    a, b = follow.kids
    monkeypatch.setattr(limits, "parked", lambda: {a: {"kind": "limit"}})
    sf.turn_ended(_end(a), resumed=True)
    from bridge import runner
    monkeypatch.setattr(runner, "bridge_status", lambda chat_id: {b: {"state": "awaiting"}})
    sf.asked(b, "Which DB should the voucher table go in?")
    follow.fire()
    (turn,) = follow.sent
    assert "parked on a usage limit" in turn["prompt"]
    assert "needs the user. It asks: Which DB should the voucher table go in?" in turn["prompt"]


def test_a_card_you_stopped_following_stays_quiet(world, follow):
    body, status = multi_api.post("spinoffs/follow", {"session_id": world.s["id"], "card": "c1", "on": False}, CHAT)
    assert status == 200 and body["cards"][0]["follow"] is False
    sf.turn_ended(_end(follow.kids[0]), resumed=False)
    follow.fire()
    assert not follow.sent
    body, _ = multi_api.post("spinoffs/follow", {"session_id": world.s["id"], "card": "c1", "on": True}, CHAT)
    assert body["cards"][0]["follow"] is True


def test_the_card_draws_each_started_row_live(world, follow):
    sf._prs.clear()
    a = follow.kids[0]
    sf._pr(store.get_session(a)["cwd"], git.current_branch(store.get_session(a)["cwd"]),
           sf._git(store.get_session(a)["cwd"], "rev-parse", "HEAD"), wait=True)   # what the background lookup leaves
    body, _ = multi_api.get("spinoffs", {"session": [world.s["id"]]}, CHAT)
    r1, r2, r3 = body["cards"][0]["rows"]
    assert r1["live"]["state"] == "working"            # no turn ended yet
    assert r1["live"]["own_checkout"] is True and r1["live"]["branch"].startswith("fix/")
    assert r1["live"]["pr"]["number"] == 12 and "live" in r2 and "live" not in r3


def test_spinoff_status_tells_the_agent_how_each_stands(world, follow):
    assert "spinoff_status" in gateway.tool_names(world.s)
    text = gateway._call(world.s, "spinoff_status", {})["content"][0]["text"]
    assert "Board sync reads a card with no list" in text and "Voucher lost on return" in text
    assert "own worktree" in text
    assert "Voucher" not in sf.tool(world.s, {"which": "board"})
    other = store.create_session(CHAT, "/shop", cwd=world.shop)
    assert sf.tool(store.get_session(other["id"]), {}).startswith("Nothing has been spun off")


def test_the_phone_gets_a_live_card(world, follow):
    from bridge import spinoffs
    text = spinoffs.status_text(world.s["id"], "c1")
    assert text.startswith("⑂ Spin-offs") and "Board sync reads a card with no list — ◌ working · fix/" in text
    assert spinoffs.status_text(world.s["id"], "c9") == "That card is gone."
